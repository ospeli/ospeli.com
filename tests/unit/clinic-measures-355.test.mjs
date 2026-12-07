// Pilot pack P18 (ospeli/ospeli#355): clinic measures per site and for both sites together.
// done_when: a synthetic day gives the expected 4 numbers per site (median wait to be seen, missed
// appointments, left before being seen, late clinic starts), and the walk and A1 give the same
// "wait to be seen" for the same visit. Wait to be seen runs from the Arrived tap to the first call
// by the clinician (core/visit-words.js), never from the booked time. Synthetic data only: two
// fictional sites, patient codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clinicMeasures, LATE_START_MARGIN_MINUTES, NOT_ENOUGH_DATA, measureWords } from '../../web/app/core/clinic-measures.js';
import { newWalk, stepStart, stepDone, walkSteps } from '../../web/app/core/walk.js';
import { visitTimes } from '../../web/app/core/visit-words.js';
import { minWords } from '../../web/app/core/durations.js';

// Two fictional sites, each with one consulting room (offset 0, so wall clock = UTC here).
const ENTITIES = [
  { id: 'site-a', type: 'site', name: 'Site A', utcOffsetMinutes: 0 },
  { id: 'bld-a', type: 'building', name: 'A building', parentId: 'site-a' },
  { id: 'room-a', type: 'department', name: 'Room A', parentId: 'bld-a' },
  { id: 'site-b', type: 'site', name: 'Site B', utcOffsetMinutes: 0 },
  { id: 'room-b', type: 'department', name: 'Room B', parentId: 'site-b' },
];
const DAY = '2026-11-10';
const T = (hhmmss) => `${DAY}T${hhmmss.length === 5 ? `${hhmmss}:00` : hhmmss}.000Z`;

function dayLog() {
  const ev = [];
  let n = 0;
  const e = (type, subject, at, data = {}) => ev.push({ id: `e${++n}`, type, subject, at, actorRole: 'clinic-receptionist', data });
  const session = (id, place, start, date = DAY, type = 'clinic') => e('session.planned', id, `${date}T07:00:00.000Z`,
    { sessionType: type, service: 'general-medicine', placeId: place, date, start, minutes: 120, slotMinutes: 15, runByRole: 'clinic-nurse' });
  let apt = 0;
  const book = (ses, slotTime, date = DAY) => { const id = `apt-${String(++apt).padStart(5, '0')}`; e('appointment.booked', id, `${date}T07:30:00.000Z`, { sessionId: ses, slotTime, code: `pc-${String(apt).padStart(5, '0')}`, slotType: 'new' }); return id; };
  const seen = (ses, slot, arrived, called) => { const id = book(ses, slot); e('appointment.arrived', id, T(arrived)); e('appointment.called', id, T(called)); return id; };

  // Site A, morning clinic 09:00: first call 09:20, 20 min after the start (late).
  session('ses-00001', 'room-a', '09:00');
  seen('ses-00001', '09:00', '08:50', '09:20');          // 30 min (arrived before the booked time: counted from arrival)
  seen('ses-00001', '09:15', '09:10', '09:50');          // 40 min
  const a3 = seen('ses-00001', '09:30', '09:25', '09:45'); // 20 min
  e('appointment.finished', a3, T('09:55'));
  e('appointment.no-show', book('ses-00001', '09:45'), T('10:05'));           // missed
  const left = book('ses-00001', '10:00'); e('appointment.arrived', left, T('09:55'));
  e('appointment.cancelled', left, T('10:40'), { by: 'patient', reason: 'Left before being seen' }); // left before being seen
  e('appointment.cancelled', book('ses-00001', '10:15'), T('08:00'), { by: 'patient', reason: 'Patient asked to cancel' }); // not missed, not left
  e('session.held', 'ses-00001', T('11:10'));
  // Site A, afternoon clinic 14:00: first call 14:05, within the margin.
  session('ses-00002', 'room-a', '14:00');
  seen('ses-00002', '14:00', '13:58', '14:05');          // 7 min
  // Site B, morning clinic 09:00: first call 09:05, on time.
  session('ses-00003', 'room-b', '09:00');
  seen('ses-00003', '09:00', '08:55', '09:05');          // 10 min
  seen('ses-00003', '09:15', '09:10', '09:31:30');       // 21 min 30 s
  e('appointment.no-show', book('ses-00003', '09:30'), T('09:50'));
  e('appointment.no-show', book('ses-00003', '09:45'), T('10:05'));
  // Site B, afternoon clinic 13:00: first call 13:12, 12 min after the start (late at the default margin).
  session('ses-00004', 'room-b', '13:00');
  seen('ses-00004', '13:00', '13:00', '13:12');          // 12 min
  // Not this day, or not a clinic: left out.
  session('ses-00005', 'room-b', '09:00', '2026-11-11');
  e('appointment.no-show', book('ses-00005', '09:00', '2026-11-11'), '2026-11-11T09:30:00.000Z');
  session('ses-00006', 'room-a', '09:00', DAY, 'round');
  e('appointment.no-show', book('ses-00006', '09:00'), T('09:30'));
  return ev;
}
const RANGE = { from: `${DAY}T00:00:00.000Z`, to: '2026-11-11T00:00:00.000Z', entities: ENTITIES };

