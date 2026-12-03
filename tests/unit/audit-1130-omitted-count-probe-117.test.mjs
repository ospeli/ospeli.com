// Security read of fix/117 (30 Nov). A ward the agent was not given is refused by the ward gate
// (first test: holds). But `omitted` is counted after the caller's own filters, so for a place
// that is not a ward (a department, plant: no gate yet, #126) an agent can ask one place at a
// time and be told exactly how many assets it holds. "How many, never which" becomes "how many,
// in the place I name". Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand } from '../../web/app/core/commands.js';

const END = '2026-11-08T12:00:00.000Z';
const coo = { type: 'human', role: 'coo' };
const tech = { type: 'human', role: 'estates-tech' };
const bot = { type: 'agent', role: 'estates-tech', agent: 'fix-helper' };

async function setup() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_add', { name: 'fix-helper', role: 'estates-tech', wards: [wards[0]], days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { [wards[0]]: true } }, coo);
  return { core, wards };
}

test('fix/117: a ward the agent was not given: naming it gets a refusal, not a count', async () => {
  const { core, wards } = await setup();
  await assert.rejects(() => runCommand(core, 'ospeli_assets_list', { locationId: wards[1], limit: 1000 }, bot));
});

test('fix/117: a department the agent was not given: naming it does not get the exact count of its assets', async () => {
  const { core, wards } = await setup();
  const all = await runCommand(core, 'ospeli_assets_list', { limit: 1000 }, tech);
  const place = all.assets.map((a) => a.locationId ?? a.parentId).find((id) => id && !wards.includes(id));
  assert.ok(place, 'setup: an asset sits outside every ward');
  const person = await runCommand(core, 'ospeli_assets_list', { locationId: place, limit: 1000 }, tech);
  let answer = null;
  try { answer = await runCommand(core, 'ospeli_assets_list', { locationId: place, limit: 1000 }, bot); } catch { return; }
  assert.equal(answer.total, 0, 'the agent is shown none of them');
  assert.notEqual(answer.omitted, person.total, `the agent named ${place} and was told it holds exactly ${person.total} assets`);
});
