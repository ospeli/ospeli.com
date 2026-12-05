// Issue ospeli/ospeli#226: stored data has an upgrade path. An export of an older known version is
// upgraded on import, a newer one is refused with words that say what to do, the current one passes
// through untouched, and an upgrade step may only add: the events and the audit trail never change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { Core, EXPORT_VERSION } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { upgradeExport, UPGRADE_STEPS, OLDEST_VERSION } from '../../web/app/core/migrate.js';
import { runCommand, listCommands, CommandError } from '../../web/app/core/commands.js';

// The frozen v1 sample (tests/fixtures/README.md: never regenerated).
const fixture = (v) => new URL(`../fixtures/export-v${v}.json`, import.meta.url);
const sample = () => JSON.parse(readFileSync(fixture(1), 'utf8'));
const fresh = () => { let t = Date.parse('2026-12-04T09:00:00.000Z'); return Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) }); };

test('the frozen v1 sample imports, and every read command runs on it without a crash (#226)', async () => {
  const core = await fresh();
  const file = sample();
  assert.deepEqual(await core.validateImport(file), []);
  const res = await core.importData(file, 'ops-manager');
  assert.equal(res.events, file.events.length);
  assert.deepEqual(await core.db.getAll('events'), file.events, 'the events are stored as they were in the file');
  const reads = listCommands().filter((c) => c.kind === 'read');
  assert.ok(reads.length > 20);
  for (const c of reads) {
    try { await runCommand(core, c.name, structuredClone(c.example.input), { type: 'human', role: c.roles[0] }); } catch (err) {
      // A plain refusal (an example id the small sample does not hold) is fine; a crash is not.
      assert.ok(err instanceof CommandError, `${c.name} crashed on the v1 sample: ${err.stack}`);
    }
  }
});

test('the current version passes through untouched (#226)', () => {
  const file = sample();
  file.version = EXPORT_VERSION;
  const up = upgradeExport(file, EXPORT_VERSION);
  assert.equal(up.error, undefined);
  assert.equal(up.data, file, 'the same object, not a copy');
  assert.equal(up.from, EXPORT_VERSION);
});

test('a file from a newer version is refused with words that say what to do (#226)', async () => {
  const file = sample();
  file.version = EXPORT_VERSION + 1;
  const errs = await (await fresh()).validateImport(file);
  assert.equal(errs.length, 1);
  assert.match(errs[0], /newer version of Ospeli/);
  assert.match(errs[0], /Update/);
  assert.doesNotMatch(errs[0], /unsupported/);
});

test('a file older than any known version, or with no number, is refused plainly (#226)', async () => {
  const core = await fresh();
  for (const v of [0, -1]) {
    const file = sample(); file.version = v;
    const errs = await core.validateImport(file);
    assert.equal(errs.length, 1);
    assert.match(errs[0], /older than this app can read/);
  }
  for (const v of ['1', 1.5, null, undefined]) {
    const file = sample(); file.version = v;
    assert.deepEqual(await core.validateImport(file), ['This file has no export version this app can read.']);
  }
});

test('an older known version is upgraded step by step, and the import goes through (#226)', async () => {
  // A made-up "v0" with one step v0 -> v1 that adds a default. Real steps live in UPGRADE_STEPS.
  const steps = { 0: (d) => ({ ...d, version: 1, addedByStep: true }) };
  const file = sample(); file.version = 0;
  const up = upgradeExport(file, 1, steps);
  assert.equal(up.error, undefined);
  assert.equal(up.from, 0);
  assert.equal(up.data.version, 1);
  assert.equal(up.data.addedByStep, true);
  assert.equal(file.version, 0, 'the file read in is never changed');
  assert.deepEqual(up.data.events, file.events);
  assert.deepEqual(up.data.audit, file.audit);
});

test('a step that removes or rewrites anything is refused: upgrades are additive only (#226)', () => {
  const base = () => { const f = sample(); f.version = 0; return f; };
  const bad = {
    'drops a top-level key': (d) => { const { synthetic, ...rest } = d; return { ...rest, version: 1 }; },
    'drops an entity field': (d) => ({ ...d, version: 1, entities: d.entities.map(({ name, ...e }) => e) }),
    'drops an entity': (d) => ({ ...d, version: 1, entities: d.entities.slice(1) }),
    'rewrites an entity value': (d) => ({ ...d, version: 1, entities: d.entities.map((e) => ({ ...e, name: 'x' })) }),
    'adds a field to an event': (d) => ({ ...d, version: 1, events: d.events.map((e) => ({ ...e, extra: 1 })) }),
    'drops an event': (d) => ({ ...d, version: 1, events: d.events.slice(1) }),
    'rewrites an audit entry': (d) => ({ ...d, version: 1, audit: d.audit.map((e) => ({ ...e, action: 'x' })) }),
    'does not move the version on': (d) => ({ ...d }),
  };
  for (const [why, step] of Object.entries(bad)) {
    const up = upgradeExport(base(), 1, { 0: step });
    assert.match(up.error || '', /upgrade from version 0 is not additive/, `a step that ${why} must be refused`);
  }
  // And the good one passes the same guard: entities may gain fields.
  const ok = upgradeExport(base(), 1, { 0: (d) => ({ ...d, version: 1, entities: d.entities.map((e) => ({ ...e, newField: null })) }) });
  assert.equal(ok.error, undefined);
});

test('every version step up to the current one has an upgrade step and a frozen sample (#226)', () => {
  assert.equal(OLDEST_VERSION, 1);
  for (let v = OLDEST_VERSION; v < EXPORT_VERSION; v += 1) assert.equal(typeof UPGRADE_STEPS[v], 'function', `missing upgrade step v${v} -> v${v + 1}`);
  for (let v = OLDEST_VERSION; v <= EXPORT_VERSION; v += 1) assert.ok(existsSync(fixture(v)), `missing frozen sample tests/fixtures/export-v${v}.json`);
  assert.deepEqual(Object.keys(UPGRADE_STEPS).map(Number).filter((v) => v < OLDEST_VERSION || v >= EXPORT_VERSION), [], 'no step outside the known versions');
  assert.equal(sample().version, 1, 'the v1 sample is still v1');
});
