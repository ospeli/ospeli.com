// A close tapped by mistake at the clinic desk is undone with one tap (ospeli/ospeli#144, #151 point 8,
// #155 point 1; panel decision 2026-12-27-panel-held-picks.md item 1). "Left before being seen" and
// "Seen, no times" go back to called (if called in) or arrived, times kept: by a person, on the phone
// that added the visit, on the site day the close was tapped, before the session is held. The close stays
// in the log, a step-undone is added, corrections go up by one. Replay follows the same rules.
// Also #192 item 4b: Arrived and Call in can be undone on a later day, until the session is held.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slots, MON, at, code, run, site, clinic, book, step, correct, derive, appt, CMDS } from './slots-helper.mjs';

const TUE = '2026-11-10';
const WED = '2026-11-11';
const left = (core, id) => run(core, 'ospeli_slots_cancel', { appointmentId: id, by: 'patient', reason: 'Left before being seen' }, 'receptionist');
const types = async (core, id) => (await core.events()).filter((e) => e.subject === id).map((e) => e.type);
const figures = async (core, sessionId) => {
  const d = await derive(core);
  return { left: slots.leftBeforeSeen(d, { until: at(WED, '23:00') }).numerator, corrections: slots.noTimesCount(d, { sessionId }).corrections };
};

test('#144: a mistaken "Left before being seen" is undone on the same phone the same day: back to waiting, times kept, the close kept in the log', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  const a = await book(core, { sessionId: s.sessionId, slotTime: '09:00', code: 'pc-00001' });
  const b = await book(core, { sessionId: s.sessionId, slotTime: '09:20', code: 'pc-00002' });
  time.now = at(MON, '08:55'); await step(core, a.appointmentId, 'arrived');
  time.now = at(MON, '09:10'); await step(core, b.appointmentId, 'arrived');
  time.now = at(MON, '09:12'); await step(core, b.appointmentId, 'called');
  time.now = at(MON, '09:30'); await left(core, a.appointmentId); await left(core, b.appointmentId);
  assert.deepEqual(await figures(core, s.sessionId), { left: 2, corrections: 0 });
  // The undo names the close it undoes.
  await assert.rejects(correct(core, a.appointmentId, 'seen-no-times'), code('conflict'));
  time.now = at(MON, '09:31');
  const r = await correct(core, a.appointmentId, 'left', { expectedState: 'cancelled' });
  assert.deepEqual([r.state, r.events.length], ['arrived', 1]);
  const now = await appt(core, a.appointmentId);
  assert.deepEqual([now.state, now.arrivedAt, now.closedAt, now.cancelReason], ['arrived', at(MON, '08:55'), null, null]);
  assert.deepEqual(now.corrections, [{ undo: 'left', reason: 'Marked by mistake', at: at(MON, '09:31'), byRole: 'receptionist', stepAt: at(MON, '09:30') }]);
  assert.deepEqual(await types(core, a.appointmentId), ['appointment.booked', 'appointment.arrived', 'appointment.cancelled', 'appointment.step-undone'], 'nothing is erased');
  assert.deepEqual(await figures(core, s.sessionId), { left: 1, corrections: 1 }, 'left before being seen down by one, corrections up by one');
  // A double tap answers done and writes nothing.
  assert.equal((await correct(core, a.appointmentId, 'left', { expectedState: 'cancelled' })).events.length, 0);
  // Called in before the Left: back to called, keeping the call time.
  assert.equal((await correct(core, b.appointmentId, 'left')).state, 'called');
  const nb = await appt(core, b.appointmentId);
  assert.deepEqual([nb.state, nb.arrivedAt, nb.calledAt], ['called', at(MON, '09:10'), at(MON, '09:12')]);
  assert.deepEqual(await figures(core, s.sessionId), { left: 0, corrections: 2 });
});

