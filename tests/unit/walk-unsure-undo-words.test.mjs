// Security read of postpilot/next-candidate (29 Dec 2026), point 5: Undo of a "Time unsure" tap
// (#124 item 4) put the mark back when the tap had taken it off, yet the screen always said "Time
// unsure taken off". The undo now says which way it went (unsureNow), and the screen says the right
// words each way. Synthetic walks; the clock is moved by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup } from './walk-177-helper.mjs';

test('Undo of a "Time unsure" tap says whether the mark is back or taken off', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true });
  x.tick(30); await x.tap('ospeli_walks_step_start'); x.tick(90); await x.tap('ospeli_walks_step_done');
  // Marked, then Undo: the mark is taken off.
  await x.tap('ospeli_walks_step_unsure', { unsure: true });
  let u = await x.tap('ospeli_walks_undo');
  assert.deepEqual([u.undone, u.unsureNow, u.walk.steps[0].unsure], ['unsure', false, undefined]);
  // Marked, taken off, then Undo: the mark is back.
  await x.tap('ospeli_walks_step_unsure', { unsure: true });
  await x.tap('ospeli_walks_step_unsure', { unsure: false });
  u = await x.tap('ospeli_walks_undo');
  assert.deepEqual([u.undone, u.unsureNow, u.walk.steps[0].unsure], ['unsure', true, true]);
  // Any other Undo carries no unsureNow.
  u = await x.tap('ospeli_walks_undo');
  assert.equal(u.undone, 'step-done');
  assert.equal('unsureNow' in u, false);
});

test('the walk screen says the right words each way', () => {
  const view = readFileSync(new URL('../../web/app/modules/walk.js', import.meta.url), 'utf8');
  assert.match(view, /out\.undone === 'unsure' \? \(out\.unsureNow \? 'Undone\. Time unsure marked again\.' : 'Undone\. Time unsure taken off\.'\)/);
});
