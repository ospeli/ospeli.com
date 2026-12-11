// ospeli/ospeli#402 (the part left open on 11 Dec): a walk-in added by mistake. The desk takes it off
// today's list as a cancel by the site, "Booked in error". It is then a cancel, not a patient who left
// before being seen, so the arrival is cleared and every count that reads "cancelled after arriving"
// (clinic measures, Clinic day, the monthly report) leaves it out. Nothing else changes: a booked
// patient who arrived, a walk-in already called in, and another day keep today's rules. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, clinic, book, step, derive, appt, at, code, run, MON } from './slots-helper.mjs';

const here = (core, input, role = 'receptionist') => book(core, { arrivedNow: true, bookedFrom: 'walk-in', ...input }, role);
const mistake = (core, appointmentId, role = 'receptionist', extra = {}) => run(core, 'ospeli_slots_cancel', { appointmentId, by: 'site', reason: 'Booked in error', expectedState: 'arrived', ...extra }, role);
const left = (core, appointmentId, role = 'receptionist') => run(core, 'ospeli_slots_cancel', { appointmentId, by: 'patient', reason: 'Left before being seen', expectedState: 'arrived' }, role);

test('the desk takes off a walk-in added by mistake: a cancel with no arrival, never "left before being seen"', async () => {
  const { core, time } = await site();
  const { sessionId } = await clinic(core);
  time.now = at(MON, '09:27');
  const w = await here(core, { sessionId, code: 'pc-00001' });
  time.now = at(MON, '09:29');
  const out = await mistake(core, w.appointmentId); // the receptionist marks steps; she does not book in this pack
  assert.equal(out.state, 'cancelled');
  const a = await appt(core, w.appointmentId);
  assert.equal(a.state, 'cancelled');
  assert.equal(a.arrivedAt, null, 'no arrival: not counted as a patient who left');
  assert.equal(a.cancelReason, 'Booked in error');
  assert.equal(a.cancelBy, 'site');
  assert.equal(a.corrections.at(-1).undo, 'arrived', 'the add stays in the record as a correction');
  assert.equal(a.corrections.at(-1).stepAt, at(MON, '09:27'));
  // The same tap again writes nothing.
  const n = (await core.events()).length;
  await mistake(core, w.appointmentId);
  assert.equal((await core.events()).length, n);
});

test('a walk-in who left before being seen is still counted as left (arrival kept)', async () => {
  const { core, time } = await site();
  const { sessionId } = await clinic(core);
  time.now = at(MON, '09:27');
  const w = await here(core, { sessionId, code: 'pc-00001' });
  time.now = at(MON, '09:50');
  await left(core, w.appointmentId);
  const a = await appt(core, w.appointmentId);
  assert.equal(a.arrivedAt, at(MON, '09:27'));
  assert.equal(a.cancelReason, 'Left before being seen');
});

test('only an arrived walk-in on its own day: a booked patient, a walk-in already called in, and the next day are refused', async () => {
  const { core, time } = await site();
  const { sessionId } = await clinic(core);
  time.now = at(MON, '09:05');
  const b = await here(core, { sessionId, slotTime: '09:20', code: 'pc-00002', bookedFrom: 'referral' });
  await assert.rejects(mistake(core, b.appointmentId), (e) => code('conflict')(e) && /only cancel now is by the patient/.test(e.message));
  const w = await here(core, { sessionId, code: 'pc-00003' });
  await step(core, w.appointmentId, 'called');
  await assert.rejects(mistake(core, w.appointmentId, 'receptionist', { expectedState: 'called' }), code('conflict'));
  const w2 = await here(core, { sessionId, code: 'pc-00004' });
  time.now = at('2026-11-10', '08:00');
  await assert.rejects(mistake(core, w2.appointmentId), (e) => code('conflict')(e) && /same day only/.test(e.message));
  // A walk-in's plain refusal names both ways.
  await assert.rejects(run(core, 'ospeli_slots_cancel', { appointmentId: w2.appointmentId, by: 'site', reason: 'Other' }, 'receptionist'),
    (e) => code('conflict')(e) && /added by mistake/.test(e.message));
  const d = await derive(core);
  assert.equal(d.appointments.get(b.appointmentId).state, 'arrived');
  assert.equal(d.appointments.get(w2.appointmentId).arrivedAt, at(MON, '09:05'));
});

test('a "Booked in error" cancel on a booked patient who arrived, read from a file, keeps the arrival (counted as before)', async () => {
  const { core, time } = await site();
  const { sessionId } = await clinic(core);
  time.now = at(MON, '09:05');
  const b = await here(core, { sessionId, slotTime: '09:20', code: 'pc-00002', bookedFrom: 'referral' });
  await core.appendEvents([{ type: 'appointment.cancelled', subject: b.appointmentId, actorRole: 'receptionist', at: at(MON, '09:30'), data: { by: 'site', reason: 'Booked in error' } }], 'system', 'test: an event as another phone might send it');
  const a = await appt(core, b.appointmentId);
  assert.equal(a.state, 'cancelled');
  assert.equal(a.arrivedAt, at(MON, '09:05'), 'only a walk-in loses its arrival');
});
