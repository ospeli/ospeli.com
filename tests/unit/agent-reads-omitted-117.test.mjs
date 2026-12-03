// Issue #117 (read side, points 2 and 4): an agent's read of the work-order queue, the assets or
// the task queue leaves out what lies outside the wards it may see (departments, plant, lifts),
// and nothing said so: "No job is waiting for this team" was stated as fact. Now a filtered read
// carries `omitted` (how many were left out, never which) and a plain `note`, as the short bed
// board does. What an agent may see is unchanged (#26 / #126). Synthetic data only.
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

async function setup(wards = 'all') {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  if (wards === 'all') wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_add', { name: 'fix-helper', role: 'estates-tech', wards, days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_add', { name: 'support-helper', role: 'support-supervisor', wards, days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, coo);
  // An urgent job on plant (outside every ward), so it is the person's suggestion.
  await runCommand(core, 'ospeli_workorders_report_fault', { assetId: 'asset-boiler-1', fault: faultsFor('boiler')[0], priority: 'urgent' }, tech);
  return core;
}

test('#117: an all-wards agent\'s work-order reads say how many jobs outside wards were left out', async () => {
  const core = await setup();
  const person = await runCommand(core, 'ospeli_workorders_list', { limit: 500 }, tech);
  const agent = await runCommand(core, 'ospeli_workorders_list', { limit: 500 }, bot);
  assert.ok(person.total > agent.total, 'the plant job is outside every ward');
  assert.equal(agent.omitted, person.total - agent.total, 'omitted counts what the agent was not shown');
  assert.match(agent.note, /outside the wards this agent may see/);
  assert.equal(person.omitted, undefined, 'a person\'s answer is unchanged');

  const pNext = await runCommand(core, 'ospeli_workorders_next', {}, tech);
  const aNext = await runCommand(core, 'ospeli_workorders_next', {}, bot);
  // ospeli_workorders_next is always for one team (a narrowing filter): words only, never the number.
  assert.ok(pNext.total > aNext.total);
  assert.equal(aNext.omitted, undefined);
  assert.match(aNext.note, /^Some jobs waiting for this team are left out/);
  assert.doesNotMatch(aNext.note, /\d/);
});

test('#117: an agent with no wards is not told "No job is waiting for this team" as fact', async () => {
  const core = await setup([]);
  const pNext = await runCommand(core, 'ospeli_workorders_next', {}, tech);
  assert.ok(pNext.total > 0);
  const aNext = await runCommand(core, 'ospeli_workorders_next', {}, bot);
  assert.equal(aNext.workOrder, null);
  assert.equal(aNext.omitted, undefined, 'one team is a narrowing filter: words only');
  assert.match(aNext.note, /^Some jobs waiting for this team are left out/);
  assert.notEqual(aNext.reason, 'No job is waiting for this team.');
  assert.match(aNext.reason, /wards this agent may see/);
});

test('#117: ospeli_assets_list says how many assets outside the agent\'s wards were left out', async () => {
  const core = await setup();
  const person = await runCommand(core, 'ospeli_assets_list', { limit: 1000 }, tech);
  const agent = await runCommand(core, 'ospeli_assets_list', { limit: 1000 }, bot);
  assert.ok(person.total > agent.total);
  assert.equal(agent.omitted, person.total - agent.total);
  assert.match(agent.note, /left out/);
  assert.ok(!agent.note.includes('asset-'), 'the note names no asset');
});

test('#117: ospeli_tasks_list says how many jobs outside the agent\'s wards were left out', async () => {
  const core = await setup();
  const sup = { type: 'human', role: 'support-supervisor' };
  const kinds = await runCommand(core, 'ospeli_tasks_kinds', {}, sup);
  const deptIds = (await core.listEntities('department')).map((d) => d.id);
  const kind = kinds.kinds.find((k) => k.askable && !k.needsTo && k.placeTypes.includes('department') && k.requestRoles.includes('support-supervisor'))
    || kinds.kinds.find((k) => k.askable && !k.needsTo && k.placeTypes.includes('department'));
  assert.ok(kind && deptIds.length, 'a job can be asked for at a department');
  const asker = { type: 'human', role: kind.requestRoles[0] };
  await runCommand(core, 'ospeli_tasks_request', { kind: kind.id, locationId: deptIds[0], ...(kind.details ? { detail: kind.details[0] } : {}) }, asker);
  const person = await runCommand(core, 'ospeli_tasks_list', { limit: 500 }, sup);
  const agent = await runCommand(core, 'ospeli_tasks_list', { limit: 500 }, { type: 'agent', role: 'support-supervisor', agent: 'support-helper' });
  assert.ok(person.total > agent.total);
  assert.equal(agent.omitted, person.total - agent.total);
  assert.match(agent.note, /left out/);
});

test('#117: an agent read that leaves nothing out has no note (and, with a narrowing filter, no number)', async () => {
  const core = await setup();
  const agent = await runCommand(core, 'ospeli_workorders_list', { locationId: 'ward-a1' }, bot);
  assert.equal(agent.omitted, undefined, 'locationId is a narrowing filter: never the number');
  assert.equal(agent.note, undefined);
});

test('#117: a read with a narrowing filter that leaves something out says so in words, never the number', async () => {
  const core = await setup();
  const agent = await runCommand(core, 'ospeli_workorders_list', { state: 'open', overdue: false, limit: 500 }, bot);
  assert.ok(typeof agent.omitted === 'number', 'overdue: false narrows nothing');
  for (const input of [{ assetId: 'asset-boiler-1' }, { overdue: true }]) {
    const a = await runCommand(core, 'ospeli_workorders_list', { ...input, limit: 500 }, bot);
    assert.equal(a.omitted, undefined, JSON.stringify(input));
    assert.match(a.note, /^Some work orders left out/, JSON.stringify(input));
    assert.doesNotMatch(a.note, /\d/);
  }
});
