// Infection prevention operations (module ipc, area C3): the four measures recomputed from a
// hand-built event log (hand-checked numbers), the guide's two rules and its switch, the module's
// commands with their refusals and attack tests, the witness rule (an audit observation and a room
// state are recorded by a person who was there: an agent is refused and nothing is queued), an
// agent's "ask for a round" waiting for a person with its reason and source, follow-up actions on
// the shared action object, and the synthetic history. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/ipc/commands.js';
import {
  deriveIpc, handHygiene, environmentScore, isolationAvailability, areasAudited, ruleAreaNotAudited, ruleNoIsolationFree, guideOn, ISOLATION_ROOMS,
} from '../../web/app/modules/ipc/logic.js';

const OFFSET = -240;
const MIN = 60e3;
const DAY = 864e5;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * MIN).toISOString();
const ev = (type, subject, atIso, data = null, actorRole = 'ward-nurse') => ({ type, subject, actorRole, at: atIso, data });
const AREAS = [{ id: 'ward-a1', name: 'Ward A1' }, { id: 'ward-a2', name: 'Ward A2' }, { id: 'dept-emergency', name: 'Emergency department' }];

// ---- a small history, built by hand (site clock UTC-4) ----
// Hand hygiene, November 2026:
//   ipc-00001 ward-a1 Mon 2 Nov 10:00, 20 opportunities, 16 done, 20 min
//   ipc-00002 ward-a1 Sat 7 Nov 21:30 (night and weekend), 10 opportunities, 9 done, 30 min
//   ipc-00003 ward-a2 Tue 3 Nov 11:00, 12 opportunities, 6 done, 20 min, then voided "Counted twice"
//   ipc-00004 dept-emergency Thu 29 Oct 09:00 (last month), 8 of 10, 10 min
// Environment:
//   ipc-00005 ward-a2 Wed 4 Nov: 6 met, 1 not met (sharps), 1 not seen
//   ipc-00006 ward-a1 Thu 5 Nov: 7 met, 1 not met (sharps)
// Rooms: iso-a1-1 free; iso-a1-2 in use; iso-ed-1 closed (Ventilation fault); iso-ed-2 cleaning then free; the rest not recorded.
// Asks: ask-00001 ward-a2 hand hygiene on 4 Nov (not answered: its round was voided and came earlier);
//       ask-00002 ward-a1 environment on 3 Nov, answered by ipc-00006.
function handLog() {
  const items = (notMet, notSeen = []) => Object.fromEntries(['sink', 'hand-rub', 'gloves-aprons', 'sharps', 'waste', 'clean-used', 'equipment', 'surfaces']
    .map((id) => [id, notMet.includes(id) ? 'not-met' : notSeen.includes(id) ? 'not-seen' : 'met']));
  return [
    ev('ipc.round-recorded', 'ipc-00004', at('2026-10-29', '09:00'), { audit: 'hand-hygiene', areaId: 'dept-emergency', opportunities: 10, done: 8, minutes: 10 }, 'ae-nic'),
    ev('ipc.round-recorded', 'ipc-00001', at('2026-11-02', '10:00'), { audit: 'hand-hygiene', areaId: 'ward-a1', opportunities: 20, done: 16, minutes: 20 }),
    ev('ipc.round-recorded', 'ipc-00003', at('2026-11-03', '11:00'), { audit: 'hand-hygiene', areaId: 'ward-a2', opportunities: 12, done: 6, minutes: 20 }, 'ipc-nurse'),
    ev('ipc.round-asked', 'ask-00002', at('2026-11-03', '12:00'), { areaId: 'ward-a1', audit: 'environment', reason: 'Asked by the infection prevention lead' }, 'ipc-lead'),
    ev('ipc.round-voided', 'ipc-00003', at('2026-11-03', '12:10'), { reason: 'Counted twice' }, 'ipc-nurse'),
    ev('ipc.round-asked', 'ask-00001', at('2026-11-04', '08:00'), { areaId: 'ward-a2', audit: 'hand-hygiene', reason: 'Not audited this month', sourceRule: 'area-not-audited' }, 'ipc-nurse'),
    ev('ipc.round-recorded', 'ipc-00005', at('2026-11-04', '10:00'), { audit: 'environment', areaId: 'ward-a2', items: items(['sharps'], ['equipment']) }, 'ipc-nurse'),
    ev('ipc.round-recorded', 'ipc-00006', at('2026-11-05', '10:00'), { audit: 'environment', areaId: 'ward-a1', items: items(['sharps']) }),
    ev('ipc.round-recorded', 'ipc-00002', at('2026-11-07', '21:30'), { audit: 'hand-hygiene', areaId: 'ward-a1', opportunities: 10, done: 9, minutes: 30 }),
    ev('ipc.room-state', 'iso-a1-1', at('2026-11-05', '08:00'), { state: 'free' }),
    ev('ipc.room-state', 'iso-a1-2', at('2026-11-05', '08:00'), { state: 'in-use' }),
    ev('ipc.room-state', 'iso-ed-1', at('2026-11-05', '08:00'), { state: 'closed', reason: 'Ventilation fault' }, 'ae-nic'),
    ev('ipc.room-state', 'iso-ed-2', at('2026-11-05', '08:00'), { state: 'cleaning' }, 'ae-nic'),
    ev('ipc.room-state', 'iso-ed-2', at('2026-11-05', '09:00'), { state: 'free' }, 'ae-nic'),
    // Not the right shape (an edited import): left out.
    ev('ipc.round-recorded', 'ipc-00007', at('2026-11-05', '11:00'), { audit: 'hand-hygiene', areaId: 'ward-a1', opportunities: 5, done: 6, minutes: 10 }),
    ev('ipc.room-state', 'iso-b1-1', at('2026-11-05', '11:00'), { state: 'closed', reason: 'Someone said so' }),
  ];
}
const NOV = { since: at('2026-11-01', '00:00'), until: at('2026-12-01', '00:00'), offsetMinutes: OFFSET };

