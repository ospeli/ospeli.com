// #102 (Critic, 20 Nov 2026), on screen at 390 px: one step, then during the wait the phone's clock
// is set forward an hour, then a second step. The map said "Longest wait: 1 h before Step 2" with no
// notice. The time is kept as tapped; the map now says to check the phone's time beside it.
// Synthetic walk on a clock the test moves by hand; no real walk is read.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const state = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk"]')?.dataset.state === w, want);

test('#102: a clock set forward during a wait: the map keeps the hour and says to check the phone\'s time (390px)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process', clock: '2026-11-20T09:00:00Z', touch: true });
  await page.waitForSelector('[data-test="walk-card"]');
  await page.tap('[data-test="walk-start"]');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  await page.clock.runFor(5000);
  await page.tap('[data-test="walk-main"]'); await state(page, 'step');
  await page.clock.runFor(60000);
  await page.tap('[data-test="walk-main"]'); await page.waitForSelector('[data-test="walk-sheet"]');
  await page.tap('[data-chip="name"]:text-is("Checked in at reception")');
  await page.tap('[data-chip="role"]:text-is("Reception")');
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  await page.clock.runFor(30000);
  await page.clock.setSystemTime(new Date(Date.parse('2026-11-20T09:01:35Z') + 3600000)); // the clock jumps forward an hour
  await page.clock.runFor(1000);
  await page.tap('[data-test="walk-main"]'); await state(page, 'step');
  await page.clock.runFor(20000);
  await page.tap('[data-test="walk-main"]'); await page.waitForSelector('[data-test="walk-sheet"]');
  await page.tap('[data-chip="name"]:text-is("Seen by a nurse")');
  await page.tap('[data-chip="role"]:text-is("Nurse")');
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  await page.tap('[data-test="walk-finish"]');
  await page.tap('[data-test="walk-finish-yes"]');
  await page.waitForSelector('[data-test="walk-answer"]');
  const answer = (await page.textContent('[data-test="walk-answer"]')).replace(/\s+/g, ' ');
  // The hour is kept as tapped: Ospeli cannot tell it from a real wait, and does not change it.
  assert.match(answer, /Longest wait: 1 h/);
  assert.match(answer, /1 h 2 min start to finish/);
  // The note sits next to the answer, before the totals.
  assert.equal(await page.locator('[data-test="walk-clock-check"]').count(), 1, `no clock note on the answer: "${answer}"`);
  assert.match(await page.textContent('[data-test="walk-clock-check"]'), /check the phone's time/i);
  // The guide on Edit map says it too.
  await page.tap('[data-test="tab-edit"]');
  await page.waitForSelector('[data-test="tab-edit"][aria-selected="true"]');
  assert.match(await page.textContent('[data-test="guide"]'), /check the phone's time/i);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});
