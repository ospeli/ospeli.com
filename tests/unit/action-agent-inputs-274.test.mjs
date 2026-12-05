// The shared action commands as an agent sees them (ospeli/ospeli#274, #284; #105, #119, #101).
// No module on this branch declares ACTION_SOURCES, so listCommands() does not offer them yet and the
// registry-wide tests (kpi-summary, examples) cannot see them. This file checks them the way those
// tests will once a module opts in: every input, nested ones too, says what it is; every example runs
// as written once its "needs" line is put in place by people. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { actionCommands } from '../../web/app/core/action-commands.js';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });
// Two packs declaring sources, written the way a module would, with roles that exist in every build.
const PACKS = [
  { id: 'testactions', ACTION_SOURCES: [{ kind: 'incident', roles: ['ops-manager', 'ward-nurse'], checkRoles: ['ops-manager'] }] },
  { id: 'testaudits', ACTION_SOURCES: [{ kind: 'audit', roles: ['ops-manager'] }] },
];
const CMD_LIST = actionCommands(PACKS);
const CMDS = Object.fromEntries(CMD_LIST.map((c) => [c.name, c]));

test('every action command input, and every input inside one, has a description an agent can act on (#105, #119)', () => {
  assert.ok(CMD_LIST.length >= 10, 'the action commands are built when a pack declares a source');
  const missing = [];
  const walk = (schema, path) => {
    for (const [k, v] of Object.entries(schema?.properties || {})) {
      const p = `${path}.${k}`;
      if (!v.description || v.description.length < 15) missing.push(p);
      if (v.type === 'object' || v.properties) walk(v, p);
      if (v.items) walk(v.items, `${p}[]`);
    }
  };
  for (const c of CMD_LIST) walk(c.input, c.name);
  assert.deepEqual(missing, []);
});

// Run a command the way the command layer does for a person: schema, role list, typed-text check, run.
async function run(core, name, input, role) {
  const c = CMDS[name];
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', `${name}: ${errs.join('; ')}`);
  assert.ok(c.roles.includes(role), `${name}: ${role} may run it`);
  if (c.check) c.check(input);
  return c.run(core, input, { actor: human(role), wards: null });
}

test('every action command example runs as written once its needs line is put in place by a person (#101)', async () => {
  const create = CMDS.ospeli_actions_create;
  for (const c of CMD_LIST) {
    const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
    await loadSyntheticHospital(core, { end: END, modules: false });
    const input = structuredClone(c.example.input);
    assert.deepEqual(validate(c.input, input), [], `${c.name}: the example matches the input schema`);
    if (c.example.needs) {
      // The needs line says how an action is raised; "did it work" also needs it done first.
      assert.match(c.example.needs, /ospeli_actions_create/, `${c.name}: the needs line says how an action is raised`);
      const { actionId } = await run(core, create.name, structuredClone(create.example.input), create.roles[0]);
      if (c.name === 'ospeli_actions_check' || c.name === 'ospeli_actions_check_correct') await run(core, 'ospeli_actions_status', { actionId, status: 'done' }, create.roles[0]);
      // Correcting "did it work" needs a first answer, different from the example's.
      if (c.name === 'ospeli_actions_check_correct') await run(core, 'ospeli_actions_check', { actionId, result: input.result === 'worked' ? 'partly' : 'worked' }, CMDS.ospeli_actions_check.roles[0]);
      input.actionId = actionId;
    }
    const out = await run(core, c.name, input, c.roles[0]);
    assert.ok(out && typeof out === 'object', `${c.name}: the example answers`);
  }
});
