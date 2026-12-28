// ospeli/ospeli#467 item 6 (#293 on a first walk; panel decision 27 Dec 2026, choice 2): on a FIRST
// walk on a department's step list, a list step not tapped before the last step tapped stays on the
// map in its list place with no time, marked notTimed on the walk's record (as a later walk that
// stopped early marks it), never didNotHappen: a missed tap is not "did not happen". The Result, Copy
// as text and the CSV say "not timed" in walk 1's column, never "0 s". It adds to no total and is
// never the longest wait. Walk 2's list offers it. A step after the last one tapped was not reached.
// Synthetic taps on a clock moved by hand; the fictional imaging example list.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkRecords, stepsInSeconds } from '../../web/app/core/walk.js';
import { walkItems, resultTable, rowCellWords, csvOf, recordFromSteps, summaryText } from '../../web/app/modules/result-data.js';
import { oneWalkTop } from '../../web/app/modules/result-words.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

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
// prep, 6 Scan, 7 Recovery, 8 Left. Walk 1 taps `taps` in order (Arrived is a moment, one tap).
async function firstWalk(x, taps = [1, 2, 3, 5, 6]) {
  await x.tap('ospeli_walks_start', { title: 'Outpatient CT', department: 'imaging', guidanceSeen: true });
  for (const n of taps) {
    x.tick(n === 1 ? 20 : 60);
    await x.tap('ospeli_walks_step_start', { listStep: n, ...(n === 5 ? { picked: true } : {}) });
    if (n !== 1) { x.tick(n === 6 ? 300 : 120); await x.tap('ospeli_walks_step_done'); }
  }
  return (await x.tap('ospeli_walks_finish')).mapId;
}
const csvRows = (csv) => { const lines = csv.trimEnd().split('\r\n').map((l) => l.match(/"(?:[^"]|"")*"/g).map((f) => f.slice(1, -1))); return lines.slice(1).map((l) => Object.fromEntries(lines[0].map((k, i) => [k, l[i]]))); };

test('#467 item 6: a first walk\'s list step never tapped keeps its list place and number, "not timed", never "did not happen" or "0 s"', async () => {
  const x = await phone();
  const mapId = await firstWalk(x);
  const m = await x.map();
  // The map: the step in its list place (4), so its number is the walk screen's; 7 and 8 were not reached.
  assert.deepEqual(m.today.map((s) => s.name), ['Arrived', 'Registered', 'Safety questions', 'Changed into gown', 'Cannula or prep', 'Scan']);
  const gown = m.today[3];
  assert.equal(gown.waitSec, undefined, 'no time');
  assert.equal(gown.workSec, undefined, 'no time');
  assert.equal(gown.role, 'Patient', 'the list\'s role');
  // The walk's record: notTimed, as a later walk that stopped early; not didNotHappen, not stopped early.
  const [rec] = walkRecords(m);
  assert.deepEqual(rec.notTimed, [gown.id]);
  assert.equal(rec.didNotHappen, undefined);
  assert.equal(rec.stoppedEarly, undefined);
  assert.ok(!rec.steps.some((s) => s.stepId === gown.id));
  // The Result of one walk: bars by list number, the table's row 4 "not timed".
  const one = recordFromSteps(stepsInSeconds(m.today), m.walk, rec);
  assert.deepEqual(walkItems(m.today, one).map((i) => [i.num, i.name]), [['1', 'Arrived'], ['2', 'Registered'], ['3', 'Safety questions'], ['5', 'Cannula or prep'], ['6', 'Scan']]);
  const rows = resultTable(m.today, [one]);
  const row = rows.find((r) => r.stepId === gown.id);
  assert.equal(row.order, 4);
  assert.equal(rowCellWords(row, row.cells[0]), 'not timed');
  assert.equal(rows.find((r) => r.name === 'Cannula or prep').order, 5);
  // Copy as text: the row under walk 1's column says "not timed".
  const text = summaryText({ head: [], headline: '', totals: [], walks: [], count: 1, columns: ['walk 1'], read: [],
    rows: rows.map((r) => ({ name: `${r.order}. ${r.name}`, cells: r.cells.map((c) => rowCellWords(r, c)) })) });
  assert.match(text, /walk 1:\n/);
  assert.match(text, /\n4\. Changed into gown: not timed\n/);
  assert.doesNotMatch(text, /Changed into gown: [^\n]*0 s/);
  // The CSV: its place, its list number, "not timed", no seconds.
  const csv = csvRows(dropClosing(csvOf({ title: m.title, department: 'Imaging', deptId: 'imaging', list: m.today, records: [one], dateOf: (s) => s.slice(0, 10) })));
  assert.deepEqual(csv.map((r) => [r['step order'], r.step, r.status]), [
    ['1', 'Arrived', 'timed'], ['2', 'Registered', 'timed'], ['3', 'Safety questions', 'timed'], ['4', 'Changed into gown', 'not timed'], ['5', 'Cannula or prep', 'timed'], ['6', 'Scan', 'timed']]);
  const g = csv.find((r) => r.step === 'Changed into gown');
  assert.deepEqual(['wait seconds', 'hands-on seconds', 'not-seen seconds'].map((k) => g[k]), ['', '', ''], 'no seconds of its own');
  // Totals: what main gives for the same taps (the step adds nothing); never the longest wait.
  const got = await x.tap('ospeli_maps_get', { mapId });
  const { elapsed, work, wait, waitShare, workShare, startToFinish, notSeenSec, plannedWaitSec, biggestWaitStepId } = got.today.statsSec;
  assert.deepEqual({ elapsed, work, wait, waitShare, workShare, startToFinish, notSeenSec, plannedWaitSec, biggestWaitStepId },
    { elapsed: 900, work: 660, wait: 240, waitShare: 27, workShare: 73, startToFinish: 900, notSeenSec: 0, plannedWaitSec: 0, biggestWaitStepId: 'map-001-s2' }, 'main\'s figures for the same taps');
  assert.notEqual(got.today.statsSec.biggestWaitStepId, gown.id);
  assert.ok(!oneWalkTop(stepsInSeconds(m.today)).some((s) => s.id === gown.id));
});

test('#467 item 6: a step before the first tap counts the same way (it is before the last step tapped)', async () => {
  const x = await phone();
  await firstWalk(x, [2, 3, 5]);
  const m = await x.map();
  assert.deepEqual(m.today.map((s) => [s.name, s.waitSec ?? null]), [['Arrived', null], ['Registered', 60], ['Safety questions', 60], ['Changed into gown', null], ['Cannula or prep', 60]]);
  const [rec] = walkRecords(m);
  assert.deepEqual(rec.notTimed, [m.today[0].id, m.today[3].id]);
  assert.equal(rec.didNotHappen, undefined);
});

test('#467 item 6: walk 2\'s list offers the step not timed on walk 1, at its number; walk 1 stays "not timed"', async () => {
  const x = await phone();
  const mapId = await firstWalk(x);
  x.tick(86400);
  const out = await x.tap('ospeli_walks_start', { mapId, guidanceSeen: true });
  assert.deepEqual(out.walk.repeat.list.map((s) => [s.n, s.name]), [[1, 'Arrived'], [2, 'Registered'], [3, 'Safety questions'], [4, 'Changed into gown'], [5, 'Cannula or prep'], [6, 'Scan']]);
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  for (const n of [2, 3, 4, 5, 6]) { x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: n }); x.tick(120); await x.tap('ospeli_walks_step_done'); }
  await x.tap('ospeli_walks_finish');
  const m = await x.map();
  const recs = walkRecords(m);
  assert.equal(recs.length, 2);
  const row = resultTable(m.today, recs).find((r) => r.stepId === m.today[3].id);
  assert.deepEqual(row.cells.map((c) => rowCellWords(row, c)), ['not timed', 'wait 1 min · 2 min']);
});

