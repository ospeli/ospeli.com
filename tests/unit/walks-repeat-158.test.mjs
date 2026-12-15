// ospeli/ospeli#158 (review h3, 21 Nov 2026): repeat walks. The first three tests are the ones in
// the issue, as written there; the others pin the edges of each fix.
// Synthetic taps only; the clock is moved by hand; no screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { SqliteAdapter } from '../../tools/ospeli-server/store.mjs';

const human = { type: 'human', role: 'ops-manager' };
async function setup(start = '2026-11-16T09:00:00.000Z', adapter = new MemoryAdapter()) {
  let t = Date.parse(start);
  const clock = () => new Date(t);
  const core = await Core.open({ adapter, clock });
  const tick = (s) => { t += s * 1000; };
  const at = (iso) => { t = Date.parse(iso); };
  const tap = (name, input = {}, c = core) => runCommand(c, name, input, human);
  const step = async (wait, work) => { tick(wait); await tap('ospeli_walks_step_start'); tick(work); return tap('ospeli_walks_step_done'); };
  return { core, adapter, clock, tick, at, tap, step };
}
async function firstWalk(x, names = [['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor']]) {
  await x.tap('ospeli_walks_start', { title: 'Morning clinic visit', guidanceSeen: true });
  for (const [n, r] of names) { await x.step(120, 180); await x.tap('ospeli_walks_step_name', { name: n, role: r }); }
  return (await x.tap('ospeli_walks_finish')).mapId;
}

test('two tabs: a repeat walk finished in one tab while the map is changed in another keeps both the walk and the change', async () => {
  const x = await setup();
  const mapId = await firstWalk(x);
  x.at('2026-11-18T14:00:00.000Z');
  await x.tap('ospeli_walks_start', { mapId, guidanceSeen: true });
  for (let i = 0; i < 3; i++) await x.step(60, 60);
  // A second tab: its own core on the same storage.
  const tabB = await Core.open({ adapter: x.adapter, clock: x.clock });
  const stepId = (await x.tap('ospeli_maps_get', { mapId })).today.steps[1].id;
  await Promise.all([
    x.tap('ospeli_walks_finish'),
    x.tap('ospeli_maps_step_update', { mapId, version: 'today', stepId, role: 'Healthcare assistant' }, tabB),
  ]);
  const walk = (await x.core.getMeta('process-walks')).walks.at(-1);
  const m = await x.tap('ospeli_maps_get', { mapId });
  assert.equal(walk.status, 'finished');
  assert.deepEqual([m.range.count, m.today.steps[1].role], [2, 'Healthcare assistant'],
    `both writes said "done", but the map holds ${m.range.count} walk(s) and the role "${m.today.steps[1].role}": one tab's map write overwrote the other's`);
});

test('two tabs, the other order: the map change starts first and the finish lands in between; both are kept and the revision counts both', async () => {
  const x = await setup();
  const mapId = await firstWalk(x);
  x.at('2026-11-18T14:00:00.000Z');
  await x.tap('ospeli_walks_start', { mapId, guidanceSeen: true });
  for (let i = 0; i < 3; i++) await x.step(60, 60);
  const tabB = await Core.open({ adapter: x.adapter, clock: x.clock });
  const before = await x.tap('ospeli_maps_get', { mapId });
  const stepId = before.today.steps[2].id;
  await Promise.all([
    x.tap('ospeli_maps_step_update', { mapId, version: 'today', stepId, role: 'Porter' }, tabB),
    x.tap('ospeli_walks_finish'),
  ]);
  const m = await x.tap('ospeli_maps_get', { mapId });
  assert.deepEqual([m.range.count, m.today.steps[2].role, m.revision], [2, 'Porter', before.revision + 2]);
});

test('undo takes back the last tap still standing: after a step start is undone, the next undo takes back the "did not happen" mark', async () => {
  const x = await setup();
  const mapId = await firstWalk(x);
  x.at('2026-11-18T14:00:00.000Z');
  await x.tap('ospeli_walks_start', { mapId });
  await x.step(60, 60);                       // list step 1 timed
  await x.tap('ospeli_walks_step_skip');      // list step 2 did not happen
  x.tick(30); await x.tap('ospeli_walks_step_start'); // step 3 starts
  assert.equal((await x.tap('ospeli_walks_undo')).undone, 'step-start');
  const second = await x.tap('ospeli_walks_undo');
  assert.equal(second.undone, 'skip', `the second undo reopened step 1 ("${second.undone}") and kept the "did not happen" mark tapped after it`);
});

