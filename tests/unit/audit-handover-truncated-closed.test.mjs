// Audit (security and audit night): the shift handover's "what changed since the last handover"
// treats a list that was cut short (truncated: more open than the read's limit, 200 supply requests
// or 500 work orders) as complete. An item still open but past the limit is said to be "closed or
// moved on", and on the next handover the same item reads as newly "opened". Pure functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changesSince } from '../../web/app/core/handover.js';

test('an item past a truncated list\'s limit is not said to be closed', () => {
  // The last handover saw 3 waiting supply requests; now 201 are waiting and the read lists the first 200.
  const last = { at: '2026-12-04T07:00:00.000Z', byRole: 'ops-manager', open: ['stock-request:req-00001', 'stock-request:req-00002', 'stock-request:req-00250'] };
  const items = Array.from({ length: 200 }, (_, i) => ({ key: `stock-request:req-${String(i + 1).padStart(5, '0')}` }));
  const groups = [{ kind: 'stock-request', items, total: 201, truncated: true, hidden: false }];
  const c = changesSince(last, groups, 0);
  assert.deepEqual(c.closed, [], 'req-00250 is still waiting (one of the 201): it was not closed');
});
