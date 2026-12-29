// Storage adapters for the Ospeli core.
// Every adapter has the same small async API over named stores of JSON records:
//   get(store, key), getAll(store), put(store, record), putMany(store, records),
//   add(store, record), addMany(store, records), last(store),
//   clear(store), count(store), close(), replaceAll(sets, meta).
// replaceAll empties the stores named in `sets` ({ store: records }), fills them with those
// records and puts the `meta` records, as one write: all of it is stored or none of it
// (import and reset, ospeli/ospeli#174).
// add/addMany refuse a key that already exists (error name 'ConstraintError'); addMany
// is all or nothing. The logs use them so two tabs can never overwrite each other's entries.
// addMany(store, records, { after }) also refuses, with the same error and inside the same write,
// when the store's last record is not `after` (the record the caller built on; null for an empty
// store). So an entry built on a history that an import or reset has since replaced is never
// stored, even when its number is free (ospeli/ospeli#174).
// put(store, record, { after }) likewise refuses, inside the same write, when the stored record
// with that key is not `after` (the record the caller read; null when there was none). So two tabs
// that read, change and write back the same setting never lose one write (ospeli/ospeli#158).
// Records are keyed by `id` (entities) or `seq` (event and audit logs).
// IndexedDB is used in the browser; MemoryAdapter is the fallback (tests, private
// windows where IndexedDB is blocked). Modules never touch adapters directly.

export const STORES = ['entities', 'events', 'audit', 'meta'];
const KEYS = { entities: 'id', events: 'seq', audit: 'seq', meta: 'id' };

function constraintError(store, key) {
  const e = new Error(`${store}: key ${key} already exists`);
  e.name = 'ConstraintError';
  return e;
}

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// Is `last` (the store's last record, or null) the record the caller says it built on?
export const sameRecord = (last, after) => (last == null || after == null
  ? last == null && after == null
  : JSON.stringify(last) === JSON.stringify(after));
function staleError(store) {
  const e = new Error(`${store}: the last record is not the one this write was built on`);
  e.name = 'ConstraintError';
  return e;
}

// ---- Whole-store reads are kept in memory (ospeli/ospeli#153) ----
// A page reads the whole event log and the whole list of places several times as it draws.
// Reading 30,000 events out of IndexedDB takes about 0.1 s on a laptop and 0.4 s on a mid-range
// phone, each time. So the browser adapter keeps the last answer for these two stores and gives
// it again while the store has not changed.
// How it knows: every write to one of these stores, from any tab, also writes a new random mark
// (`_rev:<store>` in the meta store) in the same transaction. A read first asks for the mark,
// the number of records and the last key, in one transaction; only if all three are the ones the
// kept answer was read under is the kept answer used. Otherwise the store is read again.
// The records handed out are frozen (a caller that tries to change one gets an error, in the
// browser and in the unit tests alike), so one caller can never change what the next one reads.
// Decision record: ospeli/ospeli docs/decisions/2026-11-22-keep-reads-in-memory.md.
export const KEPT_STORES = ['events', 'entities'];
const revId = (store) => `_rev:${store}`;
const newRev = () => (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
const copy = (v) => (typeof structuredClone === 'function' ? structuredClone(v) : clone(v));
export function deepFreeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}
const byKey = (k) => (a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0);
// The kept list with `records` put in (new keys added, the same key replaced), in key order.
function merged(base, records, k) {
  const ascending = records.every((r, i) => i === 0 || records[i - 1][k] < r[k]);
  if (ascending && (!base.length || !records.length || base[base.length - 1][k] < records[0][k])) return base.concat(records);
  const map = new Map(base.map((r) => [r[k], r]));
  for (const r of records) map.set(r[k], r);
  return [...map.values()].sort(byKey(k));
}
// A big batch (the first load of the example site) is frozen where it is: copying 30,000 records
// would cost as much as the read it saves. A small batch is copied first, so the caller's own
// objects stay as they were.
const BIG_BATCH = 1000;

