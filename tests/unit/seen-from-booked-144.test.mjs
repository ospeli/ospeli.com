// A patient who was seen but never marked Arrived is closed as "Seen, no times" straight from booked
// (ospeli/ospeli#144; panel decision 2026-12-28-panel-remaining-picks.md item 4). From the slot time, any
// day until the session is held, on the phone that added the visit; no arrival time is stored. Attended
// and utilisation count it; the wait, start and overrun figures leave it out (leftOut). The 27 Dec undo
// works on it: back to booked. Replay follows the same rules. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slots, MON, at, code, run, site, clinic, book, step, correct, derive, appt } from './slots-helper.mjs';
import { usedSlots, dayOf, referralToFirst } from '../../web/app/modules/clinics/logic.js';
import * as pack from '../../web/app/modules/clinics/commands.js';
import { deriveCodes, appointmentsByCode, attendanceOf } from '../../web/app/core/codes.js';

const TUE = '2026-11-10';
const types = async (core, id) => (await core.events()).filter((e) => e.subject === id).map((e) => e.type);

test('#144: closed the next morning as "Seen, no times" from booked: no missed appointment, attended, out of the waits, and the session can be held', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  const a = await book(core, { sessionId: s.sessionId, slotTime: '09:00', code: 'pc-00001' }); // seen, never marked Arrived
  const b = await book(core, { sessionId: s.sessionId, slotTime: '09:20', code: 'pc-00002' });
  time.now = at(MON, '09:15'); await step(core, b.appointmentId, 'arrived');
  time.now = at(MON, '09:30'); await step(core, b.appointmentId, 'called');
  time.now = at(MON, '09:50'); await step(core, b.appointmentId, 'finished');
  // The next morning, on the phone that added it.
  time.now = at(TUE, '08:30');
  const r = await step(core, a.appointmentId, 'seen-no-times', { expectedState: 'booked' });
  assert.deepEqual([r.state, r.events.length], ['finished', 1]);
  const na = await appt(core, a.appointmentId);
  assert.deepEqual([na.state, na.noTimes, na.arrivedAt, na.calledAt, na.finishedAt], ['finished', true, null, null, null], 'no arrival, call or finish time made up');
  // The same close again answers done and writes nothing.
  assert.equal((await step(core, a.appointmentId, 'seen-no-times')).events.length, 0);
  assert.equal((await run(core, 'ospeli_slots_session_change', { sessionId: s.sessionId, change: 'held' }, 'ops-manager')).state, 'held');
  const d = await derive(core);
  const until = at(TUE, '23:00');
  assert.equal(slots.noShowRate(d, { until }).numerator, 0, 'no missed appointment');
  assert.deepEqual(slots.utilisation(d, { until }), { value: 0.5, numerator: 2, denominator: 4 });
  assert.deepEqual(slots.noTimesCount(d, { sessionId: s.sessionId }), { noTimes: 1, attended: 2, corrections: 0 });
  assert.deepEqual(slots.leftBeforeSeen(d, { until }), { value: 0, numerator: 0, denominator: 2 }, 'counted among the patients who came');
  const w = slots.waitInClinic(d, { until });
  assert.deepEqual([w.n, w.medianMinutes, w.leftOut], [1, 15, 1], 'out of the wait, and said');
  const st = slots.firstCalledVsStart(d, { sessionId: s.sessionId });
  assert.deepEqual([st.minutes, st.leftOut, st.atMost], [30, 1, true], 'out of the start; with no arrival time they may have been called first');
  assert.deepEqual(slots.overrun(d, { sessionId: s.sessionId }), { minutes: -30, leftOut: 1, atLeast: true });
});

test('#144: refused before the slot time, on another phone, and once the session is held; nothing is written', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  const a = await book(core, { sessionId: s.sessionId, slotTime: '09:40', code: 'pc-00001' });
  time.now = at(MON, '09:30');
  await assert.rejects(step(core, a.appointmentId, 'seen-no-times'), (e) => code('conflict')(e) && /booked time/.test(e.message));
  // Added on another phone and brought here in its weekly file: only that phone closes it.
  const id = 'apt-00009';
  await core.appendEvents([{ type: 'appointment.booked', subject: id, actorRole: 'receptionist', at: at(MON, '08:00'), data: { sessionId: s.sessionId, sessionType: 'test-clinic', slotTime: '09:00', code: 'pc-00004', slotType: 'test-new', bookedFrom: 'referral', pool: 'ab12cd34' } }], 'receptionist', 'synthetic pooled visit');
  await assert.rejects(step(core, id, 'seen-no-times'), (e) => code('conflict')(e) && e.detail?.elsewhere === true);
  // A session held with a booking still open (as a combined record can hold it): the visit stays booked.
  time.now = at(TUE, '08:30');
  await core.appendEvents([{ type: 'session.held', subject: s.sessionId, actorRole: 'ops-manager', at: at(MON, '16:00'), data: null }], 'ops-manager', 'synthetic held session');
  const before = (await core.events()).length;
  await assert.rejects(step(core, a.appointmentId, 'seen-no-times'), (e) => code('conflict')(e) && /held/.test(e.message));
  assert.equal((await core.events()).length, before);
  assert.equal((await appt(core, a.appointmentId)).state, 'booked');
});