test('the four measures, recomputed from a hand-built log, with hand-checked numbers', () => {
  const v = deriveIpc(handLog());
  // Hand hygiene in November: (16 + 9) / (20 + 10) = 25 / 30; the voided round and October's are left out.
  const hh = handHygiene(v, NOV);
  assert.deepEqual([hh.numerator, hh.denominator, hh.rounds, hh.minutes, hh.night, hh.weekend], [25, 30, 2, 50, 1, 1]);
  assert.equal(hh.value, 25 / 30);
  assert.equal(handHygiene(v, { ...NOV, areaId: 'ward-a2' }).value, null, 'a voided round counts for nothing');
  assert.deepEqual([handHygiene(v, { offsetMinutes: OFFSET }).numerator, handHygiene(v, { offsetMinutes: OFFSET }).denominator], [33, 40], 'all time: October counts');
  // Environment: met 6 + 7 = 13 of checked 7 + 8 = 15; one not seen; sharps failed twice.
  const env = environmentScore(v, NOV);
  assert.deepEqual([env.numerator, env.denominator, env.rounds, env.notSeen, env.failed], [13, 15, 2, 1, { sharps: 2 }]);
  // Rooms now: free iso-a1-1 and iso-ed-2 (2), in service 3 (iso-ed-1 closed), 10 not recorded (iso-b1-1's closure had no listed reason).
  const a = isolationAvailability(v);
  assert.deepEqual([a.numerator, a.denominator, a.closed, a.notRecorded, a.inUse, a.cleaning], [2, 3, 1, ISOLATION_ROOMS.length - 4, 1, 0]);
  assert.equal(v.rooms.get('iso-ed-2').since, at('2026-11-05', '09:00'));
  // Areas audited for hand hygiene this month: ward-a1 only (ward-a2's round was voided; the department's was in October).
  const c = areasAudited(v, { areas: AREAS, today: '2026-11-20', offsetMinutes: OFFSET });
  assert.deepEqual([c.numerator, c.denominator, c.notAudited], [1, 3, ['ward-a2', 'dept-emergency']]);
  // Asks: the voided round answers nothing; the environment round answers its ask.
  assert.deepEqual(v.asks.map((x) => [x.id, x.answeredBy]), [['ask-00002', 'ipc-00006'], ['ask-00001', null]]);
  assert.equal(v.rounds.has('ipc-00007'), false, 'more done than opportunities: left out');
});

