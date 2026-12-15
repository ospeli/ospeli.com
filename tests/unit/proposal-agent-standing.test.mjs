// Security and audit, 3 Dec (night 10). A person who takes an agent off the list, takes a ward away
// from it, or switches agent access off has decided the agent should not act there any more. The
// proposals that agent queued before stay in the queue (they are for a person to decide), and
// ospeli_agents_remove says they "are marked so nobody accepts them without looking". They were
// marked in the list only for a removed or ended agent (agentOnList), nothing on the card read that
// mark, and a proposal for a ward the agent has since lost, or for a ward or hospital since switched
// off, had no mark at all: one tap on Accept, with nothing to say the agent no longer stands there.
// Now every waiting proposal says whether its agent could still propose it today (agentAllowed) and,
// when it could not, why, in fixed words (agentCheck) that the card shows under "Check before you
// accept". Accept still works: the person decides, knowing.
// The mark must agree with the gate: in each case below the agent's own fresh call is refused too.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { loadHospital, readyBeds } from './hospital-clock.mjs';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const bot = { type: 'agent', role: 'ward-nurse', agent: 'ward-helper' };
const CMD = 'ospeli_beds_take_out_of_service'; // an expected discharge is people only since #502
const reason = 'Electrical';
const refused = (err) => err?.name === 'CommandError' && (err.code === 'forbidden' || err.code === 'agents-off');

async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true, 'ward-a2': true } }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'ward-helper', role: 'ward-nurse', wards: ['ward-a1', 'ward-a2'], days: 30 }, human('coo'));
  // One proposal in each ward: the first is the one whose ground is taken away, the second stays sound.
  const ready = { 'ward-a1': await readyBeds(core, 2, 'ward-a1'), 'ward-a2': await readyBeds(core, 2, 'ward-a2') };
  const made = {};
  for (const ward of ['ward-a1', 'ward-a2']) {
    const out = await runCommand(core, CMD, { bedId: ready[ward][0].id, reason }, bot);
    assert.equal(out.status, 'proposed');
    made[ward] = { id: out.proposal.id, bedId: ready[ward][0].id };
  }
  const waiting = async () => Object.fromEntries((await runCommand(core, 'ospeli_proposals_list', { status: 'pending' }, human('ward-nurse'))).proposals.map((p) => [p.id, p]));
  // The agent's own call for the same ward today, with another bed so it is not the same proposal again.
  const freshCall = (ward) => runCommand(core, CMD, { bedId: ready[ward][1].id, reason }, bot);
  return { core, made, waiting, freshCall };
}

test('while the agent still stands, its waiting proposals say so and carry no warning', async () => {
  const { made, waiting } = await site();
  const list = await waiting();
  for (const ward of ['ward-a1', 'ward-a2']) {
    assert.equal(list[made[ward].id].agentAllowed, true);
    assert.equal(list[made[ward].id].agentCheck, null);
  }
});

test('a ward taken away from the agent: its waiting proposal for that ward is marked, the other is not', async () => {
  const { core, made, waiting, freshCall } = await site();
  await runCommand(core, 'ospeli_agents_add', { name: 'ward-helper', role: 'ward-nurse', wards: ['ward-a2'], days: 30 }, human('coo'));
  await assert.rejects(freshCall('ward-a1'), refused, 'the agent itself is refused on that ward now');
  const list = await waiting();
  assert.equal(list[made['ward-a1'].id].agentAllowed, false, 'a proposal for a ward the agent no longer has is marked');
  assert.match(list[made['ward-a1'].id].agentCheck, /no longer allowed/i);
  assert.equal(list[made['ward-a1'].id].agentOnList, true, 'it is still on the list: the older mark alone does not show this');
  assert.equal(list[made['ward-a2'].id].agentAllowed, true);
  assert.equal(list[made['ward-a2'].id].agentCheck, null);
});

test('agent access switched off for one ward: the proposal for that ward is marked', async () => {
  const { core, made, waiting, freshCall } = await site();
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': false } }, human('coo'));
  await assert.rejects(freshCall('ward-a1'), refused);
  const list = await waiting();
  assert.equal(list[made['ward-a1'].id].agentAllowed, false);
  assert.match(list[made['ward-a1'].id].agentCheck, /switched off/i);
  assert.equal(list[made['ward-a2'].id].agentAllowed, true);
});

test('"Stop every agent": every waiting proposal is marked', async () => {
  const { core, made, waiting, freshCall } = await site();
  await runCommand(core, 'ospeli_agents_stop_all', {}, human('ward-nurse'));
  await assert.rejects(freshCall('ward-a2'), refused);
  const list = await waiting();
  for (const ward of ['ward-a1', 'ward-a2']) {
    assert.equal(list[made[ward].id].agentAllowed, false);
    assert.match(list[made[ward].id].agentCheck, /switched off/i);
  }
});

test('an agent taken off the list, and one put back in another role: marked, in words that say which', async () => {
  const { core, made, waiting, freshCall } = await site();
  await runCommand(core, 'ospeli_agents_remove', { name: 'ward-helper' }, human('coo'));
  await assert.rejects(freshCall('ward-a1'), refused);
  let list = await waiting();
  assert.equal(list[made['ward-a1'].id].agentAllowed, false);
  assert.match(list[made['ward-a1'].id].agentCheck, /removed/i);
  await runCommand(core, 'ospeli_agents_add', { name: 'ward-helper', role: 'bed-manager', wards: ['ward-a1', 'ward-a2'], days: 30 }, human('coo'));
  await assert.rejects(freshCall('ward-a1'), refused, 'it may no longer call as a ward nurse');
  list = await waiting();
  assert.equal(list[made['ward-a1'].id].agentAllowed, false, 'the same name back in another role does not make the older proposal sound');
  assert.match(list[made['ward-a1'].id].agentCheck, /another role/i);
});

test('the warning is fixed words: nothing the agent typed is in it, and an agent is not told about other agents', async () => {
  const { core, made, waiting } = await site();
  await runCommand(core, 'ospeli_agents_remove', { name: 'ward-helper' }, human('coo'));
  const p = (await waiting())[made['ward-a1'].id];
  assert.ok(!p.agentCheck.includes('ward-helper') && !p.agentCheck.includes(made['ward-a1'].bedId) && !p.agentCheck.includes('ward-a1'));
  // Accept still works: the person decides, knowing.
  const out = await runCommand(core, 'ospeli_proposals_accept', { id: p.id }, human('ward-nurse'));
  assert.equal(out.status, 'accepted');
});
