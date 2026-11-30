// ospeli/ospeli#146 items 1, 3 and 5 (words only): a held clinic reads "Clinic finished" (the state id
// stays "held"); a patient's undone steps are shown with when and by which role, from the corrections
// the appointment already keeps; the map guide says "How Ospeli works this out:" instead of
// "Local definition:" (the basis itself stays). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { suggest } from '../../web/app/core/processmap.js';
import '../../web/app/modules/clinics/commands.js';

const NOW = '2026-11-06T18:00:00.000Z'; // Friday 14:00 at the example site (UTC-4)
const OFFSET = -240;
const MIN = 60e3;
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * MIN).toISOString();
const ev = (type, subject, atIso, data = null, actorRole = 'booking-clerk') => ({ type, subject, actorRole, at: atIso, data });
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

// Today's antenatal clinic 13:00 to 14:00, three slots. P1 arrived 13:02 by mistake, undone 13:04 at the desk,
// then arrived 13:10, called 13:15 by mistake, undone 13:16 by the nurse, called 13:20, finished 13:40.
// P2 missed at 13:45, undone 13:50 as "Patient arrived late", arrived 13:51, called 13:52, finished 13:58.
function log() {
  const d = '2026-11-06';
  const E = [
    ev('session.planned', 'ses-00001', '2026-10-20T12:00:00.000Z', { sessionType: 'clinic', service: 'antenatal', placeId: 'dept-outpatients', date: d, start: '13:00', minutes: 60, slotMinutes: 20, slotTypes: ['new', 'follow-up'], runByRole: 'clinic-nurse', released: true }, 'outpatient-manager'),
  ];
  for (const c of ['pc-00001', 'pc-00002']) E.push(ev('code.opened', c, '2026-10-28T12:00:00.000Z', { kind: 'outpatient-referral', service: 'antenatal', source: 'referral', placeId: 'dept-outpatients' }), ev('code.stage', c, '2026-10-28T12:00:00.000Z', { stage: 'referral.accepted' }));
  E.push(ev('appointment.booked', 'apt-00001', '2026-10-31T12:00:00.000Z', { sessionId: 'ses-00001', sessionType: 'clinic', slotTime: '13:00', code: 'pc-00001', slotType: 'new', bookedFrom: 'referral' }));
  E.push(ev('appointment.booked', 'apt-00002', '2026-10-31T12:00:00.000Z', { sessionId: 'ses-00001', sessionType: 'clinic', slotTime: '13:20', code: 'pc-00002', slotType: 'new', bookedFrom: 'referral' }));
  E.push(ev('appointment.arrived', 'apt-00001', at(d, '13:02'), null, 'clinic-receptionist'),
    ev('appointment.step-undone', 'apt-00001', at(d, '13:04'), { undo: 'arrived', reason: 'Marked by mistake' }, 'clinic-receptionist'),
    ev('appointment.arrived', 'apt-00001', at(d, '13:10'), null, 'clinic-receptionist'),
    ev('appointment.called', 'apt-00001', at(d, '13:15'), null, 'clinic-nurse'),
    ev('appointment.step-undone', 'apt-00001', at(d, '13:16'), { undo: 'called', reason: 'Marked by mistake' }, 'clinic-nurse'),
    ev('appointment.called', 'apt-00001', at(d, '13:20'), null, 'clinic-nurse'),
    ev('appointment.finished', 'apt-00001', at(d, '13:40'), null, 'clinic-nurse'),
    ev('appointment.no-show', 'apt-00002', at(d, '13:45'), { reason: 'Did not arrive' }, 'clinic-receptionist'),
    ev('appointment.step-undone', 'apt-00002', at(d, '13:50'), { undo: 'no-show', reason: 'Patient arrived late' }, 'clinic-receptionist'),
    ev('appointment.arrived', 'apt-00002', at(d, '13:51'), null, 'clinic-receptionist'),
    ev('appointment.called', 'apt-00002', at(d, '13:52'), null, 'clinic-nurse'),
    ev('appointment.finished', 'apt-00002', at(d, '13:58'), null, 'clinic-nurse'));
  return E;
}
async function site() {
  let t = Date.parse(NOW);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadSyntheticHospital(core, { end: NOW, modules: false });
  await core.appendEvents(log(), 'system', 'hand-built clinic history');
  return (name, input, role) => runCommand(core, name, input, { type: 'human', role });
}

test('#146 item 3: each undone step is listed on the patient, with the step\'s time, the undo\'s time, the role and the reason', async () => {
  const run = await site();
  const q = await run('ospeli_clinics_queue', { sessionId: 'ses-00001' }, 'clinic-receptionist');
  out('ospeli_clinics_queue', q);
  const p1 = q.patients.find((p) => p.appointmentId === 'apt-00001');
  const p2 = q.patients.find((p) => p.appointmentId === 'apt-00002');
  assert.deepEqual(p1.undone, [
    { step: 'arrived', stepClock: '13:02', clock: '13:04', byRole: 'clinic-receptionist', reason: 'Marked by mistake' },
    { step: 'called', stepClock: '13:15', clock: '13:16', byRole: 'clinic-nurse', reason: 'Marked by mistake' },
  ]);
  assert.deepEqual(p2.undone, [{ step: 'no-show', stepClock: '13:45', clock: '13:50', byRole: 'clinic-receptionist', reason: 'Patient arrived late' }]);
  assert.equal(p1.state, 'finished', 'display only: the state is the same as before');
});

test('#146 item 1: a held clinic reads "Clinic finished"; the state id stays "held"', async () => {
  const run = await site();
  await run('ospeli_slots_session_change', { sessionId: 'ses-00001', change: 'held', expectedState: 'planned' }, 'outpatient-manager');
  const s = await run('ospeli_clinics_day_summary', { date: '2026-11-06' }, 'outpatient-manager');
  out('ospeli_clinics_day_summary', s);
  const c = s.clinics.find((x) => x.sessionId === 'ses-00001');
  assert.deepEqual([c.state, c.stateName], ['held', 'Clinic finished']);
  for (const k of s.kpis) for (const f of ['definition', 'counts', 'outOf', 'leavesOut']) assert.ok(!/marked held/.test(k[f] || ''), `${k.id} ${f} does not say "marked held"`);
});

test('#146 item 5: the map guide says "How Ospeli works this out:"; the basis itself stays', () => {
  const blank = suggest([{ id: 's1', name: 'Check in', role: 'Clerk', work: 0, wait: 0 }]).find((x) => x.id === 'blank');
  assert.equal(blank.basis, 'How Ospeli works this out: a step with no time recorded.');
});
