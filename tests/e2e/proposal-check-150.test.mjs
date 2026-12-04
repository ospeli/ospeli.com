// ospeli/ospeli#150 points 1 and 2, the agent's path: an agent's meal count with more delivered than
// ordered, and its linen count far over the fill-to level, are queued as proposals. The card now says
// the same plain-words check a person gets on their own screen, beside Accept; the person still
// decides, and Accept saves what was proposed. Nothing new is stored. Synthetic site.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil, queueOld } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

async function propose(page) {
  return page.evaluate(async () => {
    const { runCommand } = await import('./core/commands.js');
    const core = window.ospeli.core;
    const wards = (await core.listEntities('ward')).map((w) => w.id);
    await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((id) => [id, true])) }, { type: 'human', role: 'coo' });
    await runCommand(core, 'ospeli_agents_add', { name: 'ward-helper', role: 'ward-nurse', wards, days: 30 }, { type: 'human', role: 'ops-manager' });
    const as = { agent: 'ward-helper', role: 'ward-nurse' };
    // Since #227 a meal count and a stock count are people only: the agent's call is refused.
    return window.ospeli.run('ospeli_support_meals_record', { wardId: 'ward-a1', meal: 'midday', ordered: 20, delivered: 25, returned: 3 }, as).then(() => 'queued', (e) => e.code);
  });
}
// Proposals queued before #227 still wait on the card with the person's check beside Accept.
async function queuedBefore(page) {
  const as = { agent: 'ward-helper', role: 'ward-nurse' };
  const out = [];
  out.push(await queueOld(page, 'ospeli_support_meals_record', { wardId: 'ward-a1', date: '2026-11-10', meal: 'midday', ordered: 20, delivered: 25, returned: 3 }, as));
  out.push(await queueOld(page, 'ospeli_support_meals_record', { wardId: 'ward-a1', date: '2026-11-10', meal: 'evening', ordered: 20, delivered: 19, returned: 2 }, as));
  out.push(await queueOld(page, 'ospeli_stock_count', { placeId: 'ward-a1', lines: [{ itemId: 'bed-sheet', qty: 99999 }] }, as));
  return out.map((o) => o.status);
}

for (const width of [360, 390, 1280]) {
  test(`#150: an agent's odd meal and linen counts carry the person's check on the card; since #227 Accept on one queued before writes nothing (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: width < 500, clock: '2026-11-10T14:00:00Z', path: '#/home' });
    await setRole(page, 'ward-nurse');
    await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'ward-nurse');
    assert.equal(await propose(page), 'forbidden', 'an agent\'s meal count is refused (#227)');
    assert.deepEqual(await queuedBefore(page), ['proposed', 'proposed', 'proposed']);
    await page.evaluate(() => { location.hash = '#/support/linen'; });
    await page.waitForFunction(() => document.querySelectorAll('[data-test="proposals"] .proposal-item').length === 3, undefined, { timeout: 10000 });
    const items = await page.locator('[data-test="proposals"] .proposal-item').evaluateAll((li) => li.map((x) => ({
      text: x.querySelector('b').innerText,
      check: x.querySelector('[data-test="proposal-check"]')?.innerText || null,
      describedBy: x.querySelector('[data-cmd="ospeli_proposals_accept"]')?.getAttribute('aria-describedby') || null,
      checkId: x.querySelector('[data-test="proposal-check"]')?.id || null,
    })));
    const meal = items.find((it) => /midday meal/.test(it.text));
    const fine = items.find((it) => /evening meal/.test(it.text));
    const linen = items.find((it) => /^Linen count: /.test(it.text));
    assert.ok(meal && fine && linen, JSON.stringify(items));
    assert.equal(meal.check, 'Check before you accept: delivered (25) is more than ordered (20). Is that right?');
    assert.match(linen.check, /^Check before you accept: 99999 of bed sheet[^:]*fill-to level \d+[^:]*: more than 10 times the level\. Is that right\?$/);
    assert.equal(fine.check, null, 'a count with nothing odd has no check');
    // A screen reader hears the check with Accept.
    assert.equal(meal.describedBy, meal.checkId);
    assert.equal(linen.describedBy, linen.checkId);
    // Readable and inside the screen at phone width.
    const box = await page.locator('[data-test="proposal-check"]').first().evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), right: el.getBoundingClientRect().right, vw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth }));
    assert.ok(box.size >= 15, `text ${box.size}px`);
    assert.ok(box.right <= box.vw && box.sw <= box.vw, JSON.stringify(box));
    // The person decides: Accept saves the numbers as proposed.
    await page.locator('[data-test="proposals"] .proposal-item', { hasText: 'midday meal' }).locator('[data-cmd="ospeli_proposals_accept"]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-test="proposals"] .proposal-item').length === 2, undefined, { timeout: 10000 });
    // Since #227 the count is people only, so Accept on a proposal queued before writes nothing (expired).
    const decided = await page.evaluate(async () => (await window.ospeli.core.proposals()).filter((p) => p.command === 'ospeli_support_meals_record' && p.input.meal === 'midday').map((p) => p.status));
    assert.deepEqual(decided, ['expired']);
    const saved = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'support.meals-recorded' })).filter((e) => e.data.date === '2026-11-10' && e.data.meal === 'midday' && e.data.delivered === 25).length);
    assert.equal(saved, 0, 'nothing was saved from the agent\'s count');
    // Nothing new is stored on a proposal.
    const stored = await page.evaluate(async () => { const { runCommand } = await import('./core/commands.js'); return (await runCommand(window.ospeli.core, 'ospeli_proposals_list', { limit: 50 }, { type: 'human', role: 'ops-manager' })).proposals; });
    assert.ok(stored.every((p) => !('warning' in p) && !('check' in p)), 'no new field on stored proposals');
    if (width === 390) await page.screenshot({ path: `${process.env.SHOT_DIR || '/tmp'}/proposal-check-150-${width}.png`, fullPage: false });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