export class MemoryAdapter {
  constructor() {
    this.kind = 'memory';
    this.data = Object.fromEntries(STORES.map((s) => [s, new Map()]));
  }
  _s(store) {
    const s = this.data[store];
    if (!s) throw new Error(`unknown store ${store}`);
    return s;
  }
  async get(store, key) { return clone(this._s(store).get(key)); }
  async getAll(store) {
    const vals = [...this._s(store).values()].map(clone);
    const k = KEYS[store];
    // Frozen like the browser adapter's answer, so a unit test catches a caller that changes a record it read.
    if (KEPT_STORES.includes(store)) vals.forEach(deepFreeze);
    return vals.sort(byKey(k));
  }
  async put(store, record, opts = {}) {
    const s = this._s(store); const key = record[KEYS[store]];
    if (opts.after !== undefined && !sameRecord(s.get(key) ?? null, opts.after)) throw staleError(store);
    s.set(key, clone(record));
  }
  async putMany(store, records) { for (const r of records) await this.put(store, r); }
  // Read one record, change it and write it back as one step: nothing else runs in between, so two
  // callers (two tabs) cannot both read the same record and one lose the other's change (#416).
  // `change(record or null)` must not wait on anything; it returns the record to write. Not the logs.
  async update(store, key, change) {
    if (KEPT_STORES.includes(store)) throw new Error(`update is not for ${store}`);
    const next = change(clone(this._s(store).get(key)) ?? null);
    this._s(store).set(next[KEYS[store]], clone(next));
    return clone(next);
  }
  async add(store, record) { return this.addMany(store, [record]); }
  async addMany(store, records, opts = {}) {
    const s = this._s(store); const k = KEYS[store];
    if (opts.after !== undefined) {
      let best;
      for (const v of s.values()) if (best === undefined || v[k] > best[k]) best = v;
      if (!sameRecord(best ?? null, opts.after)) throw staleError(store);
    }
    const keys = new Set();
    for (const r of records) {
      if (s.has(r[k]) || keys.has(r[k])) throw constraintError(store, r[k]);
      keys.add(r[k]);
    }
    for (const r of records) s.set(r[k], clone(r));
  }
  async last(store) {
    const k = KEYS[store]; let best;
    for (const v of this._s(store).values()) if (best === undefined || v[k] > best[k]) best = v;
    return best === undefined ? null : clone(best);
  }
  async clear(store) { this._s(store).clear(); }
  async count(store) { return this._s(store).size; }
  // Built on a staging copy through the same putMany (so a write the storage refuses refuses the
  // whole replace), then swapped in at once. Nothing of the live data changes until the swap.
  async replaceAll(sets, meta = []) {
    const staged = { ...this.data, meta: new Map() };
    for (const s of Object.keys(sets)) { this._s(s); staged[s] = new Map(); }
    // This adapter in every way but where its records go.
    const stage = new Proxy(this, { get: (t, k, r) => (k === 'data' ? staged : Reflect.get(t, k, r)) });
    for (const [s, records] of Object.entries(sets)) await stage.putMany(s, records);
    if (meta.length) await stage.putMany('meta', meta);
    for (const s of Object.keys(sets)) this.data[s] = staged[s];
    for (const [k, v] of staged.meta) this.data.meta.set(k, v);
  }
  async close() {}
}

const req = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

