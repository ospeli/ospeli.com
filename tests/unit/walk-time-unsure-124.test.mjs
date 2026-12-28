// ospeli/ospeli#124 item 4 (panel night list, 28 Dec 2026, item 7): "Time unsure" on a step that has
// ended. The person walking marks, from the step's Change sheet, that a tap came late or early. The
// times are kept as tapped: the mark changes no figure, ranges keep the value, and the map and the
// Result say it. One tap, taken back by a second tap or by Undo. The mark is an optional field
// (unsure: true), so older walks, maps and records read as before. Synthetic walks; the clock is
// moved by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { newWalk, stepStart, stepDone, nameLast, setUnsure, undoLast, recordFromWalk, mapStepsFromWalk, stepsInSeconds, walkRanges, recordFromMap } from '../../web/app/core/walk.js';
import { recordFromSteps, walkItems, resultTable, rowCellWords } from '../../web/app/modules/result-data.js';
import { longestOneWalk } from '../../web/app/modules/result-words.js';
import { longestWaits } from '../../web/app/core/walk.js';

const T0 = Date.parse('2026-12-28T09:00:00Z');
const at = (sec) => new Date(T0 + sec * 1000).toISOString();
const NAMES = [['Checked in', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor']];
function walkOf(steps, { start = 0, plan = null, id = 'walk-001', unsure = [] } = {}) {
  const w = newWalk({ id, title: 'Visit', at: at(start), role: 'ops-manager', ...(plan ? { plan, repeatOf: 'map-001', walkNo: 2 } : {}) });
  let t = start;
  steps.forEach(([wait, work], i) => {
    t += wait; stepStart(w, at(t)); t += work; stepDone(w, at(t));
    if (!plan) nameLast(w, { name: NAMES[i][0], role: NAMES[i][1] });
    if (unsure.includes(i)) setUnsure(w, { on: true });
  });
  return { w, finishedAt: at(t) };
}
const ONE = [[60, 120], [600, 240], [300, 180]];

test('#124 item 4: the command marks the step that just ended, a second call takes it away, and Undo takes the tap back', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true });
  x.tick(30); await x.tap('ospeli_walks_step_start'); x.tick(90);
  let w = (await x.tap('ospeli_walks_step_done')).walk;
  assert.equal(w.steps[0].unsure, undefined, 'nothing is marked until a person says so');
  w = (await x.tap('ospeli_walks_step_unsure', { unsure: true })).walk;
  assert.equal(w.steps[0].unsure, true);
  assert.equal(w.steps[0].workSec, 90, 'the time is kept as tapped');
  w = (await x.tap('ospeli_walks_step_unsure', { unsure: false })).walk;
  assert.equal(w.steps[0].unsure, undefined, 'false takes the mark away');
  w = (await x.tap('ospeli_walks_step_unsure', { unsure: true })).walk;
  const undone = await x.tap('ospeli_walks_undo');
  assert.equal(undone.undone, 'unsure', 'Undo takes back the mark, not the step');
  assert.equal(undone.walk.steps.length, 1, 'the step is still done');
  assert.equal(undone.walk.steps[0].unsure, undefined);
  // The next Undo is the step's own "Step done" again.
  assert.equal((await x.tap('ospeli_walks_undo')).undone, 'step-done');
  const audit = (await x.core.auditLog()).filter((e) => e.action === 'walk.step-unsure');
  assert.equal(audit.length, 3, 'each mark is audited, ids and the yes or no only');
  assert.deepEqual(audit.map((e) => e.detail?.unsure), [true, false, true]);
});

test('#124 item 4: a step by its number, and the refusals', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true });
  await assert.rejects(x.tap('ospeli_walks_step_unsure', { unsure: true }), /No step has ended yet/);
  for (const [wait, work] of ONE) { x.tick(wait); await x.tap('ospeli_walks_step_start'); x.tick(work); await x.tap('ospeli_walks_step_done'); }
  const w = (await x.tap('ospeli_walks_step_unsure', { unsure: true, step: 2 })).walk;
  assert.deepEqual(w.steps.map((s) => !!s.unsure), [false, true, false]);
  await assert.rejects(x.tap('ospeli_walks_step_unsure', { unsure: true, step: 9 }), /3 ended steps/);
  await x.tap('ospeli_walks_pause');
  await assert.rejects(x.tap('ospeli_walks_step_unsure', { unsure: true }), /paused/);
});

