// ospeli/ospeli#223 item 1 (panel night list, 28 Dec 2026, item 8; settled: offsets, no clock time):
// each "Mark a moment" note keeps how far into its wait it was made, in whole seconds from the start of
// that wait. The Result says "noted 4 and 11 min into this wait" where it said only a count. Notes are
// never added up: each wait says its own, each walk its own. A record keeps offsets only, never a
// clock time and never words. A walk saved before this (a count only) reads as before.
// Synthetic walks made with the core's own functions; made-up step names and times only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newWalk, stepStart, stepDone, nameLast, noteWait, recordFromWalk, mapStepsFromWalk, stepsInSeconds, longestWaits, walkRanges, walkSteps, wholeWaits, recordFromMap, dropStaleSeconds } from '../../web/app/core/walk.js';
import { recordFromSteps, walkItems, resultTable, rowCellWords, walksLongest } from '../../web/app/modules/result-data.js';
import { longestOneWalk, longestWalks, notedWords, notedPart } from '../../web/app/modules/result-words.js';
import { longestLine } from '../../web/app/modules/result-view.js';

const T0 = Date.parse('2026-12-28T09:00:00Z');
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
// The wait before "Entered" is 15 min with notes at 4 and 11 min; before "Picked", 91 s with notes at 20 and 50 s.
const ONE = [[0, 30], [900, 60, [240, 660]], [91, 120, [20, 50]], [40, 90]];

test('#223 item 1: the words: whole minutes from a minute, seconds under it, every note said, never a sum', () => {
  assert.equal(notedWords(2, [240, 660]), 'noted 4 and 11 min into this wait');
  assert.equal(notedWords(1, [70]), 'noted 1 min into this wait');
  assert.equal(notedWords(2, [20, 50]), 'noted 20 and 50 s into this wait');
  assert.equal(notedWords(2, [40, 240]), 'noted 40 s and 4 min into this wait');
  assert.equal(notedWords(3, [660, 120, 240]), 'noted 2, 4 and 11 min into this wait', 'in the order they came in the wait');
  assert.equal(notedWords(2, [240, 240]), 'noted 4 and 4 min into this wait', 'two notes in one minute are two notes');
  // A walk saved before offsets were kept: the count, as before.
  assert.equal(notedWords(2), '2 times noted during this wait');
  assert.equal(notedWords(2, [240]), '2 times noted during this wait', 'offsets that do not match the count are not used');
  assert.equal(notedWords(0, []), '');
  assert.equal(notedPart({ notedInWait: 2, notedAtSec: [240, 660] }), ' (noted 4 and 11 min into this wait)');
  assert.equal(notedPart({ notedInWait: 1 }), ' (1 time noted during this wait)');
});

test('#223 item 1: the walk keeps seconds into the wait on the step, the record and the map; no clock time', () => {
  const { w, finishedAt } = walkOf(ONE);
  assert.deepEqual(walkSteps(w).map((s) => s.notedAtSec), [undefined, [240, 660], [20, 50], undefined]);
  const rec = recordFromWalk(w, { finishedAt, mapId: 'map-001' });
  assert.deepEqual(rec.steps.map((s) => s.notedAtSec), [undefined, [240, 660], [20, 50], undefined]);
  assert.deepEqual(rec.steps.map((s) => s.notedInWait), [undefined, 2, 2, undefined], 'the count stays as it was');
  const steps = mapStepsFromWalk({ ...w, finishedAt }, 'map-001');
  assert.deepEqual(steps.map((s) => s.notedAtSec), [undefined, [240, 660], [20, 50], undefined]);
  assert.deepEqual(recordFromMap({ walk: { id: 'walk-001', startedAt: at(0), finishedAt, guidanceSeen: true }, today: steps }).steps.map((s) => s.notedAtSec), [undefined, [240, 660], [20, 50], undefined]);
  // Only the walk's own start and end are clock times in the record.
  const iso = JSON.stringify(rec).match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/g);
  assert.deepEqual(iso, [rec.startedAt.slice(0, 16), rec.finishedAt.slice(0, 16)]);
  for (const s of rec.steps) for (const v of s.notedAtSec || []) assert.ok(Number.isInteger(v) && v >= 0);
});

