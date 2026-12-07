// #375: Example Polyclinic stores only the polyclinic's roles (the same list a clinic's own setup
// stores, #405 item 4), so its role pickers list those; Example General Hospital keeps every role.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, POLYCLINIC_ROLES, siteRoles } from '../../web/app/core/model.js';
import { buildPolyclinicModel, buildModel } from '../../web/app/core/example-site.js';

const roleEnts = (ents) => ents.filter((e) => e.type === 'role');

test('Example Polyclinic stores the polyclinic\'s roles only: 10 or fewer, no ward, midwife or critical care role', () => {
  const ents = roleEnts(buildPolyclinicModel());
  assert.deepEqual(ents.map((e) => e.roleId), ROLES.filter((r) => POLYCLINIC_ROLES.includes(r.id)).map((r) => r.id));
  const offered = siteRoles(ents, 'outpatient-manager');
  assert.ok(offered.length <= 10, `${offered.length} roles`);
  for (const r of offered) assert.doesNotMatch(r.name, /ward|midwife|neonatal|critical care/i);
  assert.ok(!offered.some((r) => r.id === 'ward-nurse'));
});

test('Example General Hospital keeps every role', () => {
  assert.equal(siteRoles(roleEnts(buildModel())).length, ROLES.length);
});
