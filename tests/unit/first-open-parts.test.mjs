// First open in two parts (swarm 4 Dec, "First open on a cheap phone"): Now is drawn before the
// event log is read or, on a first visit, before the example hospital's events are made; the log
// comes in after. Whatever is read after that must equal a load in one go: the same events, the
// same KPI results (every KPI, the diagnostic one too), the same counts and the same trail actions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, startSyntheticHospital, finishSyntheticHospital } from '../../web/app/core/generator.js';
import { KPIS, computeKpi } from '../../web/app/core/kpi.js';

const END = '2026-12-01T10:00:00.000Z';
const clock = () => new Date('2026-12-01T10:20:00.000Z');
const DAY = 864e5;

async function allKpis(core) {
  const events = await core.events();
  const beds = await core.listEntities('bed');
  const until = clock().toISOString();
  const opts = { since: new Date(Date.parse(until) - 7 * DAY).toISOString(), until, bedCount: beds.length, utcOffsetMinutes: -240 };
  return Object.fromEntries(KPIS.map((k) => [k.id, computeKpi(k.id, events, opts)]));
}
const actions = async (core) => (await core.auditLog()).map((a) => a.action);

async function inOneGo() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await loadSyntheticHospital(core, { end: END });
  return core;
}

test('a first visit in parts: before the events are made nothing is counted from them, after it every KPI equals a load in one go', async () => {
  const full = await inOneGo();
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await startSyntheticHospital(core);
  core.beginHistory(() => finishSyntheticHospital(core, { end: END }));
  assert.equal(core.historyComplete, false, 'the log is not complete before the events are made');
  // The places are there at once (Now counts wards and beds before the events come in).
  assert.equal((await core.listEntities('bed')).length, (await full.listEntities('bed')).length);
  assert.equal(await core.getMeta('synthetic'), true, 'the badge says synthetic from the first screen');
  // A read asks for the whole log and gets it: it waits for the history, never a part of it.
  const kpis = await allKpis(core);
  assert.equal(core.historyComplete, true);
  assert.deepEqual(kpis, await allKpis(full), 'every KPI result equals a load in one go');
  await core.historyStored();
  assert.deepEqual(await core.events(), await full.events(), 'the same events, numbers and times');
  assert.equal(await core.eventCount(), await full.eventCount());
  assert.deepEqual(await actions(core), await actions(full), 'the same trail actions in the same order');
  assert.equal((await core.verifyAudit()).ok, true);
  assert.deepEqual(await core.getMeta('generator'), await full.getMeta('generator'));
  assert.equal(await core.getMeta('setup'), 'done');
});

test('a first visit in parts: every count read while the events are still being stored is the whole log', async () => {
  const full = await inOneGo();
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await startSyntheticHospital(core);
  let built = null;
  core.beginHistory(() => finishSyntheticHospital(core, { end: END, chunk: 500, onBuilt: () => { built = core.eventCount(); } }));
  core.startHistory();
  await core.historyReady();
  // Counted from the log as made, before the storage holds all of it.
  assert.equal(await built, await full.eventCount());
  assert.deepEqual(await allKpis(core), await allKpis(full));
  await core.historyStored();
  assert.deepEqual(await allKpis(core), await allKpis(full));
});

test('a person\'s event while the example events are stored comes after all of them; a trail entry need not wait', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await startSyntheticHospital(core);
  core.beginHistory(() => finishSyntheticHospital(core, { end: END, chunk: 2000 }));
  core.startHistory();
  await core.historyReady();
  const n = await core.eventCount();
  const [ev, entry] = await Promise.all([
    core.appendEvent({ type: 'bed.cleaned', subject: 'ward-a-bed-01', actorRole: 'ward-nurse' }),
    core.record('ward-nurse', 'department.changed', null, { from: null, to: 'wards' }),
  ]);
  assert.equal(ev.seq, n + 1, 'numbered after the whole example log');
  assert.ok(entry.seq > 0);
  await core.historyStored();
  const log = await core.events();
  assert.equal(log.length, n + 1);
  assert.ok(log.every((e, i) => e.seq === i + 1), 'no number skipped or used twice');
  assert.equal((await core.verifyAudit()).ok, true);
});

