// Public health operations (module public-health, area E3): the three measures recomputed from a
// hand-built event log (hand-checked numbers), the session report and the temperature reading through
// the module's commands (double tap, undo, refusals, attack tests), an agent's write waiting for a
// person, people-only commands refused for an agent, the guide and its switch, and the synthetic
// history. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { deriveStock, stockCatalogue } from '../../web/app/core/stock.js';
import { ALL_ROLES } from '../../web/app/core/kit.js';
import * as pack from '../../web/app/modules/public-health/commands.js';
import { derivePublicHealth, sessionsHeld, openVialWastage, excursionTime, guideSuggestions, guideOn } from '../../web/app/modules/public-health/logic.js';

const OFFSET = -240;
const MIN = 60e3;
const DAY = 864e5;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * MIN).toISOString();
const ev = (type, subject, atIso, data = null, actorRole = 'outreach-worker') => ({ type, subject, actorRole, at: atIso, data });

// ---- a small programme, built by hand ----
// S1 Mon 2 Nov fixed 08:30: held. MR 3 vials (30 doses) 24 given; Penta 20 vials (20 doses) 20 given.
// S2 Tue 3 Nov outreach North 09:00: not held, "Vehicle not available".
// S3 Wed 4 Nov fixed 08:30: held. OPV 2 vials (40 doses) 25 given. Reported, undone, reported again (same).
// S4 Thu 5 Nov outreach Hill 09:00: cancelled by the manager on 1 Nov, "Weather or access".
// S5 Thu 5 Nov fixed 08:30: nothing recorded.
// S6 Mon 9 Nov fixed (after the period): left out.
// Doses in opened vials 30 + 20 + 40 = 90, given 24 + 20 + 25 = 69, wasted 21: 21/90.
// Readings fridge-1: 2 Nov 08:00 5.0; 2 Nov 16:00 9.5 (out); 3 Nov 08:00 10.1; 3 Nov 10:00 6.0 (back: 18 h);
//   4 Nov 08:00 1.0 (cold) ; 4 Nov 12:00 4.0 (back: 4 h). fridge-2: 5 Nov 16:00 8.6 (still open).
function handLog() {
  const E = [];
  const plan = (id, service, date, start) => E.push(ev('session.planned', id, '2026-10-20T12:00:00.000Z',
    { sessionType: 'immunisation', service, placeId: 'dept-primary-care', date, start, minutes: 240, capacity: 30, runByRole: 'outreach-worker', released: true }, 'immunisation-manager'));
  plan('ses-00001', 'fixed', '2026-11-02', '08:30');
  plan('ses-00002', 'point-north', '2026-11-03', '09:00');
  plan('ses-00003', 'fixed', '2026-11-04', '08:30');
  plan('ses-00004', 'point-hill', '2026-11-05', '09:00');
  plan('ses-00005', 'fixed', '2026-11-05', '08:30');
  plan('ses-00006', 'fixed', '2026-11-09', '08:30');
  E.push(ev('session.cancelled', 'ses-00004', '2026-11-01T12:00:00.000Z', { reason: 'Weather or access' }, 'immunisation-manager'));
  E.push(ev('publichealth.session-reported', 'ses-00001', at('2026-11-02', '13:00'), { outcome: 'held', lines: [{ itemId: 'vac-mr', vialsOpened: 3, dosesGiven: 24 }, { itemId: 'vac-penta', vialsOpened: 20, dosesGiven: 20 }] }));
  E.push(ev('publichealth.session-reported', 'ses-00002', at('2026-11-03', '10:00'), { outcome: 'not-held', reason: 'Vehicle not available' }));
  E.push(ev('publichealth.session-reported', 'ses-00003', at('2026-11-04', '13:00'), { outcome: 'held', lines: [{ itemId: 'vac-opv', vialsOpened: 2, dosesGiven: 35 }] }));
  E.push(ev('publichealth.report-undone', 'ses-00003', at('2026-11-04', '13:05'), { reason: 'Recorded by mistake' }));
  E.push(ev('publichealth.session-reported', 'ses-00003', at('2026-11-04', '13:06'), { outcome: 'held', lines: [{ itemId: 'vac-opv', vialsOpened: 2, dosesGiven: 25 }] }));
  const read = (dev, date, hh, c) => E.push(ev('publichealth.temperature-recorded', dev, at(date, hh), { celsius: c }));
  read('fridge-1', '2026-11-02', '08:00', 5.0); read('fridge-1', '2026-11-02', '16:00', 9.5); read('fridge-1', '2026-11-03', '08:00', 10.1); read('fridge-1', '2026-11-03', '10:00', 6.0);
  read('fridge-1', '2026-11-04', '08:00', 1.0); read('fridge-1', '2026-11-04', '12:00', 4.0); read('fridge-2', '2026-11-05', '16:00', 8.6);
  // A slip undone: never counted.
  read('fridge-2', '2026-11-04', '16:00', 45); E.push(ev('publichealth.reading-undone', 'fridge-2', at('2026-11-04', '16:01'), { readingAt: at('2026-11-04', '16:00') }));
  return E.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
}
const view = (events) => derivePublicHealth(events, { pack, offsetMinutes: OFFSET });
const P = { since: '2026-11-01T00:00:00.000Z', until: '2026-11-07T00:00:00.000Z' };

