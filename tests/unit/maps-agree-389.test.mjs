// Our way now (ospeli/ospeli#389, lean re-review 6 Dec): after a change is kept, a person agrees a
// map version as "our way", with an owner ROLE (never a name) and a date. ospeli_maps_agree is a
// people-only map write: it copies the steps of Today or Proposed into the map's agreed version,
// stores the owner role and the date (the device's clock), and writes one audit entry. Ospeli
// never agrees a version itself. ospeli_maps_get returns it (null when none). With the guide off
// and agents off it works the same.
// Synthetic only: a made-up three-step clinic visit, made-up times; the clock is pinned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';

const human = { type: 'human', role: 'outpatient-manager' };
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);

async function setup() {
  let t = Date.parse('2026-11-16T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}, actor = human) => runCommand(core, name, input, actor);
  const walk = async (mapId = null) => {
    await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title: 'Morning clinic visit', guidanceSeen: true });
    for (const [i, [name, role]] of [['Arrived', 'Patient'], ['Seen by nurse', 'Clinic nurse'], ['Left', 'Patient']].entries()) {
      tick(60 + i * 120); await tap('ospeli_walks_step_start'); tick(120); await tap('ospeli_walks_step_done');
      if (!mapId) await tap('ospeli_walks_step_name', { name, role });
    }
    tick(10);
    return (await tap('ospeli_walks_finish')).mapId;
  };
  return { core, tap, walk, tick };
}
const get = (x, mapId, format = 'detailed') => x.tap('ospeli_maps_get', { mapId, format });

test('the command is a people-only map write: map, version and owner role, the role from the role list, an example', () => {
  const c = commandByName('ospeli_maps_agree');
  assert.ok(c, 'ospeli_maps_agree exists');
  assert.equal(c.kind, 'write');
  assert.equal(c.approval, true);
  assert.equal(c.agents, false, 'people only: Ospeli never agrees a way itself');
  assert.deepEqual(c.roles, commandByName('ospeli_maps_step_update').roles);
  assert.equal(c.input.additionalProperties, false);
  assert.deepEqual(c.input.required, ['mapId', 'version', 'ownerRole']);
  assert.deepEqual(Object.keys(c.input.properties).sort(), ['expectedRevision', 'mapId', 'ownerRole', 'version']);
  assert.ok(Array.isArray(c.input.properties.ownerRole.enum) && c.input.properties.ownerRole.enum.includes('clinic-nurse'), 'the owner is a role id from the list');
  assert.ok(c.example?.input && validate(c.input, c.example.input).length === 0);
  assert.ok(commandByName('ospeli_maps_get').output.properties.agreed, 'ospeli_maps_get says it returns the agreed version');
});

test('no agreed version until a person agrees one; then Today\'s steps, the owner role and the date are kept; one audit entry', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId);
  let m = await get(x, mapId);
  assert.equal(m.agreed, null, 'no agreed version yet');
  ok('ospeli_maps_get', m);
  x.tick(3600);
  const when = x.core.now();
  const out = await x.tap('ospeli_maps_agree', { mapId, version: 'today', ownerRole: 'clinic-nurse', expectedRevision: m.revision });
  ok('ospeli_maps_agree', out);
  assert.equal(out.status, 'done'); assert.equal(out.revision, m.revision + 1);
  m = await get(x, mapId);
  ok('ospeli_maps_get', m);
  assert.ok(m.agreed, 'there is an agreed version');
  assert.equal(m.agreed.version, 'today');
  assert.equal(m.agreed.ownerRole, 'clinic-nurse', 'it has an owner role');
  assert.equal(m.agreed.ownerRoleName, 'Clinic nurse');
  assert.equal(m.agreed.at, when, 'it has a date, from the device clock');
  assert.equal(m.agreed.stepCount, 3);
  assert.deepEqual(m.agreed.steps.map((s) => [s.name, s.role]), m.today.steps.map((s) => [s.name, s.role]), 'the steps as they were');
  assert.equal((await get(x, mapId, 'short')).agreed.steps, undefined, 'short: no steps');
  const audit = (await x.core.auditLog()).filter((a) => a.action === 'map.agreed');
  assert.equal(audit.length, 1, 'one log entry');
  assert.equal(audit[0].target, mapId);
  assert.equal(audit[0].actorType, 'human');
  assert.equal(audit[0].actorRole, 'outpatient-manager');
  assert.deepEqual(audit[0].detail, { version: 'today', ownerRole: 'clinic-nurse' });
});

