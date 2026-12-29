// Maternity and children's flow (module maternity, area A7), slice 1: the flow board's commands
// without the screen, the three measures recomputed from a hand-built event log (hand-checked
// numbers), the three guide rules and their switch, the shared patient code driven through this
// module's kind of stay (with an undo), an agent's write waiting for a person, attack tests, and
// the synthetic history replaying cleanly. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { findIdentifierFields } from '../../web/app/core/core.js';
import { validate } from '../../web/app/core/schema.js';
import { deriveCodes } from '../../web/app/core/codes.js';
import * as pack from '../../web/app/modules/maternity/commands.js';
import {
  assessmentWait, readyToLeft, careSpaceOccupancy, flowCounts, boardOf, placesOf, correctionsOf, guideSuggestions, guideOn, countsAt,
} from '../../web/app/modules/maternity/logic.js';

const NOW = '2026-12-04T18:00:00.000Z';
const SINCE = '2026-12-04T00:00:00.000Z';
const UNIT = 'ward-c1';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);
const T = (hhmm, day = '2026-12-04') => `${day}T${hhmm}:00.000Z`;
const ev = (type, subject, at, data = null, actorRole = 'midwife-in-charge') => ({ type, subject, actorRole, at, data });
const derive = (events) => deriveCodes(events, { packs: [pack] });

