// ospeli/ospeli#401 part 2: in a clinic's own setup (P23, core/own-setup.js) each clinic may have its
// own days, times and sites. Left alone, a clinic keeps the site's open days and hours at every site
// (the #360 default, unchanged). Made-up names only: synthetic data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, ownProblem, ownAnswers, ownEntities, ownTemplates, writeOwnSetup, ownClinicWhen } from '../../web/app/core/own-setup.js';

const NOW = '2026-11-10T13:04:00.000Z'; // a Tuesday, 13:04 at a site on UTC
const open = () => Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
const asManager = (core) => (name, input) => runCommand(core, name, input, { type: 'human', role: 'outpatient-manager' });
const person = (role) => ({ type: 'human', role });
// The eye clinic on Tuesday afternoons at the second site only (sites by their number in the list, from 0).
const EYE = { 'Eye clinic': { days: [2], from: '13:00', to: '16:00', sites: [1] } };
const withEye = () => ({ ...ownDefaults(), clinicTimes: EYE });

test('left alone, every clinic keeps the site\'s open days and hours at every site (#360 default unchanged)', () => {
  const d = ownDefaults();
  assert.equal('clinicTimes' in ownAnswers(d), false, 'nothing extra is kept when nothing was changed');
  const t = ownTemplates(d);
  assert.equal(t.length, 2 * 3 * 5);
  assert.ok(t.every((x) => x.start === '08:00' && x.minutes === 480));
  assert.equal(ownClinicWhen(d, 'Eye clinic'), 'Same as opening hours, at every site');
  // A choice that is the same as the opening hours is the default: kept as nothing.
  const same = { ...d, clinicTimes: { 'Eye clinic': { days: [1, 2, 3, 4, 5], from: '08:00', to: '16:00', sites: [0, 1] } } };
  assert.equal('clinicTimes' in ownAnswers(same), false);
});

test('a clinic\'s own days, times and sites: only there, only then', () => {
  const d = withEye();
  assert.equal(ownProblem(d), null);
  const a = ownAnswers(d);
  assert.deepEqual(a.clinicTimes, EYE);
  assert.deepEqual(ownAnswers(a), a, 'the kept answers read back the same');
  assert.equal(ownClinicWhen(d, 'Eye clinic'), 'Tue, 13:00 to 16:00, Second site');
  const eye = ownTemplates(d).filter((x) => x.service === 'eye');
  assert.deepEqual(eye, [{ placeId: 'dept-own-2-consulting', service: 'eye', weekday: 2, start: '13:00', minutes: 180, slotMinutes: 15 }]);
  assert.equal(ownTemplates(d).filter((x) => x.service !== 'eye').length, 2 * 2 * 5, 'the other clinics as before');
  const rooms = ownEntities(d).filter((e) => e.clinicServices);
  assert.deepEqual(rooms.map((e) => e.clinicServices), [['general-medicine', 'diabetes'], ['general-medicine', 'diabetes', 'eye']], 'the eye clinic is not at the main site');
  // A clinic renamed in a different case still finds its times.
  assert.equal(ownClinicWhen({ ...d, clinics: ['General medicine clinic', 'Diabetes clinic', 'eye clinic'] }, 'eye clinic'), 'Tue, 13:00 to 16:00, Second site');
});

test('a clinic\'s own times are checked in plain words: end after start, inside opening hours, a day and a site', () => {
  const d = ownDefaults();
  const t = (x) => ({ ...d, clinicTimes: { 'Eye clinic': { days: [2], from: '13:00', to: '16:00', sites: [1], ...x } } });
  assert.equal(ownProblem(t({ to: '12:00' }), 'clinics'), 'Eye clinic: the end time must be after the start time.');
  assert.equal(ownProblem(t({ to: '13:00' }), 'clinics'), 'Eye clinic: the end time must be after the start time.');
  assert.equal(ownProblem(t({ to: '13:10' }), 'clinics'), 'Eye clinic: run for at least 15 minutes (one booking).');
  assert.equal(ownProblem(t({ from: '' }), 'clinics'), 'Eye clinic: give the start and end times, for example 13:00 and 16:00.');
  assert.equal(ownProblem(t({ from: '07:00' }), 'clinics'), 'Eye clinic: keep it inside opening hours, 08:00 to 16:00.');
  assert.equal(ownProblem(t({ to: '17:00' }), 'clinics'), 'Eye clinic: keep it inside opening hours, 08:00 to 16:00.');
  assert.equal(ownProblem(t({ days: [] }), 'clinics'), 'Eye clinic: choose at least one day.');
  assert.equal(ownProblem(t({ days: [6] }), 'clinics'), 'Eye clinic: choose days the site is open.');
  assert.equal(ownProblem(t({ sites: [] }), 'clinics'), 'Eye clinic: choose at least one site.');
  assert.equal(ownProblem(t({ sites: [2] }), 'clinics'), 'Eye clinic: choose at least one site.');
  assert.equal(ownProblem(t({ to: '12:00' }), 'hours'), null, 'a later step is not checked yet');
  // A clinic no longer on the list: its old times are not checked or kept.
  assert.equal(ownProblem({ ...t({ to: '12:00' }), clinics: ['Diabetes clinic'] }), null);
  assert.equal('clinicTimes' in ownAnswers({ ...t({}), clinics: ['Diabetes clinic'] }), false);
});

test('written on a phone: on a Wednesday no eye clinic; on a Tuesday only at the second site from 13:00; a call at 13:04 is no late start', async () => {
  const core = await open();
  await writeOwnSetup(core, withEye(), { run: asManager(core) });
  const q = async (date) => (await runCommand(core, 'ospeli_clinics_queue', date ? { date } : {}, person('clinic-receptionist'))).clinics;
  const wed = await q('2026-11-11');
  assert.equal(wed.filter((c) => c.serviceWord === 'Eye clinic').length, 0, 'Wednesday: no eye clinic at either site');
  assert.equal(wed.length, 4);
  const tue = (await q()).filter((c) => c.serviceWord === 'Eye clinic');
  assert.deepEqual(tue.map((c) => [c.siteName, c.start]), [['Second site', '13:00']]);
  // A walk-in into the eye clinic, called in at 13:04: the clinic started on time.
  const code = (await runCommand(core, 'ospeli_codes_open', { kind: 'outpatient-referral', service: 'eye', source: 'walk-in' }, person('booking-clerk'))).code;
  const b = await runCommand(core, 'ospeli_slots_book', { sessionId: tue[0].sessionId, slotTime: '13:15', code, slotType: 'new', bookedFrom: 'walk-in' }, person('booking-clerk'));
  await runCommand(core, 'ospeli_slots_step', { appointmentId: b.appointmentId, step: 'arrived' }, person('clinic-receptionist'));
  await runCommand(core, 'ospeli_slots_step', { appointmentId: b.appointmentId, step: 'called' }, person('clinic-nurse'));
  // #371: a site set up as its own starts with late starts off; this checks the figure, so switch it on.
  await runCommand(core, 'ospeli_clinics_late_starts_set', { on: true }, person('outpatient-manager'));
  const m = (await runCommand(core, 'ospeli_clinics_day_summary', {}, person('outpatient-manager'))).siteMeasures;
  assert.deepEqual(m.sites.map((s) => [s.name, s.lateStarts]), [['Main site', 0], ['Second site', 0]]);
  assert.equal(m.both.lateStarts, 0);
  assert.equal(m.both.sessions, 1, 'the one clinic that ran and called someone is counted');
});
