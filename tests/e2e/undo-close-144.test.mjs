// ospeli/ospeli#144 (with #151 point 8, #155 point 1; panel decision 2026-12-27 item 1) in the browser: a
// mistaken close at the desk is undone with one tap. (1) The Clinic queue: "Left before being seen" tapped on
// the wrong walk-in; "Closed by mistake?", "Undo Left before being seen": back to waiting, arrival time kept;
// the close and the undo both in the log; left before being seen down by one, corrections up by one. The
// next day the close stands: no Undo is offered. (2) Clinic day's close-out the next morning (Yesterday,
// RUNBOOK 4.3): "Seen, no times" tapped on the wrong row is undone that morning, and the row is open again.
// 390x844, touch; made-up site names (the own set-up's defaults), patient codes only.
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

async function deskPhone() {
  const opened = await openPage(env, { width: 390, height: 844, touch: true, clock: at(MON, '07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  const { page } = opened;
  await page.evaluate(async () => {
    const core = window.ospeli.core;
    const { runCommand } = await import('/app/core/commands.js');
    const own = await import('/app/core/own-setup.js');
    await core.reset('outpatient-manager');
    await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
    await core.setMeta('role', 'clinic-receptionist');
    await core.setMeta('department', 'outpatients');
  });
  await reloadAt(page, at(MON, '09:00'));
  const desk = (name, input) => page.evaluate(async ([n, i]) => {
    const { runCommand } = await import('/app/core/commands.js');
    return runCommand(window.ospeli.core, n, i, { type: 'human', role: 'clinic-receptionist' });
  }, [name, input]);
  const sessionId = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === PLACE).sessionId;
  const types = (id) => page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => e.type), id);
  const figures = async (date) => {
    const c = (await desk('ospeli_clinics_day_summary', { date, days: 1 })).clinics.find((x) => x.sessionId === sessionId);
    return { left: c.leftBeforeSeen, corrections: c.corrections, undoCloses: c.undoCloses };
  };
  return { ...opened, desk, sessionId, types, figures };
}

