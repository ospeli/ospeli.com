// Emergency department flow (module ed, area A2): the five measures recomputed from a hand-built
// event log (hand-checked numbers), the stage order through the shared patient code, its own
// commands without the screen, refusals and attack tests, an agent's write waiting for a person,
// people-only writes refused to an agent, the three guide rules and their one switch, and the
// synthetic history replaying cleanly. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { deriveCodes } from '../../web/app/core/codes.js';
import * as pack from '../../web/app/modules/ed/commands.js';
import {
  deriveEd, timeInDepartment, timeToTriage, decisionToDeparture, handoverTime, leftBeforeSeen, counts, triggersOf, suggestedLevel,
  ruleAdmitWaits, ruleCrowding, ruleHandoverLate, suggestions, guideOn, S, SETTINGS,
} from '../../web/app/modules/ed/logic.js';

const NOW = '2026-12-02T00:00:00.000Z';
const P = { since: '2026-12-01T00:00:00.000Z', until: NOW };
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);
const t = (hhmm, day = '01') => `2026-12-${day}T${hhmm}:00.000Z`;
const ev = (type, subject, at, data = null, actorRole = 'ae-nic') => ({ type, subject, actorRole, at, data });

// ---- a small day in the department, built by hand ----
// P1 walked in 08:00, triaged 08:10 (10), seen 09:00, home 10:00, left 10:30: 150 min in the department.
// P2 ambulance 09:00, handed over 09:20 (20), triaged 09:05 (5), seen 09:30, admit 10:00, bed asked 10:30, left 23:00: 840 min; decision to departure 13 h.
// P3 walked in 10:00, triaged 10:20 (20), left before being seen 12:00: 120 min.
// P4 ambulance 11:00, handed over 11:45 (45, over 30), seen first 11:10 (no triage), admit 12:00, left 15:00: 240 min (within: at most 4 h); 3 h.
// P5 walked in 20:00, triaged 20:30 (30), still in the department.
// P6 opened 13:00 by mistake and closed "Opened in error": left out of everything.
// P7 arrived the day before 22:00, triaged 22:20 (before the period), seen 23:00, home 01:00, left 02:00: 240 min, ended in the period.
function handLog() {
  const E = [];
  const open = (c, at) => E.push(ev('code.opened', c, at, { kind: 'ed-attendance', service: 'emergency', source: 'walk-in', placeId: 'dept-emergency' }), ev('code.stage', c, at, { stage: S.arrived }));
  const st = (c, at, s) => E.push(ev('code.stage', c, at, { stage: s }));
  open('pc-00001', t('08:00')); st('pc-00001', t('08:10'), S.triaged); st('pc-00001', t('09:00'), S.seen); st('pc-00001', t('10:00'), S.home); st('pc-00001', t('10:30'), S.departed);
  open('pc-00002', t('09:00')); E.push(ev('ed.arrival-mode', 'pc-00002', t('09:00'), { mode: 'ambulance' })); st('pc-00002', t('09:05'), S.triaged); E.push(ev('ed.handover-done', 'pc-00002', t('09:20')));
  st('pc-00002', t('09:30'), S.seen); st('pc-00002', t('10:00'), S.admit); st('pc-00002', t('10:30'), S.bed);
  open('pc-00003', t('10:00')); st('pc-00003', t('10:20'), S.triaged);
  open('pc-00004', t('11:00')); E.push(ev('ed.arrival-mode', 'pc-00004', t('11:00'), { mode: 'ambulance' })); st('pc-00004', t('11:10'), S.seen); E.push(ev('ed.handover-done', 'pc-00004', t('11:45')));
  st('pc-00003', t('12:00'), S.lbs); st('pc-00004', t('12:00'), S.admit);
  open('pc-00006', t('13:00')); E.push(ev('code.closed', 'pc-00006', t('13:01'), { reason: 'Opened in error' }));
  st('pc-00004', t('15:00'), S.departed);
  open('pc-00005', t('20:00')); st('pc-00005', t('20:30'), S.triaged);
  st('pc-00002', t('23:00'), S.departed);
  // P7, from the day before
  E.unshift(ev('code.opened', 'pc-00007', '2026-11-30T22:00:00.000Z', { kind: 'ed-attendance', service: 'emergency', source: 'walk-in' }), ev('code.stage', 'pc-00007', '2026-11-30T22:00:00.000Z', { stage: S.arrived }),
    ev('code.stage', 'pc-00007', '2026-11-30T22:20:00.000Z', { stage: S.triaged }), ev('code.stage', 'pc-00007', '2026-11-30T23:00:00.000Z', { stage: S.seen }));
  st('pc-00007', t('01:00'), S.home); st('pc-00007', t('02:00'), S.departed);
  return E.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

test('the five measures, recomputed from a hand-built log, with hand-checked numbers', () => {
  const d = deriveEd(handLog());
  assert.equal(d.size, 7);
  // 1. Left in the period: P1, P2, P3, P4, P7 = 5 (P5 still in, P6 in error). Within 4 h: 150, 120, 240, 240 = 4 (P2's 840 is not). Median of 120,150,240,240,840 = 240.
  assert.deepEqual(timeInDepartment(d, P), { value: 0.8, numerator: 4, denominator: 5, n: 5, medianMinutes: 240 });
  // 2. Triaged in the period: P1 10, P2 5, P3 20, P5 30 (P7 triaged the day before) -> median (10 + 20) / 2 = 15. Left with no triage: P4.
  assert.deepEqual(timeToTriage(d, P), { value: 15, numerator: null, denominator: null, n: 4, leftOut: 1 });
  // 3. Admitted and left: P2 13 h, P4 3 h -> median 8; over 12 h: 1.
  assert.deepEqual(decisionToDeparture(d, P), { value: 8, numerator: 1, denominator: 2, n: 2, over: 1 });
  // 4. Handovers: P2 20, P4 45 -> median 32.5; over 30: 1.
  assert.deepEqual(handoverTime(d, P), { value: 32.5, numerator: 1, denominator: 2, n: 2, over: 1 });
  // 5. Left before being seen: P3, 1 of 5.
  assert.deepEqual(leftBeforeSeen(d, P), { value: 0.2, numerator: 1, denominator: 5, n: 5 });
  // The same from the raw events.
  assert.equal(timeInDepartment(handLog(), P).value, 0.8);
  // An empty period: nothing counted, no value.
  assert.deepEqual(leftBeforeSeen(d, { since: '2026-10-01T00:00:00.000Z', until: '2026-10-02T00:00:00.000Z' }), { value: null, numerator: 0, denominator: 0, n: 0 });
});

test('a stage out of order in an imported log is ignored by the shared code object; the opened-in-error code is on no list', () => {
  const E = handLog();
  E.push(ev('code.stage', 'pc-00005', t('21:00'), { stage: S.departed })); // Triaged -> Left the department: not an allowed order
  const d = deriveEd(E);
  assert.equal(d.get('pc-00005').stage, S.triaged);
  assert.deepEqual(counts(d), { inDepartment: 1, waitingTriage: 0, waitingSeen: 1, waitingBed: 0, ambulancesWaiting: 0 });
});

// ---- the commands, on a site with no emergency department history ----
async function site(events = [], { modules = false, end = NOW } = {}) {
  let now = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (now += 1000) : now) });
  await loadSyntheticHospital(core, { end, modules });
  if (events.length) await core.appendEvents(events, 'system', 'hand-built emergency department history');
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { now += m * 60e3; } };
}
const ARRIVE = { kind: 'ed-attendance', service: 'emergency', source: 'walk-in', placeId: 'dept-emergency' };

