// Audit 30 Nov: the wait-reason question measures the wait from the step that ended last
// (waitBeforeSec), but a visit step timed after a step after the visit waits from the visit's last
// step (walkSteps). The question then reads a shorter wait than the one recorded, and is not put.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';

test('audit-1130: the question about a wait reads the same wait the walk records', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { title: 'Outpatient CT', department: 'imaging', guidanceSeen: true });
  x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: 7 }); x.tick(120); await x.tap('ospeli_walks_step_done');
  x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: 9, picked: true }); x.tick(60); await x.tap('ospeli_walks_step_done');
  x.tick(60); const w = (await x.tap('ospeli_walks_step_start', { listStep: 8 })).walk;
  // "Left" is a one-tap moment since 1 Dec 2026 (#199 point 1): the tap that asks is the tap that records it.
  const done = w;
  assert.equal(done.steps[2].waitSec, 150, 'set up: "Left" waited 2 min 30 s, from the end of Recovery');
  assert.deepEqual(w.askReason, { of: 'wait', waitSec: 150 }, 'a wait of 2 min or more is asked about, with its recorded length');
});
