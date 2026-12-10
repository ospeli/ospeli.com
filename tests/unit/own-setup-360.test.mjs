// Pilot pack P23 (ospeli/ospeli#360): a clinic's own setup (core/own-setup.js), run without a
// screen. The defaults, the plain-word refusals, the places, the weekly pattern in opening hours,
// and the long-wait limit fed to the clinic queue (P9). Made-up names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, ownProblem, ownName, ownEntities, ownTemplates, ownPlanDates, writeOwnSetup, P9_DEFAULT, OWN_CLINICS, ownServices, OWN_PLAN_DAYS } from '../../web/app/core/own-setup.js';
import { siteShape } from '../../web/app/core/example-site.js';
import { WAIT_LIMIT_MINUTES } from '../../web/app/modules/clinics/logic.js';

const NOW = '2026-11-10T14:00:00.000Z'; // a Tuesday
const open = () => Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
const asManager = (core) => (name, input) => runCommand(core, name, input, { type: 'human', role: 'outpatient-manager' });

test('the defaults: 2 sites, Monday to Friday 08:00 to 16:00, a few common clinics, the long-wait prompt Off (#394); nothing to fix', () => {
  const d = ownDefaults();
  assert.deepEqual(d.sites, ['Main site', 'Second site']);
  assert.deepEqual([d.days, d.opens, d.closes, d.waitLimit], [[1, 2, 3, 4, 5], '08:00', '16:00', null]);
  assert.ok(d.clinics.length >= 2 && d.clinics.every((c) => OWN_CLINICS.some((x) => x.name === c)), 'the clinics are names (#360), the example\'s by default');
  assert.equal(ownProblem(d), null);
  assert.equal(P9_DEFAULT, WAIT_LIMIT_MINUTES, 'the clinic queue\'s own default');
  assert.notStrictEqual(ownDefaults().sites, ownDefaults().sites, 'a fresh copy each time');
});

test('a bad answer is refused in plain words, step by step', () => {
  const d = ownDefaults();
  assert.equal(ownProblem({ ...d, sites: ['Hilltop', '  '] }, 'sites'), 'Give every site a name, or remove it.');
  assert.equal(ownProblem({ ...d, sites: ['Hilltop', 'hilltop'] }, 'sites'), 'Two sites have the same name. Give each its own.');
  assert.equal(ownProblem({ ...d, days: [] }, 'sites'), null, 'a later step is not checked yet');
  assert.equal(ownProblem({ ...d, days: [] }, 'hours'), 'Choose at least one day you are open.');
  assert.equal(ownProblem({ ...d, opens: '10:00', closes: '09:00' }, 'hours'), 'Closing time must be after opening time.');
  assert.equal(ownProblem({ ...d, opens: '10:00', closes: '10:15' }, 'hours'), 'Open for at least 30 minutes.');
  assert.equal(ownProblem({ ...d, clinics: [] }, 'clinics'), 'Choose at least one clinic.');
  assert.equal(ownProblem({ ...d, clinics: ['Skin clinic', ' '] }, 'clinics'), 'Give every clinic a name, or remove it.');
  assert.equal(ownProblem({ ...d, clinics: ['Skin clinic', 'skin clinic'] }, 'clinics'), 'Two clinics have the same name. Give each its own.');
  assert.equal(ownProblem({ ...d, clinics: Array.from({ length: 9 }, (_, i) => `Clinic ${i}`) }, 'clinics'), 'At most 8 clinics.');
  assert.equal(ownProblem({ ...d, waitLimit: 2 }), 'Choose when to check in with someone waiting.');
});

test('the places and the weekly pattern: each chosen clinic at each site on each open day, in opening hours', () => {
  const d = { ...ownDefaults(), sites: [' Hilltop ', 'Lakeside', 'Bridge Street'], days: [6, 1], opens: '09:00', closes: '13:30', clinics: ['Eye clinic'] };
  assert.equal(ownName(d.sites), 'Hilltop, Lakeside and Bridge Street');
  const ents = ownEntities(d);
  assert.deepEqual(ents.filter((e) => e.type === 'site').map((e) => [e.name, e.hospital, e.opens, e.closes, e.openDays]),
    ['Hilltop', 'Lakeside', 'Bridge Street'].map((n) => [n, 'Hilltop, Lakeside and Bridge Street', '09:00', '13:30', [1, 6]]));
  assert.deepEqual(ents.filter((e) => e.clinicServices).map((e) => e.clinicServices), [['eye'], ['eye'], ['eye']]);
  const t = ownTemplates(d);
  assert.equal(t.length, 3 * 1 * 2);
  assert.ok(t.every((x) => x.start === '09:00' && x.minutes === 270 && x.service === 'eye'));
  // Eight weeks ahead (#360: the queue is never empty from the second week).
  assert.equal(OWN_PLAN_DAYS, 56);
  assert.deepEqual(ownPlanDates(NOW, 0, 2), ['2026-11-10', '2026-11-17', '2026-11-24', '2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29'], 'Tuesday: today, then 7 more');
  assert.deepEqual(ownPlanDates(NOW, 0, 1)[0], '2026-11-16', 'Monday: from next week');
  assert.equal(ownPlanDates(NOW, 0, 1).length, 8);
});

