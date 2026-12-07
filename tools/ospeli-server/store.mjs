// Storage for the site server: one SQLite file on the site's own computer, through Node's
// built-in SQLite (no packages to install). Same small API as the browser's adapters
// (web/app/core/db.js), so the core does not know which one it runs on.
//
// One process owns the file (exclusive lock): a second server on the same file is refused,
// because the core keeps the tail of the audit chain in memory and two writers would fork it.
// Every write goes to disk first, then to an in-memory copy that reads are served from.
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, unlinkSync } from 'node:fs';

const KEYS = { entities: 'id', events: 'seq', audit: 'seq', meta: 'id' };
const STORES = Object.keys(KEYS);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const constraintError = (store, key) => Object.assign(new Error(`${store}: key ${key} already exists`), { name: 'ConstraintError' });

export class StoreInUseError extends Error {}

export class SqliteAdapter {
  constructor(db, file) {
    this.kind = 'sqlite';
    this.file = file;
    this.db = db;
    this.data = Object.fromEntries(STORES.map((s) => [s, new Map()]));
    // onWrite(stores): called after a write has been committed and copied into memory, with the
    // names of the stores it changed (and, for put and add, the records written). The site server uses it to keep the record of the trail's
    // newest entry beside the data file (ospeli/ospeli#73).
    this.onWrite = null;
    // alongside(stores): meta records to write in the same BEGIN ... COMMIT as a put or add to those
    // stores, or nothing. The site server uses it to keep a device change's key tag with the change
    // itself, so a restart cannot keep the one without the other (ospeli/ospeli#416).
    this.alongside = null;
  }
  _alongside(store, metaStmt) {
    const extra = (this.alongside?.([store]) || []).filter((r) => r && typeof r.id === 'string');
    return { extra, write: () => { for (const r of extra) metaStmt().run(r.id, JSON.stringify(r)); }, keep: () => { for (const r of extra) this.data.meta.set(r.id, clone(r)); } };
  }
  _wrote(stores, added = null) { try { this.onWrite?.(stores, added); } catch { /* the write itself is done */ } }

  static open(file) {
    let db;
    try {
      db = new DatabaseSync(file);
      db.exec('PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL;');
      db.exec('BEGIN IMMEDIATE; COMMIT;'); // takes the exclusive lock now, or fails if another process has it
    } catch (err) {
      try { db?.close(); } catch { /* nothing to close */ }
      if (/locked|busy/i.test(String(err?.message))) throw new StoreInUseError(file);
      throw err;
    }
    const a = new SqliteAdapter(db, file);
    for (const s of STORES) {
      db.exec(`CREATE TABLE IF NOT EXISTS ${s} (k ${KEYS[s] === 'seq' ? 'INTEGER' : 'TEXT'} PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID`);
      for (const row of db.prepare(`SELECT k, v FROM ${s}`).all()) a.data[s].set(row.k, JSON.parse(row.v));
    }
    return a;
  }

  _s(store) {
    const s = this.data[store];
    if (!s) throw new Error(`unknown store ${store}`);
    return s;
  }
  _tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { fn(); this.db.exec('COMMIT'); } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }

  async get(store, key) { return clone(this._s(store).get(key)); }
  async getAll(store) {
    const k = KEYS[store];
    return [...this._s(store).values()].map(clone).sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0));
  }
  async put(store, record) { return this.putMany(store, [record]); }
  async putMany(store, records) {
    const s = this._s(store); const k = KEYS[store];
    const stmt = this.db.prepare(`INSERT INTO ${store} (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`);
    const also = this._alongside(store, () => this.db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v'));
    this._tx(() => { for (const r of records) stmt.run(r[k], JSON.stringify(r)); also.write(); });
    for (const r of records) s.set(r[k], clone(r));
    also.keep();
    this._wrote(also.extra.length && store !== 'meta' ? [store, 'meta'] : [store], records);
  }
  async add(store, record) { return this.addMany(store, [record]); }
  // All or nothing; a key that already exists is refused (log entries are added, never overwritten, through this door).
  // With { after }, also refused when the store's last record is not the one the caller built on
  // (null for an empty store); same rule as the browser's adapters (ospeli/ospeli#174).
  async addMany(store, records, opts = {}) {
    const s = this._s(store); const k = KEYS[store];
    if (opts.after !== undefined) {
      let best;
      for (const v of s.values()) if (best === undefined || v[k] > best[k]) best = v;
      const same = best === undefined || opts.after == null ? best === undefined && opts.after == null : JSON.stringify(best) === JSON.stringify(opts.after);
      if (!same) throw Object.assign(new Error(`${store}: the last record is not the one this write was built on`), { name: 'ConstraintError' });
    }
    const seen = new Set();
    for (const r of records) {
      if (s.has(r[k]) || seen.has(r[k])) throw constraintError(store, r[k]);
      seen.add(r[k]);
    }
    const stmt = this.db.prepare(`INSERT INTO ${store} (k, v) VALUES (?, ?)`);
    const also = this._alongside(store, () => this.db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v'));
    this._tx(() => { for (const r of records) stmt.run(r[k], JSON.stringify(r)); also.write(); });
    for (const r of records) s.set(r[k], clone(r));
    also.keep();
    this._wrote(also.extra.length && store !== 'meta' ? [store, 'meta'] : [store], records);
  }
  async last(store) {
    const k = KEYS[store]; let best;
    for (const v of this._s(store).values()) if (best === undefined || v[k] > best[k]) best = v;
    return best === undefined ? null : clone(best);
  }
  async clear(store) { this._s(store); this.db.exec(`DELETE FROM ${store}`); this.data[store].clear(); this._wrote([store]); }
  async count(store) { return this._s(store).size; }
  // Empty the stores named in `sets`, fill them and put the `meta` records in one BEGIN ... COMMIT:
  // all of it or none (ospeli/ospeli#174). The in-memory copy changes only after the commit.
  async replaceAll(sets, meta = []) {
    const stores = Object.keys(sets);
    for (const s of stores) this._s(s);
    const metaStmt = this.db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v');
    this._tx(() => {
      for (const s of stores) {
        this.db.exec(`DELETE FROM ${s}`);
        const stmt = this.db.prepare(`INSERT INTO ${s} (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`);
        for (const r of sets[s]) stmt.run(r[KEYS[s]], JSON.stringify(r));
      }
      for (const r of meta) metaStmt.run(r.id, JSON.stringify(r));
    });
    for (const s of stores) this.data[s] = new Map(sets[s].map((r) => [r[KEYS[s]], clone(r)]));
    for (const r of meta) this.data.meta.set(r.id, clone(r));
    this._wrote(meta.length ? [...stores, 'meta'] : stores);
  }
  // A complete copy of the data file, safe to take while the server runs.
  // The file is made first, empty, new and readable by this account only, and the copy is written
  // into it. Before 23 Nov SQLite made the file itself, readable by other accounts until the whole
  // copy was on disk, and wrote into a file or through a link that was already there.
  backupTo(path) {
    writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
    try { this.db.prepare('VACUUM INTO ?').run(path); } catch (err) { try { unlinkSync(path); } catch { /* nothing to remove */ } throw err; }
  }
  async close() { this.db.close(); }
}
