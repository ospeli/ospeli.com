// Audit 30 Nov: on a repeat walk, ospeli_walks_step_start with no listStep is documented (commands.json)
// as "a step that is not on the list, named afterwards". When the next list step is a moment it records
// that moment instead (stepStart picks it), so a step that is not on the list cannot be timed there, and
// "Not on the list" afterwards keeps a zero-length step marked as a moment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { commandByName } from '../../web/app/core/commands.js';

test('audit-1130: repeat walk, next list step is "Results back": a step not on the list can still be started', async () => {
  const listStepDoc = commandByName('ospeli_walks_step_start').input.properties.listStep.description;
  assert.match(listStepDoc, /Leave out for a step that is not on the list/);
  const x = await setup();
  // First walk: the ambulance list, every step timed (moments 1, 7 and 9 are one tap).
  await x.tap('ospeli_walks_start', { department: 'emergency', title: 'Arrival by ambulance', guidanceSeen: true });
  for (let n = 1; n <= 9; n++) { x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: n }); if (![1, 7, 9].includes(n)) { x.tick(60); await x.tap('ospeli_walks_step_done'); } }
  const first = await x.tap('ospeli_walks_finish', { namesConfirmed: true });
  // Walk 2: up to "Tests taken"; next on the list is the moment "Results back".
  x.tick(3600);
  await x.tap('ospeli_walks_start', { mapId: first.mapId, guidanceSeen: true });
  for (let n = 1; n <= 6; n++) { x.tick(30); await x.tap('ospeli_walks_step_start'); if (n !== 1) { x.tick(60); await x.tap('ospeli_walks_step_done'); } }
  let w = (await x.tap('ospeli_walks_get')).walk;
  assert.equal(w.repeat.next.name, 'Results back'); assert.equal(w.repeat.next.moment, true);
  // Something not on the list starts (for example a second opinion): no listStep, as documented.
  x.tick(30); w = (await x.tap('ospeli_walks_step_start')).walk;
  assert.equal(w.state, 'step', 'a step not on the list is running, not "Results back" recorded in one tap');
});

test('audit-1130: a moment said afterwards to be "Not on the list" is no longer a moment', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { department: 'emergency', title: 'Arrival by ambulance', guidanceSeen: true });
  for (let n = 1; n <= 9; n++) { x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: n }); if (![1, 7, 9].includes(n)) { x.tick(60); await x.tap('ospeli_walks_step_done'); } }
  const first = await x.tap('ospeli_walks_finish', { namesConfirmed: true });
  x.tick(3600);
  await x.tap('ospeli_walks_start', { mapId: first.mapId, guidanceSeen: true });
  for (let n = 1; n <= 6; n++) { x.tick(30); await x.tap('ospeli_walks_step_start'); if (n !== 1) { x.tick(60); await x.tap('ospeli_walks_step_done'); } }
  x.tick(30); await x.tap('ospeli_walks_step_start');
  const w = (await x.tap('ospeli_walks_step_name', { offList: true })).walk;
  const s = w.steps[w.steps.length - 1];
  assert.equal(s.listStep, undefined, 'set up: no longer the list step');
  assert.equal(s.moment, undefined, 'a step that is not on the list keeps no "moment" mark from the list step it was taken for');
});
