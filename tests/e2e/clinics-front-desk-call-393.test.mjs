// ospeli/ospeli#393 (founder decision, 6 Dec 2026, pilot answers row 7): at the polyclinic the
// front desk can tap "Call in", not only the Clinic nurse, so the wait to be seen is measured even
// when no nurse has a phone. Finished stays with the nurse. On a 390 x 844 phone at Example Polyclinic:
// - the Clinic receptionist sees Call in on a patient under "Here now", taps it, and the event has her
//   role; "Called in by mistake?" then Undo Call in sends the patient back to waiting, by her role;
// - the Clinic nurse still calls in.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning clinics running
const phone = () => openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
const events = (page, id) => page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => [e.type, e.actorRole]), id);
const queueRow = (page, id) => page.evaluate(async (a) => {
  const { runCommand } = await import('/app/core/commands.js');
  const q = await runCommand(window.ospeli.core, 'ospeli_clinics_queue', {}, { type: 'human', role: 'clinic-nurse' });
  return q.patients.find((p) => p.appointmentId === a);
}, id);

test('#393 at 390 px: the clinic receptionist calls in a patient under "Here now", with her role; Undo Call in works for her; Finished stays with the nurse', async () => {
  const { context, page, errors } = await phone();
  await setRole(page, 'clinic-receptionist');
  await page.waitForSelector('.cl[data-screen="queue"][data-role="clinic-receptionist"] [data-test="here-now"]');
  const row = page.locator('[data-test="here-now"] > li[data-state="arrived"]').first();
  const id = await row.getAttribute('data-appointment');
  const call = page.locator(`[data-appointment="${id}"] [data-step="called"]`);
  assert.equal(await call.count(), 1, 'Call in is on a patient here now');
  const box = await call.boundingBox();
  assert.ok(box.height >= 44, `Call in is a 44 px target (${box.height})`);
  const arrivedAt = (await queueRow(page, id)).arrivedAt;
  await call.tap();
  await page.waitForSelector(`[data-appointment="${id}"][data-state="called"]`);
  assert.deepEqual((await events(page, id)).at(-1), ['appointment.called', 'clinic-receptionist']);
  assert.equal(await page.locator(`[data-appointment="${id}"] [data-step="finished"]`).count(), 0, 'Finished stays with the nurse');
  // Called in by mistake: undo, by the same role.
  const here = page.locator(`[data-appointment="${id}"]`);
  await here.locator('[data-test="wrong-called"] > summary').tap();
  await here.locator('[data-test="undo-called"]').tap();
  await page.waitForSelector(`[data-appointment="${id}"][data-state="arrived"]`);
  assert.deepEqual((await events(page, id)).slice(-2), [['appointment.called', 'clinic-receptionist'], ['appointment.step-undone', 'clinic-receptionist']]);
  const p = await queueRow(page, id);
  assert.deepEqual([p.state, p.arrivedAt, p.calledAt], ['arrived', arrivedAt, null], 'back to waiting; the arrival time is kept');
  assert.equal(await page.locator(`[data-appointment="${id}"] [data-step="called"]`).count(), 1, 'Call in is offered again');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, true, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#393 at 390 px: the clinic nurse still calls in at Example Polyclinic', async () => {
  const { context, page, errors } = await phone();
  await setRole(page, 'clinic-nurse');
  await page.waitForSelector('.cl[data-screen="queue"][data-role="clinic-nurse"] [data-test="queue"]');
  const call = page.locator('[data-step="called"]').first();
  const id = await call.locator('xpath=ancestor::li[1]').getAttribute('data-appointment');
  await call.tap();
  await page.waitForSelector(`[data-appointment="${id}"][data-state="called"]`);
  assert.deepEqual((await events(page, id)).at(-1), ['appointment.called', 'clinic-nurse']);
  assert.equal(await page.locator(`[data-appointment="${id}"] [data-step="finished"]`).count(), 1, 'the nurse still has Finished');
  assert.deepEqual(errors, []);
  await context.close();
});
