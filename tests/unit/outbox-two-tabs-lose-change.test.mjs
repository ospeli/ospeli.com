// Audit finding (#325): the outbox is one record in the device's storage, but each open page
// (tab) has its own SiteLink with its own queue of outbox edits (boxEdits). Two tabs that keep a
// change at the same moment both read the same list and both write it back: one change is lost
// while both screens said "Waiting to send".
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { MirrorAdapter, SiteLink, QUEUED } = await import('../../web/app/core/site.js');
const { MemoryAdapter } = await import('../../web/app/core/db.js');

const offline = async () => { throw new TypeError('Failed to fetch'); };

test('two tabs on one device keep a change each while offline: both are in the outbox', async () => {
  const storage = new MemoryAdapter(); // the device's storage, shared by its tabs as IndexedDB is
  const tabA = new SiteLink({ mirror: new MirrorAdapter(storage), fetch: offline });
  const tabB = new SiteLink({ mirror: new MirrorAdapter(storage), fetch: offline });
  const step = (name) => ({ mapId: 'map-1', version: 'today', name, role: 'Housekeeping', wait: 30, work: 20 });
  const [a, b] = await Promise.all([
    tabA.run('ospeli_maps_step_add', step('Tab A step'), 'ops-manager').then(() => null, (e) => e),
    tabB.run('ospeli_maps_step_add', step('Tab B step'), 'ops-manager').then(() => null, (e) => e),
  ]);
  assert.equal(a?.message, QUEUED, 'tab A was told its change waits');
  assert.equal(b?.message, QUEUED, 'tab B was told its change waits');
  const kept = (await new MirrorAdapter(storage).outbox()).map((c) => c.input.name);
  assert.deepEqual(kept.sort(), ['Tab A step', 'Tab B step'], 'both changes must be kept');
});
