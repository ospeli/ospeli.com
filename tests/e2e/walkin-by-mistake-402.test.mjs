// ospeli/ospeli#402 (the part left open on 11 Dec): a walk-in added by mistake. On the clinic queue the
// receptionist opens "Left, or added by mistake?" on the walk-in's row and taps "Added by mistake: take
// off the list". The row leaves Here now and the visit is a cancel by the site ("Booked in error"), with
// no arrival, so it is never counted as a patient who left before being seen.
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


test('done_when (#402 undo a walk-in) at 390x844: the receptionist takes off a walk-in added by mistake in 3 taps; it is not "left before being seen"', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);

  const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); };
  await tap('#main [data-test="add-here"]');
  await page.waitForSelector('#main [data-test="add-panel"]');
  await tap('#main [data-test="add-clinic"][data-service="general-medicine"]');
  await tap('#main [data-test="add-walk-in"]');
  await page.waitForFunction(() => document.querySelectorAll('#main [data-test="here-now"] .cl-row[data-state="arrived"]').length === 1);
  const id = await page.getAttribute('#main [data-test="here-now"] .cl-row[data-state="arrived"]', 'data-appointment');
  const row = `#main .cl-row[data-appointment="${id}"]`;

  // Tap 1: open the box. Its title names both ways out.
  const box = page.locator(`${row} details[data-test="left"]`);
  assert.equal((await box.locator('summary').textContent()).trim(), 'Left, or added by mistake?');
  await read(page); await box.locator('summary').tap();
  assert.match((await page.locator(`${row} [data-test="walkin-mistake"]`).textContent()).replace(/\s+/g, ' '), /counted as a cancel, not as a patient who left/);
  // Tap 2: take it off.
  await tap(`${row} [data-test="walkin-mistake-btn"]`);
  await page.waitForFunction(() => document.querySelectorAll('#main [data-test="here-now"] .cl-row[data-state="arrived"]').length === 0, null, { timeout: 15000 });

  // In the log: a cancel by the site, "Booked in error", not "Left before being seen".
  const ev = await page.evaluate(async (aid) => {
    return (await window.ospeli.core.events({ type: ['appointment.cancelled'] })).filter((e) => e.subject === aid).map((e) => e.data);
  }, id);
  assert.deepEqual(ev.map((d) => [d.by, d.reason]), [['site', 'Booked in error']]);
  assert.deepEqual(errors, []);
  await context.close();
});
