// #399 re-review r5 (option B, phones on their own): the front desk phone holds the clinic taps, so
// after it taps a patient in, its Now shows "Last backup of this phone" like a manager's; saving the
// weekly file counts as a backup and the line names the file that puts the phone back. Since the
// backup reminder (panel call 16 Dec 2026) the line is on its Now from the end of own set-up, before
// it holds anything. Own set-up, defaults; fixed clock; synthetic data only.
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
const nowDrawn = async (page) => {
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForSelector('#main [data-test="now-handover"]');
  await page.waitForFunction(() => !document.querySelector('#main [data-test="now-handover"][data-counting]') && document.documentElement.dataset.ready === 'true', null, { timeout: 30000 });
  await page.waitForTimeout(500); // the own set-up check runs after the strip
};
const line = (page) => page.locator('#main [data-test="now-handover"] [data-test="backup-age"]');

test('done_when (#399 r5) at 390x844: the front desk phone of an own set-up shows its last backup on Now once it holds clinic taps; a weekly file save resets it and the line names that file', { timeout: 240000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  await setRole(page, 'clinic-receptionist');

  // Nothing held yet: since the backup reminder (panel call 16 Dec 2026) the line is on the desk's Now
  // from the end of own set-up, before any tap.
  await nowDrawn(page);
  await line(page).waitFor();
  assert.match(await line(page).innerText(), /^Last backup of this phone: none yet\./, 'the backup reminder is on from set-up');

  // One walk-in, tapped in at the desk.
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);
  for (const sel of ['#main [data-test="add-here"]', '#main [data-test="add-clinic"][data-service="general-medicine"]', '#main [data-test="add-walk-in"]']) { await read(page); await page.locator(sel).first().tap(); }
  await page.waitForSelector('#main [data-test="here-now"] .cl-row[data-state="arrived"]');

  await nowDrawn(page);
  await line(page).waitFor();
  assert.match(await line(page).innerText(), /^Last backup of this phone: none yet\./);

  // The weekly file, saved as the Data page saves it: both parts record their save.
  await page.evaluate(async () => {
    const { weekFileFrom } = await import(new URL('core/week-pool.js', location.href).href);
    await weekFileFrom(window.ospeli.core, { type: 'human', role: 'clinic-receptionist' });
  });
  await nowDrawn(page);
  await line(page).waitFor();
  assert.equal((await line(page).innerText()).replace(/\s+/g, ' ').trim(), "Last backup of this phone: today. The weekly file of 10 Nov puts back this phone's walks and clinic taps.");
  assert.deepEqual(errors, []);
  await context.close();
});