test('the nurse in charge\'s main task: arrival, ambulance, handover, triaged, waiting for, seen, decision to admit, bed; the board and the measures change', async () => {
  const { core, run, advance } = await site();
  const empty = await run('ospeli_ed_board', {}, 'ae-nic');
  out('ospeli_ed_board', empty);
  assert.deepEqual([empty.total, empty.counts.inDepartment, empty.escalation.level], [0, 0, 1], 'an older example hospital: an honest empty board');
  const a = await run('ospeli_codes_open', ARRIVE, 'ae-nic');
  assert.equal(a.stage, S.arrived, 'opened at "Arrived"');
  out('ospeli_ed_arrival_mode', await run('ospeli_ed_arrival_mode', { code: a.code, mode: 'ambulance' }, 'ae-nic'));
  let b = await run('ospeli_ed_board', {}, 'ae-nic');
  assert.deepEqual([b.counts.inDepartment, b.counts.waitingTriage, b.counts.ambulancesWaiting], [1, 1, 1]);
  assert.deepEqual(b.patients[0].nextStages, [S.triaged, S.seen, S.lbs]);
  advance(20);
  await run('ospeli_ed_handover_done', { code: a.code }, 'ae-nic');
  const again = await run('ospeli_ed_handover_done', { code: a.code }, 'ae-nic');
  assert.deepEqual(again.events, [], 'the same tap twice writes nothing');
  await run('ospeli_codes_stage', { code: a.code, stage: S.triaged, expectedStage: S.arrived }, 'ae-nic');
  await run('ospeli_ed_set_waiting', { code: a.code, waitingFor: 'doctor', area: 'majors' }, 'ae-nic');
  advance(30);
  await run('ospeli_codes_stage', { code: a.code, stage: S.seen }, 'ae-nic');
  await run('ospeli_codes_stage', { code: a.code, stage: S.admit }, 'ae-nic');
  b = await run('ospeli_ed_board', {}, 'ae-nic');
  const row = b.patients[0];
  assert.deepEqual([row.status, row.waitingWord, row.areaWord, row.handedOver, row.doorMinutes, b.counts.waitingBed, b.counts.ambulancesWaiting],
    ['Waiting for a bed', 'Doctor', 'Majors', true, 20, 1, 0]);
  assert.deepEqual(row.nextStages, [S.home, S.bed, S.departed]);
  const o = await run('ospeli_ed_overview', {}, 'ops-manager');
  out('ospeli_ed_overview', o);
  const k = Object.fromEntries(o.kpis.map((x) => [x.id, x]));
  assert.equal(k['ed-time-to-triage'].n, 1);
  assert.equal(Math.round(k['ambulance-handover'].value), 20);
  for (const x of o.kpis) { assert.ok(x.definition && x.source, x.id); assert.match(x.source, /local definition/); }
  // Audit: the role, never a person.
  const entry = (await core.auditLog()).find((x) => x.action === 'ed.handover-done');
  assert.deepEqual([entry.actorType, entry.actorRole], ['human', 'ae-nic']);
});

