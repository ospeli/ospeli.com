// ospeli/ospeli#61 item 2, for ospeli_maps_hide_suggestion: it took any id of the right shape, so a
// person or an agent could "hide" a suggestion the guide does not give on that map. The id was kept in
// the map's hidden list, an agent's call was queued as a proposal, and the trail recorded a hide of
// nothing. Now an id that does not name one of the guide's suggestions on that map now (Today or What
// if) is refused with a plain reason and the ids that can be hidden, before anything is queued. (A
// proposal whose map changed since is already expired on accept.) Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';

const NOW = '2026-12-29T09:00:00.000Z';
const human = (role = 'ops-manager') => ({ type: 'human', role });
const agent = () => ({ type: 'agent', role: 'ops-manager', agent: 'map-helper' });
const run = (core, name, input, actor = human()) => runCommand(core, name, input, actor);
async function fresh({ agents = false } = {}) {
  let t = Date.parse(NOW);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await run(core, 'ospeli_maps_create', { from: 'fault' });
  if (agents) {
    await run(core, 'ospeli_agents_set_access', { allowed: true });
    await run(core, 'ospeli_agents_add', { name: 'map-helper', role: 'ops-manager', days: 30 });
  }
  return core;
}
const hide = (core, suggestionId, actor) => run(core, 'ospeli_maps_hide_suggestion', { mapId: 'map-001', suggestionId }, actor);
const notCurrent = (id) => (e) => e instanceof CommandError && e.code === 'invalid-input'
  && e.message.startsWith(`"${id}" is not one of the guide's suggestions on this map now`) && Array.isArray(e.detail?.hideable);
const hiddenList = async (core) => (await core.getMeta('process-maps', null)).maps.find((m) => m.id === 'map-001').hidden;
const hides = async (core) => (await core.auditLog()).filter((e) => e.action === 'map.suggestion-hidden');

test('#61 item 2: a person cannot hide an id that is not a suggestion on this map; nothing is kept or recorded', async () => {
  const core = await fresh();
  for (const id of ['walks-compare', 'wait-map-001-s99', 'start']) {
    await assert.rejects(hide(core, id), notCurrent(id));
  }
  const err = await hide(core, 'walks-compare').catch((e) => e);
  assert.match(err.message, /Suggestions you can hide: .*questions/);
  assert.ok(err.detail.hideable.includes('questions') && !err.detail.hideable.includes('walks-compare'));
  assert.deepEqual(await hiddenList(core), []);
  assert.equal((await hides(core)).length, 0);
  assert.equal((await run(core, 'ospeli_maps_suggest', { mapId: 'map-001' })).hidden, 0);
});

test('#61 item 2: a current suggestion is hidden as before, and hiding it again is still fine', async () => {
  const core = await fresh();
  await hide(core, 'questions');
  await hide(core, 'questions');
  assert.deepEqual(await hiddenList(core), ['questions']);
  // Hidden ones are no longer offered for hiding.
  await assert.rejects(hide(core, 'walks-compare'), (e) => notCurrent('walks-compare')(e) && !e.detail.hideable.includes('questions'));
});

test('#61 item 2: a suggestion the guide gives on What if only can be hidden', async () => {
  const core = await fresh();
  await run(core, 'ospeli_maps_step_remove', { mapId: 'map-001', version: 'today', stepId: 'map-001-s7' });
  const today = (await run(core, 'ospeli_maps_suggest', { mapId: 'map-001', version: 'today' })).suggestions.map((s) => s.id);
  const whatIf = (await run(core, 'ospeli_maps_suggest', { mapId: 'map-001', version: 'proposed' })).suggestions.map((s) => s.id);
  assert.ok(!today.includes('wait-map-001-s7') && whatIf.includes('wait-map-001-s7'));
  await hide(core, 'wait-map-001-s7');
  assert.deepEqual(await hiddenList(core), ['wait-map-001-s7']);
});

test('#61 item 2: an agent\'s hide of an id that is not a suggestion is refused before it is queued', async () => {
  const core = await fresh({ agents: true });
  await assert.rejects(hide(core, 'walks-compare', agent()), notCurrent('walks-compare'));
  assert.equal((await core.proposals()).length, 0, 'nothing queued');
  const refused = (await core.auditLog()).filter((e) => e.action === 'agent.refused').at(-1);
  assert.equal(refused.detail.command, 'ospeli_maps_hide_suggestion');
  assert.ok(!JSON.stringify(refused.detail).includes('walks-compare'), 'the id typed is not in the refusal row');
});
