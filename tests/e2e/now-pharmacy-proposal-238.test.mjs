// Issue ospeli/ospeli#238 (split from #161, A6 pharmacy leftover): Now has a link to an agent's
// waiting pharmacy proposal, and one tap on it opens the pharmacy screen with that proposal and its
// Accept. Before this test no repo test checked the link. Agents on, a test agent proposes a step on
// a raised request (as in the existing proposal tests); the pharmacy manager opens Now.
// 4 Dec 2026: the step is now "hold" (waiting for the ward), not "start". Since #227 (e4d1d7d) start and
// ready are people only (a person who was there records them), so an agent's "start" is refused; hold is
// a step on the same command an agent may still propose. What the test checks about Now is unchanged.
// Fixed clock; fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);

async function agentProposes(page) {
  const wards = await page.evaluate(async () => (await window.ospeli.core.listEntities('ward')).map((w) => w.id));
  await cmd(page, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await cmd(page, 'ospeli_agents_add', { name: 'rx-bot', role: 'pharmacy-technician', wards, days: 30 }, 'coo');
  const q = await cmd(page, 'ospeli_pharmacy_queue_list', { limit: 300 }, 'pharmacy-technician');
  const r = q.requests.find((x) => x.section === 'working' && x.state === 'raised');
  assert.ok(r, 'the example has a raised request waiting');
  const out = await page.evaluate(([id, st]) => window.ospeli.run('ospeli_pharmacy_request_step', { requestId: id, step: 'hold', reason: 'waiting-for-ward', expectedState: st }, { agent: 'rx-bot', role: 'pharmacy-technician' }), [r.id, r.state]);
  assert.equal(out.status, 'proposed', JSON.stringify(out));
  return out.proposal.id;
}

for (const width of [390, 1280]) {
  test(`#238 at ${width} px: Now links to the waiting pharmacy proposal and one tap opens it`, async () => {
    const touch = width < 500;
    const { context, page, errors } = await openPage(env, { width, touch, clock: CLOCK, path: '#/home', department: 'pharmacy' });
    const id = await agentProposes(page);
    await setRole(page, 'pharmacy-manager');
    await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'pharmacy-manager');
    await page.evaluate(() => { location.hash = '#/home'; });
    const card = page.locator('main [data-test="decisions-waiting"]');
    await card.waitFor({ timeout: 10000 }).catch(async () => assert.fail(`Now shows no "Waiting for your decision" for the pharmacy manager: ${(await page.locator('main').innerText()).slice(0, 600)}`));
    const links = await card.locator('a').evaluateAll((as) => as.map((a) => [a.getAttribute('href'), a.innerText.replace(/\s+/g, ' ').trim()]));
    const rx = links.filter(([href]) => /^#\/pharmacy(\/|$)/.test(href));
    assert.equal(rx.length, 1, `one link to the pharmacy proposal on Now: ${JSON.stringify(links)}`);
    const [href, text] = rx[0];
    assert.match(text, /^Pharmacy\b.*: 1 proposal$/, text);
    const link = card.locator(`a[href="${href}"]`);
    const box = await link.boundingBox();
    if (touch) assert.ok(box.height >= 44, `the link is a 44 px target (${box.height})`);
    await (touch ? link.tap() : link.click());
    const screen = href.split('/')[2];
    await page.waitForSelector(`main .mod-pharmacy${screen ? `[data-screen="${screen}"]` : ''}`);
    const item = page.locator(`main [data-test="proposals"] .proposal-item[data-proposal="${id}"]`);
    await item.waitFor({ timeout: 10000 }).catch(async () => assert.fail(`${href}: the proposal is not on the screen the link opens: ${(await page.locator('main').innerText()).slice(0, 600)}`));
    assert.equal(await item.locator('[data-cmd="ospeli_proposals_accept"]').count(), 1, 'Accept is on the card');
    assert.doesNotMatch(await item.innerText(), /ospeli_/, 'no command name on the card');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
