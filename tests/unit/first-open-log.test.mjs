// First open speed (issue "First open under 5 s on a cheap phone"): the app draws its first page
// before the whole event log is in, and reads it (or saves the example hospital) in the background.
// These tests prove nothing changes in any answer: every read waits for the whole log, every KPI
// is the same as from a single full load, and a change made meanwhile is kept exactly once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { MirrorAdapter } from '../../web/app/core/site.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { KPIS, computeKpi } from '../../web/app/core/kpi.js';
import { kpiContext } from '../../web/app/modules/kpi-tiles.js';

const END = '2026-11-20T12:00:00.000Z';
const clock = () => new Date(END);

// A memory store that reads its log "in pieces" as the browser's does: the read finishes only when
// the test says, and a whole read asked for meanwhile waits for it.
class SlowAdapter extends MemoryAdapter {
  constructor() { super(); this.release = null; this.reading = null; }
  readInPieces() {
    this.reading = new Promise((resolve) => { this.release = resolve; }).then(() => { this.reading = null; });
    return this.reading;
  }
  async getAll(store) { if (this.reading) await this.reading; return super.getAll(store); }
}

// The same example hospital in two stores: one opened plainly, one whose log is still loading.
async function twoCores(days = 10) {
  const plain = await Core.open({ clock });
  await loadSyntheticHospital(plain, { end: END, days });
  const slow = new SlowAdapter();
  for (const s of ['entities', 'events', 'audit', 'meta']) slow.data[s] = new Map([...plain.db.data[s]].map(([k, v]) => [k, structuredClone(v)]));
  const loading = await Core.open({ adapter: slow, clock });
  return { plain, loading, slow };
}
const settled = async (p) => { let done = false; p.then(() => { done = true; }, () => { done = true; }); await new Promise((r) => { setTimeout(r, 20); }); return done; };
const kpisOf = async (core) => { const k = await kpiContext(core, { until: END }); return KPIS.map((x) => computeKpi(x.id, k.events, k.opts)); };

test('while the log loads, a read waits for all of it; then every KPI equals the one from a single full load', async () => {
  const { plain, loading, slow } = await twoCores();
  assert.ok(loading.readLogInBackground(), 'a store that reads in pieces is read in the background');
  assert.equal(loading.logLoading, true);
  const pending = kpisOf(loading);
  const count = loading.eventCount();
  const exported = loading.exportData();
  const audit = loading.auditCheck();
  assert.equal(await settled(pending), false, 'no KPI is worked out from part of the log');
  assert.equal(await settled(count), false, 'nor the count of events');
  assert.equal(await settled(exported), false, 'nor an export');
  assert.equal(await settled(audit), false, 'nor the audit check');
  slow.release();
  assert.deepEqual(await pending, await kpisOf(plain));
  assert.equal(loading.logLoading, false);
  assert.equal(await count, await plain.eventCount());
  assert.deepEqual((await exported).events, (await plain.exportData()).events);
  assert.equal((await audit).ok, true);
});

test('writes made while older records load: none lost, none counted twice, and a checked append sees the whole log first', async () => {
  const { loading, slow } = await twoCores();
  const before = await loading.db.count('events');
  loading.readLogInBackground();
  // A plain event goes in at once, at the end of the log.
  const one = await loading.appendEvent({ type: 'bed.cleaning-started', subject: 'bed-a1-01', actorRole: 'ward-nurse' });
  assert.equal(one.seq, before + 1);
  let seen = null;
  const checked = loading.appendChecked(async (all) => { seen = all; return [{ type: 'bed.cleaning-started', subject: 'bed-a1-02', actorRole: 'ward-nurse' }]; });
  assert.equal(await settled(checked), false, 'the check waits for the whole log');
  assert.equal(seen, null, 'and has not looked at any of it yet');
  slow.release();
  const [two] = await checked;
  assert.equal(seen.length, before + 1, 'the check saw every stored event and the one just added');
  assert.equal(seen.at(-1).seq, one.seq);
  assert.equal(two.seq, one.seq + 1);
  const all = await loading.events();
  assert.equal(all.length, before + 2);
  assert.equal(new Set(all.map((e) => e.seq)).size, all.length, 'each event once');
  assert.ok(all.every((e, i) => e.seq === i + 1), 'numbered without a gap');
});

test('the example hospital saved in pieces is the same log as saved at once, with one audit entry', async () => {
  const once = await Core.open({ clock });
  await once.appendEvents(Array.from({ length: 4500 }, (_, i) => ({ type: 'bed.cleaning-started', subject: `bed-a1-0${(i % 9) + 1}`, actorRole: 'system', at: new Date(Date.parse(END) - (4500 - i) * 60000).toISOString() })), 'system', 'test');
  const inPieces = await Core.open({ clock });
  const list = (await once.events()).map(({ type, subject, actorRole, at, data }) => ({ type, subject, actorRole, at, data }));
  assert.equal(await inPieces.appendEvents(list, 'system', 'test', { pieces: 1000 }), 4500);
  assert.deepEqual(await inPieces.events(), await once.events());
  const audit = await inPieces.auditLog();
  assert.equal(audit.filter((e) => e.action === 'events.loaded').length, 1);
  assert.equal(audit.at(-1).detail.count, 4500);
  // And through the generator: the same hospital, events and KPIs as a single full load.
  const a = await Core.open({ clock }); await loadSyntheticHospital(a, { end: END, days: 5 });
  const b = await Core.open({ clock });
  let between = null;
  await loadSyntheticHospital(b, { end: END, days: 5, beforeEvents: async () => { between = await b.db.count('events'); } });
  assert.equal(between, 0, 'the places are stored before the events');
  assert.deepEqual((await b.events()).map((e) => [e.seq, e.type, e.subject, e.at, e.data]), (await a.events()).map((e) => [e.seq, e.type, e.subject, e.at, e.data]));
  assert.deepEqual(await kpisOf(b), await kpisOf(a));
});

test('a setup saving in the background (waitForLog): reads wait for it, and a failed one never fails a read', async () => {
  const core = await Core.open({ clock });
  let finish;
  core.waitForLog(new Promise((resolve) => { finish = resolve; }));
  const read = core.events();
  assert.equal(await settled(read), false);
  await core.appendEvent({ type: 'bed.cleaning-started', subject: 'bed-a1-01', actorRole: 'ward-nurse' });
  finish();
  assert.equal((await read).length, 1);
  core.waitForLog(Promise.reject(new Error('storage full')));
  assert.equal((await core.events()).length, 1);
  assert.equal(core.logLoading, false);
});

test('stores that cannot read in pieces (memory, a site server copy) load as before', async () => {
  const mem = await Core.open({ clock });
  assert.equal(mem.readLogInBackground(), null);
  assert.equal(mem.logLoading, false);
  const site = await Core.open({ adapter: new MirrorAdapter(new MemoryAdapter()), clock });
  assert.equal(site.readLogInBackground(), null);
  assert.equal(site.logLoading, false);
});