test('guide rules: an area not audited this month (from day 10, not where a round is asked for); no isolation room free; the switch', () => {
  const v = deriveIpc(handLog());
  assert.deepEqual(ruleAreaNotAudited(v, { areas: AREAS, today: '2026-11-09', offsetMinutes: OFFSET }), [], 'not before day 10');
  const s = ruleAreaNotAudited(v, { areas: AREAS, today: '2026-11-10', offsetMinutes: OFFSET });
  assert.deepEqual(s.map((x) => x.areaId), ['dept-emergency'], 'ward-a2 already has a round asked for');
  assert.deepEqual(s[0].propose, { command: 'ospeli_ipc_round_ask', input: { areaId: 'dept-emergency', audit: 'hand-hygiene', reason: 'Not audited this month', sourceRule: 'area-not-audited' } });
  assert.match(s[0].basis, /core components/);
  assert.deepEqual(ruleNoIsolationFree(v), []);
  const full = deriveIpc([...handLog(), ev('ipc.room-state', 'iso-a1-1', at('2026-11-06', '08:00'), { state: 'in-use' }), ev('ipc.room-state', 'iso-ed-2', at('2026-11-06', '08:00'), { state: 'cleaning' })]);
  assert.deepEqual(ruleNoIsolationFree(full).map((x) => x.rule), ['no-isolation-room-free']);
  assert.deepEqual(ruleNoIsolationFree(deriveIpc([])), [], 'nothing recorded: no suggestion');
  assert.equal(guideOn([]), true);
  assert.equal(guideOn([ev('ipc.guide-set', 'ipc-guide', NOV.since, { on: false })]), false);
});

// A site with the example hospital's places and no infection prevention history.
const TODAY = '2026-11-16';
async function site({ end = at(TODAY, '10:00') } = {}) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules: false });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}
async function withAgent(core, run, role = 'ipc-nurse') {
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'ipc-bot', role, wards, days: 30 }, 'coo');
  return { type: 'agent', role, agent: 'ipc-bot' };
}

test('the ward nurse records a hand hygiene round: counts per area, an instant score, a double tap writes nothing, bad counts refused', async () => {
  const { core, run, advance } = await site();
  const r = await run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 20, done: 17, minutes: 20 }, 'ward-nurse');
  out('ospeli_ipc_round_record', r);
  assert.deepEqual([r.status, r.roundId, r.score], ['done', 'ipc-00001', { value: 17 / 20, numerator: 17, denominator: 20 }]);
  const again = await run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 20, done: 17, minutes: 20 }, 'ward-nurse');
  assert.deepEqual([again.roundId, again.already], ['ipc-00001', true]);
  assert.equal((await core.events({ type: 'ipc.round-recorded' })).length, 1, 'a double tap writes nothing');
  advance(3);
  const second = await run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 20, done: 17, minutes: 20 }, 'ward-nurse');
  assert.equal(second.roundId, 'ipc-00002', 'the same counts later are a new round');
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 5, done: 6, minutes: 10 }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 5, minutes: 10 }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 0, done: 0, minutes: 10 }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 5, done: 5, minutes: 10, items: { sink: 'met' } }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 5, done: 5, minutes: 10, staffName: 'A' }, 'ward-nurse'), code('invalid-input'), 'a field it does not know');
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 5, done: 5, minutes: 10 }, 'porter'), code('forbidden'));
  // A made-up area is not echoed back.
  const err = await run('ospeli_ipc_round_record', { areaId: 'john-smith', audit: 'hand-hygiene', opportunities: 5, done: 5, minutes: 10 }, 'ward-nurse').catch((e) => e);
  assert.ok(code('not-found')(err));
  assert.doesNotMatch(err.message, /john/);
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'store-main', audit: 'hand-hygiene', opportunities: 5, done: 5, minutes: 10 }, 'ward-nurse'), code('not-found'), 'only areas on the list');
  const board = await run('ospeli_ipc_board', {}, 'ward-nurse');
  out('ospeli_ipc_board', board);
  const a1 = board.areas.find((a) => a.id === 'ward-a1');
  assert.deepEqual([a1.handHygiene.numerator, a1.handHygiene.denominator, a1.handHygiene.rounds], [34, 40, 2]);
  const entry = (await core.auditLog()).filter((x) => x.action === 'ipc.round-recorded').at(-1);
  assert.deepEqual([entry.actorType, entry.actorRole], ['human', 'ward-nurse']);
});

