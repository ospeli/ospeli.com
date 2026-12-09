// Pilot pack P15: role-based home. At Example Polyclinic the front desk, the clinic nurse and the
// manager each get their own first screen and a short menu (example settings in
// modules/departments.js, ROLE_HOME; rules in modules/role-home.js). done_when: the receptionist's
// menu has 4 items or fewer. Every other role, and Example General Hospital, behave as before
// (no short menu: the full Journey and Now's pages as today). Synthetic example sites only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_HOME } from '../../web/app/modules/departments.js';
import { roleHome, coldOpenHash, SHORT_MENU_MAX } from '../../web/app/modules/role-home.js';
import { moduleById, NOT_AT_EXAMPLE } from '../../web/app/modules/registry.js';
import { roleById } from '../../web/app/core/model.js';

const atPolyclinic = (id) => { const m = moduleById(id); return !!(m && m.load && !m.shell && !NOT_AT_EXAMPLE.polyclinic[id]); };

test('done_when: the receptionist\'s menu at Example Polyclinic has 4 items or fewer, and at least 1', () => {
  const r = roleHome('polyclinic', 'clinic-receptionist');
  assert.ok(r, 'the receptionist has a role home at the polyclinic');
  assert.ok(r.menu.length >= 1, `menu: ${r.menu}`);
  assert.ok(r.menu.length <= 4, `the receptionist's menu has ${r.menu.length} items: ${r.menu}`);
  // The setting itself, before any filtering, is short too (a filter cannot hide a long list).
  assert.ok(ROLE_HOME.polyclinic['clinic-receptionist'].menu.length <= 4);
});

test('the clinic nurse\'s menu has 4 items or fewer; the manager\'s list is defined and short-first', () => {
  const n = roleHome('polyclinic', 'clinic-nurse');
  assert.ok(n && n.menu.length >= 1 && n.menu.length <= 4, `nurse menu: ${n?.menu}`);
  for (const id of ['outpatient-manager', 'ops-manager']) {
    const m = roleHome('polyclinic', id);
    assert.ok(m && m.menu.length >= 1, `${id} has a short menu`);
    assert.ok(m.menu.length <= 8, `${id}: a short list first (${m.menu.length})`);
  }
  assert.equal(SHORT_MENU_MAX, 4);
  for (const [role, x] of Object.entries(ROLE_HOME.polyclinic)) {
    if (!/manager/.test(role)) assert.ok(x.menu.length <= SHORT_MENU_MAX, `${role}: ${x.menu.length}`);
  }
});

test('every id in every short menu, and every first screen, is a built module the polyclinic uses; every role is a real job title', () => {
  for (const [role, x] of Object.entries(ROLE_HOME.polyclinic)) {
    assert.ok(roleById(role)?.id === role, `${role} is a role`);
    assert.equal(new Set(x.menu).size, x.menu.length, `${role}: no page twice`);
    for (const id of x.menu) assert.ok(atPolyclinic(id), `${role}: ${id} is built and used at the polyclinic`);
    assert.ok(x.first === 'home' || atPolyclinic(x.first), `${role}: first screen ${x.first}`);
    assert.equal(typeof x.firstName, 'string');
    assert.ok(x.firstName.length > 0);
    // The menu holds the first screen's page, so the job's own page is one tap away from Journey.
    if (x.first !== 'home') assert.ok(x.menu.includes(x.first), `${role}: menu holds ${x.first}`);
  }
});

test('first screens: front desk and nurse on the clinic queue, the manager on Now', () => {
  assert.equal(roleHome('polyclinic', 'clinic-receptionist').first, 'clinics');
  assert.equal(roleHome('polyclinic', 'clinic-nurse').first, 'clinics');
  assert.equal(roleHome('polyclinic', 'outpatient-manager').first, 'home');
  assert.equal(roleHome('polyclinic', 'ops-manager').first, 'home');
  // A cold open (no page in the address) goes to the role's first screen; Now needs no jump.
  for (const hash of ['', '#', '#/']) {
    assert.equal(coldOpenHash('polyclinic', 'clinic-receptionist', hash), '#/clinics');
    assert.equal(coldOpenHash('polyclinic', 'clinic-nurse', hash), '#/clinics');
    assert.equal(coldOpenHash('polyclinic', 'outpatient-manager', hash), null);
  }
  // An address that names a page (a reload, a link, Now itself) is kept.
  for (const hash of ['#/home', '#/journey', '#/me', '#/process/walk', '#/welcome/polyclinic']) assert.equal(coldOpenHash('polyclinic', 'clinic-receptionist', hash), null, hash);
});

test('unknown roles, other roles and Example General Hospital fall back to today\'s behaviour (no role home)', () => {
  assert.equal(roleHome('polyclinic', 'no-such-role'), null);
  assert.equal(roleHome('polyclinic', 'quality-lead'), null);
  assert.equal(roleHome('polyclinic', 'patient-liaison'), null);
  assert.equal(roleHome('hospital', 'clinic-receptionist'), null);
  assert.equal(roleHome('hospital', 'ops-manager'), null);
  assert.equal(roleHome(undefined, 'clinic-receptionist'), null);
  assert.equal(roleHome('no-such-place', 'clinic-receptionist'), null);
  assert.equal(coldOpenHash('hospital', 'clinic-receptionist', ''), null);
  assert.equal(coldOpenHash('polyclinic', 'ward-nurse', ''), null);
  assert.equal(coldOpenHash(null, 'clinic-receptionist', ''), null);
});
