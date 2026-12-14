// #385 lean re-review r4: once the walk-again date has come and the visit was walked again since the
// change, Now says "Look at the walks and say whether it worked" (not "Walk again"), to the owner role
// and to the role that raised the action. Roles only. Synthetic data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { myActionRows } from '../../web/app/modules/my-actions.js';

const a = (o) => ({ id: 'ACT-1', title: 'Shorten the wait before the nurse', status: 'done', ownerRole: 'clinic-nurse', createdByRole: 'outpatient-manager',
  checkBy: '2026-11-24', checkResult: null, doneAt: '2026-11-12T10:00:00.000Z', dueDate: '2026-11-20', sources: [{ kind: 'walk', id: 'map001-3' }], ...o });
const titles = { 'map-001': 'Morning GP visit' };

test('date come and one walk since the change: the owner is asked to say whether it worked, with the map', () => {
  const [r] = myActionRows([a()], 'clinic-nurse', '2026-11-30', titles, () => 1);
  assert.ok(r.check, 'the check row'); assert.equal(r.again, null, 'not "Walk again"');
  assert.deepEqual(r.check, { mapId: 'map-001', title: 'Morning GP visit' });
});
test('the role that raised it sees the same row; a third role sees nothing', () => {
  assert.equal(myActionRows([a()], 'outpatient-manager', '2026-11-30', titles, () => 2)[0].check.mapId, 'map-001');
  assert.equal(myActionRows([a()], 'clinic-receptionist', '2026-11-30', titles, () => 2).length, 0);
});
test('no walk since the change: the owner still sees "Walk again", the raiser nothing', () => {
  const [r] = myActionRows([a()], 'clinic-nurse', '2026-11-30', titles, () => 0);
  assert.ok(r.again); assert.equal(r.check, undefined);
  assert.equal(myActionRows([a()], 'outpatient-manager', '2026-11-30', titles, () => 0).length, 0);
});
test('before the date, or once checked, no check row', () => {
  assert.equal(myActionRows([a()], 'clinic-nurse', '2026-11-20', titles, () => 3).length, 0);
  assert.equal(myActionRows([a({ checkResult: 'worked' })], 'outpatient-manager', '2026-11-30', titles, () => 3).length, 0);
});
