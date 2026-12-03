// Issue #225 (leftover from #127): Decline checked only the command's role list. The shared task
// commands list every role that does any kind of task, so through the command a charge nurse could
// decline an agent's proposal to start a patient move, a job she cannot do (the screen hides Decline).
// Decline now applies the same rule Accept uses for that proposal's job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand } from '../../web/app/core/commands.js';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });

async function setup() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'move-bot', role: 'porter', wards: ['ward-a1'], days: 30 }, 'coo');
  const made = await run('ospeli_tasks_request', { kind: 'patient-move', locationId: 'ward-a1', toLocationId: 'dept-imaging', detail: 'Wheelchair' }, 'ward-nurse');
  const prop = await run('ospeli_tasks_start', { taskId: made.taskId }, { type: 'agent', role: 'porter', agent: 'move-bot' });
  assert.equal(prop.status, 'proposed');
  return { run, id: prop.proposal.id };
}

test('a role that cannot do the job is refused on decline through the command; the proposal still waits', async () => {
  const { run, id } = await setup();
  let outcome = 'declined';
  try { await run('ospeli_proposals_decline', { id, reason: 'Not needed' }, 'ward-nurse'); } catch (e) { outcome = e.code; }
  const after = (await run('ospeli_proposals_list', {}, 'porter')).proposals.find((p) => p.id === id);
  assert.deepEqual({ outcome, status: after.status }, { outcome: 'forbidden', status: 'pending' },
    'a charge nurse cannot start a patient move, so she cannot decline the proposal to start one either');
});

test('a role that can do the job still declines', async () => {
  const { run, id } = await setup();
  const out = await run('ospeli_proposals_decline', { id, reason: 'Not needed' }, 'porter');
  assert.equal(out.status, 'declined');
  assert.equal(out.proposal.status, 'declined');
  assert.equal(out.proposal.reason, 'Not needed');
});