test('the three measures, recomputed from a hand-built log, with hand-checked numbers', () => {
  const v = view(handLog());
  // 1. Sessions held: S1, S3 held; S2 not held, S4 cancelled (not held), S5 nothing; S6 after the period. 2 of 5.
  assert.deepEqual(sessionsHeld(v, P), { value: 2 / 5, numerator: 2, denominator: 5, notHeld: 2, noReport: 1, byReason: { 'Vehicle not available': 1, 'Weather or access': 1 } });
  // 2. Open vial wastage: the undone report (35 given) is replaced by the second (25 given). 21 of 90.
  const w = openVialWastage(v, P);
  assert.deepEqual([w.numerator, w.denominator, w.sessions, w.noCounts], [21, 90, 2, 0]);
  assert.equal(w.value, 21 / 90);
  assert.equal(openVialWastage(v, { ...P, itemId: 'vac-mr' }).value, 6 / 30);
  assert.equal(openVialWastage(v, { ...P, itemId: 'vac-penta' }).value, 0);
  // 3. Excursion time: fridge-1 18 h (warm) + 4 h (cold) = 22 h, longest 18; fridge-2 still open; the 45 °C slip was undone.
  const x = excursionTime(v, P);
  assert.deepEqual([x.value, x.n, x.longest, x.open], [22, 2, 18, 1]);
  assert.deepEqual(x.byDevice, { 'fridge-1': 22 });
  // A period that ends before the excursions ended counts nothing.
  assert.equal(excursionTime(v, { since: P.since, until: at('2026-11-03', '09:00') }).value, null);
});

test('the guide: out of range, no recent reading, nothing recorded; each with its basis', () => {
  const v = view(handLog());
  const s = guideSuggestions(v, { now: at('2026-11-06', '10:00') });
  const rules = s.map((x) => `${x.rule}:${x.deviceId || x.sessionId}`).sort();
  // fridge-2 reads 8.6 (out of range); fridge-1 last read 4 Nov 12:00 (no reading for over 12 h); fridge-2 last 5 Nov 16:00 (18 h); S5 ended 5 Nov 12:30 (21.5 h, under 24 h: not yet).
  assert.deepEqual(rules, ['no-reading:fridge-1', 'no-reading:fridge-2', 'out-of-range:fridge-2']);
  assert.ok(s.every((x) => x.why.length > 20));
  const later = guideSuggestions(v, { now: at('2026-11-06', '18:00') }); // 29.5 h after S5 ended
  assert.ok(later.some((x) => x.rule === 'no-report' && x.sessionId === 'ses-00005'));
  assert.equal(guideOn([]), true);
  assert.equal(guideOn([ev('publichealth.guide-set', 'publichealth-guide', P.since, { on: false })]), false);
});

// A site with the example hospital's places and no module history; two sessions today.
const TODAY = '2026-11-10';
async function site({ end = at(TODAY, '14:00') } = {}) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules: false });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  const plan = (service, date, start) => run('ospeli_slots_session_plan', { sessionType: 'immunisation', service, placeId: 'dept-primary-care', date, start, minutes: 240, capacity: 30, runByRole: 'outreach-worker' }, 'immunisation-manager');
  const s1 = (await plan('fixed', TODAY, '08:30')).sessionId;
  const s2 = (await plan('point-hill', TODAY, '09:00')).sessionId;
  const s3 = (await plan('fixed', '2026-11-12', '08:30')).sessionId;
  const today = async (role = 'outreach-worker') => run('ospeli_publichealth_today', {}, role);
  return { core, run, s1, s2, s3, today, advance: (m) => { t += m * MIN; } };
}

