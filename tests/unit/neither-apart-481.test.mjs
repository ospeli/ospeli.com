// ospeli/ospeli#481 item 2: before 30, 40, 41, 42, 43 min and after 25, 26, 27, 35, 45 min. The
// after side has both the longest and the shortest walk, so neither side sits apart. The table said
// "0 of the 10 walks sit outside the other side's range", which is not true as written (four of the
// after walks are outside 30 to 43). The table and the action's line now use the chart's sentence.
// Synthetic numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { totalDiff } from '../../web/app/modules/result-data.js';
import { runChart, END_COUNT } from '../../web/app/modules/result-run.js';

const min = (xs) => xs.map((m) => m * 60);
const BEFORE = min([30, 40, 41, 42, 43]);
const AFTER = min([25, 26, 27, 35, 45]);

test('the before-and-after table gives the chart\'s sentence when one side holds both ends', () => {
  const d = totalDiff(BEFORE, AFTER);
  assert.equal(d.dir, 'no-signal');
  assert.doesNotMatch(d.text, /0 of the 10 walks sit outside/);
  assert.equal(d.text, `no clear difference: one side has both the longest and the shortest walk, so neither side sits apart; a signal needs ${END_COUNT} walks outside the other side's range`);
});

test('the dated chart says the same (unchanged)', () => {
  const day = (i) => new Date(Date.UTC(2027, 0, 4 + i, 9)).toISOString();
  const pts = [...BEFORE.map((sec, i) => ({ at: day(i), sec })), ...AFTER.map((sec, i) => ({ at: day(10 + i), sec }))];
  const c = runChart(pts, day(9));
  assert.equal(c.verdict, 'no-signal');
  assert.equal(c.dir, null);
});

test('sides that do sit apart still give the count', () => {
  const d = totalDiff(min([30, 31, 32, 33, 34]), min([20, 31, 32, 33, 33.5]));
  assert.match(d.text, /^no clear difference: 2 of the 10 walks sit outside the other side's range/);
});
