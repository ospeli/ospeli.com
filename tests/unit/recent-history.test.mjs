// First open on a cheap phone (swarm 4 Dec): a big log opens in two steps (Core.openRecent, then
// Core.loadHistory). While only the recent part is read, the core answers from it; nothing is
// written on part of the history; the kept "recent pack" is used only while it still matches the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';

const DAY = 864e5;
const END = Date.parse('2026-11-30T08:00:00Z');
const clock = () => { let t = END; return () => new Date(t += 1000); };
// 20 days of events, one an hour, on one subject.
async function bigCore() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: clock() });
  const evs = [];
  for (let t = END - 20 * DAY; t < END; t += 36e5) evs.push({ type: 'bed.cleaned', subject: 'bed-1', actorRole: 'system', at: new Date(t).toISOString(), data: null });
  await core.appendEvents(evs, 'system');
  return core;
}

test('a log under the threshold is read whole at once, as before', async () => {
  const core = await bigCore();
  assert.equal(await core.openRecent(), false);
  assert.equal(core.historyPartial, false);
  assert.equal((await core.events()).length, 480);
});

test('a big log answers from its last 7 days until the whole history is read', async () => {
  const core = await bigCore();
  assert.equal(await core.openRecent({ minEvents: 100 }), true);
  assert.equal(core.historyPartial, true);
  const recent = await core.events();
  const since = new Date(Date.parse(core.now()) - 7 * DAY).toISOString();
  assert.ok(recent.length > 150 && recent.length < 170, `about 7 days of hourly events, got ${recent.length}`);
  assert.ok(recent.every((e) => e.at >= since));
  await core.loadHistory();
  assert.equal(core.historyPartial, false);
  assert.equal((await core.events()).length, 480);
});

test('nothing is written on part of the history: an append reads the whole history first', async () => {
  const core = await bigCore();
  await core.openRecent({ minEvents: 100 });
  const rec = await core.appendEvent({ type: 'bed.cleaned', subject: 'bed-1', actorRole: 'system', data: null });
  assert.equal(rec.seq, 481);
  assert.equal(core.historyPartial, false);
  assert.equal((await core.events()).length, 481);
});

test('the recent pack gives the same recent part as the records, with later events added', async () => {
  const core = await bigCore();
  assert.equal(await core.saveRecentPack({ minEvents: 100 }), true);
  await core.appendEvent({ type: 'bed.cleaned', subject: 'bed-1', actorRole: 'system', data: null });
  const fromRecords = (await core.events()).filter((e) => e.at >= new Date(Date.parse(core.now()) - 7 * DAY).toISOString());
  // A new open of the same storage, as on the next day the app is opened.
  const again = await Core.open({ adapter: core.db, clock: () => new Date(Date.parse(core.now()) + 1000) });
  const since = new Date(Date.parse(again.now()) - 7 * DAY).toISOString();
  const packed = await again._fromPack(since);
  assert.ok(packed, 'the pack is used');
  assert.deepEqual(packed.map((e) => e.seq), fromRecords.filter((e) => e.at >= since).map((e) => e.seq));
  assert.equal(packed.at(-1).seq, 481, 'an event written after the pack is in the recent part');
});

test('a pack that no longer matches the log is not used, and a reset drops it', async () => {
  const core = await bigCore();
  await core.saveRecentPack({ minEvents: 100 });
  const pack = await core.getMeta('recent-pack');
  await core.setMeta('recent-pack', { ...pack, last: { ...pack.last, subject: 'bed-2' } });
  assert.equal(await core._fromPack(pack.since), null);
  await core.setMeta('recent-pack', pack);
  assert.ok(await core._fromPack(pack.since));
  await core.reset();
  assert.equal(await core.getMeta('recent-pack'), null);
});

test('a pack that starts too late for the 7 days asked for is not used', async () => {
  const core = await bigCore();
  await core.saveRecentPack({ minEvents: 100 });
  const pack = await core.getMeta('recent-pack');
  assert.equal(await core._fromPack(new Date(Date.parse(pack.since) - 1000).toISOString()), null);
});
