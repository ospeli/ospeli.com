// Issue ospeli/ospeli#216 point 1: on the driver's screen "Arrived at pickup", "Departed", "Arrived
// at destination" and "Handed over" each saved on one tap with no way back, and those times feed
// transfer wait, on-time pickup, time on the vehicle and handover time. A step tapped by mistake can
// now be undone by a person for a few minutes (ospeli_transfers_step_undo): the journey goes back to
// the step before, the step can be tapped again, and the measures follow. Append-only: the step and
// the undo both stay in the log (a new event, transfers.step-undone; nothing is edited or removed).
// People only: an agent cannot have seen it (#227). Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName, describeCommand } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import {
  deriveTransfers, transferWait, onTimePickup, handoverTime, vehicleTime, STEP_UNDO_MINUTES, STEP_UNDO_REASONS,
} from '../../web/app/modules/transfers/logic.js';

const END = '2026-11-06T18:00:00.000Z'; // 14:00 at the example site: the day shift
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'transfer-bot') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const UNDO = 'ospeli_transfers_step_undo';

async function site() {
  let t = Date.parse(END); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end: END });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}
const ASK = { type: 'discharge', fromPlace: 'ward-b1', toOutside: 'home', needed: 'asap', mobility: 'walks', escort: 'none', equipment: ['none'], again: true };
async function given(run) {
  const { transferId } = await run('ospeli_transfers_request', ASK, 'ward-nurse');
  await run('ospeli_transfers_assign', { transferId, vehicleId: 'asset-vehicle-1' }, 'transport-coordinator');
  return transferId;
}
const types = async (core, id) => (await core.events({ subject: id })).map((e) => e.type);
const now = async (core, id) => deriveTransfers(await core.events()).get(id);

test('the undo command exists, is people only (a person who was there), and is run by the roles that tap a step', () => {
  const c = commandByName(UNDO);
  assert.ok(c, `${UNDO} exists`);
  assert.equal(c.kind, 'write');
  assert.equal(c.witness, true, '#227 people only: only a person who was there knows the step did not happen; an agent cannot undo a step, nor propose one');
  assert.deepEqual(c.roles, commandByName('ospeli_transfers_step').roles);
  assert.equal(c.input.additionalProperties, false);
  assert.deepEqual(c.input.required, ['transferId', 'step']);
  assert.deepEqual(c.input.properties.step.enum, ['arrived-pickup', 'departed', 'arrived-destination', 'handed-over']);
  assert.deepEqual(c.input.properties.reason.enum, STEP_UNDO_REASONS);
  assert.equal(STEP_UNDO_MINUTES, 5);
  const d = describeCommand(UNDO);
  assert.equal(d.agentsMayCall, false);
  assert.match(d.summary, /People only/);
});

test('each of the four steps undone within the time: back to the step before, tapped again, both events kept, audit intact', async () => {
  const { core, run, advance } = await site();
  const id = await given(run);
  const STEPS = ['arrived-pickup', 'departed', 'arrived-destination', 'handed-over'];
  const BACK = { 'arrived-pickup': 'assigned', departed: 'at-pickup', 'arrived-destination': 'on-the-way', 'handed-over': 'at-destination' };
  for (const step of STEPS) {
    advance(3);
    await run('ospeli_transfers_step', { transferId: id, step }, 'driver');
    advance(1);
    const out = await run(UNDO, { transferId: id, step, reason: 'Tapped by mistake' }, 'driver');
    assert.deepEqual(validate(commandByName(UNDO).output, out), [], 'answer matches its schema');
    assert.deepEqual([out.status, out.state, out.nextStep], ['done', BACK[step], step]);
    const t = await now(core, id);
    assert.equal(t.steps[step], undefined, `${step} no longer has a time`);
    assert.equal(t.state, BACK[step]);
    // Tapped again for real: it takes the new time.
    advance(2);
    await run('ospeli_transfers_step', { transferId: id, step }, 'driver');
  }
  const t = await now(core, id);
  assert.equal(t.state, 'handed-over');
  assert.equal(t.undone.length, 4, 'every undo is kept on the record');
  const evs = await types(core, id);
  assert.deepEqual(evs.filter((x) => x !== 'transfers.requested' && x !== 'transfers.assigned'),
    STEPS.flatMap((s) => [`transfers.${s}`, 'transfers.step-undone', `transfers.${s}`]), 'append-only: each wrong step, its undo and the step again');
  const ev = (await core.events({ type: 'transfers.step-undone' })).at(-1);
  assert.deepEqual([ev.subject, ev.actorRole, ev.data.step, ev.data.reason, ev.data.vehicle], [id, 'driver', 'handed-over', 'Tapped by mistake', 'asset-vehicle-1']);
  const trail = (await core.auditLog()).filter((a) => a.action === 'transfers.step-undone');
  assert.equal(trail.length, 4);
  assert.deepEqual([trail[0].target, trail[0].actorType, trail[0].actorRole], [id, 'human', 'driver']);
  assert.deepEqual(await core.verifyAudit(), { ok: true });
});

