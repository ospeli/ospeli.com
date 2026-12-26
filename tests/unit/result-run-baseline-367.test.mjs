// The chart needs enough walks before the mark before it reads the walks after it (ospeli/ospeli#367).
// Since #446 the minimum is the end count's: 5 walks on each side of the mark. With 1 walk before the
// mark and 6 lower walks after, the chart reads "Too few walks to compare" and says how many more are
// needed before the mark. With 5 before and the same 6 lower after, it reads a signal worth a closer
// look, never "a real change". Synthetic numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as run from '../../web/app/modules/result-run.js';

const { runChart, runWords, SIDE_MIN } = run;

const DAY = 24 * 3600 * 1000;
const START = Date.parse('2026-11-02T09:00:00Z');
const walks = (mins) => mins.map((m, i) => ({ at: new Date(START + i * DAY).toISOString(), sec: m * 60 }));
const markBefore = (i) => new Date(START + i * DAY - 3600 * 1000).toISOString();
const AFTER = [22, 21, 23, 20, 22, 21];

test('the minimum on each side of the mark is 5 walks', () => {
  assert.equal(SIDE_MIN, 5);
});

test('1 walk before the mark and 6 lower walks after: too few, and it says how many walks are needed', () => {
  const c = runChart(walks([30, ...AFTER]), markBefore(1));
  assert.equal(c.before, 1);
  assert.equal(c.after, 6);
  assert.equal(c.verdict, 'too-few');
  assert.deepEqual(c.run, [], 'no walks are picked out');
  const w = runWords(c);
  assert.match(w, /^Too few walks to compare/);
  assert.doesNotMatch(w, /^A signal|real change/i);
  assert.match(w, /^Too few walks to compare: 4 more before the mark\./);
});

test('4 walks before the mark (one short) and 6 lower walks after: still too few, 1 more needed', () => {
  const c = runChart(walks([30, 31, 29, 32, ...AFTER]), markBefore(4));
  assert.equal(c.before, 4);
  const w = runWords(c);
  assert.equal(c.verdict, 'too-few');
  assert.match(w, /^Too few walks to compare: 1 more before the mark\./);
});

test('5 walks before the mark (the minimum) and the same 6 lower walks after: a signal worth a closer look', () => {
  const c = runChart(walks([30, 31, 29, 32, 30, ...AFTER]), markBefore(5));
  assert.equal(c.before, 5);
  assert.equal(c.verdict, 'signal');
  assert.equal(c.dir, 'down');
  assert.match(runWords(c), /^A signal worth a closer look: every walk after the mark took less time than every walk before it/);
});

test('a rising run after the mark with 2 before: too few, however steep', () => {
  const few = runChart(walks([30, 30, 31, 33, 35, 37, 39]), markBefore(2));
  assert.equal(few.verdict, 'too-few');
  assert.match(runWords(few), /^Too few walks to compare: 3 more before the mark\./);
});
