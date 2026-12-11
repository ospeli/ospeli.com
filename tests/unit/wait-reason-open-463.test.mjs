// ospeli/ospeli#463 (design audit 10 Dec 2026): a reason for the wait under way, given before the
// next step starts (ospeli_walks_reason of "open"), goes with that step as its waitReason. Only a
// known reason id is kept; nothing is kept when nothing waits; an undone start gives the reason back
// to the wait; an old walk with no reason reads as before. And the role gate on reporting a fault:
// the roles that own equipment (imaging, laboratory) may report; a role that should not still cannot.
// Synthetic taps; the clock is moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { setReason, stepStart, undoLast, walkSteps } from '../../web/app/core/walk.js';
import { loadHospital } from './hospital-clock.mjs';
import { faultsFor } from '../../web/app/core/workorders.js';

const human = (role = 'radiographer') => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
async function setup() {
  let t = Date.parse('2026-12-10T14:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}, who = human()) => runCommand(core, name, input, who);
  const stored = async () => (await core.getMeta('process-walks')).walks.at(-1);
  return { core, tick, tap, stored };
}
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);
async function toWaitBeforeScan(x) {
  await x.tap('ospeli_walks_start', { title: 'Outpatient CT', department: 'imaging', guidanceSeen: true });
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  for (const n of [2, 3, 4, 5]) { x.tick(40); await x.tap('ospeli_walks_step_start', { listStep: n }); x.tick(60); await x.tap('ospeli_walks_step_done'); }
  x.tick(70);
}

test('#463: a reason for the wait under way goes with the step that starts next, and is audited', async () => {
  const x = await setup();
  await toWaitBeforeScan(x);
  await x.tap('ospeli_walks_wait_note');
  const out = await x.tap('ospeli_walks_reason', { of: 'open', reason: 'room-equipment' });
  ok('ospeli_walks_reason', out);
  assert.equal(out.walk.waitReason, 'room-equipment', 'the walk says the present wait has a reason');
  assert.equal(out.walk.askReason, null);
  x.tick(87);
  const started = await x.tap('ospeli_walks_step_start', { listStep: 6 });
  ok('ospeli_walks_step_start', started);
  assert.equal(started.walk.waitReason, undefined, 'no longer the present wait');
  assert.equal(started.walk.askReason, null, 'the wait has its reason: not asked again');
  const w = await x.stored();
  assert.equal(w.current.waitReason, 'room-equipment'); assert.equal(w.waitReason, undefined);
  x.tick(300); await x.tap('ospeli_walks_step_done');
  const steps = walkSteps(await x.stored());
  assert.equal(steps[5].waitReason, 'room-equipment'); assert.equal(steps[5].notedInWait, 1);
  assert.ok(steps.slice(0, 5).every((s) => !s.waitReason), 'no other step has it');
  const audit = (await x.core.auditLog()).filter((e) => e.action === 'walk.reason-given');
  assert.ok(audit.length >= 1 && /"of":"open"/.test(JSON.stringify(audit.at(-1))) && /"reason":"room-equipment"/.test(JSON.stringify(audit.at(-1))), `audited: ${JSON.stringify(audit.at(-1))}`);
});

test('#463: only a known reason, only while something waits; null takes it away; an undone start gives it back', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { title: 'Outpatient CT', department: 'imaging', guidanceSeen: true });
  // Before the clock has started, nothing waits yet.
  await assert.rejects(x.tap('ospeli_walks_reason', { of: 'open', reason: 'transport' }), (e) => e instanceof CommandError);
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: 2 });
  // A step runs: no open wait.
  await assert.rejects(x.tap('ospeli_walks_reason', { of: 'open', reason: 'transport' }), code('conflict'));
  x.tick(60); await x.tap('ospeli_walks_step_done');
  await assert.rejects(x.tap('ospeli_walks_reason', { of: 'open', reason: 'the scanner broke' }), code('invalid-input'));
  await assert.rejects(x.tap('ospeli_walks_reason', { of: 'later', reason: 'transport' }), code('invalid-input'));
  await x.tap('ospeli_walks_reason', { of: 'open', reason: 'transport' });
  assert.equal((await x.stored()).waitReason, 'transport');
  await x.tap('ospeli_walks_reason', { of: 'open', reason: null });
  assert.equal((await x.stored()).waitReason, undefined, 'taken away');
  await x.tap('ospeli_walks_reason', { of: 'open', reason: 'approval' });
  x.tick(40); await x.tap('ospeli_walks_step_start', { listStep: 3 });
  await x.tap('ospeli_walks_undo');
  const w = await x.stored();
  assert.equal(w.current, null); assert.equal(w.waitReason, 'approval', 'the start was taken back: the reason belongs to the wait again');
  // Paused: refused, as every walk tap is.
  await x.tap('ospeli_walks_pause');
  await assert.rejects(x.tap('ospeli_walks_reason', { of: 'open', reason: 'transport' }), code('conflict'));
  // The pure functions: a step that already has a reason keeps its own.
  const walk = { status: 'walking', startedAt: '2026-12-10T14:00:00.000Z', steps: [{ startAt: '2026-12-10T14:00:10.000Z', endAt: '2026-12-10T14:01:00.000Z' }], current: null, waitReason: 'transport' };
  stepStart(walk, '2026-12-10T14:03:00.000Z');
  assert.equal(walk.current.waitReason, 'transport'); assert.equal(walk.waitReason, undefined);
  assert.equal(undoLast(walk), 'step-start'); assert.equal(walk.waitReason, 'transport');
  assert.throws(() => setReason(walk, { of: 'open', reason: 'not-a-reason' }), /not on the list/);
});

