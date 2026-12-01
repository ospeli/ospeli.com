// ospeli/ospeli#173 (review finding, 23 Nov): a step proposal kept only the state's name ("on-hold"). An agent
// proposes Resume on a hold "waiting for the ward"; a person resumes it and later puts it on hold again
// for "item not in stock". Accepting the old proposal ended the second hold, which the agent never saw.
// Synthetic data only (Example General Hospital); the clock is pinned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, botsOnA1 } from './rev-a-helper.mjs';
import { deriveRequests, stateOf } from '../../web/app/modules/pharmacy/logic.js';

test('an agent\'s proposal to resume one hold does not end a later, different hold', async () => {
  const { core, run, advance } = await site();
  const bot = await botsOnA1(run);
  const { requestId } = await run('ospeli_pharmacy_request_raise', { wardId: 'ward-a1', kind: 'other', priority: 'routine', items: 2 }, 'ward-nurse');
  await run('ospeli_pharmacy_request_step', { requestId, step: 'start' }, 'pharmacy-technician');
  await run('ospeli_pharmacy_request_step', { requestId, step: 'hold', reason: 'waiting-for-ward' }, 'pharmacy-technician');
  const p = await run('ospeli_pharmacy_request_step', { requestId, step: 'resume' }, bot['pharmacy-technician']);
  assert.equal(p.status, 'proposed');
  advance(5);
  await run('ospeli_pharmacy_request_step', { requestId, step: 'resume' }, 'pharmacy-technician');
  advance(5);
  await run('ospeli_pharmacy_request_step', { requestId, step: 'hold', reason: 'not-in-stock' }, 'pharmacy-technician');
  advance(5);
  const res = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'pharmacy-technician');
  assert.equal(res.status, 'expired', 'the hold the agent saw has ended; this is another hold with another reason');
  assert.equal(stateOf(deriveRequests(await core.events()).get(requestId)), 'on-hold');
});

test('a resume proposal on the hold the agent saw is still carried out', async () => {
  const { core, run, advance } = await site();
  const bot = await botsOnA1(run);
  const { requestId } = await run('ospeli_pharmacy_request_raise', { wardId: 'ward-a1', kind: 'other', priority: 'routine', items: 2 }, 'ward-nurse');
  await run('ospeli_pharmacy_request_step', { requestId, step: 'start' }, 'pharmacy-technician');
  await run('ospeli_pharmacy_request_step', { requestId, step: 'hold', reason: 'waiting-for-ward' }, 'pharmacy-technician');
  const p = await run('ospeli_pharmacy_request_step', { requestId, step: 'resume' }, bot['pharmacy-technician']);
  assert.equal(typeof p.proposal.seenSeq, 'number', 'the proposal keeps the newest step on the request the agent saw');
  advance(5);
  const res = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'pharmacy-technician');
  assert.equal(res.status, 'accepted');
  assert.notEqual(stateOf(deriveRequests(await core.events()).get(requestId)), 'on-hold');
});