test('done_when (#355): a synthetic day gives the expected four numbers per site and for both', () => {
  const m = clinicMeasures(dayLog(), RANGE);
  assert.equal(LATE_START_MARGIN_MINUTES, 10, 'default margin, an example setting');
  // Site A waits: 30, 40, 20, 7 min -> median (20 + 30) / 2 = 25 min.
  assert.deepEqual(pick(m.bySite['site-a']), { waitToBeSeenMedianSec: 1500, seen: 4, missed: 1, leftUnseen: 1, lateStarts: 1 });
  // Site B waits: 10, 21.5, 12 min -> median 12 min.
  assert.deepEqual(pick(m.bySite['site-b']), { waitToBeSeenMedianSec: 720, seen: 3, missed: 2, leftUnseen: 0, lateStarts: 1 });
  // Both: 7, 10, 12, 20, 21.5, 30, 40 -> median 20 min; counts add up.
  assert.deepEqual(pick(m.both), { waitToBeSeenMedianSec: 1200, seen: 7, missed: 3, leftUnseen: 1, lateStarts: 2 });
  assert.deepEqual(Object.keys(m.bySite).sort(), ['site-a', 'site-b']);
});

test('the late-start margin is set by each site; a call within it is not late', () => {
  const ents = ENTITIES.map((x) => (x.id === 'site-b' ? { ...x, lateStartMarginMinutes: 15 } : x));
  const m = clinicMeasures(dayLog(), { ...RANGE, entities: ents });
  assert.equal(m.bySite['site-b'].lateStarts, 0, '12 min after the start is within Site B\'s 15 min');
  assert.equal(m.bySite['site-a'].lateStarts, 1, 'Site A keeps the default 10 min');
  assert.equal(m.both.lateStarts, 1);
});

test('no data: the median is null and is said as "not enough data yet"', () => {
  const m = clinicMeasures([], RANGE);
  assert.deepEqual(m.bySite, {});
  assert.equal(m.both.waitToBeSeenMedianSec, null);
  assert.deepEqual(pick(m.both), { waitToBeSeenMedianSec: null, seen: 0, missed: 0, leftUnseen: 0, lateStarts: 0 });
  assert.equal(NOT_ENOUGH_DATA, 'not enough data yet');
  assert.equal(measureWords(m.both).wait, 'not enough data yet');
  assert.equal(measureWords(clinicMeasures(dayLog(), RANGE).bySite['site-a']).wait, minWords(1500));
});

test('a patient seen with no call time recorded has no wait made up; one who is still waiting is not in the median', () => {
  const ev = dayLog();
  const at = (s) => `${DAY}T${s}:00.000Z`;
  ev.push({ id: 'x1', type: 'appointment.booked', subject: 'apt-09001', at: at('07:30'), actorRole: 'clinic-receptionist', data: { sessionId: 'ses-00002', slotTime: '14:15', code: 'pc-09001', slotType: 'new' } });
  ev.push({ id: 'x2', type: 'appointment.arrived', subject: 'apt-09001', at: at('14:10'), actorRole: 'clinic-receptionist', data: {} });
  ev.push({ id: 'x3', type: 'appointment.seen-no-times', subject: 'apt-09001', at: at('16:00'), actorRole: 'clinic-receptionist', data: {} });
  ev.push({ id: 'x4', type: 'appointment.booked', subject: 'apt-09002', at: at('07:30'), actorRole: 'clinic-receptionist', data: { sessionId: 'ses-00002', slotTime: '14:30', code: 'pc-09002', slotType: 'new' } });
  ev.push({ id: 'x5', type: 'appointment.arrived', subject: 'apt-09002', at: at('14:20'), actorRole: 'clinic-receptionist', data: {} });
  const m = clinicMeasures(ev, RANGE);
  assert.equal(m.bySite['site-a'].seen, 4, 'no new wait in the median');
  assert.equal(m.bySite['site-a'].waitToBeSeenMedianSec, 1500);
  assert.equal(m.bySite['site-a'].noTimes, 1, 'the one seen with no times is said, not hidden');
});