test('refusals: an order outside the allowed list, a decision before Seen, leaving before seen after Seen, handover of a walk-in, a code that has left', async () => {
  const { run } = await site();
  const a = (await run('ospeli_codes_open', ARRIVE, 'ae-nic')).code;
  await assert.rejects(run('ospeli_codes_stage', { code: a, stage: S.admit }, 'ae-nic'), (e) => e instanceof CommandError, 'a decision only after Seen');
  await assert.rejects(run('ospeli_codes_stage', { code: a, stage: S.departed }, 'ae-nic'), (e) => e instanceof CommandError, 'no leaving straight from Arrived');
  await assert.rejects(run('ospeli_ed_handover_done', { code: a }, 'ae-nic'), code('conflict'), 'not an ambulance arrival');
  await run('ospeli_codes_stage', { code: a, stage: S.seen }, 'ae-nic');
  const twice = await run('ospeli_codes_stage', { code: a, stage: S.seen }, 'ae-nic');
  assert.deepEqual(twice.events, [], 'a repeated stage answers done and writes nothing');
  await assert.rejects(run('ospeli_codes_stage', { code: a, stage: S.lbs }, 'ae-nic'), (e) => e instanceof CommandError, 'left before being seen, after Seen');
  await assert.rejects(run('ospeli_codes_stage', { code: a, stage: S.triaged }, 'ae-nic'), (e) => e instanceof CommandError, 'triage after seen is not in this slice\'s orders');
  await run('ospeli_codes_stage', { code: a, stage: S.home }, 'ae-nic');
  await run('ospeli_codes_stage', { code: a, stage: S.admit }, 'ae-nic'); // a decision changed
  await run('ospeli_codes_stage', { code: a, stage: S.departed }, 'ae-nic');
  await assert.rejects(run('ospeli_ed_set_waiting', { code: a, waitingFor: 'bed' }, 'ae-nic'), code('conflict'), 'the patient has left');
  await assert.rejects(run('ospeli_ed_set_waiting', { code: a }, 'ae-nic'), code('invalid-input'), 'nothing to set');
});

