// The shared action object under the rules now on main (swarm 4 Dec, lane B):
//  - the witness rule (ospeli/ospeli#227): marking an action done (the work was seen finished) and
//    recording whether it worked (someone looked) are physical facts a person who was there records.
//    They carry the one registry flag (witness), never a per-command refusal of their own; every other
//    action command is planning, which an agent may propose and a person decides.
//  - the upgrade path (ospeli/ospeli#226): the action events are new event types at the same export
//    version, so an older export still imports, every action read runs on it, and an export holding
//    action events imports again unchanged.
// Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core, EXPORT_VERSION } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { CommandError, isWitness, WITNESS_WORDS } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { ACTION_EVENT_TYPES, deriveActions } from '../../web/app/core/actions.js';
import { actionCommands } from '../../web/app/core/action-commands.js';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const agent = (role) => ({ type: 'agent', role, agent: 'witness-action-bot' });
const PACK = { id: 'testactions', ACTION_SOURCES: [{ kind: 'incident', roles: ['ops-manager', 'ward-nurse'], checkRoles: ['ops-manager'] }] };
const CMDS = Object.fromEntries(actionCommands([PACK]).map((c) => [c.name, c]));

// The decision per command (listed in the branch's issue). A command leaves this list only by a person's decision.
const WITNESS = {
  ospeli_actions_check: true,
  ospeli_actions_check_correct: true, // #274: putting a wrong "did it work" right is seen too
  ospeli_actions_status: { field: 'status', values: ['done'] },
};

async function run(core, name, input, role = 'ops-manager') {
  const c = CMDS[name];
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
  return c.run(core, input, { actor: human(role), wards: null });
}

test('#227: done and "did it work" carry the witness flag; no other action command does', () => {
  const flagged = Object.fromEntries(Object.values(CMDS).filter((c) => c.witness).map((c) => [c.name, c.witness]));
  assert.deepEqual(flagged, WITNESS);
  // The flag replaces the command's own refusal: one rule, the core's.
  assert.equal(CMDS.ospeli_actions_check.agents, undefined, 'check is people only by the witness flag, not agents: false');
  // A step flag names real values of its field (the core checks this for registered commands too).
  assert.ok(CMDS.ospeli_actions_status.input.properties.status.enum.includes('done'));
  assert.equal(isWitness(CMDS.ospeli_actions_status, { status: 'done' }), true);
  for (const s of ['open', 'in-progress', 'dropped']) assert.equal(isWitness(CMDS.ospeli_actions_status, { status: s }), false, s);
  assert.equal(isWitness(CMDS.ospeli_actions_check, { result: 'worked' }), true);
  for (const name of ['ospeli_actions_create', 'ospeli_actions_update', 'ospeli_actions_due_set', 'ospeli_actions_link']) {
    assert.equal(CMDS[name].agents, undefined, `${name}: an agent may propose it`);
  }
});

test('#227: the commands\' own second lock uses the witness words', async () => {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  await run(core, 'ospeli_actions_create', { title: 'Clear the corridor by the side rooms', ownerRole: 'ward-nurse', source: { kind: 'incident', id: 'inc-00001' }, placeId: 'ward-a1' });
  const pre = (name, input) => CMDS[name].precheck(core, input, { actor: agent('ops-manager'), wards: new Set(['ward-a1']) });
  const witnessRefusal = (e) => e instanceof CommandError && e.code === 'forbidden' && e.detail?.peopleOnly === true && e.detail?.witness === true && e.message.includes(WITNESS_WORDS.replace(/^p/, 'P'));
  await assert.rejects(pre('ospeli_actions_status', { actionId: 'act-00001', status: 'done' }), witnessRefusal);
  await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'done' });
  await assert.rejects(pre('ospeli_actions_check', { actionId: 'act-00001', result: 'worked' }), witnessRefusal);
});

test('#226: the frozen v1 sample imports with the action object present; every action read runs on it', async () => {
  const file = JSON.parse(readFileSync(new URL('../fixtures/export-v1.json', import.meta.url), 'utf8'));
  assert.equal(file.version, 1);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  assert.deepEqual(await core.validateImport(file), []);
  await core.importData(file, 'ops-manager');
  assert.equal(deriveActions(await core.events({ type: ACTION_EVENT_TYPES })).all.length, 0, 'an old file holds no actions');
  for (const c of Object.values(CMDS).filter((x) => x.kind === 'read')) {
    try { await c.run(core, structuredClone(c.example.input), { actor: human('ops-manager'), wards: null }); } catch (err) {
      assert.ok(err instanceof CommandError, `${c.name} crashed on the v1 sample: ${err.stack}`);
    }
  }
});

test('#226: an export holding every action event type imports again at the same version, unchanged', async () => {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  await run(core, 'ospeli_actions_create', { title: 'Label the oxygen points', ownerRole: 'ward-nurse', source: { kind: 'incident', id: 'inc-00001' } });
  await run(core, 'ospeli_actions_update', { actionId: 'act-00001', ownerRole: 'bed-manager' });
  await run(core, 'ospeli_actions_due_set', { actionId: 'act-00001', dueDate: '2026-11-30' });
  await run(core, 'ospeli_actions_link', { actionId: 'act-00001', source: { kind: 'incident', id: 'inc-00002' } });
  await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'done' });
  await run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'did-not' });
  await run(core, 'ospeli_actions_check_correct', { actionId: 'act-00001', result: 'worked' });
  const out = await core.exportData();
  assert.equal(out.version, EXPORT_VERSION, 'the action object does not move the export version, so no upgrade step is needed');
  assert.deepEqual([...new Set(out.events.map((e) => e.type).filter((t) => t.startsWith('action.')))].sort(), [...ACTION_EVENT_TYPES].sort());
  const copy = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  assert.deepEqual(await copy.validateImport(structuredClone(out)), []);
  await copy.importData(structuredClone(out), 'ops-manager');
  const a = deriveActions(await copy.events({ type: ACTION_EVENT_TYPES })).byId.get('act-00001');
  assert.equal(a.status, 'done');
  assert.equal(a.checkResult, 'worked');
});
