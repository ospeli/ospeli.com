// ospeli/ospeli#218 (design audit, 1 Dec): a paused walk of a few seconds a step read "under 1 min
// waiting (1% of the time seen on this walk)" because its waiting share was worked out from whole
// minutes, and every time under a minute read "under 1 min". The share is now worked out from the
// seconds, and a time under a minute is said in seconds ("21 s"), as the walk screen says it.
//
// "The time seen on this walk" is start to finish less the time not seen (process.js "How to read
// this": "waiting divided by the time seen (start to finish less the time not seen)"). On a walk
// that is waiting plus hands-on, the same whole core/walk.js waitShareOf uses: 21 of 21 + 15 = 36 s.
// Walks are made through the command layer with a clock moved by hand; synthetic names and times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { stepsInSeconds } from '../../web/app/core/walk.js';
import * as data from '../../web/app/modules/result-data.js';
import { resultModel, summaryOf } from '../../web/app/modules/result-view.js';

const human = { type: 'human', role: 'ops-manager' };
async function setup() {
  let t = Date.parse('2026-12-01T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  return { core, tick, tap };
}
const NAMES = [['Prescription handed in', 'Patient'], ['Checked', 'Pharmacy staff'], ['Labelled', 'Pharmacy staff'], ['Picked', 'Pharmacy staff'], ['Final check', 'Pharmacist'], ['Handed over', 'Pharmacist']];
// steps: [wait, work, pause?] with pause [seen before, not seen] during the wait.
async function walkOf(steps) {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true, title: 'Prescription', department: 'pharmacy' });
  for (const [i, [wait, work, pause]] of steps.entries()) {
    if (pause) { x.tick(pause[0]); await x.tap('ospeli_walks_pause'); x.tick(pause[1]); await x.tap('ospeli_walks_resume'); x.tick(wait - pause[0]); } else x.tick(wait);
    await x.tap('ospeli_walks_step_start'); x.tick(work); await x.tap('ospeli_walks_step_done');
    await x.tap('ospeli_walks_step_name', { name: NAMES[i % 6][0], role: NAMES[i % 6][1] });
  }
  const { mapId } = await x.tap('ospeli_walks_finish');
  const m = await x.tap('ospeli_maps_get', { mapId });
  const s = m.today.statsSec;
  const steps2 = stepsInSeconds(m.today.steps);
  const notSeen = steps2.reduce((n, y) => n + (y.waitNotSeenSec || 0) + (y.workNotSeenSec || 0), 0);
  const records = [data.recordFromSteps(steps2, m.walk)];
  const model = resultModel({ m, rg: m.range, records, list: m.today.steps, oneWalkTop: [], day: () => 'Tue 1 Dec', clock: () => '09:00' });
  return { m, s, notSeen, model };
}

// The audit's walk: six steps, one pause of 4 s during the third wait (9 s of it seen).
// Waiting 3 + 4 + 9 + 2 + 2 + 1 = 21 s; hands-on 2 + 3 + 3 + 2 + 3 + 2 = 15 s; not seen 4 s.
const AUDIT = [[3, 2], [4, 3], [9, 3, [5, 4]], [2, 2], [2, 3], [1, 2]];

test('#218: a short paused walk: the waiting share is 58% from the seconds (21 of 36 s seen), never 1%', async () => {
  const { s, notSeen } = await walkOf(AUDIT);
  assert.deepEqual([s.wait, s.work, notSeen], [21, 15, 4], 'setup: the CSV\'s seconds');
  assert.equal(typeof data.oneWalkTotals, 'function', 'result-data.js says the one-walk totals');
  const t = data.oneWalkTotals({ wait: s.wait, work: s.work, elapsed: s.elapsed, notSeen });
  assert.equal(t.share, 58);
  assert.equal(t.startToFinish, '40 s');
  assert.equal(t.line, '21 s waiting (58% of the time seen on this walk) · 15 s hands-on');
  assert.equal(t.notSeenLine, '4 s not seen (walk paused): not counted as waiting or hands-on.');
  assert.doesNotMatch(JSON.stringify(t), /under 1 min|\b1%/);
});

test('#218: the step table and Copy as text say the seconds, and "at least" only on the paused wait', async () => {
  const { model } = await walkOf(AUDIT);
  const cells = model.rows.map((r) => data.rowCellWords(r, r.cells[0]));
  assert.deepEqual(cells, ['wait 3 s · 2 s', 'wait 4 s · 3 s', 'wait at least 9 s · 3 s', 'wait 2 s · 2 s', 'wait 2 s · 3 s', 'wait 1 s · 2 s']);
  const text = summaryOf({ model, headLines: [], headline: '', totals: [], read: [] });
  assert.match(text, /40 s start to finish · waiting at least 21 s · hands-on 15 s · 4 s not seen/);
  assert.doesNotMatch(text, /under 1 min/);
});

test('#218: a short walk that was never paused: the share from the seconds beside it, no "at least"', async () => {
  const { s, notSeen, model } = await walkOf([[3, 2], [4, 3], [9, 3], [2, 2], [2, 3], [1, 2]]);
  assert.equal(notSeen, 0);
  const t = data.oneWalkTotals({ wait: s.wait, work: s.work, elapsed: s.elapsed, notSeen });
  // Before #218 this read "under 1 min waiting (1% of this walk)": 0 whole minutes of 1.
  assert.equal(t.line, '21 s waiting (58% of this walk) · 15 s hands-on');
  assert.equal(t.startToFinish, '36 s');
  assert.equal(t.notSeenLine, null);
  assert.equal(data.rowCellWords(model.rows[2], model.rows[2].cells[0]), 'wait 9 s · 3 s');
});

test('#218: a long paused walk: the one rounding rule (#430), "of the time seen", 13 min of 30 min is 43%', async () => {
  // Waiting 180 + 480 + 120 = 780 s (13 min; 2 min not seen during the second wait); hands-on 300 + 420 + 300 = 1020 s (17 min).
  const { s, notSeen, model } = await walkOf([[180, 300], [480, 420, [300, 120]], [120, 300]]);
  assert.deepEqual([s.wait, s.work, notSeen], [780, 1020, 120]);
  const t = data.oneWalkTotals({ wait: s.wait, work: s.work, elapsed: s.elapsed, notSeen });
  assert.equal(t.share, 43);
  assert.equal(t.startToFinish, '32 min');
  assert.equal(t.line, '13 min waiting (43% of the time seen on this walk) · 17 min hands-on');
  assert.equal(t.notSeenLine, '2 min not seen (walk paused): not counted as waiting or hands-on.');
  assert.deepEqual(model.rows.map((r) => data.rowCellWords(r, r.cells[0])), ['wait 3 min · 5 min', 'wait at least 8 min · 7 min', 'wait 2 min · 5 min']);
});

test('#218: a long walk never paused keeps the share from the whole minutes shown (#189 night 5 item 6)', () => {
  const t = data.oneWalkTotals({ wait: 11 * 60 + 20, work: 3 * 60 + 5, elapsed: 14 * 60 + 25, notSeen: 0 });
  assert.equal(t.line, '11 min waiting (79% of this walk) · 3 min 5 s hands-on');
  assert.equal(t.startToFinish, '14 min');
});