test('an environment round: each item met, not met or not seen; at least one checked; the score and what failed', async () => {
  const { run } = await site();
  const items = { sink: 'met', 'hand-rub': 'met', 'gloves-aprons': 'met', sharps: 'not-met', waste: 'met', 'clean-used': 'met', equipment: 'not-seen', surfaces: 'met' };
  const r = await run('ospeli_ipc_round_record', { areaId: 'dept-emergency', audit: 'environment', items }, 'ae-nic');
  assert.deepEqual(r.score, { value: 6 / 7, numerator: 6, denominator: 7 });
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'environment', items: { sink: 'not-seen' } }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'environment', items: { sink: 'met', 'the bins': 'met' } }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'environment', items: { sink: 'fine' } }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'environment', items: { sink: 'met' }, opportunities: 3 }, 'ward-nurse'), code('invalid-input'));
  const res = await run('ospeli_ipc_results', {}, 'ipc-lead');
  out('ospeli_ipc_results', res);
  const k = res.kpis.find((x) => x.id === 'environment-score');
  assert.deepEqual([k.numerator, k.denominator], [6, 7]);
  assert.deepEqual(res.rounds[0].failed, ['sharps']);
  for (const x of res.kpis) assert.ok(x.source && x.definition, `${x.id} has a definition and a source`);
});

