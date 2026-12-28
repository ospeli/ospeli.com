// Issue #144, "added on the day" (panel night list, 28 Dec, item 2; settled: booked on the session's own
// day, walk-ins included). The missed appointment rate and slot utilisation keep their figure; beside
// each, "of which added on the day: N", so a clinic filled by walk-ins and same-day bookings is read as
// such. Counts only: nothing new is stored. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { deriveSlots, addedOnTheDay, dueAddedOnTheDay, usedAddedOnTheDay, noShowRate, utilisation } from '../../web/app/core/slots.js';
import * as pack from '../../web/app/modules/clinics/commands.js';
import { missedRate, slotUtilisation, missedAddedOnTheDay, usedSlotsAddedOnTheDay } from '../../web/app/modules/clinics/logic.js';

const OFFSET = -240; // the example site is four hours behind UTC
const MIN = 60e3;
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * MIN).toISOString();
const ev = (type, subject, atIso, data = null, actorRole = 'booking-clerk') => ({ type, subject, actorRole, at: atIso, data });
const MON = '2026-11-09';
const NOW = at('2026-11-10', '10:00');

// Mon 9 Nov, eye clinic 09:00, four 20-minute slots, held:
//   apt-00001 09:00 booked Fri 6 Nov, arrived, seen
//   apt-00002 09:20 booked Fri 6 Nov, missed
//   apt-00003 09:40 booked on the day at 08:30, arrived, seen
//   apt-00004 walk-in, no slot time, added on the day at 09:50 (arrived now), seen
function log() {
  const E = [ev('session.planned', 'ses-00001', '2026-11-01T12:00:00.000Z', { sessionType: 'clinic', service: 'eye', placeId: 'dept-outpatients', date: MON, start: '09:00', minutes: 80, slotMinutes: 20, slotTypes: ['new'], runByRole: 'clinic-nurse', released: true }, 'outpatient-manager')];
  for (const c of ['pc-00001', 'pc-00002', 'pc-00003', 'pc-00004']) E.push(ev('code.opened', c, '2026-11-02T12:00:00.000Z', { kind: 'outpatient-referral', service: 'eye', source: 'referral', placeId: 'dept-outpatients' }));
  const book = (id, slotTime, c, when, from = 'referral') => E.push(ev('appointment.booked', id, when, { sessionId: 'ses-00001', sessionType: 'clinic', ...(slotTime ? { slotTime } : {}), code: c, slotType: 'new', bookedFrom: from }));
  book('apt-00001', '09:00', 'pc-00001', at('2026-11-06', '11:00'));
  book('apt-00002', '09:20', 'pc-00002', at('2026-11-06', '11:05'));
  book('apt-00003', '09:40', 'pc-00003', at(MON, '08:30'));
  const seen = (id, arrived, called, finished) => E.push(ev('appointment.arrived', id, at(MON, arrived), null, 'clinic-receptionist'), ev('appointment.called', id, at(MON, called), null, 'clinic-nurse'), ev('appointment.finished', id, at(MON, finished), null, 'clinic-nurse'));
  seen('apt-00001', '08:55', '09:05', '09:15');
  E.push(ev('appointment.no-show', 'apt-00002', at(MON, '09:40'), { reason: 'Did not arrive' }, 'clinic-receptionist'));
  seen('apt-00003', '09:35', '09:45', '09:55');
  book('apt-00004', null, 'pc-00004', at(MON, '09:50'), 'walk-in');
  seen('apt-00004', '09:50', '10:00', '10:10');
  E.push(ev('session.held', 'ses-00001', at(MON, '16:00'), null, 'outpatient-manager'));
  return E.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
}

test('#144 added on the day: booked on the clinic\'s own day (site calendar), walk-ins included; the missed rate and utilisation keep their figure', () => {
  const d = deriveSlots(log(), { packs: [pack], offsetMinutes: OFFSET });
  const added = [...d.appointments.values()].filter((a) => addedOnTheDay(d, a)).map((a) => a.id);
  assert.deepEqual(added, ['apt-00003', 'apt-00004'], 'the same-day booking and the walk-in; not the two booked on Friday');
  const p = { since: at('2026-11-01', '00:00'), until: NOW };
  // The figures as before: 1 missed of 4 due; 4 of 4 released slots used.
  assert.deepEqual(noShowRate(d, p), { value: 1 / 4, numerator: 1, denominator: 4 });
  assert.deepEqual(utilisation(d, p), { value: 1, numerator: 4, denominator: 4 });
  // Beside them: of the 4 due, 2 added on the day; of the 4 used, 2 added on the day.
  assert.equal(dueAddedOnTheDay(d, p), 2);
  assert.equal(usedAddedOnTheDay(d, p), 2);
  assert.deepEqual(missedRate(d, p), { value: 1 / 4, numerator: 1, denominator: 4 });
  assert.deepEqual(slotUtilisation(d, p), { value: 1, numerator: 4, denominator: 4 });
  assert.equal(missedAddedOnTheDay(d, p), 2);
  assert.equal(usedSlotsAddedOnTheDay(d, p), 2);
  assert.equal(missedAddedOnTheDay(d, { ...p, service: 'diabetes' }), 0, 'another service: none');
  // A session still open (not held) gives no used slots, so none added on the day either.
  const open = deriveSlots(log().filter((e) => e.type !== 'session.held'), { packs: [pack], offsetMinutes: OFFSET });
  assert.equal(usedAddedOnTheDay(open, p), 0);
});

test('#144 added on the day: the Clinic day measures carry it beside the missed rate and utilisation, in the answer\'s schema', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
  await loadSyntheticHospital(core, { end: '2026-11-06T18:00:00.000Z', modules: false });
  await core.appendEvents(log(), 'system', 'hand-built clinic day');
  const s = await runCommand(core, 'ospeli_clinics_day_summary', { date: MON }, { type: 'human', role: 'outpatient-manager' });
  assert.deepEqual(validate(commandByName('ospeli_clinics_day_summary').output, s), []);
  const k = Object.fromEntries(s.kpis.map((x) => [x.id, x]));
  assert.deepEqual([k['missed-appointment-rate'].numerator, k['missed-appointment-rate'].denominator, k['missed-appointment-rate'].addedOnTheDay], [1, 4, 2]);
  assert.deepEqual([k['slot-utilisation'].numerator, k['slot-utilisation'].denominator, k['slot-utilisation'].addedOnTheDay], [4, 4, 2]);
  const short = await runCommand(core, 'ospeli_clinics_day_summary', { date: MON, format: 'short' }, { type: 'human', role: 'outpatient-manager' });
  assert.ok(short.kpis.every((x) => !('addedOnTheDay' in x)), 'the short answer keeps to the headline figures');
});
