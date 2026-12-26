// ospeli/ospeli#467 item 2 at 360x740: the two-walk headline names a wait on each walk ("Longest
// wait moved"); the reason line names the reason recorded for each of those waits, with its walk,
// on the Result and in Copy as text. With a reason on only one, only that one is named.
// Synthetic imaging visit (result-seed.mjs); the page's clock is pinned and moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt, WALK1 } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const open = () => openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', width: 360, height: 740 });
const flat = (s) => s.replace(/\s+/g, ' ').trim();
// Walk 2: the longest wait moves to "Cannula or prep" (15 min); the scan waits 5 min.
const WALK2 = WALK1.map((s, i) => ({ wait: i === 3 ? 900 : i === 4 ? 300 : s.wait, work: s.work }));
async function seed(page, reasons) {
  await walkIt(page, WALK1);
  await page.clock.fastForward(26 * 3600 * 1000);
  await walkIt(page, WALK2, { mapId: 'map-001' });
  // The one tap on the walk that records a reason, set on the stored records.
  await page.evaluate(async (rs) => {
    const core = window.ospeli.core; const raw = await core.getMeta('process-maps');
    for (const [walk, stepId, reason] of rs) raw.maps[0].walks[walk].steps.find((s) => s.stepId === stepId).waitReason = reason;
    await core.setMeta('process-maps', raw);
  }, reasons);
  await page.goto(`${env.appUrl}#/process/map-001`);
  await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
}
async function copied(page) {
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.tap('[data-test="result-copy"]');
  await page.waitForFunction(() => window.__copied);
  return page.evaluate(() => window.__copied);
}

test('360x740: a reason on each walk\'s named wait: the headline names both, each with its walk; Copy as text says the same', async () => {
  const { context, page, errors } = await open();
  await seed(page, [[0, 'map-001-s5', 'room-equipment'], [1, 'map-001-s4', 'staff-busy']]);
  const head = flat(await page.textContent('[data-test="walk-longest"]'));
  assert.equal(head, 'Longest wait moved: walk 1, 10 min before “Scan”; walk 2, 15 min before “Cannula or prep”. Reasons recorded: walk 1, Room or equipment; walk 2, Staff busy elsewhere.');
  const t = await copied(page);
  assert.ok(t.includes('Reasons recorded: walk 1, Room or equipment; walk 2, Staff busy elsewhere.'), 'Copy as text names both reasons');
  assert.deepEqual(errors, []);
  await context.close();
});

test('360x740: a reason on only walk 2\'s named wait: only walk 2 is named; nothing is invented for walk 1', async () => {
  const { context, page, errors } = await open();
  await seed(page, [[1, 'map-001-s4', 'staff-busy']]);
  assert.equal(flat(await page.textContent('[data-test="walk-reason-said"]')), 'Reason recorded on walk 2: Staff busy elsewhere.');
  const t = await copied(page);
  assert.ok(t.includes('Reason recorded on walk 2: Staff busy elsewhere.'));
  assert.doesNotMatch(t, /Reasons? recorded on walk 1|walk 1, Room/);
  assert.deepEqual(errors, []);
  await context.close();
});