test('#223 item 1: the Result row, the headline and the line under the bar say when, not only how many', () => {
  const { w, finishedAt } = walkOf(ONE);
  const steps = mapStepsFromWalk({ ...w, finishedAt }, 'map-001');
  const rec = recordFromSteps(stepsInSeconds(steps), { id: 'walk-001', startedAt: at(0), finishedAt });
  const said = resultTable(steps, [rec]).map((r) => rowCellWords(r, r.cells[0]));
  assert.equal(said[1], 'wait 15 min · 1 min · noted 4 and 11 min into this wait');
  assert.equal(said[2], 'wait 1 min 31 s · 2 min · noted 20 and 50 s into this wait');
  const head = longestOneWalk(longestWaits(stepsInSeconds(steps)));
  assert.equal(`${head.lead}${head.text}`, 'Longest wait: 15 min before “Entered” (noted 4 and 11 min into this wait)');
  assert.equal(longestLine(walkItems(steps, rec), [1]), 'Longest wait: 15 min before “Entered” (noted 4 and 11 min into this wait)');
});

test('#223 item 1: a time changed by hand drops the offsets of that wait; an older map reads the count', () => {
  const { w, finishedAt } = walkOf(ONE);
  const steps = mapStepsFromWalk({ ...w, finishedAt }, 'map-001');
  const edited = dropStaleSeconds(steps.map((s, i) => (i === 1 ? { ...s, wait: 20 } : { ...s })));
  assert.equal(edited[1].notedAtSec, undefined, 'the wait was changed by hand: its offsets go with its seconds');
  assert.deepEqual(edited[2].notedAtSec, [20, 50], 'other waits keep theirs');
  assert.equal(edited[1].notedInWait, 2, 'the count stays');
  const old = steps.map(({ notedAtSec, ...s }) => s);
  const rec = recordFromSteps(stepsInSeconds(old), { id: 'walk-001', startedAt: at(0), finishedAt });
  assert.equal(rowCellWords(resultTable(old, [rec])[1], resultTable(old, [rec])[1].cells[0]), 'wait 15 min · 1 min · 2 times noted during this wait');
});

test('#223 item 1: two walks: each walk says its own notes, never added together', () => {
  const first = walkOf([[0, 30], [900, 60, [240, 660]], [91, 120], [40, 90]]);
  const list = mapStepsFromWalk({ ...first.w, finishedAt: first.finishedAt }, 'map-001').map(({ id, name, role }) => ({ id, name, role }));
  const r1 = recordFromWalk(first.w, { finishedAt: first.finishedAt, mapId: 'map-001' });
  const second = walkOf([[0, 30], [900, 60, [60, 120]], [40, 120], [40, 90]], { start: 86400, plan: list, id: 'walk-002' });
  const r2 = recordFromWalk(second.w, { finishedAt: second.finishedAt, mapId: 'map-001' });
  const records = [r1, r2];
  const said = longestWalks(walksLongest(list, records, walkRanges(list, records)));
  assert.equal(`${said.lead}${said.text}`, 'Longest wait: 15 min before “Entered”, on both walks (noted 4 and 11 min into this wait on walk 1; noted 1 and 2 min into this wait on walk 2)');
  const row = resultTable(list, records).find((r) => r.name === 'Entered');
  assert.match(rowCellWords(row, row.cells[0]), / · noted 4 and 11 min into this wait$/);
  assert.match(rowCellWords(row, row.cells[1]), / · noted 1 and 2 min into this wait$/);
});

test('#223 item 1: a wait read whole with a call inside it keeps the count only (its parts start at different times)', () => {
  const steps = [{ name: 'A', waitSec: 0, workSec: 60 }, { name: 'Call', waitSec: 120, workSec: 30, msg: true, inWait: true, notedInWait: 1, notedAtSec: [60] }, { name: 'B', waitSec: 300, workSec: 60, notedInWait: 1, notedAtSec: [200] }];
  const whole = wholeWaits(steps);
  const b = whole.find((s) => s.name === 'B');
  assert.equal(b.notedInWait, 2);
  assert.equal(b.notedAtSec, undefined);
  assert.equal(notedPart(b), ' (2 times noted during this wait)');
});
