// ospeli/ospeli#225 (leftover from #174): a connected device's copy of the site's data
// (MirrorAdapter in web/app/core/site.js) was dropped and filled again in separate writes. If a
// write failed part way (a full device, a closed tab), the copy was left half old and half new,
// or emptied while its sync state still said it held the site's history; the next small answer
// from the server could then be put on top of a copy that was missing records. Now the full
// refill and the drop are each one write: all of it is stored or none of it. Made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { MirrorAdapter } from '../../web/app/core/site.js';

const T = '2026-11-06T18:00:00.000Z';
const ev = (seq, type = 'bed.cleaned') => ({ seq, type, subject: 'bed-a1-01', actorRole: 'system', at: T, data: {} });
const au = (seq, prev, hash) => ({ seq, at: T, actorRole: 'system', action: 'x.y', target: null, detail: null, prev, hash });
const ward = (id) => ({ id, type: 'ward', name: `Example ward ${id}` });

// A device whose storage refuses a write to one store (for example when it is full).
class FailingAdapter extends MemoryAdapter {
  constructor() { super(); this.failOn = null; }
  async putMany(store, records) {
    if (store === this.failOn) throw new Error(`device full (${store})`);
    return super.putMany(store, records);
  }
}

async function heldCopy() {
  const inner = new FailingAdapter();
  const m = new MirrorAdapter(inner);
  await m.apply({ full: true, epoch: 'e1', rev: 2, entities: [ward('w-1')], events: [ev(1), ev(2)], audit: [au(1, 'genesis', 'h1')], meta: { synthetic: true } }, T);
  return { inner, m };
}
const snapshot = async (m) => ({
  entities: await m.getAll('entities'), events: await m.getAll('events'), audit: await m.getAll('audit'), sync: await m.syncState(),
});

test('a full answer that fails part way leaves the old copy whole, not half old and half new', async () => {
  const { inner, m } = await heldCopy();
  const before = await snapshot(m);
  inner.failOn = 'audit';
  const answer = { full: true, epoch: 'e2', rev: 1, entities: [ward('w-2')], events: [ev(1, 'bed.vacated')], audit: [au(1, 'genesis', 'g1')], meta: { synthetic: true } };
  await assert.rejects(m.apply(answer, T), /device full/);
  assert.deepEqual(await snapshot(m), before, 'the copy and its sync state are as they were before the failed write');
  // Once the storage takes writes again, the same answer goes in whole.
  inner.failOn = null;
  assert.equal(await m.apply(answer, T), 'reset');
  const after = await snapshot(m);
  assert.deepEqual(after.entities.map((e) => e.id), ['w-2']);
  assert.deepEqual(after.events.map((e) => e.type), ['bed.vacated']);
  assert.deepEqual(after.audit.map((e) => e.hash), ['g1']);
  assert.deepEqual([after.sync.epoch, after.sync.events, after.sync.audit], ['e2', 1, 1]);
});

test('dropping the copy that fails part way never leaves an empty copy whose sync state says it is full', async () => {
  const { inner, m } = await heldCopy();
  inner.failOn = 'meta';
  await m.wipe().catch(() => {});
  const s = await snapshot(m);
  const empty = !s.entities.length && !s.events.length && !s.audit.length;
  // Either the drop happened in full (no copy and no sync state) or not at all (both still there).
  assert.ok((empty && s.sync === null) || (!empty && s.sync !== null && s.events.length === s.sync.events),
    `copy and sync state disagree after a failed drop: ${s.events.length} events, sync state ${JSON.stringify(s.sync)}`);
});

test('dropping everything (device removed) that fails part way leaves all of it or none of it', async () => {
  const { inner, m } = await heldCopy();
  await inner.put('meta', { id: 'my-ward', value: 'w-1' });
  inner.failOn = 'meta';
  // The memory store has no clear failure to give, so this device refuses the last write by clear.
  const clear = inner.clear.bind(inner);
  inner.clear = async (store) => { if (store === 'meta') throw new Error('device full (meta)'); return clear(store); };
  await m.wipe({ all: true }).catch(() => {});
  const s = await snapshot(m);
  const ownLeft = (await inner.get('meta', 'my-ward'))?.value;
  const empty = !s.entities.length && !s.events.length && !s.audit.length;
  assert.ok((empty && s.sync === null && ownLeft == null) || (!empty && s.sync !== null && ownLeft === 'w-1'),
    `a partial drop: ${s.events.length} events, sync ${JSON.stringify(s.sync)}, own setting ${ownLeft}`);
});

test('a drop and a full refill that succeed do what they did before', async () => {
  const { m, inner } = await heldCopy();
  await inner.put('meta', { id: 'my-ward', value: 'w-1' });
  await m.wipe();
  let s = await snapshot(m);
  assert.deepEqual([s.entities.length, s.events.length, s.audit.length, s.sync], [0, 0, 0, null]);
  assert.equal((await inner.get('meta', 'my-ward'))?.value, 'w-1', 'a plain drop keeps the device\'s own settings');
  assert.equal((await inner.get('meta', 'synthetic'))?.value, null);
  await m.apply({ full: true, epoch: 'e1', rev: 2, entities: [ward('w-1')], events: [ev(1), ev(2)], audit: [au(1, 'genesis', 'h1')], meta: { synthetic: true } }, T);
  await m.wipe({ all: true });
  s = await snapshot(m);
  assert.deepEqual([s.entities.length, s.events.length, s.audit.length, s.sync], [0, 0, 0, null]);
  assert.deepEqual(await inner.getAll('meta'), [], 'a drop of everything leaves no setting');
});
