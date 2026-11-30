// Finding: accepting a proposal first marks it 'accepting'. If the command then fails with
// anything that is not a CommandError (a storage write that fails, for example a full device),
// nothing puts it back: the proposal can no longer be accepted or declined, and the list of
// waiting proposals (status pending) no longer shows it. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';

const END = '2026-11-08T12:00:00.000Z';
const coo = { type: 'human', role: 'coo' };
const tech = { type: 'human', role: 'estates-tech' };
const bot = { type: 'agent', role: 'estates-tech', agent: 'fault-helper' };

test('a proposal whose accept failed in storage can still be decided', async () => {
  let t = Date.parse(END);
  const adapter = new MemoryAdapter();
  const core = await Core.open({ adapter, clock: () => new Date(t += 1000) });
  await loadSyntheticHospital(core, { end: END });
  await runCommand(core, 'ospeli_agents_add', { name: 'fault-helper', role: 'estates-tech', wards: ['ward-a1'], days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, coo);
  const asset = (await runCommand(core, 'ospeli_assets_list', { locationId: 'ward-a1' }, bot)).assets[0];
  const asked = await runCommand(core, 'ospeli_workorders_report_fault', { assetId: asset.id, fault: asset.faults.at(-1), priority: 'routine' }, bot);
  assert.equal(asked.status, 'proposed');
  const id = asked.proposal.id;

  // The event log write fails once, as it does when the device's storage is full.
  const addMany = adapter.addMany.bind(adapter);
  let failed = false;
  adapter.addMany = async (store, recs) => {
    if (!failed && store === 'events') { failed = true; const e = new Error('The quota has been exceeded.'); e.name = 'QuotaExceededError'; throw e; }
    return addMany(store, recs);
  };
  await assert.rejects(runCommand(core, 'ospeli_proposals_accept', { id }, tech), { name: 'QuotaExceededError' });
  const events = await core.events({ type: 'asset.fault-reported' });
  assert.ok(!events.some((e) => e.subject === asset.id && Date.parse(e.at) > Date.parse(END)), 'nothing was written');

  const waiting = (await runCommand(core, 'ospeli_proposals_list', { status: 'pending' }, tech)).proposals.map((p) => p.id);
  const now = (await core.proposals()).find((p) => p.id === id).status;
  assert.ok(waiting.includes(id), `the proposal is no longer shown as waiting; its status is "${now}" although nothing was done`);
  await runCommand(core, 'ospeli_proposals_accept', { id }, tech);
});
