// ospeli/ospeli#64 fix 4 (panel night list 2, item 8; settled: one field). A browser export says, in
// the file itself, that the browser cannot prove who tapped each change: `actorsVerified: false` and
// one plain sentence. The audit trail and its hash chain are unchanged, and a restore reads files with
// and without the field. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core, ACTORS_NOTE } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { verifyChain } from '../../web/app/core/audit.js';

const sample = () => JSON.parse(readFileSync(new URL('../fixtures/export-v1.json', import.meta.url), 'utf8'));
const fresh = () => { let t = Date.parse('2026-12-29T09:00:00.000Z'); return Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) }); };

async function exported() {
  const core = await fresh();
  await core.importData(sample(), 'ops-manager');
  await core.recordExport('ops-manager');
  return { core, file: await core.exportData() };
}

test('#64 fix 4: a browser export carries actorsVerified false and one plain sentence', async () => {
  const { file } = await exported();
  assert.equal(file.actorsVerified, false);
  assert.equal(typeof file.actorsNote, 'string');
  assert.equal(file.actorsNote, ACTORS_NOTE);
  assert.match(file.actorsNote, /browser/i);
  assert.match(file.actorsNote, /cannot prove who tapped/);
  assert.equal(file.actorsNote.split(/[.!?](\s|$)/).filter((s) => s && s.trim()).length, 1, 'one sentence');
  assert.ok(file.actorsNote.length <= 200, 'short');
});

test('#64 fix 4: the audit trail and its hash chain are unchanged by the field', async () => {
  const { core, file } = await exported();
  assert.deepEqual(file.audit, await core.auditLog(), 'the exported trail is the stored trail, entry for entry');
  assert.ok(file.audit.every((e) => !('actorsVerified' in e) && !('actorsNote' in e)), 'nothing added to an entry');
  assert.equal((await verifyChain(file.audit)).ok, true);
});

test('#64 fix 4: a restore reads a file with the field and a file without it', async () => {
  const { file } = await exported();
  const without = structuredClone(file);
  delete without.actorsVerified; delete without.actorsNote;
  for (const [why, f] of [['with', file], ['without', without], ['older sample', sample()]]) {
    const core = await fresh();
    assert.deepEqual(await core.validateImport(f), [], why);
    const out = await core.importData(f, 'ops-manager');
    assert.equal(out.events, f.events.length, why);
    // The next export from that phone says the same, whatever the file read in said.
    assert.equal((await core.exportData()).actorsVerified, false, why);
  }
  // A file that claims its actors were verified is read too, and the claim is not kept.
  const claims = { ...structuredClone(file), actorsVerified: true, actorsNote: 'Checked.' };
  const core = await fresh();
  assert.deepEqual(await core.validateImport(claims), []);
  await core.importData(claims, 'ops-manager');
  const again = await core.exportData();
  assert.equal(again.actorsVerified, false);
  assert.equal(again.actorsNote, ACTORS_NOTE);
});
