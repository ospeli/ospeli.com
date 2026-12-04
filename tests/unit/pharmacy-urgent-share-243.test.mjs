// ospeli/ospeli#243 (item 6 of #207): "Urgent (ward's call)" had no count beside it. The manager's
// by-ward lines now say, per ward, how many of the requests raised in the period were marked urgent,
// so the manager can see when everything is urgent. Worked out from stored requests; no new field.
// Under 10 requests it is the count only, no percent (the rule of #207 item 2). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urgentByWard, urgentText, URGENT_SHARE_FROM } from '../../web/app/modules/pharmacy/logic.js';

const UNTIL = '2026-11-20T18:00:00.000Z';
const SINCE = '2026-11-13T18:00:00.000Z';
const H = 3600e3;
const at = (h) => new Date(Date.parse(UNTIL) - h * H).toISOString();
function reqs(list) {
  const m = new Map();
  list.forEach((r, i) => { const id = `rx-${String(10001 + i)}`; m.set(id, { id, kind: 'discharge', stage: 'raised', raisedAt: at(2 + i), ...r }); });
  return m;
}

test('#243: ward A 3 of 4 urgent, ward B 0 of 2; under 10 requests the count only', () => {
  const all = reqs([
    { wardId: 'ward-a', priority: 'urgent' }, { wardId: 'ward-a', priority: 'urgent' },
    { wardId: 'ward-a', priority: 'urgent', kind: 'ward-request' }, { wardId: 'ward-a', priority: 'routine' },
    { wardId: 'ward-b', priority: 'routine' }, { wardId: 'ward-b', priority: 'routine' },
    { wardId: 'ward-a', priority: 'urgent', raisedAt: at(24 * 8) }, // before the period: not counted
    { wardId: 'ward-b', priority: 'urgent', stage: 'cancelled' }, // cancelled: not counted
  ]);
  const by = urgentByWard(all, { since: SINCE, until: UNTIL });
  assert.deepEqual(by.get('ward-a'), { urgent: 3, n: 4 });
  assert.deepEqual(by.get('ward-b'), { urgent: 0, n: 2 });
  assert.equal(URGENT_SHARE_FROM, 10);
  assert.equal(urgentText(by.get('ward-a')), '3 of 4 urgent');
  assert.equal(urgentText(by.get('ward-b')), '0 of 2 urgent');
  assert.equal(urgentText(undefined), 'No requests raised');
});

test('#243: 10 requests or more show the share too', () => {
  const list = [];
  for (let i = 0; i < 12; i += 1) list.push({ wardId: 'ward-a', priority: i < 9 ? 'urgent' : 'routine' });
  const by = urgentByWard(reqs(list), { since: SINCE, until: UNTIL });
  assert.equal(urgentText(by.get('ward-a')), '9 of 12 urgent (75%)');
  assert.equal(urgentText({ urgent: 3, n: 4 }, { from: 4 }), '3 of 4 urgent (75%)');
});