// ---- a small day on the unit, built by hand ----
// pc-00001 arrived 08:00, birthing room 08:30, postnatal 14:30, ready 16:00, went home 17:00
// pc-00002 arrived 09:00, birthing room 10:00 by mistake, back 10:05 (a correction), postnatal 10:30, still here
// pc-00003 arrived 11:00, went home 11:45 from the assessment area (never marked ready)
// pc-00004 arrived 12:00, still waiting in the assessment area
// pc-00005 arrived 12:30, closed 12:31 "Opened in error"
// pc-00006 arrived 07:00, ready 13:00, moved to other care 15:00
function handLog() {
  const E = [];
  const open = (c, at) => E.push(ev('code.opened', c, at, { kind: 'maternity-stay', service: 'maternity-care', source: 'walk-in', placeId: UNIT }), ev('code.stage', c, at, { stage: 'assessment', placeId: UNIT }));
  const stage = (c, at, s) => E.push(ev('code.stage', c, at, { stage: s, placeId: UNIT }));
  const close = (c, at, reason) => E.push(ev('code.closed', c, at, { reason }));
  open('pc-00006', T('07:00'));
  open('pc-00001', T('08:00')); stage('pc-00001', T('08:30'), 'birthing-room');
  open('pc-00002', T('09:00')); stage('pc-00002', T('10:00'), 'birthing-room'); stage('pc-00002', T('10:05'), 'assessment.back'); stage('pc-00002', T('10:30'), 'postnatal');
  open('pc-00003', T('11:00')); close('pc-00003', T('11:45'), 'Went home');
  open('pc-00004', T('12:00'));
  open('pc-00005', T('12:30')); close('pc-00005', T('12:31'), 'Opened in error');
  stage('pc-00006', T('13:00'), 'ready-home');
  stage('pc-00001', T('14:30'), 'postnatal');
  close('pc-00006', T('15:00'), 'Moved to other care');
  stage('pc-00001', T('16:00'), 'ready-home');
  close('pc-00001', T('17:00'), 'Went home');
  // Counts: before the day 10 open, 5 in use; 06:00 10 and 8; 12:00 8 and 8.
  E.push(ev('maternity.capacity-declared', UNIT, T('20:00', '2026-12-03'), { roomsOpen: 4, spacesOpen: 10, spacesInUse: 5 }, 'neonatal-nic'));
  E.push(ev('maternity.capacity-declared', UNIT, T('06:00'), { roomsOpen: 4, spacesOpen: 10, spacesInUse: 8 }, 'neonatal-nic'));
  E.push(ev('maternity.capacity-declared', UNIT, T('12:00'), { roomsOpen: 3, spacesOpen: 8, spacesInUse: 8 }, 'neonatal-nic'));
  return E.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

test('the three measures, recomputed from a hand-built log, with hand-checked numbers', () => {
  const E = handLog();
  const d = derive(E);
  const p = { since: SINCE, until: NOW, unitId: UNIT };
  // 1. Assessment waits: pc-1 30, pc-2 90 (the 10:00 mark taken back at 10:05 is a correction), pc-3 45, pc-6 360.
  //    Median of 30, 45, 90, 360 = (45 + 90) / 2 = 67.5. pc-4 still waiting; pc-5 opened in error, left out.
  assert.deepEqual(assessmentWait(d, p), { value: 67.5, n: 4, waiting: 1 });
  // 2. Ready to go home to leaving: pc-1 16:00 to 17:00 = 60. pc-3 went home never marked ready; pc-6 moved, not home.
  assert.deepEqual(readyToLeft(d, p), { value: 60, n: 1, notMarked: 1, waiting: 0 });
  // 3. Care space occupancy 00:00-18:00: 6 h x (10 open, 5 used) + 6 h x (10, 8) + 6 h x (8, 8):
  //    open 60 + 60 + 48 = 168 care-space-hours, used 30 + 48 + 48 = 126; 126 / 168 = 0.75.
  assert.deepEqual(careSpaceOccupancy(E, p), { value: 0.75, numerator: 126, denominator: 168, uncountedHours: 0 });
  // With no count before the period, the hours before the first count are left out and shown:
  //    6 h uncounted; open 60 + 48 = 108, used 48 + 48 = 96; 96 / 108.
  const later = E.filter((e) => !(e.type === 'maternity.capacity-declared' && e.at < SINCE));
  assert.deepEqual(careSpaceOccupancy(later, p), { value: 96 / 108, numerator: 96, denominator: 108, uncountedHours: 6 });
  // Arrivals and leavings: 5 real arrivals (the error left out); 3 left: 2 went home, 1 moved; 1 correction.
  assert.deepEqual(flowCounts(d, p), { arrived: 5, left: 3, wentHome: 2, otherwise: 1, corrections: 1 });
});

test('a move taken back within the undo window is a correction; a later move back is a real move', () => {
  const d = derive(handLog());
  const c2 = d.codes.get('pc-00002');
  assert.deepEqual(placesOf(c2).map((x) => [x.column, x.at.slice(11, 16)]), [['assessment', '09:00'], ['postnatal', '10:30']]);
  assert.equal(correctionsOf(c2), 1);
  // The same move back after 20 minutes is a real move: birthing room for 20 minutes, then assessment again.
  const E = handLog().map((e) => (e.subject === 'pc-00002' && e.data?.stage === 'assessment.back' ? { ...e, at: T('10:20') } : e)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const c = derive(E).codes.get('pc-00002');
  assert.deepEqual(placesOf(c).map((x) => x.column), ['assessment', 'birthing-room', 'assessment', 'postnatal']);
  assert.equal(correctionsOf(c), 0);
});

test('the board now, by place, longest there first', () => {
  const cols = boardOf(derive(handLog()), { unitId: UNIT, now: NOW });
  assert.deepEqual(cols.map((c) => [c.id, c.stays.map((s) => [s.code, s.minutes])]), [
    ['assessment', [['pc-00004', 360]]], ['birthing-room', []], ['postnatal', [['pc-00002', 450]]], ['ready-home', []]]);
});

test('the three guide rules fire on their example settings, and only then', () => {
  const at = (m) => new Date(Date.parse(NOW) - m * 60e3).toISOString();
  const board = [
    { id: 'assessment', stays: [{ code: 'pc-00011', minutes: 95 }, { code: 'pc-00012', minutes: 61 }, { code: 'pc-00013', minutes: 60 }, { code: 'pc-00014', minutes: 20 }] },
    { id: 'birthing-room', stays: [] }, { id: 'postnatal', stays: [] },
    { id: 'ready-home', stays: [{ code: 'pc-00015', minutes: 300 }, { code: 'pc-00016', minutes: 200 }] },
  ];
  const s = guideSuggestions({ board, counts: { spacesOpen: 10, spacesInUse: 9, at: at(120) }, nowMs: Date.parse(NOW) });
  assert.deepEqual(s.map((x) => x.id), ['assessment-queue', 'spaces-short', 'ready-home-wait-pc-00015']);
  assert.ok(s.every((x) => /Example setting, not a standard/.test(x.basis)), 'each says its basis');
  assert.match(s[0].text, /^3 patients have waited 60 minutes or more/);
  assert.equal(s[1].tell, 'bed-manager', 'care spaces nearly full goes to the patient flow coordinator (a role)');
  // Two waiting long, two care spaces free, nobody ready long: nothing.
  const quiet = guideSuggestions({ board: [{ id: 'assessment', stays: [{ code: 'a', minutes: 90 }, { code: 'b', minutes: 70 }] }, { id: 'ready-home', stays: [{ code: 'c', minutes: 239 }] }],
    counts: { spacesOpen: 10, spacesInUse: 8, at: NOW }, nowMs: Date.parse(NOW) });
  assert.deepEqual(quiet, []);
  assert.equal(guideOn([]), true);
  assert.equal(guideOn([ev('maternity.guide-set', 'maternity-guide', NOW, { on: false }, 'bed-manager')]), false);
});

// A site with the example hospital's places (and the maternity ward), then the given events.
async function site(events = [], { modules = false, end = NOW } = {}) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules });
  if (events.length) await core.appendEvents(events, 'system', 'hand-built maternity history');
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * 60e3; } };
}

