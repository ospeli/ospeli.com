// Builder, scenario E night 6 (30 Nov 2026): the repeat walk's rows need three things from the core.
//   - ospeli_walks_step_start { offList: true } starts a step that is not on the saved list, whatever
//     the list offers next (#201 item 1; #211 item 2).
//   - walk.allDone says the visit is over and only Finish is left, so the walk screen and the ribbon
//     read one rule (crew lead's ask, 29 Nov); the clock stands still then (#213 point 2).
//   - A hand-over with no wait into a moment still records the moment (nextStarted).
// Synthetic walks only, on a clock the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { commandByName } from '../../web/app/core/commands.js';

// A first walk of the ambulance list (moments 1, 7 and 9), then walk 2 up to and with list step `upTo`.
async function secondWalk(x, upTo) {
  await x.tap('ospeli_walks_start', { department: 'emergency', title: 'Arrival by ambulance', guidanceSeen: true });
  for (let n = 1; n <= 9; n++) { x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: n }); if (![1, 7, 9].includes(n)) { x.tick(60); await x.tap('ospeli_walks_step_done'); } }
  const first = await x.tap('ospeli_walks_finish', { namesConfirmed: true });
  x.tick(3600);
  await x.tap('ospeli_walks_start', { mapId: first.mapId, guidanceSeen: true });
  for (let n = 1; n <= upTo; n++) { x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: n }); if (![1, 7, 9].includes(n)) { x.tick(60); await x.tap('ospeli_walks_step_done'); } }
  return first.mapId;
}

test('repeat walk: offList starts a step that is not on the list while an ordinary list step is next, and the list step stays next', async () => {
  const x = await setup();
  await secondWalk(x, 3);
  let w = (await x.tap('ospeli_walks_get')).walk;
  const next = w.repeat.next;
  assert.equal(next.n, 4); assert.notEqual(next.moment, true);
  x.tick(30); w = (await x.tap('ospeli_walks_step_start', { offList: true })).walk;
  assert.equal(w.state, 'step'); assert.equal(w.repeat.now, null, 'the running step is not a list step');
  x.tick(45); w = (await x.tap('ospeli_walks_step_done')).walk;
  const s = w.steps[w.steps.length - 1];
  assert.equal(s.listStep, undefined); assert.equal(s.named, false); assert.equal(s.workSec, 45);
  assert.equal(w.repeat.next.n, 4, 'the list step is still offered next');
  // Without offList the same call starts the list step, as before.
  x.tick(30); w = (await x.tap('ospeli_walks_step_start')).walk;
  assert.equal(w.repeat.now.n, 4);
});

test('offList is refused with listStep or with resume, and the command says what it is for', async () => {
  const x = await setup();
  await secondWalk(x, 2);
  await assert.rejects(x.tap('ospeli_walks_step_start', { offList: true, listStep: 3 }), /listStep or offList, not both/);
  await assert.rejects(x.tap('ospeli_walks_step_start', { offList: true, resume: true }), /resume or offList, not both/);
  assert.match(commandByName('ospeli_walks_step_start').input.properties.offList.description, /not on the list/);
  const w = (await x.tap('ospeli_walks_get')).walk;
  assert.equal(w.state, 'waiting', 'nothing was started by a refused call');
});

test('a moment on a repeat walk is recorded by its listStep, and a hand-over with no wait into it still records it', async () => {
  const x = await setup();
  await secondWalk(x, 5);
  // Step 6 runs and ends; the next list step (7, "Results back") began the moment it ended.
  x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: 6 }); x.tick(60); await x.tap('ospeli_walks_step_done');
  const w = (await x.tap('ospeli_walks_step_name', { nextStarted: true })).walk;
  const last = w.steps[w.steps.length - 1];
  assert.equal(last.listStep, 7); assert.equal(last.moment, true); assert.equal(last.waitSec, 0); assert.equal(last.workSec, 0);
  assert.equal(w.state, 'waiting');
});

test('allDone: false while steps are left, true once the patient left; the clock then stands still, and Undo brings the walk back', async () => {
  const x = await setup();
  await secondWalk(x, 8);
  let w = (await x.tap('ospeli_walks_get')).walk;
  assert.equal(w.allDone, false); assert.equal(w.ready, false);
  x.tick(30); w = (await x.tap('ospeli_walks_step_start', { listStep: 9 })).walk;
  assert.equal(w.allDone, true, 'the last list step was a moment and nothing is left');
  const at = w.totals.elapsedSec;
  x.tick(300); w = (await x.tap('ospeli_walks_get')).walk;
  assert.equal(w.totals.elapsedSec, at, 'five minutes of looking at the screen after the patient left are in no figure');
  assert.equal(w.totals.elapsedSec, w.totals.waitSec + w.totals.workSec, 'start to finish is the waits and the hands-on time, nothing else');
  w = (await x.tap('ospeli_walks_undo')).walk;
  assert.equal(w.allDone, false);
});

test('a first walk says ready before the arrival and never allDone; the repeat list marks moments', async () => {
  const x = await setup();
  let w = (await x.tap('ospeli_walks_start', { department: 'emergency', title: 'Walk-in visit', guidanceSeen: true })).walk;
  assert.equal(w.ready, true); assert.equal(w.allDone, false);
  x.tick(20); w = (await x.tap('ospeli_walks_step_start', { listStep: 1 })).walk;
  assert.equal(w.ready, false); assert.equal(w.allDone, false, 'an arrival is a moment, but the list has more steps');
  const y = await setup();
  await secondWalk(y, 0);
  const list = (await y.tap('ospeli_walks_get')).walk.repeat.list;
  assert.deepEqual(list.filter((p) => p.moment).map((p) => p.n), [1, 7, 9]);
});