test('written on a phone: the clinic queue has today\'s clinics in opening hours and uses the limit set here; the site is shaped like a polyclinic', async () => {
  const core = await open();
  const { sessions } = await writeOwnSetup(core, ownDefaults(), { run: asManager(core) });
  assert.equal(sessions, 2 * 3 * 5 * 8, 'eight weeks of clinics');
  const q = await runCommand(core, 'ospeli_clinics_queue', {}, { type: 'human', role: 'clinic-receptionist' });
  assert.equal(q.waitLimitMinutes, null, 'Off (#394)');
  assert.equal(q.clinics.length, 6, 'today: 3 clinics at each of 2 sites');
  assert.ok(q.clinics.every((c) => c.start === '08:00'));
  assert.equal(await siteShape(core), 'polyclinic');
  assert.equal(await core.getMeta('generator', null), null, 'no example');
  // A reset takes the own setup with the places it described: nothing claims a shape any more.
  const c3 = await open();
  await writeOwnSetup(c3, ownDefaults(), { run: asManager(c3) });
  await c3.reset('outpatient-manager');
  assert.equal(await c3.getMeta('own-site', null), null);
  assert.equal(await siteShape(c3), null);
  // The example's default is written too (#394): the shared log, not the phone, says the limit.
  const core2 = await open();
  await writeOwnSetup(core2, { ...ownDefaults(), waitLimit: P9_DEFAULT }, { run: asManager(core2) });
  assert.deepEqual((await core2.events({ type: 'clinics.wait-limit-set' })).map((e) => e.data), [{ minutes: P9_DEFAULT }]);
  assert.equal((await runCommand(core2, 'ospeli_clinics_queue', {}, { type: 'human', role: 'clinic-receptionist' })).waitLimitMinutes, P9_DEFAULT);
  await assert.rejects(writeOwnSetup(await open(), { ...ownDefaults(), clinics: [] }, { run: asManager(core) }), /Choose at least one clinic/);
});

test('typed clinic names (#360): each its own clinic, named in the site\'s words on the queue, the referral list and the sessions; an example name keeps its example id', async () => {
  assert.deepEqual(ownServices([' Skin  clinic ', 'diabetes CLINIC', 'Child health clinic']),
    [{ id: 'own-1', name: 'Skin clinic' }, { id: 'diabetes', name: 'diabetes CLINIC' }, { id: 'own-3', name: 'Child health clinic' }]);
  const d = { ...ownDefaults(), sites: ['Hilltop'], clinics: ['Skin clinic', 'Child health clinic'] };
  assert.deepEqual(ownEntities(d).filter((e) => e.serviceNames).map((e) => e.serviceNames), [{ 'own-1': 'Skin clinic', 'own-2': 'Child health clinic' }]);
  const core = await open();
  await writeOwnSetup(core, d, { run: asManager(core) });
  const me = { type: 'human', role: 'clinic-receptionist' };
  const q = await runCommand(core, 'ospeli_clinics_queue', {}, me);
  assert.deepEqual(q.clinics.map((c) => c.name).sort(), ['Child health clinic, Consulting rooms (Hilltop)', 'Skin clinic, Consulting rooms (Hilltop)']);
  const later = await runCommand(core, 'ospeli_clinics_queue', { date: '2026-12-29' }, me);
  assert.equal(later.clinics.length, 2, 'seven weeks on: still planned');
  const s = await runCommand(core, 'ospeli_slots_sessions', { sessionType: 'clinic', format: 'short', limit: 5 }, me);
  assert.ok(s.sessions.every((x) => ['Skin clinic', 'Child health clinic'].includes(x.serviceWord)), 'the sessions read names them too');
  const ref = await runCommand(core, 'ospeli_codes_open', { kind: 'outpatient-referral', service: 'own-1', source: 'referral' }, { type: 'human', role: 'booking-clerk' });
  const list = await runCommand(core, 'ospeli_codes_list', { kind: 'outpatient-referral', state: 'open' }, { type: 'human', role: 'booking-clerk' });
  assert.equal(list.codes.find((c) => c.code === ref.code).serviceWord, 'Skin clinic');
});
