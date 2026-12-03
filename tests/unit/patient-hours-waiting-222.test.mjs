// Issue #222 (Expert panel, 2 Dec): patient-hours waiting for a bed, the bed board's headline.
// (1) A patient who leaves the emergency department without a ward bed stopped waiting then; only
// "admitted" used to end a wait, so such a patient grew by 24 hours a day for ever. (2) Patient-hours
// is a total over time, so only the hours inside the period count: days add up to weeks, and a busy
// night is not charged again to the next morning. The 90th percentile is of whole waits that ended in
// the period. (3) A second decision to admit for the same patient keeps the first time.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeKpi, kpiById } from '../../web/app/core/kpi.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';

const ID = 'patient-hours-waiting-bed';
let seq = 0;
const ev = (at, type, subject, data = null) => ({ seq: ++seq, at, type, subject, actorRole: 'system', data });
// The issue's four-event log. Patient 1: decision 1 Jan 10:00, leaves the ED 12:00, never admitted.
// Patient 2: decision 1 Jan 20:00, in a ward bed 2 Jan 04:00 (8 hours).
const LOG = [
  ev('2027-01-01T10:00:00.000Z', 'ae.decision-to-admit', 'enc-1'),
  ev('2027-01-01T12:00:00.000Z', 'ae.departed', 'enc-1'),
  ev('2027-01-01T20:00:00.000Z', 'ae.decision-to-admit', 'enc-2'),
  ev('2027-01-02T04:00:00.000Z', 'patient.admitted', 'enc-2', { bedId: 'b1' }),
];
const dd = (d) => String(d).padStart(2, '0');
const day = (d) => ({ since: `2027-01-${dd(d)}T00:00:00.000Z`, until: `2027-01-${dd(d + 1)}T00:00:00.000Z` });
const pick = (r) => ({ value: r.value, patients: r.denominator, waiting: r.waiting, left: r.leftWithoutBed });

test('#222: the issue\'s table, hand-checked', () => {
  assert.deepEqual(pick(computeKpi(ID, LOG, day(1))), { value: 6, patients: 2, waiting: 1, left: 1 }, '1 Jan: 2 h + 4 h, one still waiting at midnight');
  assert.deepEqual(pick(computeKpi(ID, LOG, day(2))), { value: 4, patients: 1, waiting: 0, left: 0 }, '2 Jan: the 4 h after midnight only');
  assert.deepEqual(pick(computeKpi(ID, LOG, day(9))), { value: 0, patients: 0, waiting: 0, left: 0 }, '9 Jan: nobody waiting, 0 h');
  const both = computeKpi(ID, LOG, { since: day(1).since, until: day(2).until });
  assert.deepEqual(pick(both), { value: 10, patients: 2, waiting: 0, left: 1 }, '1 and 2 Jan together: 2 h + 8 h');
  assert.equal(computeKpi(ID, LOG, day(1)).value + computeKpi(ID, LOG, day(2)).value, both.value, 'the days add up to the two days');
  // The 90th percentile is of whole waits that ended in the period: 2 h on 1 Jan (the 8 h wait had not ended).
  assert.equal(computeKpi(ID, LOG, day(1)).p90, 2);
  assert.equal(both.p90, 8, 'nearest rank of 2 and 8');
  assert.equal(computeKpi(ID, LOG, day(9)).p90, null);
});

test('#222: a second decision to admit for the same patient keeps the first time', () => {
  const log = [
    ev('2027-01-01T08:00:00.000Z', 'ae.decision-to-admit', 'enc-9'),
    ev('2027-01-01T11:00:00.000Z', 'ae.decision-to-admit', 'enc-9'), // recorded again
    ev('2027-01-01T14:00:00.000Z', 'patient.admitted', 'enc-9', { bedId: 'b2' }),
  ];
  const r = computeKpi(ID, log, day(1));
  assert.equal(r.value, 6, '08:00 to 14:00, not 11:00 to 14:00');
  assert.equal(r.p90, 6);
});

test('#222: on a week of the example hospital, the seven daily totals add up to the weekly total', async () => {
  const END = '2026-11-08T04:00:00.000Z'; // midnight at the example site (UTC-4)
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const events = await core.events();
  const start = Date.parse(END) - 7 * 864e5;
  const at = (ms) => new Date(ms).toISOString();
  const week = computeKpi(ID, events, { since: at(start), until: END });
  let sum = 0;
  for (let d = 0; d < 7; d++) sum += computeKpi(ID, events, { since: at(start + d * 864e5), until: at(start + (d + 1) * 864e5) }).value;
  assert.ok(week.value > 0);
  assert.ok(Math.abs(sum - week.value) < 1e-6, `days ${sum} against the week ${week.value}`);
});

test('#222: the definition says the wait ends at a ward bed or at leaving the ED, and counts only hours inside the period', () => {
  const k = kpiById(ID);
  assert.match(k.numerator, /hours inside the period/);
  assert.match(k.numerator, /leaves the emergency department without a ward bed/);
  assert.match(k.numerator, /90th percentile of whole waits that ended in the period/);
  assert.match(k.exclusions, /first decision to admit/);
});
