// ospeli/ospeli#304 (the blame half): an action title that blames or punishes a role is refused
// ("Discipline the night porter for the delay"), because on a small site a role is one person and
// Ospeli measures flows, never people. Checked on kit.blameIn and on ospeli_actions_create and
// ospeli_actions_update. The operational lines below must still pass. The clinical-words half of
// #304 waits for a lead's pick and is not here. Synthetic data only: every line is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { actionCommands } from '../../web/app/core/action-commands.js';
import { blameIn, NO_BLAME } from '../../web/app/core/kit.js';

const END = '2026-11-06T18:00:00.000Z';
const CMDS = Object.fromEntries(actionCommands([{ id: 'blame304', ACTION_SOURCES: [{ kind: 'incident', roles: ['ops-manager'] }] }]).map((c) => [c.name, c]));
async function run(core, name, input) {
  const c = CMDS[name];
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
  if (c.check) c.check(input);
  return c.run(core, input, { actor: { type: 'human', role: 'ops-manager' }, wards: null });
}
async function site() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return core;
}
const create = (core, title) => run(core, 'ospeli_actions_create', { title, notAName: true, ownerRole: 'ward-nurse', source: { kind: 'incident', id: 'inc-00001' } });

const BLAME = [
  'Discipline the night porter for the delay',
  'The new porter is useless and slow',
  'It was the fault of the cleaner',
  "The driver's fault, late again",
  'The agency nurse is to blame',
  'Give the cleaner a written warning',
  'Sack the porter',
  'Lazy staff on the night shift',
  'Reprimand the receptionist for the queue',
];
const PASS = [
  'Move the drip stands out of the corridor',
  'Porter to check the fire doors on the east corridor',
  'Brief the fire warden team on the new exit',
  'Fault on the nurse call bell in bay 3',
  'Fault on the staff room door',
  'Fault with the porter radios',
  'Multi-discipline team meeting on the queue',
  'Run fire safety staff training before the clinic',
  'Porter to empty the linen sacks before noon',
  'Lift fault reported by the porter at 09:10',
  'No-blame review of the delay with the whole team',
  'Each discipline names one lead nurse for the huddle',
  'Multidisciplinary huddle moved to 08:30',
  'The new booking system is useless at peak times',
  'Night shift short of one porter, jobs waiting over 30 minutes',
  'Cover the desk while the receptionist is on break',
  'Ask the team why the second room sat empty',
];

test('blameIn finds blame aimed at a role and lets operational lines through (#304)', () => {
  for (const t of BLAME) assert.equal(blameIn(t), true, `missed: ${t}`);
  for (const t of PASS) assert.equal(blameIn(t), false, `wrongly blame: ${t}`);
});

test('ospeli_actions_create refuses a title that blames a role, and says why (#304)', async () => {
  const core = await site();
  for (const t of BLAME) {
    await assert.rejects(create(core, t), (e) => e instanceof CommandError && e.code === 'invalid-input' && e.detail?.blame === true && e.message.includes(NO_BLAME), t);
  }
  for (const t of PASS) {
    const out = await create(core, t);
    assert.equal(out.status, 'done', t);
  }
});

test('ospeli_actions_update refuses a new title that blames a role (#304)', async () => {
  const core = await site();
  const made = await create(core, 'Clear the corridor by the side rooms');
  const actionId = made.action?.id ?? made.actionId ?? made.id;
  assert.ok(actionId, 'the action was raised');
  await assert.rejects(run(core, 'ospeli_actions_update', { actionId, title: 'Discipline the night porter for the delay', notAName: true }),
    (e) => e instanceof CommandError && e.detail?.blame === true);
});
