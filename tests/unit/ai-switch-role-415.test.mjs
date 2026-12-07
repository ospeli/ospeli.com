// Who holds the AI helpers off switch (ospeli/ospeli#415, Rule 5: every AI feature has an off switch
// per site). At a polyclinic (Example Polyclinic, or a clinic's own setup, P23) the switch is held by
// roles on the polyclinic's own list, the Outpatient manager first (the clinic's site lead); at Example
// General Hospital it stays with the Operations manager or COO, as before. The last change says the
// role and the time, never a person. AI stays Off by default. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, CommandError, agentAdmins } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { POLYCLINIC_ROLES } from '../../web/app/core/model.js';
import { writeOwnSetup, ownDefaults } from '../../web/app/core/own-setup.js';

const NOW = '2026-11-10T14:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const forbidden = (err) => err instanceof CommandError && err.code === 'forbidden';
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);

async function site(shape) {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
  if (shape === 'own') await writeOwnSetup(core, ownDefaults(), { run: (n, i) => runCommand(core, n, i, human('outpatient-manager')) });
  else await core.setMeta('generator', { example: shape });
  await core.putEntities([{ id: 'site-t', type: 'site', name: 'Test site' }, { id: 'ward-a1', type: 'ward', name: 'Ward A1', parentId: 'site-t' }], 'system', 'test');
  return core;
}
const run = (core, name, input, role) => runCommand(core, name, input, human(role));

test('the holders at a polyclinic are on the polyclinic\'s own role list, the Outpatient manager among them; the hospital keeps Operations manager or COO', () => {
  const clinic = agentAdmins('polyclinic');
  assert.ok(clinic.length > 0);
  assert.ok(clinic.includes('outpatient-manager'), 'the clinic\'s site lead holds the switch');
  assert.deepEqual(clinic.filter((r) => !POLYCLINIC_ROLES.includes(r)), [], 'no holder outside the polyclinic\'s list');
  assert.deepEqual(agentAdmins('hospital'), ['ops-manager', 'coo']);
  assert.deepEqual(agentAdmins(null), ['ops-manager', 'coo'], 'nothing says: the hospital rule');
});

for (const shape of ['polyclinic', 'own']) {
  test(`${shape === 'own' ? 'a clinic\'s own setup' : 'Example Polyclinic'}: Off by default; the Outpatient manager can turn AI helpers on and off; the change names the role and the time`, async () => {
    const core = await site(shape);
    let view = await run(core, 'ospeli_agents_list', {}, 'outpatient-manager');
    ok('ospeli_agents_list', view);
    assert.equal(view.dial, 'off', 'AI is Off by default');
    assert.equal(view.canChange, true);
    assert.equal(view.changed, null, 'no change yet');
    assert.ok(view.holders.every((r) => POLYCLINIC_ROLES.includes(r)) && view.holders.includes('outpatient-manager'));
    assert.match(view.holderNames, /Outpatient manager/);
    assert.doesNotMatch(view.holderNames, /COO/);

    await run(core, 'ospeli_agents_set_access', { allowed: true }, 'outpatient-manager');
    view = await run(core, 'ospeli_agents_list', {}, 'clinic-receptionist');
    ok('ospeli_agents_list', view);
    assert.equal(view.dial, 'advise');
    assert.equal(view.canChange, false, 'a receptionist sees it, cannot change it');
    assert.deepEqual(view.changed, { on: true, at: NOW, byRole: 'outpatient-manager', byRoleName: 'Outpatient manager' });

    await run(core, 'ospeli_agents_add', { name: 'clinic-helper', role: 'clinic-receptionist', days: 7 }, 'outpatient-manager');
    await run(core, 'ospeli_agents_remove', { name: 'clinic-helper' }, 'outpatient-manager');

    // A ward switch with the dial already on is not a change of on or off.
    await run(core, 'ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, 'ops-manager');
    assert.equal((await run(core, 'ospeli_agents_list', {}, 'clinic-nurse')).changed.byRole, 'outpatient-manager');

    await run(core, 'ospeli_agents_set_access', { allowed: false }, 'ops-manager');
    assert.deepEqual((await run(core, 'ospeli_agents_list', {}, 'clinic-nurse')).changed, { on: false, at: NOW, byRole: 'ops-manager', byRoleName: 'Operations manager' });

    await run(core, 'ospeli_agents_set_access', { allowed: true }, 'outpatient-manager');
    await run(core, 'ospeli_agents_stop_all', {}, 'clinic-nurse');
    assert.deepEqual((await run(core, 'ospeli_agents_list', {}, 'outpatient-manager')).changed, { on: false, at: NOW, byRole: 'clinic-nurse', byRoleName: 'Clinic nurse' }, 'stop all is a turn-off too');

    // A role outside the clinic's list does not hold the switch here.
    await assert.rejects(run(core, 'ospeli_agents_set_access', { allowed: true }, 'coo'), forbidden);
    assert.equal((await run(core, 'ospeli_agents_list', {}, 'coo')).canChange, false);
    const changed = (await run(core, 'ospeli_agents_list', {}, 'outpatient-manager')).changed;
    assert.deepEqual(Object.keys(changed).sort(), ['at', 'byRole', 'byRoleName', 'on'], 'a role and a time, nothing about a person');
  });
}

test('Example General Hospital: Operations manager and COO still hold it; the Outpatient manager does not', async () => {
  const core = await site('hospital');
  const view = await run(core, 'ospeli_agents_list', {}, 'outpatient-manager');
  assert.equal(view.dial, 'off');
  assert.equal(view.canChange, false);
  assert.deepEqual(view.holders, ['ops-manager', 'coo']);
  assert.equal(view.holderNames, 'Operations manager or COO');
  await assert.rejects(run(core, 'ospeli_agents_set_access', { allowed: true }, 'outpatient-manager'), forbidden);
  await assert.rejects(run(core, 'ospeli_agents_add', { name: 'x-helper', role: 'bed-manager', days: 7 }, 'outpatient-manager'), forbidden);
  await run(core, 'ospeli_agents_set_access', { allowed: true }, 'ops-manager');
  await run(core, 'ospeli_agents_set_access', { allowed: false }, 'coo');
  assert.deepEqual((await run(core, 'ospeli_agents_list', {}, 'ward-nurse')).changed, { on: false, at: NOW, byRole: 'coo', byRoleName: 'COO' });
});

test('the handover says the last change: AI helpers turned on by <role>', async () => {
  const core = await site('polyclinic');
  assert.equal((await run(core, 'ospeli_handover_now', {}, 'clinic-nurse')).ai, null);
  await run(core, 'ospeli_agents_set_access', { allowed: true }, 'outpatient-manager');
  const r = await run(core, 'ospeli_handover_now', {}, 'clinic-nurse');
  ok('ospeli_handover_now', r);
  assert.deepEqual(r.ai, { on: true, at: NOW, byRole: 'outpatient-manager', byRoleName: 'Outpatient manager' });
});