export class IDBAdapter {
  // Another page is deleting this store (a reset of the phone, modules/data.js): let it, never hold it up.
  constructor(db) { this.kind = 'indexeddb'; this.db = db; if (db) db.onversionchange = () => db.close(); this.name = db?.name || 'ospeli'; this._kept = new Map(); this.reads = { kept: 0, storage: 0 }; }
  static open(name = 'ospeli', idb = globalThis.indexedDB) {
    return new Promise((resolve, reject) => {
      if (!idb) { reject(new Error('IndexedDB not available')); return; }
      const r = idb.open(name, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        for (const s of STORES) {
          if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: KEYS[s] });
        }
      };
      r.onsuccess = () => { const adapter = new IDBAdapter(r.result); adapter._ensureRevs().then(() => resolve(adapter), () => resolve(adapter)); };
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
  }
  _tx(store, mode) { return this.db.transaction(store, mode).objectStore(store); }
  // A device that stored data before the marks existed gets one per kept store, once.
  _ensureRevs() {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction('meta', 'readwrite');
      const meta = tx.objectStore('meta');
      for (const s of KEPT_STORES) meta.get(revId(s)).onsuccess = (e) => { if (!e.target.result) meta.put({ id: revId(s), value: newRev() }); };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
    });
  }
  // Forget what is kept: the next read comes from storage. The core calls this when another tab says it wrote.
  dropKept(store) { if (store) this._kept.delete(store); else this._kept.clear(); }
  async get(store, key) { return req(this._tx(store, 'readonly').get(key)); }
  // As MemoryAdapter.update: the read and the write in one readwrite transaction, which IndexedDB
  // runs alone among the tabs of this device that write the same store (#416).
  update(store, key, change) {
    if (KEPT_STORES.includes(store)) return Promise.reject(new Error(`update is not for ${store}`));
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(store, 'readwrite');
      const os = tx.objectStore(store);
      let next;
      os.get(key).onsuccess = (e) => { next = change(e.target.result ?? null); os.put(next); }; // a throw here aborts the transaction
      tx.oncomplete = () => resolve(next);
      tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
    });
  }
  getAll(store) {
    if (!KEPT_STORES.includes(store)) return req(this._tx(store, 'readonly').getAll());
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction([store, 'meta'], 'readonly');
      const os = tx.objectStore(store);
      let rev = null; let count = 0; let out = [];
      // Requests in one transaction are answered in order: the mark and the count are known when the last key arrives.
      tx.objectStore('meta').get(revId(store)).onsuccess = (e) => { rev = e.target.result?.value ?? null; };
      os.count().onsuccess = (e) => { count = e.target.result; };
      os.openKeyCursor(null, 'prev').onsuccess = (e) => {
        const lastKey = e.target.result ? e.target.result.key : null;
        const kept = this._kept.get(store);
        if (rev !== null && kept && kept.rev === rev && kept.records.length === count && kept.lastKey === lastKey) { this.reads.kept += 1; out = kept.records; return; }
        os.getAll().onsuccess = (all) => {
          out = all.target.result;
          out.forEach(deepFreeze);
          this.reads.storage += 1;
          if (rev !== null) this._kept.set(store, { rev, records: out, lastKey }); else this._kept.delete(store);
        };
      };
      // A fresh list each time (sorting or filtering it changes nothing for the next reader); the records in it are frozen.
      tx.oncomplete = () => resolve(out.slice());
      tx.onabort = () => reject(tx.error || new Error('read failed'));
    });
  }
  // One write transaction. For a kept store it also writes a new mark, and afterwards brings the kept
  // answer up to date when it was current just before this write (or the store was empty); if not,
  // the kept answer is dropped and the next read comes from storage. `update(list)` returns the new
  // list, or null to drop.
  _write(store, body, update) {
    return new Promise((resolve, reject) => {
      const keep = KEPT_STORES.includes(store);
      const tx = this.db.transaction(keep ? [store, 'meta'] : store, 'readwrite');
      const os = tx.objectStore(store);
      const rev = keep ? newRev() : null;
      let failed = null; let oldRev = null; let wasEmpty = false;
      if (keep) {
        tx.objectStore('meta').get(revId(store)).onsuccess = (e) => { oldRev = e.target.result?.value ?? null; };
        os.count().onsuccess = (e) => { wasEmpty = e.target.result === 0; };
      }
      // A record the storage refuses at once (a value it cannot copy, a bad key) stops the whole write:
      // nothing of the batch is stored, with or without a new mark.
      try {
        body(os, tx, (err) => { failed = failed || err; });
        if (keep) tx.objectStore('meta').put({ id: revId(store), value: rev });
      } catch (err) {
        failed = failed || err;
        try { tx.abort(); } catch { /* already finished */ }
      }
      tx.oncomplete = () => {
        if (keep) {
          const kept = this._kept.get(store);
          const base = kept && oldRev !== null && kept.rev === oldRev ? kept.records : wasEmpty ? [] : null;
          const next = base ? update(base) : null;
          if (next) this._kept.set(store, { rev, records: next, lastKey: next.length ? next[next.length - 1][KEYS[store]] : null });
          else this._kept.delete(store);
        }
        resolve();
      };
      tx.onabort = () => reject(failed || tx.error || new Error('transaction aborted'));
    });
  }
  // What goes into the kept answer for a small batch: copies made now, when the write is asked for,
  // so a caller that changes its own objects afterwards cannot change the kept answer.
  _copies(store, records) {
    return KEPT_STORES.includes(store) && records.length < BIG_BATCH ? records.map((r) => deepFreeze(copy(r))) : null;
  }
  // The stores that are not kept (meta, audit): a single put answers when its write commits, like
  // every other write here; a save that fails at commit is refused, not reported as saved (night list 2, item 4).
  async put(store, record, opts = {}) {
    if (opts.after !== undefined) {
      // The stored record is read inside this same transaction, so nothing can come between the
      // check and the write. Not the record the caller read: nothing is written (#158).
      const mine = this._copies(store, [record]);
      return this._write(store, (os, tx, fail) => {
        os.get(record[KEYS[store]]).onsuccess = (e) => {
          if (!sameRecord(e.target.result ?? null, opts.after)) { fail(staleError(store)); tx.abort(); return; }
          os.put(record);
        };
      }, (base) => mine && merged(base, mine, KEYS[store]));
    }
    if (!KEPT_STORES.includes(store)) return this._write(store, (os) => { os.put(record); }, () => null);
    await this.putMany(store, [record]);
  }
  putMany(store, records) {
    const mine = this._copies(store, records); // a big batch is not kept: the next read comes from storage
    return this._write(store, (os) => { for (const r of records) os.put(r); }, (base) => mine && merged(base, mine, KEYS[store]));
  }
  add(store, record) { return this.addMany(store, [record]); }
  addMany(store, records, opts = {}) {
    const mine = this._copies(store, records);
    return this._write(store, (os, tx, fail) => {
      const addAll = () => {
        // A duplicate key (ConstraintError) aborts the whole batch: nothing is written. One listener on
        // the transaction, where every request's error arrives, not one per record (cold-start gate:
        // the example's first store is thousands of records on a slow phone). Aborted once: the requests
        // still waiting (the store's new mark among them) then end in errors of their own, which arrive here too.
        let aborted = false;
        tx.addEventListener('error', (e) => {
          fail(e.target.error); e.preventDefault(); e.stopPropagation();
          if (!aborted) { aborted = true; tx.abort(); }
        });
        for (const r of records) os.add(r);
      };
      if (opts.after === undefined) { addAll(); return; }
      // The store's last record is read inside this same transaction, so nothing can come between
      // the check and the write. Not the record the caller built on: nothing is written.
      os.openCursor(null, 'prev').onsuccess = (e) => {
        const last = e.target.result ? e.target.result.value : null;
        if (!sameRecord(last, opts.after)) { fail(staleError(store)); tx.abort(); return; }
        addAll();
      };
    }, (base) => merged(base, mine || records.map(deepFreeze), KEYS[store])); // a big batch is frozen where it is, once stored
  }
  async last(store) {
    const r = await req(this._tx(store, 'readonly').openCursor(null, 'prev'));
    return r ? r.value : null;
  }
  async clear(store) {
    if (!KEPT_STORES.includes(store)) { await req(this._tx(store, 'readwrite').clear()); return; }
    await this._write(store, (os) => { os.clear(); }, () => []);
  }
  async count(store) { return req(this._tx(store, 'readonly').count()); }
  // One transaction over the replaced stores and meta: a failure anywhere aborts it and the old
  // data stays. The kept answers of the replaced stores are dropped; their marks are renewed.
  replaceAll(sets, meta = []) {
    return new Promise((resolve, reject) => {
      const stores = Object.keys(sets);
      const tx = this.db.transaction([...new Set([...stores, 'meta'])], 'readwrite');
      let failed = null;
      try {
        for (const s of stores) {
          const os = tx.objectStore(s);
          os.clear();
          for (const r of sets[s]) os.put(r);
          if (KEPT_STORES.includes(s)) tx.objectStore('meta').put({ id: revId(s), value: newRev() });
        }
        for (const r of meta) tx.objectStore('meta').put(r);
      } catch (err) {
        failed = err;
        try { tx.abort(); } catch { /* already finished */ }
      }
      tx.oncomplete = () => { for (const s of stores) this._kept.delete(s); resolve(); };
      tx.onabort = () => { for (const s of stores) this._kept.delete(s); reject(failed || tx.error || new Error('transaction aborted')); };
    });
  }
  async close() { this._kept.clear(); this.db.close(); }
}

