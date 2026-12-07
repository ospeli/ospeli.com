// ospeli/ospeli#415: the AI helpers switch at a polyclinic. done_when: at Example Polyclinic and after
// a clinic's own set-up, the Outpatient manager can see and change the AI helpers switch; if any
// phone changes it, Now and the handover say "AI helpers turned on by <role> at <time>". Fails if
// the switch still needs a role outside the polyclinic's role list, or a change is not shown.
// This file: the commands and the words, without a screen. AI stays off by default. Synthetic data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, CommandError, AGENT_ADMINS } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { POLYCLINIC_ROLES } from '../../web/app/core/model.js';
import { loadHospital } from './hospital-clock.mjs';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { aiSwitchChange, aiSwitchWords } from '../../web/app/core/ai-switch.js';

const NOW = '2026-11-10T14:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);
const fmt = { time: (iso) => iso.slice(11, 16), day: (iso) => iso.slice(0, 10) };

async function polyclinic() {
  let t = Date.parse(NOW);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: NOW, example: 'polyclinic' });
  return core;
}
async function ownSetup() {
  let t = Date.parse(NOW);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await writeOwnSetup(core, { ...ownDefaults(), sites: ['Hilltop', 'Lakeside'] }, { run: (n, i) => runCommand(core, n, i, human('outpatient-manager')) });
  return core;
}

test('the switch needs no role outside the polyclinic list: the Outpatient manager may change it', () => {
  assert.ok(AGENT_ADMINS.includes('outpatient-manager'));
  assert.ok(POLYCLINIC_ROLES.includes('outpatient-manager'));
  for (const name of ['ospeli_agents_set_access', 'ospeli_agents_add', 'ospeli_agents_remove']) {
    assert.ok(commandByName(name).roles.includes('outpatient-manager'), `${name}: the Outpatient manager may run it`);
  }
  assert.doesNotMatch(commandByName('ospeli_agents_stop_all').summary, /only the operations manager or chief operating officer/i);
});

for (const [where, open] of [['Example Polyclinic', polyclinic], ['own set-up', ownSetup]]) {
  test(`${where}: off by default; the Outpatient manager sees it and may change it; the change is recorded with role and time`, async () => {
    const core = await open();
    const start = await runCommand(core, 'ospeli_agents_list', {}, human('outpatient-manager'));
    ok('ospeli_agents_list', start);
    assert.deepEqual([start.dial, start.canChange, start.lastChange], ['off', true, null], 'off by default, nothing changed yet');
    assert.equal(await aiSwitchChange(core), null);
    assert.equal(aiSwitchWords(null, fmt), null, 'nothing to say while nobody changed it');

    // A role the polyclinic has but does not hold the switch still cannot change it.
    await assert.rejects(runCommand(core, 'ospeli_agents_set_access', { allowed: true }, human('clinic-receptionist')), code('forbidden'));
    assert.equal((await runCommand(core, 'ospeli_agents_list', {}, human('clinic-receptionist'))).canChange, false);

    await runCommand(core, 'ospeli_agents_set_access', { allowed: true }, human('outpatient-manager'));
    const on = await runCommand(core, 'ospeli_agents_list', {}, human('clinic-nurse'));
    ok('ospeli_agents_list', on);
    assert.equal(on.dial, 'advise');
    assert.deepEqual({ on: on.lastChange.on, byRole: on.lastChange.byRole, byRoleName: on.lastChange.byRoleName }, { on: true, byRole: 'outpatient-manager', byRoleName: 'Outpatient manager' });
    const c = await aiSwitchChange(core);
    assert.equal(c.at, on.lastChange.at);
    assert.equal(aiSwitchWords(c, fmt), `AI helpers turned on by Outpatient manager at ${c.at.slice(11, 16)} on ${c.at.slice(0, 10)}.`);
    assert.match(aiSwitchWords(c, fmt), /^AI helpers turned on by Outpatient manager at \d\d:\d\d/);

    // Another phone (another role) turns it off: the line says so, with that role.
    await runCommand(core, 'ospeli_agents_set_access', { allowed: false }, human('ops-manager'));
    assert.match(aiSwitchWords(await aiSwitchChange(core), fmt), /^AI helpers turned off by Operations manager at \d\d:\d\d/);
    // Stop all, by anyone, while it is on: turned off by that role.
    await runCommand(core, 'ospeli_agents_set_access', { allowed: true }, human('outpatient-manager'));
    await runCommand(core, 'ospeli_agents_stop_all', {}, human('clinic-nurse'));
    assert.match(aiSwitchWords(await aiSwitchChange(core), fmt), /^AI helpers turned off by Clinic nurse at \d\d:\d\d/);
    // Off again when already off is not a change.
    const before = await aiSwitchChange(core);
    await runCommand(core, 'ospeli_agents_set_access', { allowed: false }, human('outpatient-manager'));
    await runCommand(core, 'ospeli_agents_stop_all', {}, human('clinic-nurse'));
    assert.deepEqual(await aiSwitchChange(core), before, 'nothing changed, so the line stays');
  });
}
