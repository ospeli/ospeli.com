// ospeli/ospeli#371: small teams. At a small polyclinic one clinic session or one room is one doctor,
// so a per-session late start, or a "Staff attitude" note that names room 3, measures a person
// (RULES 3).
// done_when (1): a "Staff attitude" note naming a room, a clinic session or a job title asks "This
//   may point to one person. Save anyway?" before saving. It asks, never blocks: sent again with
//   saveAnyway it saves. Nothing is written before the answer.
// done_when (2): the late-start figure ("First patient called N min after the start", the late
//   clinic starts count and the start punctuality measure) can be switched off per site by the
//   manager, people only, and is off by default at Example Polyclinic. Example General Hospital
//   keeps it on.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { clinicMeasures, measureWords, lateStartsOn, LATE_STARTS_SET } from '../../web/app/core/clinic-measures.js';
import { pointsAtOnePersonIn } from '../../web/app/core/kit.js';

const TUE = '2026-11-10T18:00:00.000Z'; // Tuesday 14:00 at the example site: the morning clinics done
const LOG = 'ospeli_experience_complaint_log';
const SUM = 'ospeli_clinics_day_summary';
const SET = 'ospeli_clinics_late_starts_set';
const ASK = /^This may point to one person \("[^"]+"\)\. Save anyway\?/;
const human = (role) => ({ type: 'human', role });
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

async function site(example = 'polyclinic') {
  let t = Date.parse(TUE);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date((t += 1000)) });
  await loadHospital(core, { end: TUE, example, modules: true });
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run };
}
const service = async (core) => (await core.listEntities('department')).find((d) => d.kind === 'consulting-rooms').id;

test('the words that point at one person in a small team: a room, a clinic session, a job title', () => {
  for (const s of ['The doctor in room 3 was rude', 'rude in rm 2', 'Consulting room two, short with us', 'The morning session was dismissive',
    'the 8:30 clinic ignored us', 'The receptionist was short with us', 'the nurse did not look up', 'Dr was abrupt', 'The physio rushed us', 'the pharmacist was rude', 'the afternoon clinic was rude']) {
    assert.ok(pointsAtOnePersonIn(s), `asks: ${s}`);
  }
  for (const s of ['Nobody told us about the delay', 'Kept waiting with no word', 'We felt rushed and not listened to', 'Unhelpful on the phone']) {
    assert.equal(pointsAtOnePersonIn(s), null, `no question: ${s}`);
  }
});

test('done_when (#371) 1: a Staff attitude note naming a room, session or job title asks "This may point to one person. Save anyway?" before saving', async () => {
  const { core, run } = await site();
  const serviceId = await service(core);
  for (const note of ['The doctor in room 3 was rude', 'The morning session was dismissive', 'The receptionist was short with us']) {
    const before = (await core.events()).length;
    const base = { kind: 'complaint', channel: 'in-person', serviceId, theme: 'attitude', note };
    let asked = null;
    await assert.rejects(run(LOG, base, 'clinic-receptionist'), (err) => { asked = err; return err instanceof CommandError && err.code === 'invalid-input' && ASK.test(err.message); }, note);
    assert.equal(asked.detail.confirm, 'saveAnyway');
    assert.equal((await core.events()).length, before, `${note}: nothing written before the answer`);
    // Asks, never blocks: the same input with saveAnyway saves the note as typed.
    const done = await run(LOG, { ...base, saveAnyway: true }, 'clinic-receptionist');
    out(LOG, done);
    assert.equal(done.status, 'done');
    const r = await run('ospeli_experience_record_get', { recordId: done.recordId }, 'patient-liaison');
    assert.equal(r.record.note, note);
  }
  // A Staff attitude note that names no room, session or job title saves at once.
  const plain = await run(LOG, { kind: 'concern', channel: 'in-person', serviceId, theme: 'attitude', note: 'Nobody told us about the delay' }, 'clinic-receptionist');
  assert.equal(plain.status, 'done');
  // Another theme naming a room saves at once: the room is where, not who.
  const where = await run(LOG, { kind: 'concern', channel: 'in-person', serviceId, theme: 'environment', note: 'Room 3 was cold' }, 'clinic-receptionist');
  assert.equal(where.status, 'done');
  // The name check still comes first, and a name is still refused outright.
  await assert.rejects(run(LOG, { kind: 'complaint', channel: 'in-person', serviceId, theme: 'attitude', note: 'Nurse Maria was rude', saveAnyway: true }, 'clinic-receptionist'), /Take out the name/);
});

