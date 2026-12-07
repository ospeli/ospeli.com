// ospeli/ospeli#400, #402: a patient here now is put on a session's list with the booking and
// Arrived written together, at the tap (ospeli_slots_book with arrivedNow). A walk-in in a session
// with timed slots takes no slot, so no booked time is made up. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, clinic, round, book, correct, derive, appt, at, code, slots, MON, run } from './slots-helper.mjs';

const here = (core, input, role = 'receptionist') => book(core, { arrivedNow: true, ...input }, role);

test('a walk-in here now: booked and arrived at the tap, with no slot time; it holds no slot and is due when it arrived', async () => {
  const { core, time } = await site();
  const { sessionId } = await clinic(core);
  time.now = at(MON, '09:27');
  const out = await here(core, { sessionId, code: 'pc-00001', bookedFrom: 'walk-in' });
  assert.equal(out.state, 'arrived');
  const a = await appt(core, out.appointmentId);
  assert.equal(a.slotTime, null);
  assert.equal(a.state, 'arrived');
  assert.equal(a.arrivedAt, at(MON, '09:27'));
  assert.equal(a.bookedAt, a.arrivedAt, 'one moment: the tap');
  const d = await derive(core);
  assert.equal(slots.dueMs(d, a), Date.parse(at(MON, '09:27')), 'due when it arrived, never a made-up slot');
  assert.equal(slots.placeTaken(d, d.sessions.get(sessionId), { slotTime: '09:20' }), null, 'every slot still free for a booked patient');
  // The same tap again (a resend) answers with the first and writes nothing.
  const n = (await core.events()).length;
  assert.equal((await here(core, { sessionId, code: 'pc-00001', bookedFrom: 'walk-in' })).appointmentId, out.appointmentId);
  assert.equal((await core.events()).length, n);
  // No booked time to go back to: Undo Arrived is refused in plain words.
  await assert.rejects(correct(core, out.appointmentId, 'arrived'), (e) => code('conflict')(e) && /no booked time to go back to/.test(e.message));
});

test('a booked patient here now: their booked slot, arrived at the tap; the slot is then taken', async () => {
  const { core, time } = await site();
  const { sessionId } = await clinic(core);
  time.now = at(MON, '09:05');
  const out = await here(core, { sessionId, slotTime: '09:20', code: 'pc-00002' });
  const a = await appt(core, out.appointmentId);
  assert.deepEqual([a.slotTime, a.state, a.arrivedAt], ['09:20', 'arrived', at(MON, '09:05')]);
  await assert.rejects(here(core, { sessionId, slotTime: '09:20', code: 'pc-00003' }), code('conflict'), 'the slot is taken');
  // Only a walk-in comes with no slot time.
  await assert.rejects(here(core, { sessionId, code: 'pc-00003' }), code('invalid-input'));
});

test('here now is for the session\'s own day only, takes no rebook, and a round still needs its visit order', async () => {
  const { core, time } = await site();
  const { sessionId } = await clinic(core);
  time.now = at('2026-11-08', '09:05');
  await assert.rejects(here(core, { sessionId, code: 'pc-00001', bookedFrom: 'walk-in' }), (e) => code('conflict')(e) && /own day only/.test(e.message));
  time.now = at(MON, '09:05');
  await assert.rejects(here(core, { sessionId, slotTime: '09:00', code: 'pc-00001', rebookOf: 'apt-99999' }), code('invalid-input'));
  const r = await round(core);
  await assert.rejects(here(core, { sessionId: r.sessionId, code: 'pc-00004', bookedFrom: 'walk-in' }, 'ops-manager'), code('invalid-input'));
});

test('a role that marks steps but does not book may add a patient here now, and only that', async () => {
  const { core, time } = await site();
  const r = await round(core);
  time.now = at(MON, '08:40');
  // ward-nurse marks steps on rounds but does not book them.
  await assert.rejects(run(core, 'ospeli_slots_book', { sessionId: r.sessionId, visitOrder: 1, area: 'North 1', code: 'pc-00001', slotType: 'test-new', bookedFrom: 'referral' }, 'ward-nurse'), code('forbidden'));
  const out = await run(core, 'ospeli_slots_book', { sessionId: r.sessionId, visitOrder: 1, area: 'North 1', code: 'pc-00001', slotType: 'test-new', bookedFrom: 'walk-in', arrivedNow: true }, 'ward-nurse');
  assert.equal(out.state, 'arrived');
});
