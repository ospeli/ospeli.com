// Deep pass, import and export (rev-d). The Data page says "a bad file changes nothing", and
// core.js says import "checks everything before touching storage". The check is all-or-nothing;
// the write is not. importData empties the three stores and then fills them one after the other,
// each in its own storage write. If a write fails part-way (the browser's storage is full, the tab
// is closed, the device sleeps) the old data is already gone and only part of the new is there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loaded, exportedFile, pinnedClock } from './rev-d-helper.mjs';

// Storage that refuses one write, the way a full disk does.
class FullOnce extends MemoryAdapter {
  async putMany(store, records) {
    if (this.failOn === store) { this.failOn = null; throw Object.assign(new Error('storage is full'), { name: 'QuotaExceededError' }); }
    return super.putMany(store, records);
  }
}

test('an import that fails half-way leaves the data that was there before', async () => {
  const adapter = new FullOnce();
  const core = await loaded({ adapter });
  await core.appendEvent({ type: 'bed.note-added', subject: 'made-here', actorRole: 'ward-nurse' }); // only on this device
  const before = { entities: (await core.listEntities()).length, events: await core.eventCount(), audit: (await core.auditLog()).length };
  const file = await exportedFile();
  assert.deepEqual(await core.validateImport(file), [], 'the file itself is a good one');

  adapter.failOn = 'events';
  await assert.rejects(core.importData(file, 'ops-manager'), /storage is full/);

  const after = { entities: (await core.listEntities()).length, events: await core.eventCount(), audit: (await core.auditLog()).length };
  assert.deepEqual(after, before, 'the import failed, so the device must still hold what it held before');
});
