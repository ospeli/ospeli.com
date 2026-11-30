// Deep pass, import and export (rev-d). Import while another tab is open. The other tab is told
// about the import only when it has finished (the 'reset' message is the last thing importData
// does), and each step of the import is its own storage write. A write from the other tab that
// lands in between is built on the OLD history's last entry: it goes in with the old numbering and
// the old check code, the import then reads it back as "the newest entry" and chains its own
// data.imported entry onto it. The result is a trail that fails its own self-check for good, on a
// file that was sound, and an event from the replaced history left in the new log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loaded, exportedFile, pinnedClock } from './rev-d-helper.mjs';

// One browser storage, two tabs. `between` runs once, after the import has emptied the stores and
// before it fills the audit trail: the moment the other tab's write lands.
class Shared extends MemoryAdapter {
  async putMany(store, records) {
    if (store === 'audit' && this.between) { const go = this.between; this.between = null; await go(); }
    return super.putMany(store, records);
  }
}

test('a write from another tab during an import does not leave a trail that fails its own check', async () => {
  const adapter = new Shared();
  const clock = pinnedClock();
  const tabA = await loaded({ adapter, clock });
  for (let i = 0; i < 5; i += 1) await tabA.record('ops-manager', 'role.changed', null, null); // this device's own history
  const tabB = await Core.open({ adapter, clock }); // the second tab, opened before the import
  const file = await exportedFile();
  assert.deepEqual(await tabA.validateImport(file), []);

  adapter.between = async () => {
    await tabB.record('ward-nurse', 'role.changed', null, null);
    await tabB.appendEvent({ type: 'bed.note-added', subject: 'from-the-old-history', actorRole: 'ward-nurse' });
  };
  await tabA.importData(file, 'ops-manager');

  const check = await tabA.verifyAudit();
  assert.deepEqual(check, { ok: true }, `after importing a sound file the trail must pass its self-check; it says: ${JSON.stringify(check)}`);
  const events = await tabA.events();
  assert.ok(events.every((e, i) => e.seq === i + 1), 'the event log must be numbered without a gap after an import');
});
