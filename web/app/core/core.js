// The Ospeli core: hospital model, event log (no update or delete command), audit log with chained check codes,
// JSON export and import. Modules are thin views over this object.

import { MemoryAdapter, deepFreeze } from './db.js';
import { ENTITY_TYPES, validateEntity, validateEvent, roleById } from './model.js';
import { makeEntry, verifyChain } from './audit.js';
import { isIsoTime } from './schema.js';
import { upgradeExport } from './migrate.js';
import { personalDetailIn, personNameIn, thingNameReadsAsPerson } from './processmap.js';

export const EXPORT_FORMAT = 'ospeli-export';

// Rule 1: this build holds synthetic data only. Keys that look like they carry a person's
// identity are refused on import, wherever they appear (issue #5). An entity's own `name`
// (a ward, a bed) is allowed; a person-name key such as patientName is not.
const IDENTIFIER_KEY = /(name|surname|nhs|mrn|dob|birth|address|postcode|zip|phone|mobile|email|staff|employee|ssn|passport|nationalid|insurance|medicare)/;
const ENTITY_OWN_KEYS = new Set(['id', 'type', 'name', 'parentId', 'version', 'updatedAt']);

export function findIdentifierFields(data) {
  const hits = [];
  const walk = (v, path, ownKeys = null) => {
    if (hits.length >= 10 || v == null || typeof v !== 'object') return;
    for (const [k, val] of Object.entries(v)) {
      const norm = k.toLowerCase().replace(/[^a-z]/g, '');
      if (!(ownKeys && ownKeys.has(k)) && IDENTIFIER_KEY.test(norm)) hits.push(`${path}.${k}`);
      walk(val, `${path}.${k}`);
    }
  };
  (data.entities || []).forEach((e, i) => walk(e, `entities[${i}]`, ENTITY_OWN_KEYS));
  (data.events || []).forEach((e, i) => walk(e?.data, `events[${i}].data`));
  return hits;
}
// The values are read too (issue #19): a neutral key such as note, title, label or an entity's
// own name can still carry a person. Every string value in the entities and in the events' data
// goes through the same check as process-map free text (a titled name, a phone, record or ID
// number, an email address, a date of birth); an entity's name is also refused when it reads as a
// person's name. For a place or an asset (issue #94) words that say what or where it is are set
// aside first, so "Day Surgery", "Blood Bank" and "Water Cooler" pass and "Jane Placeholder" does
// not; see thingNameReadsAsPerson in processmap.js. A time stamp is skipped by its shape, never by its key: a key that sounds like
// an id or a time (kind, end, seenAt) can still carry a person. Only hashes are skipped by key.
// An event's subject is read too. A list cannot catch every name: an untitled name inside a
// sentence passes. The answer names the place, never the value.
const HASH_KEY = /^(prev|hash)$/;
const PLACE_OR_ASSET = new Set(['site', 'building', 'department', 'ward', 'bed', 'asset', 'store']);
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
const fieldNameCarriesDetail = (k) => !!(personalDetailIn(k) || personNameIn(k));
export function findIdentifierValues(data) {
  const hits = [];
  const check = (val, path, entityName) => {
    if (ISO_TIME.test(val)) return;
    const nameRule = entityName === 'thing' ? thingNameReadsAsPerson(val) : entityName && personNameIn(val, { roleField: true });
    if (personalDetailIn(val) || personNameIn(val) || nameRule) hits.push(path);
  };
  const walk = (v, path, top = false) => {
    if (hits.length >= 10 || v == null) return;
    if (typeof v === 'string') return;
    if (typeof v !== 'object') return;
    for (const [k, val] of Object.entries(v)) {
      if (hits.length >= 10) return;
      // A field's name is text from the file like any value, so it is read too; the answer gives
      // where it is, never the name itself (deep pass, 23 Nov).
      if (!Array.isArray(v) && fieldNameCarriesDetail(k)) { hits.push(`${path} (a field name)`); continue; }
      const here = Array.isArray(v) ? `${path}[${k}]` : `${path}.${k}`;
      if (typeof val === 'string') { if (Array.isArray(v) || !HASH_KEY.test(k)) check(val, here, k === 'name' && top); }
      // A phone or record number written as a number, not as text, is the same number.
      else if (typeof val === 'number') { if (Number.isFinite(val) && personalDetailIn(String(val))) hits.push(here); }
      else walk(val, here);
    }
  };
  (data.entities || []).forEach((e, i) => walk(e, `entities[${i}]`, PLACE_OR_ASSET.has(e?.type) ? 'thing' : true));
  (data.events || []).forEach((e, i) => {
    if (hits.length < 10 && typeof e?.subject === 'string') check(e.subject, `events[${i}].subject`);
    walk(e?.data, `events[${i}].data`);
  });
  return hits;
}
export const EXPORT_VERSION = 1;
const EVENT_KEYS = new Set(['seq', 'type', 'subject', 'actorRole', 'at', 'recordedAt', 'data']);
const AUDIT_KEYS = new Set(['seq', 'at', 'actorRole', 'actorType', 'agent', 'via', 'device', 'action', 'target', 'detail', 'prev', 'hash']);

