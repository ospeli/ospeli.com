// Maternity and children's flow (A7), slice 3: the children's side. The neonatal unit charge nurse
// records that a baby left the neonatal care spaces for another unit, in taps: where to (a generic
// pick) and why (a pick). People only (the witness rule, #227: a person who was there records it).
// A double tap is asked about ("Is this another baby?"); a slip is taken back with Undo within 10
// minutes (a new event naming the step's seq; nothing erased). The transfers log and the measure
// "Transfers out for capacity" are recomputed from the event log with hand-checked numbers.
// Attack tests. Synthetic data only; a role is recorded, never a person; no name, age or clinical detail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName, describeCommand } from '../../web/app/core/commands.js';
import { findIdentifierFields } from '../../web/app/core/core.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/maternity/commands.js';
import { transfersOutOf, transfersForCapacity, TRANSFER_REASONS, TRANSFER_PLACES, CAPACITY_REASONS } from '../../web/app/modules/maternity/logic.js';

const NOW = '2026-12-04T18:00:00.000Z';
const SINCE = '2026-12-04T00:00:00.000Z';
const UNIT = 'ward-c1';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);
const T = (hhmm, day = '2026-12-04') => `${day}T${hhmm}:00.000Z`;
let seq = 0;
const ev = (type, at, data = null, actorRole = 'neonatal-nic', subject = UNIT) => ({ seq: ++seq, type, subject, actorRole, at, data });

// ---- a day of transfers out, built by hand ----
// 23:00 the day before: no care space (before the period: left out)
// 02:00 no care space            -> capacity
// 05:00 care not offered here    -> not capacity
// 08:00 no care space, taken back at 08:04 (a slip): left out, counted beside
// 11:00 going back nearer home   -> not capacity
// 14:00 no care space            -> capacity
// 16:00 not enough staff         -> not capacity (only "no care space free" is for capacity)
// another unit (ward-c2) 09:00 no care space: not this unit's
// a take-back naming a seq that is not a transfer: ignored
function handLog() {
  seq = 0;
  const E = [];
  E.push(ev('maternity.transfer-out', T('23:00', '2026-12-03'), { reason: 'no-care-space', to: 'network' }));
  E.push(ev('maternity.transfer-out', T('02:00'), { reason: 'no-care-space', to: 'network' }));
  E.push(ev('maternity.transfer-out', T('05:00'), { reason: 'care-not-here', to: 'specialist' }, 'bed-manager'));
  const slip = ev('maternity.transfer-out', T('08:00'), { reason: 'no-care-space', to: 'network' }); E.push(slip);
  E.push(ev('maternity.transfer-taken-back', T('08:04'), { seq: slip.seq }));
  E.push(ev('maternity.transfer-out', T('09:00'), { reason: 'no-care-space', to: 'network' }, 'neonatal-nic', 'ward-c2'));
  E.push(ev('maternity.transfer-taken-back', T('09:30'), { seq: 999 }));
  E.push(ev('maternity.transfer-out', T('11:00'), { reason: 'nearer-home', to: 'other-unit' }));
  E.push(ev('maternity.transfer-out', T('14:00'), { reason: 'no-care-space', to: 'specialist' }, 'midwife-in-charge'));
  E.push(ev('maternity.transfer-out', T('16:00'), { reason: 'staffing', to: 'network' }));
  E.push(ev('maternity.transfer-out', T('17:00'), { reason: 'Mrs Example, cot 3', to: 'network' })); // off the list: ignored
  return E;
}