test('#467 item 6: a walk named freely (no list step tapped) keeps its own steps only', async () => {
  const x = await phone();
  await x.tap('ospeli_walks_start', { title: 'Clinic visit', guidanceSeen: true });
  for (const name of ['Checked in', 'Seen by a nurse']) { x.tick(60); await x.tap('ospeli_walks_step_start'); x.tick(120); await x.tap('ospeli_walks_step_done'); await x.tap('ospeli_walks_step_name', { name, role: 'Nurse' }); }
  await x.tap('ospeli_walks_finish');
  const m = await x.map();
  assert.deepEqual(m.today.map((s) => s.name), ['Checked in', 'Seen by a nurse']);
  assert.equal(walkRecords(m)[0].notTimed, undefined);
});

test('#467 item 6: a call not on the list after the step before stays inside the next wait; the step not timed goes before it', async () => {
  const x = await phone();
  await x.tap('ospeli_walks_start', { title: 'Outpatient CT', department: 'imaging', guidanceSeen: true });
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  for (const n of [2, 3]) { x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: n }); x.tick(120); await x.tap('ospeli_walks_step_done'); }
  x.tick(40); await x.tap('ospeli_walks_step_start', { offList: true }); x.tick(15); await x.tap('ospeli_walks_step_done');
  await x.tap('ospeli_walks_step_name', { name: 'Ward phoned back', role: 'Reception', typed: true, msg: true });
  x.tick(35); await x.tap('ospeli_walks_step_start', { listStep: 5 }); x.tick(120); await x.tap('ospeli_walks_step_done');
  await x.tap('ospeli_walks_finish');
  const m = await x.map();
  assert.deepEqual(m.today.map((s) => [s.name, s.waitSec ?? null]), [['Arrived', 0], ['Registered', 60], ['Safety questions', 60], ['Changed into gown', null], ['Ward phoned back', 40], ['Cannula or prep', 35]]);
  // As on main: the call is read as inside the wait before "Cannula or prep" (40 + 15 + 35 s).
  assert.deepEqual(oneWalkTop(stepsInSeconds(m.today)).map((s) => [s.name, s.wait, s.infoInWait]), [['Cannula or prep', 90, 1]]);
});
