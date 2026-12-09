// ospeli/ospeli#405 items 3 and 4 (polyclinic practice manager re-review, round 2, 6 Dec 2026).
// Item 3: the monthly report's heading says the month once: "1 to 12 January 2027 (so far)", not
// "1 to 12 Jan January 2027 (so far)". Item 4: a clinic's own setup writes the polyclinic's roles
// only (not all the hospital's), and the role pickers on that phone list only those (#375).
// Made-up names and figures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodWords } from '../../web/app/modules/monthly-report.js';
import { monthBounds } from '../../web/app/core/month-report-actions.js';
import { ROLES, POLYCLINIC_ROLES, siteRoles } from '../../web/app/core/model.js';
import { ownDefaults, ownEntities } from '../../web/app/core/own-setup.js';

const jan = (partial) => ({ ...monthBounds('2027-01', -240), partial });

test('#405 item 3: the heading says the month once, with the days counted so far', () => {
  assert.equal(periodWords(jan(true), '2027-01-12T15:00:00Z', -240), '1 to 12 January 2027 (so far)');
  assert.equal(periodWords(jan(false), '2027-02-12T15:00:00Z', -240), 'January 2027');
  // Site time: 02:00 UTC on 13 January is still 12 January at a site 4 hours behind.
  assert.equal(periodWords(jan(true), '2027-01-13T02:00:00Z', -240), '1 to 12 January 2027 (so far)');
  // The first day of the month: one day, said once.
  assert.equal(periodWords(jan(true), '2027-01-01T15:00:00Z', -240), '1 January 2027 (so far)');
  for (const w of [periodWords(jan(true), '2027-01-12T15:00:00Z', -240)]) assert.equal(w.match(/Jan/g).length, 1, w);
});

const WARD_LIKE = /ward|midwife|neonatal|critical|emergency|patient flow/i;

test('#405 item 4: the polyclinic\'s roles are a short outpatient list, none of them ward, midwife or critical care', () => {
  assert.ok(POLYCLINIC_ROLES.length >= 5 && POLYCLINIC_ROLES.length <= 10, `${POLYCLINIC_ROLES.length} roles`);
  for (const id of POLYCLINIC_ROLES) {
    const r = ROLES.find((x) => x.id === id);
    assert.ok(r, `${id} is a role`);
    assert.doesNotMatch(r.name, WARD_LIKE, r.name);
  }
  // The roles the polyclinic's own pages are built for are all there.
  for (const id of ['clinic-receptionist', 'booking-clerk', 'clinic-nurse', 'outpatient-manager', 'ops-manager']) assert.ok(POLYCLINIC_ROLES.includes(id), id);
});

test('#405 item 4: own setup writes the polyclinic\'s roles only, not all the hospital\'s', () => {
  const roles = ownEntities(ownDefaults()).filter((e) => e.type === 'role');
  assert.deepEqual(roles.map((e) => e.roleId), ROLES.filter((r) => POLYCLINIC_ROLES.includes(r.id)).map((r) => r.id), 'the polyclinic\'s roles, in the order of ROLES');
  assert.ok(roles.length < ROLES.length);
  assert.ok(roles.every((e) => e.id === `role-${e.roleId}` && e.name === ROLES.find((r) => r.id === e.roleId).name));
});

test('#405 item 4: a picker lists the site\'s own roles; with no role list, every role as before; the chosen role is never lost', () => {
  const own = ownEntities(ownDefaults()).filter((e) => e.type === 'role');
  assert.deepEqual(siteRoles(own, 'outpatient-manager').map((r) => r.id), ROLES.filter((r) => POLYCLINIC_ROLES.includes(r.id)).map((r) => r.id));
  assert.deepEqual(siteRoles([], 'ward-nurse'), ROLES, 'no role list stored: all roles');
  assert.deepEqual(siteRoles(null, 'ward-nurse'), ROLES);
  // A role chosen before the setup stays in the list, so the picker never shows a role it does not hold.
  const kept = siteRoles(own, 'ward-nurse').map((r) => r.id);
  assert.ok(kept.includes('ward-nurse'));
  assert.equal(kept.length, POLYCLINIC_ROLES.length + 1);
  // A stored role the app no longer knows is left out.
  assert.deepEqual(siteRoles([{ type: 'role', roleId: 'gone' }, { type: 'role', roleId: 'clinic-nurse' }], 'clinic-nurse').map((r) => r.id), ['clinic-nurse']);
});
