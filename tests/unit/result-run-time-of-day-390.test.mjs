// The run chart says each walk's time of day, and warns when the walks before the mark and the
// walks after it were walked at different times of day (ospeli/ospeli#390): a signal (#446) may
// then be only the time of day. One rule for the time of day everywhere: core/walk.js (the walk
// aim's bucketing). A mixed spread is not flagged, so noise is not called a time-of-day split.
// Synthetic numbers only; times are built on the phone's own (local) clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runChart, runWords } from '../../web/app/modules/result-run.js';
import { timeOfDayAt, timesOfDay } from '../../web/app/core/walk.js';

const LINE = 'Before and after were walked at different times of day';
// Walk i (from 0) on 2 Nov 2026 + i days, at the given local hour.
const at = (i, hour) => new Date(2026, 10, 2 + i, hour, 15).toISOString();
const walks = (mins, hours) => mins.map((m, i) => ({ at: at(i, hours[i]), sec: m * 60 }));
const markBefore = (i) => new Date(2026, 10, 2 + i, 0, 0).toISOString();
const BEFORE = [30, 31, 29, 32, 30, 31];
const AFTER = [22, 21, 23, 20, 22, 21];

test('time of day is the walk aim\'s one rule (core/walk.js), on the phone\'s own clock', () => {
  assert.equal(timeOfDayAt(new Date(2026, 10, 2, 10, 59).toISOString()), 'morning');
  assert.equal(timeOfDayAt(new Date(2026, 10, 2, 11, 0).toISOString()), 'midday');
  assert.equal(timeOfDayAt(new Date(2026, 10, 2, 14, 0).toISOString()), 'afternoon');
  assert.equal(timeOfDayAt(new Date(2026, 10, 2, 17, 0).toISOString()), 'evening');
  assert.equal(timeOfDayAt('not a date'), null);
  // The walk aim reads the same rule.
  assert.deepEqual(timesOfDay([{ startedAt: at(0, 9) }, { startedAt: at(1, 15) }]).walked, ['morning', 'afternoon']);
});

test('each point carries its time of day', () => {
  const c = runChart(walks([...BEFORE, ...AFTER], [9, 12, 15, 9, 12, 15, 9, 12, 15, 9, 12, 15]), markBefore(6));
  assert.deepEqual(c.points.map((p) => p.timeOfDay), ['morning', 'midday', 'afternoon', 'morning', 'midday', 'afternoon',
    'morning', 'midday', 'afternoon', 'morning', 'midday', 'afternoon']);
});

test('all before-walks in the morning, all after-walks in the afternoon: the verdict adds the time-of-day line', () => {
  const c = runChart(walks([...BEFORE, ...AFTER], [8, 9, 10, 9, 8, 10, 14, 15, 16, 15, 14, 16]), markBefore(6));
  assert.equal(c.verdict, 'signal');
  assert.equal(c.timesDiffer, true);
  const w = runWords(c);
  assert.match(w, /^A signal worth a closer look: 12 of the 12 walks sit outside the other side's range; the walks after the mark took less time/);
  assert.ok(w.includes(`${LINE}: the walks before the mark in the morning, the walks after it in the afternoon.`), w);
});

test('a mixed spread before and after: no time-of-day line (noise is not flagged)', () => {
  const c = runChart(walks([...BEFORE, ...AFTER], [9, 15, 12, 9, 15, 9, 15, 9, 12, 15, 9, 15]), markBefore(6));
  assert.equal(c.verdict, 'signal');
  assert.equal(c.timesDiffer, false);
  assert.ok(!runWords(c).includes(LINE), runWords(c));
});

test('one time of day shared by before and after: not flagged', () => {
  const c = runChart(walks([...BEFORE, ...AFTER], [9, 9, 9, 9, 9, 9, 9, 15, 15, 15, 15, 15]), markBefore(6));
  assert.equal(c.timesDiffer, false);
  assert.ok(!runWords(c).includes(LINE));
});

test('no change marked, or nothing after the mark: no time-of-day line', () => {
  const pts = walks([...BEFORE, ...AFTER], [8, 9, 10, 9, 8, 10, 14, 15, 16, 15, 14, 16]);
  assert.ok(!runWords(runChart(pts)).includes(LINE));
  assert.ok(!runWords(runChart(pts.slice(0, 6), markBefore(6))).includes(LINE));
});
