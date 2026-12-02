// Audit 30 Nov: "after the visit" is decided by the step's name (laterName), but Undo of "Step done"
// drops the name and keeps afterVisit (carried()). The step then has no name and is still kept out of
// every visit figure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';

test('audit-1130: a step named "Report signed" by mistake, then undone and left unnamed, is back in the visit figures', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { title: 'Outpatient CT', department: 'imaging', guidanceSeen: true });
  // Joined at "Registered": list step 1, "Arrived", is a one-tap moment since 1 Dec 2026 (#199 point 1) and has no hands-on time.
  x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: 2, picked: true }); x.tick(120); await x.tap('ospeli_walks_step_done');
  // "+ Another step": a step not on the list, timed, then named from the chips. The wrong chip: Report signed.
  x.tick(60); await x.tap('ospeli_walks_step_start'); x.tick(300); await x.tap('ospeli_walks_step_done');
  let w = (await x.tap('ospeli_walks_step_name', { name: 'Report signed', role: 'Radiologist', nameFrom: 'chosen', roleFrom: 'chosen' })).walk;
  assert.equal(w.steps[1].afterVisit, true, 'set up: the name made it a step after the visit');
  // Undo: the step runs again and its name is dropped.
  const u = await x.tap('ospeli_walks_undo');
  assert.equal(u.undone, 'step-done');
  x.tick(60); w = (await x.tap('ospeli_walks_step_done')).walk; // "Name it later"
  assert.equal(w.steps[1].name, 'Step 2', 'the name went with the undo');
  assert.equal(w.steps[1].afterVisit, undefined, 'a step with no name is not "after the visit"');
  assert.equal(w.totals.workSec, 120 + 360, 'its hands-on time is part of the visit');
});
