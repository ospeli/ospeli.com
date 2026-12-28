// ospeli/ospeli#144 (panel decision 2026-12-28 item 4) in the browser: a patient seen but never marked
// Arrived is closed the next morning on Clinic day's close-out (Yesterday) as "Seen, no times", straight
// from booked: no "not built yet", no false missed appointment. The row's last button is "Seen, no times";
// the close stores no arrival time, counts as attended, and the clinic can be finished. "Closed by
// mistake?" undoes it back to booked that morning. 390x844, touch; made-up site names (the own set-up's
// defaults), patient codes only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const MON = '2026-11-09';
const TUE = '2026-11-10';
const PLACE = 'dept-own-1-consulting';
const at = (d, hhmm) => new Date(`${d}T${hhmm}:00.000Z`);
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const go = async (page, hash, sel) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x && document.documentElement.dataset.ready === 'true', hash);
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};
const reloadAt = async (page, when) => {
  await page.clock.setSystemTime(when);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
};
const tapsFit = (page, sel) => page.evaluate((s) => ({ sw: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  small: [...document.querySelectorAll(s)].filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.textContent.trim()) }), sel);

test('#144 at 390x844: the next morning, yesterday\'s close-out closes a booked patient as "Seen, no times": attended, no missed appointment, undone with one tap', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: at(MON, '07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await page.evaluate(async () => {
      const core = window.ospeli.core;
      const { runCommand } = await import('/app/core/commands.js');
      const own = await import('/app/core/own-setup.js');
      await core.reset('outpatient-manager');
      await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
      await core.setMeta('role', 'clinic-receptionist');
      await core.setMeta('department', 'outpatients');
    });
    await reloadAt(page, at(MON, '07:30'));
    const as = (role) => (name, input) => page.evaluate(async ([r, n, i]) => {
      const { runCommand } = await import('/app/core/commands.js');
      return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
    }, [role, name, input]);
    const clinic = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === PLACE);
    const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'referral' });
    const id = (await as('booking-clerk')('ospeli_slots_book', { sessionId: clinic.sessionId, slotTime: clinic.start, code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
    const summary = async () => (await as('clinic-receptionist')('ospeli_clinics_day_summary', { date: MON, days: 1 })).clinics.find((x) => x.sessionId === clinic.sessionId);

    // Tuesday morning: Monday's clinic was left open with the patient still booked.
    await reloadAt(page, at(TUE, '08:30'));
    await setRole(page, 'clinic-receptionist');
    const row = `[data-test="close-out"] li[data-appointment="${id}"]`;
    await go(page, `#/clinics/summary/${MON}`, `${row}[data-state="booked"]`);
    const hint = (await page.locator('[data-test="close-out"] [data-test="seen-not-arrived"]').textContent()).replace(/\s+/g, ' ');
    assert.match(hint, /^Seen on Mon 9 Nov but never marked Arrived\? Do not record a missed appointment: "Seen, no times" closes the visit as attended, with no arrival, call or finish time\.$/);
    assert.doesNotMatch(await page.locator('[data-test="close-out"]').textContent(), /not built yet/);
    const buttons = (await page.locator(`${row} button`).allTextContents()).map((t) => t.trim());
    assert.equal(buttons.at(-1), 'Seen, no times', 'last, so it is never the first tap');
    assert.match(buttons[0], /^Missed appointment/);
    assert.deepEqual(await tapsFit(page, `${row} button`), { sw: 0, small: [] }, 'no sideways scroll; each button at least 44 px tall');

    await read(page); await page.locator(`${row} [data-test="seen-no-times"]`).tap();
    await page.waitForSelector(`${row}[data-state="closed"]`, { timeout: 30000 });
    const closed = await page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => e.type), id);
    assert.deepEqual(closed, ['appointment.booked', 'appointment.seen-no-times']);
    let c = await summary();
    assert.deepEqual([c.attended, c.missed, c.noTimes, c.openCount, c.mayMarkHeld, c.undoCloses], [1, 0, 1, 0, true, [id]], 'attended, no missed appointment, nothing open: the clinic can be finished');

    // Tapped by mistake: "Closed by mistake?" undoes it that morning, back to booked.
    await read(page); await page.locator(`${row} details[data-test="wrong-closed"] > summary`).tap();
    const undo = page.locator(`${row} [data-test="undo-seen-no-times"]`);
    assert.equal((await undo.textContent()).trim(), 'Undo Seen, no times');
    assert.deepEqual(await tapsFit(page, `${row} details[data-test="wrong-closed"] summary, ${row} [data-test="undo-seen-no-times"]`), { sw: 0, small: [] });
    await read(page); await undo.tap();
    await page.waitForSelector(`${row}[data-state="booked"] [data-test="seen-no-times"]`, { timeout: 30000 });
    c = await summary();
    assert.deepEqual([c.attended, c.noTimes, c.openCount, c.corrections], [0, 0, 1, 1]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
