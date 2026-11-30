// ospeli/ospeli#174: reset empties the three stores and clears the data's settings. If a write fails
// part-way (storage full, the tab closed) nothing may change: before the fix the places were gone
// and the events and trail were still there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loaded } from './rev-d-helper.mjs';

// Storage that refuses one write to the event log, whichever way the core writes it.
class FailsOnEvents extends MemoryAdapter {
  _refuse(store) {
    if (this.failOn === store) { this.failOn = null; throw Object.assign(new Error('storage is full'), { name: 'QuotaExceededError' }); }
  }
  async clear(store) { this._refuse(store); return super.clear(store); }
  async putMany(store, records) { this._refuse(store); return super.putMany(store, records); }
}

test('a reset that fails half-way leaves the data that was there before', async () => {
  const adapter = new FailsOnEvents();
  const core = await loaded({ adapter });
  const before = { entities: (await core.listEntities()).length, events: await core.eventCount(), audit: (await core.auditLog()).length, synthetic: await core.getMeta('synthetic') };
  assert.ok(before.entities > 0 && before.events > 0);

  adapter.failOn = 'events';
  await assert.rejects(core.reset('ops-manager'), /storage is full/);

  const after = { entities: (await core.listEntities()).length, events: await core.eventCount(), audit: (await core.auditLog()).length, synthetic: await core.getMeta('synthetic') };
  assert.deepEqual(after, before, 'the reset failed, so the device must still hold what it held before');
  assert.deepEqual(await core.verifyAudit(), { ok: true });

  await core.reset('ops-manager'); // and a reset that works still empties the device
  assert.equal(await core.eventCount(), 0);
  assert.equal((await core.listEntities()).length, 0);
});
