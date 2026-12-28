// ospeli/ospeli#259 point 2 (design audit 4 Dec 2026; panel decision 28 Dec 2026, item 5 (A)), on a phone at
// 360 by 740. A lab walk: the clinic phones about the sample in the wait before "Booked in", and the person
// walking logs it as an extra step ticked "Only a call, message or form". Walk 1 is made through the
// commands and keeps the call. Walk 2, on the screen, opens on "step 1 of 9": its list is the lab's nine
// steps, and the call is never offered. Synthetic walks only; the page's clock is moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const ME = { type: 'human', role: 'ops-manager' };
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const main = '[data-test="walk-main"]';
const state = (page, s) => page.waitForSelector(`[data-test="walk"][data-state="${s}"]`);
const timed = (page, n) => page.waitForFunction((k) => document.querySelector(`[data-test="walk-list-row"][data-n="${k}"]`)?.dataset.state === 'timed', n);
const nextSays = async (page) => flat(await page.textContent('[data-test="walk-next"]'));

const CALL = 'Clinic phoned asking about sample';
const LIST = ['Sample taken', 'Labelled', 'Sent', 'Received in lab', 'Booked in', 'Prepared', 'Analysed', 'Result checked', 'Result released'];
const MOMENTS = [1, 4, 9];

async function walkOne(page) {
  const tick = (s) => page.clock.fastForward(s * 1000);
  const step = async (n) => { await tick(30); await run(page, 'ospeli_walks_step_start', { listStep: n }); if (!MOMENTS.includes(n)) { await tick(60); await run(page, 'ospeli_walks_step_done'); } };
  await run(page, 'ospeli_walks_start', { title: 'Blood sample', guidanceSeen: true, department: 'laboratory' });
  for (const n of [1, 2, 3, 4]) await step(n);
  await tick(40); await run(page, 'ospeli_walks_step_start'); await tick(20); await run(page, 'ospeli_walks_step_done');
  await run(page, 'ospeli_walks_step_name', { name: CALL, role: 'Lab reception', typed: true, msg: true });
  for (const n of [5, 6, 7, 8, 9]) await step(n);
  return (await run(page, 'ospeli_walks_finish', { namesConfirmed: true })).mapId;
}

test('360x740: walk 2 leaves walk 1\'s call off its list and opens on "step 1 of 9"; the call is never offered', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 740, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-28T09:00:00Z', department: 'laboratory' });
  const mapId = await walkOne(page);
  const [m] = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps')).maps);
  assert.equal(m.today.length, 10, 'walk 1 keeps the call as a step of its own');
  assert.deepEqual([m.today[4].name, !!m.today[4].inWait], [CALL, true]);

  await page.clock.fastForward(26 * 3600 * 1000);
  await page.goto(`${env.appUrl}#/process/${mapId}`);
  await page.waitForSelector('html[data-route]');
  await page.locator('[data-test="walk-again"]').first().tap();
  await page.waitForSelector('[data-test="walk-before"]');
  await page.tap('[data-test="walk-before-ok"]');
  await state(page, 'waiting');
  assert.deepEqual(await page.locator('[data-test="walk-list-row"] .wl-what b').allTextContents(), LIST, 'the lab\'s nine steps, no call');
  assert.match(await nextSays(page), /^Next: step 1 of 9 · /);
  assert.match(await nextSays(page), /Sample taken$/);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  // 1 Sample taken (a moment), 2 Labelled, 3 Sent, 4 Received in lab (a moment): then "Booked in", not the call.
  await page.clock.fastForward(20 * 1000); await page.tap(main); await timed(page, 1);
  assert.match(await nextSays(page), /^Next: step 2 of 9 · /);
  for (const n of [2, 3]) {
    await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'waiting'); await timed(page, n);
  }
  await page.clock.fastForward(30 * 1000); await page.tap(main); await timed(page, 4);
  assert.match(await nextSays(page), /^Next: step 5 of 9 · .*Booked in$/);
  assert.doesNotMatch(await page.textContent('[data-test="walk"]'), new RegExp(CALL));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});