test('the outreach worker records a session held: counts, a double tap writes once, Undo, record again', async () => {
  const { core, run, s1, today, advance } = await site();
  let t = await today();
  out('ospeli_publichealth_today', t);
  assert.deepEqual(t.sessions.map((s) => [s.sessionId, s.mayReport, s.outcome]), [[s1, true, null], [t.sessions[1].sessionId, true, null]]);
  const input = { sessionId: s1, outcome: 'held', lines: [{ itemId: 'vac-mr', vialsOpened: 3, dosesGiven: 24 }, { itemId: 'vac-opv', vialsOpened: 1, dosesGiven: 18 }] };
  const n = await core.eventCount();
  await run('ospeli_publichealth_session_report', input, 'outreach-worker');
  await run('ospeli_publichealth_session_report', input, 'outreach-worker'); // a double tap
  assert.equal(await core.eventCount(), n + 1, 'one report written');
  t = await today();
  const s = t.sessions.find((x) => x.sessionId === s1);
  assert.equal(s.outcome, 'held');
  assert.deepEqual([s.report.dosesGiven, s.report.dosesInVials, s.mayReport], [42, 50, false]);
  assert.ok(s.undo, 'Undo is offered');
  // A different report is refused until the first is undone.
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'not-held', reason: 'Other' }, 'outreach-worker'), code('conflict'));
  await run('ospeli_publichealth_undo', { sessionId: s1 }, 'outreach-worker');
  await run('ospeli_publichealth_undo', { sessionId: s1 }, 'outreach-worker'); // a double tap: nothing more
  t = await today();
  assert.deepEqual([t.sessions[0].outcome, t.sessions[0].mayReport, t.sessions[0].undo], [null, true, null]);
  await run('ospeli_publichealth_session_report', { ...input, lines: [input.lines[0]] }, 'outreach-worker');
  assert.equal((await today()).sessions[0].report.dosesGiven, 24);
  const audit = (await core.auditLog()).filter((x) => x.action.startsWith('publichealth.'));
  assert.deepEqual(audit.map((x) => x.action), ['publichealth.session-reported', 'publichealth.report-undone', 'publichealth.session-reported']);
  assert.ok(audit.every((x) => x.actorRole === 'outreach-worker'));
  // Undo only within the window.
  advance(31);
  await assert.rejects(run('ospeli_publichealth_undo', { sessionId: s1 }, 'outreach-worker'), code('conflict'));
  // The review recounts it.
  const r = await run('ospeli_publichealth_review', {}, 'immunisation-manager');
  out('ospeli_publichealth_review', r);
  const k = Object.fromEntries(r.kpis.map((x) => [x.id, x]));
  assert.deepEqual([k['open-vial-wastage'].numerator, k['open-vial-wastage'].denominator], [6, 30]);
  assert.equal(k['sessions-held'].numerator, 1);
});