test('attack tests: a role outside the list, a made-up code, typed text, a field the command does not know, a stale escalation level', async () => {
  const { run } = await site();
  const a = (await run('ospeli_codes_open', ARRIVE, 'ae-nic')).code;
  for (const role of ['ward-nurse', 'estates-tech', 'cleaner', 'booking-clerk']) {
    await assert.rejects(run('ospeli_ed_arrival_mode', { code: a, mode: 'ambulance' }, role), code('forbidden'), role);
    await assert.rejects(run('ospeli_codes_open', ARRIVE, role), (e) => e instanceof CommandError, `${role} cannot log an arrival`);
  }
  await assert.rejects(run('ospeli_ed_escalation_set', { level: 3 }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_ed_guide_set', { on: false }, 'ae-nic'), code('forbidden'));
  await assert.rejects(run('ospeli_ed_set_waiting', { code: 'pc-99999', waitingFor: 'doctor' }, 'ae-nic'), code('not-found'));
  const err = await run('ospeli_ed_set_waiting', { code: 'pc-99999', waitingFor: 'doctor' }, 'ae-nic').catch((e) => e);
  assert.ok(!err.message.includes('99999'), 'a made-up id is never echoed back');
  await assert.rejects(run('ospeli_ed_set_waiting', { code: 'John Smith', waitingFor: 'doctor' }, 'ae-nic'), code('invalid-input'));
  await assert.rejects(run('ospeli_ed_set_waiting', { code: a, waitingFor: 'Mr Jones in bay 3' }, 'ae-nic'), code('invalid-input'), 'typed text is not a pick');
  await assert.rejects(run('ospeli_ed_set_waiting', { code: a, area: 'majors', category: 2 }, 'ae-nic'), code('invalid-input'), 'no triage category, no unknown field');
  await assert.rejects(run('ospeli_ed_arrival_mode', { code: a, mode: 'helicopter' }, 'ae-nic'), code('invalid-input'));
  await assert.rejects(run('ospeli_ed_escalation_set', { level: 5 }, 'ae-nic'), code('invalid-input'));
  await run('ospeli_ed_escalation_set', { level: 2, expectedLevel: 1 }, 'ae-nic');
  await assert.rejects(run('ospeli_ed_escalation_set', { level: 3, expectedLevel: 1 }, 'ops-manager'), code('conflict'), 'the level changed since it was read');
  const o = await run('ospeli_ed_overview', {}, 'ops-manager');
  assert.deepEqual([o.escalation.level, o.escalation.history[0].byRole], [2, 'ae-nic'], 'the deciding role, never a person');
});

test('agents: area and waiting-for and the escalation level become proposals a person accepts; a time stamp, a mode and the guide switch are refused', async () => {
  const { core, run } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'ed-bot', role: 'ae-nic', wards, days: 30 }, 'coo');
  await run('ospeli_agents_add', { name: 'ops-bot', role: 'ops-manager', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'ae-nic', agent: 'ed-bot' };
  const a = (await run('ospeli_codes_open', ARRIVE, 'ae-nic')).code;
  await run('ospeli_ed_arrival_mode', { code: a, mode: 'ambulance' }, 'ae-nic');
  const n = await core.eventCount();
  const p = await run('ospeli_ed_set_waiting', { code: a, waitingFor: 'test-result' }, bot);
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing changed');
  const e = await run('ospeli_ed_escalation_set', { level: 3 }, { type: 'agent', role: 'ops-manager', agent: 'ops-bot' });
  assert.equal(e.status, 'proposed');
  assert.equal((await run('ospeli_ed_board', {}, bot)).escalation.level, 1, 'the level waits for a person');
  for (const [name, input] of [['ospeli_ed_handover_done', { code: a }], ['ospeli_ed_arrival_mode', { code: a, mode: 'walk-in' }]]) {
    await assert.rejects(run(name, input, bot), (x) => x instanceof CommandError, `${name}: people only, refused and not proposed`);
  }
  await assert.rejects(run('ospeli_ed_guide_set', { on: false }, { type: 'agent', role: 'ops-manager', agent: 'ops-bot' }), (x) => x instanceof CommandError);
  assert.equal(await core.eventCount(), n, 'still nothing changed');
  const acc = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'ae-nic');
  assert.equal(acc.status, 'accepted');
  assert.equal((await run('ospeli_ed_board', {}, 'ae-nic')).patients[0].waitingFor, 'test-result');
  const acc2 = await run('ospeli_proposals_accept', { id: e.proposal.id }, 'ops-manager');
  assert.equal(acc2.status, 'accepted');
  const last = (await core.events({ type: 'ed.escalation-set' })).at(-1);
  assert.deepEqual([last.data.level, last.actorRole], [3, 'ops-manager'], 'recorded as set by the person who accepted');
});