test('undo, in order: skip, then step 3 timed; four undos take back done, start, the mark, then step 1', async () => {
  const x = await setup();
  const mapId = await firstWalk(x);
  x.at('2026-11-18T14:00:00.000Z');
  await x.tap('ospeli_walks_start', { mapId });
  await x.step(60, 60);
  await x.tap('ospeli_walks_step_skip');
  await x.step(30, 30);
  const got = [];
  for (let i = 0; i < 4; i++) got.push((await x.tap('ospeli_walks_undo')).undone);
  assert.deepEqual(got, ['step-done', 'step-start', 'skip', 'step-done']);
});

test('undo, in order: a note made after "did not happen" is taken back first, then the mark', async () => {
  const x = await setup();
  const mapId = await firstWalk(x);
  x.at('2026-11-18T14:00:00.000Z');
  await x.tap('ospeli_walks_start', { mapId });
  await x.step(60, 60);
  await x.tap('ospeli_walks_step_skip');
  x.tick(30); await x.tap('ospeli_walks_wait_note');
  const got = [];
  for (let i = 0; i < 2; i++) got.push((await x.tap('ospeli_walks_undo')).undone);
  assert.deepEqual(got, ['note', 'skip']);
});

test('walks that start ten minutes apart on different days count as "about the same hour"', async () => {
  process.env.TZ = 'UTC';
  const x = await setup('2026-11-16T09:55:00.000Z');
  const mapId = await firstWalk(x);
  for (const day of ['2026-11-17T10:05:00.000Z', '2026-11-18T09:58:00.000Z']) {
    x.at(day);
    await x.tap('ospeli_walks_start', { mapId });
    for (let i = 0; i < 3; i++) await x.step(120, 180);
    await x.tap('ospeli_walks_finish');
  }
  const m = await x.tap('ospeli_maps_get', { mapId });
  assert.equal(m.range.sameHour, true, 'walks at 09:55, 10:05 and 09:58 are read as different hours of the day, so the guide never says "Every walk started at about the same hour"');
});

test('"about the same hour" is within 60 minutes of each other, across midnight too; 09:00 and 09:59 count, 09:00 and 10:30 do not', async () => {
  process.env.TZ = 'UTC';
  const sameHour = async (times) => {
    const x = await setup(times[0]);
    const mapId = await firstWalk(x);
    for (const t of times.slice(1)) {
      x.at(t);
      await x.tap('ospeli_walks_start', { mapId });
      for (let i = 0; i < 3; i++) await x.step(120, 180);
      await x.tap('ospeli_walks_finish');
    }
    return (await x.tap('ospeli_maps_get', { mapId })).range.sameHour;
  };
  assert.equal(await sameHour(['2026-11-16T09:00:00.000Z', '2026-11-17T09:59:00.000Z']), true);
  assert.equal(await sameHour(['2026-11-16T09:00:00.000Z', '2026-11-17T10:30:00.000Z']), false);
  assert.equal(await sameHour(['2026-11-16T23:40:00.000Z', '2026-11-18T00:20:00.000Z']), true, '23:40 and 00:20 are 40 minutes apart');
  assert.equal(await sameHour(['2026-11-16T09:00:00.000Z', '2026-11-17T09:40:00.000Z', '2026-11-18T10:20:00.000Z']), false, '09:00 to 10:20 is more than an hour');
});

// The storage rule the two-tab fix rests on: put(store, record, { after }) stores the record only
// when the stored record with that key is `after` (null: there is none); the check and the write
// are one step. Same rule in the memory adapter and the site server's SQLite one; the browser's
// IndexedDB adapter is tried by tests/e2e/walk-finish-other-tab-158.test.mjs.
async function rule(adapter) {
  const r = (v) => ({ id: 'process-maps', value: v });
  await assert.rejects(adapter.put('meta', r(1), { after: r(0) }), { name: 'ConstraintError' }, 'no record yet: refused for a caller that read one');
  assert.equal(await adapter.get('meta', 'process-maps'), undefined);
  await adapter.put('meta', r(1), { after: null });
  await adapter.put('meta', r(2), { after: r(1) });
  await assert.rejects(adapter.put('meta', r(3), { after: r(1) }), { name: 'ConstraintError' }, 'built on an older value: refused');
  await assert.rejects(adapter.put('meta', r(3), { after: null }), { name: 'ConstraintError' }, 'built on "none" when there is one: refused');
  assert.deepEqual((await adapter.get('meta', 'process-maps')).value, 2);
  await adapter.put('meta', r(9)); // without { after }: as before
  assert.deepEqual((await adapter.get('meta', 'process-maps')).value, 9);
}
test('put with { after }: the memory adapter', async () => { await rule(new MemoryAdapter()); });
test('put with { after }: the site server\'s SQLite adapter', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ospeli-158-'));
  const a = SqliteAdapter.open(join(dir, 'site.db'));
  try { await rule(a); } finally { await a.close(); rmSync(dir, { recursive: true, force: true }); }
});