test('refusals and attacks: wrong role, made-up ids, impossible counts, typed text, unknown fields, a future session', async () => {
  const { core, run, s1, s2, s3 } = await site();
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'not-held', reason: 'Other' }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: 'ses-99999', outcome: 'not-held', reason: 'Other' }, 'outreach-worker'), code('not-found'));
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'held', lines: [{ itemId: 'vac-mr', vialsOpened: 1, dosesGiven: 11 }] }, 'outreach-worker'), code('invalid-input'), 'more doses than in the vials');
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'held' }, 'outreach-worker'), code('invalid-input'), 'held with no line');
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'held', lines: [{ itemId: 'vac-mr', vialsOpened: 1, dosesGiven: 5 }, { itemId: 'vac-mr', vialsOpened: 1, dosesGiven: 5 }] }, 'outreach-worker'), code('invalid-input'), 'a vaccine twice');
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'not-held' }, 'outreach-worker'), code('invalid-input'), 'no reason');
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'not-held', reason: 'Nurse Smith was off sick' }, 'outreach-worker'), code('invalid-input'), 'typed text is not a reason');
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'held', lines: [{ itemId: 'vac-mr', vialsOpened: 1, dosesGiven: 5, childName: 'A' }] }, 'outreach-worker'), code('invalid-input'), 'a field it does not know');
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'held', patient: 'pc-00001', lines: [{ itemId: 'vac-mr', vialsOpened: 1, dosesGiven: 5 }] }, 'outreach-worker'), code('invalid-input'));
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'held', lines: [{ itemId: 'gloves-m', vialsOpened: 1, dosesGiven: 5 }] }, 'outreach-worker'), code('invalid-input'), 'not a vaccine');
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s3, outcome: 'not-held', reason: 'Other' }, 'outreach-worker'), code('conflict'), 'a session on a later day');
  await assert.rejects(run('ospeli_publichealth_temperature_record', { deviceId: 'fridge-9', celsius: 4 }, 'outreach-worker'), code('invalid-input'));
  await assert.rejects(run('ospeli_publichealth_temperature_record', { deviceId: 'fridge-1', celsius: 400 }, 'outreach-worker'), code('invalid-input'));
  await assert.rejects(run('ospeli_publichealth_temperature_record', { deviceId: 'fridge-1', celsius: 4 }, 'porter'), code('forbidden'));
  await assert.rejects(run('ospeli_publichealth_undo', { sessionId: s1, deviceId: 'fridge-1' }, 'outreach-worker'), code('invalid-input'));
  await assert.rejects(run('ospeli_publichealth_undo', { sessionId: s2 }, 'outreach-worker'), code('conflict'), 'nothing to undo');
  await assert.rejects(run('ospeli_publichealth_guide_set', { on: false }, 'outreach-worker'), code('forbidden'));
  assert.equal(await core.eventCount(), n, 'nothing written');
  // A session the manager cancelled cannot be reported.
  const s4 = (await run('ospeli_slots_session_plan', { sessionType: 'immunisation', service: 'point-river', placeId: 'dept-primary-care', date: TODAY, start: '13:00', minutes: 120, capacity: 20, runByRole: 'outreach-worker' }, 'immunisation-manager')).sessionId;
  await run('ospeli_slots_session_change', { sessionId: s4, change: 'cancelled', reason: 'Weather or access' }, 'immunisation-manager');
  await assert.rejects(run('ospeli_publichealth_session_report', { sessionId: s4, outcome: 'not-held', reason: 'Other' }, 'outreach-worker'), code('conflict'));
});

test('temperatures: a reading out of range opens an excursion, the guide flags it, Undo removes a slip, a double tap writes once', async () => {
  const { core, run, today, advance } = await site();
  await run('ospeli_publichealth_temperature_record', { deviceId: 'fridge-1', celsius: 4.46 }, 'outreach-worker');
  const n = await core.eventCount();
  await run('ospeli_publichealth_temperature_record', { deviceId: 'fridge-1', celsius: 4.5 }, 'outreach-worker');
  assert.equal(await core.eventCount(), n, 'the same reading again within two minutes writes nothing');
  let d = (await today()).devices.find((x) => x.deviceId === 'fridge-1');
  assert.deepEqual([d.last.celsius, d.last.inRange], [4.5, true]);
  advance(60);
  await run('ospeli_publichealth_temperature_record', { deviceId: 'fridge-1', celsius: 9.2 }, 'outreach-worker');
  let t = await today();
  d = t.devices.find((x) => x.deviceId === 'fridge-1');
  assert.equal(d.last.inRange, false);
  assert.ok(d.openExcursion);
  assert.ok(t.guide.suggestions.some((s) => s.rule === 'out-of-range' && s.deviceId === 'fridge-1'));
  // A slip: undone, and the excursion goes with it.
  await run('ospeli_publichealth_undo', { deviceId: 'fridge-1' }, 'outreach-worker');
  t = await today();
  d = t.devices.find((x) => x.deviceId === 'fridge-1');
  assert.deepEqual([d.last.celsius, d.openExcursion], [4.5, null]);
  assert.ok(!t.guide.suggestions.some((s) => s.rule === 'out-of-range' && s.deviceId === 'fridge-1'));
  // The older reading is past its undo window.
  await assert.rejects(run('ospeli_publichealth_undo', { deviceId: 'fridge-1' }, 'outreach-worker'), code('conflict'));
});

