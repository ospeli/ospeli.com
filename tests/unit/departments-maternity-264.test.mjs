// #264 (Critic, run 4, minor 3): maternity is on the Journey spine under "Stay", and the two
// maternity roles (Charge midwife, Neonatal unit charge nurse) are listed under Wards in Me, not
// under "Support services"; a device whose role was set for one of them starts in Wards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JOURNEY, ROLE_GROUPS, roleGroups, departmentForRole, SUPPORT_GROUP } from '../../web/app/modules/departments.js';
import { ROLES } from '../../web/app/core/model.js';

const MAT_ROLES = ['midwife-in-charge', 'neonatal-nic'];

test('maternity is on the Journey spine once, under Stay', () => {
  const where = JOURNEY.filter((s) => s.modules.includes('maternity')).map((s) => s.id);
  assert.deepEqual(where, ['stay']);
});

test('the maternity roles are in the Wards group in Me, not under Support services', () => {
  for (const r of MAT_ROLES) {
    assert.ok(ROLES.some((x) => x.id === r), `${r} is a role`);
    assert.ok(ROLE_GROUPS.wards.includes(r), `${r} is in the wards group`);
    assert.equal(departmentForRole(r), 'wards', `${r} starts in Wards`);
  }
  const groups = roleGroups(ROLES.map((x) => x.id), 'wards');
  const support = groups.find((g) => g.label === SUPPORT_GROUP)?.ids || [];
  for (const r of MAT_ROLES) assert.ok(!support.includes(r), `${r} is not under Support services`);
  assert.deepEqual(groups[0].ids.filter((r) => MAT_ROLES.includes(r)), MAT_ROLES, 'listed under Wards, first group when Wards is chosen');
});
