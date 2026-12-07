// Pilot pack P22 (ospeli/ospeli#359): the last 7 days first. On a first visit the example site's
// newest 7 days are stored before the older days; from then on a person's change is written at once,
// numbered after the whole log, while the older days are stored under it. Readers get the whole log
// all along. Nothing is lost: once stored, the log is every example event in order plus the change,
// and a page closed part-way finishes the setup on the next open with the change kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { startSyntheticHospital, finishSyntheticHospital, resumeSyntheticHospital, generateHospital, RECENT_DAYS } from '../../web/app/core/generator.js';

const END = '2026-11-21T14:00:00.000Z';
const clock = () => new Date('2026-11-21T14:10:00.000Z');
const DAY = 864e5;
const SINCE = new Date(Date.parse(END) - RECENT_DAYS * DAY).toISOString();
const same = (e) => [e.type, e.subject, e.actorRole, e.at, JSON.stringify(e.data)].join('|');
const ARRIVED = (subject) => ({ type: 'appointment.arrived', subject, actorRole: 'clinic-receptionist', at: clock().toISOString(), data: null });

// A storage that notes the order its event parts are stored in.
class Watched extends MemoryAdapter {
  constructor() { super(); this.parts = []; }
  async addMany(store, records, opts) {
    await super.addMany(store, records, opts);
    if (store === 'events') this.parts.push(records.map((r) => r.seq));
  }
}
// The pause before each stored part, held once the newest event is stored (the setup note is written
// then) until `gate` settles: the
// older days are then held back while the test writes (the write queue stays free, as between parts).
const holdOlder = (core, gate) => async () => { if (await core.getMeta('setup-fill', null)) await gate; };

test('the newest event, then the rest of the newest 7 days, then the older days oldest first; the log ends up whole and in order', async () => {
  const db = new Watched();
  const core = await Core.open({ adapter: db, clock });
  await startSyntheticHospital(core, { example: 'polyclinic' });
  await finishSyntheticHospital(core, { end: END, example: 'polyclinic', chunk: 500 });
  const made = generateHospital({ end: END, example: 'polyclinic' }).events;
  const cut = made.findIndex((e) => e.at >= SINCE);
  assert.ok(cut > 0, 'the example has older days');
  const order = db.parts.flat();
  const n = made.length;
  assert.deepEqual(order.slice(0, 1), [n], 'the newest event first: the storage\'s last record is the log\'s last at once');
  assert.deepEqual(order.slice(1, n - cut), Array.from({ length: n - cut - 1 }, (_, i) => cut + 1 + i), 'then the rest of the newest 7 days, in order');
  assert.deepEqual(order.slice(n - cut), Array.from({ length: cut }, (_, i) => i + 1), 'then the older days, oldest first');
  const log = await core.db.getAll('events');
  assert.deepEqual(log.map((e) => e.seq), made.map((_, i) => i + 1));
  assert.deepEqual(log.map(same), made.map(same), 'every example event, as made');
  assert.equal(await core.getMeta('setup'), 'done');
  assert.equal(await core.getMeta('setup-fill', null), null, 'the setup note is gone once all is stored');
});

test('a change does not wait for the example days to be stored: it is written at once, counted at once, and stored after the whole log', async () => {
  const db = new Watched();
  let release; const gate = new Promise((r) => { release = r; });
  const core = await Core.open({ adapter: db, clock });
  await startSyntheticHospital(core, { example: 'polyclinic' });
  core.beginHistory(() => finishSyntheticHospital(core, { end: END, example: 'polyclinic', chunk: 500, pause: holdOlder(core, gate) }));
  core.startHistory();
  await core.historyWritable();
  const n = generateHospital({ end: END, example: 'polyclinic' }).events.length;
  assert.ok((await db.count('events')) < n, 'the older days are not stored yet');
  assert.equal(await db.get('events', 1), undefined, 'the oldest event is not stored yet');
  assert.equal((await core.events()).length, n, 'a reader still gets the whole log');
  // Written while the older days are held back: it does not wait for them.
  const rec = await core.appendEvent(ARRIVED('apt-test-1'));
  assert.equal(rec.seq, n + 1, 'numbered after the whole log');
  assert.equal(await core.eventCount(), n + 1);
  assert.deepEqual((await core.events({ subject: 'apt-test-1' })).map((e) => e.seq), [n + 1], 'a reader sees it at once');
  // A checked change builds on the whole log, not on what is stored so far.
  const seen = [];
  await core.appendChecked(async (log) => { seen.push(log.length); return [ARRIVED('apt-test-2')]; });
  assert.deepEqual(seen, [n + 1]);
  assert.equal(core.historyComplete, true);
  release();
  await core.historyStored();
  const log = await db.getAll('events');
  assert.deepEqual(log.map((e) => e.seq), Array.from({ length: n + 2 }, (_, i) => i + 1), 'nothing missing, nothing twice');
  assert.deepEqual(log.slice(-2).map((e) => e.subject), ['apt-test-1', 'apt-test-2']);
  assert.equal(await core.eventCount(), n + 2);
});

test('a page closed before the older days are stored finishes the setup on the next open and keeps the change', async () => {
  const db = new Watched();
  const first = await Core.open({ adapter: db, clock });
  await startSyntheticHospital(first, { example: 'polyclinic' });
  // The page closes: the older days never get stored by this page.
  first.beginHistory(() => finishSyntheticHospital(first, { end: END, example: 'polyclinic', chunk: 500, pause: holdOlder(first, new Promise(() => {})) }));
  first.startHistory();
  await first.historyWritable();
  await first.appendEvent(ARRIVED('apt-kept'));
  const fill = await first.getMeta('setup-fill', null);
  assert.equal(await first.getMeta('setup'), 'started');
  assert.ok(fill?.count, 'a note says how the events were made');
  const storedBefore = await db.count('events');
  // The next open, on the same storage.
  const core = await Core.open({ adapter: db, clock });
  let resumed;
  core.beginHistory(() => (resumed = resumeSyntheticHospital(core, fill, { chunk: 500 })));
  const made = generateHospital({ end: END, example: 'polyclinic' }).events;
  assert.equal(await core.eventCount(), made.length + 1, 'readers get the whole log with the change');
  assert.equal(await resumed, made.length + 1 - storedBefore, 'only the missing events are stored');
  const log = await db.getAll('events');
  assert.deepEqual(log.map((e) => e.seq), Array.from({ length: made.length + 1 }, (_, i) => i + 1));
  assert.deepEqual(log.slice(0, -1).map(same), made.map(same), 'every example event, once');
  assert.equal(log.at(-1).subject, 'apt-kept', 'the change made before the page closed is kept');
  assert.equal(await core.getMeta('setup'), 'done');
  assert.equal(await core.getMeta('setup-fill', null), null);
  // Writing goes on after it.
  assert.equal((await core.appendEvent(ARRIVED('apt-after'))).seq, made.length + 2);
});

test('without a split (recentDays null) every event is stored in order and a change waits for all of it, as before', async () => {
  const db = new Watched();
  const core = await Core.open({ adapter: db, clock });
  await startSyntheticHospital(core, { example: 'polyclinic' });
  let writable = false;
  core.beginHistory(() => finishSyntheticHospital(core, { end: END, example: 'polyclinic', chunk: 500, recentDays: null }));
  core.historyWritable().then(() => { writable = true; });
  core.startHistory();
  await core.historyReady();
  assert.equal(writable, false);
  await core.historyStored();
  const order = db.parts.flat();
  assert.deepEqual(order, order.slice().sort((a, b) => a - b));
  assert.equal(writable, true);
});
