// ospeli/ospeli#219, the Result's part (crew night 18): while a prescription waits, the person
// walking taps "Mark a moment" (a call, a query; no words are kept). The walk core counts the taps
// on the step after that wait (notedInWait). The Result says the count on that wait: in its table
// row, beside the longest-wait headline and the line under its bar, in Copy as text and in the CSV.
// Synthetic walks made with the core's own functions; made-up step names and times only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newWalk, stepStart, stepDone, nameLast, noteWait, recordFromWalk, mapStepsFromWalk, stepsInSeconds, longestWaits, walkRanges } from '../../web/app/core/walk.js';
import { recordFromSteps, walkItems, resultTable, rowCellWords, csvOf, CSV_HEAD, walksLongest } from '../../web/app/modules/result-data.js';
import { longestOneWalk, longestWalks, notedWords } from '../../web/app/modules/result-words.js';
import { longestLine } from '../../web/app/modules/result-view.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const T0 = Date.parse('2026-12-02T09:00:00Z');
const at = (sec) => new Date(T0 + sec * 1000).toISOString();
const NAMES = [['Handed in', 'Patient'], ['Entered', 'Pharmacy technician'], ['Picked', 'Pharmacy technician'], ['Checked', 'Pharmacist']];

// steps: [wait, work, notes (seconds into the wait at which "Mark a moment" was tapped)].
function walkOf(steps, { start = 0, plan = null, id = 'walk-001' } = {}) {
  const w = newWalk({ id, title: 'Prescription', at: at(start), role: 'ops-manager', ...(plan ? { plan, repeatOf: 'map-001', walkNo: 2 } : {}) });
  let t = start;
  steps.forEach(([wait, work, notes = []], i) => {
    for (const n of notes) noteWait(w, at(t + n));
    t += wait; stepStart(w, at(t)); t += work; stepDone(w, at(t));
    if (!plan) nameLast(w, { name: NAMES[i][0], role: NAMES[i][1] });
  });
  return { w, finishedAt: at(t) };
}
// One walk: the wait before "Entered" is 150 s with one note; before "Picked", 91 s with two notes.
const ONE = [[0, 30], [150, 60, [70]], [91, 120, [20, 50]], [40, 90]];

function oneWalkMap() {
  const { w, finishedAt } = walkOf(ONE);
  const steps = mapStepsFromWalk({ ...w, finishedAt }, 'map-001');
  const list = steps.map((s) => ({ ...s }));
  return { list, steps, inSec: stepsInSeconds(steps), rec: recordFromSteps(stepsInSeconds(steps), { id: 'walk-001', startedAt: at(0), finishedAt }) };
}

test('#219: a one-walk map keeps the count on the record the Result reads', () => {
  const { rec, list } = oneWalkMap();
  assert.deepEqual(rec.steps.map((s) => s.notedInWait), [undefined, 1, 2, undefined]);
  assert.deepEqual(walkItems(list, rec).map((x) => x.noted), [0, 1, 2, 0]);
});

test('#219: the count in words, one and many', () => {
  assert.equal(notedWords(0), '');
  assert.equal(notedWords(1), '1 time noted during this wait');
  assert.equal(notedWords(2), '2 times noted during this wait');
  assert.equal(notedWords(9), '9 times noted during this wait');
});

test('#219: the table row of that wait says it, in the table and Copy as text alike', () => {
  const { list, rec } = oneWalkMap();
  const rows = resultTable(list, [rec]);
  const said = rows.map((r) => rowCellWords(r, r.cells[0]));
  // Since #223 item 1 (28 Dec 2026) each note says how far into its wait it was made, not only a count.
  assert.match(said[1], /^wait .* · noted 1 min into this wait$/, said[1]);
  assert.match(said[2], /^wait .* · noted 20 and 50 s into this wait$/, said[2]);
  assert.doesNotMatch(said[0] + said[3], /noted/, 'a wait with no note says nothing about notes');
});

test('#219: beside the longest-wait headline and under the bar, when the longest wait has notes', () => {
  const { inSec } = oneWalkMap();
  const top = longestWaits(inSec);
  assert.equal(top.length, 1); assert.equal(top[0].name, 'Entered');
  const head = longestOneWalk(top);
  assert.equal(`${head.lead}${head.text}`, 'Longest wait: 2 min 30 s before “Entered” (noted 1 min into this wait)');
  // The line under the bar (result-view.js longestLine) reads the walk's items.
  const { list, rec } = oneWalkMap();
  const items = walkItems(list, rec);
  assert.equal(longestLine(items, [1]), 'Longest wait: 2 min 30 s before “Entered” (noted 1 min into this wait)');
  // A longest wait with no notes says nothing more.
  const plain = longestOneWalk(longestWaits(inSec.map((s) => ({ ...s, notedInWait: undefined }))));
  assert.equal(plain.text, '2 min 30 s before “Entered”');
});

test('#219: two walks: the headline says which walk the notes were made on', () => {
  const first = walkOf([[0, 30], [150, 60], [91, 120], [40, 90]]);
  const steps = mapStepsFromWalk({ ...first.w, finishedAt: first.finishedAt }, 'map-001');
  const list = steps.map(({ id, name, role }) => ({ id, name, role }));
  const r1 = recordFromWalk(first.w, { finishedAt: first.finishedAt, mapId: 'map-001' });
  const second = walkOf([[0, 30], [160, 60, [30, 90, 120]], [40, 120], [40, 90]], { start: 86400, plan: list, id: 'walk-002' });
  const r2 = recordFromWalk(second.w, { finishedAt: second.finishedAt, mapId: 'map-001' });
  assert.equal(r2.steps[1].notedInWait, 3);
  const records = [r1, r2];
  const rg = walkRanges(list.map((s) => ({ ...s })), records);
  const lo = walksLongest(list, records, rg);
  const said = longestWalks(lo);
  assert.equal(`${said.lead}${said.text}`, 'Longest wait: 2 min 30 s to 2 min 40 s before “Entered”, on both walks (noted 30 s, 1 min and 2 min into this wait on walk 2)');
  // The table cell on walk 2 says it; walk 1's does not.
  const row = resultTable(list, records).find((r) => r.name === 'Entered');
  assert.match(rowCellWords(row, row.cells[1]), / · noted 30 s, 1 min and 2 min into this wait$/);
  assert.doesNotMatch(rowCellWords(row, row.cells[0]), /noted/);
});

test('#219: the CSV has a "noted during the wait" column: the count on a timed step, 0 when none, empty for a step not timed', () => {
  const { list, rec } = oneWalkMap();
  assert.ok(CSV_HEAD.includes('noted during the wait'));
  const col = CSV_HEAD.indexOf('noted during the wait');
  const missing = { ...rec, steps: rec.steps.slice(0, 3) };
  const lines = dropClosing(csvOf({ title: 'Prescription', department: 'Pharmacy', list, records: [missing], dateOf: (iso) => iso.slice(0, 10) })).trimEnd().split('\r\n');
  const cells = lines.slice(1).map((l) => l.split(',')[col]);
  assert.deepEqual(cells, ['"0"', '"1"', '"2"', '""']);
});
