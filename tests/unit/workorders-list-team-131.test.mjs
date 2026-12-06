// Issue #131 point 4: a team filter on ospeli_workorders_list, so a page or an agent can count one
// team's queue (the Facilities faults card showed the next job only, with no count).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { faultsFor } from '../../web/app/core/workorders.js';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'fix-bot') => ({ type: 'agent', role, agent: name });
const schemaOk = (out) => assert.deepEqual(validate(commandByName('ospeli_workorders_list').output, out, 'output'), []);

// Three faults on ward A1 for the facilities team; one is then assigned to the medical equipment team.
async function hospital() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const { assets } = await runCommand(core, 'ospeli_assets_list', { locationId: 'ward-a1', limit: 1000 }, human('ward-nurse'));
  const ids = [];
  for (const [kind, fault, priority] of [['sink', 'Tap leaking', 'urgent'], ['light', 'Tripped breaker', 'high'], ['ac', 'AC not cooling', 'routine']]) {
    const out = await runCommand(core, 'ospeli_workorders_report_fault', { assetId: assets.find((a) => a.kind === kind).id, fault, priority }, human('ward-nurse'));
    ids.push(out.workOrder?.id ?? out.id);
  }
  return { core, ids };
}

test('the input schema offers team, with the teams of the work-order model', () => {
  const p = commandByName('ospeli_workorders_list').input.properties.team;
  assert.ok(p, 'team is an input');
  assert.deepEqual(p.enum, ['estates', 'biomed', 'contractor']);
});

test('team keeps only that team\'s work orders, and the counts are for that team', async () => {
  const { core } = await hospital();
  const all = await runCommand(core, 'ospeli_workorders_list', { state: 'open', limit: 500 }, human('ops-manager'));
  const wo = all.workOrders.find((w) => w.team === 'estates' && w.locationName);
  await runCommand(core, 'ospeli_workorders_assign', { workOrderId: wo.id, team: 'biomed' }, human('ops-manager'));
  const after = await runCommand(core, 'ospeli_workorders_list', { state: 'open', limit: 500 }, human('ops-manager'));
  const byTeam = (t) => after.workOrders.filter((w) => w.team === t);
  for (const team of ['estates', 'biomed', 'contractor']) {
    const out = await runCommand(core, 'ospeli_workorders_list', { state: 'open', team, limit: 500 }, human('ops-manager'));
    schemaOk(out);
    assert.ok(out.workOrders.every((w) => w.team === team), `${team}: only its own`);
    assert.deepEqual(out.workOrders.map((w) => w.id), byTeam(team).map((w) => w.id), `${team}: same order as the whole queue`);
    assert.equal(out.total, byTeam(team).length);
    assert.equal(out.counts.open, byTeam(team).length, `${team}: open count is the team's`);
    assert.equal(out.counts.overdue, byTeam(team).filter((w) => w.overdue).length);
  }
  const bio = await runCommand(core, 'ospeli_workorders_list', { team: 'biomed' }, human('ops-manager'));
  assert.ok(bio.workOrders.some((w) => w.id === wo.id), 'the job assigned to the medical equipment team is in its list');
  const est = await runCommand(core, 'ospeli_workorders_list', { team: 'estates', limit: 500 }, human('ops-manager'));
  assert.ok(!est.workOrders.some((w) => w.id === wo.id), 'and no longer in the facilities team\'s list');
});

test('team works with completed and all, and with locationId', async () => {
  const { core } = await hospital();
  const est = await runCommand(core, 'ospeli_workorders_list', { state: 'all', team: 'estates', locationId: 'ward-a1', limit: 500 }, human('ops-manager'));
  assert.ok(est.total >= 1 && est.workOrders.every((w) => w.team === 'estates'));
  const none = await runCommand(core, 'ospeli_workorders_list', { state: 'completed', team: 'contractor' }, human('ops-manager'));
  assert.equal(none.total, 0);
});

test('an unknown team is refused as invalid input', async () => {
  const { core } = await hospital();
  await assert.rejects(runCommand(core, 'ospeli_workorders_list', { team: 'plumbers' }, human('ops-manager')),
    (err) => err instanceof CommandError && err.code === 'invalid-input');
});

test('an agent: a team-narrowed answer says what was left out in words, never the number (#117)', async () => {
  const { core } = await hospital();
  const coo = human('coo');
  const tech = human('estates-tech');
  const bot = agent('estates-tech', 'fix-helper');
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_add', { name: 'fix-helper', role: 'estates-tech', wards, days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, coo);
  // An urgent job on plant, outside every ward: the agent may not see it.
  await runCommand(core, 'ospeli_workorders_report_fault', { assetId: 'asset-boiler-1', fault: faultsFor('boiler')[0], priority: 'urgent' }, tech);
  const person = await runCommand(core, 'ospeli_workorders_list', { team: 'estates', limit: 500 }, tech);
  const out = await runCommand(core, 'ospeli_workorders_list', { team: 'estates', limit: 500 }, bot);
  schemaOk(out);
  assert.ok(person.total > out.total, 'the plant job is left out for the agent');
  assert.equal(out.omitted, undefined, 'no number with a narrowing filter');
  assert.match(out.note, /^Some work orders left out/);
  assert.doesNotMatch(out.note, /\d/);
});
