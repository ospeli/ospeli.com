// ospeli/ospeli#371 (RULES 3: measure flows, never people). At a small polyclinic one session or room
// is one doctor, so:
// (1) a "Staff attitude" feedback note naming a room, a session or a job title asks "This may point to
//     one person. Save anyway?" before it is saved. The person decides: send the same input again with
//     onePerson: true (Save anyway), or change the note (Change it). Nothing is written until then.
// (2) the late-start figure (the clinic day's "First patient called N min after the start", Late clinic
//     starts in the P18 measures and the 4 weeks, the start punctuality measure, the owner's CSV) can be
//     switched off per site by the Outpatient manager, and is Off by default at Example Polyclinic (and
//     at a site set up as its own). Off: nothing about late starts is given, or one plain line
//     "Late starts: off at this site". Example General Hospital keeps it on. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { clinicMeasures, measureWords, LATE_STARTS_SET, LATE_STARTS_OFF, lateStartsOf, lateStartsDefault, LATE_TAP_WORDS } from '../../web/app/core/clinic-measures.js';
import { ownerExport } from '../../web/app/core/owner-export.js';
import { monthReportData } from '../../web/app/modules/monthly-report.js';
import { onePersonIn, ONE_PERSON_ASK } from '../../web/app/modules/feedback/logic.js';

const LOG = 'ospeli_experience_complaint_log';
const SET = 'ospeli_clinics_late_starts_set';
const SUMMARY = 'ospeli_clinics_day_summary';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

async function site({ example = 'polyclinic', end = '2026-11-10T18:00:00.000Z', own = null } = {}) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules: true, example });
  if (own) await own(core);
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run };
}

// ---- (1) the feedback note ----

test('#371 pure: a room, a session or a job title in a note is found; the front desk, a ward or plural staff is not', () => {
  assert.equal(ONE_PERSON_ASK, 'This may point to one person. Save anyway?');
  for (const note of ['Rude in room 3', 'The man in Room B was short with us', 'consulting room 2 shouted', 'The morning session was rushed', 'Felt dismissed in the 9am clinic',
    'The doctor did not listen', 'The nurse was abrupt', 'dr was rude', 'The receptionist ignored us', 'The pharmacist laughed', 'The dentist was rough', 'The GP rushed me', 'the consultant never looked up']) {
    assert.ok(onePersonIn(note), `asks: ${note}`);
  }
  for (const note of ['Felt rushed at the front desk', 'Questions were brushed off', 'Front desk was very busy', 'Staff were kind', 'Nobody explained the wait', 'The doctors were all busy', 'Nurses were rushed off their feet']) {
    assert.equal(onePersonIn(note), null, `no ask: ${note}`);
  }
});

test('done_when (1) #371: a Staff attitude note naming a room, session or job title asks before saving; nothing is written until the person says Save anyway', async () => {
  const { core, run } = await site();
  const { options } = await run('ospeli_experience_themes_get', {}, 'clinic-receptionist');
  const serviceId = options.services[0].id;
  for (const note of ['Rude in room 3', 'The morning session doctor was short with us', 'The nurse was abrupt']) {
    const before = (await core.events({ type: 'feedback.logged' })).length;
    const input = { kind: 'complaint', channel: 'in-person', serviceId, theme: 'attitude', note };
    await assert.rejects(run(LOG, input, 'clinic-receptionist'), (e) => code('invalid-input')(e) && e.message.startsWith('This may point to one person. Save anyway?')
      && e.detail?.confirm === 'onePerson' && e.detail?.field === 'note', note);
    assert.equal((await core.events({ type: 'feedback.logged' })).length, before, `nothing written: ${note}`);
    const r = await run(LOG, { ...input, onePerson: true }, 'clinic-receptionist');
    out(LOG, r);
    assert.equal(r.status, 'done', 'Save anyway saves it');
    const e = (await core.events({ type: 'feedback.logged' })).at(-1);
    assert.equal(e.data.note, note);
  }
});

test('#371: no ask for another theme, a plain attitude note, or a note with no room, session or title', async () => {
  const { run } = await site();
  const { options } = await run('ospeli_experience_themes_get', {}, 'clinic-receptionist');
  const serviceId = options.services[0].id;
  for (const [theme, note] of [['environment', 'Room 3 was cold'], ['waiting', 'The 9am clinic ran late'], ['attitude', 'Felt rushed at the front desk'], ['attitude', 'Questions were brushed off']]) {
    const r = await run(LOG, { kind: 'concern', channel: 'in-person', serviceId, theme, note }, 'clinic-receptionist');
    assert.equal(r.status, 'done', `${theme}: ${note}`);
  }
  // A name is still refused first, Save anyway or not.
  await assert.rejects(run(LOG, { kind: 'complaint', channel: 'in-person', serviceId, theme: 'attitude', note: 'Dr Sarah Jones in room 3', onePerson: true }, 'clinic-receptionist'), code('invalid-input'));
});