test('#144: replay follows the same rules: a close from booked before the slot time or after held is ignored', async () => {
  const { core } = await site();
  const s = await clinic(core);
  const a = await book(core, { sessionId: s.sessionId, slotTime: '09:40', code: 'pc-00001' });
  const b = await book(core, { sessionId: s.sessionId, slotTime: '10:00', code: 'pc-00002' });
  const close = (subject, when) => ({ type: 'appointment.seen-no-times', subject, actorRole: 'receptionist', at: when, data: null });
  await core.appendEvents([close(a.appointmentId, at(MON, '09:30'))], 'receptionist', 'a close before the slot time');
  assert.equal((await appt(core, a.appointmentId)).state, 'booked');
  await core.appendEvents([close(a.appointmentId, at(MON, '09:45'))], 'receptionist', 'a close after the slot time');
  assert.deepEqual([(await appt(core, a.appointmentId)).state, (await appt(core, a.appointmentId)).noTimes], ['finished', true]);
  await core.appendEvents([{ type: 'session.held', subject: s.sessionId, actorRole: 'ops-manager', at: at(MON, '16:00'), data: null }, close(b.appointmentId, at(TUE, '08:30'))], 'receptionist', 'a close after held');
  assert.equal((await appt(core, b.appointmentId)).state, 'booked');
});

test('#144: the 27 Dec undo works on it: back to booked, the close kept in the log; then a missed appointment can be recorded', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  const a = await book(core, { sessionId: s.sessionId, slotTime: '09:00', code: 'pc-00001' });
  time.now = at(TUE, '08:30'); await step(core, a.appointmentId, 'seen-no-times');
  time.now = at(TUE, '08:31');
  const r = await correct(core, a.appointmentId, 'seen-no-times', { expectedState: 'finished' });
  assert.deepEqual([r.state, r.events.length], ['booked', 1]);
  const na = await appt(core, a.appointmentId);
  assert.deepEqual([na.state, na.noTimes, na.arrivedAt, na.attendedAt, na.closedAt], ['booked', false, null, null, null]);
  assert.deepEqual(na.corrections, [{ undo: 'seen-no-times', reason: 'Marked by mistake', at: at(TUE, '08:31'), byRole: 'receptionist', stepAt: at(TUE, '08:30') }]);
  assert.deepEqual(await types(core, a.appointmentId), ['appointment.booked', 'appointment.seen-no-times', 'appointment.step-undone'], 'nothing is erased');
  // A double tap answers done and writes nothing.
  assert.equal((await correct(core, a.appointmentId, 'seen-no-times', { expectedState: 'finished' })).events.length, 0);
  await step(core, a.appointmentId, 'no-show', { reason: 'Did not arrive' });
  assert.equal((await appt(core, a.appointmentId)).state, 'no-show');
});

test('#144: a session held with an open booking lists "Seen, no times" among its ways out', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  await book(core, { sessionId: s.sessionId, slotTime: '09:00', code: 'pc-00001' });
  time.now = at(MON, '11:00');
  await assert.rejects(run(core, 'ospeli_slots_session_change', { sessionId: s.sessionId, change: 'held' }, 'ops-manager'), (e) => code('conflict')(e) && e.detail.open[0].can.includes('seen-no-times'));
});

// The clinics module's own counts: a hand-built clinic history with one visit closed from booked.
const OFFSET = -240;
const ev = (type, subject, atIso, data = null, actorRole = 'clinic-receptionist') => ({ type, subject, actorRole, at: atIso, data });
test('#144: Clinic day\'s attended, the used-slot split and the referral\'s first appointment count a visit closed from booked', () => {
  const E = [
    ev('code.opened', 'pc-00001', '2026-10-26T13:20:00.000Z', { kind: 'outpatient-referral', service: 'general-medicine', source: 'referral', placeId: 'dept-outpatients' }),
    ev('code.stage', 'pc-00001', '2026-10-26T13:20:00.000Z', { stage: 'referral.accepted' }),
    ev('session.planned', 'ses-00001', '2026-10-20T12:00:00.000Z', { sessionType: 'clinic', service: 'general-medicine', placeId: 'dept-outpatients', date: '2026-11-02', start: '09:00', minutes: 60, slotMinutes: 20, slotTypes: ['new', 'follow-up'], runByRole: 'clinic-nurse', released: true }, 'outpatient-manager'),
    ev('appointment.booked', 'apt-00001', '2026-10-31T12:00:00.000Z', { sessionId: 'ses-00001', sessionType: 'clinic', slotTime: '09:00', code: 'pc-00001', slotType: 'new', bookedFrom: 'referral' }),
    ev('appointment.seen-no-times', 'apt-00001', at(TUE, '08:30')), // the Tuesday after
    ev('session.held', 'ses-00001', at(TUE, '08:31'), null, 'outpatient-manager'),
  ];
  const d = slots.deriveSlots(E, { packs: [pack], offsetMinutes: OFFSET });
  assert.deepEqual(usedSlots(d, { since: '2026-11-01T00:00:00.000Z', until: '2026-11-03T00:00:00.000Z' }), { used: 1, attended: 1, missed: 0 });
  const day = dayOf(d, d.sessions.get('ses-00001'), at(TUE, '09:00'));
  assert.deepEqual([day.attended, day.finished, day.noTimes, day.missed], [1, 1, 1, 0]);
  const cd = deriveCodes(E, { packs: [pack] }); const index = appointmentsByCode(d);
  const r = referralToFirst(cd, index, { since: '2026-11-01T00:00:00.000Z', until: '2026-11-11T00:00:00.000Z', minGroup: 1 });
  assert.deepEqual([r.n, r.waiting], [1, 0], 'seen at the booked time: no longer waiting for a first appointment');
  assert.equal(attendanceOf(index, 'pc-00001').everAttended, true, 'shown as seen before, not as missed');
});
