// #375: Example Polyclinic stores only the polyclinic's own roles, so its role pickers, action
// owners and follow-up lists show 10 or fewer roles and no ward, maternity or critical care role.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPolyclinicModel, buildModel } from '../../web/app/core/example-site.js';
import { siteRoles, POLYCLINIC_ROLES, ROLES } from '../../web/app/core/model.js';

test('Example Polyclinic lists only polyclinic roles', () => {
  const roles = buildPolyclinicModel().filter((e) => e.type === 'role');
  const listed = siteRoles(roles, 'outpatient-manager').map((r) => r.id);
  assert.ok(listed.length > 0 && listed.length <= 10, `${listed.length} roles`);
  for (const id of listed) assert.ok(POLYCLINIC_ROLES.includes(id), id);
  for (const bad of ['ward-nurse', 'bed-manager', 'ae-nic', 'midwife']) assert.ok(!listed.includes(bad), bad);
});

test('the role chosen now is never lost', () => {
  const roles = buildPolyclinicModel().filter((e) => e.type === 'role');
  assert.ok(siteRoles(roles, 'coo').some((r) => r.id === 'coo'));
});

test('Example General Hospital still lists every role', () => {
  const roles = buildModel().filter((e) => e.type === 'role');
  assert.equal(siteRoles(roles).length, ROLES.length);
});
