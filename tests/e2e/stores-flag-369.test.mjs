// ospeli/ospeli#369: a stores issue with no Received after the set time was flagged only on the
// receiving place's count page. done_when: at Example Polyclinic, an issue with no Received after the
// set time shows, flagged, on the issuing store's screen (Requests and issues), in Stores "What is
// stuck", on the shift handover and on the manager's Now (a count, one tap to Stores). The polyclinic
// seed has at least one issued-not-received item. The test fails if the flag shows only on the
// receiving count page. 360, 390 and 1280 px on the issuing screen: no sideways scroll, 15 px text,
// 44 px targets. Fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T19:00:00Z'; // Friday 15:00 at the example sites
const SHOTS = process.env.OSPELI_SHOTS || null;
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const smallText = (page, root) => page.evaluate((sel) => {
  const out = [];
  for (const el of document.querySelectorAll(`${sel} *`)) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
}, root);
async function openStores(page, role, hash) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((target) => { const x = document.querySelector('.sto'); if (x) x.dataset.stale = 'true'; location.hash = target; }, hash);
  await page.waitForFunction((r) => { const x = document.querySelector('.sto'); return x && !x.dataset.stale && x.dataset.role === r && x.childElementCount > 1; }, role);
}
// The seeded issue(s) still on their way after the set time, from the read itself.
async function lateIssues(page) {
  const all = await cmd(page, 'ospeli_stock_requests', { state: 'all', limit: 200 }, 'ops-manager');
  return all.requests.filter((q) => q.notReceived);
}

test('Example Polyclinic: an issue with no Received after the set time is flagged on the store\'s screen, in What is stuck, on the handover and on the manager\'s Now', { timeout: 180000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, height: 900, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
  const late = await lateIssues(page);
  assert.ok(late.length >= 1, 'the polyclinic seed has at least one issue not received after the set time');
  const req = late[0];
  assert.equal(req.receiveWithinMinutes, 120);

  // The issuing side: the store's Requests and issues screen.
  await openStores(page, 'storekeeper', '#/stores/requests');
  const mine = page.locator(`[data-test="not-received-list"] [data-request="${req.id}"]`);
  await mine.waitFor();
  assert.equal(await mine.locator('[data-test="not-received"]').textContent(), 'Not received after 2 h');
  assert.match(await mine.innerText(), new RegExp(req.placeName.replace(/[()]/g, '\\$&')));

  // The manager's Stores overview: What is stuck.
  await openStores(page, 'ops-manager', '#/stores/manage');
  const stuck = page.locator(`[data-test="stuck"] [data-request="${req.id}"]`);
  await stuck.waitFor();
  assert.equal(await stuck.locator('[data-test="not-received"]').textContent(), 'Not received after 2 h');

  // The manager's Now: a count and one tap to Stores.
  await page.evaluate(() => { location.hash = '#/home'; });
  const card = page.locator('#main [data-test="needs-list"] a[data-page="stores"]');
  await card.waitFor({ timeout: 60000 });
  assert.match(await card.innerText(), new RegExp(`${late.length} issued, not received after 2 h`));
  assert.equal(await card.getAttribute('href'), '#/stores/manage');

  // The shift handover.
  await page.click('#main [data-test="now-handover-open"]');
  const row = page.locator(`#main [data-test="handover-open"] li[data-key="stock-arrival:${req.id}"]`);
  // #380 folds each kind under "All open items" to its count: one tap on the count shows its rows.
  const count = page.locator('#main [data-test="handover-open"] [data-kind="stock-arrival"] summary');
  await count.waitFor({ timeout: 60000 });
  await count.click();
  await row.waitFor({ timeout: 60000 });
  assert.match(await row.innerText(), /Not received after 2 h/);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [390, 844], [1280, 900]]) {
  test(`${width} px: the store's not-received list fits, with 15 px text and no sideways scroll`, { timeout: 120000 }, async () => {
    const phone = width < 1000;
    const { context, page, errors } = await openPage(env, { width, height, touch: phone, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
    await openStores(page, 'storekeeper', '#/stores/requests');
    const list = page.locator('[data-test="not-received-list"]');
    await list.waitFor();
    await list.scrollIntoViewIfNeeded();
    assert.deepEqual(await smallText(page, '[data-test="not-received-section"]'), [], 'no text under 15 px');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/stores-flag-${width}.png` }); }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
