// The run chart needs a steady middle line before it can call a change real (ospeli/ospeli#367).
// With 1 walk before the mark and 6 lower walks after, the middle line is one walk's time, so the
// chart must read "Not a real change yet" and say how many walks are needed before the mark. With
// the agreed minimum (6 walks before, the pilot runbook's "Do at least 6 walks before you mark the
// change") and the same 6 lower walks after, it still reads "A real change". Synthetic numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as run from '../../web/app/modules/result-run.js';

const { runChart, runWords, BEFORE_MIN } = run;

const DAY = 24 * 3600 * 1000;
const START = Date.parse('2026-11-02T09:00:00Z');
const walks = (mins) => mins.map((m, i) => ({ at: new Date(START + i * DAY).toISOString(), sec: m * 60 }));
const markBefore = (i) => new Date(START + i * DAY - 3600 * 1000).toISOString();
const AFTER = [22, 21, 23, 20, 22, 21];

test('the agreed minimum before the mark is 6 walks', () => {
  assert.equal(BEFORE_MIN, 6);
});

test('1 walk before the mark and 6 lower walks after: not a real change yet, and it says how many walks are needed', () => {
  const c = runChart(walks([30, ...AFTER]), markBefore(1));
  assert.equal(c.before, 1);
  assert.equal(c.after, 6);
  assert.notEqual(c.verdict, 'shift');
  assert.notEqual(c.verdict, 'trend');
  assert.deepEqual(c.run, [], 'no walks are picked out as meeting a rule');
  const w = runWords(c);
  assert.doesNotMatch(w, /^A real change/);
  assert.match(w, /^Not a real change yet: only 1 walk before the mark\./);
  assert.match(w, /at least 6 walks before the mark/);
});

test('5 walks before the mark (one short) and 6 lower walks after: still not a real change yet, 1 more needed', () => {
  const c = runChart(walks([30, 31, 29, 32, 30, ...AFTER]), markBefore(5));
  assert.equal(c.before, 5);
  const w = runWords(c);
  assert.doesNotMatch(w, /^A real change/);
  assert.match(w, /^Not a real change yet: only 5 walks before the mark\./);
  assert.match(w, /at least 6 walks before the mark/);
});

test('6 walks before the mark (the agreed minimum) and the same 6 lower walks after: a real change', () => {
  const c = runChart(walks([30, 31, 29, 32, 30, 31, ...AFTER]), markBefore(6));
  assert.equal(c.before, 6);
  assert.equal(c.verdict, 'shift');
  assert.equal(c.dir, 'down');
  assert.match(runWords(c), /^A real change: the 6 walks after the mark all took less time than the middle line/);
});

test('6 walks before and a 5-walk trend after: a real change; the same trend with 2 before is not yet', () => {
  assert.equal(runChart(walks([30, 30, 30, 30, 30, 30, 31, 33, 35, 37, 39]), markBefore(6)).verdict, 'trend');
  const few = runChart(walks([30, 30, 31, 33, 35, 37, 39]), markBefore(2));
  assert.match(runWords(few), /^Not a real change yet: only 2 walks before the mark\./);
});