test('refused: not the latest step, after the time, nothing to undo, cancelled, the wrong role, a typed reason; nothing is written', async () => {
  const { core, run, advance } = await site();
  const id = await given(run);
  await assert.rejects(run(UNDO, { transferId: id, step: 'arrived-pickup' }, 'driver'), code('conflict'), 'no step yet');
  await run('ospeli_transfers_step', { transferId: id, step: 'arrived-pickup' }, 'driver');
  advance(1);
  await run('ospeli_transfers_step', { transferId: id, step: 'departed' }, 'driver');
  const n = await core.eventCount();
  await assert.rejects(run(UNDO, { transferId: id, step: 'arrived-pickup' }, 'driver'), (e) => code('conflict')(e) && e.detail.latestStep === 'departed', 'only the latest step');
  await assert.rejects(run(UNDO, { transferId: id, step: 'departed' }, 'ward-nurse'), code('forbidden'), 'a ward cannot undo a driver\'s step');
  await assert.rejects(run(UNDO, { transferId: id, step: 'departed', reason: 'Because Dr Placeholder said so' }, 'driver'), code('invalid-input'), 'the reason is a pick, never typed');
  await assert.rejects(run(UNDO, { transferId: 'trf-09999', step: 'departed' }, 'driver'), code('not-found'));
  advance(STEP_UNDO_MINUTES);
  await assert.rejects(run(UNDO, { transferId: id, step: 'departed' }, 'driver'), (e) => code('conflict')(e) && /5 minutes/.test(e.message), 'after the time the step stands');
  assert.equal(await core.eventCount(), n, 'nothing written by a refusal');
  assert.equal((await now(core, id)).state, 'on-the-way');
  // A second undo of the same step (a double tap) is refused: it is no longer recorded.
  const id2 = await given(run);
  await run('ospeli_transfers_step', { transferId: id2, step: 'arrived-pickup' }, 'driver');
  await run(UNDO, { transferId: id2, step: 'arrived-pickup' }, 'driver');
  await assert.rejects(run(UNDO, { transferId: id2, step: 'arrived-pickup' }, 'driver'), code('conflict'), 'nothing left to undo');
  // A journey cancelled at pickup keeps its arrival.
  await run('ospeli_transfers_step', { transferId: id2, step: 'arrived-pickup' }, 'driver');
  await run('ospeli_transfers_cancel', { transferId: id2, reason: 'patient-not-ready' }, 'transport-coordinator');
  await assert.rejects(run(UNDO, { transferId: id2, step: 'arrived-pickup' }, 'driver'), code('conflict'), 'cancelled');
});

test('agents: refused and nothing queued, whatever their access, also on a dry run', async () => {
  const { core, run } = await site();
  const id = await given(run);
  await run('ospeli_transfers_step', { transferId: id, step: 'arrived-pickup' }, 'driver');
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-b1': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'transfer-bot', role: 'transport-coordinator', wards: ['ward-b1'], days: 30 }, 'coo');
  const n = await core.eventCount();
  const props = (await run('ospeli_proposals_list', {}, 'coo')).total;
  await assert.rejects(run(UNDO, { transferId: id, step: 'arrived-pickup' }, agent('transport-coordinator')), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true);
  await assert.rejects(runCommand(core, UNDO, { transferId: id, step: 'arrived-pickup' }, agent('transport-coordinator'), { dryRun: true }), code('forbidden'));
  assert.equal(await core.eventCount(), n, 'nothing written');
  assert.equal((await run('ospeli_proposals_list', {}, 'coo')).total, props, 'nothing queued');
  assert.equal((await now(core, id)).state, 'at-pickup');
});

