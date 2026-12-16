// #384 (re-review round 3): an action's "Done" can be tapped by a role other than its owner. That
// stays allowed, and the screen says so: "Done, tapped by Outpatient manager". The owner's own Done
// reads "Done". Made-up action; roles only, never a person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { doneWords } from '../../web/app/modules/result-action.js';

async function doneBy(role) {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-12-07T14:00:00Z') });
  const run = (name, input, r) => runCommand(core, name, input, { type: 'human', role: r });
  const made = await run('ospeli_actions_create', { title: 'Look at the wait before the nurse', ownerRole: 'clinic-receptionist', source: { kind: 'walk', id: 'wal-00001' } }, 'outpatient-manager');
  const id = made.actionId || made.action?.id || made.id;
  await run('ospeli_actions_status', { actionId: id, status: 'done' }, role);
  const out = await run('ospeli_actions_list', { status: 'done' }, 'outpatient-manager');
  return out.actions.find((a) => a.id === id);
}

test('#384: Done tapped by a role that does not own the action: the read says which role, and the Result says it', async () => {
  const a = await doneBy('clinic-nurse');
  assert.equal(a.status, 'done');
  assert.equal(a.doneByRole, 'clinic-nurse');
  assert.equal(doneWords(a), 'Done, tapped by Clinic nurse');
});

test('#384: Done tapped by the owner role reads "Done"; an open action reads its own state', async () => {
  const a = await doneBy('clinic-receptionist');
  assert.equal(a.doneByRole, 'clinic-receptionist');
  assert.equal(doneWords(a), 'Done');
  assert.equal(doneWords({ ...a, status: 'open', statusName: 'Open', doneByRole: null }), 'Open');
});