test('the three guide rules, each with its basis; one switch, people only; with it off everything else works the same', async () => {
  // Rule inputs by hand: 34 in the department (over 30), 7 decisions to admit waiting (over 6, five of them 5 h), 3 ambulances waiting (over 2, one 40 min).
  const E = [];
  const open = (c, at) => E.push(ev('code.opened', c, at, { kind: 'ed-attendance', service: 'emergency', source: 'walk-in' }), ev('code.stage', c, at, { stage: S.arrived }));
  for (let i = 1; i <= 31; i++) open(`pc-${String(i).padStart(5, '0')}`, '2026-12-01T16:00:00.000Z');
  for (let i = 1; i <= 7; i++) {
    const c = `pc-${String(i).padStart(5, '0')}`;
    E.push(ev('code.stage', c, '2026-12-01T17:00:00.000Z', { stage: S.seen }), ev('code.stage', c, i <= 5 ? '2026-12-01T18:30:00.000Z' : '2026-12-01T22:00:00.000Z', { stage: S.admit }));
  }
  for (const [i, at] of [[32, '2026-12-01T23:20:00.000Z'], [33, '2026-12-01T23:50:00.000Z'], [34, '2026-12-01T23:55:00.000Z']]) {
    const c = `pc-000${i}`;
    E.push(ev('code.opened', c, at, { kind: 'ed-attendance', service: 'emergency', source: 'walk-in' }), ev('code.stage', c, at, { stage: S.arrived }), ev('ed.arrival-mode', c, at, { mode: 'ambulance' }));
  }
  E.sort((a, b) => (a.at < b.at ? -1 : 1));
  const d = deriveEd(E);
  const tr = triggersOf(counts(d));
  assert.deepEqual(tr.map((x) => [x.id, x.value, x.met]), [['in-department', 34, true], ['admit-waiting', 7, true], ['ambulances-waiting', 3, true]]);
  assert.equal(suggestedLevel(tr), 4);
  const r1 = ruleAdmitWaits(d, { now: NOW });
  assert.equal(r1[0].patients.length, 5, 'five over 4 hours (5 h 30); two at 2 h are not');
  assert.deepEqual(r1[0].patients.map((p) => p.hours), [5, 5, 5, 5, 5]);
  const r2 = ruleCrowding(d, E);
  assert.deepEqual(r2[0].action, { command: 'ospeli_ed_escalation_set', input: { level: 4, expectedLevel: 1 }, label: 'Set level 4: full capacity' });
  const r3 = ruleHandoverLate(d, { now: NOW });
  assert.match(r3[0].text, /^1 ambulance has waited over 30 minutes/);
  for (const r of [...r1, ...r2, ...r3]) assert.match(r.basis, /example setting, not a standard/i);
  for (const r of [...r1, ...r2, ...r3]) assert.ok(!/categor|acuity|triage score|first to see/i.test(`${r.text} ${r.why}`), 'no rule mentions a category or who is seen first');
  assert.equal(SETTINGS.handoverMinutes, 30);
  // Through the commands: reading writes nothing; a person follows the crowding suggestion; then the switch.
  const { core, run } = await site(E);
  const n = await core.eventCount();
  const o = await run('ospeli_ed_overview', {}, 'ops-manager');
  assert.equal(await core.eventCount(), n, 'reading the suggestions writes nothing');
  assert.deepEqual(o.guide.suggestions.map((s) => s.rule), ['admit-waits', 'crowding', 'handover-late']);
  const act = o.guide.suggestions.find((s) => s.rule === 'crowding').action;
  assert.equal((await run(act.command, act.input, 'ae-nic')).status, 'done', 'a person confirms the suggested level');
  assert.deepEqual((await run('ospeli_ed_overview', {}, 'ops-manager')).guide.suggestions.map((s) => s.rule), ['admit-waits', 'handover-late'], 'the level is set: no crowding suggestion');
  await assert.rejects(run('ospeli_ed_guide_set', { on: true }, 'ops-manager'), code('conflict'), 'already on');
  out('ospeli_ed_guide_set', await run('ospeli_ed_guide_set', { on: false }, 'ops-manager'));
  assert.equal(guideOn(await core.events({ type: 'ed.guide-set' })), false);
  const off = await run('ospeli_ed_overview', {}, 'ops-manager');
  assert.deepEqual([off.guide.on, off.guide.suggestions], [false, []]);
  assert.deepEqual(off.kpis.map((k) => [k.id, k.value]), o.kpis.map((k) => [k.id, k.value]), 'the measures are the same');
  assert.deepEqual(off.escalation.triggers.map((x) => x.met), [true, true, true], 'the triggers are still counted and shown');
  assert.deepEqual(suggestions(d, [...E, ev('ed.guide-set', 'ed-guide', NOW, { on: false }, 'ops-manager')], { now: NOW }), []);
  const c = (await run('ospeli_ed_board', {}, 'ae-nic')).patients.find((p) => p.stage === S.arrived && p.modeWord === null);
  assert.equal((await run('ospeli_codes_stage', { code: c.code, stage: S.triaged }, 'ae-nic')).status, 'done', 'the board works with the guide off');
});