test('#463: an old walk with no open-wait reason reads as before', async () => {
  const walk = { status: 'walking', startedAt: '2026-12-10T14:00:00.000Z', steps: [{ startAt: '2026-12-10T14:00:10.000Z', endAt: '2026-12-10T14:01:00.000Z' }], current: null, waitNotes: ['2026-12-10T14:02:00.000Z'] };
  stepStart(walk, '2026-12-10T14:03:00.000Z');
  assert.equal(walk.current.waitReason, undefined); assert.deepEqual(walk.current.waitNotes, ['2026-12-10T14:02:00.000Z']);
  assert.ok(!('waitReason' in walk));
});

test('#463 role gate: imaging and laboratory roles may report a fault; a role that should not still cannot (attack)', async () => {
  const roles = commandByName('ospeli_workorders_report_fault').roles;
  for (const r of ['radiographer', 'lab-scientist', 'diagnostics-manager']) assert.ok(roles.includes(r), `${r} may report`);
  for (const r of ['booking-clerk', 'finance-officer', 'patient-liaison', 'lab-reception', 'pharmacist', 'coo']) assert.ok(!roles.includes(r), `${r} may not`);
  let t = Date.parse('2026-11-08T12:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: '2026-11-08T12:00:00.000Z' });
  const input = { assetId: 'asset-xray-1', fault: faultsFor('imaging').at(-1), priority: 'high' };
  for (const r of ['booking-clerk', 'finance-officer', 'lab-reception']) {
    await assert.rejects(runCommand(core, 'ospeli_workorders_report_fault', input, human(r)), code('forbidden'), `${r} is refused`);
  }
  const before = (await core.events()).filter((e) => e.type === 'asset.fault-reported').length;
  const out = await runCommand(core, 'ospeli_workorders_report_fault', input, human('radiographer'));
  ok('ospeli_workorders_report_fault', out);
  const after = (await core.events()).filter((e) => e.type === 'asset.fault-reported');
  assert.equal(after.length, before + 1, 'refused reports made nothing; the radiographer\'s made one');
  assert.equal(after.at(-1).actorRole, 'radiographer');
});

// Independent attack pass, 10 Dec (module crew night 26): the widened gate let a radiographer report on
// any asset in the hospital (asset-a1-ac-1, and the laboratory's analyser). Equipment roles are held to
// their own kind; the roles that could report before are not narrowed.
test('#463 role gate: an equipment role reports on its own kind of equipment only (attack)', async () => {
  let t = Date.parse('2026-11-08T12:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: '2026-11-08T12:00:00.000Z' });
  const count = async () => (await core.events()).filter((e) => e.type === 'asset.fault-reported').length;
  const ac = { assetId: 'asset-a1-ac-1', fault: 'AC filter blocked', priority: 'routine' };
  const analyser = { assetId: 'asset-analyser-1', fault: faultsFor('lab')[0], priority: 'routine' };
  const xray = { assetId: 'asset-xray-1', fault: faultsFor('imaging')[0], priority: 'routine' };
  const before = await count();
  for (const [role, input] of [['radiographer', ac], ['lab-scientist', ac], ['diagnostics-manager', ac], ['radiographer', analyser], ['lab-scientist', xray]]) {
    await assert.rejects(runCommand(core, 'ospeli_workorders_report_fault', input, human(role)), code('forbidden'), `${role} on ${input.assetId} is refused`);
  }
  assert.equal(await count(), before, 'nothing was written by a refused report');
  ok('ospeli_workorders_report_fault', await runCommand(core, 'ospeli_workorders_report_fault', { ...analyser, fault: faultsFor('lab').at(-1) }, human('lab-scientist')));
  ok('ospeli_workorders_report_fault', await runCommand(core, 'ospeli_workorders_report_fault', { ...xray, fault: faultsFor('imaging').at(-1) }, human('diagnostics-manager')));
  ok('ospeli_workorders_report_fault', await runCommand(core, 'ospeli_workorders_report_fault', { ...ac, fault: 'AC not cooling' }, human('ward-nurse')));
  assert.equal(await count(), before + 3);
});
