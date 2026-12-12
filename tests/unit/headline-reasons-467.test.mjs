// ospeli/ospeli#467 item 2: when the two-walk headline names a wait on each walk ("Longest wait
// moved: walk 1, ... ; walk 2, ..."), the reason line names the reason recorded for EACH named wait,
// with its walk; a walk whose named wait has no reason gets nothing invented. Walks are made with
// the core's own functions; synthetic step names and times only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newWalk, stepStart, stepDone, recordFromWalk, walkRanges } from '../../web/app/core/walk.js';
import { walksLongest } from '../../web/app/modules/result-data.js';
import { longestWalks } from '../../web/app/modules/result-words.js';

const T0 = Date.parse('2026-11-17T09:00:00Z');
const at = (sec) => new Date(T0 + sec * 1000).toISOString();
const list = [['Arrived', 'Patient'], ['Registered', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Left', 'Patient']]
  .map(([name, role], i) => ({ id: `map-001-s${i + 1}`, name, role }));

// waits: one per step (seconds); reasons: { stepIndex: reasonId } set on the record's steps.
function walk(waits, reasons, { start = 0, id }) {
  const w = newWalk({ id, title: 'Clinic visit', at: at(start), role: 'ops-manager', plan: list.map(({ id: i, name, role }) => ({ id: i, name, role })), repeatOf: 'map-001', walkNo: 2 });
  let t = start;
  waits.forEach((wait) => { t += wait; stepStart(w, at(t)); t += 60; stepDone(w, at(t)); });
  const rec = recordFromWalk(w, { finishedAt: at(t), mapId: 'map-001' });
  for (const [i, r] of Object.entries(reasons)) rec.steps[i].waitReason = r;
  return rec;
}

test('#467 item 2: two walks whose longest waits are at different steps, a reason on each: both reasons are named, each with its walk', () => {
  const W1 = walk([30, 600, 120, 30], { 1: 'room-equipment' }, { id: 'walk-001' });
  const W2 = walk([30, 120, 900, 30], { 2: 'staff-busy' }, { start: 86400, id: 'walk-002' });
  const lo = walksLongest(list, [W1, W2], walkRanges(list, [W1, W2]));
  assert.equal(longestWalks(lo).text, 'walk 1, 10 min before “Registered”; walk 2, 15 min before “Seen by a nurse”');
  assert.equal(lo.reason, 'Reasons recorded: walk 1, Room or equipment; walk 2, Staff busy elsewhere.');
});

test('#467 item 2: the same reason on both named waits is said once, for both walks', () => {
  const W1 = walk([30, 600, 120, 30], { 1: 'room-equipment' }, { id: 'walk-001' });
  const W2 = walk([30, 120, 900, 30], { 2: 'room-equipment' }, { start: 86400, id: 'walk-002' });
  const lo = walksLongest(list, [W1, W2], walkRanges(list, [W1, W2]));
  assert.equal(lo.reason, 'Reason recorded on walks 1 and 2: Room or equipment.');
});

test('#467 item 2: a reason on only walk 2\'s named wait names walk 2 only; nothing is invented for walk 1', () => {
  const W1 = walk([30, 600, 120, 30], {}, { id: 'walk-001' });
  const W2 = walk([30, 120, 900, 30], { 2: 'staff-busy' }, { start: 86400, id: 'walk-002' });
  const lo = walksLongest(list, [W1, W2], walkRanges(list, [W1, W2]));
  assert.equal(lo.reason, 'Reason recorded on walk 2: Staff busy elsewhere.');
  // A reason on a wait the headline does not name is never said.
  const W3 = walk([30, 600, 120, 30], { 2: 'approval' }, { id: 'walk-003' });
  const lo3 = walksLongest(list, [W3, W2], walkRanges(list, [W3, W2]));
  assert.equal(lo3.reason, 'Reason recorded on walk 2: Staff busy elsewhere.');
});
