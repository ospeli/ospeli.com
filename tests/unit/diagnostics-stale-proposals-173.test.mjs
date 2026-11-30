// ospeli/ospeli#173 (review finding, 23 Nov): no diagnostics write records the state the agent saw (no snapshot, no
// expectedState), so a proposal is carried out on whatever the request or analyser has become.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRequests, deriveEquipment } from '../../web/app/modules/diagnostics/logic.js';
import { site, agent, newRequest, MIN } from './rev-b-helpers.mjs';

async function setup() {
  const s = await site();
  await s.run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a2': true } }, 'coo');
  await s.run('ospeli_agents_add', { name: 'dx-bot', role: 'unit-clerk', wards: ['ward-a2'], days: 30 }, 'coo');
  await s.run('ospeli_agents_add', { name: 'lab-bot', role: 'lab-reception', wards: ['ward-a2'], days: 30 }, 'coo');
  await s.run('ospeli_agents_add', { name: 'sci-bot', role: 'lab-scientist', wards: ['ward-a2'], days: 30 }, 'coo');
  return s;
}

test('a proposal to reject a specimen on its way is out of date once the lab has received it', async () => {
  const { core, run, advance } = await setup();
  const id = await newRequest(run);
  await run('ospeli_diagnostics_specimen_collect', { requestId: id }, 'ward-nurse');
  const p = await run('ospeli_diagnostics_specimen_receive', { requestId: id, outcome: 'rejected', reason: 'unlabelled' }, agent('lab-reception', 'lab-bot'));
  assert.equal(p.status, 'proposed'); // proposed while the specimen was "collected, on the way"
  advance(10);
  await run('ospeli_diagnostics_specimen_receive', { requestId: id, outcome: 'received' }, 'lab-reception');
  advance(10);
  const res = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'lab-scientist');
  assert.equal(res.status, 'expired', 'the specimen was received since the agent looked: nothing is done');
  assert.equal(deriveRequests(await core.events()).get(id).state, 'received');
});

test('a proposal to cancel a request not yet collected is out of date once the specimen is collected', async () => {
  const { core, run, advance } = await setup();
  const id = await newRequest(run);
  const p = await run('ospeli_diagnostics_request_cancel', { requestId: id, reason: 'not-needed' }, agent('unit-clerk'));
  advance(10);
  await run('ospeli_diagnostics_specimen_collect', { requestId: id }, 'ward-nurse');
  const res = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'unit-clerk');
  assert.equal(res.status, 'expired', 'the specimen was taken since the agent looked: nothing is done');
  assert.equal(deriveRequests(await core.events()).get(id).state, 'collected');
});

test('a proposal to mark the analyser down is out of date once people have marked it down and back', async () => {
  const { core, run, advance } = await setup();
  const p = await run('ospeli_diagnostics_equipment_set', { assetId: 'asset-analyser-1', state: 'down', reason: 'qc-failed', backup: 'hold' }, agent('lab-scientist', 'sci-bot'));
  assert.equal(p.status, 'proposed');
  advance(5);
  await run('ospeli_diagnostics_equipment_set', { assetId: 'asset-analyser-1', state: 'down', reason: 'qc-failed', backup: 'partner-lab' }, 'lab-scientist');
  advance(60);
  await run('ospeli_diagnostics_equipment_set', { assetId: 'asset-analyser-1', state: 'up' }, 'lab-scientist');
  advance(120);
  const res = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'diagnostics-manager');
  assert.equal(res.status, 'expired', 'the fault the agent saw was dealt with: the analyser is not marked down a second time');
  assert.equal(deriveEquipment(await core.events()).get('asset-analyser-1').state, 'up');
});

test('a "collected now" proposal accepted three hours later does not record the specimen as taken at the time of the accept', async () => {
  const { core, run, advance } = await setup();
  const id = await newRequest(run);
  const p = await run('ospeli_diagnostics_specimen_collect', { requestId: id }, agent('unit-clerk'));
  const proposedAt = Date.parse(p.proposal.at);
  advance(180);
  const res = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'ward-nurse');
  const r = deriveRequests(await core.events()).get(id);
  assert.ok(res.status === 'expired' || Date.parse(r.collectedAt) <= proposedAt + MIN,
    `"now" meant the time of the proposal (${p.proposal.at}); the log says taken at ${r.collectedAt}, so the not-arrived timer starts three hours late`);
});