test('the transfers log and "Transfers out for capacity", recomputed from a hand-built log, with hand-checked numbers', () => {
  const E = handLog();
  const list = transfersOutOf(E, UNIT);
  assert.deepEqual(list.map((x) => [x.at.slice(11, 16), x.reason, x.to, x.takenBack]), [
    ['23:00', 'no-care-space', 'network', false], ['02:00', 'no-care-space', 'network', false], ['05:00', 'care-not-here', 'specialist', false],
    ['08:00', 'no-care-space', 'network', true], ['11:00', 'nearer-home', 'other-unit', false], ['14:00', 'no-care-space', 'specialist', false],
    ['16:00', 'staffing', 'network', false]]);
  assert.equal(list[2].byRole, 'bed-manager', 'a role, never a person');
  assert.deepEqual(CAPACITY_REASONS, ['no-care-space']);
  // In 00:00-18:00: 02:00, 05:00, 11:00, 14:00, 16:00 = 5 transfers out; 2 for want of a care space = 0.4.
  assert.deepEqual(transfersForCapacity(E, { since: SINCE, until: NOW, unitId: UNIT }), { value: 0.4, numerator: 2, denominator: 5, takenBack: 1, byReason: { 'no-care-space': 2, staffing: 1, 'care-not-here': 1, 'nearer-home': 1, other: 0 } });
  // The other unit: one, for capacity.
  assert.deepEqual(transfersForCapacity(E, { since: SINCE, until: NOW, unitId: 'ward-c2' }).value, 1);
  // A period with none: no data, not 0%.
  assert.deepEqual(transfersForCapacity(E, { since: T('17:30'), until: NOW, unitId: UNIT }), { value: null, numerator: 0, denominator: 0, takenBack: 0, byReason: { 'no-care-space': 0, staffing: 0, 'care-not-here': 0, 'nearer-home': 0, other: 0 } });
});

test('the measure is registered with the other maternity measures, with a definition and a source', () => {
  const k = pack.KPIS.find((x) => x.id === 'transfers-out-capacity');
  assert.ok(k, 'registered');
  assert.equal(k.name, 'Transfers out for capacity');
  assert.equal(k.unit, '%');
  for (const f of ['definition', 'counts', 'outOf', 'leavesOut', 'source', 'targetText']) assert.ok(k[f], f);
  assert.equal(k.source, 'local definition');
  assert.equal(k.target, null);
});

async function site(events = [], { modules = false, end = NOW } = {}) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules });
  if (events.length) await core.appendEvents(events, 'system', 'hand-built maternity history');
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * 60e3; } };
}

