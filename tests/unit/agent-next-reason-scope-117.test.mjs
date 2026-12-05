// Issue #117 (Critic, 4 Dec): an agent's ospeli_workorders_next said "it is the only job open for
// this team" (or "no urgent jobs are open") in the same answer whose note says jobs waiting for
// this team were left out. When something was left out, the reason must say it speaks of the
// wards this agent may see, so no line contradicts the note. A person's reason is unchanged.
// What an agent may see is unchanged (#126 / #47). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand } from '../../web/app/core/commands.js';
import { faultsFor } from '../../web/app/core/workorders.js';

const END = '2026-11-08T12:00:00.000Z';
const coo = { type: 'human', role: 'coo' };
const tech = { type: 'human', role: 'estates-tech' };
const bot = { type: 'agent', role: 'estates-tech', agent: 'fix-helper' };
// Lines that are only true of the whole line, never of a line cut to some wards.
const WHOLE_LINE = /only job open|no (urgent|high)[^.]* jobs are open|the only [a-z ]+ job\b|(most late|due first) of the \d/;

async function setup(wards = 'all') {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  if (wards === 'all') wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_add', { name: 'fix-helper', role: 'estates-tech', wards, days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, coo);
  // An urgent job on plant, outside every ward: the person's suggestion, never the agent's.
  await runCommand(core, 'ospeli_workorders_report_fault', { assetId: 'asset-boiler-1', fault: faultsFor('boiler')[0], priority: 'urgent' }, tech);
  return core;
}

for (const [label, wards] of [['every ward', 'all'], ['one ward', ['ward-a1']]]) {
  test(`#117 (4 Dec): an agent on ${label} is not told the line is whole when jobs were left out`, async () => {
    const core = await setup(wards);
    // A job on the agent's ward for the same team, so the agent's line is not empty.
    await runCommand(core, 'ospeli_workorders_report_fault', { assetId: 'asset-a1-sink-1', fault: 'Tap leaking', priority: 'routine' }, tech);
    const person = await runCommand(core, 'ospeli_workorders_next', { team: 'estates' }, tech);
    assert.equal(person.workOrder.assetId, 'asset-boiler-1', 'setup: the plant job leads the person\'s line');
    assert.match(person.reason, /^Why this one: /, 'a person\'s reason is unchanged');
    for (const skip of [0, 1]) {
      const agent = await runCommand(core, 'ospeli_workorders_next', { team: 'estates', skip }, bot);
      assert.ok(agent.workOrder, 'the agent has a job in its own wards');
      assert.match(agent.note, /left out/, 'setup: something was left out');
      assert.match(agent.reason, /in the wards this agent may see/, `skip ${skip}: ${agent.reason}`);
      // Every "whole line" phrase is qualified by the wards this agent may see.
      for (const m of agent.reason.matchAll(new RegExp(WHOLE_LINE, 'g'))) {
        assert.ok(agent.reason.slice(m.index).includes('in the wards this agent may see') || agent.reason.slice(0, m.index).includes('in the wards this agent may see'), m[0]);
      }
      assert.doesNotMatch(agent.reason, /\d+ jobs? (are |is )?left out/, 'never the number left out');
    }
  });
}

test('#117 (4 Dec): the only job in the agent\'s wards is not called "the only job open for this team"', async () => {
  const core = await setup(['ward-a1']);
  const before = await runCommand(core, 'ospeli_workorders_next', { team: 'estates' }, bot);
  // Bring the agent's line to exactly one job: report one when it is empty.
  if (before.total === 0) await runCommand(core, 'ospeli_workorders_report_fault', { assetId: 'asset-a1-sink-1', fault: 'Tap leaking', priority: 'routine' }, tech);
  const agent = await runCommand(core, 'ospeli_workorders_next', { team: 'estates' }, bot);
  assert.equal(agent.total, 1, 'setup: one job in the agent\'s line');
  assert.doesNotMatch(agent.reason, /it is the only job open for this team\.$/);
  assert.match(agent.reason, /in the wards this agent may see/);
});

test('#117 (4 Dec): an agent whose line leaves nothing out keeps the plain reason', async () => {
  const core = await setup();
  // Close the plant job, so the every-ward agent's line is the whole line.
  const list = await runCommand(core, 'ospeli_workorders_list', { assetId: 'asset-boiler-1' }, tech);
  for (const w of list.workOrders) await runCommand(core, 'ospeli_workorders_complete', { workOrderId: w.id, outcome: 'fixed' }, tech);
  const person = await runCommand(core, 'ospeli_workorders_next', { team: 'estates' }, tech);
  const agent = await runCommand(core, 'ospeli_workorders_next', { team: 'estates' }, bot);
  assert.equal(agent.note, undefined, 'setup: nothing left out');
  assert.equal(agent.reason, person.reason);
});