const checkActor = (actorRole) => {
  if (actorRole !== 'system' && !roleById(actorRole)) throw new Error(`unknown actor role ${actorRole}`);
};

export class Core {
  constructor(adapter, clock) {
    this.db = adapter;
    this.channel = null;
    this.clock = clock;
    this.queue = Promise.resolve();
    this.listeners = new Set();
    this.lastEvent = null;
    this.lastAudit = null;
    this._history = null; // the event log while it comes in after the first screen (beginHistory)
  }

  // ---- the event log in two parts (first open on a cheap phone, swarm 4 Dec) ----
  // Now is drawn before the event log is read (an opened device) or before the example hospital's
  // events are made (a first visit); the log comes in after. Until then a reader of the log waits
  // for all of it (and starts it, if nobody has): no count is ever made from part of the log.
  // `loader` brings the log in once. `stored: true`: the storage already holds the whole log (an
  // opened device), so it can be counted and written to at once. Otherwise (a first visit) the
  // loader hands the whole log over with _historyBuilt as soon as it is made, readers get that
  // list, and writes of events, exports, imports and resets wait until the storage holds it all.
  beginHistory(loader, { stored = false } = {}) {
    const h = { loader, started: null, list: null, complete: false, isStored: stored };
    h.ready = new Promise((resolve) => { h.resolveReady = resolve; });
    h.stored = stored ? Promise.resolve() : new Promise((resolve) => { h.resolveStored = resolve; });
    this._history = h;
  }
  get historyComplete() { return !this._history || this._history.complete; }
  // Start bringing the log in (once). Resolves when it can be read.
  startHistory() {
    const h = this._history;
    if (!h) return Promise.resolve();
    if (!h.started) {
      h.started = Promise.resolve().then(() => h.loader()).then(() => this._historyBuilt(null), (err) => {
        // A loader that failed leaves the storage as it was: readers read it, as before parts.
        console.error(err);
        this._historyStoredNow();
        h.complete = true; h.resolveReady(); throw err;
      });
      h.started.catch(() => {});
    }
    return h.ready;
  }
  historyReady() { return this._history ? this.startHistory() : Promise.resolve(); }
  historyStored() { return this._history ? this._history.stored : Promise.resolve(); }
  // The whole log is known (list: the records as made, while the storage is still being filled).
  _historyBuilt(list) {
    const h = this._history;
    if (!h || h.complete) return;
    if (list) h.list = list;
    h.complete = true;
    h.resolveReady();
    if (h.isStored) this._history = null;
    this._emitLocal('history', { complete: true });
  }
  _historyStoredNow() {
    const h = this._history;
    if (!h) return;
    h.isStored = true; h.list = null;
    h.resolveStored?.();
    if (h.complete) this._history = null;
  }
  // Every read of the whole event log comes through here.
  async _allEvents() {
    const h = this._history;
    if (h) {
      await this.startHistory();
      if (h.list && !h.isStored) return h.list.slice();
    }
    return this.db.getAll('events');
  }
  // A write of events (or anything that replaces them) waits until the storage holds the whole log.
  async _afterStored() { if (this._history && !this._history.isStored) await this._history.stored; }