// ---- (2) the late-start figure ----

test('#371 pure: the default and the log; clinicMeasures with late starts off gives no late-start figure', () => {
  assert.equal(LATE_STARTS_OFF, 'Late starts: off at this site');
  assert.equal(lateStartsDefault({ generator: { example: 'polyclinic' } }), false, 'Example Polyclinic: off');
  assert.equal(lateStartsDefault({ generator: { example: 'own' } }), false, 'own site: off');
  assert.equal(lateStartsDefault({ ownSite: { shape: 'polyclinic', name: 'Main site' } }), false, 'own site: off');
  assert.equal(lateStartsDefault({ generator: { hospital: 'Example General Hospital' } }), true, 'the example hospital keeps it');
  assert.equal(lateStartsDefault({}), true);
  assert.equal(lateStartsOf([], false), false);
  assert.equal(lateStartsOf([{ type: LATE_STARTS_SET, data: { on: true } }], false), true);
  assert.equal(lateStartsOf([{ type: LATE_STARTS_SET, data: { on: true } }, { type: LATE_STARTS_SET, data: { on: false } }], true), false);
  assert.equal(lateStartsOf([{ type: LATE_STARTS_SET, data: { on: 'yes' } }], false), false, 'a malformed entry is ignored');
  const ev = [
    { type: 'session.planned', subject: 'ses-1', at: '2026-11-10T07:00:00.000Z', actorRole: 'outpatient-manager', data: { sessionType: 'clinic', service: 'general-medicine', placeId: 'room-a', date: '2026-11-10', start: '09:00', minutes: 120, slotMinutes: 15, runByRole: 'clinic-nurse' } },
    { type: 'appointment.booked', subject: 'apt-1', at: '2026-11-10T07:30:00.000Z', actorRole: 'booking-clerk', data: { sessionId: 'ses-1', slotTime: '09:00', code: 'pc-1', slotType: 'new' } },
    { type: 'appointment.arrived', subject: 'apt-1', at: '2026-11-10T08:55:00.000Z', actorRole: 'clinic-receptionist', data: {} },
    { type: 'appointment.called', subject: 'apt-1', at: '2026-11-10T09:40:00.000Z', actorRole: 'clinic-nurse', data: {} },
  ];
  const ents = [{ id: 'site-a', type: 'site', name: 'Site A', utcOffsetMinutes: 0 }, { id: 'room-a', type: 'department', name: 'Room A', parentId: 'site-a' }];
  assert.equal(clinicMeasures(ev, { entities: ents }).both.lateStarts, 1, 'on: counted');
  const off = clinicMeasures(ev, { entities: ents, lateStarts: false });
  for (const x of [off.both, off.bySite['site-a']]) {
    assert.ok(!('lateStarts' in x) && !('lateStartsMaybe' in x), 'off: no late-start figure at all');
    assert.equal(x.seen, 1, 'the other measures stay');
    assert.ok(!('lateStarts' in measureWords(x)), 'and no words for it');
  }
});

const lateKeys = ['firstCalledMinutes', 'firstCalledFromArrivalMinutes', 'nobodyHereAtStart', 'firstCalledAtMost'];
function assertNoLateStarts(s) {
  assert.equal(s.lateStartsOn, false);
  assert.equal(s.lateStartsWords, 'Late starts: off at this site');
  for (const c of s.clinics) for (const k of lateKeys) assert.ok(!(k in c), `clinic ${c.sessionId}: no ${k}`);
  assert.ok(!s.kpis.some((k) => k.id === 'clinic-start-punctuality'), 'no start punctuality measure');
  if (s.siteMeasures) {
    assert.ok(!('lateMarginMinutes' in s.siteMeasures));
    for (const x of [...s.siteMeasures.sites, s.siteMeasures.both].filter(Boolean)) for (const k of ['lateStarts', 'lateStartsMaybe', 'lateMarginMinutes']) assert.ok(!(k in x), `measures: no ${k}`);
    for (const w of s.siteWeeks.weeks) for (const x of [...Object.values(w.bySite), w.both].filter(Boolean)) assert.ok(!('lateStarts' in x) && !('lateStartsMaybe' in x), `week ${w.n}: no late starts`);
  }
  const words = JSON.stringify(s).replace(/Late starts: off at this site/g, '');
  assert.doesNotMatch(words, /late start|after the start|started on time|punctual/i, 'says nothing else about late starts');
}

