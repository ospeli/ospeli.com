// ospeli/ospeli#419: "Add a patient here now" as one change (ospeli_clinics_add_here), so a linked
// phone with no signal can keep it in its outbox and the site gives the new code when it arrives.
// Run without a screen on a site's own setup. Made-up names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';

const NOW = '2026-11-10T14:00:00.000Z'; // a Tuesday, 14:00 at the site (offset 0): clinics run 08:00 to 16:00
const desk = { type: 'human', role: 'clinic-receptionist' };
async function site() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
  await writeOwnSetup(core, ownDefaults(), { run: (name, input) => runCommand(core, name, input, { type: 'human', role: 'outpatient-manager' }) });
  const q = await runCommand(core, 'ospeli_clinics_queue', {}, desk);
  return { core, sessionId: q.clinics[0].sessionId };
}
const free = async (core, sessionId) => (await runCommand(core, 'ospeli_slots_sessions', { sessionType: 'clinic', from: '2026-11-10', to: '2026-11-10', limit: 200 }, desk))
  .sessions.find((s) => s.id === sessionId).slots.filter((s) => !s.appointmentId).map((s) => s.time);

test('a walk-in and a booked patient: one new code each, booked and Arrived at the tap; a walk-in has no booked time', async () => {
  const { core, sessionId } = await site();
  const walk = await runCommand(core, 'ospeli_clinics_add_here', { sessionId, hereNow: true, tapId: 'a1b2c3d4' }, desk);
  const time = (await free(core, sessionId))[0];
  const booked = await runCommand(core, 'ospeli_clinics_add_here', { sessionId, slotTime: time, hereNow: true, tapId: 'a1b2c3d5' }, desk);
  assert.notEqual(walk.code, booked.code);
  assert.match(walk.label, /^Patient P\d+$/);
  assert.deepEqual([walk.slotTime, booked.slotTime], [null, time]);
  const evs = await core.events({ type: ['code.opened', 'appointment.booked', 'appointment.arrived'] });
  assert.deepEqual(evs.map((e) => e.type), ['code.opened', 'appointment.booked', 'appointment.arrived', 'code.opened', 'appointment.booked', 'appointment.arrived']);
  assert.ok(evs.every((e) => e.actorRole === 'clinic-receptionist' && e.at === NOW));
  assert.equal(evs[1].data.slotTime, undefined, 'no booked time made up for a walk-in');
  assert.equal(evs[1].data.bookedFrom, 'walk-in');
  assert.equal(evs[4].data.slotTime, time);
  const { appointments } = await runCommand(core, 'ospeli_slots_appointments', { sessionId, limit: 50 }, desk);
  assert.equal(appointments.find((a) => a.id === walk.appointmentId).slotTime ?? null, null);
});

test('a booked time already given is refused in plain words, and no code is made for it', async () => {
  const { core, sessionId } = await site();
  const time = (await free(core, sessionId))[0];
  const first = await runCommand(core, 'ospeli_clinics_add_here', { sessionId, slotTime: time, hereNow: true }, desk);
  const n = await core.eventCount();
  await assert.rejects(runCommand(core, 'ospeli_clinics_add_here', { sessionId, slotTime: time, hereNow: true }, desk),
    (e) => e.code === 'conflict' && e.message === `The ${time} time in this clinic was given to ${first.label} meanwhile. Add the patient as a walk-in, or at another free time.`);
  assert.equal(await core.eventCount(), n, 'nothing written');
});

test('not a clinic today, a made-up clinic, an agent, a role that is not the desk: refused, nothing written', async () => {
  const { core, sessionId } = await site();
  const n = await core.eventCount();
  const later = (await runCommand(core, 'ospeli_slots_sessions', { sessionType: 'clinic', from: '2026-11-11', to: '2026-11-11', limit: 5 }, desk)).sessions[0].id;
  await assert.rejects(runCommand(core, 'ospeli_clinics_add_here', { sessionId: later, hereNow: true }, desk), (e) => e.code === 'conflict' && /clinic's own day only/.test(e.message));
  await assert.rejects(runCommand(core, 'ospeli_clinics_add_here', { sessionId: 'ses-99999', hereNow: true }, desk), (e) => e.code === 'not-found');
  await assert.rejects(runCommand(core, 'ospeli_clinics_add_here', { sessionId, hereNow: true, name: 'A Person' }, desk), (e) => e.code === 'invalid-input');
  for (const role of ['clinic-nurse', 'booking-clerk', 'coo']) await assert.rejects(runCommand(core, 'ospeli_clinics_add_here', { sessionId, hereNow: true }, { type: 'human', role }), (e) => e.code === 'forbidden', role);
  await assert.rejects(runCommand(core, 'ospeli_clinics_add_here', { sessionId, hereNow: true }, { type: 'agent', role: 'clinic-receptionist', agent: 'desk-bot' }), (e) => e.code === 'forbidden' || e.code === 'agents-off');
  assert.equal(await core.eventCount(), n);
});