  // Store a long list of new events a part at a time, each part its own write in the write queue,
  // so a trail entry (a department chosen, a role) is not held up for the whole list. The list is
  // numbered and handed to readers first (onBuilt), so counts never wait for the storage. One trail
  // entry for the list, as appendEvents. Only for the example hospital on a first visit: nothing
  // else writes events until it is stored (_afterStored).
  async appendEventsInParts(list, actorRole, note = 'bulk events', { chunk = 1000, onBuilt = null, pause = () => new Promise((r) => setTimeout(r, 0)) } = {}) {
    checkActor(actorRole);
    const recs = await this._serial(async () => {
      let seq = this.lastEvent ? this.lastEvent.seq : 0;
      const all = list.map((ev) => this._eventRecord(ev, seq++));
      all.forEach(deepFreeze); // read by every page meanwhile, so nobody may change one (as the storage's own answer)
      return all;
    });
    this._historyBuilt(recs);
    if (onBuilt) onBuilt(recs);
    for (let i = 0; i < recs.length; i += chunk) {
      const part = recs.slice(i, i + chunk);
      await this._serial(async () => {
        await this.db.addMany('events', part, { after: this.lastEvent ?? null });
        this.lastEvent = part[part.length - 1];
      });
      if (i + chunk < recs.length) await pause();
    }
    await this._serial(() => this._audit(actorRole, 'events.loaded', null, { count: recs.length, note }));
    this._historyStoredNow();
    this._emit('events', { count: recs.length });
    return recs.length;
  }

  static async open({ adapter = new MemoryAdapter(), clock = () => new Date() } = {}) {
    const core = new Core(adapter, clock);
    await core._loadTails();
    core._listenToOtherTabs();
    return core;
  }

  // Other tabs on this device share the same IndexedDB. When one writes, the others re-read
  // the log and redraw, so nobody acts on a stale board (issue #9).
  _listenToOtherTabs() {
    if (this.db.kind !== 'indexeddb' || typeof BroadcastChannel !== 'function') return;
    this.channel = new BroadcastChannel('ospeli');
    this.channel.onmessage = async (msg) => {
      this.db.dropKept?.(); // another tab wrote: read from storage again (the read check would see it too)
      // Another tab is replacing the data (import or reset): hold this tab's writes until it says
      // it has finished, so none is built on the history being replaced (ospeli/ospeli#174).
      if (msg?.data?.kind === 'replacing') { this._hold(); return; }
      this._release?.();
      await this._serial(() => this._loadTails());
      this._emitLocal('events', { from: 'another tab' });
    };
  }
  _hold() {
    if (this._release) return;
    let done;
    const held = new Promise((resolve) => { done = resolve; });
    const timer = setTimeout(() => this._release?.(), 30000); // the other tab was closed part-way
    this._release = () => { clearTimeout(timer); this._release = null; done(); };
    this._serial(() => held);
  }
  _post(kind) { try { this.channel?.postMessage({ kind }); } catch { /* another tab will catch up on reload */ } }
  // Replace the three stores and put the meta records in one storage write, telling other tabs
  // before it starts and after it ends (whether it worked or not). Then read the tails again.
  async _replace(sets, meta) {
    this._post('replacing');
    try { await this.db.replaceAll(sets, meta); } catch (err) { this._post('replace-failed'); throw err; }
    await this._loadTails();
  }

  async _loadTails() {
    this.lastEvent = await this.db.last('events');
    this.lastAudit = await this.db.last('audit');
  }