test('the neonatal unit charge nurse records a baby transferred out, is asked about a double tap, takes a slip back with Undo; the log and the measure follow', async () => {
  const { core, run, advance } = await site();
  let log = await run('ospeli_maternity_transfers', {}, 'neonatal-nic');
  out('ospeli_maternity_transfers', log);
  assert.deepEqual([log.total, log.kpi.id, log.kpi.value], [0, 'transfers-out-capacity', null]);
  assert.deepEqual(Object.keys(log.picks.reasons), Object.keys(TRANSFER_REASONS));
  assert.deepEqual(Object.keys(log.picks.places), Object.keys(TRANSFER_PLACES));

  const a = await run('ospeli_maternity_transfer_out', { reason: 'no-care-space', to: 'network' }, 'neonatal-nic');
  out('ospeli_maternity_transfer_out', a);
  assert.deepEqual([a.status, a.unitId, a.reason, a.to, a.events.length], ['done', UNIT, 'no-care-space', 'network', 1]);
  // The same again a moment later: asked, not written (twins are real, so "yes" sends it again).
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_maternity_transfer_out', { reason: 'no-care-space', to: 'network' }, 'neonatal-nic'), (e) => code('conflict')(e) && e.detail?.confirm === 'again');
  assert.equal(await core.eventCount(), n, 'a double tap writes nothing');
  const b = await run('ospeli_maternity_transfer_out', { reason: 'no-care-space', to: 'network', again: true }, 'neonatal-nic');
  assert.equal(b.status, 'done');
  // A different pick is not a double tap.
  const c = await run('ospeli_maternity_transfer_out', { reason: 'care-not-here', to: 'specialist' }, 'neonatal-nic');

  log = await run('ospeli_maternity_transfers', {}, 'ops-manager');
  assert.deepEqual([log.total, log.kpi.numerator, log.kpi.denominator, log.kpi.value], [3, 2, 3, 66.7]);
  assert.deepEqual(log.transfers.map((x) => x.reason), ['care-not-here', 'no-care-space', 'no-care-space'], 'newest first');
  assert.deepEqual([log.transfers[0].reasonWord, log.transfers[0].toWord, log.transfers[0].recordedByName, log.transfers[0].forCapacity], [TRANSFER_REASONS['care-not-here'], TRANSFER_PLACES.specialist, 'Neonatal unit charge nurse', false]);
  assert.equal(log.transfers[0].undoSeq, c.events[0], 'a fresh step can be taken back');

  // Undo the slip: a new event, nothing erased; the log and the measure leave it out.
  const u = await run('ospeli_maternity_transfer_undo', { seq: b.events[0] }, 'neonatal-nic');
  out('ospeli_maternity_transfer_undo', u);
  assert.equal(u.status, 'done');
  await assert.rejects(run('ospeli_maternity_transfer_undo', { seq: b.events[0] }, 'neonatal-nic'), code('conflict'), 'taken back already');
  log = await run('ospeli_maternity_transfers', {}, 'ops-manager');
  assert.deepEqual([log.total, log.kpi.numerator, log.kpi.denominator, log.kpi.takenBack], [2, 1, 2, 1]);
  assert.equal((await core.events({ type: 'maternity.transfer-out' })).length, 3, 'nothing erased');
  // After 10 minutes a step stays.
  advance(11);
  await assert.rejects(run('ospeli_maternity_transfer_undo', { seq: a.events[0] }, 'neonatal-nic'), code('conflict'));
  log = await run('ospeli_maternity_transfers', {}, 'ops-manager');
  assert.ok(log.transfers.every((x) => x.undoSeq == null), 'no undo offered after the window');

  for (const e of await core.events({ type: ['maternity.transfer-out', 'maternity.transfer-taken-back'] })) {
    assert.equal(e.actorRole, 'neonatal-nic');
    assert.deepEqual(findIdentifierFields({ entities: [], events: [e] }), []);
  }
  const audit = (await core.auditLog()).filter((x) => x.action.startsWith('maternity.transfer'));
  assert.deepEqual(audit.map((x) => x.action), ['maternity.transfer-out', 'maternity.transfer-out', 'maternity.transfer-out', 'maternity.transfer-taken-back']);
});

test('who may: the neonatal unit charge nurse, the charge midwife and the flow coordinator record; everyone reads', async () => {
  const { run } = await site();
  for (const r of ['ward-nurse', 'ops-manager', 'cleaner']) await assert.rejects(run('ospeli_maternity_transfer_out', { reason: 'other', to: 'network' }, r), code('forbidden'), r);
  for (const r of ['neonatal-nic', 'midwife-in-charge', 'bed-manager']) assert.equal((await run('ospeli_maternity_transfer_out', { reason: 'other', to: 'network', again: true }, r)).status, 'done', r);
  const x = await run('ospeli_maternity_transfer_out', { reason: 'staffing', to: 'network' }, 'bed-manager');
  await assert.rejects(run('ospeli_maternity_transfer_undo', { seq: x.events[0] }, 'ward-nurse'), code('forbidden'));
  for (const r of ['ward-nurse', 'ops-manager', 'coo']) assert.equal((await run('ospeli_maternity_transfers', {}, r)).total, 4, r);
});