test('done_when (2) #371: Example Polyclinic starts with late starts Off; the day summary says nothing about them', async () => {
  const { run } = await site();
  for (const format of ['full', 'short']) {
    const s = await run(SUMMARY, format === 'short' ? { format } : {}, 'outpatient-manager');
    out(SUMMARY, s);
    assertNoLateStarts(s);
  }
  // Yesterday too (a whole day of clinics held).
  const s = await run(SUMMARY, { date: '2026-11-09' }, 'outpatient-manager');
  assert.ok(s.clinics.length > 0);
  assertNoLateStarts(s);
});

test('done_when (2) #371: the Outpatient manager switches late starts on and off; the choice is in the log with the role and time', async () => {
  const { core, run } = await site();
  await assert.rejects(run(SET, { on: false }, 'outpatient-manager'), code('conflict'), 'already off');
  const r = await run(SET, { on: true }, 'outpatient-manager');
  out(SET, r);
  assert.deepEqual([r.status, r.on], ['done', true]);
  const e = (await core.events({ type: LATE_STARTS_SET })).at(-1);
  assert.deepEqual([e.actorRole, e.data], ['outpatient-manager', { on: true }]);
  assert.ok(e.at);
  const s = await run(SUMMARY, { date: '2026-11-09' }, 'outpatient-manager');
  out(SUMMARY, s);
  assert.equal(s.lateStartsOn, true);
  assert.ok(s.clinics.some((c) => c.firstCalledMinutes != null), 'the start figure is back');
  assert.ok(s.kpis.some((k) => k.id === 'clinic-start-punctuality'));
  assert.ok(s.siteMeasures.sites.every((x) => Number.isInteger(x.lateStarts)));
  await run(SET, { on: false }, 'outpatient-manager');
  assertNoLateStarts(await run(SUMMARY, { date: '2026-11-09' }, 'outpatient-manager'));
});

test('attack #371: only the Outpatient manager, never an agent; junk refused, nothing written', async () => {
  const { core, run } = await site();
  for (const role of ['clinic-receptionist', 'clinic-nurse', 'booking-clerk', 'ops-manager']) await assert.rejects(run(SET, { on: true }, role), code('forbidden'), role);
  await assert.rejects(run(SET, { on: true }, { type: 'agent', role: 'outpatient-manager', agent: 'clinic-bot' }), (e) => e instanceof CommandError);
  for (const input of [{}, { on: 'true' }, { on: 1 }, { on: null }, { on: true, extra: 1 }]) await assert.rejects(run(SET, input, 'outpatient-manager'), code('invalid-input'), JSON.stringify(input));
  assert.equal((await core.events({ type: LATE_STARTS_SET })).length, 0, 'nothing written');
});

test('#371: Example General Hospital keeps late starts on; a site set up as its own starts Off', async () => {
  const h = await site({ example: 'hospital' });
  const s = await h.run(SUMMARY, {}, 'outpatient-manager');
  assert.equal(s.lateStartsOn, true);
  assert.ok(s.kpis.some((k) => k.id === 'clinic-start-punctuality'));
  const own = await site({ example: 'hospital', own: (c) => c.setMeta('own-site', { shape: 'polyclinic', name: 'Main site' }) });
  assertNoLateStarts(await own.run(SUMMARY, {}, 'outpatient-manager'));
});

test('done_when (2) #371: the owner CSV and the monthly report say nothing about late starts while Off; on, the CSV has them', async () => {
  const { core, run } = await site({ end: '2026-12-03T14:20:00.000Z' });
  const read = async () => { const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps', null)]); return { events, entities, maps: maps?.maps || [] }; };
  let x = await read();
  const off = ownerExport({ ...x, now: core.now(), lateStarts: lateStartsOf(x.events, false) });
  // "later" in the walk chart's verdict words (#367: "...to read the later walks against"), which the CSV
  // carries since #403, is not about late starts, nor is the late-tap note (#490: a desk's Arrived tap,
  // a clinic-wide caveat, never a person); every other "late" still fails.
  assert.doesNotMatch(off.text.replace('Late starts: off at this site', '').replace(LATE_TAP_WORDS, '').replace(/\blater\b/gi, ''), /late/i, 'the CSV says nothing else about late starts');
  assert.match(off.text, /Late starts: off at this site/);
  const report = monthReportData(x.events, { month: '2026-11', entities: x.entities, maps: x.maps, now: core.now() });
  assert.doesNotMatch(JSON.stringify(report), /late ?start/i, 'the monthly report has no late-start figure');
  await run(SET, { on: true }, 'outpatient-manager');
  x = await read();
  const on = ownerExport({ ...x, now: core.now(), lateStarts: lateStartsOf(x.events, false) });
  assert.match(on.text, /Late clinic starts/);
  assert.doesNotMatch(on.text, /Late starts: off at this site/);
});
