// A device connected to its site's own server (tools/ospeli-server).
// The server is the only writer. This device keeps a copy of the site's data that it can read
// but not change: screens read the copy (so they still open with no connection), and every
// change is sent to the server, which checks it, records it and sends back the new state.
// A change made with no connection is refused, not kept for later (a first version).

import { CommandError, commandByName, runCommand } from './commands.js';

// The site-wide settings a connected device is sent. Never a key, a token or their hashes.
export const SITE_META = ['synthetic', 'generator', 'setup', 'agents', 'agent-proposals', 'agent-refusals', 'agents-cleared', 'history-replaced', 'process-maps'];
const SITE_STORES = ['entities', 'events', 'audit'];
const SYNC_STATE = 'site-sync';
export const READ_ONLY = 'This device shows your site\'s information. Changes are saved on the site\'s own computer.';
// Short enough that "Not saved. " plus this fits in two lines of the app's message on a phone (issue #37).
export const OFFLINE = 'This device is not connected to your site. Try again when it is.';

// The copy on this device. The core reads through it; the core cannot write the site's data
// through it. Settings of this device alone (for example the ward it opens on) are kept here.
export class MirrorAdapter {
  constructor(inner) { this.inner = inner; this.kind = 'site-copy'; }
  get(store, key) { return this.inner.get(store, key); }
  getAll(store) { return this.inner.getAll(store); }
  last(store) { return this.inner.last(store); }
  count(store) { return this.inner.count(store); }
  close() { return this.inner.close(); }
  _own(store, records) {
    if (store !== 'meta' || records.some((r) => SITE_META.includes(r.id) || r.id === SYNC_STATE)) throw new Error(READ_ONLY);
  }
  async put(store, record) { this._own(store, [record]); return this.inner.put(store, record); }
  async putMany(store, records) { this._own(store, records); return this.inner.putMany(store, records); }
  async add() { throw new Error(READ_ONLY); }
  async addMany() { throw new Error(READ_ONLY); }
  async clear() { throw new Error(READ_ONLY); }
  async replaceAll() { throw new Error(READ_ONLY); }

  // ---- only the sync below writes the copy ----
  async syncState() { return (await this.inner.get('meta', SYNC_STATE))?.value || null; }
  // The site's data goes. With { all: true } (the server says this device is not connected,
  // issue #109) everything goes: the device's name and role and its own settings too. A server
  // restart or a broken sync keeps the device's own settings.
  // One write: all of it goes or none of it, so a failure part way never leaves an emptied copy
  // whose sync state still says it holds the site's history (ospeli/ospeli#225, from #174).
  async wipe({ all = false } = {}) {
    const empty = Object.fromEntries(SITE_STORES.map((s) => [s, []]));
    if (all) await this.inner.replaceAll({ meta: [], ...empty });
    else await this.inner.replaceAll(empty, [...SITE_META, SYNC_STATE].map((id) => ({ id, value: null })));
  }
  async _carriesOn(answer, state) {
    const run = (list, after) => Array.isArray(list) && list.every((x, i) => x && x.seq === after + i + 1);
    if (!run(answer.events, state.events) || !run(answer.audit, state.audit)) return false;
    if (typeof answer.rev === 'number' && typeof state.rev === 'number' && answer.rev < state.rev) return false;
    if (answer.audit.length && state.audit > 0) {
      const last = await this.inner.last('audit');
      if (!last || answer.audit[0].prev !== last.hash) return false;
    }
    for (let i = 1; i < answer.audit.length; i += 1) if (answer.audit[i].prev !== answer.audit[i - 1].hash) return false;
    return true;
  }
  // Apply one answer from GET /api/v1/sync. Returns what changed: null, 'events' or 'reset'.
  async apply(answer, at) {
    const state = await this.syncState();
    if (answer.unchanged) return null;
    const full = answer.full || !state || state.epoch !== answer.epoch;
    if (full) {
      // A different history on the server (it restarted, or its data was replaced). An answer
      // that is not a full one cannot be put on top of the old copy: ask again from nothing.
      if (!answer.full) { await this.wipe(); return 'again'; }
      // The old copy is swapped for the new one in one write: a failure part way leaves the old
      // copy whole, never half old and half new (ospeli/ospeli#225, from #174).
      const lastSeq = (list) => list.reduce((n, r) => Math.max(n, r.seq), 0);
      await this.inner.replaceAll({ entities: answer.entities, events: answer.events, audit: answer.audit }, [
        ...SITE_META.map((id) => ({ id, value: answer.meta?.[id] ?? null })),
        { id: SYNC_STATE, value: { epoch: answer.epoch, rev: answer.rev, events: lastSeq(answer.events), audit: lastSeq(answer.audit), at } },
      ]);
      return 'reset';
    } else if (!(await this._carriesOn(answer, state))) {
      // An answer that is not a full one must carry on exactly where this copy ends: the next
      // event, the next audit entry, linked to the last one held. An older answer sent again,
      // or one changed on the way, would otherwise overwrite history this device already has
      // (security sweep, 17 Nov). The copy is dropped and asked for again from nothing.
      await this.wipe();
      return 'again';
    }
    await this.inner.putMany('entities', answer.entities);
    await this.inner.putMany('events', answer.events);
    await this.inner.putMany('audit', answer.audit);
    await this.inner.putMany('meta', SITE_META.map((id) => ({ id, value: answer.meta?.[id] ?? null })));
    const lastOf = async (s) => (await this.inner.last(s))?.seq || 0;
    await this.inner.put('meta', { id: SYNC_STATE, value: { epoch: answer.epoch, rev: answer.rev, events: await lastOf('events'), audit: await lastOf('audit'), at } });
    return 'events';
  }
}