  // Append to a log without ever overwriting an entry. Another tab on the same device may
  // have written since we last looked: the storage refuses the duplicate key, we re-read
  // the tail and build the record(s) again on top of it (issue #2).
  // The storage is also told which record these were built on, and refuses them in the same write
  // if that is no longer its last record: after an import or reset in another tab the old numbers
  // are free, so the key alone would let an entry built on the replaced history in (#174).
  async _appendLog(store, tailKey, build) {
    for (let attempt = 0; ; attempt++) {
      const tail = this[tailKey] ?? null;
      const recs = await build(tail);
      try {
        await this.db.addMany(store, recs, { after: tail });
        if (recs.length) this[tailKey] = recs[recs.length - 1];
        return recs;
      } catch (err) {
        if (err?.name !== 'ConstraintError' || attempt >= 20) throw err;
        this[tailKey] = await this.db.last(store);
      }
    }
  }

  // The storage was filled from outside the core (a device showing its site server's data, see
  // core/site.js): read the tails again and tell the views.
  reloaded(kind = 'events', detail = null) {
    return this._serial(async () => { await this._loadTails(); this._emitLocal(kind, detail); });
  }

  now() { return this.clock().toISOString(); }

  // Writes run one at a time so sequence numbers and the hash chain stay consistent.
  _serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emitLocal(kind, detail) { for (const fn of this.listeners) { try { fn({ kind, detail }); } catch { /* a view error must not break the core */ } } }
  _emit(kind, detail) {
    this._emitLocal(kind, detail);
    this._post(kind);
  }

  async _audit(actor, action, target, detail, at = this.now()) {
    const who = typeof actor === 'string' ? { role: actor } : { ...actor };
    if (who.type !== 'agent') who.type = who.role === 'system' ? 'system' : 'human';
    const [entry] = await this._appendLog('audit', 'lastAudit', async (tail) => [await makeEntry(tail, {
      at, actorRole: who.role, actorType: who.type, agent: who.agent, via: who.via, device: who.device, action, target, detail,
    })]);
    return entry;
  }

  // ---- hospital model ----
  async _checkParent(e, pending) {
    if (e.parentId == null) {
      if (ENTITY_TYPES[e.type].parents.length) {
        throw new Error(`${e.type} ${e.id} needs a parent (${ENTITY_TYPES[e.type].parents.join(' or ')})`);
      }
      return;
    }
    const parent = pending?.get(e.parentId) || await this.db.get('entities', e.parentId);
    if (!parent) throw new Error(`${e.id}: parent ${e.parentId} not found`);
    if (!ENTITY_TYPES[e.type].parents.includes(parent.type)) {
      throw new Error(`${e.id}: a ${e.type} cannot sit under a ${parent.type}`);
    }
  }

  putEntity(entity, actorRole) {
    return this._serial(async () => {
      checkActor(actorRole);
      const errs = validateEntity(entity);
      if (errs.length) throw new Error(`invalid entity: ${errs.join('; ')}`);
      await this._checkParent(entity);
      const old = await this.db.get('entities', entity.id);
      if (old && old.type !== entity.type) throw new Error(`${entity.id} is a ${old.type}; type cannot change`);
      const rec = { ...entity, version: old ? old.version + 1 : 1, updatedAt: this.now() };
      await this.db.put('entities', rec);
      await this._audit(actorRole, old ? 'entity.updated' : 'entity.created', rec.id, { type: rec.type, version: rec.version });
      this._emit('entity', rec);
      return rec;
    });
  }

  // Bulk load (used by the synthetic generator). One audit entry for the batch.
  putEntities(entities, actorRole, note = 'bulk load') {
    return this._serial(async () => {
      checkActor(actorRole);
      const pending = new Map(entities.map((e) => [e.id, e]));
      if (pending.size !== entities.length) throw new Error('duplicate ids in batch');
      for (const e of entities) {
        const errs = validateEntity(e);
        if (errs.length) throw new Error(`invalid entity ${e?.id}: ${errs.join('; ')}`);
        await this._checkParent(e, pending);
      }
      const at = this.now();
      // One read of the places, not one per entity (first open on a cheap phone, swarm 4 Dec).
      const stored = new Map((await this.db.getAll('entities')).map((e) => [e.id, e]));
      const recs = [];
      for (const e of entities) {
        const old = stored.get(e.id);
        recs.push({ ...e, version: old ? old.version + 1 : 1, updatedAt: at });
      }
      await this.db.putMany('entities', recs);
      await this._audit(actorRole, 'entities.loaded', null, { count: recs.length, note }, at);
      this._emit('entities', { count: recs.length });
      return recs.length;
    });
  }