test('counts: declared by the roles that may, all three the first time, the same again writes nothing, an undo puts them back', async () => {
  const { core, run } = await site();
  await assert.rejects(run('ospeli_maternity_counts_set', { spacesInUse: 6 }, 'midwife-in-charge'), code('invalid-input'), 'no counts yet: all three');
  await assert.rejects(run('ospeli_maternity_counts_set', { roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_maternity_counts_set', { roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }, 'ops-manager'), code('forbidden'));
  const a = await run('ospeli_maternity_counts_set', { roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }, 'midwife-in-charge');
  out('ospeli_maternity_counts_set', a);
  assert.deepEqual([a.status, a.unitId, a.spacesInUse, a.previous, a.events.length], ['done', UNIT, 6, null, 1]);
  const b = await run('ospeli_maternity_counts_set', { spacesInUse: 9 }, 'neonatal-nic');
  assert.deepEqual([b.roomsOpen, b.spacesOpen, b.spacesInUse, b.previous], [4, 10, 9, { roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }], 'the others kept; the answer carries the counts before');
  const n = await core.eventCount();
  const again = await run('ospeli_maternity_counts_set', { spacesInUse: 9 }, 'neonatal-nic');
  assert.deepEqual([again.status, again.events], ['done', []]);
  assert.equal(await core.eventCount(), n, 'a double tap writes nothing');
  await run('ospeli_maternity_counts_set', b.previous, 'neonatal-nic'); // Undo
  const e = (await core.events({ type: 'maternity.capacity-declared' })).at(-1);
  assert.deepEqual([e.actorRole, e.data], ['neonatal-nic', { roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }], 'the role is recorded, never a person');
  // Seen something older: refused.
  await assert.rejects(run('ospeli_maternity_counts_set', { spacesInUse: 7, seenAt: a.events.length ? (await core.events({ type: 'maternity.capacity-declared' }))[0].at : NOW }, 'neonatal-nic'), code('conflict'));
  const entry = (await core.auditLog()).filter((x) => x.action === 'maternity.capacity-declared').at(-1);
  assert.equal(entry.actorRole, 'neonatal-nic');
});

test('attack: a made-up unit, a field the command does not know, a count out of range, text where a number goes', async () => {
  const { run, core } = await site();
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_maternity_counts_set', { unitId: 'ward-a1', roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }, 'midwife-in-charge'), code('not-found'), 'a medical ward is not a maternity unit');
  await assert.rejects(run('ospeli_maternity_counts_set', { unitId: 'ward-zz9', roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }, 'midwife-in-charge'), (e) => e instanceof CommandError && !/ward-zz9/.test(e.message), 'never echoes a made-up id');
  await assert.rejects(run('ospeli_maternity_counts_set', { roomsOpen: 4, spacesOpen: 10, spacesInUse: 6, note: 'Mrs Example, 555 0100' }, 'midwife-in-charge'), code('invalid-input'));
  await assert.rejects(run('ospeli_maternity_counts_set', { roomsOpen: 4, spacesOpen: 100, spacesInUse: 6 }, 'midwife-in-charge'), code('invalid-input'));
  await assert.rejects(run('ospeli_maternity_counts_set', { roomsOpen: 4, spacesOpen: '10 (Dr Example)', spacesInUse: 6 }, 'midwife-in-charge'), code('invalid-input'));
  await assert.rejects(run('ospeli_maternity_board', { unitId: 'Mrs Example' }, 'midwife-in-charge'), code('invalid-input'));
  await assert.rejects(run('ospeli_codes_open', { kind: 'maternity-stay', service: 'maternity-care', source: 'walk-in', placeId: UNIT, name: 'Example Person' }, 'midwife-in-charge'), code('invalid-input'));
  assert.equal(await core.eventCount(), n, 'nothing written');
});

test('a stay through the shared patient code: arrival, birthing room, undo, postnatal, ready, went home; the board follows', async () => {
  const { run, advance } = await site();
  await assert.rejects(run('ospeli_codes_open', { kind: 'maternity-stay', service: 'maternity-care', source: 'walk-in', placeId: UNIT }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_codes_open', { kind: 'maternity-stay', service: 'maternity-care', source: 'walk-in', placeId: 'dept-outpatients' }, 'midwife-in-charge'), code('invalid-input'), 'a stay sits on a ward');
  const o = await run('ospeli_codes_open', { kind: 'maternity-stay', service: 'maternity-care', source: 'walk-in', placeId: UNIT }, 'midwife-in-charge');
  assert.equal(o.stage, 'assessment');
  advance(40);
  let b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  out('ospeli_maternity_board', b);
  assert.deepEqual(b.columns.map((c) => c.count), [1, 0, 0, 0]);
  const s = b.columns[0].stays[0];
  assert.deepEqual([s.code, s.label, s.minutes, s.backTo], [o.code, o.label, 40, null]);
  assert.deepEqual(s.nextStages, ['birthing-room', 'postnatal', 'ready-home']);
  await run('ospeli_codes_stage', { code: o.code, stage: 'birthing-room', expectedStage: 'assessment' }, 'midwife-in-charge');
  b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  const l = b.columns[1].stays[0];
  assert.deepEqual([l.backTo, l.backWord], ['assessment.back', 'Back in assessment area'], 'an undo is offered right after a move');
  await run('ospeli_codes_stage', { code: o.code, stage: l.backTo, expectedStage: 'birthing-room' }, 'midwife-in-charge'); // Undo
  b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  assert.deepEqual(b.columns.map((c) => c.count), [1, 0, 0, 0]);
  assert.equal(b.columns[0].stays[0].minutes, 40, 'after an undo the wait runs from the arrival, not from the undo');
  assert.equal(b.today.corrections, 1);
  // A second tap on the same move answers done and writes nothing.
  await run('ospeli_codes_stage', { code: o.code, stage: 'postnatal', expectedStage: 'assessment.back' }, 'midwife-in-charge');
  const twice = await run('ospeli_codes_stage', { code: o.code, stage: 'postnatal' }, 'midwife-in-charge');
  assert.deepEqual(twice.events, []);
  advance(20);
  b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  assert.equal(b.columns[2].stays[0].backTo, null, 'no undo after the undo window');
  await run('ospeli_codes_stage', { code: o.code, stage: 'ready-home' }, 'midwife-in-charge');
  await run('ospeli_codes_close', { code: o.code, reason: 'Went home' }, 'midwife-in-charge');
  b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  assert.deepEqual(b.columns.map((c) => c.count), [0, 0, 0, 0]);
  assert.deepEqual([b.today.arrived, b.today.wentHome], [1, 1]);
  const k = b.kpis.find((x) => x.id === 'assessment-wait');
  assert.equal(k.n, 1);
  assert.ok(k.value >= 40 && k.value < 41, `arrival to postnatal: 40 min plus a few clock ticks; the birthing room mark and its undo add nothing (${k.value})`);
  assert.equal(k.source, 'local definition');
});

test('the guide switch: people only (bed-manager, ops-manager); with it off the board works the same and suggests nothing', async () => {
  const { run } = await site([ev('maternity.capacity-declared', UNIT, '2026-12-04T17:00:00.000Z', { roomsOpen: 4, spacesOpen: 10, spacesInUse: 10 }, 'neonatal-nic')]);
  let b = await run('ospeli_maternity_board', {}, 'bed-manager');
  assert.deepEqual(b.guide.suggestions.map((x) => x.rule), ['spaces-short']);
  assert.equal(b.capacity.spacesFree, 0);
  await assert.rejects(run('ospeli_maternity_guide_set', { on: false }, 'midwife-in-charge'), code('forbidden'));
  const off = await run('ospeli_maternity_guide_set', { on: false }, 'bed-manager');
  out('ospeli_maternity_guide_set', off);
  await assert.rejects(run('ospeli_maternity_guide_set', { on: false }, 'ops-manager'), code('conflict'));
  b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  assert.deepEqual([b.guide.on, b.guide.suggestions], [false, []]);
  assert.equal(b.capacity.spacesInUse, 10, 'everything else the same');
  assert.equal(b.kpis.length, 3);
});

test('agents: a count from an agent is a proposal that changes nothing until a person accepts; an agent off for the unit gets none; the guide switch is people only', async () => {
  const { core, run } = await site();
  await run('ospeli_maternity_counts_set', { roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }, 'neonatal-nic');
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'space-bot', role: 'neonatal-nic', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'neonatal-nic', agent: 'space-bot' };
  const n = await core.eventCount();
  // Spaces in use counts babies in the spaces now: people only (security read, 29 Dec). Spaces open is a proposal.
  await assert.rejects(run('ospeli_maternity_counts_set', { spacesInUse: 9 }, bot), (e) => code('forbidden')(e) && e.detail?.witness === true);
  const p = await run('ospeli_maternity_counts_set', { spacesOpen: 12 }, bot);
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing written');
  assert.equal((await run('ospeli_maternity_board', {}, 'neonatal-nic')).capacity.spacesOpen, 10);
  await assert.rejects(run('ospeli_proposals_accept', { id: p.proposal.id }, 'ward-nurse'), code('forbidden'), 'a role that cannot set counts cannot accept them');
  const acc = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'midwife-in-charge');
  assert.equal(acc.status, 'accepted');
  assert.equal((await run('ospeli_maternity_board', {}, 'neonatal-nic')).capacity.spacesOpen, 12);
  // An arrival or a move from an agent is a proposal too (the shared code commands).
  const o = await run('ospeli_codes_open', { kind: 'maternity-stay', service: 'maternity-care', source: 'walk-in', placeId: UNIT }, { type: 'agent', role: 'bed-manager', agent: 'flow-bot-none' }).catch((e) => e);
  assert.ok(o instanceof CommandError, 'an agent that is not on the list gets nothing');
  await run('ospeli_agents_add', { name: 'flow-bot', role: 'bed-manager', wards, days: 30 }, 'coo');
  const po = await run('ospeli_codes_open', { kind: 'maternity-stay', service: 'maternity-care', source: 'walk-in', placeId: UNIT }, { type: 'agent', role: 'bed-manager', agent: 'flow-bot' });
  assert.equal(po.status, 'proposed');
  await assert.rejects(run('ospeli_maternity_guide_set', { on: false }, { type: 'agent', role: 'bed-manager', agent: 'flow-bot' }), code('forbidden'));
  // An agent that is not allowed on the maternity ward: no proposal is queued for it, and it cannot read the board.
  await run('ospeli_agents_add', { name: 'one-ward-bot', role: 'neonatal-nic', wards: ['ward-a1'], days: 30 }, 'coo');
  const lone = { type: 'agent', role: 'neonatal-nic', agent: 'one-ward-bot' };
  const pending = (await run('ospeli_proposals_list', { status: 'pending', limit: 200 }, 'coo')).proposals.length;
  await assert.rejects(run('ospeli_maternity_counts_set', { spacesInUse: 3 }, lone), (e) => e instanceof CommandError);
  await assert.rejects(run('ospeli_maternity_board', {}, lone), (e) => e instanceof CommandError);
  assert.equal((await run('ospeli_proposals_list', { status: 'pending', limit: 200 }, 'coo')).proposals.length, pending);
});

test('an older example hospital with no maternity ward: an honest empty board, and counts are refused with why', async () => {
  const { core, run } = await site();
  const ward = (await core.listEntities('ward')).find((w) => w.id === UNIT);
  await core.putEntities([{ ...ward, specialty: 'General medicine' }], 'system', 'no maternity unit');
  const b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  out('ospeli_maternity_board', b);
  assert.deepEqual([b.unit, b.columns, b.total], [null, [], 0]);
  assert.match(b.note, /No maternity unit/);
  await assert.rejects(run('ospeli_maternity_counts_set', { roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }, 'midwife-in-charge'), code('conflict'));
});

test('the synthetic history: valid, replays through the shared code object with nothing ignored, no identifying keys, counts within range', async () => {
  const g = generateHospital({ end: NOW });
  const mine = g.events.filter((e) => e.type.startsWith('maternity.') || (e.type.startsWith('code.') && e.data?.kind === 'maternity-stay') || (e.type.startsWith('code.') && /^pc-0[5-9]/.test(e.subject)));
  assert.ok(mine.length > 300, 'thirty days of history');
  const d = derive(g.events);
  const stays = [...d.codes.values()].filter((c) => c.kind === 'maternity-stay');
  const stagesWritten = g.events.filter((e) => e.type === 'code.stage' && d.codes.get(e.subject)?.kind === 'maternity-stay').length;
  assert.equal(stays.reduce((s, c) => s + c.stages.length, 0), stagesWritten, 'every stage replays: none out of order');
  assert.ok(stays.some((c) => c.state === 'open') && stays.some((c) => c.state === 'closed'));
  assert.ok(stays.some((c) => correctionsOf(c) > 0), 'a few corrections');
  assert.deepEqual(findIdentifierFields({ entities: [], events: mine }), [], 'no key an import would refuse');
  const c = countsAt(g.events, UNIT);
  assert.ok(c && c.spacesInUse <= c.spacesOpen);
  const ids = new Set();
  for (const e of g.events) if (e.type === 'code.opened') { assert.ok(!ids.has(e.subject), `${e.subject} opened once`); ids.add(e.subject); }
  // On the example hospital the board reads and the examples run.
  const { run } = await site([], { modules: true });
  const b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  out('ospeli_maternity_board', b);
  assert.ok(b.total > 0 && b.capacity.spacesOpen > 0 && b.capacity.postnatalBeds.total === 20);
  assert.ok(b.kpis.every((k) => k.value != null), 'thirty days give every measure a value');
});