// The link to the server. `fetch` and `base` can be swapped in tests.
export class SiteLink {
  constructor({ mirror, base = '../api/v1', fetch = (...a) => globalThis.fetch(...a), clock = () => new Date() }) {
    Object.assign(this, { mirror, base, fetch, clock });
    this.core = null;
    this.connected = false;
    this.listeners = new Set();
    this.pulling = null;
    this.lastAt = null; // when this device last heard from the server
    this.unsure = null; // a change that was sent and never answered: { sig, key }
  }
  onState(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _set(connected, reason = null) {
    if (this.connected === connected && !reason) return;
    this.connected = connected;
    for (const fn of this.listeners) { try { fn({ connected, reason }); } catch { /* a view error must not stop the link */ } }
  }
  // { ok, status, body }; status 0 means the server could not be reached at all.
  async _call(path, init) {
    let res;
    try { res = await this.fetch(`${this.base}${path}`, { credentials: 'same-origin', cache: 'no-store', ...init }); } catch { return { ok: false, status: 0, body: null }; }
    let body = null;
    try { body = await res.json(); } catch { /* not JSON: treated as a failed call */ }
    // An answer that is not this server's (a sign-in page of some Wi-Fi, a cached page) counts as no connection.
    if (!body || typeof body !== 'object' || typeof body.ok !== 'boolean') return { ok: false, status: 0, body: null };
    return { ok: res.ok && body.ok, status: res.status, body };
  }
  // Who this device is to the server: { device } , { needsCode: true } or { offline: true }.
  async session() {
    const r = await this._call('/session');
    if (r.ok) { this._set(true); return { device: r.body.device, site: r.body.site }; }
    if (r.status === 401) { this._set(false, 'needs-code'); return { needsCode: true }; }
    this._set(false);
    return { offline: true };
  }
  async connect(code) {
    const r = await this._call('/devices/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
    if (r.ok) { this._set(true); return { device: r.body.device }; }
    if (r.status === 0) return { error: 'This device cannot reach Ospeli on your site right now. Check the Wi-Fi and try again.' };
    return { error: r.body.error?.message || 'That did not work. Try again.', code: r.body.error?.code };
  }
  // Fetch what changed and put it in the copy. One at a time; a second call waits for the first.
  pull() {
    if (!this.pulling) this.pulling = this._pull().finally(() => { this.pulling = null; });
    return this.pulling;
  }
  // After a change: a sync that began before the change may not hold it, so wait for that one
  // to end and then ask again.
  async pullAfterChange() {
    if (this.pulling) await this.pulling.catch(() => false);
    return this.pull();
  }
  async _pull() {
    // A change left unsure before this sync began is settled by it: once the copy is up to date
    // the person can see whether that change was made, so the same change tapped after this is a
    // new change with a new key, not a retry the server answers from memory (26 Nov, after #109).
    // A change that failed while this sync was already on its way stays unsure.
    const unsureBefore = this.unsure;
    for (let round = 0; round < 2; round += 1) {
      const st = await this.mirror.syncState();
      // After a lost answer the sync also asks whether that change was carried out (#192 point 3).
      const ask = unsureBefore ? [`unsure=${encodeURIComponent(unsureBefore.key)}`] : [];
      const parts = [...(st ? [`epoch=${encodeURIComponent(st.epoch)}`, `rev=${st.rev}`, `events=${st.events}`, `audit=${st.audit}`] : []), ...ask];
      const q = parts.length ? `?${parts.join('&')}` : '';
      const r = await this._call(`/sync${q}`);
      if (r.status === 401) { await this.mirror.wipe({ all: true }); this._set(false, 'needs-code'); return false; }
      if (!r.ok) { this._set(false); return false; }
      const changed = await this.mirror.apply(r.body, this.clock().toISOString());
      if (changed === 'again') continue;
      this.lastAt = this.clock().toISOString();
      const settled = unsureBefore && this.unsure === unsureBefore;
      if (settled) this.unsure = null;
      this._set(true);
      // The server remembers that change: it was saved, and the page can say so in place of
      // "Not saved ... Try again", so the person does not make it a second time (#192 point 3).
      if (settled && r.body.unsure === 'saved') this._set(true, 'saved-after-all');
      if (changed && this.core) await this.core.reloaded(changed);
      return true;
    }
    return false;
  }
  // Run a command as the person using this device. A read runs on the copy. A change goes to
  // the server; with no connection it is refused and nothing is kept for later.
  async run(name, input, role) {
    const cmd = commandByName(name);
    if (cmd?.kind === 'read') return runCommand(this.core, name, input, { type: 'human', role });
    // Each change carries a key (issue #109). A change that got no answer may or may not have
    // reached the server; when the person tries the same change again it goes with the same key,
    // and the server answers with what it did the first time instead of doing it twice.
    const body = JSON.stringify({ input: input ?? {} });
    const sig = `${name}|${body}`;
    const key = this.unsure?.sig === sig ? this.unsure.key : [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const r = await this._call(`/commands/${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body });
    if (r.status === 0) { this.unsure = { sig, key }; this._set(false); throw new CommandError('offline', OFFLINE); }
    this.unsure = null;
    if (r.status === 401) { await this.mirror.wipe({ all: true }); this._set(false, 'needs-code'); throw new CommandError('forbidden', 'This device is not connected any more. Ask for a new code.'); }
    if (!r.ok) {
      await this.pullAfterChange(); // the refusal may mean this device's copy was behind
      throw new CommandError(r.body.error?.code || 'error', r.body.error?.message || 'Not saved.', r.body.error?.detail ?? null);
    }
    await this.pullAfterChange();
    return r.body.result;
  }
}
