// Demand beside the map (ospeli/ospeli#330, pilot pack P7): arrivals per hour from the Clinics
// "Arrived" taps, the time available per patient (the pace), and the walked steps slower than that
// pace, flagged in plain words. A suggestion only: people decide. Measured by step and role, never
// a person. Synthetic arrivals and step times only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paceOf, paceSteps, clinicsDuring, PACE_MIN_ARRIVALS, NOT_ENOUGH } from '../../web/app/modules/result-pace.js';

const T0 = Date.parse('2026-11-17T09:00:00Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();
// 10 arrivals an hour over a 2-hour clinic: one every 6 minutes.
const TEN_AN_HOUR = Array.from({ length: 20 }, (_, i) => at(i * 6));
const STEPS = [
  { stepId: 's1', order: 1, name: 'Arrived', role: 'Patient', workSec: 0, moment: true },
  { stepId: 's2', order: 2, name: 'Booked in', role: 'Reception', workSec: 4 * 60 },
  { stepId: 's3', order: 3, name: 'Seen by a clinician', role: 'Doctor', workSec: 9 * 60 },
  { stepId: 's4', order: 4, name: 'Left department', role: 'Patient', workSec: 0, moment: true },
];

test('done_when: 10 arrivals an hour, one person at a 9-min step: flagged; a 4-min step is not', () => {
  const p = paceOf({ arrivals: TEN_AN_HOUR, openMinutes: 120, staff: { Reception: 1, Doctor: 1 }, steps: STEPS });
  assert.equal(p.enough, true);
  assert.equal(p.perHour, 10);
  assert.equal(p.everySec, 360);
  assert.equal(p.line, '20 patients arrived over 2 h of clinic: about 10 an hour, one every 6 min.');
  assert.deepEqual(p.slower.map((x) => x.stepId), ['s3']);
  assert.equal(p.slower[0].words, 'Slower than the pace: patients arrive every 6 min; this step takes 9 min.');
  const reg = p.steps.find((x) => x.stepId === 's2');
  assert.equal(reg.slower, false);
  assert.equal(reg.words, 'Keeps up: patients arrive every 6 min; this step takes 4 min.');
  // Moments and the patient's own steps are not staff time: never judged.
  assert.equal(p.steps.some((x) => x.stepId === 's1' || x.stepId === 's4'), false);
  // Time available per patient, by role (people × open minutes ÷ arrivals), never a named person.
  assert.deepEqual(p.roles.map((r) => [r.role, r.people, r.availableSec]), [['Reception', 1, 360], ['Doctor', 1, 360]]);
});

test('the slowest step against the pace is flagged first', () => {
  const steps = [...STEPS.slice(0, 3), { stepId: 's5', order: 5, name: 'Treatment and advice', role: 'Nurse', workSec: 12 * 60 }];
  const p = paceOf({ arrivals: TEN_AN_HOUR, openMinutes: 120, staff: { Reception: 1, Doctor: 1, Nurse: 1 }, steps });
  assert.deepEqual(p.slower.map((x) => x.stepId), ['s5', 's3']);
});

test('two people in the role share the step: a 9-min step keeps up with one patient every 6 min', () => {
  const p = paceOf({ arrivals: TEN_AN_HOUR, openMinutes: 120, staff: { Reception: 1, Doctor: 2 }, steps: STEPS });
  const doc = p.steps.find((x) => x.stepId === 's3');
  assert.equal(doc.slower, false);
  assert.equal(doc.perPatientSec, 270);
  assert.equal(doc.words, 'Keeps up: patients arrive every 6 min; this step takes 9 min, and with 2 people one is free every 4 min 30 s.');
});

test('steps of one role are added up: each keeps up, together they do not', () => {
  const steps = [{ stepId: 'a', order: 1, name: 'Triage', role: 'Nurse', workSec: 4 * 60 }, { stepId: 'b', order: 2, name: 'Dressing', role: 'Nurse', workSec: 4 * 60 }];
  const p = paceOf({ arrivals: TEN_AN_HOUR, openMinutes: 120, staff: { Nurse: 1 }, steps });
  assert.equal(p.slower.length, 0);
  assert.deepEqual(p.rolesSlower.map((r) => r.role), ['Nurse']);
  assert.equal(p.rolesSlower[0].words, 'Together the Nurse steps take 8 min a patient: slower than the pace of one every 6 min.');
});

test('no arrivals recorded: "Not enough arrivals to set a pace", never a made-up number', () => {
  const p = paceOf({ arrivals: [], openMinutes: 120, staff: { Doctor: 1 }, steps: STEPS });
  assert.equal(p.enough, false);
  assert.equal(p.perHour, null);
  assert.equal(p.everySec, null);
  assert.match(p.line, new RegExp(`^${NOT_ENOUGH}`));
  assert.doesNotMatch(p.line, /an hour|every \d/);
  assert.deepEqual(p.slower, []);
  // Too few to set a pace, too.
  const few = paceOf({ arrivals: TEN_AN_HOUR.slice(0, PACE_MIN_ARRIVALS - 1), openMinutes: 120, staff: {}, steps: STEPS });
  assert.equal(few.enough, false);
  assert.match(few.line, /^Not enough arrivals to set a pace/);
  // No open time: no pace either.
  assert.equal(paceOf({ arrivals: TEN_AN_HOUR, openMinutes: 0, staff: {}, steps: STEPS }).enough, false);
});

test('a role with no people entered is "not set", with a plain prompt, and is not judged', () => {
  const p = paceOf({ arrivals: TEN_AN_HOUR, openMinutes: 120, staff: { Reception: 1 }, steps: STEPS });
  assert.deepEqual(p.notSet, ['Doctor']);
  assert.equal(p.slower.length, 0);
  assert.equal(p.prompt, 'Say how many people work as Doctor while the clinic is open, to compare its steps with the pace.');
  const none = paceOf({ arrivals: TEN_AN_HOUR, openMinutes: 120, staff: {}, steps: STEPS });
  assert.equal(none.prompt, 'Say how many people work in each role while the clinic is open, to compare each step with the pace.');
});

test('paceSteps: a list step\'s hands-on time is the middle of its walks; moments and steps after the visit are left out', () => {
  const list = [{ id: 'm-s1', name: 'Arrived', role: 'Patient', moment: true }, { id: 'm-s2', name: 'Booked in', role: 'Reception' }, { id: 'm-s3', name: 'Seen', role: 'Doctor' }, { id: 'm-s4', name: 'Letter typed', role: 'Secretary', afterVisit: true }];
  const rec = (works) => ({ startedAt: at(0), finishedAt: at(30), steps: [{ stepId: 'm-s1', waitSec: 0, workSec: 0, moment: true }, ...works.map(([id, w]) => ({ stepId: id, waitSec: 60, workSec: w }))] });
  const steps = paceSteps(list, [rec([['m-s2', 200], ['m-s3', 500]]), rec([['m-s2', 240], ['m-s3', 600]]), rec([['m-s2', 300], ['m-s3', 540], ['m-s4', 900]])]);
  assert.deepEqual(steps.map((s) => [s.stepId, s.role, s.workSec]), [['m-s2', 'Reception', 240], ['m-s3', 'Doctor', 540]]);
});

test('clinicsDuring: the clinic sessions that ran during a walk, grouped by clinic, with their arrivals and open minutes', () => {
  const records = [{ startedAt: at(30), finishedAt: at(70) }];
  const sessions = [
    { id: 'ses-1', service: 'gen', placeId: 'dept-a', serviceWord: 'General clinic', placeName: 'Site A outpatients', startsAt: at(0), endsAt: at(120), minutes: 120, state: 'held' },
    { id: 'ses-2', service: 'gen', placeId: 'dept-b', serviceWord: 'General clinic', placeName: 'Site B outpatients', startsAt: at(0), endsAt: at(60), minutes: 60, state: 'planned' },
    { id: 'ses-3', service: 'gen', placeId: 'dept-a', serviceWord: 'General clinic', placeName: 'Site A outpatients', startsAt: at(200), endsAt: at(260), minutes: 60, state: 'planned' },
    { id: 'ses-4', service: 'gen', placeId: 'dept-a', serviceWord: 'General clinic', placeName: 'Site A outpatients', startsAt: at(0), endsAt: at(120), minutes: 120, state: 'cancelled' },
  ];
  const groups = clinicsDuring(sessions, records);
  assert.deepEqual(groups.map((g) => [g.key, g.name, g.sessionIds, g.openMinutes]), [['gen|dept-a', 'General clinic, Site A outpatients', ['ses-1'], 120], ['gen|dept-b', 'General clinic, Site B outpatients', ['ses-2'], 60]]);
});
