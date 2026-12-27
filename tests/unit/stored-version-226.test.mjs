// Issue ospeli/ospeli#226, the part left on 4 Dec: data saved on a device carries a version mark, and
// at start-up stored data below the current version runs through the same upgrade steps as an import
// (core/migrate.js), then is saved back with the new mark. Events and the audit trail are never
// rewritten. Data marked by a newer app is left exactly as it is, and the app says to update.
// The format is still version 1, so the upgrade is tried with a made-up step, as migrate-226 does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core, EXPORT_VERSION, DATA_VERSION, STORED_NEWER, STORED_UNREADABLE, upgradeStored } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { MirrorAdapter } from '../../web/app/core/site.js';
import { runCommand, listCommands, CommandError } from '../../web/app/core/commands.js';

const sample = () => JSON.parse(readFileSync(new URL('../fixtures/export-v1.json', import.meta.url), 'utf8'));
const clock = () => { let t = Date.parse('2026-12-27T09:00:00.000Z'); return () => new Date(t += 1000); };

// A device's storage as an older app left it: the frozen v1 sample's data, and a mark only if given.
async function storedV1(mark) {
  const a = new MemoryAdapter();
  const s = sample();
  await a.putMany('entities', s.entities);
  await a.addMany('events', s.events);
  await a.addMany('audit', s.audit);
  await a.put('meta', { id: 'synthetic', value: true });
  if (mark !== undefined) await a.put('meta', { id: DATA_VERSION, value: mark });
  return a;
}
// The same storage, with every write it is asked for written down: [method, store].
function watched(a) {
  const writes = [];
  const one = new Set(['put', 'putMany', 'add', 'addMany', 'clear', 'update']);
  const proxy = new Proxy(a, {
    get(t, k, r) {
      const v = Reflect.get(t, k, r);
      if (one.has(k)) return (store, ...rest) => { writes.push([k, store]); return v.call(t, store, ...rest); };
      if (k === 'replaceAll') return (sets, meta = []) => { writes.push([k, ...Object.keys(sets), ...(meta.length ? ['meta'] : [])]); return v.call(t, sets, meta); };
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  return { proxy, writes };
}
const dump = async (a) => Object.fromEntries(await Promise.all(['entities', 'events', 'audit', 'meta'].map(async (s) => [s, await a.getAll(s)])));
const mark = async (a) => (await a.get('meta', DATA_VERSION))?.value;

test('a new device gets the version mark when it first opens (#226)', async () => {
  const a = new MemoryAdapter();
  await Core.open({ adapter: a });
  assert.equal(await mark(a), EXPORT_VERSION);
});

test('a phone at version 1 with no mark opens as before and only gains the mark; every read still works (#226)', async () => {
  // Also the guard for start-up: raising EXPORT_VERSION without an upgrade step makes this open fail.
  const a = await storedV1();
  const before = await dump(a);
  const { proxy, writes } = watched(a);
  const core = await Core.open({ adapter: proxy, clock: clock() });
  assert.equal(await mark(a), EXPORT_VERSION);
  const after = await dump(a);
  assert.deepEqual(after.events, before.events, 'events never rewritten');
  assert.deepEqual(after.audit, before.audit, 'audit trail never rewritten');
  assert.ok(!writes.some(([, ...stores]) => stores.includes('events') || stores.includes('audit')), `no write touched the logs: ${JSON.stringify(writes)}`);
  // Entities may only gain fields (migrate.js additive rule).
  const byId = new Map(after.entities.map((e) => [e.id, e]));
  assert.equal(after.entities.length, before.entities.length);
  for (const e of before.entities) for (const [k, v] of Object.entries(e)) assert.deepEqual(byId.get(e.id)?.[k], v, `entity ${e.id}.${k} kept`);
  if (EXPORT_VERSION === 1) {
    assert.deepEqual(after.entities, before.entities, 'at version 1 nothing but the mark changes');
    assert.deepEqual(writes, [['put', 'meta']], 'one write: the mark');
  }
  for (const c of listCommands().filter((x) => x.kind === 'read')) {
    try { await runCommand(core, c.name, structuredClone(c.example.input), { type: 'human', role: c.roles[0] }); } catch (err) {
      assert.ok(err instanceof CommandError, `${c.name} crashed on stored v1 data: ${err.stack}`);
    }
  }
  // Opened again: already marked, nothing written.
  const again = watched(a);
  await Core.open({ adapter: again.proxy });
  assert.deepEqual(again.writes, []);
});

test('stored data below the current version runs through the upgrade steps and is saved back with the new mark (#226)', async () => {
  const a = await storedV1(); // no mark: version 1
  const before = await dump(a);
  const { proxy, writes } = watched(a);
  const steps = { 1: (d) => ({ ...d, version: 2, entities: d.entities.map((e) => ({ ...e, addedInV2: true })) }) };
  const res = await upgradeStored(proxy, { target: 2, steps });
  assert.deepEqual(res, { from: 1, to: 2 });
  const after = await dump(a);
  assert.equal(await mark(a), 2);
  assert.equal(after.entities.length, before.entities.length);
  assert.ok(after.entities.every((e) => e.addedInV2 === true), 'every entity upgraded');
  assert.deepEqual(after.entities.map(({ addedInV2, ...e }) => e), before.entities, 'and kept as it was');
  assert.deepEqual(after.events, before.events);
  assert.deepEqual(after.audit, before.audit);
  assert.deepEqual(writes, [['replaceAll', 'entities', 'meta']], 'one write, the entities and the mark; never the logs');
  // Upgraded already: a second start-up does nothing.
  const again = watched(a);
  assert.deepEqual(await upgradeStored(again.proxy, { target: 2, steps }), { from: 2, to: 2 });
  assert.deepEqual(again.writes, []);
  // Two steps in a row, from an explicit mark of 1.
  const b = await storedV1(1);
  const two = { ...steps, 2: (d) => ({ ...d, version: 3, entities: d.entities.map((e) => ({ ...e, addedInV3: 1 })) }) };
  assert.deepEqual(await upgradeStored(b, { target: 3, steps: two }), { from: 1, to: 3 });
  assert.equal(await mark(b), 3);
  assert.ok((await b.getAll('entities')).every((e) => e.addedInV2 === true && e.addedInV3 === 1));
});

test('a new device is made at the current version: its empty data needs no upgrade step (#226)', async () => {
  const a = new MemoryAdapter();
  const throws = { 1: () => { throw new Error('a step that cannot run'); } };
  assert.deepEqual(await upgradeStored(a, { target: 2, steps: throws }), { from: 2, to: 2 });
  assert.equal(await mark(a), 2);
});

test('data saved by a newer version of Ospeli is left as it is, and the app says to update (#226)', async () => {
  const a = await storedV1(EXPORT_VERSION + 1);
  const before = await dump(a);
  const { proxy, writes } = watched(a);
  await assert.rejects(Core.open({ adapter: proxy }), (err) => {
    assert.equal(err.name, STORED_NEWER);
    assert.match(err.message, /^This phone's data was saved by a newer version of Ospeli/);
    assert.match(err.message, /Update Ospeli/);
    assert.match(err.message, /Nothing was changed/);
    return true;
  });
  assert.deepEqual(writes, [], 'nothing written');
  assert.deepEqual(await dump(a), before);
});

test('a mark this app cannot read, or a step that is not additive, stops the start-up and writes nothing (#226)', async () => {
  for (const bad of ['1', 0, 1.5, null]) {
    const a = await storedV1(bad);
    const before = await dump(a);
    const { proxy, writes } = watched(a);
    await assert.rejects(Core.open({ adapter: proxy }), (err) => err.name === STORED_UNREADABLE && /could not be read by this version of Ospeli\. Nothing was changed/.test(err.message), `mark ${JSON.stringify(bad)}`);
    assert.deepEqual(writes, []);
    assert.deepEqual(await dump(a), before);
  }
  const a = await storedV1();
  const before = await dump(a);
  const { proxy, writes } = watched(a);
  const dropsOne = { 1: (d) => ({ ...d, version: 2, entities: d.entities.slice(1) }) };
  await assert.rejects(upgradeStored(proxy, { target: 2, steps: dropsOne }), /could not be read by this version of Ospeli\. Nothing was changed/);
  await assert.rejects(upgradeStored(proxy, { target: 2, steps: {} }), /could not be read/, 'no step to the current version');
  const throws = { 1: () => { throw new Error('a step that cannot run'); } };
  await assert.rejects(upgradeStored(proxy, { target: 2, steps: throws }), (err) => err.name === STORED_UNREADABLE && err.cause?.message === 'a step that cannot run', 'a step that fails part way');
  assert.deepEqual(writes, []);
  assert.deepEqual(await dump(a), before);
});

test('a reset and an import keep the mark (#226)', async () => {
  const a = new MemoryAdapter();
  const core = await Core.open({ adapter: a, clock: clock() });
  await core.importData(sample(), 'ops-manager');
  assert.equal(await mark(a), EXPORT_VERSION);
  await core.reset('ops-manager');
  assert.equal(await mark(a), EXPORT_VERSION);
});

test('a copy of a site server\'s data is not marked or upgraded on the device: the server keeps its own (#226)', async () => {
  const inner = new MemoryAdapter();
  await Core.open({ adapter: new MirrorAdapter(inner) });
  assert.equal(await mark(inner), undefined);
});
