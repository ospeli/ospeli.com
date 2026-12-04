// ospeli/ospeli#174, the storage rule on its own: addMany(store, records, { after }) stores the
// records only when the store's last record is `after` (null: the store is empty). The check and
// the write are one step, so an entry built on a history that has since been replaced is refused
// even when its number is free. Same rule in the memory adapter and the site server's SQLite one;
// the browser's IndexedDB adapter is tried by tests/e2e/import-other-tab-writes-174.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { SqliteAdapter } from '../../tools/ospeli-server/store.mjs';

async function rule(adapter) {
  const e = (seq, note) => ({ seq, hash: `h-${seq}-${note}`, note });
  // An empty store takes a first record only from a caller that knows it is empty.
  await assert.rejects(adapter.addMany('audit', [e(1, 'a')], { after: e(7, 'old') }), { name: 'ConstraintError' });
  assert.equal(await adapter.count('audit'), 0, 'nothing was written by the refused write');
  await adapter.addMany('audit', [e(1, 'a'), e(2, 'a')], { after: null });
  // Built on the last record: stored.
  await adapter.addMany('audit', [e(3, 'a')], { after: e(2, 'a') });
  // Built on an older record: refused, though number 5 is free.
  await assert.rejects(adapter.addMany('audit', [e(5, 'a')], { after: e(2, 'a') }), { name: 'ConstraintError' });
  // Built on a record with the right number from another history: refused, though number 4 is free.
  await assert.rejects(adapter.addMany('audit', [e(4, 'b')], { after: e(3, 'b') }), { name: 'ConstraintError' });
  // A caller that believes the store is empty when it is not: refused.
  await assert.rejects(adapter.addMany('audit', [e(4, 'a')], { after: null }), { name: 'ConstraintError' });
  assert.equal(await adapter.count('audit'), 3, 'no refused write left a record');
  // The history is replaced by a shorter one (an import). An entry built on the old one is refused.
  await adapter.replaceAll({ audit: [e(1, 'c')] });
  await assert.rejects(adapter.addMany('audit', [e(4, 'a')], { after: e(3, 'a') }), { name: 'ConstraintError' });
  await adapter.addMany('audit', [e(2, 'c')], { after: e(1, 'c') });
  assert.deepEqual((await adapter.getAll('audit')).map((r) => r.hash), ['h-1-c', 'h-2-c']);
  // Without { after } the old rule stands: only a key already there is refused.
  await adapter.addMany('audit', [e(3, 'c')]);
  await assert.rejects(adapter.addMany('audit', [e(3, 'c')]), { name: 'ConstraintError' });
}

test('#174: the memory adapter stores a log entry only on top of the record it was built on', async () => {
  await rule(new MemoryAdapter());
});

test('#174: the site server\'s SQLite adapter follows the same rule, and the data file agrees after a reopen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ospeli-174-'));
  try {
    const file = join(dir, 'site.db');
    const a = SqliteAdapter.open(file);
    await rule(a);
    await a.close();
    const b = SqliteAdapter.open(file);
    assert.deepEqual((await b.getAll('audit')).map((r) => r.hash), ['h-1-c', 'h-2-c', 'h-3-c']);
    await b.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
