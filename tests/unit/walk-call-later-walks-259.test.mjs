// ospeli/ospeli#259 point 2 (design audit 4 Dec 2026; panel decision 28 Dec 2026, item 5 (A)). On a lab
// walk the clinic phones about the sample during the wait before "Booked in". The person walking logs
// it as an extra step and ticks "Only a call, message or form". Before: walk 2's list was every step of
// walk 1, call and all, so walk 2 opened on "step 1 of 10" and offered the call as a step. Now walk 1
// keeps the call; later walks' lists and their "step N of M" leave it out. The wait before the step
// after the call is compared from the step before the call, with the call inside that wait, so walk 1
// still counts in that step's range. No question at Finish. Synthetic walks on a clock the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { walkRanges } from '../../web/app/core/walk.js';

const CALL = 'Clinic phoned asking about sample';
const MOMENTS = [1, 4, 9]; // the lab list's one-tap moments
async function listStep(x, n, wait = 30) { x.tick(wait); await x.tap('ospeli_walks_step_start', { listStep: n }); if (!MOMENTS.includes(n)) { x.tick(60); await x.tap('ospeli_walks_step_done'); } }

// Walk 1: the lab's 9 list steps, and the call (40 s wait, 20 s long) in the wait before "Booked in" (30 s after it).
async function firstWalk(x) {
  await x.tap('ospeli_walks_start', { department: 'laboratory', title: 'Blood sample', guidanceSeen: true });
  for (const n of [1, 2, 3, 4]) await listStep(x, n);
  x.tick(40); await x.tap('ospeli_walks_step_start'); x.tick(20); await x.tap('ospeli_walks_step_done');
  await x.tap('ospeli_walks_step_name', { name: CALL, role: 'Lab reception', typed: true, msg: true });
  for (const n of [5, 6, 7, 8, 9]) await listStep(x, n);
  return x.tap('ospeli_walks_finish', { namesConfirmed: true });
}

test('#259 point 2: walk 1 keeps the call; walk 2 leaves it out of its list ("step 1 of 9"), and walk 1 counts in the next step\'s range', async () => {
  const x = await setup();
  const first = await firstWalk(x);
  let m = await x.tap('ospeli_maps_get', { mapId: first.mapId });
  assert.equal(m.today.steps.length, 10, 'walk 1 keeps the call as a step of its own');
  const call = m.today.steps[4]; const booked = m.today.steps[5];
  assert.deepEqual([call.name, call.msg, !!call.inWait, booked.name], [CALL, true, true, 'Booked in']);

  x.tick(3600);
  let w = (await x.tap('ospeli_walks_start', { mapId: first.mapId, guidanceSeen: true })).walk;
  assert.equal(w.repeat.list.length, 9, 'the call is not on walk 2\'s list');
  assert.ok(!w.repeat.list.some((p) => p.name === CALL));
  assert.deepEqual([w.repeat.next.n, w.repeat.next.name], [1, 'Sample taken'], 'step 1 of 9');
  for (const n of [1, 2, 3, 4]) await listStep(x, n);
  w = (await x.tap('ospeli_walks_get')).walk;
  assert.deepEqual([w.repeat.next.n, w.repeat.next.name], [5, 'Booked in'], 'the call is never offered next');
  await listStep(x, 5, 50);
  for (const n of [6, 7, 8, 9]) await listStep(x, n);
  w = (await x.tap('ospeli_walks_get')).walk;
  assert.equal(w.allDone, true, 'nothing is left: the call was never on the list');
  await x.tap('ospeli_walks_finish');

  m = await x.tap('ospeli_maps_get', { mapId: first.mapId });
  assert.equal(m.today.steps.length, 10, 'the map still shows walk 1\'s call');
  const rg = (id) => m.range.steps.find((s) => s.stepId === id);
  // The wait before "Booked in": walk 1 from "Received in lab", the call inside it (40 + 20 + 30 s); walk 2 50 s.
  assert.deepEqual([rg(booked.id).wait.n, rg(booked.id).wait.min, rg(booked.id).wait.max], [2, 50, 90]);
  assert.deepEqual([rg(call.id).happened, rg(call.id).of], [1, 2], 'the call happened on walk 1 only');
  assert.equal(m.range.walks[1].stoppedEarly, undefined, 'walk 2 is complete: the call was not a list step left');

  // Walk 3 also leaves it out.
  x.tick(3600);
  w = (await x.tap('ospeli_walks_start', { mapId: first.mapId, guidanceSeen: true })).walk;
  assert.equal(w.repeat.list.length, 9);
});

test('#259 point 2: walkRanges compares the next step\'s wait from the step before the call, the call inside it', () => {
  const list = [{ id: 'a', name: 'Received in lab' }, { id: 'c', name: CALL, msg: true, inWait: true }, { id: 'b', name: 'Booked in' }];
  const one = { steps: [{ stepId: 'a', waitSec: 0, workSec: 0 }, { stepId: 'c', waitSec: 40, workSec: 20 }, { stepId: 'b', waitSec: 30, workSec: 60 }] };
  const two = { steps: [{ stepId: 'a', waitSec: 0, workSec: 0 }, { stepId: 'b', waitSec: 50, workSec: 60 }] };
  const rg = walkRanges(list, [one, two]);
  const b = rg.steps.find((s) => s.stepId === 'b'); const c = rg.steps.find((s) => s.stepId === 'c');
  assert.deepEqual([b.wait.n, b.wait.min, b.wait.max], [2, 50, 90]);
  assert.deepEqual([b.work.n, b.work.min], [2, 60], 'hands-on time is as timed');
  assert.deepEqual([c.wait.n, c.wait.min, c.happened], [1, 40, 1], 'the call\'s own row stays as timed');
  // A step not on the list that is not a call still breaks the comparison, as before.
  const other = { steps: [{ stepId: 'a', waitSec: 0, workSec: 0 }, { stepId: null, name: 'Form printed', waitSec: 10, workSec: 5 }, { stepId: 'b', waitSec: 50, workSec: 60 }] };
  assert.equal(walkRanges(list, [other]).steps.find((s) => s.stepId === 'b').wait.n, 0);
  // A call whose own wait a person marked planned or required is a step of its own (#246 point 2): not folded in.
  const planned = list.map((s) => (s.id === 'c' ? { ...s, plannedWait: true } : s));
  assert.deepEqual(walkRanges(planned, [one]).steps.find((s) => s.stepId === 'b').wait.n, 1);
  assert.equal(walkRanges(planned, [one]).steps.find((s) => s.stepId === 'b').wait.min, 30);
});