test('#144: a mistaken "Seen, no times" is undone back to called or arrived; the next day it stands', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  const a = await book(core, { sessionId: s.sessionId, slotTime: '09:00', code: 'pc-00001' });
  const b = await book(core, { sessionId: s.sessionId, slotTime: '09:20', code: 'pc-00002' });
  time.now = at(MON, '08:55'); await step(core, a.appointmentId, 'arrived');
  time.now = at(MON, '09:05'); await step(core, a.appointmentId, 'called');
  time.now = at(MON, '09:15'); await step(core, b.appointmentId, 'arrived');
  time.now = at(MON, '10:30');
  await step(core, a.appointmentId, 'seen-no-times'); await step(core, b.appointmentId, 'seen-no-times');
  await assert.rejects(correct(core, a.appointmentId, 'left'), code('conflict'));
  assert.equal((await correct(core, a.appointmentId, 'seen-no-times', { expectedState: 'finished' })).state, 'called');
  const na = await appt(core, a.appointmentId);
  assert.deepEqual([na.state, na.noTimes, na.calledAt, na.attendedAt, na.closedAt], ['called', false, at(MON, '09:05'), null, null]);
  assert.deepEqual(await types(core, a.appointmentId), ['appointment.booked', 'appointment.arrived', 'appointment.called', 'appointment.seen-no-times', 'appointment.step-undone']);
  // The next day, the Monday close stands, and nothing is written.
  time.now = at(TUE, '08:30');
  const before = (await core.events()).length;
  await assert.rejects(correct(core, b.appointmentId, 'seen-no-times'), (e) => code('conflict')(e) && /day/.test(e.message));
  assert.equal((await core.events()).length, before);
  assert.equal((await appt(core, b.appointmentId)).state, 'finished');
});

test('#144: a close made on Clinic day\'s Yesterday view the next morning can be undone that morning (the site day the close was tapped)', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  const a = await book(core, { sessionId: s.sessionId, slotTime: '09:00', code: 'pc-00001' });
  time.now = at(MON, '08:55'); await step(core, a.appointmentId, 'arrived');
  time.now = at(TUE, '08:20'); await left(core, a.appointmentId);
  time.now = at(TUE, '08:21');
  assert.equal((await correct(core, a.appointmentId, 'left')).state, 'arrived');
  // Closed again the right way that morning; by Wednesday it stands.
  await step(core, a.appointmentId, 'seen-no-times');
  time.now = at(WED, '08:00');
  await assert.rejects(correct(core, a.appointmentId, 'seen-no-times'), code('conflict'));
});

test('#144: once the session is held (a clinic marked Finished), a close cannot be undone', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  const a = await book(core, { sessionId: s.sessionId, slotTime: '09:00', code: 'pc-00001' });
  time.now = at(MON, '08:55'); await step(core, a.appointmentId, 'arrived');
  time.now = at(MON, '10:30'); await left(core, a.appointmentId);
  await run(core, 'ospeli_slots_session_change', { sessionId: s.sessionId, change: 'held' }, 'ops-manager');
  await assert.rejects(correct(core, a.appointmentId, 'left'), (e) => code('conflict')(e) && /marked as held/.test(e.message));
  assert.equal((await appt(core, a.appointmentId)).state, 'cancelled');
});

test('#144: a visit added on another phone (its weekly file) is not undone here; people only', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  const id = 'apt-00009';
  // As a combining phone holds it: booked with the pooled id it came with, then closed on the desk's phone.
  await core.appendEvents([
    { type: 'appointment.booked', subject: id, actorRole: 'receptionist', at: at(MON, '08:00'), data: { sessionId: s.sessionId, sessionType: 'test-clinic', slotTime: '10:00', code: 'pc-00004', slotType: 'test-new', bookedFrom: 'referral', pool: 'ab12cd34' } },
    { type: 'appointment.arrived', subject: id, actorRole: 'receptionist', at: at(MON, '09:50'), data: null },
    { type: 'appointment.cancelled', subject: id, actorRole: 'receptionist', at: at(MON, '10:05'), data: { by: 'patient', reason: 'Left before being seen' } },
  ], 'receptionist', 'synthetic pooled visit');
  time.now = at(MON, '10:10');
  assert.equal((await appt(core, id)).state, 'cancelled');
  await assert.rejects(correct(core, id, 'left'), (e) => code('conflict')(e) && e.detail?.elsewhere === true);
  assert.equal((await appt(core, id)).state, 'cancelled');
  assert.equal(CMDS.ospeli_slots_step_correct.agents, false, 'people only');
  assert.ok(CMDS.ospeli_slots_step_correct.input.properties.undo.enum.includes('left'));
  assert.ok(CMDS.ospeli_slots_step_correct.input.properties.undo.enum.includes('seen-no-times'));
});

