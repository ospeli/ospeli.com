// Expert panel, 29 Nov (ospeli/ospeli#206 item 4): an agent cannot know that a pharmacist's check
// happened, so "Checked" is for people only. A pharmacist's own agent is refused with a plain
// message, nothing is queued, and the command list says so. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site } from './sec-pharmacy-helper.mjs';
import { commandByName } from '../../web/app/core/commands.js';

test('#206.4: a pharmacist\'s agent cannot propose Checked; the refusal says a person records it', async () => {
  const { core, run } = await site();
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'rx-check-bot', role: 'pharmacist', wards: ['ward-a1'], days: 30 }, 'coo');
  const bot = { type: 'agent', agent: 'rx-check-bot', role: 'pharmacist' };
  const { requestId } = await run('ospeli_pharmacy_request_raise', { wardId: 'ward-a1', kind: 'other', priority: 'routine', items: 1 }, 'ward-nurse');
  await run('ospeli_pharmacy_request_step', { requestId, step: 'start' }, 'pharmacy-technician');
  const pending0 = (await core.proposals()).filter((p) => p.status === 'pending').length;
  let err = null;
  try { await run('ospeli_pharmacy_request_check', { requestId }, bot); } catch (e) { err = e; }
  assert.ok(err, 'an agent\'s Checked was accepted as a proposal');
  assert.equal(err.code, 'forbidden');
  assert.match(err.message, /People only/);
  assert.equal((await core.proposals()).filter((p) => p.status === 'pending').length, pending0, 'nothing queued');
  // A person still records it.
  assert.equal((await run('ospeli_pharmacy_request_check', { requestId }, 'pharmacist')).status, 'done');
});

test('#206.4: the command list marks Checked as people only', () => {
  const c = commandByName('ospeli_pharmacy_request_check');
  assert.equal(c.agents, false);
  assert.doesNotMatch(c.summary, /becomes a proposal/);
});
