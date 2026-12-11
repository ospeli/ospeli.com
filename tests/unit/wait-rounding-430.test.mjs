// ospeli/ospeli#430, design audit 10 Dec 2026 (rounding): a walk that waited 1 min 37 s in all read
// "at least 1 min waiting" beside "3 min start to finish", and the two-walk line "Waiting 1 to 3 min".
// The one rounding rule (core/durations.js, pilot pack P6) now says a walk's totals as it says a
// step's time: minutes and seconds under 10 minutes, whole minutes from 10; the waiting figure and the
// start to finish beside it by the same rule, and "at least" only for a walk paused during a wait.
// Synthetic imaging visit at no real site; made-up step names and times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { stepsInSeconds } from '../../web/app/core/walk.js';
import { stepTime, minWords, SECONDS_UNDER } from '../../web/app/core/durations.js';
import * as data from '../../web/app/modules/result-data.js';
import * as words from '../../web/app/modules/result-words.js';
import { resultModel, summaryOf } from '../../web/app/modules/result-view.js';

const human = { type: 'human', role: 'ops-manager' };
const NAMES = [['Registered', 'Reception'], ['Safety questions', 'Imaging staff'], ['Scan', 'Imaging staff']];
// Walk 1: waits 20 + 30 + 47 = 97 s, hands-on 25 + 20 + 50 = 95 s: 3 min 12 s start to finish, never paused.
// Walk 2 (the same map): waits 60 + 60 + 80 = 200 s.
const WALK1 = [[20, 25], [30, 20], [47, 50]];
const WALK2 = [[60, 30], [60, 30], [80, 60]];

async function walks() {
  let t = Date.parse('2026-12-10T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  await tap('ospeli_walks_start', { guidanceSeen: true, title: 'Outpatient scan' });
  for (const [i, [wait, work]] of WALK1.entries()) { tick(wait); await tap('ospeli_walks_step_start'); tick(work); await tap('ospeli_walks_step_done'); await tap('ospeli_walks_step_name', { name: NAMES[i][0], role: NAMES[i][1] }); }
  const { mapId } = await tap('ospeli_walks_finish', {});
  const one = await tap('ospeli_maps_get', { mapId });
  tick(3600);
  await tap('ospeli_walks_start', { guidanceSeen: true, mapId });
  for (const [wait, work] of WALK2) { tick(wait); await tap('ospeli_walks_step_start'); tick(work); await tap('ospeli_walks_step_done'); }
  await tap('ospeli_walks_finish', {});
  const two = await tap('ospeli_maps_get', { mapId });
  const raw = await core.getMeta('process-maps', null);
  return { one, two, records: raw.maps.find((x) => x.id === mapId).walks };
}
const day = () => 'Thu 10 Dec'; const clock = () => '09:00';

test('#430 the rule: a walk\'s totals in minutes and seconds under 10 minutes, whole minutes from 10', () => {
  assert.equal(SECONDS_UNDER, 600);
  assert.deepEqual([45, 97, 192, 599, 600, 640, 3700].map((s) => stepTime(s)), ['45 s', '1 min 37 s', '3 min 12 s', '9 min 59 s', '10 min', '11 min', '1 h 2 min']);
  assert.equal(stepTime(97, { floor: true }), '1 min 37 s');
  assert.equal(minWords(97), '2 min', 'whole minutes stay for times across visits outside a walk\'s result');
});

test('#430 one walk, never paused: 1 min 37 s waiting beside 3 min 12 s start to finish, the same in the headline, Copy as text and the two-walk line; no "at least"', async () => {
  const { one, two, records } = await walks();
  const list = one.today.steps;
  const rec = data.recordFromSteps(stepsInSeconds(list), one.walk);
  const wt = data.walkWaiting(list, rec);
  assert.deepEqual([wt.sec, wt.notSeenSec, wt.atLeast, wt.words], [97, 0, false, '1 min 37 s']);
  // The headline's totals (process.js oneWalkTotals): the waiting and start to finish by one rule, and the share from the seconds.
  const t = data.oneWalkTotals({ wait: wt.sec, work: one.today.statsSec.work, elapsed: one.today.statsSec.elapsed, notSeen: 0, waitNotSeen: wt.notSeenSec });
  assert.equal(t.startToFinish, '3 min 12 s');
  assert.equal(t.waiting, '1 min 37 s waiting');
  assert.equal(t.line, '1 min 37 s waiting (51% of this walk) · 1 min 35 s hands-on');
  assert.doesNotMatch(t.line, /at least/);
  // Copy as text, the walk's own line.
  const model = resultModel({ m: one, rg: one.range, records: [rec], list, oneWalkTop: words.oneWalkTop(stepsInSeconds(list)).map((x) => x.id), day, clock });
  assert.equal(model.walks[0].waitWords, '1 min 37 s');
  const text = summaryOf({ model, headLines: ['Outpatient scan'], headline: 'x', totals: [t.line], read: 'r' });
  assert.match(text, /Walk 1, [^\n]*: 3 min 12 s start to finish · waiting 1 min 37 s · hands-on 1 min 35 s\./);
  assert.match(text, /\n1 min 37 s waiting \(51% of this walk\)/);
  assert.doesNotMatch(text, /at least/);
  // Two walks: the "Waiting" line's low end is walk 1's own figure.
  const rg = two.range;
  assert.deepEqual(rg.walks.map((w) => w.waitSec), [97, 200]);
  assert.equal(words.rangeWords(words.totalSpan(rg, 'wait')), '1 min 37 s to 3 min 20 s');
  const m2 = resultModel({ m: two, rg, records, list: two.today.steps, day, clock });
  assert.deepEqual(m2.walks.map((w) => w.waitWords), ['1 min 37 s', '3 min 20 s']);
  const text2 = summaryOf({ model: m2, headLines: ['Outpatient scan'], headline: 'x', totals: [], read: 'r' });
  assert.match(text2, /Walk 1, [^\n]*· waiting 1 min 37 s ·/);
  assert.doesNotMatch(text2, /at least/);
});

test('#430 "at least" stays only for a walk paused during a wait, rounded down by the same rule', () => {
  assert.equal(data.walkWaitSec(97, 0), '1 min 37 s');
  assert.equal(data.walkWaitSec(97, 40), 'at least 1 min 37 s');
  assert.equal(data.walkWaitSec(239.6, 40), 'at least 3 min 59 s');
  assert.equal(data.walkWaitSec(1500, 40), 'at least 25 min');
});