test('#144: replay follows the same rules: an undo of a close on a later day or after held is ignored', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  const a = await book(core, { sessionId: s.sessionId, slotTime: '09:00', code: 'pc-00001' });
  const b = await book(core, { sessionId: s.sessionId, slotTime: '09:20', code: 'pc-00002' });
  time.now = at(MON, '08:55'); await step(core, a.appointmentId, 'arrived'); await step(core, b.appointmentId, 'arrived');
  time.now = at(MON, '09:30'); await left(core, a.appointmentId); await left(core, b.appointmentId);
  const undo = (subject, when) => ({ type: 'appointment.step-undone', subject, actorRole: 'receptionist', at: when, data: { undo: 'left', reason: 'Marked by mistake' } });
  await core.appendEvents([undo(a.appointmentId, at(TUE, '08:00'))], 'receptionist', 'an undo from a later day');
  assert.deepEqual([(await appt(core, a.appointmentId)).state, (await appt(core, a.appointmentId)).corrections.length], ['cancelled', 0]);
  // The same undo on the close's own site day is applied.
  await core.appendEvents([undo(b.appointmentId, at(MON, '09:40'))], 'receptionist', 'an undo the same day');
  assert.deepEqual([(await appt(core, b.appointmentId)).state, (await appt(core, b.appointmentId)).corrections.length], ['arrived', 1]);
  time.now = at(MON, '09:45'); await left(core, b.appointmentId);
  time.now = at(MON, '10:30');
  await run(core, 'ospeli_slots_session_change', { sessionId: s.sessionId, change: 'held' }, 'ops-manager');
  await core.appendEvents([undo(b.appointmentId, at(MON, '10:40'))], 'receptionist', 'an undo after held');
  assert.equal((await appt(core, b.appointmentId)).state, 'cancelled');
});

test('#192 4b: Arrived and Call in can still be undone on a later day, until the session is held', async () => {
  const { core, time } = await site();
  const s = await clinic(core);
  const a = await book(core, { sessionId: s.sessionId, slotTime: '09:00', code: 'pc-00001' });
  const b = await book(core, { sessionId: s.sessionId, slotTime: '09:20', code: 'pc-00002' });
  time.now = at(MON, '08:55'); await step(core, a.appointmentId, 'arrived'); await step(core, b.appointmentId, 'arrived');
  time.now = at(MON, '09:05'); await step(core, b.appointmentId, 'called');
  time.now = at(TUE, '08:30');
  assert.equal((await correct(core, a.appointmentId, 'arrived')).state, 'booked');
  assert.equal((await correct(core, b.appointmentId, 'called')).state, 'arrived');
  // Then closed, the session held: no undo any more.
  await step(core, a.appointmentId, 'no-show', { reason: 'Did not arrive' });
  await step(core, b.appointmentId, 'seen-no-times');
  await run(core, 'ospeli_slots_session_change', { sessionId: s.sessionId, change: 'held' }, 'ops-manager');
  await assert.rejects(correct(core, a.appointmentId, 'no-show'), (e) => code('conflict')(e) && /marked as held/.test(e.message));
  await assert.rejects(correct(core, b.appointmentId, 'called'), (e) => code('conflict')(e) && /marked as held/.test(e.message));
});
