// Issue ospeli/ospeli#71: the event log could be rewritten through Import (an actor role changed,
// discharges deleted, seq renumbered) and the page still showed a clean trail. Built on fix/283, whose
// export entry carries a check code for the event log. These tests show the #71 steps are refused on
// a file that has that check code, and that what a check code cannot cover (an older export without
// one, the export entry taken off the end of the trail, events added after the export) is no longer
// silent: the import's own audit row and the lasting "history replaced" note say how many of the
// file's events were checked. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';

const sample = () => JSON.parse(readFileSync(new URL('../fixtures/export-v1.json', import.meta.url), 'utf8'));
const fresh = () => { let t = Date.parse('2026-12-04T09:00:00.000Z'); return Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) }); };

// A synthetic data set with a few more discharges and a ward nurse's bed change, then exported.
async function exported() {
  const core = await fresh();
  await core.importData(sample(), 'ops-manager');
  for (let i = 0; i < 4; i++) {
    await core.appendEvent({ type: 'patient.discharged', subject: `enc-x${i}`, actorRole: 'ward-nurse', data: { bedId: 'ward-a2-bed-13', wardId: 'ward-a2' } });
  }
  await core.appendEvent({ type: 'bed.vacated', subject: 'ward-a2-bed-13', actorRole: 'ward-nurse', data: { encounter: 'enc-x3' } });
  await core.recordExport('ops-manager');
  return structuredClone(await core.exportData()); // a plain copy that can be edited, like a file
}
const renumber = (f) => { f.events.forEach((e, i) => { e.seq = i + 1; }); };
const lastImport = async (core) => (await core.auditLog()).filter((e) => e.action === 'data.imported').at(-1);

test('#71 step 3 on a checked export: the last bed change\'s role changed to COO is refused, nothing stored', async () => {
  const f = await exported();
  const i = f.events.findLastIndex((e) => e.type === 'bed.vacated');
  f.events[i].actorRole = 'coo';
  const core = await fresh();
  assert.ok((await core.validateImport(f)).some((e) => /events do not match the export/.test(e)));
  await assert.rejects(core.importData(f, 'ops-manager'), /import refused/);
  assert.equal((await core.db.getAll('events')).length, 0);
});

test('#71 step 3 on a checked export: discharges deleted and seq renumbered is refused, nothing stored', async () => {
  const f = await exported();
  const before = f.events.length;
  f.events = f.events.filter((e) => e.type !== 'patient.discharged');
  assert.equal(before - f.events.length, 5);
  renumber(f);
  const core = await fresh();
  assert.ok((await core.validateImport(f)).some((e) => /events do not match the export/.test(e)));
  await assert.rejects(core.importData(f, 'ops-manager'), /import refused/);
  assert.equal((await core.db.getAll('events')).length, 0);
});

test('#71: a genuine export imports, and its import row and note say every event was checked', async () => {
  const f = await exported();
  const core = await fresh();
  await core.importData(f, 'ops-manager');
  const row = await lastImport(core);
  assert.equal(row.detail.events, f.events.length);
  assert.equal(row.detail.eventsChecked, f.events.length);
  const { replaced } = await core.auditCheck();
  assert.equal(replaced.by, 'import');
  assert.equal(replaced.events, f.events.length);
  assert.equal(replaced.eventsChecked, f.events.length);
});

test('#71: an older export with no check code imports, and its import row and note say no event was checked', async () => {
  const core = await fresh();
  await core.importData(sample(), 'ops-manager');
  const row = await lastImport(core);
  assert.equal(row.detail.events, 65);
  assert.equal(row.detail.eventsChecked, 0);
  const { replaced } = await core.auditCheck();
  assert.equal(replaced.events, 65);
  assert.equal(replaced.eventsChecked, 0);
});

test('#71: the export entry taken off the end of the trail, then the #71 edits: imports, but marked as not checked', async () => {
  // Taking the newest audit entries off still passes the trail's self-check (#79), so the file can
  // no longer be refused. It must not read as a checked history either.
  const f = await exported();
  assert.equal(f.audit.at(-1).action, 'data.exported');
  f.audit.pop();
  f.events[f.events.findLastIndex((e) => e.type === 'bed.vacated')].actorRole = 'coo';
  f.events = f.events.filter((e) => e.type !== 'patient.discharged');
  renumber(f);
  const core = await fresh();
  assert.deepEqual(await core.validateImport(f), []);
  await core.importData(f, 'ops-manager');
  const row = await lastImport(core);
  assert.equal(row.detail.eventsChecked, 0);
  assert.equal((await core.auditCheck()).replaced.eventsChecked, 0);
});

test('#71: events added after the export entry are counted as not checked', async () => {
  const core = await fresh();
  await core.importData(sample(), 'ops-manager');
  await core.recordExport('ops-manager');
  await core.appendEvent({ type: 'bed.cleaned', subject: 'bed-x', actorRole: 'ward-nurse' });
  await core.appendEvent({ type: 'bed.cleaned', subject: 'bed-y', actorRole: 'ward-nurse' });
  const other = await fresh();
  await other.importData(await core.exportData(), 'ops-manager');
  const row = await lastImport(other);
  assert.equal(row.detail.events, 67);
  assert.equal(row.detail.eventsChecked, 65);
});
