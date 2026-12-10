// Pilot pack P21 (ospeli/ospeli#358): in the app the door for people's changes is claimed (only the
// app's own screens may make a change as a person; core/commands.js claimPeopleDoor). The example
// month's walks are example data made on a scratch core, not a person's change, so loading Example
// Polyclinic still stores its two walked maps with the door claimed. Its own file: the door, once
// claimed, stays claimed for the whole process. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimPeopleDoor } from '../../web/app/core/commands.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';

test('with the people door claimed, a fresh Example Polyclinic still has its walked maps', async () => {
  claimPeopleDoor();
  const end = '2026-12-08T14:00:00.000Z';
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(end) });
  await loadSyntheticHospital(core, { end, example: 'polyclinic' });
  const maps = (await core.getMeta('process-maps')).maps;
  assert.deepEqual(maps.map((m) => [m.id, m.walks.length > 0]), [['map-001', true], ['map-002', true]]);
  assert.equal(await core.getMeta('setup'), 'done');
});
