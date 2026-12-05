// Issue ospeli/ospeli#283: the audit check skipped the event log, so an export with an event edited
// after export still imported. The export's own "Data exported" audit entry now carries a check code
// for the events, and the import is refused when they no longer match. Older files (no check code)
// still import. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';

const sample = () => JSON.parse(readFileSync(new URL('../fixtures/export-v1.json', import.meta.url), 'utf8'));
const fresh = () => { let t = Date.parse('2026-12-04T09:00:00.000Z'); return Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) }); };

async function exported() {
  const core = await fresh();
  await core.importData(sample(), 'ops-manager');
  const entry = await core.recordExport('ops-manager');
  assert.equal(entry.action, 'data.exported');
  assert.equal(entry.detail.events, 65);
  assert.match(entry.detail.eventsCheck, /^[0-9a-f]{64}$/);
  return core.exportData();
}

test('#283: a genuine export passes, and the older v1 sample (no check code) still passes', async () => {
  const core = await fresh();
  assert.deepEqual(await core.validateImport(await exported()), []);
  assert.deepEqual(await core.validateImport(sample()), []);
});

test('#283: an event edited, removed or replaced after export is refused, and nothing is stored', async () => {
  const file = await exported();
  const edits = {
    subject: (f) => { f.events[3].subject += '-other'; },
    data: (f) => { f.events[5].data = { ...(f.events[5].data || {}), note: 'changed' }; },
    time: (f) => { f.events[0].at = '2026-12-01T00:00:00.000Z'; },
    removed: (f) => { f.events.pop(); },
  };
  for (const [why, fn] of Object.entries(edits)) {
    const f = structuredClone(file); fn(f);
    const core = await fresh();
    const errs = await core.validateImport(f);
    assert.ok(errs.some((e) => /events do not match the export/.test(e)), `${why}: ${errs.join('; ')}`);
    await assert.rejects(core.importData(f, 'ops-manager'), /import refused/);
    assert.equal((await core.db.getAll('events')).length, 0, `${why}: nothing stored`);
  }
});

test('#283: events added after the export entry are not covered, so they do not cause a refusal', async () => {
  const core = await fresh();
  await core.importData(sample(), 'ops-manager');
  await core.recordExport('ops-manager');
  await core.appendEvent({ type: 'bed.cleaned', subject: 'bed-x', actorRole: 'ward-nurse' });
  assert.deepEqual(await (await fresh()).validateImport(await core.exportData()), []);
});