  getEntity(id) { return this.db.get('entities', id); }
  async listEntities(type) {
    const all = await this.db.getAll('entities');
    return type ? all.filter((e) => e.type === type) : all;
  }
  async children(parentId, type) {
    return (await this.listEntities(type)).filter((e) => e.parentId === parentId);
  }

  // ---- event log (the core has no update or delete for events; import and reset replace it, issue #71) ----
  _eventRecord(ev, prevSeq) {
    const errs = validateEvent(ev);
    if (errs.length) throw new Error(`invalid event: ${errs.join('; ')}`);
    return {
      seq: prevSeq + 1,
      type: ev.type,
      subject: ev.subject,
      actorRole: ev.actorRole,
      at: ev.at ? new Date(ev.at).toISOString() : this.now(),
      recordedAt: this.now(),
      data: ev.data ?? null,
    };
  }

  async appendEvent(ev) {
    await this._afterStored();
    return this._serial(async () => {
      const [rec] = await this._appendLog('events', 'lastEvent',
        async (tail) => [this._eventRecord(ev, tail ? tail.seq : 0)]);
      this._emit('event', rec);
      return rec;
    });
  }

  async appendEvents(list, actorRole, note = 'bulk events') {
    await this._afterStored();
    return this._serial(async () => {
      checkActor(actorRole);
      const recs = await this._appendLog('events', 'lastEvent', async (tail) => {
        let seq = tail ? tail.seq : 0;
        return list.map((ev) => this._eventRecord(ev, seq++));
      });
      await this._audit(actorRole, 'events.loaded', null, { count: recs.length, note });
      this._emit('events', { count: recs.length });
      return recs.length;
    });
  }

  // Append events only if they still make sense against the log as it is *now* (re-read from
  // storage, so writes from another tab count). `build(events)` returns the events to append
  // or throws to refuse. If another tab writes in between, it runs again on the fresh log.
  async appendChecked(build) {
    await this._afterStored();
    return this._serial(async () => {
      const recs = await this._appendLog('events', 'lastEvent', async (tail) => {
        const fresh = await this.db.getAll('events');
        const list = await build(fresh);
        let seq = Math.max(tail ? tail.seq : 0, fresh.length ? fresh[fresh.length - 1].seq : 0);
        return list.map((ev) => this._eventRecord(ev, seq++));
      });
      for (const rec of recs) this._emit('event', rec);
      return recs;
    });
  }

  async events({ type, subject, since, until } = {}) {
    const all = await this._allEvents();
    const types = type == null ? null : new Set([].concat(type));
    return all.filter((e) => (!types || types.has(e.type))
      && (subject == null || e.subject === subject)
      && (since == null || e.at >= since)
      && (until == null || e.at < until));
  }

  async eventCount() {
    const h = this._history;
    if (h && !h.isStored) { await this.startHistory(); if (h.list && !h.isStored) return h.list.length; }
    return this.db.count('events');
  }

  // ---- audit log ----
  record(actorRole, action, target = null, detail = null) {
    return this._serial(async () => {
      checkActor(actorRole);
      const entry = await this._audit(actorRole, action, target, detail);
      this._emit('audit', entry);
      return entry;
    });
  }
  // Audit an action by a human or an agent: { type: 'human'|'agent', role, agent? }.
  recordAs(actor, action, target = null, detail = null) {
    return this._serial(async () => {
      checkActor(actor.role);
      const entry = await this._audit(actor, action, target, detail);
      this._emit('audit', entry);
      return entry;
    });
  }