test('#124 item 4: agents cannot mark a time unsure (a person who was there says so)', async () => {
  const { commandByName } = await import('../../web/app/core/commands.js');
  const c = commandByName('ospeli_walks_step_unsure');
  assert.ok(c, 'the command exists');
  assert.equal(c.agents, false);
  assert.match(c.summary, /kept as tapped/);
});

test('#124 item 4: the mark is on the walk record and the map step; the times and every total are unchanged', () => {
  const plain = walkOf(ONE); const marked = walkOf(ONE, { unsure: [1] });
  const r0 = recordFromWalk(plain.w, { finishedAt: plain.finishedAt, mapId: 'map-001' });
  const r1 = recordFromWalk(marked.w, { finishedAt: marked.finishedAt, mapId: 'map-001' });
  assert.deepEqual(r1.steps.map((s) => !!s.unsure), [false, true, false]);
  assert.deepEqual(r1.steps.map((s) => [s.waitSec, s.workSec]), r0.steps.map((s) => [s.waitSec, s.workSec]));
  assert.equal(r0.steps.some((s) => 'unsure' in s), false, 'a walk with no mark has no field: older records read the same');
  const steps = mapStepsFromWalk({ ...marked.w, finishedAt: marked.finishedAt }, 'map-001');
  assert.deepEqual(steps.map((s) => !!s.unsure), [false, true, false]);
  // A map made before records were kept gives its record from the map's own steps.
  const old = recordFromMap({ walk: { id: 'walk-001', startedAt: at(0), finishedAt: marked.finishedAt, guidanceSeen: true }, today: steps });
  assert.deepEqual(old.steps.map((s) => !!s.unsure), [false, true, false]);
  // The one-walk Result reads the map's steps.
  const rec = recordFromSteps(stepsInSeconds(steps), { id: 'walk-001', startedAt: at(0), finishedAt: marked.finishedAt });
  assert.deepEqual(walkItems(steps, rec).map((x) => x.unsure), [false, true, false]);
});

test('#124 item 4: the Result says so on the row, and beside the longest wait it names', () => {
  const { w, finishedAt } = walkOf(ONE, { unsure: [1] });
  const steps = mapStepsFromWalk({ ...w, finishedAt }, 'map-001');
  const rec = recordFromSteps(stepsInSeconds(steps), { id: 'walk-001', startedAt: at(0), finishedAt });
  const said = resultTable(steps, [rec]).map((r) => rowCellWords(r, r.cells[0]));
  assert.equal(said[1], 'wait 10 min · 4 min · time unsure');
  assert.doesNotMatch(`${said[0]} ${said[2]}`, /unsure/);
  const head = longestOneWalk(longestWaits(stepsInSeconds(steps)));
  assert.equal(`${head.lead}${head.text}`, 'Longest wait: 10 min before “Seen by a nurse” (time unsure)');
});

test('#124 item 4: a range keeps the unsure walk\'s value, and says on how many walks a time was unsure', () => {
  const first = walkOf(ONE);
  const list = mapStepsFromWalk({ ...first.w, finishedAt: first.finishedAt }, 'map-001').map(({ id, name, role }) => ({ id, name, role }));
  const r1 = recordFromWalk(first.w, { finishedAt: first.finishedAt, mapId: 'map-001' });
  const second = walkOf([[60, 120], [900, 600], [300, 180]], { start: 86400, plan: list, id: 'walk-002', unsure: [1] });
  const r2 = recordFromWalk(second.w, { finishedAt: second.finishedAt, mapId: 'map-001' });
  assert.equal(r2.steps[1].unsure, true);
  const rg = walkRanges(list, [r1, r2]);
  const nurse = rg.steps[1];
  assert.deepEqual([nurse.wait.min, nurse.wait.max, nurse.work.min, nurse.work.max], [600, 900, 240, 600], 'the unsure value stays in the range');
  assert.equal(nurse.unsureOn, 1);
  assert.equal(rg.steps[0].unsureOn, undefined, 'absent where no walk marked it');
  assert.equal(rg.totals.wait.max, 60 + 900 + 300, 'and in the totals');
});