test('the witness rule: an audit observation and a room state are for people only; an agent is refused and nothing is queued', async () => {
  const { core, run } = await site();
  const bot = await withAgent(core, run);
  const n = await core.eventCount();
  for (const [name, input] of [
    ['ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 10, done: 9, minutes: 20 }],
    ['ospeli_ipc_room_set', { roomId: 'iso-a1-1', state: 'free' }],
  ]) {
    const err = await run(name, input, bot).catch((e) => e);
    assert.ok(code('forbidden')(err), name);
    assert.equal(err.detail?.witness, true, `${name} is a witness command`);
    assert.equal(commandByName(name).witness, true);
  }
  for (const name of ['ospeli_ipc_round_void', 'ospeli_ipc_guide_set']) assert.equal(commandByName(name).agents, false, `${name} is people only`);
  assert.equal(await core.eventCount(), n, 'nothing recorded');
  assert.deepEqual((await run('ospeli_proposals_list', { status: 'pending' }, 'ipc-lead')).proposals, [], 'nothing queued');
});

test('isolation rooms: a state with time in state, never who; closed needs a picked reason; the same state again writes nothing', async () => {
  const { core, run, advance } = await site();
  let b = await run('ospeli_ipc_board', {}, 'bed-manager');
  assert.equal(b.rooms.length, ISOLATION_ROOMS.length);
  assert.ok(b.rooms.every((r) => r.state === null), 'not recorded yet');
  await run('ospeli_ipc_room_set', { roomId: 'iso-a1-1', state: 'in-use' }, 'ward-nurse');
  advance(30);
  await run('ospeli_ipc_room_set', { roomId: 'iso-a1-1', state: 'in-use' }, 'ward-nurse');
  assert.equal((await core.events({ type: 'ipc.room-state' })).length, 1, 'the same state again writes nothing');
  await assert.rejects(run('ospeli_ipc_room_set', { roomId: 'iso-a1-1', state: 'closed' }, 'ward-nurse'), code('invalid-input'), 'closed needs a reason');
  await assert.rejects(run('ospeli_ipc_room_set', { roomId: 'iso-a1-1', state: 'free', reason: 'Repair work' }, 'ward-nurse'), code('invalid-input'), 'a reason only with closed');
  await assert.rejects(run('ospeli_ipc_room_set', { roomId: 'iso-a1-1', state: 'free', expectedState: 'cleaning' }, 'ward-nurse'), code('conflict'), 'someone changed it since');
  await assert.rejects(run('ospeli_ipc_room_set', { roomId: 'iso-zz-9', state: 'free' }, 'ward-nurse'), code('invalid-input'), 'rooms are a pick list');
  await assert.rejects(run('ospeli_ipc_room_set', { roomId: 'iso-a1-1', state: 'free', patientCode: 'P1' }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_ipc_room_set', { roomId: 'iso-a1-1', state: 'free' }, 'porter'), code('forbidden'));
  await run('ospeli_ipc_room_set', { roomId: 'iso-ed-1', state: 'closed', reason: 'Ventilation fault' }, 'ae-nic');
  b = await run('ospeli_ipc_board', {}, 'bed-manager');
  out('ospeli_ipc_board', b);
  const r = b.rooms.find((x) => x.id === 'iso-a1-1');
  assert.deepEqual([r.state, r.stateWord, r.minutesInState], ['in-use', 'In use', 30]);
  assert.equal(b.rooms.find((x) => x.id === 'iso-ed-1').reason, 'Ventilation fault');
  assert.deepEqual([b.availability.numerator, b.availability.denominator, b.availability.closed], [0, 1, 1]);
  for (const k of Object.keys(r)) assert.doesNotMatch(k, /patient|person|staff|who|infection|diagnos|occupant/i, `room field ${k}`);
});

test('a round taken back: people only, with a picked reason, once, within 7 days; it leaves every measure', async () => {
  const { run, advance } = await site();
  const { roundId } = await run('ospeli_ipc_round_record', { areaId: 'ward-a2', audit: 'hand-hygiene', opportunities: 10, done: 5, minutes: 20 }, 'ward-nurse');
  await assert.rejects(run('ospeli_ipc_round_void', { roundId, reason: 'Did not like it' }, 'ward-nurse'), code('invalid-input'));
  await run('ospeli_ipc_round_void', { roundId, reason: 'Wrong area' }, 'ward-nurse');
  await assert.rejects(run('ospeli_ipc_round_void', { roundId, reason: 'Wrong area' }, 'ward-nurse'), code('conflict'));
  const res = await run('ospeli_ipc_results', {}, 'ipc-lead');
  assert.equal(res.kpis.find((x) => x.id === 'hand-hygiene-compliance').denominator, 0);
  assert.equal(res.rounds.find((x) => x.id === roundId).voided.reason, 'Wrong area');
  const late = await run('ospeli_ipc_round_record', { areaId: 'ward-a2', audit: 'hand-hygiene', opportunities: 10, done: 5, minutes: 20 }, 'ward-nurse');
  advance(8 * 24 * 60);
  await assert.rejects(run('ospeli_ipc_round_void', { roundId: late.roundId, reason: 'Entered by mistake' }, 'ward-nurse'), code('conflict'));
  await assert.rejects(run('ospeli_ipc_round_void', { roundId: 'ipc-99999', reason: 'Entered by mistake' }, 'ward-nurse'), code('not-found'));
});

// #296 panel blocker 3: a ward must not remove a low audit of itself that the infection prevention team recorded.
test('who may take a round back: the role that recorded it, or the infection prevention team; a ward nurse is refused on the IPC nurse\'s round and nothing is written', async () => {
  const { core, run } = await site();
  const voids = async () => (await core.events({ type: 'ipc.round-voided' })).length;
  const theirs = await run('ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 10, done: 6, minutes: 20 }, 'ipc-nurse');
  const n = await voids();
  const nAudit = (await core.auditLog()).length;
  for (const role of ['ward-nurse', 'ae-nic']) {
    await assert.rejects(run('ospeli_ipc_round_void', { roundId: theirs.roundId, reason: 'Entered by mistake' }, role), (err) => code('forbidden')(err) && !err.message.includes(theirs.roundId));
  }
  assert.equal(await voids(), n, 'nothing written');
  assert.equal((await core.auditLog()).length, nAudit, 'no audit entry');
  // The same role (a colleague on the same shift), and the infection prevention team, may.
  const ward = await run('ospeli_ipc_round_record', { areaId: 'ward-a2', audit: 'hand-hygiene', opportunities: 8, done: 7, minutes: 20 }, 'ward-nurse');
  assert.equal((await run('ospeli_ipc_round_void', { roundId: ward.roundId, reason: 'Wrong area' }, 'ward-nurse')).status, 'done');
  const ward2 = await run('ospeli_ipc_round_record', { areaId: 'ward-a3', audit: 'hand-hygiene', opportunities: 8, done: 7, minutes: 20 }, 'ward-nurse');
  assert.equal((await run('ospeli_ipc_round_void', { roundId: ward2.roundId, reason: 'Counted twice' }, 'ipc-lead')).status, 'done');
  assert.equal((await run('ospeli_ipc_round_void', { roundId: theirs.roundId, reason: 'Entered by mistake' }, 'ipc-lead')).status, 'done');
  assert.equal(await voids(), n + 3);
});

test('ask for a round: a person asks; an agent may only propose it from a guide rule, with reason and source, behind the switch; a person accepts', async () => {
  const { core, run } = await site();
  const p1 = await run('ospeli_ipc_round_ask', { areaId: 'dept-emergency', audit: 'environment', reason: 'Asked by the infection prevention lead' }, 'ipc-lead');
  out('ospeli_ipc_round_ask', p1);
  await assert.rejects(run('ospeli_ipc_round_ask', { areaId: 'dept-emergency', audit: 'environment', reason: 'Asked by the infection prevention lead' }, 'ipc-nurse'), code('conflict'), 'already asked');
  await assert.rejects(run('ospeli_ipc_round_ask', { areaId: 'ward-a1', audit: 'environment', reason: 'Asked by the infection prevention lead' }, 'ward-nurse'), code('forbidden'));
  // The board shows it to the ward; a round there answers it.
  let b = await run('ospeli_ipc_board', {}, 'ae-nic');
  assert.deepEqual(b.areas.find((a) => a.id === 'dept-emergency').asks.map((a) => a.audit), ['environment']);
  await run('ospeli_ipc_round_record', { areaId: 'dept-emergency', audit: 'environment', items: { sink: 'met' } }, 'ae-nic');
  b = await run('ospeli_ipc_board', {}, 'ae-nic');
  assert.deepEqual(b.areas.find((a) => a.id === 'dept-emergency').asks, []);
  // On the 16th no area has a hand hygiene round: the guide suggests asking, with a proposal shape.
  assert.ok(b.guide.suggestions.some((s) => s.rule === 'area-not-audited' && s.areaId === 'ward-a1'));
  const bot = await withAgent(core, run);
  await assert.rejects(run('ospeli_ipc_round_ask', { areaId: 'ward-a1', audit: 'hand-hygiene', reason: 'Not audited this month' }, bot), code('forbidden'), 'an agent names the rule it follows');
  const n = await core.eventCount();
  const p = await run('ospeli_ipc_round_ask', { areaId: 'ward-a1', audit: 'hand-hygiene', reason: 'Not audited this month', sourceRule: 'area-not-audited' }, bot);
  assert.equal(p.status, 'proposed');
  assert.deepEqual([p.proposal.input.reason, p.proposal.input.sourceRule], ['Not audited this month', 'area-not-audited']);
  assert.equal(await core.eventCount(), n, 'nothing recorded until a person accepts');
  // A rule that does not fire for that area: refused, not queued.
  await run('ospeli_ipc_round_record', { areaId: 'ward-a2', audit: 'hand-hygiene', opportunities: 4, done: 4, minutes: 10 }, 'ward-nurse');
  await assert.rejects(run('ospeli_ipc_round_ask', { areaId: 'ward-a2', audit: 'hand-hygiene', reason: 'Not audited this month', sourceRule: 'area-not-audited' }, bot), code('conflict'));
  await run('ospeli_proposals_accept', { id: p.proposal.id }, 'ipc-nurse');
  const asked = (await core.events({ type: 'ipc.round-asked' })).at(-1);
  assert.deepEqual([asked.data.areaId, asked.data.sourceRule, asked.actorRole], ['ward-a1', 'area-not-audited', 'ipc-nurse']);
  const entry = (await core.auditLog()).filter((x) => x.action === 'ipc.round-asked').at(-1);
  assert.equal(entry.actorType, 'human');
  // Behind the switch: with the guide off an agent cannot propose from it, and the board shows no suggestion.
  await assert.rejects(run('ospeli_ipc_guide_set', { on: false }, 'ipc-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_ipc_guide_set', { on: false }, { type: 'agent', role: 'ipc-lead', agent: 'ipc-bot' }), (e) => e instanceof CommandError);
  await run('ospeli_ipc_guide_set', { on: false }, 'ipc-lead');
  await assert.rejects(run('ospeli_ipc_guide_set', { on: false }, 'ipc-lead'), code('conflict'));
  await assert.rejects(run('ospeli_ipc_round_ask', { areaId: 'ward-a3', audit: 'hand-hygiene', reason: 'Not audited this month', sourceRule: 'area-not-audited' }, bot), code('conflict'));
  b = await run('ospeli_ipc_board', {}, 'ipc-nurse');
  assert.deepEqual([b.guide.on, b.guide.suggestions], [false, []]);
  // With the guide off, a person still records rounds and asks for one.
  await run('ospeli_ipc_round_ask', { areaId: 'ward-a3', audit: 'hand-hygiene', reason: 'Asked by the infection prevention lead' }, 'ipc-lead');
  const r = await run('ospeli_ipc_results', { format: 'short' }, 'ipc-lead');
  out('ospeli_ipc_results', r);
  assert.equal(r.guide.on, false);
});

test('follow-up actions from an audit round use the shared action object: owner role, due date, done by a person, checked by the infection prevention team', async () => {
  const { core, run } = await site();
  const { roundId } = await run('ospeli_ipc_round_record', { areaId: 'ward-b1', audit: 'environment', items: { sharps: 'not-met', sink: 'met' } }, 'ward-nurse');
  assert.deepEqual(pack.ACTION_SOURCES.map((s) => s.kind), ['audit']);
  const a = await run('ospeli_actions_create', { title: 'Swap the full sharps bin in the clean utility room', ownerRole: 'ward-nurse', source: { kind: 'audit', id: roundId }, dueDate: '2026-11-18', placeId: 'ward-b1' }, 'ward-nurse');
  const bot = await withAgent(core, run);
  const p = await run('ospeli_actions_create', { title: 'Recheck the sharps bins on the ward', ownerRole: 'ipc-nurse', source: { kind: 'audit', id: roundId }, placeId: 'ward-b1' }, bot);
  assert.equal(p.status, 'proposed', 'an agent proposes an action; a person decides');
  await assert.rejects(run('ospeli_actions_status', { actionId: a.actionId, status: 'done' }, bot), code('forbidden'));
  await run('ospeli_actions_status', { actionId: a.actionId, status: 'done' }, 'ward-nurse');
  await assert.rejects(run('ospeli_actions_check', { actionId: a.actionId, result: 'worked' }, 'ward-nurse'), code('forbidden'));
  await run('ospeli_actions_check', { actionId: a.actionId, result: 'worked' }, 'ipc-lead');
  const res = await run('ospeli_ipc_results', {}, 'ipc-lead');
  const row = res.rounds.find((x) => x.id === roundId);
  assert.deepEqual([row.actions.total, row.actions.open, row.actions.done], [1, 0, 1]);
  const list = await run('ospeli_actions_list', { sourceKind: 'audit', sourceId: roundId, status: 'all' }, 'ipc-nurse');
  assert.equal(list.total, 1);
});

test('the synthetic history: rounds, rooms and asks replay; only picks and roles; reads match their schemas', async () => {
  const end = '2026-11-20T14:00:00.000Z';
  const { events } = generateHospital({ end });
  const mine = events.filter((e) => e.type.startsWith('ipc.'));
  assert.ok(mine.length > 40, `${mine.length} events`);
  for (const e of mine) assert.ok(['ward-nurse', 'ae-nic', 'ipc-nurse', 'ipc-lead'].includes(e.actorRole), e.actorRole);
  for (const e of mine) for (const k of Object.keys(e.data || {})) assert.doesNotMatch(k, /name|patient|staff|phone|email/i);
  const v = deriveIpc(mine);
  assert.equal(v.list.length, mine.filter((e) => e.type === 'ipc.round-recorded').length, 'every round is the right shape');
  const hh = handHygiene(v, { offsetMinutes: OFFSET });
  assert.ok(hh.value > 0.5 && hh.value < 0.95, `compliance ${hh.value}`);
  assert.ok(hh.night >= 1 && hh.weekend >= 1, 'some rounds at night and at weekends');
  assert.ok(v.rooms.size >= 10, 'most rooms have a state');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(end) });
  await loadSyntheticHospital(core, { end, modules: true });
  const b = await runCommand(core, 'ospeli_ipc_board', {}, human('ward-nurse'));
  out('ospeli_ipc_board', b);
  assert.ok(b.areas.length >= 9);
  const r = await runCommand(core, 'ospeli_ipc_results', {}, human('ipc-lead'));
  out('ospeli_ipc_results', r);
  assert.equal(r.kpis.length, 4);
});