  // An agent's proposed change: recorded and queued for a person; nothing else changes.
  // `extra` carries what the person will need to check it later (ward, the state the agent saw).
  propose(actor, command, input, extra = {}) {
    return this._serial(async () => {
      checkActor(actor.role);
      const list = await this.getMeta('agent-proposals', []) || [];
      const proposal = {
        id: `prop-${String(list.length + 1).padStart(4, '0')}`, command, input, agent: actor.agent, role: actor.role,
        at: this.now(), status: 'pending', ...extra,
      };
      await this.setMeta('agent-proposals', [...list, proposal]);
      await this._audit(actor, 'agent.proposed', proposal.id, { command, input });
      this._emit('proposals', proposal);
      return proposal;
    });
  }
  async proposals() { return (await this.getMeta('agent-proposals', [])) || []; }

  // A person accepted, declined or found a proposal out of date (issue #17). Only a pending
  // proposal can be decided, once; the audit entry links the proposal id.
  // A proposal being accepted is first claimed ('accepting', not audited) so a second tap or tab
  // cannot run it twice; the claim then becomes 'accepted' or 'expired'.
  decideProposal(id, actor, { status, reason = null, events = [], result = null, command = null }) {
    return this._serial(async () => {
      checkActor(actor.role);
      const list = (await this.getMeta('agent-proposals', [])) || [];
      const i = list.findIndex((p) => p.id === id);
      if (i < 0) throw Object.assign(new Error(`No proposal ${id}.`), { code: 'not-found' });
      const from = list[i].status;
      // A claim whose accept did not finish goes back to 'pending' (#127); nothing else does.
      if (!(from === 'pending' ? status !== 'pending' : from === 'accepting' && status !== 'accepting')) throw Object.assign(new Error(`Proposal ${id} is already ${list[i].status}.`), { code: 'conflict' });
      const { decidedAt: _a, decidedByRole: _r, reason: _w, events: _e, result: _x, ...asked } = list[i];
      // `command`: the command's current name, when the proposal was queued under an older one.
      const decided = status === 'pending' ? { ...asked, status } : { ...list[i], ...(command ? { command } : {}), status, decidedAt: this.now(), decidedByRole: actor.role, reason, events, result };
      const next = [...list]; next[i] = decided;
      await this.setMeta('agent-proposals', next);
      if (status !== 'accepting') await this._audit(actor, `agent.proposal-${status}`, id, { command: decided.command, agent: decided.agent, reason, events });
      this._emit('proposals', decided);
      return decided;
    });
  }

  auditLog() { return this.db.getAll('audit'); }
  async verifyAudit() { return verifyChain(await this.db.getAll('audit')); }
  // What the Data page and the server console may say about the trail (issue #79): the self-check
  // result, how many entries it covered, and whether the history on this device was replaced by a
  // reset, a fresh copy or an import. A replaced or empty trail is never shown as a clean state.
  async auditCheck() {
    const log = await this.db.getAll('audit');
    const res = await verifyChain(log);
    return { ...res, entries: log.length, replaced: await this.getMeta('history-replaced', null) };
  }

  // ---- settings (not audited: device preferences such as the chosen role) ----
  async getMeta(id, fallback = null) { const r = await this.db.get('meta', id); return r ? r.value : fallback; }
  async setMeta(id, value) { await this.db.put('meta', { id, value }); }
  // Read-modify-write a setting inside the write queue, so two quick writes never lose one.
  updateMeta(id, fn, fallback = null) {
    return this._serial(async () => {
      const r = await this.db.get('meta', id);
      const next = await fn(r ? r.value : fallback);
      await this.db.put('meta', { id, value: next });
      this._emit('meta', { id });
      return next;
    });
  }

  // ---- export and import ----
  async exportData() {
    await this.historyReady();
    await this._afterStored();
    return {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: this.now(),
      // Same reading as kit.js isSynthetic (issue #178): only a device that marks its data synthetic
      // writes the mark the import gate checks.
      synthetic: (await this.getMeta('synthetic', false)) === true,
      entities: await this.db.getAll('entities'),
      events: await this.db.getAll('events'),
      audit: await this.db.getAll('audit'),
    };
  }

