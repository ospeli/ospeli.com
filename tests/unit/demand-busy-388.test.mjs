// Demand beside the map (ospeli/ospeli#388): clinic sessions with no "Arrived" taps are left out of
// the demand (their open minutes would dilute it), the busiest hour's arrivals are shown beside the
// average, and a step slower than the busiest hour's pace is flagged in plain words. A suggestion
// only: people decide. Synthetic fortnight of clinic sessions, arrivals and step times only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paceOf, clinicsDuring } from '../../web/app/modules/result-pace.js';

const DAY0 = Date.parse('2026-11-16T09:00:00Z');
const at = (day, min) => new Date(DAY0 + day * 86400000 + min * 60000).toISOString();
// Ten 4-hour sessions over a fortnight (weekdays). Sessions 1-6 have "Arrived" taps: session 1 has
// 5 arrivals in its first hour (one every 10 min), sessions 2-6 one each. Sessions 7-10 have none.
const DAYS = [0, 1, 2, 3, 4, 7, 8, 9, 10, 11];
const FORTNIGHT = DAYS.map((d, i) => ({ id: `ses-${i + 1}`, minutes: 240, startsAt: at(d, 0),
  arrivals: i === 0 ? [0, 10, 20, 30, 40].map((m) => at(d, m)) : i < 6 ? [at(d, 90)] : [] }));
const STEPS = [
  { stepId: 's2', order: 2, name: 'Booked in', role: 'Reception', workSec: 4 * 60 },
  { stepId: 's3', order: 3, name: 'Seen by a clinician', role: 'Doctor', workSec: 15 * 60 },
];

test('done_when: a fortnight, 6 of 10 sessions tapped: pace from those 6 only, the 4 left out said, busiest hour beside the average, a step slower than the busy hour flagged', () => {
  const p = paceOf({ sessions: FORTNIGHT, staff: { Reception: 1, Doctor: 1 }, steps: STEPS });
  assert.equal(p.enough, true);
  assert.equal(p.arrivals, 10);
  // Only the 6 tapped sessions' minutes: 6 x 240. Fails if the untapped sessions' minutes are in the total (2400).
  assert.equal(p.openMinutes, 6 * 240);
  assert.equal(p.line, '10 patients arrived over 24 h of clinic: about 0.4 an hour, one every 2 h 24 min.');
  assert.equal(p.leftOut, 4);
  assert.equal(p.leftOutLine, '4 sessions had no “Arrived” taps, left out.');
  // The busiest hour beside the average.
  assert.equal(p.busyArrivals, 5);
  assert.equal(p.busyEverySec, 12 * 60);
  assert.equal(p.busyLine, 'Busiest hour: 5 patients arrived, one every 12 min.');
  // The 15-min step keeps up with the average (one every 2 h 24 min) but not with the busiest hour.
  assert.deepEqual(p.slower.map((s) => s.stepId), ['s3']);
  assert.equal(p.slower[0].words, 'Slower than the busiest hour: in the busiest hour patients arrived every 12 min; this step takes 15 min.');
  assert.equal(p.steps.find((s) => s.stepId === 's2').slower, false);
  assert.equal(p.steps.find((s) => s.stepId === 's2').words, 'Keeps up: patients arrive every 2 h 24 min (every 12 min in the busiest hour); this step takes 4 min.');
});

test('every session untapped: no pace, and it says why (no taps), not "no clinic open"', () => {
  const p = paceOf({ sessions: FORTNIGHT.slice(6), staff: { Doctor: 1 }, steps: STEPS });
  assert.equal(p.enough, false);
  assert.equal(p.openMinutes, 0);
  assert.match(p.line, /^Not enough arrivals to set a pace: no “Arrived” taps/);
  assert.equal(p.leftOutLine, '4 sessions had no “Arrived” taps, left out.');
});

test('one untapped session: "1 session had …"; all tapped: nothing left out', () => {
  assert.equal(paceOf({ sessions: FORTNIGHT.slice(0, 7), steps: [] }).leftOutLine, '1 session had no “Arrived” taps, left out.');
  const all = paceOf({ sessions: FORTNIGHT.slice(0, 6), steps: [] });
  assert.equal(all.leftOut, 0);
  assert.equal(all.leftOutLine, null);
});

test('clinicsDuring keeps each session (id, open minutes, start) so taps can be counted per session', () => {
  const records = [{ startedAt: at(0, 30), finishedAt: at(0, 70) }, { startedAt: at(7, 30), finishedAt: at(7, 70) }];
  const sessions = FORTNIGHT.map(({ arrivals, ...s }) => ({ ...s, service: 'gen', placeId: 'dept-a', serviceWord: 'General clinic', placeName: 'Outpatients', endsAt: new Date(Date.parse(s.startsAt) + 240 * 60000).toISOString(), state: 'held' }));
  const [g] = clinicsDuring(sessions, records);
  assert.deepEqual(g.sessions.map((s) => [s.id, s.minutes]), [['ses-1', 240], ['ses-6', 240]]);
});
