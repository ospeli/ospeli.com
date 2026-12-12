// ospeli/ospeli#293 / #467 item 6: on a FIRST walk walked on a department's step list, a list step
// never tapped (before the last one tapped) stays on the map in its list place, marked "did not
// happen" on the walk's record, so it keeps its list number on the Result, in Copy as text and in the
// CSV, and walk 2's list offers it. A list step after the last one tapped was not reached: not added.
// Synthetic taps on a clock moved by hand; the fictional imaging example list.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkRecords, stepsInSeconds } from '../../web/app/core/walk.js';
import { walkItems, resultTable, cellWords, csvOf, recordFromSteps } from '../../web/app/modules/result-data.js';

const human = { type: 'human', role: 'ops-manager' };
async function phone() {
  let t = Date.parse('2026-12-10T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  const map = async () => (await core.getMeta('process-maps', null)).maps[0];
  return { core, tick, tap, map };
}
// The imaging list: 1 Arrived, 2 Registered, 3 Safety questions, 4 Changed into gown, 5 Cannula or
// prep, 6 Scan, 7 Recovery, 8 Left. Walk 1 never taps 4; it finishes after 6 (7 and 8 not reached).
async function firstWalk(x) {
  await x.tap('ospeli_walks_start', { title: 'Outpatient CT', department: 'imaging', guidanceSeen: true });
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  for (const n of [2, 3, 5, 6]) { x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: n, ...(n === 5 ? { picked: true } : {}) }); x.tick(120); await x.tap('ospeli_walks_step_done'); }
  return (await x.tap('ospeli_walks_finish')).mapId;
}

test('#293 first walk: a list step never tapped stays on the map in its list place, "did not happen"; one not reached is not added', async () => {
  const x = await phone();
  await firstWalk(x);
  const m = await x.map();
  assert.deepEqual(m.today.map((s) => s.name), ['Arrived', 'Registered', 'Safety questions', 'Changed into gown', 'Cannula or prep', 'Scan']);
  const gown = m.today[3];
  assert.equal(gown.waitSec, undefined, 'not timed: no seconds');
  assert.equal(gown.role, 'Patient', 'the list\'s role');
  const [rec] = walkRecords(m);
  assert.deepEqual(rec.didNotHappen, [gown.id]);
  // The Result of one walk: its items by list number, the table's cell, Copy as text's row words.
  const one = recordFromSteps(stepsInSeconds(m.today), m.walk, rec);
  assert.deepEqual(one.didNotHappen, [gown.id]);
  assert.deepEqual(walkItems(m.today, one).map((x) => [x.num, x.name]), [['1', 'Arrived'], ['2', 'Registered'], ['3', 'Safety questions'], ['5', 'Cannula or prep'], ['6', 'Scan']]);
  const row = resultTable(m.today, [one]).find((r) => r.stepId === gown.id);
  assert.equal(row.order, 4);
  assert.equal(cellWords(row.cells[0]), 'did not happen');
  // The CSV: the step in its place, its list number, "did not happen".
  const csv = csvOf({ title: m.title, department: 'Imaging', deptId: 'imaging', list: m.today, records: [one], dateOf: (s) => s.slice(0, 10) });
  const lines = csv.trimEnd().split('\r\n').map((l) => l.match(/"(?:[^"]|"")*"/g).map((f) => f.slice(1, -1)));
  const col = (n) => lines[0].indexOf(n);
  assert.deepEqual(lines.slice(1).map((l) => [l[col('step order')], l[col('step')], l[col('status')]]), [
    ['1', 'Arrived', 'timed'], ['2', 'Registered', 'timed'], ['3', 'Safety questions', 'timed'], ['4', 'Changed into gown', 'did not happen'], ['5', 'Cannula or prep', 'timed'], ['6', 'Scan', 'timed']]);
});

test('#293 first walk: walk 2\'s list offers the step that did not happen on walk 1, at its number', async () => {
  const x = await phone();
  const mapId = await firstWalk(x);
  x.tick(86400);
  const out = await x.tap('ospeli_walks_start', { mapId, guidanceSeen: true });
  const list = out.walk.repeat.list.map((s) => [s.n, s.name]);
  assert.deepEqual(list, [[1, 'Arrived'], [2, 'Registered'], [3, 'Safety questions'], [4, 'Changed into gown'], [5, 'Cannula or prep'], [6, 'Scan']]);
  // Walk 2 times it: its record holds the step as timed, on the map's own id.
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  for (const n of [2, 3, 4, 5, 6]) { x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: n }); x.tick(120); await x.tap('ospeli_walks_step_done'); }
  await x.tap('ospeli_walks_finish');
  const m = await x.map();
  const recs = walkRecords(m);
  assert.equal(recs.length, 2);
  const row = resultTable(m.today, recs).find((r) => r.stepId === m.today[3].id);
  assert.deepEqual(row.cells.map(cellWords), ['did not happen', 'wait 1 min · 2 min']);
});

test('#293 first walk: a walk named freely (no list step tapped) keeps its own steps only', async () => {
  const x = await phone();
  await x.tap('ospeli_walks_start', { title: 'Clinic visit', guidanceSeen: true });
  for (const name of ['Checked in', 'Seen by a nurse']) { x.tick(60); await x.tap('ospeli_walks_step_start'); x.tick(120); await x.tap('ospeli_walks_step_done'); await x.tap('ospeli_walks_step_name', { name, role: 'Nurse' }); }
  await x.tap('ospeli_walks_finish');
  const m = await x.map();
  assert.deepEqual(m.today.map((s) => s.name), ['Checked in', 'Seen by a nurse']);
  assert.equal(walkRecords(m)[0].didNotHappen, undefined);
});
