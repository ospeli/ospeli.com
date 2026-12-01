// ospeli/ospeli#173 (review finding, 23 Nov): no diagnostics write kept what the agent saw, so a
// proposal was carried out on whatever the request had become by the time a person said yes.
// Synthetic data only (Example General Hospital); the clock is pinned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRequests, deriveEquipment } from '../../web/app/modules/diagnostics/logic.js';
import { site, agent, newRequest, code, MIN } from './rev-b-helpers.mjs';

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
  assert.equal(typeof p.proposal.seenSeq, 'number', 'the proposal keeps the newest step on the request the agent saw');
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

test('an untouched request still takes the proposal: a yes on what the agent saw is carried out', async () => {
  const { core, run, advance } = await setup();
  const id = await newRequest(run);
  const p = await run('ospeli_diagnostics_request_cancel', { requestId: id, reason: 'not-needed' }, agent('unit-clerk'));
  advance(10);
  const res = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'unit-clerk');
  assert.equal(res.status, 'accepted');
  assert.equal(deriveRequests(await core.events()).get(id).state, 'cancelled');
});

test('marking an analyser down is people only: an agent\'s call is refused and no proposal is queued', async () => {
  // The audit's case 3 (an old "analyser down" proposal accepted after people marked it down and
  // back) cannot arise: since 23 Nov equipment_set is people only, so the agent never gets a proposal.
  const { core, run } = await setup();
  const before = (await core.proposals()).length;
  await assert.rejects(
    run('ospeli_diagnostics_equipment_set', { assetId: 'asset-analyser-1', state: 'down', reason: 'qc-failed', backup: 'hold' }, agent('lab-scientist', 'sci-bot')),
    code('forbidden'));
  assert.equal((await core.proposals()).length, before, 'no proposal waits for a person');
  assert.equal(deriveEquipment(await core.events()).get('asset-analyser-1')?.state ?? 'up', 'up');
});

test('a "collected now" proposal accepted three hours later records the time of the proposal, not of the yes', async () => {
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

test('"collected 10 minutes ago" counts back from the proposal', async () => {
  const { core, run, advance } = await setup();
  const id = await newRequest(run);
  const p = await run('ospeli_diagnostics_specimen_collect', { requestId: id, minutesAgo: 10 }, agent('unit-clerk'));
  advance(30);
  const res = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'ward-nurse');
  assert.equal(res.status, 'accepted');
  assert.equal(Date.parse(deriveRequests(await core.events()).get(id).collectedAt), Date.parse(p.proposal.at) - 10 * MIN);
});
