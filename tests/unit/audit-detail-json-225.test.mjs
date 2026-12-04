// ospeli/ospeli#225 (leftover from #127 point 3): an audit detail holding a Date, or undefined in a
// list, was hashed as it was given, but what is stored, exported and read back is its JSON form
// (a Date becomes its ISO text, undefined in a list becomes null). The entry then failed its own
// check ("entry was changed") though nobody changed it. Now the detail is put through JSON before
// it is hashed and stored. Entries already stored are not touched and still verify. Made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEntry, verifyChain } from '../../web/app/core/audit.js';

const T = '2026-11-06T18:00:00.000Z';
const roundTrip = (v) => JSON.parse(JSON.stringify(v));

test('a detail with a Date, undefined in a list or an undefined key still passes its check after being saved and read back', async () => {
  const first = await makeEntry(null, { at: T, actorRole: 'coo', actorType: 'human', action: 'x.y', target: 'w-1',
    detail: { when: new Date(T), list: [1, undefined, 'b'], gone: undefined, nested: { also: new Date(T) } } });
  const second = await makeEntry(first, { at: T, actorRole: 'coo', actorType: 'human', action: 'x.z', detail: [undefined] });
  const stored = roundTrip([first, second]);
  assert.deepEqual(await verifyChain(stored), { ok: true });
  assert.deepEqual(first.detail, { when: T, list: [1, null, 'b'], nested: { also: T } }, 'the stored detail is the JSON form');
});

test('a plain detail hashes exactly as before, so entries already stored still verify', async () => {
  const e = await makeEntry(null, { at: T, actorRole: 'coo', actorType: 'human', action: 'x.y', target: null, detail: { a: 1, b: ['x'], c: null } });
  // Worked out with audit.js as it was on origin/main (18df619), before this change.
  assert.equal(e.hash, '5609d2426efd18a8294d7649122813ed7d1505a92d428c17c94b01ed605e3c70');
  const none = await makeEntry(null, { at: T, actorRole: 'coo', action: 'x.y' });
  assert.equal(none.detail, null);
  assert.deepEqual(await verifyChain(roundTrip([e])), { ok: true });
});
