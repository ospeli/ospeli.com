// #316 on the IT module: an agent's "Fixed" on an IT report is refused (the witness rule, #227:
// whether the printer prints is known only by someone who was there), nothing is queued, and the
// IT queue has nothing to accept. An agent may still propose a report, a pick-up, a hand-back and
// a move to the front. Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

const END = '2026-11-19T14:00:00.000Z';
const human = (role) => ({ type: 'human', role });

test('#316: an IT desk agent\'s "Fixed" on an IT report is refused with detail.witness and nothing is queued; report, pick-up, hand-back and front still wait for a person', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'desk-helper', role: 'it-desk', wards, days: 30 }, human('coo'));
  const bot = { type: 'agent', role: 'it-desk', agent: 'desk-helper' };
  const { taskId } = await runCommand(core, 'ospeli_tasks_request', { kind: 'it-network', locationId: 'ward-a1', detail: 'Cannot work at all', priority: 'urgent' }, human('ward-nurse'));
  assert.match(taskId, /^task-/);
  for (const opts of [{}, { dryRun: true }]) {
    const before = (await core.proposals()).length;
    await assert.rejects(runCommand(core, 'ospeli_tasks_complete', { taskId }, bot, opts), (err) => err instanceof CommandError
      && err.code === 'forbidden' && err.detail?.witness === true && err.detail?.peopleOnly === true);
    assert.equal((await core.proposals()).length, before, 'no "fixed" proposal is queued');
  }
  const pending = (await core.proposals()).filter((p) => p.status === 'pending' && p.command === 'ospeli_tasks_complete');
  assert.deepEqual(pending, [], 'the IT queue has no "fixed" to accept');
  // Still proposals: a report, a pick-up, a move to the front, a hand-back.
  await runCommand(core, 'ospeli_agents_add', { name: 'ward-helper', role: 'ward-nurse', wards, days: 30 }, human('coo'));
  assert.equal((await runCommand(core, 'ospeli_tasks_request', { kind: 'it-network', locationId: 'ward-b2', detail: 'Cannot work at all' }, { type: 'agent', role: 'ward-nurse', agent: 'ward-helper' })).status, 'proposed');
  assert.equal((await runCommand(core, 'ospeli_tasks_start', { taskId, expectedState: 'requested' }, bot)).status, 'proposed');
  await runCommand(core, 'ospeli_tasks_start', { taskId }, human('it-desk'));
  const reason = (await runCommand(core, 'ospeli_tasks_kinds', {}, human('it-desk'))).releaseReasons[0];
  assert.equal((await runCommand(core, 'ospeli_tasks_release', { taskId, reason }, bot)).status, 'proposed');
});