test('an agent\'s report waits for a person; undo and the guide switch are people only; the guide switches off and nothing else changes', async () => {
  const { core, run, s1, today } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'outreach-bot', role: 'outreach-worker', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'outreach-worker', agent: 'outreach-bot' };
  const n = await core.eventCount();
  const p = await run('ospeli_publichealth_session_report', { sessionId: s1, outcome: 'not-held', reason: 'Vehicle not available' }, bot);
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing recorded');
  assert.equal((await today()).sessions[0].outcome, null);
  // A reading and a session that ran are seen by a person who was there (#316): refused, nothing queued.
  const queued = (await core.proposals()).length;
  await assert.rejects(run('ospeli_publichealth_temperature_record', { deviceId: 'coldbox-1', celsius: 5 }, bot), (e) => code('forbidden')(e) && e.detail?.witness === true);
  await assert.rejects(run('ospeli_publichealth_session_report', { ...commandByName('ospeli_publichealth_session_report').example.input, sessionId: s1, outcome: 'held' }, bot), (e) => code('forbidden')(e) && e.detail?.witness === true);
  assert.equal((await core.proposals()).length, queued, 'nothing queued');
  await assert.rejects(run('ospeli_publichealth_undo', { deviceId: 'coldbox-1' }, bot), (e) => e instanceof CommandError, 'undo is people only');
  await assert.rejects(run('ospeli_publichealth_guide_set', { on: false }, { type: 'agent', role: 'immunisation-manager', agent: 'outreach-bot' }), (e) => e instanceof CommandError);
  await run('ospeli_proposals_accept', { id: p.proposal.id }, 'outreach-worker');
  assert.equal((await today()).sessions[0].outcome, 'not-held');
  const entry = (await core.auditLog()).filter((x) => x.action === 'publichealth.session-reported').at(-1);
  assert.deepEqual([entry.actorType, entry.actorRole], ['human', 'outreach-worker']);
  // The guide: off, then no suggestions; the measures are the same.
  await run('ospeli_publichealth_temperature_record', { deviceId: 'fridge-2', celsius: 12 }, 'immunisation-manager');
  const before = await run('ospeli_publichealth_review', { format: 'short' }, 'immunisation-manager');
  assert.ok(before.guide.suggestions.length > 0);
  await run('ospeli_publichealth_guide_set', { on: false }, 'immunisation-manager');
  await assert.rejects(run('ospeli_publichealth_guide_set', { on: false }, 'immunisation-manager'), code('conflict'));
  const after = await run('ospeli_publichealth_review', { format: 'short' }, 'immunisation-manager');
  assert.deepEqual([after.guide.on, after.guide.suggestions], [false, []]);
  assert.deepEqual(after.kpis, before.kpis);
  assert.deepEqual((await today()).guide.suggestions, []);
});

test('the synthetic history: a month of sessions, reports, readings and vaccine stock that add up', async () => {
  const end = '2026-11-10T18:00:00.000Z';
  const { events } = generateHospital({ end });
  const v = derivePublicHealth(events, { pack, offsetMinutes: OFFSET });
  const p = { since: new Date(Date.parse(end) - 28 * DAY).toISOString(), until: end };
  const h = sessionsHeld(v, p);
  assert.ok(h.denominator > 20 && h.value > 0.7 && h.value < 1, `sessions held ${h.numerator}/${h.denominator}`);
  assert.ok(h.notHeld >= 1);
  const w = openVialWastage(v, p);
  assert.ok(w.value > 0 && w.value < 0.4, `wastage ${w.value}`);
  const x = excursionTime(v, p);
  assert.ok(x.n >= 2, `excursions ${x.n}`);
  for (const s of v.sessions.values()) if (s.report?.outcome === 'held') for (const l of s.report.lines) assert.ok(l.dosesGiven <= l.vialsOpened * pack.STOCK_ITEMS.find((i) => i.id === l.itemId).dosesPerVial);
  const cat = stockCatalogue([pack], ALL_ROLES);
  const stock = deriveStock(events.filter((e) => e.type.startsWith('stock.') && (e.data?.lines || [e.data]).some((l) => String(l?.itemId).startsWith('vac-'))), cat);
  assert.equal(stock.problems, 0, 'vaccine stock never goes below zero');
  // The commands on the full example hospital match their schemas.
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(end) });
  await loadSyntheticHospital(core, { end, modules: true });
  const t = await runCommand(core, 'ospeli_publichealth_today', {}, human('outreach-worker'));
  out('ospeli_publichealth_today', t);
  assert.ok(t.sessions.length >= 1, 'a session today');
  out('ospeli_publichealth_review', await runCommand(core, 'ospeli_publichealth_review', {}, human('immunisation-manager')));
  const lv = await runCommand(core, 'ospeli_stock_levels', { category: 'vaccines' }, human('immunisation-manager'));
  assert.equal(lv.levels.length, pack.STOCK_ITEMS.length);
});

