// ospeli/ospeli#393: the front desk can call a patient in at the polyclinic. The wait to be seen is
// the same whichever role tapped Call in: the slot record (core/slots.js deriveSlots, read by the
// clinic queue, the Clinic day measure and P18's clinic measures) keeps the call time, never who.
// Attack: a role that marks no steps (the appointments scheduler) is still refused Call in by the
// command. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import { deriveSlots } from '../../web/app/core/slots.js';

const END = '2026-11-10T14:00:00.000Z'; // a Tuesday, 10:00 at the example site
const run = (core, name, input, role) => runCommand(core, name, input, { type: 'human', role });

async function callOne(role) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  t += 60e3;
  const q = await run(core, 'ospeli_clinics_queue', {}, 'clinic-nurse');
  const p = q.patients.find((x) => x.state === 'arrived');
  assert.ok(p, 'someone is waiting');
  await run(core, 'ospeli_slots_step', { appointmentId: p.appointmentId, step: 'called', expectedState: 'arrived' }, role);
  const evs = await core.events();
  const a = deriveSlots(evs).appointments.get(p.appointmentId);
  const after = (await run(core, 'ospeli_clinics_queue', {}, 'clinic-nurse')).patients.find((x) => x.appointmentId === p.appointmentId);
  const kpi = (await run(core, 'ospeli_clinics_day_summary', { format: 'short' }, 'outpatient-manager')).kpis.find((k) => k.id === 'clinic-wait');
  return { core, id: p.appointmentId, actor: evs.at(-1).actorRole, arrivedAt: a.arrivedAt, calledAt: a.calledAt, wait: after.waitMinutes, kpi: [kpi.n, kpi.value] };
}

test('the wait to be seen is the same whether the receptionist or the nurse tapped Call in', async () => {
  const desk = await callOne('clinic-receptionist');
  const nurse = await callOne('clinic-nurse');
  assert.deepEqual([desk.actor, nurse.actor], ['clinic-receptionist', 'clinic-nurse'], 'the log keeps the role that tapped');
  assert.equal(desk.id, nurse.id);
  assert.deepEqual([desk.arrivedAt, desk.calledAt, desk.wait], [nurse.arrivedAt, nurse.calledAt, nurse.wait]);
  assert.deepEqual(desk.kpi, nurse.kpi, 'the Clinic day wait measure is the same');
});

test('attack: the appointments scheduler, who marks no steps, is refused Call in by the command', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  t += 60e3;
  const p = (await run(core, 'ospeli_clinics_queue', {}, 'clinic-nurse')).patients.find((x) => x.state === 'arrived');
  const n = (await core.events()).length;
  await assert.rejects(run(core, 'ospeli_slots_step', { appointmentId: p.appointmentId, step: 'called', expectedState: 'arrived' }, 'booking-clerk'),
    (err) => err instanceof CommandError && err.code === 'forbidden');
  assert.equal((await core.events()).length, n);
});
