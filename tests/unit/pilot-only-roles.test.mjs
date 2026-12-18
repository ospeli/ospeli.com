// The pilot release (Lane A value item 5; panel plan 15 Dec 2026 step 1 and pilot-1 item 1,
// docs/decisions/2026-12-15-panel-first-real-test.md in ospeli/ospeli): a clinic's own set-up marked as
// the pilot offers the pilot's pages and roles only, and every AI helper starts off (still switchable).
// Checked here: the role and page lists per build (full build, Example Polyclinic, pilot), that pages
// outside the pilot are hidden, not deleted (still registered, with words), the role pickers' list, the
// short menus, the pilot mark's reading, and AI off by default on a pilot set-up. Pharmacy roles are
// left as they are (#375, held for a lead decision). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODULES, NOT_AT_EXAMPLE, PILOT_MODULES, NOT_IN_PILOT, notHereAt, moduleById } from '../../web/app/modules/registry.js';
import { ROLES, POLYCLINIC_ROLES, PILOT_ROLES, siteRoles, roleById } from '../../web/app/core/model.js';
import { roleHome, coldOpenHash } from '../../web/app/modules/role-home.js';
import { sitePilot } from '../../web/app/core/example-site.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { writeOwnSetup, ownDefaults, ownEntities, OWN_PILOT, OWN_SITE_KEY } from '../../web/app/core/own-setup.js';

const NOW = '2026-11-10T14:00:00.000Z';
const human = (role) => ({ type: 'human', role });

test('pilot pages: the panel\'s scope, every one still registered; the shell, AI off switch and backup stay', () => {
  for (const id of ['clinics', 'process', 'feedback', 'month-report', 'home', 'journey', 'me', 'welcome', 'agents', 'data']) assert.ok(PILOT_MODULES.includes(id), id);
  for (const id of PILOT_MODULES) assert.ok(moduleById(id)?.load, `${id} is a built, registered page`);
  for (const id of ['beds', 'engineering', 'stores', 'support', 'facilities', 'transfers', 'diagnostics', 'pharmacy', 'maternity', 'critical-care', 'community', 'public-health', 'reporting', 'ae', 'dashboard']) {
    assert.ok(!PILOT_MODULES.includes(id), `${id} is outside the pilot`);
    assert.ok(moduleById(id), `${id} is still registered (hidden, never deleted)`);
  }
});

test('pilot roles: the polyclinic\'s roles whose pages are in the pilot; no stores, facilities or cleaning role; pharmacy untouched (#375)', () => {
  assert.deepEqual(PILOT_ROLES, ['clinic-receptionist', 'booking-clerk', 'clinic-nurse', 'outpatient-manager', 'ops-manager', 'patient-liaison']);
  for (const id of PILOT_ROLES) assert.ok(POLYCLINIC_ROLES.includes(id) && roleById(id), id);
  for (const id of ['storekeeper', 'estates-tech', 'cleaner']) assert.ok(!PILOT_ROLES.includes(id), id);
  for (const id of ['pharmacy-technician', 'pharmacist', 'pharmacy-manager']) assert.ok(!POLYCLINIC_ROLES.includes(id), `${id}: as before (#375 open)`);
  // Each pilot role can open its own first page, or Now.
  for (const id of PILOT_ROLES) {
    const r = roleHome('polyclinic', id, true);
    if (r) assert.ok(r.first === 'home' || PILOT_MODULES.includes(r.first), `${id} lands on ${r.first}`);
  }
});

test('full build and Example sites: the pages not used are exactly as before', () => {
  assert.deepEqual(notHereAt('hospital'), {});
  assert.deepEqual(notHereAt(null), {});
  assert.deepEqual(notHereAt('polyclinic'), NOT_AT_EXAMPLE.polyclinic);
  assert.deepEqual(notHereAt('polyclinic', false), NOT_AT_EXAMPLE.polyclinic);
});

