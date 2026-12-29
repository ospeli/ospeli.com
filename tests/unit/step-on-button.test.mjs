// Site faults, 28 Dec 2026: the walk's big button read "Test or scan done starts" (and then "Test or
// scan done done") for the example clinic's step "Test or scan done". The button adds its own
// "starts", "done" or "carries on", so a step name that already ends in "done" drops it there; the
// step keeps its name everywhere else. Synthetic step names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepOnButton } from '../../web/app/core/durations.js';
import { WALK_STEP_CHIPS } from '../../web/app/core/walk.js';

test('a step named for its end reads once on the button: "Test or scan starts", "Test or scan done"', () => {
  assert.equal(`${stepOnButton('Test or scan done')} starts`, 'Test or scan starts');
  assert.equal(`${stepOnButton('Test or scan done')} done`, 'Test or scan done');
  assert.equal(`${stepOnButton('Bloods Done')} carries on`, 'Bloods carries on');
});

test('other names are left as they are', () => {
  for (const n of ['Scan', 'Seen by a doctor', 'Done', 'Done check', 'Medicines collected', 'Seen by a doctor  ']) assert.equal(stepOnButton(n), n);
});

test('no example step chip reads "done starts" or "done done" on the button', () => {
  for (const n of WALK_STEP_CHIPS) for (const verb of ['starts', 'done', 'carries on']) assert.doesNotMatch(`${stepOnButton(n)} ${verb}`, /\bdone (starts|done|carries on)$/i, n);
});
