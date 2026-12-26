// ospeli/ospeli#467 item 4 at 360x740: a reason given for the wait under way ("Mark a moment", then a
// reason; ospeli_walks_reason of "open") on a walk then finished while still waiting is said on the
// Result under that walk's bar and in Copy as text, in plain words; no step is given it as its own.
// Synthetic imaging visit; the page's clock is pinned and moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { ME } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const WORDS = 'Reason noted on the wait when the walk was finished: Room or equipment.';
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);

async function walkFinishedWaiting(page, mapId = null) {
  const tick = (s) => page.clock.fastForward(s * 1000);
  await run(page, 'ospeli_walks_start', { ...(mapId ? { mapId } : { title: 'Outpatient CT', department: 'imaging' }), guidanceSeen: true });
  // "Arrived" (list step 1) is a one-tap moment: the clock starts there.
  await tick(20); await run(page, 'ospeli_walks_step_start', { listStep: 1 });
  // A repeat walk stops after step 3, waiting for step 4 (the map's list ends at step 4 here).
  for (const n of mapId ? [2, 3] : [2, 3, 4]) { await tick(40); await run(page, 'ospeli_walks_step_start', { listStep: n }); await tick(60); await run(page, 'ospeli_walks_step_done'); }
  await tick(200);
  await run(page, 'ospeli_walks_wait_note');
  await run(page, 'ospeli_walks_reason', { of: 'open', reason: 'room-equipment' });
  await tick(100);
  return (await run(page, 'ospeli_walks_finish', mapId ? { leftover: 'not-seen' } : {})).mapId;
}
async function copied(page) {
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.tap('[data-test="result-copy"]');
  await page.waitForFunction(() => window.__copied);
  return page.evaluate(() => window.__copied);
}

test('360x740: a first walk finished while waiting, with a reason for that wait: the Result and Copy as text say it', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', width: 360, height: 740 });
  const mapId = await walkFinishedWaiting(page);
  await page.goto(`${env.appUrl}#/process/${mapId}`);
  await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  assert.equal((await page.textContent('[data-test="bar-end-reason"]')).replace(/\s+/g, ' ').trim(), WORDS);
  const size = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-test="bar-end-reason"]')).fontSize));
  assert.ok(size >= 15, `15 px text (${size})`);
  assert.equal(await page.locator('[data-test="row-reason"], [data-test="cell-reason"]').count(), 0, 'no step is given the reason as its own');
  const t = await copied(page);
  assert.ok(t.includes(WORDS), 'Copy as text says it');
  // A second walk of the same map, finished waiting with a reason too: both walks say it under their own bar.
  await page.clock.fastForward(26 * 3600 * 1000);
  await walkFinishedWaiting(page, mapId);
  await page.goto(`${env.appUrl}#/process`);
  await page.goto(`${env.appUrl}#/process/${mapId}`);
  await page.waitForSelector('[data-test="result-table"] th:nth-of-type(3)');
  assert.deepEqual((await page.locator('[data-test="bar-end-reason"]').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim()), [WORDS, WORDS]);
  assert.deepEqual(errors, []);
  await context.close();
});