test('Proposed agreed as our way: its own steps are kept, and a later change to Proposed does not move the agreed way', async () => {
  const x = await setup();
  const created = await x.tap('ospeli_maps_create', { from: 'fault' });
  const mapId = created.mapId;
  let m = await get(x, mapId);
  const first = m.proposed.steps[0];
  await x.tap('ospeli_maps_step_remove', { mapId, version: 'proposed', stepId: m.proposed.steps[1].id });
  m = await get(x, mapId);
  await x.tap('ospeli_maps_agree', { mapId, version: 'proposed', ownerRole: 'estates-tech', expectedRevision: m.revision });
  m = await get(x, mapId);
  assert.equal(m.agreed.version, 'proposed');
  assert.equal(m.agreed.stepCount, m.proposed.steps.length);
  assert.equal(m.agreed.stepCount, m.today.steps.length - 1);
  await x.tap('ospeli_maps_step_remove', { mapId, version: 'proposed', stepId: first.id });
  const after = await get(x, mapId);
  assert.equal(after.agreed.stepCount, m.agreed.stepCount, 'the agreed way is a copy, not a link');
  // Agreeing again replaces it (a new date, a new owner role), with a second log entry.
  x.tick(86400);
  const when = x.core.now();
  await x.tap('ospeli_maps_agree', { mapId, version: 'today', ownerRole: 'ops-manager', expectedRevision: after.revision });
  const again = await get(x, mapId);
  assert.equal(again.agreed.ownerRole, 'ops-manager');
  assert.equal(again.agreed.at, when);
  assert.notEqual(again.agreed.at, after.agreed.at, 'a new date');
  assert.equal((await x.core.auditLog()).filter((a) => a.action === 'map.agreed').length, 2);
});

test('refused: no owner role, a person\'s name as the owner, free text, an empty version, a stale revision, a missing map', async () => {
  const x = await setup();
  const mapId = await x.walk();
  const m = await get(x, mapId);
  await assert.rejects(x.tap('ospeli_maps_agree', { mapId, version: 'today' }), code('invalid-input'));
  await assert.rejects(x.tap('ospeli_maps_agree', { mapId, version: 'today', ownerRole: 'Sister Mary Brown' }), code('invalid-input'));
  await assert.rejects(x.tap('ospeli_maps_agree', { mapId, version: 'today', ownerRole: 'clinic-nurse', note: 'from Monday' }), code('invalid-input'));
  await assert.rejects(x.tap('ospeli_maps_agree', { mapId, version: 'today', ownerRole: 'clinic-nurse', expectedRevision: m.revision + 5 }), code('conflict'));
  await assert.rejects(x.tap('ospeli_maps_agree', { mapId: 'map-999', version: 'today', ownerRole: 'clinic-nurse' }), code('not-found'));
  const blank = (await x.tap('ospeli_maps_create', { from: 'blank' })).mapId;
  await assert.rejects(x.tap('ospeli_maps_agree', { mapId: blank, version: 'today', ownerRole: 'clinic-nurse' }), code('invalid-input'));
  assert.equal((await get(x, mapId)).agreed, null);
  assert.equal((await x.core.auditLog()).filter((a) => a.action === 'map.agreed').length, 0);
});

test('an agent is refused, even a listed one with access on; nothing is proposed or stored', async () => {
  const x = await setup();
  const mapId = await x.walk();
  const ops = { type: 'human', role: 'ops-manager' };
  await x.tap('ospeli_agents_add', { name: 'map-helper', role: 'outpatient-manager', days: 30 }, ops);
  await x.tap('ospeli_agents_set_access', { allowed: true }, ops);
  await assert.rejects(x.tap('ospeli_maps_agree', { mapId, version: 'today', ownerRole: 'clinic-nurse' }, { type: 'agent', role: 'outpatient-manager', agent: 'map-helper' }), code('forbidden'));
  assert.equal((await get(x, mapId)).agreed, null);
  assert.equal((await x.tap('ospeli_proposals_list', { status: 'pending' }, ops)).proposals.filter((p) => p.command === 'ospeli_maps_agree').length, 0);
});

test('AI off: with the guide off and agents off, a person still agrees our way', async () => {
  const x = await setup();
  const mapId = await x.walk();
  await x.tap('ospeli_maps_guide_set', { on: false });
  const m = await get(x, mapId);
  await x.tap('ospeli_maps_agree', { mapId, version: 'today', ownerRole: 'clinic-receptionist', expectedRevision: m.revision });
  const after = await get(x, mapId);
  assert.equal(after.agreed.ownerRole, 'clinic-receptionist');
  assert.ok(after.agreed.at);
});
