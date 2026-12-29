// IDBAdapter.put for the stores that are not kept (meta, audit) answers when the write commits,
// not when its request is accepted: a save that then fails at commit is refused, not reported
// as saved (panel night list 2, item 4). A small stand-in for IndexedDB: each request succeeds,
// then the transaction completes or aborts, as the test chooses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBAdapter } from '../../web/app/core/db.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

// end: 'complete' | 'abort' (the request succeeds, then the commit fails) | 'error' (the request fails).
function standIn(end, error) {
  const seen = [];
  const db = {
    name: 'stand-in',
    transaction() {
      const tx = { error: null, oncomplete: null, onabort: null, onerror: null,
        abort() { tx.aborted = true; },
        objectStore() {
          return {
            put(record) {
              const r = { onsuccess: null, onerror: null, result: undefined, error: null };
              setTimeout(() => {
                if (end === 'error') {
                  r.error = error; seen.push('request error'); r.onerror?.({ target: r });
                  tx.error = error; tx.onerror?.({ target: r }); seen.push('abort'); tx.onabort?.();
                  return;
                }
                r.result = record.id ?? record.seq; seen.push('request success'); r.onsuccess?.({ target: r });
                setTimeout(() => {
                  if (end === 'abort') { tx.error = error; seen.push('abort'); tx.onabort?.(); } else { seen.push('complete'); tx.oncomplete?.(); }
                }, 5);
              }, 0);
              return r;
            },
          };
        },
      };
      return tx;
    },
  };
  return { adapter: new IDBAdapter(db), seen };
}

for (const store of ['meta', 'audit']) {
  const rec = store === 'meta' ? { id: 'x', value: 1 } : { seq: 1, what: 'x' };

  test(`${store}: a put whose commit fails is refused, with the commit's error`, async () => {
    const quota = Object.assign(new Error('the disk is full'), { name: 'QuotaExceededError' });
    const { adapter } = standIn('abort', quota);
    await assert.rejects(adapter.put(store, rec), (e) => e === quota);
  });

  test(`${store}: a put answers only once the write has committed`, async () => {
    const { adapter, seen } = standIn('complete');
    let answered = false;
    const p = adapter.put(store, rec).then(() => { answered = true; seen.push('answered'); });
    await tick(); await tick();
    assert.deepEqual(seen, ['request success']);
    assert.equal(answered, false, 'answered before the commit');
    await p;
    assert.deepEqual(seen, ['request success', 'complete', 'answered']);
  });

  test(`${store}: a put whose request fails is refused with that error, as before`, async () => {
    const bad = Object.assign(new Error('bad key'), { name: 'DataError' });
    const { adapter } = standIn('error', bad);
    await assert.rejects(adapter.put(store, rec), (e) => e === bad);
  });
}
