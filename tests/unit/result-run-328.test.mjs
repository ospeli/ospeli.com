// Dated walk chart (pilot pack P5, ospeli/ospeli#328): walk totals by date, a change a person
// marked, and plain run-chart rules. Centre line: the median of the walks before the mark. A shift
// is 6 or more walks in a row after the mark all above or all below it (a walk on the line neither
// breaks nor counts); a trend is 5 or more in a row all going up or all going down. Anything less
// reads "Not a real change yet". Synthetic numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runChart, runWords, SHIFT_RUN, TREND_RUN } from '../../web/app/modules/result-run.js';

const DAY = 24 * 3600 * 1000;
const START = Date.parse('2026-11-02T09:00:00Z');
// Walks a day apart, totals given in minutes.
const walks = (mins) => mins.map((m, i) => ({ at: new Date(START + i * DAY).toISOString(), sec: m * 60 }));
const markBefore = (i) => new Date(START + i * DAY - 3600 * 1000).toISOString();

test('the rule sizes are the standard ones', () => {
  assert.equal(SHIFT_RUN, 6);
  assert.equal(TREND_RUN, 5);
});

test('12 walks, a step change after the mark (6 before at about 30 min, 6 after at about 21 min): flagged as a shift', () => {
  const c = runChart(walks([30, 31, 30, 31, 29, 32, 22, 21, 23, 20, 22, 21]), markBefore(6));
  assert.equal(c.before, 6);
  assert.equal(c.after, 6);
  assert.equal(c.median, 30.5 * 60);
  assert.equal(c.verdict, 'shift');
  assert.equal(c.dir, 'down');
  assert.deepEqual(c.run, [6, 7, 8, 9, 10, 11]);
  assert.deepEqual(c.points.map((p) => p.side), ['before', 'before', 'before', 'before', 'before', 'before', 'after', 'after', 'after', 'after', 'after', 'after']);
  assert.match(runWords(c), /^A real change: the 6 walks after the mark all took less time than the middle line/);
});

test('12 walks of noise around a flat level: not flagged', () => {
  const c = runChart(walks([29, 31, 30, 32, 28, 31, 29, 33, 30, 27, 34, 31]), markBefore(6));
  assert.equal(c.after, 6);
  assert.equal(c.verdict, 'none');
  assert.equal(c.dir, null);
  assert.deepEqual(c.run, []);
  assert.match(runWords(c), /^Not a real change yet/);
});

test('3 walks after the mark read "not a real change yet", even all on one side', () => {
  const c = runChart(walks([30, 31, 29, 32, 30, 31, 30, 20, 21, 22]), markBefore(7));
  assert.equal(c.after, 3);
  assert.equal(c.verdict, 'not-yet');
  assert.match(runWords(c), /^Not a real change yet: 3 walks after the mark/);
  assert.match(runWords(c), /6 in a row on one side of the middle line, or 5 in a row going the same way/);
});

test('5 walks after the mark all going up: a trend', () => {
  const c = runChart(walks([30, 30, 30, 30, 30, 30, 31, 33, 35, 37, 39]), markBefore(6));
  assert.equal(c.verdict, 'trend');
  assert.equal(c.dir, 'up');
  assert.deepEqual(c.run, [6, 7, 8, 9, 10]);
  assert.match(runWords(c), /^A real change: the 5 walks after the mark took longer each time/);
});

test('a walk on the middle line neither breaks nor counts towards a shift', () => {
  const on = runChart(walks([30, 30, 30, 30, 30, 30, 25, 25, 30, 25, 25, 25, 25]), markBefore(6));
  assert.equal(on.median, 30 * 60);
  assert.equal(on.verdict, 'shift');
  assert.deepEqual(on.run, [6, 7, 9, 10, 11, 12]);
  const short = runChart(walks([30, 30, 30, 30, 30, 30, 25, 25, 30, 25, 25, 25]), markBefore(6));
  assert.equal(short.verdict, 'not-yet', 'five below and one on the line is not six');
});

test('walks are put in date order; a walk at the mark itself counts as after', () => {
  const pts = walks([30, 31, 30, 31, 29, 32, 22, 21, 23, 20, 22, 21]).reverse();
  const c = runChart(pts, walks([0, 0, 0, 0, 0, 0, 0])[6].at);
  assert.deepEqual(c.points.map((p) => p.sec / 60), [30, 31, 30, 31, 29, 32, 22, 21, 23, 20, 22, 21]);
  assert.equal(c.verdict, 'shift');
});

test('no mark, or no walk before it: no verdict, and the words say what to do', () => {
  const none = runChart(walks([30, 31, 29]), null);
  assert.equal(none.verdict, 'no-mark');
  assert.equal(none.median, 30 * 60, 'the middle line is the median of all the walks');
  assert.match(runWords(none), /Mark a change/);
  const first = runChart(walks([30, 31, 29]), markBefore(0));
  assert.equal(first.verdict, 'no-before');
  assert.match(runWords(first), /no walk before the mark/i);
});