// ---- Practice mode (ospeli/ospeli#343) ----
// The storage as it is, read but never written: every write of practice goes to a list in this
// page's memory only, put over the stored data for reads. Throwing the list away (leaving practice,
// closing or reloading the page) leaves the storage exactly as it was. The core swaps it in and out
// (Core.startPractice); nothing else knows it is there.
// The two logs are read as they stood when practice began, plus practice's own entries, so an entry
// written meanwhile by another tab or a site sync never meets a practice entry of the same number.
// Clear and replaceAll (import, reset) are refused: they would empty the real stores.
const LOGS = ['events', 'audit'];
export const PRACTICE_STORAGE = 'Practice is on: this is not saved. Leave practice first.';
export class PracticeAdapter {
  constructor(base) {
    this.base = base;
    this.kind = 'practice';
    this.own = new MemoryAdapter();
    this.upTo = {}; // the last number of each log when practice began
    this.baseCount = {};
  }
  static async over(base) {
    const a = new PracticeAdapter(base);
    for (const s of LOGS) { a.upTo[s] = (await base.last(s))?.seq ?? 0; a.baseCount[s] = await base.count(s); }
    return a;
  }
  _has(store, key) { return this.own._s(store).has(key); }
  async get(store, key) {
    if (this._has(store, key)) return this.own.get(store, key);
    if (LOGS.includes(store) && !(key <= this.upTo[store])) return undefined;
    return this.base.get(store, key);
  }
  async getAll(store) {
    const k = KEYS[store];
    const [base, own] = await Promise.all([this.base.getAll(store), this.own.getAll(store)]);
    if (LOGS.includes(store)) return base.filter((r) => r[k] <= this.upTo[store]).concat(own);
    return merged(base, own, k);
  }
  async last(store) {
    const own = await this.own.last(store);
    if (own) return own;
    if (LOGS.includes(store)) return this.upTo[store] ? (await this.base.get(store, this.upTo[store])) ?? null : null;
    return this.base.last(store);
  }
  async count(store) {
    if (LOGS.includes(store)) return this.baseCount[store] + this.own._s(store).size;
    return (await this.getAll(store)).length;
  }
  async put(store, record) { return this.own.put(store, record); }
  async putMany(store, records) { return this.own.putMany(store, records); }
  async add(store, record) { return this.addMany(store, [record]); }
  // As the other adapters: a key already there (stored or practised) or a stale `after` is refused.
  async addMany(store, records, opts = {}) {
    if (opts.after !== undefined && !sameRecord(await this.last(store), opts.after)) throw staleError(store);
    const k = KEYS[store];
    for (const r of records) if ((await this.get(store, r[k])) !== undefined) throw constraintError(store, r[k]);
    return this.own.addMany(store, records);
  }
  async clear() { throw new Error(PRACTICE_STORAGE); }
  async replaceAll() { throw new Error(PRACTICE_STORAGE); }
  dropKept(store) { this.base.dropKept?.(store); }
  async close() { /* the real storage stays open: practice ends, the page goes on */ }
}

// Open the best available adapter. Falls back to memory so the app still runs.
export async function openStorage(name = 'ospeli') {
  try {
    return await IDBAdapter.open(name);
  } catch {
    return new MemoryAdapter();
  }
}
