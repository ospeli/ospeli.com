// SIM-1 layer 2 week 2 (ospeli/ospeli#484): a finished walk's map can be renamed by a person, for
// example to add the site ("Morning clinic visit, Main site", #444). Checked like a walk's name
// (never a person's name), people only, and the audit keeps the map id, not the words. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';

const NOW = '2027-01-12T09:00:00.000Z';
const clockFrom = (iso) => { let t = Date.parse(iso); return () => new Date(t += 1000); };
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const fresh = () => Core.open({ adapter: new MemoryAdapter(), clock: clockFrom(NOW) });

test('#484: a person renames a map; the list shows the new name; steps are untouched', async () => {
  const core = await fresh();
  const c = await runCommand(core, 'ospeli_maps_create', { from: 'discharge' }, human('outpatient-manager'));
  const before = await runCommand(core, 'ospeli_maps_get', { mapId: c.mapId }, human('outpatient-manager'));
  const out = await runCommand(core, 'ospeli_maps_rename', { mapId: c.mapId, title: '  Morning clinic visit, Main site ' }, human('outpatient-manager'));
  assert.deepEqual(validate(commandByName('ospeli_maps_rename').output, out, 'output'), []);
  const list = await runCommand(core, 'ospeli_maps_list', {}, human('outpatient-manager'));
  assert.equal(list.maps.find((m) => m.id === c.mapId).title, 'Morning clinic visit, Main site');
  const after = await runCommand(core, 'ospeli_maps_get', { mapId: c.mapId }, human('outpatient-manager'));
  assert.deepEqual(after.today.steps, before.today.steps, 'steps and times are not touched');
  const ev = (await core.auditLog()).filter((a) => a.action === 'map.renamed');
  assert.equal(ev.length, 1);
  assert.ok(!JSON.stringify(ev[0]).includes('Main site'), 'the audit keeps the map id, not the words');
});

test('#484: never a person\'s name; empty refused; people only', async () => {
  const core = await fresh();
  const c = await runCommand(core, 'ospeli_maps_create', { from: 'discharge' }, human('outpatient-manager'));
  await assert.rejects(runCommand(core, 'ospeli_maps_rename', { mapId: c.mapId, title: 'Dr Smith clinic' }, human('outpatient-manager')), code('invalid-input'));
  await assert.rejects(runCommand(core, 'ospeli_maps_rename', { mapId: c.mapId, title: '   ' }, human('outpatient-manager')), code('invalid-input'));
  await assert.rejects(runCommand(core, 'ospeli_maps_rename', { mapId: 'map-999', title: 'Clinic visit' }, human('outpatient-manager')), code('not-found'));
  assert.equal(commandByName('ospeli_maps_rename').agents, false);
  const list = await runCommand(core, 'ospeli_maps_list', {}, human('outpatient-manager'));
  assert.notEqual(list.maps[0].title, 'Dr Smith clinic');
});