test('done_when (#371) 2: late-start figures are off by default at Example Polyclinic; the manager switches them per site', async () => {
  const { core, run } = await site();
  const s0 = await run(SUM, {}, 'outpatient-manager');
  out(SUM, s0);
  assert.deepEqual(s0.siteMeasures.sites.map((x) => [x.id, x.lateStartsOn, x.lateStarts, x.lateStartsMaybe]), [['site-central', false, null, null], ['site-riverside', false, null, null]], 'off at both sites');
  assert.equal(s0.siteMeasures.both.lateStarts, null, 'no both-sites figure while a site has it off');
  assert.equal(measureWords(s0.siteMeasures.sites[0]).lateStarts, 'Off');
  const held = s0.clinics.filter((c) => c.state !== 'cancelled');
  assert.ok(held.length >= 2, 'clinics today');
  for (const c of held) {
    assert.equal(c.startFigureOff, true, `${c.name}: start figure off`);
    assert.equal(c.firstCalledMinutes, null); assert.equal(c.firstCalledFromArrivalMinutes, null);
  }
  const k = s0.kpis.find((x) => x.id === 'clinic-start-punctuality');
  assert.equal(k.off, true); assert.equal(k.value, null); assert.equal(k.denominator, 0);
  assert.ok(k.byService.every((b) => b.value == null), 'no per-clinic punctuality either');

  // Manager only, people only.
  for (const role of ['clinic-receptionist', 'clinic-nurse', 'booking-clerk']) {
    await assert.rejects(run(SET, { siteId: 'site-central', on: true }, role), (err) => err instanceof CommandError && err.code === 'forbidden', role);
  }
  await assert.rejects(run(SET, { siteId: 'site-central', on: true }, { type: 'agent', id: 'agent-x', role: 'outpatient-manager' }), CommandError);
  await assert.rejects(run(SET, { siteId: 'site-nowhere', on: true }, 'outpatient-manager'), (err) => err.code === 'not-found');
  await assert.rejects(run(SET, { siteId: 'site-central', on: false }, 'outpatient-manager'), (err) => err.code === 'conflict', 'already off');

  const on = await run(SET, { siteId: 'site-central', on: true }, 'outpatient-manager');
  out(SET, on);
  assert.deepEqual([on.status, on.siteId, on.on], ['done', 'site-central', true]);
  const s1 = await run(SUM, {}, 'outpatient-manager');
  const [central, riverside] = s1.siteMeasures.sites;
  assert.equal(central.lateStartsOn, true); assert.equal(typeof central.lateStarts, 'number');
  assert.equal(riverside.lateStartsOn, false); assert.equal(riverside.lateStarts, null, 'Riverside keeps its own setting');
  const ents = await core.listEntities();
  const siteOfPlace = (id) => { let e = ents.find((x) => x.id === id); while (e && e.type !== 'site') e = ents.find((x) => x.id === e.parentId); return e?.id; };
  for (const c of s1.clinics.filter((x) => x.state !== 'cancelled')) {
    assert.equal(c.startFigureOff === true, siteOfPlace(c.placeId) !== 'site-central', `${c.name}`);
  }
  assert.ok(s1.clinics.some((c) => !c.startFigureOff && c.firstCalledMinutes != null), 'a Central clinic shows its start figure again');
  const k1 = s1.kpis.find((x) => x.id === 'clinic-start-punctuality');
  assert.equal(k1.off, undefined); assert.ok(k1.denominator > 0, 'punctuality counts Central clinics');

  // Off again: the figure goes. The switch is in the log with the role.
  await run(SET, { siteId: 'site-central', on: false }, 'outpatient-manager');
  assert.equal((await run(SUM, {}, 'outpatient-manager')).siteMeasures.sites[0].lateStarts, null);
  const sets = await core.events({ type: LATE_STARTS_SET });
  assert.deepEqual(sets.map((e) => [e.actorRole, e.data.siteId, e.data.on]), [['outpatient-manager', 'site-central', true], ['outpatient-manager', 'site-central', false]]);
});

test('Example General Hospital keeps late-start figures on by default', async () => {
  const { run } = await site('hospital');
  const s = await run(SUM, {}, 'outpatient-manager');
  assert.ok(s.siteMeasures.sites.every((x) => x.lateStartsOn === true && typeof x.lateStarts === 'number'));
  assert.ok(s.clinics.every((c) => !c.startFigureOff));
  assert.notEqual(s.kpis.find((x) => x.id === 'clinic-start-punctuality').off, true);
});

test('the one calculation: a site with the figure off has no late-start count; the last switch wins', () => {
  const ents = [{ id: 'site-a', type: 'site', lateStartFigures: false }, { id: 'site-b', type: 'site' }];
  assert.equal(lateStartsOn([], ents[0]), false, 'the site\'s default');
  assert.equal(lateStartsOn([], ents[1]), true, 'on unless the site says otherwise');
  const evs = [{ type: LATE_STARTS_SET, data: { siteId: 'site-a', on: true } }, { type: LATE_STARTS_SET, data: { siteId: 'site-b', on: false } }];
  assert.equal(lateStartsOn(evs, ents[0]), true);
  assert.equal(lateStartsOn(evs, ents[1]), false);
  const m = clinicMeasures([], { entities: ents });
  assert.equal(m.both.lateStarts, null, 'no both-sites count while a site has it off');
  assert.equal(clinicMeasures([], { entities: [ents[1]] }).both.lateStarts, 0);
});

test('the owner\'s month export says "Off" for late starts at a site with the figure off, and the count once it is on', async () => {
  const { ownerExport } = await import('../../web/app/core/owner-export.js');
  const { core, run } = await site();
  const rows = async () => {
    const res = ownerExport({ events: await core.events(), entities: await core.listEntities(), maps: [], now: core.now(), month: '2026-11' });
    const lines = res.text.replace(/^﻿/, '').split('\r\n').map((l) => l.split(','));
    const head = lines.findIndex((l) => l[0] === 'Site');
    const col = lines[head].indexOf('Late clinic starts');
    return Object.fromEntries(lines.slice(head + 1, head + 4).map((l) => [l[0], [l[col], l[col + 1]]]));
  };
  assert.deepEqual(await rows(), { 'Central site': ['Off', 'Off'], 'Riverside site': ['Off', 'Off'], 'Both sites': ['Off', 'Off'] });
  await run(SET, { siteId: 'site-central', on: true }, 'outpatient-manager');
  const r = await rows();
  assert.match(r['Central site'][0], /^\d+$/, 'Central: the count');
  assert.deepEqual([r['Riverside site'], r['Both sites']], [['Off', 'Off'], ['Off', 'Off']]);
});