// Critic point 3 on ospeli/ospeli#270: "Sessions held as planned" leaves out a session still running at
// `until` (shown beside it, as area E2's measure does), and the waiting list on Today, the guide's
// "nothing recorded" rule and the measures use one look-back, stated in the rule's words.
test('sessions held as planned leaves out a session still running, and one look-back serves the list, the guide and the measure', async () => {
  const { sessionsRunning, LOOK_BACK_DAYS, GUIDE_RULES } = await import('../../web/app/modules/public-health/logic.js');
  // S7 Fri 6 Nov fixed 18:00 to 22:00 site time: still running at P.until (6 Nov 20:00 site time), nothing recorded.
  const E = handLog();
  E.push(ev('session.planned', 'ses-00007', '2026-10-20T12:00:00.000Z',
    { sessionType: 'immunisation', service: 'fixed', placeId: 'dept-primary-care', date: '2026-11-06', start: '18:00', minutes: 240, capacity: 30, runByRole: 'outreach-worker', released: true }, 'immunisation-manager'));
  const v = view(E);
  const h = sessionsHeld(v, P);
  assert.deepEqual([h.numerator, h.denominator, h.noReport], [2, 5, 1], 'S7 is not counted as planned and not held while it runs');
  assert.equal(sessionsRunning(v, P), 1, 'S7 is counted beside the measure');
  // Once it has ended with nothing recorded, it counts as not held.
  const after = { since: P.since, until: '2026-11-07T03:00:00.000Z' };
  assert.deepEqual([sessionsHeld(v, after).denominator, sessionsHeld(v, after).noReport, sessionsRunning(v, after)], [6, 2, 0]);

  // One look-back: a session 26 days before today with nothing recorded is on Today's list, in the
  // guide, and in the review's measure; the rule's words name the look-back.
  assert.equal(LOOK_BACK_DAYS, 28);
  assert.match(GUIDE_RULES.find((r) => r.id === 'no-report').when, /last 28 days/);
  const { run, today } = await site();
  const old = (await run('ospeli_slots_session_plan', { sessionType: 'immunisation', service: 'point-river', placeId: 'dept-primary-care', date: '2026-10-15', start: '09:00', minutes: 240, capacity: 30, runByRole: 'outreach-worker' }, 'immunisation-manager')).sessionId;
  const t = await today();
  assert.ok(t.waiting.some((s) => s.sessionId === old), 'the old session is on the list to record');
  assert.ok(t.guide.suggestions.some((s) => s.rule === 'no-report' && s.sessionId === old), 'the guide asks for it');
  const r = await run('ospeli_publichealth_review', {}, 'immunisation-manager');
  assert.equal(r.period.days, LOOK_BACK_DAYS);
  assert.ok(r.kpis.find((k) => k.id === 'sessions-held').beside.nothingRecorded >= 1, 'the measure counts it');
  // Today's two sessions (08:30 and 09:00 to 13:00 at 14:00) have ended; none is running.
  assert.equal(r.kpis.find((k) => k.id === 'sessions-held').beside.running, 0);
});

// Merge with main of 5 Dec (ospeli/ospeli#270): community care's rounds (E2) also plan sessions on the
// shared slot object, numbered from ses-07001. Two seeds planning the same session id fold two histories
// into one record, so every session id in the synthetic history is planned once.
test('the synthetic history plans each session id once, across every module that plans sessions', () => {
  const { events } = generateHospital({ end: '2026-11-10T14:00:00.000Z' });
  const seen = new Map();
  for (const e of events.filter((x) => x.type === 'session.planned')) seen.set(e.subject, (seen.get(e.subject) || 0) + 1);
  assert.deepEqual([...seen].filter(([, n]) => n > 1).map(([id]) => id), [], 'session ids planned twice');
  assert.ok(events.some((e) => e.type === 'session.planned' && e.data?.sessionType === 'immunisation'), 'immunisation sessions are planned');
});
