// #375: at a clinic shaped like Example Polyclinic the role lists offer only the clinic's jobs, the
// same ones the Welcome setup offers there; every other shape keeps every role.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteRoleIds, siteRoleGroups, roleOfferedHere } from '../../web/app/modules/departments.js';
import { PLACES } from '../../web/app/core/setup.js';
import { roleById } from '../../web/app/core/model.js';

test('the polyclinic offers the Welcome setup\'s jobs, 10 or fewer, none of them a ward, midwife or critical care job', () => {
  const ids = siteRoleIds('polyclinic');
  const setup = PLACES.find((p) => p.id === 'polyclinic').departments.flatMap((d) => d.roles);
  assert.deepEqual([...ids].sort(), [...new Set(setup)].sort());
  assert.ok(ids.length <= 10);
  for (const id of ids) assert.doesNotMatch(roleById(id).name, /ward|midwife|neonatal|critical care/i);
  assert.equal(roleOfferedHere('polyclinic', 'ward-nurse'), false);
});

test('the phone\'s own role is kept when it is not one of the clinic\'s; the hospital keeps every role', () => {
  assert.equal(siteRoleIds('polyclinic', 'driver').at(-1), 'driver');
  assert.deepEqual(siteRoleGroups('polyclinic', 'driver').at(-1), { label: 'Your role now', ids: ['driver'] });
  assert.equal(siteRoleIds('polyclinic', 'clinic-nurse').filter((x) => x === 'clinic-nurse').length, 1);
  for (const shape of ['hospital', null, undefined, 'constructor']) {
    assert.equal(siteRoleIds(shape), null);
    assert.equal(siteRoleGroups(shape), null);
    assert.equal(roleOfferedHere(shape, 'ward-nurse'), true);
  }
});