test('the vehicle follows: an undone handover puts the journey back on the vehicle\'s jobs, under way', async () => {
  const { run } = await site();
  const id = await given(run);
  for (const step of ['arrived-pickup', 'departed', 'arrived-destination', 'handed-over']) await run('ospeli_transfers_step', { transferId: id, step }, 'driver');
  let jobs = await run('ospeli_transfers_jobs', { vehicleId: 'asset-vehicle-1' }, 'driver');
  assert.equal(jobs.jobs.some((j) => j.id === id), false, 'handed over: off the list');
  await run(UNDO, { transferId: id, step: 'handed-over' }, 'driver');
  jobs = await run('ospeli_transfers_jobs', { vehicleId: 'asset-vehicle-1' }, 'driver');
  const j = jobs.jobs.find((x) => x.id === id);
  assert.deepEqual([j?.state, j?.nextStep?.id], ['at-destination', 'handed-over']);
});

// ---- the measures recount from hand-made logs ----
const at = (hm) => `2026-11-06T${hm}:00.000Z`;
const e = (type, subject, t, data = null, actorRole = 'driver') => ({ type, subject, actorRole, at: t, data });
const ask = (id, t, extra = {}) => e('transfers.requested', id, t, { type: 'discharge', fromPlace: 'ward-a1', toOutside: 'home', needed: 'asap', mobility: 'walks', escort: 'none', equipment: ['none'], ...extra }, 'ward-nurse');
const step = (id, s, t) => e(`transfers.${s}`, id, t, { vehicle: 'v1' });
const undo = (id, s, t) => e('transfers.step-undone', id, t, { step: s, reason: 'Tapped by mistake', vehicle: 'v1' });
const PERIOD = { since: at('08:00'), until: at('20:00') };

test('the measures follow the undo: transfer wait, on-time pickup, time on the vehicle and handover time use the step tapped again, never the undone one', () => {
  const ev = [
    ask('trf-00001', at('09:00')), e('transfers.assigned', 'trf-00001', at('09:05'), { vehicle: 'v1' }, 'transport-coordinator'),
    step('trf-00001', 'arrived-pickup', at('09:10')),
    step('trf-00001', 'departed', at('09:11')), undo('trf-00001', 'departed', at('09:12')), // tapped through by mistake
    step('trf-00001', 'departed', at('09:40')), // the real departure: wait 40 min, not 11
    step('trf-00001', 'arrived-destination', at('10:00')),
    step('trf-00001', 'handed-over', at('10:01')), undo('trf-00001', 'handed-over', at('10:02')),
    step('trf-00001', 'handed-over', at('10:20')), // the real handover: 20 min, not 1
  ];
  const t = deriveTransfers(ev);
  assert.deepEqual([t.get('trf-00001').state, t.get('trf-00001').steps.departed], ['handed-over', at('09:40')]);
  const w = transferWait(t, PERIOD);
  assert.deepEqual([w.value, w.n], [40, 1]);
  assert.deepEqual([vehicleTime(t, PERIOD).value, vehicleTime(t, PERIOD).n], [20, 1]);
  assert.deepEqual([handoverTime(t, PERIOD).value, handoverTime(t, PERIOD).n], [20, 1]);
  // Undone and not tapped again: not counted as departed or handed over at all.
  const open = deriveTransfers(ev.slice(0, 5));
  assert.equal(open.get('trf-00001').state, 'at-pickup');
  assert.equal(transferWait(open, PERIOD).n, 0);
  // On-time pickup: an arrival tapped early by mistake and undone is not the arrival.
  const booked = [
    ask('trf-00002', at('08:00'), { needed: 'booked', bookedFor: at('10:00') }), e('transfers.assigned', 'trf-00002', at('08:30'), { vehicle: 'v1' }, 'transport-coordinator'),
    step('trf-00002', 'arrived-pickup', at('09:00')), undo('trf-00002', 'arrived-pickup', at('09:01')),
    step('trf-00002', 'arrived-pickup', at('10:30')), // really 30 min late
  ];
  const o = onTimePickup(deriveTransfers(booked), PERIOD);
  assert.deepEqual([o.numerator, o.denominator], [0, 1]);
  // An undo that names a step that is not the latest, or comes with no step, changes nothing.
  const odd = deriveTransfers([...ev.slice(0, 4), undo('trf-00001', 'arrived-pickup', at('09:12'))]);
  assert.deepEqual([odd.get('trf-00001').state, odd.get('trf-00001').steps['arrived-pickup']], ['on-the-way', at('09:10')]);
  const none = deriveTransfers([...ev.slice(0, 2), undo('trf-00001', 'arrived-pickup', at('09:06'))]);
  assert.equal(none.get('trf-00001').state, 'assigned');
});