  // Checks everything before touching storage; a bad file changes nothing.
  async validateImport(data) {
    const errs = [];
    if (!data || data.format !== EXPORT_FORMAT) return ['not an Ospeli export file'];
    // An older known version is brought up to this one first, step by step (core/migrate.js, #226);
    // a newer or unknown one is refused in plain words. The checks below read the upgraded copy.
    const up = upgradeExport(data, EXPORT_VERSION);
    if (up.error) return [up.error];
    data = up.data;
    if (data.synthetic !== true) return ['This build accepts synthetic data only, and this file is not marked synthetic.'];
    for (const k of ['entities', 'events', 'audit']) if (!Array.isArray(data[k])) errs.push(`${k} must be a list`);
    if (errs.length) return errs;
    // Every entry is an object, and an event's data is an object or nothing. Checked first, so a
    // null in a list gets a plain answer (it used to stop the check with the engine's own words),
    // and so nothing sits where the personal-detail checks below do not read: a sentence as the
    // whole of an event's data was never read (deep pass, 23 Nov).
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    for (const k of ['entities', 'events', 'audit']) if (!data[k].every(isObj)) errs.push(`${k}: every entry must be an object`);
    if (!errs.length && !data.events.every((ev) => ev.data == null || isObj(ev.data))) errs.push('events: the data of an event must be an object or empty');
    if (errs.length) return errs;
    const ids = findIdentifierFields(data);
    if (ids.length) return [`This file has fields that look like personal details (${ids.slice(0, 3).join(', ')}). This build accepts synthetic data only.`];
    const vals = findIdentifierValues(data);
    if (vals.length) return [`This file has text that looks like personal details (a name with a title, a phone, record or ID number, an email address or a date) at ${vals.slice(0, 3).join(', ')}. This build accepts synthetic data only.`];
    const byId = new Map();
    for (const e of data.entities) {
      const v = validateEntity(e);
      if (v.length) { errs.push(`entity ${e?.id}: ${v.join('; ')}`); continue; }
      if (byId.has(e.id)) errs.push(`duplicate entity ${e.id}`);
      byId.set(e.id, e);
    }
    for (const e of data.entities) {
      if (e.parentId != null) {
        const p = byId.get(e.parentId);
        if (!p) errs.push(`entity ${e.id}: parent ${e.parentId} missing`);
        else if (!ENTITY_TYPES[e.type]?.parents.includes(p.type)) errs.push(`entity ${e.id}: bad parent type ${p.type}`);
      }
    }
    data.events.forEach((ev, i) => {
      const v = validateEvent(ev);
      if (v.length) errs.push(`event ${ev?.seq ?? i}: ${v.join('; ')}`);
      if (ev.seq !== i + 1) errs.push(`event ${i + 1}: sequence broken`);
      // Both times are time stamps and nothing else. `at` only had to be something a date could
      // be read from, so a sentence with a name and a birth date passed, and an empty one stopped
      // eleven lists after the import; `recordedAt` was not looked at at all (deep pass, 23 Nov).
      if (!isIsoTime(ev.at) || !isIsoTime(ev.recordedAt)) errs.push(`event ${i + 1}: at and recordedAt must be time stamps`);
      // Only the fields Ospeli writes. Any other field would be stored as it is and never read
      // by the personal-detail checks, which look at subject and data (security sweep, 17 Nov).
      // The answer gives the place, never the field's name or value.
      if (ev && typeof ev === 'object' && Object.keys(ev).some((k) => !EVENT_KEYS.has(k))) errs.push(`event ${i + 1}: has a field Ospeli does not write`);
    });
    // The same for the audit entries: a field outside the check code is not covered by it, so
    // it could carry anything and the self-check would still pass.
    data.audit.forEach((e, i) => {
      if (!e || typeof e !== 'object' || Object.keys(e).some((k) => !AUDIT_KEYS.has(k))) errs.push(`audit entry ${i + 1}: has a field Ospeli does not write`);
    });
    if (data.exportedAt != null && !(typeof data.exportedAt === 'string' && ISO_TIME.test(data.exportedAt) && !Number.isNaN(Date.parse(data.exportedAt)))) errs.push('exportedAt must be a time stamp');
    const chain = await verifyChain(data.audit);
    if (!chain.ok) errs.push(`audit trail broken at entry ${chain.at}: ${chain.reason}`);
    return errs.slice(0, 20);
  }

