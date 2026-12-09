// Finding → action → re-walk (pilot pack P3, ospeli/ospeli#326): the process walk is a source of the
// core's shared action object, and a Result's action card reads its before and after from the walks.
// Synthetic only: made-up steps and times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WALK_ACTIONS, walkSourceId, stepIdOfSource } from '../../web/app/core/walk-actions.js';
import { actionCatalogue, sourceIdOk } from '../../web/app/core/actions.js';
import { ALL_ROLES } from '../../web/app/core/kit.js';
import { listCommands } from '../../web/app/core/commands.js';
import { offerOf, beforeAfter, titleFor } from '../../web/app/modules/result-action.js';

test('a map step is a walk source id of the core\'s default shape, and back', () => {
  assert.equal(walkSourceId('map-001-s5'), 'map001-5');
  assert.equal(stepIdOfSource('map001-5'), 'map-001-s5');
  assert.equal(walkSourceId('Scan'), null, 'a step name is never an id');
  assert.equal(stepIdOfSource('inc-00012'), null);
  const { sources } = actionCatalogue([WALK_ACTIONS], ALL_ROLES);
  assert.ok(sourceIdOk(sources.get('walk'), walkSourceId('map-1234-s12')));
});

test('the walk source offers the core action commands and no walk-specific one', () => {
  const names = listCommands().map((c) => c.name);
  assert.ok(names.includes('ospeli_actions_create'));
  assert.ok(!names.some((n) => /^ospeli_(walks|maps)_action/.test(n)));
});

// A Result model shaped as resultModel makes it: walks with their items and longest-wait positions.
const walk = (n, startedAt, finishedAt, waits, pos = []) => ({ n, usable: true, rec: { startedAt, finishedAt }, pos,
  items: waits.map((w, p) => ({ p, onList: true, stepId: `map-001-s${p + 1}`, name: `Step ${p + 1}`, waitBeforeSec: w, waitNotSeenSec: 0 })) });

test('the newest walk\'s longest wait is offered; before and after split at the change mark, each a range (#386)', () => {
  const w1 = walk(1, '2026-11-17T09:00:00Z', '2026-11-17T10:00:00Z', [60, 600, 120], [1]);
  assert.deepEqual(offerOf({ walks: [w1] }), { walk: 1, stepId: 'map-001-s2', name: 'Step 2', wait: { sec: 600, words: '10 min', notSeen: false } });
  const action = { createdAt: '2026-11-17T10:05:00Z', status: 'done' };
  // #386 changed this: the split was the action's creation time; now it is the mark, as on the run chart.
  assert.equal(beforeAfter({ walks: [w1] }, action, 'map-001-s2').mark, null, 'no mark: nothing to compare');
  const w2 = walk(2, '2026-11-19T09:00:00Z', '2026-11-19T10:00:00Z', [60, 420, 120]);
  const w3 = walk(3, '2026-11-20T09:00:00Z', '2026-11-20T10:00:00Z', [60]);
  const w4 = walk(4, '2026-11-21T09:00:00Z', '2026-11-21T10:00:00Z', [60, 300, 120]);
  const ba = beforeAfter({ walks: [w1, w2, w3, w4], afterWalk: 2 }, action, 'map-001-s2');
  assert.deepEqual([ba.before.walks, ba.before.lo, ba.before.hi], [[1, 2], 420, 600], 'walk 2 is before the mark, though made after the action');
  assert.deepEqual([ba.after.walks, ba.after.missing, ba.after.lo, ba.after.hi], [[4], [3], 300, 300], 'a later walk without the step is said, not dropped');
  // 2 before and 1 after: no direction (#445), and how many more walks each side needs.
  assert.equal(ba.diff, 'Too few walks to compare: 3 more before the change and 4 more after it.');
  const open = beforeAfter({ walks: [w1, w2, w3, w4], afterWalk: 2 }, { ...action, status: 'open' }, 'map-001-s2');
  assert.deepEqual([open.after, open.afterHeld, open.diff], [null, true, null], 'an action not done shows no after');
  assert.equal(offerOf({ walks: [{ ...w1, usable: false }] }), null, 'no offer when the phone\'s clock changed');
  assert.ok(titleFor('x'.repeat(200)).length <= 80);
});