test('pilot: every page outside the pilot, planned ones too, says "Not in this version"; every pilot page is offered', () => {
  const away = notHereAt('polyclinic', true);
  for (const m of MODULES) {
    if (PILOT_MODULES.includes(m.id)) assert.equal(away[m.id], undefined, `${m.id} is offered`);
    else assert.equal(away[m.id], NOT_IN_PILOT, `${m.id} is hidden`);
  }
  assert.match(NOT_IN_PILOT, /^Not in this version\./);
});

test('role pickers: the stored polyclinic roles, or the pilot\'s only in the pilot; the role chosen now is never lost', () => {
  const ents = ownEntities(ownDefaults());
  const ids = (xs) => xs.map((r) => r.id);
  assert.deepEqual(ids(siteRoles(ents, 'outpatient-manager')), ROLES.filter((r) => POLYCLINIC_ROLES.includes(r.id)).map((r) => r.id), 'as before');
  assert.deepEqual(ids(siteRoles(ents, 'outpatient-manager', PILOT_ROLES)), ROLES.filter((r) => PILOT_ROLES.includes(r.id)).map((r) => r.id));
  assert.ok(ids(siteRoles(ents, 'cleaner', PILOT_ROLES)).includes('cleaner'), 'the role chosen now stays');
  assert.equal(siteRoles([], null), ROLES, 'an older phone with no role list: every role, as before');
});

test('short menus and first screens leave out pages outside the pilot; the full build keeps them', () => {
  assert.ok(roleHome('polyclinic', 'clinic-receptionist').menu.includes('engineering'), 'Example Polyclinic: as before');
  assert.deepEqual(roleHome('polyclinic', 'clinic-receptionist', true).menu, ['clinics', 'feedback', 'process']);
  for (const id of PILOT_ROLES) for (const m of roleHome('polyclinic', id, true)?.menu || []) assert.ok(PILOT_MODULES.includes(m), `${id}: ${m}`);
  assert.equal(coldOpenHash('polyclinic', 'cleaner', ''), '#/support', 'full build: as before');
  assert.equal(coldOpenHash('polyclinic', 'cleaner', '', true), null, 'pilot: never a page outside it');
});

async function ownSite(pilot) {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
  await writeOwnSetup(core, ownDefaults(), { run: (n, i) => runCommand(core, n, i, human('outpatient-manager')) });
  if (pilot) await core.setMeta(OWN_SITE_KEY, { ...(await core.getMeta(OWN_SITE_KEY)), pilot: true });
  return core;
}

test('the pilot mark: read from the own set-up only; an example loaded on top is never the pilot; on in the pilot-1 build', async () => {
  assert.equal(OWN_PILOT, true, 'the pilot-1 build (pilot/pilot-1 only; main keeps false): an own set-up is marked');
  assert.equal(await sitePilot(await ownSite(false)), true, 'a fresh own set-up is the pilot, with no mark added by hand');
  const core = await ownSite(true);
  assert.equal(await sitePilot(core), true);
  await core.setMeta('generator', { example: 'polyclinic' });
  assert.equal(await sitePilot(core), false);
  assert.equal(await sitePilot(null), false);
});

test('pilot set-up: every AI helper starts off, and the Outpatient manager can still switch it', async () => {
  const core = await ownSite(true);
  const list = await runCommand(core, 'ospeli_agents_list', {}, human('outpatient-manager'));
  assert.equal(list.dial, 'off');
  assert.equal(list.allowed, false);
  assert.ok(list.canChange, 'the person holds the switch');
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true }, human('outpatient-manager'));
  assert.equal((await runCommand(core, 'ospeli_agents_list', {}, human('outpatient-manager'))).dial, 'advise');
  await runCommand(core, 'ospeli_agents_set_access', { allowed: false }, human('outpatient-manager'));
  assert.equal((await runCommand(core, 'ospeli_agents_list', {}, human('outpatient-manager'))).dial, 'off');
});
