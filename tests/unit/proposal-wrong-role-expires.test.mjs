// Finding 2: a person whose role may not do the job can still tap Accept on an agent's proposal
// for it (canDecide is true), and the tap destroys the proposal: it is marked "expired".
// mayDecide (core/commands.js) looks at the command's role list, which for the shared task
// commands is the union over every kind of task; the kind's own role list is only checked when
// the command runs, and that refusal is then stored as "expired".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });

test('a charge nurse, who cannot start a patient move, cannot use up an agent proposal to start one', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadSyntheticHospital(core, { end: END });
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'move-bot', role: 'porter', wards: ['ward-a1'], days: 30 }, 'coo');
  const made = await run('ospeli_tasks_request', { kind: 'patient-move', locationId: 'ward-a1', toLocationId: 'dept-imaging', detail: 'Wheelchair' }, 'ward-nurse');
  const prop = await run('ospeli_tasks_start', { taskId: made.taskId }, { type: 'agent', role: 'porter', agent: 'move-bot' });
  assert.equal(prop.status, 'proposed');

  // A charge nurse is not in the doRoles of a patient move: run directly, the start is refused.
  await assert.rejects(() => run('ospeli_tasks_start', { taskId: made.taskId }, 'ward-nurse'), (e) => e.code === 'forbidden');
  const seen = (await run('ospeli_proposals_list', { status: 'pending' }, 'ward-nurse')).proposals.find((p) => p.id === prop.proposal.id);
  let outcome;
  try { outcome = (await run('ospeli_proposals_accept', { id: prop.proposal.id }, 'ward-nurse')).status; } catch (e) { outcome = e.code; }
  const after = (await run('ospeli_proposals_list', {}, 'porter')).proposals.find((p) => p.id === prop.proposal.id);
  assert.deepEqual({ offeredAccept: seen.canDecide, proposalAfterHerTap: after.status }, { offeredAccept: false, proposalAfterHerTap: 'pending' },
    `a role that cannot carry out the proposal is not offered Accept, and its tap (answered "${outcome}") leaves the proposal waiting for someone who may decide`);
});