test('the synthetic history: valid, inside the window, only its own kinds of event and code.*, and a live department at the end', async () => {
  const g = generateHospital({ end: NOW });
  const mine = g.events.filter((e) => e.type.startsWith('ed.'));
  assert.ok(mine.length > 50);
  const d = deriveEd(g.events);
  assert.ok(d.size > 300, `${d.size} attendances`);
  const n = counts(d);
  assert.ok(n.inDepartment > 5 && n.waitingBed >= 1, JSON.stringify(n));
  // Every seeded stage replays in an allowed order: nothing the shared code object would ignore.
  const stages = g.events.filter((e) => e.type === 'code.stage' && e.data?.stage?.startsWith('ed.'));
  const kept = [...deriveCodes(g.events, { packs: [pack] }).codes.values()].filter((c) => c.kind === 'ed-attendance').reduce((s, c) => s + c.stages.length, 0);
  assert.equal(kept, stages.length, 'every seeded stage is kept');
  const codesInLog = new Set(g.events.filter((e) => e.type === 'code.opened').map((e) => e.subject));
  const edCodes = [...d.keys()];
  assert.ok(edCodes.every((c) => /^pc-00[1-8]\d\d$/.test(c) && c > 'pc-00100'), 'pc-00001 stays free; below the clinics\' own range');
  assert.equal(new Set(edCodes).size, edCodes.length);
  assert.ok(edCodes.every((c) => codesInLog.has(c)));
  const tid = timeInDepartment(d, { since: '2026-11-25T00:00:00.000Z', until: NOW });
  assert.ok(tid.n > 100 && tid.value > 0 && tid.value < 1);
  // On a site loaded with the module, the board reads them.
  const { run } = await site([], { modules: true });
  const b = await run('ospeli_ed_board', {}, 'ae-nic');
  assert.equal(b.counts.inDepartment, n.inDepartment);
  assert.ok(b.synthetic);
});
