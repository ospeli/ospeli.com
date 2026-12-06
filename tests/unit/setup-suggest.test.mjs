// Welcome setup, slice 1 (core/setup.js, command ospeli_setup_suggest): the rules that set up one
// phone in three answers, run without any screen. Synthetic example sites only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, describeCommand } from '../../web/app/core/commands.js';
import { ROLES, roleById } from '../../web/app/core/model.js';
import { EXAMPLES } from '../../web/app/core/generator.js';
import { PLACES, departmentsAt, rolesAt, firstPageFor, suggestSetup } from '../../web/app/core/setup.js';
import { departmentById } from '../../web/app/modules/departments.js';
import { moduleById, NOT_AT_EXAMPLE } from '../../web/app/modules/registry.js';

const open = () => Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-12-05T09:00:00.000Z') });
const person = { type: 'human', role: 'ward-nurse' };

test('the command runs without a screen: no answer gives the first question and both example places', async () => {
  const core = await open();
  const s = await runCommand(core, 'ospeli_setup_suggest', {}, person);
  assert.equal(s.step, 'place');
  assert.deepEqual(s.places.map((p) => [p.id, p.name]), [['polyclinic', 'Clinic'], ['hospital', 'Hospital']]);
  assert.match(s.basis, /an example setup, not a standard/);
  assert.match(s.basis, /fixed rules, not AI/);
  assert.equal(s.dropped, false);
});

test('three answers give Ready: the job, its first page, the pages beside it and a link that holds only the answers', async () => {
  const core = await open();
  const s = await runCommand(core, 'ospeli_setup_suggest', { place: 'polyclinic', department: 'outpatients', role: 'clinic-receptionist' }, person);
  assert.equal(s.step, 'ready');
  assert.deepEqual([s.place.site, s.department.name, s.role.name], ['Example Polyclinic', 'Front desk and clinics', 'Clinic receptionist']);
  assert.deepEqual(s.ready.firstPage, { id: 'clinics', name: 'Outpatient clinics' });
  assert.equal(s.ready.link, '#/welcome/polyclinic/outpatients/clinic-receptionist');
  for (const p of [s.ready.firstPage, ...s.ready.alsoPages]) assert.ok(!NOT_AT_EXAMPLE.polyclinic[p.id], `${p.id} has something to show at the clinic`);
});

test('it is a read: nothing is stored and no event is written; an agent cannot use it to set a phone up', async () => {
  const core = await open();
  const before = await core.eventCount();
  await runCommand(core, 'ospeli_setup_suggest', { place: 'hospital', department: 'wards', role: 'ward-nurse' }, person);
  assert.equal(await core.eventCount(), before);
  assert.ok((await core.getMeta('role')) == null);
  assert.ok((await core.getMeta('department')) == null);
  const d = describeCommand('ospeli_setup_suggest');
  assert.equal(d.kind, 'read');
});

test('an answer that does not fit is dropped with the ones after it, and the answer says so', () => {
  // Wards do not exist at the clinic: back to "Where do you work?".
  const a = suggestSetup({ place: 'polyclinic', department: 'wards', role: 'ward-nurse' });
  assert.deepEqual([a.step, a.dropped, a.role], ['department', true, null]);
  // A job of another department: back to "What is your job?".
  const b = suggestSetup({ place: 'polyclinic', department: 'outpatients', role: 'ward-nurse' });
  assert.deepEqual([b.step, b.dropped], ['role', true]);
  // A department with no place: the first question.
  const c = suggestSetup({ department: 'outpatients' });
  assert.deepEqual([c.step, c.dropped], ['place', true]);
});

test('every place, department, job and page the rules name exists, and each job starts on a page that is built', () => {
  for (const p of PLACES) {
    assert.ok(EXAMPLES[p.id], `${p.id} is an example site`);
    const depts = departmentsAt(p.id);
    assert.ok(depts.length >= 2);
    for (const d of depts) {
      assert.ok(departmentById(d.id), `${d.id} is a department`);
      assert.ok(d.name.length > 0);
      const roles = rolesAt(p.id, d.id);
      assert.ok(roles.length >= 1, `${p.id}/${d.id} offers a job`);
      assert.equal(new Set(roles.map((r) => r.id)).size, roles.length, 'no job is offered twice');
      for (const r of roles) {
        assert.ok(roleById(r.id), `${r.id} is a role`);
        const first = firstPageFor(p.id, r.id);
        const m = moduleById(first.id);
        assert.ok(m && m.load, `${p.id}/${d.id}/${r.id} starts on a built page (${first.id})`);
        assert.ok(!NOT_AT_EXAMPLE[p.id]?.[first.id], `${first.id} has something to show at the ${p.id}`);
      }
    }
  }
  assert.ok(ROLES.length > 0);
});

test('the clinic is offered only what has pages there: no wards, emergency department or laboratory; what is missing is said in words', () => {
  const s = suggestSetup({ place: 'polyclinic' });
  assert.deepEqual(s.departments.map((d) => d.id), ['outpatients', 'whole-hospital']);
  assert.doesNotMatch(s.departments.map((d) => `${d.name} ${d.hint}`).join(' '), /hospital|ward|bed/i);
  assert.match(s.later, /Ultrasound, pharmacy stock and physiotherapy/);
  // The usual job is first; the feedback desk's "Receptionist" is not offered beside "Clinic receptionist".
  assert.equal(rolesAt('polyclinic', 'outpatients')[0].id, 'clinic-receptionist');
  assert.ok(!rolesAt('polyclinic', 'whole-hospital').some((r) => r.id === 'receptionist'));
  // The clinic's words for the owner's job, with the app's own job title beside them.
  assert.deepEqual(rolesAt('polyclinic', 'whole-hospital')[0], { id: 'ops-manager', name: 'Clinic manager or owner', hint: 'Operations manager in Ospeli' });
  assert.equal(rolesAt('hospital', 'whole-hospital')[0].name, 'Operations manager');
});

// ospeli/ospeli#320: what a person entered on this phone, read from the event log and the trail.
test('entriesMade: events that did not come with a loaded example site are entries made on this phone', async () => {
  const { entriesMade } = await import('../../web/app/core/setup.js');
  const loaded = (count) => ({ action: 'events.loaded', actorType: 'system', detail: { count } });
  assert.equal(entriesMade({ eventCount: 41075, audit: [loaded(41000), loaded(75)] }), 0);
  assert.equal(entriesMade({ eventCount: 41076, audit: [loaded(41000), loaded(75), { action: 'role.changed', actorType: 'human' }] }), 1);
  assert.equal(entriesMade({ eventCount: 12, audit: [] }), 12, 'a log with no load row: every event counts (asks, never loses)');
  assert.equal(entriesMade({ eventCount: 0, audit: [] }), 0);
  assert.equal(entriesMade({ eventCount: 5, audit: [loaded(9)] }), 0, 'never below zero');
  assert.equal(entriesMade({ eventCount: 7, audit: [{ action: 'events.loaded', actorType: 'system', detail: null }] }), 7, 'a load row with no count takes nothing off');
});
