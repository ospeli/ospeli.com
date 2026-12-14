// #384 re-review r5: "Did it work?" waits for a walk since the change, not only for the date.
// With a change mark: the walks after it. With none: walks started after the action was marked done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walksSinceChange } from '../../web/app/modules/result-action.js';

const walk = (n, startedAt) => ({ n, rec: { startedAt } });
const walks = [walk(1, '2026-11-02T09:00:00.000Z'), walk(2, '2026-11-09T09:00:00.000Z'), walk(3, '2026-11-16T09:00:00.000Z')];
const done = { status: 'done', doneAt: '2026-11-10T14:00:00.000Z' };

test('with a change mark, the walks after it count; none after it reads 0', () => {
  assert.equal(walksSinceChange({ afterWalk: 3, walks }, done), 0);
  assert.equal(walksSinceChange({ afterWalk: 2, walks }, done), 1);
});
test('with no mark, the walks started after the action was marked done count', () => {
  assert.equal(walksSinceChange({ afterWalk: null, walks }, done), 1);
  assert.equal(walksSinceChange({ afterWalk: null, walks: walks.slice(0, 2) }, done), 0);
});
test('a mark from an earlier change: only its walks started after this action was raised count', () => {
  const late = { ...done, createdAt: '2026-11-12T09:00:00.000Z' };
  assert.equal(walksSinceChange({ afterWalk: 1, walks }, late), 1);
  assert.equal(walksSinceChange({ afterWalk: 1, walks: walks.slice(0, 2) }, late), 0);
});
test('with no done time it cannot tell, so the date alone decides', () => {
  assert.equal(walksSinceChange({ afterWalk: null, walks }, { status: 'done' }), null);
});