  async importData(data, actorRole) {
    await this._afterStored();
    return this._serial(async () => {
      checkActor(actorRole);
      const errs = await this.validateImport(data);
      if (errs.length) throw new Error(`import refused: ${errs.join('; ')}`);
      const { data: file, from } = upgradeExport(data, EXPORT_VERSION); // the same object at this version
      data = file;
      const was = await this._agentAccessInUse();
      // All or nothing (ospeli/ospeli#174): the old data stays if any part of this write fails.
      await this._replace({ entities: data.entities, events: data.events, audit: data.audit }, [
        { id: 'synthetic', value: true },
        // The replaced data's seed and end time do not describe the new data (issue #178).
        { id: 'generator', value: null },
        { id: 'history-replaced', value: { at: this.now(), by: 'import' } },
      ]);
      await this._clearAgentAccess(actorRole, 'import', was);
      await this._audit(actorRole, 'data.imported', null, {
        entities: data.entities.length, events: data.events.length, exportedAt: data.exportedAt ?? null,
        ...(from !== EXPORT_VERSION ? { upgradedFrom: from } : {}),
        checks: { markedSynthetic: true, identifierFields: 0, identifierValues: 0 },
      });
      this._emit('reset', null);
      return { entities: data.entities.length, events: data.events.length };
    });
  }

  // Agent access never carries over to a replaced data set (issue #51): off by default means a
  // reset, a fresh copy or an import starts with the dial at Off, no ward switched on, an empty
  // agent list and no waiting proposals. If anything was on, the new trail says so in one entry.
  async _agentAccessInUse() {
    const a = await this.getMeta('agents', null);
    const wards = Object.values(a?.wards || {}).filter((v) => v === true).length;
    const agents = Array.isArray(a?.registered) ? a.registered.length : 0;
    const pendingProposals = ((await this.getMeta('agent-proposals', [])) || []).filter((p) => p.status === 'pending').length;
    if (a?.allowed !== true && !wards && !agents && !pendingProposals) return null;
    return { dial: a?.allowed === true ? 'advise' : 'off', wards, agents, pendingProposals };
  }
  agentAccessInUse() { return this._agentAccessInUse(); }
  async _clearAgentAccess(actorRole, by, was) {
    for (const id of ['agents', 'agent-refusals', 'agent-proposals']) await this.db.put('meta', { id, value: null });
    if (!was) return;
    // The notice outlives a later reset (which wipes the trail) until a person switches agents on again.
    await this.db.put('meta', { id: 'agents-cleared', value: { at: this.now(), by, byRole: actorRole } });
    await this._audit(actorRole, 'agents.access-cleared', null, { by, was });
  }

  // Wipe everything on this device (used by "Reset device data" and "Load a fresh copy").
  async reset(actorRole = 'system') {
    await this._afterStored();
    return this._serial(async () => {
      checkActor(actorRole);
      const was = await this._agentAccessInUse();
      const hadHistory = (await this.db.getAll('audit')).length > 0;
      // Nothing is loaded now, so nothing is claimed about it (issue #5 badge, issue #7). Walks go too:
      // their timings must not stay on the phone after a reset, pointing at maps that are gone.
      const meta = ['synthetic', 'generator', 'process-maps', 'process-walks'].map((id) => ({ id, value: null }));
      // An earlier trail was wiped: say so from now on (issue #79). A first setup that never
      // wrote an entry has no history to replace.
      if (hadHistory) meta.push({ id: 'history-replaced', value: { at: this.now(), by: 'reset' } });
      // One write, all or nothing, like import (ospeli/ospeli#174).
      await this._replace({ entities: [], events: [], audit: [] }, meta);
      await this._clearAgentAccess(actorRole, 'reset', was);
      this._emit('reset', null);
    });
  }
}
