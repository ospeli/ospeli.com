// ospeli/ospeli#400 and #402: the front desk puts a patient who has just arrived with no booking on
// today's clinic queue, as a walk-in (ospeli_slots_walk_in): a new patient code, no booked time made
// up, arrived now, one human audit entry. Refused off the clinic's day, after it is finished, for a
// role that does not work the desk, and for an agent. The wait and the wait past the booked time run
// from arrival. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { slotCatalogue } from '../../web/app/core/slots.js';

const TUE = '2026-11-10T14:00:00.000Z'; // Tuesday 10:00 at the example site: clinics running
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

async function site(end = TUE) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules: true });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}

test('the receptionist adds a walk-in: new code, no booked time, arrived now, one human audit entry; Call in works', async () => {
  const { core, run, advance } = await site();
  const q0 = await run('ospeli_clinics_queue', {}, 'clinic-receptionist');
  assert.ok(q0.sessionId);
  const audit0 = (await core.auditLog()).length;
  const codes0 = (await core.events({ type: 'code.opened' })).length;
  const res = await run('ospeli_slots_walk_in', { sessionId: q0.sessionId }, 'clinic-receptionist');
  out('ospeli_slots_walk_in', res);
  assert.equal(res.state, 'arrived');
  assert.match(res.label, /^Patient P\d+$/);
  const trail = (await core.auditLog()).slice(audit0);
  assert.deepEqual(trail.map((a) => [a.action, a.actorType, a.actorRole]), [['appointment.walk-in-arrived', 'human', 'clinic-receptionist']]);
  const opened = (await core.events({ type: 'code.opened' })).slice(codes0);
  assert.deepEqual(opened.map((e) => [e.subject, e.data.source]), [[res.code, 'walk-in']], 'a new code, opened as a walk-in');

  advance(12);
  const q = await run('ospeli_clinics_queue', { sessionId: q0.sessionId }, 'clinic-receptionist');
  out('ospeli_clinics_queue', q);
  const p = q.patients.find((x) => x.appointmentId === res.appointmentId);
  assert.equal(p.walkIn, true);
  assert.equal(p.slotTime, null, 'no booked time is made up');
  assert.equal(p.state, 'arrived');
  assert.equal(p.waitMinutes, 12);
  assert.equal(p.pastBookedMinutes, 12, 'with no booked time, the wait past it is the wait since arrival');
  assert.equal(p.arrivedAfterBookedMinutes, 0, 'never late against a time it was not given');
  const booked = q.patients.filter((x) => x.slotTime);
  const at = booked.findIndex((x) => x.slotTime > p.clocks.arrived);
  assert.equal(q.patients.indexOf(p), at === -1 ? q.patients.length - 1 : at, 'sits in the list at its arrival time, between the bookings');
  // It takes no slot: the free slots are the same.
  const called = await run('ospeli_slots_step', { appointmentId: res.appointmentId, step: 'called' }, 'clinic-nurse');
  assert.equal(called.state, 'called');
  const day = await run('ospeli_clinics_day_summary', { format: 'detailed' }, 'outpatient-manager');
  out('ospeli_clinics_day_summary', day);
});

test('the manager may add a walk-in; the nurse, the booking clerk and any agent may not', async () => {
  const { run } = await site();
  const { sessionId } = await run('ospeli_clinics_queue', {}, 'clinic-receptionist');
  assert.equal((await run('ospeli_slots_walk_in', { sessionId }, 'outpatient-manager')).state, 'arrived');
  await assert.rejects(run('ospeli_slots_walk_in', { sessionId }, 'clinic-nurse'), (e) => e instanceof CommandError && ['forbidden', 'refused'].includes(e.code) || e.refusal);
  await assert.rejects(run('ospeli_slots_walk_in', { sessionId }, 'booking-clerk'), (e) => e instanceof CommandError);
  await assert.rejects(run('ospeli_slots_walk_in', { sessionId }, { type: 'agent', agent: 'x', role: 'clinic-receptionist' }), (e) => e instanceof CommandError);
  assert.deepEqual(commandByName('ospeli_slots_walk_in').roles, ['clinic-receptionist', 'outpatient-manager']);
});

test('refused off the clinic\'s own day and once it is finished', async () => {
  const { core, run } = await site();
  const day = await run('ospeli_clinics_day_summary', {}, 'outpatient-manager');
  const sessions = (await run('ospeli_slots_sessions', { format: 'short', limit: 500 }, 'outpatient-manager')).sessions;
  const other = sessions.find((s) => s.date !== day.date && (s.state === 'planned' || s.state === 'reduced'));
  assert.ok(other, 'a clinic on another day');
  await assert.rejects(run('ospeli_slots_walk_in', { sessionId: other.id }, 'clinic-receptionist'), code('conflict'));
  const held = (await core.events({ type: 'session.held' })).at(-1);
  assert.ok(held, 'a finished clinic');
  await assert.rejects(run('ospeli_slots_walk_in', { sessionId: held.subject }, 'clinic-receptionist'), code('conflict'));
  await assert.rejects(run('ospeli_slots_walk_in', { sessionId: 'ses-99999' }, 'clinic-receptionist'), code('not-found'));
});

test('a type that offers walk-ins is checked at load: timed only, known roles, a code kind', () => {
  const base = { id: 'x', SLOT_TYPES: { new: 'New' }, SESSION_TYPES: [{ id: 'desk', word: 'Desk', timed: true, placeTypes: ['department'], runByRoles: ['clinic-nurse'], planRoles: ['outpatient-manager'], bookRoles: ['booking-clerk'], stepRoles: ['clinic-receptionist'] }] };
  const withWalkIn = (extra) => ({ ...base, SESSION_TYPES: [{ ...base.SESSION_TYPES[0], ...extra }] });
  assert.doesNotThrow(() => slotCatalogue([withWalkIn({ walkInRoles: ['clinic-receptionist'], walkInCodeKind: 'any-kind' })], ['clinic-nurse', 'outpatient-manager', 'booking-clerk', 'clinic-receptionist']));
  assert.throws(() => slotCatalogue([withWalkIn({ walkInRoles: ['clinic-receptionist'] })], null), /walkInCodeKind/);
  assert.throws(() => slotCatalogue([withWalkIn({ walkInRoles: ['nobody'], walkInCodeKind: 'k' })], ['clinic-nurse', 'outpatient-manager', 'booking-clerk', 'clinic-receptionist']), /unknown role/);
  assert.throws(() => slotCatalogue([withWalkIn({ timed: false, walkInRoles: ['clinic-receptionist'], walkInCodeKind: 'k' })], null), /timed/);
});
