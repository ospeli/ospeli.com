// ospeli/ospeli#259 point 2, words after it (panel decision 28 Dec 2026, item 5 (A)). A call logged on
// walk 1 as only a call, message or form is left out of later walks' lists, so walk 2 could not time
// it. The Result's cell for that call in walk 2's column says it was not on that walk, not "not timed",
// which reads as missed. A list step walk 2 did leave untimed still says "not timed".
// Synthetic only: made-up lab steps, made-up seconds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultTable, rowCellWords } from '../../web/app/modules/result-data.js';

const list = [
  { id: 'a', name: 'Received in lab', role: 'Lab reception' },
  { id: 'c', name: 'Clinic phoned asking about sample', role: 'Lab reception', msg: true, inWait: true, typed: true },
  { id: 'b', name: 'Booked in', role: 'Lab reception' },
  { id: 'd', name: 'Tested', role: 'Lab scientist' },
];
const one = { id: 'w1', startedAt: '2026-11-16T09:00:00.000Z', finishedAt: '2026-11-16T09:10:00.000Z', steps: [
  { stepId: 'a', waitSec: 0, workSec: 30 }, { stepId: 'c', waitSec: 40, workSec: 20, inWait: true }, { stepId: 'b', waitSec: 30, workSec: 60 }, { stepId: 'd', waitSec: 30, workSec: 60 }], didNotHappen: [] };
const two = { id: 'w2', startedAt: '2026-11-16T10:00:00.000Z', finishedAt: '2026-11-16T10:10:00.000Z', steps: [
  { stepId: 'a', waitSec: 0, workSec: 30 }, { stepId: 'b', waitSec: 50, workSec: 60 }], didNotHappen: [], stoppedEarly: true, notTimed: ['d'] };

test('#259 point 2: walk 2\'s cell for walk 1\'s call says it was not on that walk; an untimed list step still says "not timed"', () => {
  const rows = resultTable(list, [one, two]);
  const words = (id) => { const r = rows.find((x) => x.stepId === id); return r.cells.map((c) => rowCellWords(r, c)); };
  assert.match(words('c')[0], /^wait 40 s · 20 s/, 'walk 1 timed the call');
  assert.equal(words('c')[1], 'not on this walk');
  assert.equal(words('d')[1], 'not timed', 'a list step walk 2 left untimed');
  assert.equal(rows.find((x) => x.stepId === 'c').cells[1].status, 'not-on-list');
  // A call whose own wait a person marked planned stays a step on every list (#246 point 2): "not timed" as before.
  const planned = list.map((s) => (s.id === 'c' ? { ...s, plannedWait: true } : s));
  const pr = resultTable(planned, [one, two]).find((x) => x.stepId === 'c');
  assert.equal(rowCellWords(pr, pr.cells[1]), 'not timed');
});
