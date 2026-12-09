// Dated walk chart (pilot pack P5, ospeli/ospeli#328), read since #446 with the end count the
// before-and-after table uses (decision record 2026-12-09). Middle line: the median of the walks
// before the mark (drawn only). Under 5 walks a side: "Too few walks to compare". From 5 and 5: when
// one side holds the longest walk and the other the shortest, the walks outside the other side's
// range are counted; 7 or more is "A signal worth a closer look", fewer "No clear difference".
// The fixed "6 in a row" shift and "5 going the same way" trend rules are gone. Synthetic numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runChart, runWords, endCount, SIDE_MIN, END_COUNT } from '../../web/app/modules/result-run.js';

const DAY = 24 * 3600 * 1000;
const START = Date.parse('2026-11-02T09:00:00Z');
// Walks a day apart, totals given in minutes.
const walks = (mins) => mins.map((m, i) => ({ at: new Date(START + i * DAY).toISOString(), sec: m * 60 }));
const markBefore = (i) => new Date(START + i * DAY - 3600 * 1000).toISOString();

test('the rule sizes are the decided ones (5 a side, 7 outside)', () => {
  assert.equal(SIDE_MIN, 5);
  assert.equal(END_COUNT, 7);
});

test('12 walks, a step change after the mark (6 before at about 30 min, 6 after at about 21 min): a signal, all 12 counted', () => {
  const c = runChart(walks([30, 31, 30, 31, 29, 32, 22, 21, 23, 20, 22, 21]), markBefore(6));
  assert.equal(c.before, 6);
  assert.equal(c.after, 6);
  assert.equal(c.median, 30.5 * 60);
  assert.equal(c.verdict, 'signal');
  assert.equal(c.dir, 'down');
  assert.equal(c.count, 12);
  assert.deepEqual(c.run, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(c.points.map((p) => p.side), ['before', 'before', 'before', 'before', 'before', 'before', 'after', 'after', 'after', 'after', 'after', 'after']);
  assert.match(runWords(c), /^A signal worth a closer look: 12 of the 12 walks sit outside the other side's range; the walks after the mark took less time\./);
});

test('12 walks of noise around a flat level: no clear difference, nothing picked out', () => {
  const c = runChart(walks([29, 31, 30, 32, 28, 31, 29, 33, 30, 27, 34, 31]), markBefore(6));
  assert.equal(c.after, 6);
  assert.equal(c.verdict, 'no-signal');
  assert.deepEqual(c.run, []);
  assert.match(runWords(c), /^No clear difference/);
});

test('3 walks after the mark: too few, even all on one side, and the words say how many more', () => {
  const c = runChart(walks([30, 31, 29, 32, 30, 31, 30, 20, 21, 22]), markBefore(7));
  assert.equal(c.after, 3);
  assert.equal(c.verdict, 'too-few');
  assert.deepEqual(c.run, []);
  assert.match(runWords(c), /^Too few walks to compare: 2 more after the mark\./);
  assert.match(runWords(c), /From 5 walks on each side of the mark, 7 or more walks outside the other side's range is a signal worth a closer look/);
});

test('5 walks after the mark all going up from a flat level: a signal only through the end count, said as longer', () => {
  const c = runChart(walks([30, 30, 30, 30, 30, 30, 31, 33, 35, 37, 39]), markBefore(6));
  // All 5 after are above every before walk; the 6 before tie at 30 and are all below every after walk.
  assert.equal(c.verdict, 'signal');
  assert.equal(c.dir, 'up');
  assert.equal(c.count, 11);
  assert.match(runWords(c), /the walks after the mark took more time/);
  assert.doesNotMatch(runWords(c), /each time/);
});

test('the end count: ties at an end give no direction; only walks strictly outside count', () => {
  assert.deepEqual(endCount([1, 2, 3], [0, 4]), { count: 0, dir: null, outside: { before: [], after: [] } });
  const e = endCount([5, 6, 7, 8, 9], [1, 2, 3, 6, 7]);
  assert.equal(e.dir, 'down');
  assert.equal(e.count, 2 + 3, 'before 8 and 9 above every after; after 1, 2, 3 below every before');
});

test('walks are put in date order; a walk at the mark itself counts as after', () => {
  const pts = walks([30, 31, 30, 31, 29, 32, 22, 21, 23, 20, 22, 21]).reverse();
  const c = runChart(pts, walks([0, 0, 0, 0, 0, 0, 0])[6].at);
  assert.deepEqual(c.points.map((p) => p.sec / 60), [30, 31, 30, 31, 29, 32, 22, 21, 23, 20, 22, 21]);
  assert.equal(c.before, 6);
  assert.equal(c.verdict, 'signal');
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