test('an opened device in parts: the log is read once after the first screen; every KPI equals reading it at once', async () => {
  const full = await inOneGo();
  const adapter = full.db; // the same stored data, opened again
  const core = await Core.open({ adapter, clock });
  let reads = 0;
  core.beginHistory(async () => { reads += 1; await adapter.getAll('events'); }, { stored: true });
  assert.equal(core.historyComplete, false);
  assert.equal(await core.eventCount(), await full.eventCount(), 'a stored log is counted at once');
  const [a, b] = await Promise.all([allKpis(core), allKpis(core)]);
  assert.equal(reads, 1, 'two readers, one load');
  assert.deepEqual(a, await allKpis(full));
  assert.deepEqual(b, a);
  assert.equal(core.historyComplete, true);
});

test('export waits for the example events to be stored, so a file never holds part of them', async () => {
  const full = await inOneGo();
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await startSyntheticHospital(core);
  core.beginHistory(() => finishSyntheticHospital(core, { end: END, chunk: 1000 }));
  const file = await core.exportData();
  assert.equal(file.events.length, await full.eventCount());
});

// Ported from perf/first-open (#301), superseded by this design (#303): the cases it checked that the
// tests above did not.
test('an opened device in parts: a write while the stored log is read is numbered after it, and a checked append sees all of it', async () => {
  const full = await inOneGo();
  const adapter = full.db;
  const n = await full.eventCount();
  const core = await Core.open({ adapter, clock });
  let release;
  const gate = new Promise((r) => { release = r; });
  core.beginHistory(async () => { await gate; await adapter.getAll('events'); }, { stored: true });
  const reading = core.startHistory();
  const one = await core.appendEvent({ type: 'bed.cleaned', subject: 'ward-a-bed-01', actorRole: 'ward-nurse' });
  assert.equal(one.seq, n + 1, 'a plain event goes in at once, at the end of the whole log');
  let seen = null;
  const checked = core.appendChecked(async (all) => { seen = { n: all.length, last: all.at(-1).seq }; return [{ type: 'bed.cleaned', subject: 'ward-a-bed-02', actorRole: 'ward-nurse' }]; });
  release();
  await reading;
  const [two] = await checked;
  assert.deepEqual(seen, { n: n + 1, last: one.seq }, 'the check saw every stored event and the one just added');
  assert.equal(two.seq, one.seq + 1);
  const log = await core.events();
  assert.equal(log.length, n + 2);
  assert.ok(log.every((e, i) => e.seq === i + 1), 'no number skipped or used twice');
});

test('a loader that fails never fails a read: the log is read as the storage holds it', async () => {
  const full = await inOneGo();
  const core = await Core.open({ adapter: full.db, clock });
  const quiet = console.error; console.error = () => {};
  try {
    core.beginHistory(() => Promise.reject(new Error('storage full')), { stored: true });
    assert.equal(await core.eventCount(), await full.eventCount());
    assert.equal((await core.events()).length, await full.eventCount());
    assert.equal(core.historyComplete, true);
    const fresh = await Core.open({ adapter: new MemoryAdapter(), clock });
    await startSyntheticHospital(fresh);
    fresh.beginHistory(() => Promise.reject(new Error('storage full')));
    assert.deepEqual(await fresh.events(), [], 'a first visit whose events were never made reads an empty log, not a hang');
    await fresh.historyStored();
    const ev = await fresh.appendEvent({ type: 'bed.cleaned', subject: 'ward-a-bed-01', actorRole: 'ward-nurse' });
    assert.equal(ev.seq, 1, 'and a write is not held back');
  } finally { console.error = quiet; }
});

// Pilot pack P1 (ospeli/ospeli#324): a new phone loads Example Polyclinic, in the same two parts.
// The places and the events equal a load of the polyclinic in one go, and no hospital place is stored.
test('a first visit in parts loads Example Polyclinic exactly as a load in one go does', async () => {
  const full = await Core.open({ adapter: new MemoryAdapter(), clock });
  await loadSyntheticHospital(full, { end: END, example: 'polyclinic' });
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await startSyntheticHospital(core, { example: 'polyclinic' });
  const ids = async (c) => (await c.listEntities('site')).map((e) => e.id).sort();
  assert.deepEqual(await ids(core), ['site-central', 'site-riverside'], 'the polyclinic\'s two sites from the first screen');
  assert.equal((await core.listEntities('bed')).length, 0, 'no beds');
  core.beginHistory(() => finishSyntheticHospital(core, { end: END, example: 'polyclinic' }));
  const events = await core.events(); // a read waits for the whole log
  await core.historyStored();
  assert.deepEqual(events, await full.events(), 'the same events, numbers and times');
  assert.deepEqual(await actions(core), await actions(full), 'the same trail actions in the same order');
  assert.deepEqual(await core.getMeta('generator'), await full.getMeta('generator'));
  assert.equal(await core.getMeta('setup'), 'done');
});