test('attack: a reason or place off the list, typed text, a made-up unit, an unknown field, an undo of another kind of event or another unit', async () => {
  const { core, run } = await site();
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_maternity_transfer_out', { reason: 'Baby Example, 2 days old', to: 'network' }, 'neonatal-nic'), code('invalid-input'));
  await assert.rejects(run('ospeli_maternity_transfer_out', { reason: 'other', to: 'St Example Hospital' }, 'neonatal-nic'), code('invalid-input'));
  await assert.rejects(run('ospeli_maternity_transfer_out', { reason: 'other' }, 'neonatal-nic'), code('invalid-input'), 'where to is required');
  await assert.rejects(run('ospeli_maternity_transfer_out', { to: 'network' }, 'neonatal-nic'), code('invalid-input'), 'why is required');
  await assert.rejects(run('ospeli_maternity_transfer_out', { reason: 'other', to: 'network', age: 2 }, 'neonatal-nic'), code('invalid-input'), 'no age, no other field');
  await assert.rejects(run('ospeli_maternity_transfer_out', { reason: 'other', to: 'network', note: 'call 555 0100' }, 'neonatal-nic'), code('invalid-input'));
  await assert.rejects(run('ospeli_maternity_transfer_out', { unitId: 'ward-a1', reason: 'other', to: 'network' }, 'neonatal-nic'), code('not-found'));
  await assert.rejects(run('ospeli_maternity_transfer_out', { unitId: 'ward-zz9', reason: 'other', to: 'network' }, 'neonatal-nic'), (e) => e instanceof CommandError && !/ward-zz9/.test(e.message));
  await assert.rejects(run('ospeli_maternity_transfer_undo', { seq: 999999 }, 'neonatal-nic'), (e) => e instanceof CommandError && !/999999/.test(e.message));
  const k = await run('ospeli_maternity_counts_set', { roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }, 'neonatal-nic');
  await assert.rejects(run('ospeli_maternity_transfer_undo', { seq: k.events[0] }, 'neonatal-nic'), code('conflict'), 'a counts event is not a transfer');
  const c = await run('ospeli_maternity_close', { reason: 'staffing', decidedBy: 'midwife-in-charge' }, 'midwife-in-charge');
  await assert.rejects(run('ospeli_maternity_transfer_undo', { seq: c.events[0] }, 'neonatal-nic'), code('conflict'), 'a closure is not a transfer');
  await assert.rejects(run('ospeli_maternity_transfers', { days: 400 }, 'ops-manager'), code('invalid-input'));
  assert.equal(await core.eventCount(), n + 2, 'only the counts and the closure were written');
});

test('witness rule: an agent cannot record a transfer out (refused, nothing queued); Undo is people only', async () => {
  const { core, run } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'flow-bot', role: 'bed-manager', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'bed-manager', agent: 'flow-bot' };
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_maternity_transfer_out', { reason: 'no-care-space', to: 'network' }, bot), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true);
  assert.equal(await core.eventCount(), n, 'nothing written, nothing queued');
  assert.equal((await run('ospeli_proposals_list', {}, 'bed-manager')).proposals.filter((p) => p.command.startsWith('ospeli_maternity_transfer')).length, 0);
  const x = await run('ospeli_maternity_transfer_out', { reason: 'no-care-space', to: 'network' }, 'neonatal-nic');
  await assert.rejects(run('ospeli_maternity_transfer_undo', { seq: x.events[0] }, bot), code('forbidden'));
  assert.equal(describeCommand('ospeli_maternity_transfer_out').agentsMayCall, false);
  assert.equal(describeCommand('ospeli_maternity_transfer_undo').agentsMayCall, false);
  assert.equal(describeCommand('ospeli_maternity_transfers').agentsMayCall, true);
});

test('the synthetic history holds a few transfers out, each with listed picks and a role, and the board still reads', async () => {
  const g = generateHospital({ end: NOW });
  const list = transfersOutOf(g.events.filter((e) => e.type.startsWith('maternity.transfer')), UNIT);
  assert.ok(list.length >= 3 && list.length <= 12, `${list.length} transfers out in thirty days`);
  for (const x of list) { assert.ok(TRANSFER_REASONS[x.reason]); assert.ok(TRANSFER_PLACES[x.to]); assert.ok(['neonatal-nic', 'midwife-in-charge', 'bed-manager'].includes(x.byRole)); }
  const { run } = await site([], { modules: true });
  const log = await run('ospeli_maternity_transfers', {}, 'ops-manager');
  out('ospeli_maternity_transfers', log);
  assert.ok(log.total >= 1 && log.kpi.value != null);
});
