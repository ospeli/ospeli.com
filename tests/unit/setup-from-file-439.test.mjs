// ospeli/ospeli#439: a new phone takes its set-up from another phone's weekly file, with no typing,
// and its own weekly file is then accepted on the first phone. Nothing personal moves: the set-up read
// from the file holds only site, clinic and opening-hour names, days and times.
// Synthetic phones; made-up site and clinic names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';
import { setupFromFile } from '../../web/app/core/setup-file.js';
import { setupProblem } from '../../web/app/core/clinic-pool.js';

const lead = { type: 'human', role: 'outpatient-manager' };
async function phone(answers, offsetMinutes = 0) {
  const t = Date.parse('2026-11-10T07:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  if (answers) await writeOwnSetup(core, answers, { offsetMinutes, run: (name, input = {}) => runCommand(core, name, input, lead) });
  return core;
}
const OWN = { ...ownDefaults(), sites: ['Hilltop', 'Lakeside', 'Riverbank'], days: [1, 2, 3, 4, 5, 6], opens: '07:30', closes: '17:00',
  clinics: ['Foot care', 'General medicine', 'Wound dressing', 'Eye'], waitLimit: 45,
  clinicTimes: { 'Wound dressing': { days: [2, 4], from: '13:00', to: '16:00', sites: [1, 2] }, Eye: { days: [1, 2, 3, 4, 5, 6], from: '07:30', to: '17:00', sites: [0] } } };

test('#439 done_when 1: the set-up read from a weekly file builds the same places, and the new phone\'s weekly file is accepted', async () => {
  const one = await phone(OWN, -240);
  const { file } = await weekFileFrom(one, lead);
  const got = setupFromFile(JSON.stringify(file));
  assert.equal(got.error, undefined, got.error);
  assert.deepEqual(got.answers.sites, OWN.sites);
  assert.deepEqual(got.answers.clinics, OWN.clinics);
  assert.equal(got.offsetMinutes, -240);
  assert.deepEqual(got.answers.clinicTimes['Wound dressing'], { days: [2, 4], from: '13:00', to: '16:00', sites: [1, 2] });
  const two = await phone({ ...got.answers }, got.offsetMinutes);
  assert.equal(setupProblem(file.clinic.setup, await two.listEntities()), null);
  await walkInAt(two, 'dept-own-1-consulting'); // a tap of its own, so its file carries clinic taps
  const back = (await weekFileFrom(two, lead)).file;
  const r = await addWeekFile(one, JSON.stringify(back), lead);
  assert.equal(r.ok, true, r.words);
  assert.ok(r.clinic?.events > 0, r.words);
});

test('#439 done_when 1: the defaults round-trip too (example clinic names, one pattern)', async () => {
  const one = await phone(ownDefaults());
  const got = setupFromFile(JSON.stringify((await weekFileFrom(one, lead)).file));
  assert.equal(got.error, undefined, got.error);
  assert.deepEqual(got.answers.sites, ['Main site', 'Second site']);
});

test('#439 done_when 3: nothing personal or tap-shaped is read; only names, days and times', async () => {
  const one = await phone(OWN);
  const got = setupFromFile(JSON.stringify((await weekFileFrom(one, lead)).file));
  const keys = new Set(Object.keys(got.answers));
  for (const k of keys) assert.ok(['sites', 'days', 'opens', 'closes', 'clinics', 'waitLimit', 'clinicTimes'].includes(k), k);
  for (const t of Object.values(got.answers.clinicTimes || {})) assert.deepEqual(Object.keys(t).sort(), ['days', 'from', 'sites', 'to']);
  assert.equal(got.answers.waitLimit, null, 'the limit is not carried: the person picks it');
});

test('#439: a file from the example data, or not a weekly file, is refused in plain words', async () => {
  const ex = await phone(null);
  const r1 = setupFromFile(JSON.stringify((await weekFileFrom(ex, lead)).file));
  assert.match(r1.error, /no set-up of its own|Set up your own clinic/);
  assert.equal(setupFromFile('not json').error, 'This is not an Ospeli weekly file.');
  assert.equal(setupFromFile('{"format":"ospeli-week","version":1}').error.length > 0, true);
});

// done_when 2: a phone set up with "Lake side" adds one walk-in, then corrects the site name to
// "Lakeside" without running set-up again; its weekly file is then accepted on the manager's phone and
// the walk-in counts at Lakeside in the monthly report.
import { renameOwnSites } from '../../web/app/core/setup-file.js';
import { monthReportData } from '../../web/app/modules/monthly-report.js';
async function walkInAt(core, placeId) {
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  const clinic = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.placeId === placeId);
  const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: clinic.service, source: 'walk-in' });
  const apt = (await as('booking-clerk')('ospeli_slots_book', { sessionId: clinic.sessionId, slotTime: clinic.start || '08:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
  for (const step of ['arrived', 'called', 'finished']) await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: apt, step });
  return apt;
}
test('#439 done_when 2: "Lake side" corrected to "Lakeside" keeps the walk-in; the file is then accepted and the walk-in counts at Lakeside', async () => {
  const names = ['Hilltop', 'Lakeside'];
  const manager = await phone({ ...ownDefaults(), sites: names });
  const slip = await phone({ ...ownDefaults(), sites: ['Hilltop', 'Lake side'] });
  await walkInAt(slip, 'dept-own-2-consulting');
  const before = await addWeekFile(manager, JSON.stringify((await weekFileFrom(slip, lead)).file), lead);
  assert.equal(before.ok, false, 'refused before the correction');
  assert.match(before.words, /Lake side/);
  const eventsBefore = (await slip.events()).length;
  const r = await renameOwnSites(slip, ['Hilltop', 'Lakeside'], 'outpatient-manager');
  assert.equal(r.error, undefined, r.error);
  assert.equal((await slip.events()).length, eventsBefore, 'no tap removed or added');
  const after = await addWeekFile(manager, JSON.stringify((await weekFileFrom(slip, lead)).file), lead);
  assert.equal(after.ok, true, after.words);
  assert.ok(after.clinic?.events > 0, after.words);
  const report = monthReportData(await manager.events(), { month: '2026-11', entities: await manager.listEntities(), now: '2026-11-10T12:00:00.000Z' });
  const lake = report.sites.find((s) => s.name === 'Lakeside');
  assert.ok(lake, 'Lakeside is in the report');
  assert.equal(lake.seen, 1, 'the walk-in counts at Lakeside');
  assert.equal(report.sites.find((s) => s.name === 'Hilltop').seen, 0);
  // On the corrected phone too, and the set-up says the new names.
  const own = await slip.getMeta('own-site', null);
  assert.deepEqual(own.sites, names); assert.equal(own.name, 'Hilltop and Lakeside');
});
test('#439 done_when 2: a correction that adds or removes a site, repeats a name or looks like a person\'s name is refused; nothing changes', async () => {
  const p = await phone({ ...ownDefaults(), sites: ['Hilltop', 'Lake side'] });
  const was = JSON.stringify(await p.listEntities());
  assert.match((await renameOwnSites(p, ['Hilltop'], 'outpatient-manager')).error, /same number of sites/);
  assert.match((await renameOwnSites(p, ['Hilltop', 'Hilltop'], 'outpatient-manager')).error, /same name/);
  assert.match((await renameOwnSites(p, ['Hilltop', 'Lake side'], 'outpatient-manager')).error, /same as before/);
  assert.match((await renameOwnSites(p, ['Hilltop', 'Dr Smith'], 'outpatient-manager')).error, /^Names not changed\./);
  assert.equal(JSON.stringify(await p.listEntities()), was);
  const ex = await phone(null);
  assert.match((await renameOwnSites(ex, ['A', 'B'], 'outpatient-manager')).error, /no set-up of its own/);
});
