// A device connected to its site's own server (tools/ospeli-server).
// The server is the only writer. This device keeps a copy of the site's data that it can read
// but not change: screens read the copy (so they still open with no connection), and every
// change is sent to the server, which checks it, records it and sends back the new state.
// A change made with no connection is kept on this device, in its outbox, and sent when the
// connection is back, in the order it was made, with the key it was first sent with (#325).

import { CommandError, commandByName, runCommand } from './command-registry.js';

// The site-wide settings a connected device is sent. Never a key, a token or their hashes.
export const SITE_META = ['synthetic', 'generator', 'setup', 'agents', 'agent-proposals', 'agent-refusals', 'agents-cleared', 'history-replaced', 'process-maps', 'own-site'];
// 'own-site': a site's own setup made at the server window (`setup site`, ospeli/ospeli#397), so the
// device opens shaped as that setup is (core/example-site.js siteShape).
const SITE_STORES = ['entities', 'events', 'audit'];
const SYNC_STATE = 'site-sync';
// The outbox: changes not yet answered by the server, oldest first, each { key, name, input, at, syncedAt }:
// `at` is the time of the tap and `syncedAt` when this device last heard from the server before it,
// both by this device's clock; they go with the change so the site times it at the tap (#349).
// Kept with this device's own settings, so a restart of the server or of the page keeps it; a
// device that is disconnected at the server keeps nothing (wipe { all: true }).
const OUTBOX = 'site-outbox';
// When the site server last heard from each linked device: { at, tag, list: [{ label, heardAt }] }, as
// the server sends it with a sync when it differs from the tag held here (#344, "phones gone quiet" on
// Now). Labels only, never a person.
export const SITE_DEVICES = 'site-devices';
const SYNC_OWN = [SYNC_STATE, OUTBOX, SITE_DEVICES];
export const READ_ONLY = 'This device shows your site\'s information. Changes are saved on the site\'s own computer.';
// Short enough that "Not saved. " plus this fits in two lines of the app's message on a phone (issue #37).
export const OFFLINE = 'This device is not connected to your site. Try again when it is.';
const GONE = 'This device is not connected any more. Ask for a new code.';
// What a change made with no connection is told (the screens put "Not saved. " before it).
export const QUEUED = 'Waiting to send: kept on this device until the connection is back.';
// A screen's question: was this change kept in the outbox to send later (#362)?
export const isQueued = (err) => err?.code === 'offline' && err.message === QUEUED;
// Changes never kept for later (#325, lead's choice after the #86 hold): a decision on a proposal
// is a person's answer to what the site holds now, so with no connection it is refused in place.
const LIVE_ONLY = new Set(['ospeli_proposals_accept', 'ospeli_proposals_decline',
  // Beds at 2 p.m. (2 Jan 2027): a new patient needs their number on screen at once, and a late "nurse back"
  // or "cover checked" would say something about a ward that is no longer true.
  'ospeli_beds_request', 'ospeli_beds_request_cancel', 'ospeli_beds_set_nurse', 'ospeli_beds_nurse_cover_checked', 'ospeli_beds_ahead_record']);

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
    if (store !== 'meta' || records.some((r) => SITE_META.includes(r.id) || SYNC_OWN.includes(r.id))) throw new Error(READ_ONLY);
  }
  async put(store, record, opts) { this._own(store, [record]); return this.inner.put(store, record, opts); }
  async putMany(store, records) { this._own(store, records); return this.inner.putMany(store, records); }
  async add() { throw new Error(READ_ONLY); }
  async addMany() { throw new Error(READ_ONLY); }
  async clear() { throw new Error(READ_ONLY); }
  async replaceAll() { throw new Error(READ_ONLY); }

  // ---- only the sync below writes the copy ----
  async syncState() { return (await this.inner.get('meta', SYNC_STATE))?.value || null; }
  async outbox() { return (await this.inner.get('meta', OUTBOX))?.value || []; }
  async setOutbox(list) { await this.inner.put('meta', { id: OUTBOX, value: list }); }
  // Change the outbox as one step of the device's storage, so a change kept in another tab at the
  // same moment is not overwritten (#416). Answers the list as written.
  async editOutbox(change) {
    if (typeof this.inner.update !== 'function') { const list = change(await this.outbox()); await this.setOutbox(list); return list; }
    return (await this.inner.update('meta', OUTBOX, (rec) => ({ id: OUTBOX, value: change(rec?.value || []) }))).value;
  }
  // The server's list of linked devices (#344). The server sends it only when it differs from the tag
  // held here, and gives times to the minute, so a sync every few seconds does not write each time.
  async devicesTag() { const v = (await this.inner.get('meta', SITE_DEVICES))?.value; return typeof v?.tag === 'string' && /^[0-9a-f]{16}$/.test(v.tag) ? v.tag : 'none'; }
  async setDevices(answer, at) {
    if (!Array.isArray(answer?.devices)) return;
    const list = answer.devices.filter((d) => d && typeof d.label === 'string').map((d) => ({ label: d.label, heardAt: typeof d.heardAt === 'string' ? d.heardAt : null }));
    const b = answer.backup;
    const backup = b && ['on', 'off', 'lost'].includes(b.auto)
      ? { auto: b.auto, lastAt: typeof b.lastAt === 'string' && Number.isFinite(Date.parse(b.lastAt)) ? b.lastAt : null, failing: b.failing === true } : null;
    await this.inner.put('meta', { id: SITE_DEVICES, value: { at, tag: typeof answer.devicesTag === 'string' ? answer.devicesTag : null, list, backup } });
  }
  // The site's data goes. With { all: true } (the server says this device is not connected,
  // issue #109) everything goes: the device's name and role and its own settings too. A server
  // restart or a broken sync keeps the device's own settings.
  // One write: all of it goes or none of it, so a failure part way never leaves an emptied copy
  // whose sync state still says it holds the site's history (ospeli/ospeli#225, from #174).
  async wipe({ all = false } = {}) {
    const empty = Object.fromEntries(SITE_STORES.map((s) => [s, []]));
    if (all) await this.inner.replaceAll({ meta: [], ...empty });
    else await this.inner.replaceAll(empty, [...SITE_META, SYNC_STATE, SITE_DEVICES].map((id) => ({ id, value: null })));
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

// A Wi-Fi that swallows a request gives no refusal, and a browser then waits for minutes: the tap would
// hang with it and be lost if the app is closed. So a call with no answer after ANSWER_MS counts as no
// connection: a change goes to the outbox with its key, so if the server did make it, it is not made
// twice. A sync gets SYNC_MS (the server may have a whole copy to put together; no tap waits for it), and
// BODY_MS for a copy that has begun to come in whole.
const ANSWER_MS = 10 * 1000;
const SYNC_MS = 30 * 1000;
const BODY_MS = 60 * 1000;
// `work`, or a throw once `ms` have passed or `stop` is pulled. `stop` ends the request itself.
function inTime(work, ms, stop) {
  let timer;
  const late = new Promise((_, no) => {
    stop.signal.addEventListener('abort', () => no(new Error('no answer')), { once: true });
    timer = setTimeout(() => stop.abort(), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

// The link to the server. `fetch` and `base` can be swapped in tests.
export class SiteLink {
  constructor({ mirror, base = '../api/v1', fetch = (...a) => globalThis.fetch(...a), clock = () => new Date(), answerMs = ANSWER_MS, syncMs = SYNC_MS, bodyMs = BODY_MS }) {
    Object.assign(this, { mirror, base, fetch, clock, answerMs, syncMs, bodyMs });
    this.core = null;
    this.connected = false;
    this.listeners = new Set();
    this.pulling = null;
    this.lastAt = null; // when this device last heard from the server
    // A change that was sent and never answered: { sig, key, kept, madeBefore }. `kept`: it went to the
    // outbox; `madeBefore`: the outbox sent it again and the server said it had made it already.
    this.unsure = null;
    this.waiting = 0; // changes in the outbox (#325)
    this.boxEdits = Promise.resolve(); // outbox edits, one after another
    this.flushing = null;
  }
  onState(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _set(connected, reason = null, extra = {}) {
    if (this.connected === connected && !reason) return;
    this.connected = connected;
    for (const fn of this.listeners) { try { fn({ connected, reason, ...extra }); } catch { /* a view error must not stop the link */ } }
  }

  // ---- the outbox (#325) ----
  // Every edit reads, changes and writes the stored list in one step of the device's storage, so two
  // at once cannot lose one, from this page or from another tab of the same device (#416).
  _editBox(change) {
    const run = this.boxEdits.then(async () => {
      const list = await this.mirror.editOutbox(change);
      if (list.length !== this.waiting) { this.waiting = list.length; this._set(this.connected, 'waiting'); }
    });
    this.boxEdits = run.catch(() => {});
    return run;
  }
  // How many changes are waiting, read from the device (on opening the page).
  async countWaiting() { await this.boxEdits; this.waiting = (await this.mirror.outbox()).length; return this.waiting; }
  // What waits, for a screen to show in place (#362): { name, input, at } each, oldest first. No key.
  async queued() { await this.boxEdits; return (await this.mirror.outbox()).map(({ name, input, at }) => ({ name, input, at })); }
  // Send what waits, oldest first, one at a time, each with its own key, so a change the server
  // already made (its answer was lost) is answered from the server's memory, not made again.
  // Stops at the first that gets no answer, so none overtakes an older one. Answers whether the
  // outbox is now empty; throws GONE when the device was disconnected at the server (the outbox
  // goes with everything else). One send at a time: a second call waits for the first.
  _flush() {
    if (!this.flushing) this.flushing = this._flushNow().finally(() => { this.flushing = null; });
    return this.flushing;
  }
  async _flushNow() {
    let sent = 0;
    for (;;) {
      await this.boxEdits;
      const [c] = await this.mirror.outbox();
      // Once what waited is sent, the copy is brought up to date at once, so a screen that showed a
      // change as waiting shows it made, never the state before it in between (#362).
      // That sync settles no lost answer: a change left unsure keeps its key until a sync of its own (#192).
      if (!c) { if (sent) await this._pull({ settle: false }).catch(() => false); return true; }
      // With the time of the tap and this device's time now, so the site can time the change at the
      // tap and correct for a clock that is off (#349). Headers, not the body: the key's body is the same.
      const times = c.at ? { 'Ospeli-Tapped-At': c.at, 'Ospeli-Sent-At': this.clock().toISOString(), ...(c.syncedAt ? { 'Ospeli-Synced-At': c.syncedAt } : {}) } : {};
      const r = await this._call(`/commands/${encodeURIComponent(c.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': c.key, ...times }, body: JSON.stringify({ input: c.input }) });
      // No answer, too many calls, or the server could not finish: keep it and try at the next sync.
      if (r.status === 0 || r.status === 429 || r.status >= 500) { if (r.status === 0) this._set(false); return false; }
      if (r.status === 401) { await this.mirror.wipe({ all: true }); this.waiting = 0; this._set(false, 'needs-code'); throw new CommandError('forbidden', GONE); }
      await this._editBox((list) => list.filter((x) => x.key !== c.key));
      if (r.replayed && this.unsure?.key === c.key) this.unsure.madeBefore = true;
      sent += 1;
      this._set(true);
      // Turned down when it arrived (the bed was taken meanwhile, say): out of the outbox, and the
      // page tells the person, as it would have at the time.
      if (!r.ok) this._set(true, 'not-sent', { name: c.name, message: r.body.error?.message || 'Not saved.' });
    }
  }
  // { ok, status, body }; status 0 means the server could not be reached at all.
  async _call(path, init, ms = this.answerMs, bodyMs = ms) {
    let res; const stop = new AbortController();
    if (path.startsWith('/sync')) this.syncing = stop;
    try { res = await inTime(this.fetch(`${this.base}${path}`, { credentials: 'same-origin', cache: 'no-store', signal: stop.signal, ...init }), ms, stop); } catch { return { ok: false, status: 0, body: null }; }
    let body = null;
    try { body = await inTime(res.json(), bodyMs, stop); } catch { /* not JSON: treated as a failed call */ }
    // An answer that is not this server's (a sign-in page of some Wi-Fi, a cached page) counts as no connection.
    if (!body || typeof body !== 'object' || typeof body.ok !== 'boolean') return { ok: false, status: 0, body: null };
    return { ok: res.ok && body.ok, status: res.status, body, replayed: res.headers?.get?.('Idempotent-Replay') === 'true' };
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
  // Then send what waits in the outbox: after the sync, so a change the sync finds saved after
  // all is taken out and not sent again. The next sync brings what was sent into the copy.
  pull() {
    if (!this.pulling) this.pulling = this._pull().then(async (ok) => (ok ? this._flush().then(() => ok, () => false) : ok)).finally(() => { this.pulling = null; });
    return this.pulling;
  }
  // The browser says this device lost its network. A sync on its way may then hang, so it is dropped and
  // the site asked again at once: refused, the page says "Not connected"; answered (the site's own Wi-Fi
  // with no internet), the device stays connected. A change on its way is left to its own wait.
  async recheck() {
    const hung = this.pulling;
    if (hung) { this.syncing?.abort(); await hung.catch(() => false); }
    return this.pull();
  }
  // After a change: a sync that began before the change may not hold it, so wait for that one
  // to end and then ask again.
  async pullAfterChange() {
    if (this.pulling) await this.pulling.catch(() => false);
    return this.pull();
  }
  async _pull({ settle = true } = {}) {
    // A change left unsure before this sync began is settled by it: once the copy is up to date
    // the person can see whether that change was made, so the same change tapped after this is a
    // new change with a new key, not a retry the server answers from memory (26 Nov, after #109).
    // A change that failed while this sync was already on its way stays unsure.
    const unsureBefore = settle ? this.unsure : null;
    for (let round = 0; round < 2; round += 1) {
      const st = await this.mirror.syncState();
      // After a lost answer the sync also asks whether that change was carried out (#192 point 3).
      const ask = unsureBefore ? [`unsure=${encodeURIComponent(unsureBefore.key)}`] : [];
      const parts = [...(st ? [`epoch=${encodeURIComponent(st.epoch)}`, `rev=${st.rev}`, `events=${st.events}`, `audit=${st.audit}`] : []), ...ask, `devices=${await this.mirror.devicesTag()}`];
      const q = parts.length ? `?${parts.join('&')}` : '';
      const r = await this._call(`/sync${q}`, {}, this.syncMs, this.bodyMs);
      if (r.status === 401) { await this.mirror.wipe({ all: true }); this._set(false, 'needs-code'); return false; }
      if (!r.ok) { this._set(false); return false; }
      await this.mirror.setDevices(r.body, this.clock().toISOString());
      const changed = await this.mirror.apply(r.body, this.clock().toISOString());
      if (changed === 'again') continue;
      this.lastAt = this.clock().toISOString();
      const settled = unsureBefore && this.unsure === unsureBefore;
      if (settled) this.unsure = null;
      this._set(true);
      // The server remembers that change: it was saved, and the page can say so in place of
      // "Not saved ... Try again", so the person does not make it a second time (#192 point 3).
      if (settled && r.body.unsure === 'saved') {
        await this._editBox((list) => list.filter((x) => x.key !== unsureBefore.key)); // made: not sent again
        this._set(true, 'saved-after-all');
      }
      if (changed && this.core) await this.core.reloaded(changed);
      return true;
    }
    return false;
  }
  // Run a command as the person using this device. A read runs on the copy. A change goes to
  // the server; with no connection it waits in the outbox (#325) and the screen is told QUEUED.
  // In practice mode (ospeli/ospeli#343) a change runs on this device only, on the core's practice
  // storage: it is never sent and never enters the outbox. `opts` carries the screens' door (#64).
  async run(name, input, role, opts = {}) {
    const cmd = commandByName(name);
    if (cmd?.kind === 'read') return runCommand(this.core, name, input, { type: 'human', role });
    if (this.core?.practice) return runCommand(this.core, name, input, { type: 'human', role }, opts);
    // The time of the tap, and when this device last heard from the site before it (kept on the device: a
    // page reopened offline still knows). Taken now: giving up on an answer takes a while (#349).
    const at = this.clock().toISOString();
    const heard = this.lastAt || (await this.mirror.syncState())?.at || null; // read now, not after the wait (lead read)
    const body = JSON.stringify({ input: input ?? {} });
    const sig = `${name}|${body}`;
    // Older changes still waiting go first; if they cannot go, this one waits behind them.
    const flushed = await this._flush();
    // Each change carries a key (issue #109). A change that got no answer may or may not have
    // reached the server; when the person tries the same change again it goes with the same key,
    // and the server answers with what it did the first time instead of doing it twice. That holds
    // when the person was told "Not saved. Try again", or when the connection is back and the
    // outbox just found the server had made that change already (its answer was lost): the tap is
    // the person trying again. Otherwise a change kept in the outbox was told it is kept, so the
    // same tap again is a second change (a second box used) with a key of its own (#416).
    const u = this.unsure?.sig === sig ? this.unsure : null;
    const key = u && (!u.kept || (flushed && u.madeBefore)) ? u.key : [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    // Kept for later: added to the outbox once (a retry with the same key is the same change).
    const hold = async () => {
      if (LIVE_ONLY.has(cmd?.name || name)) throw new CommandError('offline', OFFLINE);
      const syncedAt = heard;
      await this._editBox((list) => (list.some((x) => x.key === key) ? list : [...list, { key, name: cmd?.name || name, input: input ?? {}, at, ...(syncedAt ? { syncedAt } : {}) }]));
      if (this.unsure?.key === key) this.unsure.kept = true; // the outbox sends it again with its key
      throw new CommandError('offline', QUEUED);
    };
    if (!flushed) return hold();
    // A tap that waited behind older changes (and the sync after them) can go out well after it was made:
    // then it carries its tap time, as the outbox does, so the site times it at the tap (#505).
    const sentAt = this.clock().toISOString();
    const late = Date.parse(sentAt) - Date.parse(at) > this.answerMs;
    const times = late ? { 'Ospeli-Tapped-At': at, 'Ospeli-Sent-At': sentAt, ...(heard ? { 'Ospeli-Synced-At': heard } : {}) } : {};
    const r = await this._call(`/commands/${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, ...times }, body });
    if (r.status === 0) { this.unsure = { sig, key }; this._set(false); return hold(); }
    this.unsure = null;
    if (r.status === 401) { await this.mirror.wipe({ all: true }); this._set(false, 'needs-code'); throw new CommandError('forbidden', GONE); }
    if (!r.ok) {
      await this.pullAfterChange(); // the refusal may mean this device's copy was behind
      throw new CommandError(r.body.error?.code || 'error', r.body.error?.message || 'Not saved.', r.body.error?.detail ?? null);
    }
    await this.pullAfterChange();
    return r.body.result;
  }
}

// A phone on its own (ospeli/ospeli#438, #443; the January pilot's option B): the site's own set-up
// and no link to a site server, so what is tapped here stays here until a weekly file carries it.
// The same reading as modules/clinics/logic.js isOwnSite and the monthly report's link test (a unit
// test holds the two together); kept here so any module's screen can ask without importing another module.
export async function phoneOnItsOwn(ctx) {
  if (!ctx || ctx.site || ctx.storage === 'site') return false;
  const meta = (k) => Promise.resolve(ctx.core?.getMeta?.(k, null)).catch(() => null);
  const [generator, ownSite] = await Promise.all([meta('generator'), meta('own-site')]);
  return generator?.example === 'own' || Boolean(ownSite);
}