test('#144 at 390x844: a mistaken "Left before being seen" on the Clinic queue is undone with one tap the same day, and stands the next day', async () => {
  const { context, page, errors, desk, sessionId, types, figures } = await deskPhone();
  try {
    const id = (await desk('ospeli_clinics_add_here', { sessionId })).appointmentId;
    const arrivedAt = (await desk('ospeli_clinics_queue', { sessionId })).patients.find((x) => x.appointmentId === id).arrivedAt;
    await page.clock.setSystemTime(at(MON, '09:30'));
    await setRole(page, 'clinic-receptionist');
    await page.evaluate(() => { location.hash = '#/clinics/queue'; });
    await page.waitForSelector('#main .cl[data-screen="queue"] [data-test="clinic"]', { timeout: 30000 });
    const chip = page.locator(`#main .cl-pick button[data-session="${sessionId}"]`);
    if (await chip.count()) { await read(page); await chip.tap(); }
    const row = `#main .cl-row[data-appointment="${id}"]`;
    await page.waitForSelector(`${row}[data-state="arrived"]`, { timeout: 30000 });
    await read(page); await page.locator(`${row} details[data-test="left"] > summary`).tap();
    await read(page); await page.locator(`${row} details[data-test="left"] button[data-cmd="ospeli_slots_cancel"]:not([data-test])`).tap();
    await page.waitForSelector(`${row}[data-state="cancelled"]`, { timeout: 15000 });
    assert.deepEqual(await figures(MON), { left: 1, corrections: 0, undoCloses: [id] });

    const box = page.locator(`${row} details[data-test="wrong-closed"]`);
    assert.equal((await box.locator('summary').textContent()).trim(), 'Closed by mistake?');
    await read(page); await box.locator('summary').tap();
    const undo = box.locator('[data-test="undo-left"]');
    assert.equal((await undo.textContent()).trim(), 'Undo Left before being seen');
    const fit = await tapsFit(page, `${row} details[data-test="wrong-closed"] summary, ${row} [data-test="undo-left"]`);
    assert.deepEqual(fit, { sw: 0, small: [] }, 'no sideways scroll; the summary and the button are at least 44 px tall');
    await read(page); await undo.tap();
    await page.waitForSelector(`${row}[data-state="arrived"]`, { timeout: 15000 });

    assert.deepEqual(await types(id), ['appointment.booked', 'appointment.arrived', 'appointment.cancelled', 'appointment.step-undone'], 'the close and the undo both stay in the log');
    assert.deepEqual(await figures(MON), { left: 0, corrections: 1, undoCloses: [] }, 'left before being seen down by one, corrections up by one');
    const p = (await desk('ospeli_clinics_queue', { sessionId })).patients.find((x) => x.appointmentId === id);
    assert.deepEqual([p.state, p.arrivedAt], ['arrived', arrivedAt], 'back to waiting; the arrival time is kept');

    // Closed again; the next morning the close stands: no Undo offered, and the command refuses.
    await page.clock.setSystemTime(at(MON, '09:40'));
    await desk('ospeli_slots_cancel', { appointmentId: id, by: 'patient', reason: 'Left before being seen' });
    await reloadAt(page, at(TUE, '08:30'));
    assert.deepEqual(await figures(MON), { left: 1, corrections: 1, undoCloses: [] });
    assert.equal((await desk('ospeli_clinics_queue', { sessionId })).patients.find((x) => x.appointmentId === id).mayUndo, false);
    const refused = await page.evaluate(async (aid) => {
      const { runCommand } = await import('/app/core/commands.js');
      try { await runCommand(window.ospeli.core, 'ospeli_slots_step_correct', { appointmentId: aid, undo: 'left' }, { type: 'human', role: 'clinic-receptionist' }); return null; } catch (err) { return err.code; }
    }, id);
    assert.equal(refused, 'conflict', 'the next day the command refuses too');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('#144 at 390x844: on Clinic day the next morning, a "Seen, no times" tapped on the wrong row of yesterday\'s close-out is undone that morning', async () => {
  const { context, page, errors, desk, sessionId, types, figures } = await deskPhone();
  try {
    const id = (await desk('ospeli_clinics_add_here', { sessionId })).appointmentId;
    await reloadAt(page, at(TUE, '08:30'));
    await setRole(page, 'clinic-receptionist');
    await go(page, `#/clinics/summary/${MON}`, `[data-test="close-out"] li[data-appointment="${id}"][data-state="arrived"]`);
    const row = `[data-test="close-out"] li[data-appointment="${id}"]`;
    await read(page); await page.locator(`${row} [data-test="seen-no-times"]`).tap();
    await page.waitForSelector(`${row}[data-state="closed"] details[data-test="wrong-closed"]`, { timeout: 30000 });
    // Behind "Closed by mistake?", so a second tap on the spot just closed undoes nothing.
    await read(page); await page.locator(`${row} details[data-test="wrong-closed"] > summary`).tap();
    const undo = page.locator(`${row} [data-test="undo-seen-no-times"]`);
    assert.equal((await undo.textContent()).trim(), 'Undo Seen, no times');
    assert.deepEqual(await tapsFit(page, `${row} details[data-test="wrong-closed"] summary, ${row} [data-test="undo-seen-no-times"]`), { sw: 0, small: [] });
    await read(page); await undo.tap();
    await page.waitForSelector(`${row}[data-state="arrived"] [data-test="seen-no-times"]`, { timeout: 30000 });
    assert.deepEqual(await types(id), ['appointment.booked', 'appointment.arrived', 'appointment.seen-no-times', 'appointment.step-undone']);
    assert.deepEqual(await figures(MON), { left: 0, corrections: 1, undoCloses: [] });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
