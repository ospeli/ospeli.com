// #501 item 4 at 390x844: the front desk phone's clock is put back an hour while a walk-in waits. The top
// bar says so, the phone's log keeps it, and once the patient is called in Clinic day's wait to be seen
// says one wait ran across the clock change. Own set-up, defaults; fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T10:00:00Z'; // a Tuesday, 10:00 on a phone set to UTC: inside 08:00-16:00
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });
const toQueue = async (page) => { await page.evaluate(() => { location.hash = '#/clinics/queue'; }); await onQueue(page); };

test('done_when (#501 item 4): a clock put back on the desk phone shows a warning, is written to the log, and the wait it touches is marked on Clinic day', { timeout: 240000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  await setRole(page, 'clinic-receptionist');

  // One walk-in, tapped in at the desk.
  await toQueue(page);
  for (const sel of ['#main [data-test="add-here"]', '#main [data-test="add-clinic"][data-service="general-medicine"]', '#main [data-test="add-walk-in"]']) { await read(page); await page.locator(sel).first().tap(); }
  await page.waitForSelector('#main [data-test="here-now"] .cl-row[data-state="arrived"]');
  assert.equal(await page.locator('[data-test="clock-jump"]:visible').count(), 0, 'no warning before the clock moves');

  // Someone puts the phone's clock back an hour (the page's own steady clock does not move).
  await page.clock.setSystemTime(new Date(Date.parse(CLOCK) - 55 * 60e3));
  await page.clock.runFor(21000);
  const bar = page.locator('[data-test="clock-jump"]');
  await bar.waitFor({ state: 'visible', timeout: 10000 });
  assert.match(await bar.innerText(), /This phone's clock went back 55 min at about \d\d:\d\d\. Tell the site lead\./);
  const logged = await page.evaluate(async () => {
    const core = window.ospeli?.core;
    return core ? (await core.auditLog()).filter((e) => e.action === 'clock.went-back').map((e) => e.detail) : null;
  });
  assert.ok(logged, 'test hook'); { assert.equal(logged.length, 1); assert.ok(logged[0].minutes <= -55 && Number.isInteger(logged[0].eventSeq) && logged[0].eventSeq > 0); }

  // The nurse calls the patient in after the change.
  await setRole(page, 'clinic-nurse');
  await toQueue(page);
  await read(page);
  await page.locator('#main [data-step="called"]').first().tap();
  await page.waitForSelector('#main .cl-row[data-state="called"], #main [data-test="called-list"]', { timeout: 20000 }).catch(() => {});

  // Clinic day's wait to be seen says the one wait ran across the change.
  await setRole(page, 'outpatient-manager');
  await page.evaluate(() => { location.hash = '#/clinics/summary'; });
  const sub = page.locator('#main [data-measure="wait"] [data-test="sm-sub"]').first();
  await sub.waitFor({ timeout: 60000 });
  assert.match(await sub.innerText(), /1 of 1 wait ran across this phone's clock going back, so it may be wrong\./);
  assert.deepEqual(errors, []);
  await context.close();
});
