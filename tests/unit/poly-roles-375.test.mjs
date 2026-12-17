// ospeli/ospeli#375: Example Polyclinic stores only its own roles and its on-site pharmacy's, so its
// role pickers, walk action owners and follow-up lists show no ward, maternity, neonatal or critical
// care role. What a clinic's own set-up offers (POLYCLINIC_ROLES) is unchanged; Example General
// Hospital still lists every role; a role already chosen on a phone is kept.
// done_when: the polyclinic's roles and its pharmacy's (12 or fewer), no ward, maternity, neonatal or
// critical care role. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPolyclinicModel, buildModel, EXAMPLE_POLYCLINIC_ROLES } from '../../web/app/core/example-site.js';
import { siteRoles, roleById, POLYCLINIC_ROLES, ROLES } from '../../web/app/core/model.js';

const PHARMACY = ['pharmacy-technician', 'pharmacist', 'pharmacy-manager'];

test('done_when (#375): the polyclinic\'s roles and its pharmacy\'s (12 or fewer), no ward, maternity, neonatal or critical care role', () => {
  const roles = buildPolyclinicModel().filter((e) => e.type === 'role');
  const listed = siteRoles(roles, 'outpatient-manager').map((r) => r.id);
  assert.ok(listed.length > 0 && listed.length <= 12, `${listed.length} roles`);
  for (const id of listed) assert.ok(POLYCLINIC_ROLES.includes(id) || PHARMACY.includes(id), id);
  for (const id of [...POLYCLINIC_ROLES, ...PHARMACY]) assert.ok(listed.includes(id), `${id} is offered`);
  for (const id of listed) assert.doesNotMatch(roleById(id).home, /^(beds|maternity|critical-care)$/, id);
  for (const bad of ['ward-nurse', 'bed-manager', 'ae-nic', 'midwife-in-charge', 'neonatal-nic', 'cc-nic', 'cc-manager']) assert.ok(!listed.includes(bad), bad);
  assert.deepEqual([...EXAMPLE_POLYCLINIC_ROLES].sort(), [...POLYCLINIC_ROLES, ...PHARMACY].sort());
});

test('#375: a clinic\'s own set-up still offers the 9 polyclinic roles, no pharmacy role', () => {
  assert.equal(POLYCLINIC_ROLES.length, 9);
  for (const id of PHARMACY) assert.ok(!POLYCLINIC_ROLES.includes(id), id);
});

test('#375: the role chosen now is never lost', () => {
  const roles = buildPolyclinicModel().filter((e) => e.type === 'role');
  assert.ok(siteRoles(roles, 'coo').some((r) => r.id === 'coo'));
});

test('#375: Example General Hospital still lists every role', () => {
  const roles = buildModel().filter((e) => e.type === 'role');
  assert.equal(siteRoles(roles).length, ROLES.length);
});
