// Security and audit, 3 Dec (night 10). Since #127 (30 Nov) an Accept that fails for a reason that is
// not about the proposal (a storage write that failed) puts the proposal back to "waiting", with the
// trail entry "nothing was changed and it waits again". That is right when the failure came before
// anything was saved. It is wrong when the command had already saved its event and a LATER write
// failed (the command's own trail entry, or the proposal's own record): the trail then says nothing
// was changed when something was, and the proposal waits for a second yes that would run the
// command again on top of the first.
// The rule now: a proposal goes back to waiting only if the event log did not grow during the
// Accept. If the command finished, the proposal is marked accepted (tried once more). If it stopped
// part-way with something saved, the proposal is closed as out of date with words that say part of
// it may have been saved; it never waits again. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand } from '../../web/app/core/commands.js';
import { WASTE_STREAMS } from '../../web/app/modules/facilities/logic.js';

const END = '2026-11-08T12:00:00.000Z';
const coo = { type: 'human', role: 'coo' };
const tech = { type: 'human', role: 'estates-tech' };
const bot = { type: 'agent', role: 'estates-tech', agent: 'fault-helper' };

async function waitingFault() {
  let t = Date.parse(END);
  const adapter = new MemoryAdapter();
  const core = await Core.open({ adapter, clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  await runCommand(core, 'ospeli_agents_add', { name: 'fault-helper', role: 'estates-tech', wards: ['ward-a1'], days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, coo);
  const asset = (await runCommand(core, 'ospeli_assets_list', { locationId: 'ward-a1' }, bot)).assets[0];
  const asked = await runCommand(core, 'ospeli_workorders_report_fault', { assetId: asset.id, fault: asset.faults.at(-1), priority: 'routine' }, bot);
  assert.equal(asked.status, 'proposed');
  const faults = async () => (await core.events({ type: 'asset.fault-reported' })).filter((e) => e.subject === asset.id && Date.parse(e.at) > Date.parse(END)).length;
  const status = async () => (await core.proposals()).find((p) => p.id === asked.proposal.id).status;
  return { core, adapter, id: asked.proposal.id, faults, status };
}
const quota = () => Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });

test('the event is saved and the command\'s own trail entry then fails: the proposal does not wait for a second yes', async () => {
  // A waste collection: the command saves its event, then writes its own trail entry (core.recordAs).
  let t = Date.parse(END);
  const adapter = new MemoryAdapter();
  const core = await Core.open({ adapter, clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const p = await core.propose(bot, 'ospeli_facilities_waste_record', { placeId: 'bld-main-a', stream: Object.keys(WASTE_STREAMS)[0], outcome: 'collected', containers: 2 }, {});
  const saved = async () => (await core.events({ type: 'facilities.waste-recorded' })).filter((e) => Date.parse(e.at) > Date.parse(END)).length;
  const status = async () => (await core.proposals()).find((x) => x.id === p.id).status;
  // The first trail write after the event write fails once (storage full between the two writes).
  let eventSaved = false; let failed = false;
  for (const fn of ['add', 'addMany']) {
    const real = adapter[fn].bind(adapter);
    adapter[fn] = async (store, recs) => {
      if (store === 'events') { const out = await real(store, recs); eventSaved = true; return out; }
      if (store === 'audit' && eventSaved && !failed) { failed = true; throw quota(); }
      return real(store, recs);
    };
  }
  await assert.rejects(runCommand(core, 'ospeli_proposals_accept', { id: p.id }, tech), { name: 'QuotaExceededError' });
  assert.equal(failed, true, 'the test did fail a trail write after the event');
  assert.equal(await saved(), 1, 'the collection was saved before the failure');
  assert.notEqual(await status(), 'pending', 'something was saved, so the proposal must not wait for a second yes');
  const said = (await core.auditLog()).filter((e) => e.target === p.id).map((e) => String(e.detail?.reason || ''));
  assert.ok(said.length > 0, 'the trail says what happened to the proposal');
  assert.ok(!said.some((r) => /nothing was changed/i.test(r)), `the trail says nothing was changed, but the collection was saved: ${JSON.stringify(said)}`);
  assert.ok(said.some((r) => /may have been saved/i.test(r)), JSON.stringify(said));
  // A second tap changes nothing more.
  await runCommand(core, 'ospeli_proposals_accept', { id: p.id }, tech).catch(() => null);
  assert.equal(await saved(), 1, 'the collection is not recorded twice');
});

test('the command finishes and the proposal\'s own record then fails once: it ends accepted, never waiting', async () => {
  const { core, adapter, id, faults, status } = await waitingFault();
  let eventSaved = false; let failed = false;
  for (const fn of ['add', 'addMany']) {
    const real = adapter[fn].bind(adapter);
    adapter[fn] = async (store, recs) => { const out = await real(store, recs); if (store === 'events') eventSaved = true; return out; };
  }
  const put = adapter.put.bind(adapter);
  adapter.put = async (store, rec) => {
    if (store === 'meta' && rec.id === 'agent-proposals' && eventSaved && !failed) { failed = true; throw quota(); }
    return put(store, rec);
  };
  await runCommand(core, 'ospeli_proposals_accept', { id }, tech).catch(() => null);
  assert.equal(failed, true, 'the test did fail the write of the proposal\'s record');
  assert.equal(await faults(), 1);
  assert.notEqual(await status(), 'pending', 'the change was made, so the proposal must not wait again');
  await runCommand(core, 'ospeli_proposals_accept', { id }, tech).catch(() => null);
  assert.equal(await faults(), 1, 'the fault is not reported twice');
  assert.equal(await status(), 'accepted');
});

test('unchanged: a failure before anything was saved still puts the proposal back to waiting', async () => {
  const { core, adapter, id, faults, status } = await waitingFault();
  const addMany = adapter.addMany.bind(adapter); const add = adapter.add.bind(adapter);
  let failed = false;
  const failOnce = (real) => async (store, recs) => { if (!failed && store === 'events') { failed = true; throw quota(); } return real(store, recs); };
  adapter.addMany = failOnce(addMany); adapter.add = failOnce(add);
  await assert.rejects(runCommand(core, 'ospeli_proposals_accept', { id }, tech), { name: 'QuotaExceededError' });
  assert.equal(await faults(), 0);
  assert.equal(await status(), 'pending');
  assert.equal((await runCommand(core, 'ospeli_proposals_accept', { id }, tech)).status, 'accepted');
  assert.equal(await faults(), 1);
});
