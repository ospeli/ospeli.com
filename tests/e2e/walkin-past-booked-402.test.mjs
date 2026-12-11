// ospeli/ospeli#402 (the row gap left open by re-reviews r3 to r5): a walk-in has no booked time, so
// its queue row must never say "past booked time". The wait is one wait, from the Arrived tap (7 Dec
// founder rule, #365): a walk-in that waited 40 minutes read "Waiting 40 min since arriving · walk-in,
// arrived 14:00 · past booked time: 40 min", the same wait twice under two names.
// done_when: a walk-in row never shows [data-test="past-booked"], at any wait (here 40 min); a
// booked patient who arrived early and is still waiting past the booked time keeps the line.
// Synthetic data only: the own set-up's default names. 390x844, touch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, 14:00 on a phone set to UTC: inside 08:00-16:00
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });

test('done_when (#402 row gap) at 390x844: after 40 min a walk-in row says its wait once, with no "past booked time"; a booked patient past the booked time keeps the line', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);

  const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); };
  // A walk-in at 14:00, and a patient booked for 14:15 who is here early (14:00).
  await tap('#main [data-test="add-here"]');
  await page.waitForSelector('#main [data-test="add-panel"]');
  await tap('#main [data-test="add-clinic"][data-service="general-medicine"]');
  await tap('#main [data-test="add-walk-in"]');
  await page.waitForFunction(() => document.querySelectorAll('#main [data-test="here-now"] .cl-row[data-state="arrived"]').length === 1);
  const walkId = await page.getAttribute('#main [data-test="here-now"] .cl-row[data-state="arrived"]', 'data-appointment');
  await tap('#main [data-test="add-here"]');
  await page.waitForSelector('#main [data-test="add-panel"]');
  await tap('#main [data-test="add-clinic"][data-service="general-medicine"]');
  await tap('#main [data-test="add-booked"][data-slot="14:15"]');
  await page.waitForFunction(() => document.querySelectorAll('#main [data-test="here-now"] .cl-row[data-state="arrived"]').length === 2);

  // 40 minutes later, nobody called in yet. Leave the queue and come back so it is drawn afresh.
  await page.clock.fastForward(40 * 60e3);
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);
  await page.waitForFunction((id) => /Waiting 4\d min/.test(document.querySelector(`#main .cl-row[data-appointment="${id}"]`)?.textContent || ''), walkId);

  const walk = page.locator(`#main .cl-row[data-appointment="${walkId}"]`);
  const walkText = (await walk.textContent()).replace(/\s+/g, ' ');
  assert.match(walkText, /Waiting 4\d min since arriving · walk-in, arrived 14:0\d/, `the wait from the Arrived tap (${walkText})`);
  assert.equal(await walk.locator('[data-test="past-booked"]').count(), 0, `a walk-in has no booked time to be past (${walkText})`);
  assert.doesNotMatch(walkText, /booked time/, 'no booked-time words on a walk-in row');

  const booked = page.locator(`#main [data-test="here-now"] .cl-row[data-state="arrived"]:not([data-appointment="${walkId}"])`);
  const bookedText = (await booked.textContent()).replace(/\s+/g, ' ');
  assert.match(bookedText, /booked 14:15, arrived 14:0\d/);
  assert.equal(await booked.locator('[data-test="past-booked"]').count(), 1, `the booked patient keeps "past booked time" (${bookedText})`);
  assert.match(bookedText, /past booked time: 2\d min/, 'counted from the booked time, not the early arrival');
  assert.deepEqual(errors, []);
  await context.close();
});
