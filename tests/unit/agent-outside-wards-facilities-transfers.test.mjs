// Security and audit, 3 Dec (night 10); ospeli/ospeli#126, the part the Critic found still open on
// 1 Dec. An agent listed for one ward, or for no ward at all, could still queue proposals about
// places and things outside any ward: a waste collection or a utility outage at a building, the end
// of an outage, a vehicle taken off the road, a vehicle's crew. Assets, work orders and jobs already
// follow the rule "only an agent allowed on every ward of the site may act on places outside a ward"
// (#26); these five commands did not name where they act, so the gate never ran for them.
// Each attack below was answered "proposed" before. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName } from '../../web/app/core/commands.js';

const END = '2026-11-08T12:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const coo = human('coo');
const example = (name) => structuredClone(commandByName(name).example.input);

// Each command, the role an agent would be listed for, and the input (from the command's own example).
const CALLS = [
  ['ospeli_facilities_waste_record', 'estates-tech'],
  ['ospeli_facilities_outage_start', 'estates-tech'],
  ['ospeli_transfers_vehicle_status', 'fleet-supervisor'],
  ['ospeli_transfers_vehicle_crew', 'driver'],
];

async function setup(role, wards) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const every = (await core.listEntities('ward')).map((w) => w.id);
  const given = wards === 'all' ? every : wards;
  await runCommand(core, 'ospeli_agents_add', { name: 'site-helper', role, wards: given, days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(every.map((w) => [w, true])) }, coo);
  return { core, bot: { type: 'agent', role, agent: 'site-helper' } };
}
const attempt = async (core, name, input, bot) => { try { return { out: await runCommand(core, name, input, bot) }; } catch (err) { return { err }; } };

// A waste collection is people only for every agent since #227 (a person who was there records it),
// so it is refused before any ward is looked at; tests/unit/agent-witness-rule-227.test.mjs covers it.
const AGENT_CALLS = CALLS.filter(([name]) => commandByName(name).witness !== true);
for (const [name, role] of AGENT_CALLS) {
  for (const [label, wards] of [['one ward', ['ward-a1']], ['no ward', []]]) {
    test(`${name}: an agent given ${label} cannot queue it, and the refusal is recorded`, async () => {
      const { core, bot } = await setup(role, wards);
      const before = (await core.proposals()).length;
      const { out, err } = await attempt(core, name, example(name), bot);
      assert.equal(out, undefined, `a proposal was queued for a place outside the agent's wards: ${out?.proposal?.id}`);
      assert.equal(err?.code, 'agents-off');
      assert.match(err.message, /every ward/);
      assert.equal((await core.proposals()).length, before, 'nothing waits for a person');
      const last = (await core.auditLog()).at(-1);
      assert.equal(last.action, 'agent.refused');
      assert.equal(last.detail.reason, 'outside-wards');
    });
  }
  test(`${name}: an agent allowed on every ward may still propose it`, async () => {
    const { core, bot } = await setup(role, 'all');
    const { out, err } = await attempt(core, name, example(name), bot);
    assert.equal(err, undefined, err?.message);
    assert.equal(out.status, 'proposed');
  });
}

test('ending an outage: refused the same way for a real outage and for an id that is not there', async () => {
  const { core, bot } = await setup('estates-tech', ['ward-a1']);
  const started = await runCommand(core, 'ospeli_facilities_outage_start', example('ospeli_facilities_outage_start'), human('estates-tech'));
  const real = await attempt(core, 'ospeli_facilities_outage_end', { ...example('ospeli_facilities_outage_end'), outageId: started.outageId }, bot);
  const none = await attempt(core, 'ospeli_facilities_outage_end', { ...example('ospeli_facilities_outage_end'), outageId: 'out-99999' }, bot);
  assert.equal(real.out, undefined, 'a proposal to end a real outage was queued');
  assert.equal(real.err?.code, 'agents-off');
  assert.equal(none.err?.code, real.err.code, 'the refusal must not tell the agent which outage ids exist');
  assert.equal(none.err.message, real.err.message);
});

test('a person is not affected: the same calls run for the roles that own them', async () => {
  const { core } = await setup('estates-tech', []);
  for (const [name, role] of CALLS) assert.equal((await runCommand(core, name, example(name), human(role))).status, 'done', name);
});