// The same visit, walked on a phone and tapped through at the front desk: Arrived at 10:02:07,
// called in by the clinician at 10:27:41. The walk's Result and A1 say the same wait to be seen.
test('done_when (#355): the walk and A1 give the same "wait to be seen" for the same visit', () => {
  const plan = [
    { name: 'Arrived', role: 'Patient', moment: true },
    { name: 'Checked in at front desk', role: 'Receptionist' },
    { name: 'Seen by clinician', role: 'Clinician' },
    { name: 'Left', role: 'Patient', moment: true },
  ];
  const w = newWalk({ id: 'walk-1', title: 'Clinic visit', at: T('10:01:30'), role: 'clinic-nurse', plan, repeatOf: 'map-1', walkNo: 2 });
  stepStart(w, T('10:02:07'), { listStep: 1 });            // Arrived (a moment: the clock starts here)
  stepStart(w, T('10:04:00'), { listStep: 2 }); stepDone(w, T('10:06:30'));
  stepStart(w, T('10:27:41'), { listStep: 3 }); stepDone(w, T('10:41:00')); // called in
  stepStart(w, T('10:43:10'), { listStep: 4 });            // Left
  const walkWait = visitTimes(walkSteps(w)).waitToBeSeenSec;
  assert.equal(walkWait, 25 * 60 + 34);

  const ev = [
    { id: 'v1', type: 'session.planned', subject: 'ses-00001', at: T('07:00'), actorRole: 'outpatient-manager', data: { sessionType: 'clinic', service: 'general-medicine', placeId: 'room-a', date: DAY, start: '10:00', minutes: 120, slotMinutes: 15, runByRole: 'clinic-nurse' } },
    { id: 'v2', type: 'appointment.booked', subject: 'apt-00001', at: T('07:30'), actorRole: 'booking-clerk', data: { sessionId: 'ses-00001', slotTime: '10:15', code: 'pc-00001', slotType: 'new' } },
    { id: 'v3', type: 'appointment.arrived', subject: 'apt-00001', at: T('10:02:07'), actorRole: 'clinic-receptionist', data: {} },
    { id: 'v4', type: 'appointment.called', subject: 'apt-00001', at: T('10:27:41'), actorRole: 'clinic-nurse', data: {} },
    { id: 'v5', type: 'appointment.finished', subject: 'apt-00001', at: T('10:41:00'), actorRole: 'clinic-nurse', data: {} },
  ];
  const a1 = clinicMeasures(ev, RANGE);
  assert.equal(a1.bySite['site-a'].waitToBeSeenMedianSec, walkWait, 'the same seconds');
  assert.equal(a1.both.waitToBeSeenMedianSec, walkWait);
  assert.equal(measureWords(a1.bySite['site-a']).wait, minWords(walkWait), 'and the same words: "26 min"');
  // Not from the booked time (10:15): that would be 12 min 41 s.
  assert.notEqual(a1.bySite['site-a'].waitToBeSeenMedianSec, 12 * 60 + 41);
});

function pick(x) {
  const { waitToBeSeenMedianSec, seen, missed, leftUnseen, lateStarts } = x;
  return { waitToBeSeenMedianSec, seen, missed, leftUnseen, lateStarts };
}

// A1 Clinic day says the figures from this one function: on Example Polyclinic, the day summary's
// site measures are exactly clinicMeasures for that day, with both sites and "Both sites".
test('A1 Clinic day: ospeli_clinics_day_summary carries clinicMeasures for the day, per site and for both', async () => {
  const { Core } = await import('../../web/app/core/core.js');
  const { MemoryAdapter } = await import('../../web/app/core/db.js');
  const { loadSyntheticHospital } = await import('../../web/app/core/generator.js');
  const { runCommand } = await import('../../web/app/core/commands.js');
  const at = '2026-11-10T18:00:00.000Z'; // 14:00 at the example site
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(at) });
  await loadSyntheticHospital(core, { end: at, example: 'polyclinic' });
  // #371: late starts are off by default at Example Polyclinic; this test is about the figure, so it switches it on.
  await runCommand(core, 'ospeli_clinics_late_starts_set', { on: true }, { type: 'human', role: 'outpatient-manager' });
  const out = await runCommand(core, 'ospeli_clinics_day_summary', {}, { type: 'human', role: 'outpatient-manager' });
  const ents = await core.listEntities();
  const offset = ents.find((e) => e.type === 'site').utcOffsetMinutes;
  const from = Date.parse(`${out.date}T00:00:00.000Z`) - offset * 60e3;
  const m = clinicMeasures(await core.events(), { from, to: from + 864e5, entities: ents });
  const sm = out.siteMeasures;
  assert.equal(sm.date, out.date);
  assert.deepEqual(sm.sites.map((s) => s.name), ['Central site', 'Riverside site']);
  for (const s of sm.sites) assert.deepEqual(pick(s), pick(m.bySite[s.id]), s.name);
  assert.deepEqual(pick(sm.both), pick(m.both));
  assert.ok(sm.both.seen > 0, 'the seed has patients called today');
  const short = await runCommand(core, 'ospeli_clinics_day_summary', { format: 'short' }, { type: 'human', role: 'outpatient-manager' });
  assert.equal(short.siteMeasures, undefined, 'full format only');
});
