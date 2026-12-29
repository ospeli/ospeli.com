// The Ospeli core: hospital model, event log (no update or delete command), audit log with chained check codes,
// JSON export and import. Modules are thin views over this object.

import { MemoryAdapter, PracticeAdapter, deepFreeze } from './db.js';
import { ENTITY_TYPES, validateEntity, validateEvent, roleById } from './model.js';
import { makeEntry, verifyChain, canonical, sha256 } from './audit.js';
import { isIsoTime } from './schema.js';
import { upgradeExport, UPGRADE_STEPS } from './migrate.js';
import { personalDetailIn, personNameIn, thingNameReadsAsPerson } from './processmap.js';
import { CommandError, checkTypedText } from './kit.js';

export const EXPORT_FORMAT = 'ospeli-export';
// Said when export, import or reset is asked for in practice mode (ospeli/ospeli#343).
export const PRACTICE_REFUSED = 'Practice is on: export, import and reset wait until you leave practice.';
// A browser's storage error is never shown raw (night list 2 item 3): its message can be long, technical
// or in another language. A full phone is told apart; anything else is said by the error's name only, and
// only when that name is a plain word. The whole error goes to the console.
export function storageRefusal(err) {
  console.error('Ospeli: this phone could not save.', err);
  const name = typeof err?.name === 'string' && /^[A-Za-z_]{1,40}$/.test(err.name) ? err.name : 'Error';
  return { full: name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED', name };
}
// The same, as a sentence after a part's own "Not added" words.
export const couldNotSave = (err) => { const r = storageRefusal(err); return r.full ? 'This phone is full.' : `This phone could not save (${r.name}).`; };

// Rule 1: this build holds synthetic data only. Keys that look like they carry a person's
// identity are refused on import, wherever they appear (issue #5). An entity's own `name`
// (a ward, a bed) is allowed; a person-name key such as patientName is not.
const IDENTIFIER_KEY = /(name|surname|nhs|mrn|dob|birth|address|postcode|zip|phone|mobile|email|staff|employee|ssn|passport|nationalid|insurance|medicare)/;
const ENTITY_OWN_KEYS = new Set(['id', 'type', 'name', 'parentId', 'version', 'updatedAt']);
// A clinic place of a site's own set-up (P23, own-setup.js ownEntities) keeps its clinics' typed names
// under serviceNames (#406: its backup is read here). That one key, on a department only; the keys
// inside it are still read by this check, and every name in it by the value check below.
const DEPARTMENT_OWN_KEYS = new Set([...ENTITY_OWN_KEYS, 'serviceNames']);

// The shared roster object (core/rosters.js) writes these keys at any depth of a roster.* event's
// data: a staff role id and a count of the staff pool, never a person. They are exact names, so
// staffName or staffId in the same event is still refused (adversarial pass, swarm 4 Dec).
const ROSTER_OWN_KEYS = new Set(['staffRole', 'staffPool']);

export function findIdentifierFields(data) {
  const hits = [];
  const walk = (v, path, ownKeys = null, deepKeys = null) => {
    if (hits.length >= 10 || v == null || typeof v !== 'object') return;
    for (const [k, val] of Object.entries(v)) {
      const norm = k.toLowerCase().replace(/[^a-z]/g, '');
      if (!(ownKeys && ownKeys.has(k)) && !(deepKeys && deepKeys.has(k)) && IDENTIFIER_KEY.test(norm)) hits.push(`${path}.${k}`);
      walk(val, `${path}.${k}`, null, deepKeys);
    }
  };
  (data.entities || []).forEach((e, i) => walk(e, `entities[${i}]`, e?.type === 'department' ? DEPARTMENT_OWN_KEYS : ENTITY_OWN_KEYS));
  (data.events || []).forEach((e, i) => walk(e?.data, `events[${i}].data`, null, typeof e?.type === 'string' && e.type.startsWith('roster.') ? ROSTER_OWN_KEYS : null));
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
const EVENTS_CHECK_SHAPE = /^[0-9a-f]{64}$/;
const AUDIT_TEXT_KEYS = ['at', 'actorRole', 'actorType', 'agent', 'via', 'device', 'action', 'target'];
const PLACE_OR_ASSET = new Set(['site', 'building', 'department', 'ward', 'bed', 'asset', 'store']);
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
const fieldNameCarriesDetail = (k) => !!(personalDetailIn(k) || personNameIn(k));
// `places` (#478): the site's own names that a person answered at set-up are "a place, not a person"
// (own-setup.js ownSayPlace, kept with the set-up). Only those names, and only inside a place's name,
// are let past the plain two-or-three-capitalised-words rule; a title, a number or a date is still refused.
export const placeAnswerKey = (name) => String(name).trim().replace(/\s+/g, ' ').toLowerCase();
export function findIdentifierValues(data, { places = null } = {}) {
  const hits = [];
  // The set-up's own place names carry the site's name ("Blue Kite Clinic building"), so an answered name
  // is set aside inside a place's name and what is left is judged by the same rule.
  const answered = (Array.isArray(places) ? places : []).filter((x) => typeof x === 'string' && x.trim())
    .map((x) => placeAnswerKey(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));
  const setAside = answered.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${answered.join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  const check = (val, path, entityName) => {
    if (ISO_TIME.test(val)) return;
    const nameRule = entityName === 'thing' ? thingNameReadsAsPerson(setAside ? val.replace(setAside, ' ') : val) : entityName && personNameIn(val, { roleField: true });
    if (personalDetailIn(val) || personNameIn(val) || nameRule) hits.push(path);
  };
  // `names`: every text under this key is a typed name of a thing (a department's serviceNames, its
  // clinics' names from a site's own set-up, #406), so each is read by the place-name rule too.
  const walk = (v, path, top = false, names = false) => {
    if (hits.length >= 10 || v == null) return;
    if (typeof v === 'string') return;
    if (typeof v !== 'object') return;
    for (const [k, val] of Object.entries(v)) {
      if (hits.length >= 10) return;
      // A field's name is text from the file like any value, so it is read too; the answer gives
      // where it is, never the name itself (deep pass, 23 Nov).
      if (!Array.isArray(v) && fieldNameCarriesDetail(k)) { hits.push(`${path} (a field name)`); continue; }
      const here = Array.isArray(v) ? `${path}[${k}]` : `${path}.${k}`;
      if (typeof val === 'string') { if (Array.isArray(v) || !HASH_KEY.test(k)) check(val, here, names || (k === 'name' && top)); }
      // A phone or record number written as a number, not as text, is the same number.
      else if (typeof val === 'number') { if (Number.isFinite(val) && personalDetailIn(String(val))) hits.push(here); }
      else walk(val, here, false, names || (top === 'thing' && k === 'serviceNames' ? 'thing' : false));
    }
  };
  (data.entities || []).forEach((e, i) => walk(e, `entities[${i}]`, PLACE_OR_ASSET.has(e?.type) ? 'thing' : true));
  (data.events || []).forEach((e, i) => {
    if (hits.length < 10 && typeof e?.subject === 'string') check(e.subject, `events[${i}].subject`);
    walk(e?.data, `events[${i}].data`);
  });
  // The audit entries are text from the file like the rest, and their check codes hold no secret
  // (anyone can work them out again), so a name or a number written into an entry's target or detail
  // passed the self-check and was stored (security read, 10 Dec). Every text in an entry is read; only
  // the check codes are set aside, by key, and a time stamp by its shape.
  (data.audit || []).forEach((e, i) => {
    if (hits.length >= 10 || !e || typeof e !== 'object') return;
    for (const k of AUDIT_TEXT_KEYS) if (hits.length < 10 && typeof e[k] === 'string') check(e[k], `audit[${i}].${k}`);
    if (typeof e.detail === 'string') check(e.detail, `audit[${i}].detail`);
    else if (typeof e.detail === 'number') { if (Number.isFinite(e.detail) && personalDetailIn(String(e.detail))) hits.push(`audit[${i}].detail`); }
    else {
      // An export entry's check code for the events (#283) is a hash, set aside by its key and its exact shape together.
      const d = e.detail;
      const plain = d && !Array.isArray(d) && typeof d.eventsCheck === 'string' && EVENTS_CHECK_SHAPE.test(d.eventsCheck) ? Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'eventsCheck')) : d;
      walk(plain, `audit[${i}].detail`);
    }
  });
  return hits;
}
// Why an agent proposes something, and what made the proposal (ospeli/ospeli#81 point 1). A person
// deciding sees both on the card; without them "people decide" means approving what they cannot
// assess, and after an incident nobody could say which rule or model version asked.
// `reason`: short plain text from the agent, checked like any typed text (no personal detail, no
// name). It is kept with the proposal as `why` (the proposal's own `reason` is the person's reason
// for declining or the reason it expired) and is never written into the audit trail.
// `source`: what produced it. Every value is bounded; a key not listed here is refused.
export const REASON_REQUIRED = false;
export const PROPOSAL_REASON_MAX = 280;
export const SOURCE_KINDS = ['rule', 'model', 'script', 'person-forwarded'];
const SOURCE_TEXT = /^[A-Za-z0-9][A-Za-z0-9._:+-]*$/;
export const SOURCE_FIELDS = {
  ruleId: { max: 64, words: 'the rule\'s id, for example free-longest-v2' },
  model: { max: 80, words: 'the model\'s name, for example bed-ranker' },
  version: { max: 40, words: 'the version, for example 2026.11.3' },
  agentName: { max: 60, words: 'the software\'s own name, for example night-helper' },
};
export const REASON_EXAMPLE = '"reason": "Bed has been free longest", "source": { "kind": "rule", "ruleId": "free-longest", "version": "3" }';
const whyError = (message, why) => new CommandError('invalid-input', message, { why });
// Returns { why, source } to keep with the proposal ({} when nothing was sent and nothing is
// required), or throws a CommandError whose detail.why says which part was wrong.
export function checkProposalWhy({ reason, source, notAName } = {}, { required = false } = {}) {
  const out = {};
  if (reason == null) {
    if (required) throw whyError(`An agent's proposal needs a reason: say in a short sentence why a person should accept it, for example ${REASON_EXAMPLE}. The person deciding sees it. Nothing was queued.`, 'no-reason');
  } else {
    if (typeof reason !== 'string' || !reason.trim()) throw whyError('reason must be a short sentence saying why, and cannot be empty. Nothing was queued.', 'reason');
    const text = reason.trim().replace(/\s+/g, ' ');
    if (text.length > PROPOSAL_REASON_MAX) throw whyError(`reason is ${text.length} characters; the most is ${PROPOSAL_REASON_MAX}. Say why in one short sentence. Nothing was queued.`, 'reason');
    if (/[\u0000-\u001f\u007f<>]/.test(text)) throw whyError('reason must be plain text: no control characters and no < or >. Nothing was queued.', 'reason');
    try {
      checkTypedText({ reason: text, notAName: notAName === true }, ['reason'], { advice: 'Say why the change helps the work (a bed, a queue, a fault); never who. Ospeli holds no personal details. Nothing was queued.' });
    } catch (err) {
      if (err.detail?.confirm === 'notAName') throw new CommandError('invalid-input', `reason may hold a person's name ("${err.detail.looksLike}"). Say why without naming anyone. If it is not a name, send it again with "reasonNotAName": true. Nothing was queued.`, { ...err.detail, field: 'reason', why: 'reason' });
      throw whyError(err.message, 'personal-detail');
    }
    out.why = text;
  }
  if (source != null) {
    if (typeof source !== 'object' || Array.isArray(source)) throw whyError(`source must be an object, for example { "kind": "model", "model": "bed-ranker", "version": "1.2" }. Nothing was queued.`, 'source');
    const unknown = Object.keys(source).filter((k) => k !== 'kind' && !Object.hasOwn(SOURCE_FIELDS, k));
    if (unknown.length) throw whyError(`source may hold only kind, ${Object.keys(SOURCE_FIELDS).join(', ')}; ${unknown.length > 1 ? 'these are' : 'this is'} not known: ${unknown.map((k) => String(k).slice(0, 30)).join(', ')}. Nothing was queued.`, 'source');
    if (!SOURCE_KINDS.includes(source.kind)) throw whyError(`source.kind must be one of ${SOURCE_KINDS.join(', ')}. Nothing was queued.`, 'source');
    const kept = { kind: source.kind };
    for (const [k, f] of Object.entries(SOURCE_FIELDS)) {
      if (source[k] == null) continue;
      const v = source[k];
      if (typeof v !== 'string' || v.length > f.max || !SOURCE_TEXT.test(v)) throw whyError(`source.${k} must be ${f.words}: up to ${f.max} letters, digits, dots, dashes, colons, pluses or underscores, with no spaces. Nothing was queued.`, 'source');
      // A source value is kept in the audit trail and shown on the card, so it is read like typed
      // text, also with its dots, dashes and underscores read as spaces: no phone or record number,
      // no person's name (7 Dec). The typed value is not repeated in the answer.
      // One recent date (a dated version such as 2026-12-07) is not a personal detail; the rest is read.
      const rest = v.replace(/20[2-3]\d(?:[01]\d[0-3]\d|[._-][01]?\d[._-][0-3]?\d)/, '');
      const spaced = rest.replace(/[._:+-]+/g, ' ').trim();
      const titled = spaced.replace(/\b[a-z]/g, (c) => c.toUpperCase());
      if (personalDetailIn(rest) || personalDetailIn(spaced) || personNameIn(spaced) || personNameIn(titled) || rest.replace(/[^0-9]/g, '').length >= 7) throw whyError(`source.${k} looks like it holds a personal detail (a name with a title, or a number that could be a phone or record number). It names a rule, a model, a version or an agent, never a person. Nothing was queued.`, 'source');
      kept[k] = v;
    }
    if (kept.kind === 'rule' && !kept.ruleId) throw whyError('A source of kind rule names the rule: add source.ruleId (and source.version if it has one). Nothing was queued.', 'source');
    if (kept.kind === 'model' && !kept.model) throw whyError('A source of kind model names the model: add source.model and source.version. Nothing was queued.', 'source');
    out.source = kept;
  }
  return out;
}

// Why the agent asks and what made the proposal (#81), in plain words for the proposals card and
// the server console. A proposal with no reason (queued before reasons were kept, or sent without
// one while a reason is optional) says so instead of showing nothing.
export const NO_REASON = 'No reason given (older proposal, or the agent sent none)';
const KIND_WORDS = { rule: 'rule', model: 'model', script: 'script', 'person-forwarded': 'a person\'s request, passed on by the agent' };
export function proposalWhy(p) {
  const why = typeof p?.why === 'string' && p.why.trim() ? `Why: ${p.why.trim()}` : NO_REASON;
  const s = p?.source && typeof p.source === 'object' ? p.source : null;
  if (!s || !KIND_WORDS[s.kind]) return { why, from: null };
  const name = s.kind === 'rule' ? s.ruleId : s.kind === 'model' ? s.model : s.agentName;
  const parts = [KIND_WORDS[s.kind], name, s.version ? `version ${s.version}` : null].filter(Boolean);
  return { why, from: `From: ${parts.join(' ')}` };
}

export const EXPORT_VERSION = 1;

// #64 fix 4: a browser cannot prove who tapped. A person picks a role on the phone and anyone holding
// it, or a script in the page, can act in that role. Every export says so in the file itself, beside
// the trail and never inside it, so the hash chain is unchanged. A file read in keeps neither field:
// the next export from this phone says it again. An optional field, so no new export version.
export const ACTORS_NOTE = 'Saved from a browser, which cannot prove who tapped each change: the trail names a role, not a checked person.';

// The version mark on data saved on a device (ospeli/ospeli#226): meta 'data-version', the export
// version the stored data is in. Data with no mark was saved before marks existed: version 1. At
// start-up (Core.open) data below this app's version is run, in the shape of an export, through the
// same steps as an import (core/migrate.js), which refuse a step that is not additive. The entities
// are saved back with the new mark in one write; the events and the audit trail are never written
// (the steps may not change them). Data marked by a newer app is not touched: start-up stops with
// plain words (STORED_NEWER; STORED_UNREADABLE for a mark or a step it cannot use), writing nothing.
// A step's new top-level fields belong to exports and are not stored.
export const DATA_VERSION = 'data-version';
export const STORED_NEWER = 'StoredDataNewer';
export const STORED_UNREADABLE = 'StoredDataUnreadable';
const storedError = (name, message, cause) => Object.assign(new Error(message, { cause }), { name });
export async function upgradeStored(db, { target = EXPORT_VERSION, steps = UPGRADE_STEPS } = {}) {
  const r = await db.get('meta', DATA_VERSION);
  const from = r ? r.value : 1;
  if (Number.isInteger(from) && from > target) throw storedError(STORED_NEWER, `This phone's data was saved by a newer version of Ospeli (data version ${from}; this app reads up to ${target}). Update Ospeli on this phone, then open it again. Nothing was changed.`);
  // Marked already at this version; or a phone at version 1 today (only the mark is new); or a new
  // phone with nothing stored yet, whose data is made at this version.
  const empty = async () => !r && !(await db.count('entities')) && !(await db.count('events')) && !(await db.count('audit'));
  if (from === target || (await empty())) {
    if (!r) await db.put('meta', { id: DATA_VERSION, value: target });
    return { from: target, to: target };
  }
  const stored = { format: EXPORT_FORMAT, version: from, entities: await db.getAll('entities'), events: await db.getAll('events'), audit: await db.getAll('audit') };
  let up;
  try { up = upgradeExport(stored, target, steps); } catch (err) { up = { error: err }; } // a step that fails part way
  if (up.error) throw storedError(STORED_UNREADABLE, 'This phone\'s data could not be read by this version of Ospeli. Nothing was changed. Please report this.', up.error);
  await db.replaceAll({ entities: up.data.entities }, [{ id: DATA_VERSION, value: target }]);
  return { from, to: target };
}
const EVENT_KEYS = new Set(['seq', 'type', 'subject', 'actorRole', 'at', 'recordedAt', 'offline', 'data']);
// An event made on a linked phone with no connection and sent later (#349): 'tapped' when `at` is the
// time of the tap (corrected for the phone's clock) and `recordedAt` the time it reached the site;
// 'time-unsure' when the phone's time could not be trusted, so `at` is the time it reached the site.
export const OFFLINE_MARKS = ['tapped', 'time-unsure'];
const AUDIT_KEYS = new Set(['seq', 'at', 'actorRole', 'actorType', 'agent', 'via', 'device', 'action', 'target', 'detail', 'prev', 'hash']);

// Check code for an event log (#283): the same canonical JSON and SHA-256 as an audit entry.
const eventsCheck = (events) => sha256(canonical(events));
// The newest "Data exported" entry in a file's trail that carries an event check code, or null (#283).
// Its event count is how many of the file's events that check covers (#71).
const eventsMark = (audit) => (Array.isArray(audit) ? [...audit].reverse().find((e) => e?.action === 'data.exported' && typeof e.detail?.eventsCheck === 'string') : null) || null;

const checkActor = (actorRole) => {
  if (actorRole !== 'system' && !roleById(actorRole)) throw new Error(`unknown actor role ${actorRole}`);
};

export class Core {
  constructor(adapter, clock) {
    this.db = adapter;
    this.channel = null;
    this.clock = clock;
    // On a site server (#349): the time an event is recorded at when `clock` gives the time of a tap
    // made offline, and the mark such an event carries. Both null elsewhere: recorded now, no mark.
    this.recordClock = null;
    this.eventMark = null;
    this.queue = Promise.resolve();
    this.listeners = new Set();
    this.lastEvent = null;
    this.lastAudit = null;
    this._history = null; // the event log while it comes in after the first screen (beginHistory)
    this._real = null; // the real storage while practice mode is on (startPractice)
  }

  // ---- practice mode (ospeli/ospeli#343) ----
  // Every write of the core goes through this.db. In practice it is a PracticeAdapter over the real
  // storage: reads see the stored data plus practice's own changes, and nothing is written to the
  // storage. Leaving practice puts the real storage back and practice's changes are gone. Other
  // tabs are not told of practice writes. With practice off, nothing here runs.
  get practice() { return this._real !== null; }
  // Resolves true when practice began, false when it was on already.
  async startPractice() {
    await this._afterStored();
    return this._serial(async () => {
      if (this._real) return false;
      const over = await PracticeAdapter.over(this.db);
      this._real = this.db;
      this.db = over;
      await this._loadTails();
      this._emitLocal('practice', { on: true });
      return true;
    });
  }
  // Resolves true when practice ended (its changes thrown away), false when it was not on.
  endPractice() {
    return this._serial(async () => {
      if (!this._real) return false;
      this.db = this._real;
      this._real = null;
      await this._loadTails();
      this._emitLocal('practice', { on: false });
      this._emitLocal('reset', { practice: false }); // every view draws again from the real data
      return true;
    });
  }
  _notInPractice() { if (this._real) throw new Error(PRACTICE_REFUSED); }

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
    // Before anything reads the data (#226). A copy of a site server's data is the server's to upgrade.
    if (adapter.kind !== 'site-copy') await upgradeStored(adapter);
    const core = new Core(adapter, clock);
    await core._loadTails();
    core._listenToOtherTabs();
    return core;
  }

  // Other tabs on this device share the same IndexedDB. When one writes, the others re-read
  // the log and redraw, so nobody acts on a stale board (issue #9).
  _listenToOtherTabs() {
    if (this.db.kind !== 'indexeddb' || typeof BroadcastChannel !== 'function') return;
    this.channel = new BroadcastChannel(this.db.name || 'ospeli'); // one channel per store: the example kept apart (app.js) is not this phone's own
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
  _post(kind) { if (this._real) return; try { this.channel?.postMessage({ kind }); } catch { /* another tab will catch up on reload */ } }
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
  // When a record is written: the real time, even while `now()` gives the time of an offline tap (#349).
  recordedNow() { return (this.recordClock || this.clock)().toISOString(); }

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

  async _audit(actor, action, target, detail, at = this.recordedNow()) {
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
    const mark = this.eventMark?.() ?? null;
    return {
      seq: prevSeq + 1,
      type: ev.type,
      subject: ev.subject,
      actorRole: ev.actorRole,
      at: ev.at ? new Date(ev.at).toISOString() : this.now(),
      recordedAt: this.recordedNow(),
      ...(OFFLINE_MARKS.includes(mark) ? { offline: mark } : {}),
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
  // The "Data exported" entry an export writes into its own audit trail (ospeli/ospeli#283). It
  // carries a check code for the event log as it is now, so the trail's chain covers the events too:
  // an event edited in the file no longer matches, and the import is refused. Like the trail's own
  // self-check, this catches an edit, not a file re-coded on purpose (issue #79).
  recordExport(actorRole, extra = {}) {
    return this._serial(async () => {
      checkActor(actorRole);
      const events = await this.db.getAll('events');
      const entry = await this._audit(actorRole, 'data.exported', null, {
        entities: await this.db.count('entities'), events: events.length, ...extra, eventsCheck: await eventsCheck(events),
      });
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
  // `why` ({ reason, source, notAName }, #81): checked here as well as at the door, so nothing
  // unchecked is kept. The reason is kept with the proposal; the audit entry records the source and
  // whether a reason was given, never the reason's words.
  propose(actor, command, input, extra = {}, why = {}) {
    return this._serial(async () => {
      checkActor(actor.role);
      const given = checkProposalWhy(why, { required: actor.type === 'agent' && REASON_REQUIRED });
      const list = await this.getMeta('agent-proposals', []) || [];
      const { why: _w, source: _s, trailInput, ...rest } = extra;
      const proposal = {
        id: `prop-${String(list.length + 1).padStart(4, '0')}`, command, input, agent: actor.agent, role: actor.role,
        // Only what was sent is kept: a proposal without a reason has no why, like an older one (#81).
        at: this.now(), status: 'pending', ...rest, ...given,
      };
      await this.setMeta('agent-proposals', [...list, proposal]);
      await this._audit(actor, 'agent.proposed', proposal.id, { command, input: trailInput ?? input, reasonGiven: !!given.why, ...(given.source ? { source: given.source } : {}) });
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
      // The entry names the proposal (its id is the target) and what made it, so the trail shows what
      // the person decided on; the agent's own words (why) stay with the proposal, never here (#81).
      if (status !== 'accepting') await this._audit(actor, `agent.proposal-${status}`, id, { command: decided.command, agent: decided.agent, reason, events, ...(decided.source ? { source: decided.source } : {}) });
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
      const next = await this.swapMeta(id, fn, fallback);
      this._emit('meta', { id });
      return next;
    });
  }
  // Read-modify-write a setting that another tab may write too: the storage stores the new value
  // only if the setting is still the one `fn` was given, else `fn` runs again on what is there now
  // (ospeli/ospeli#158). Not queued: updateMeta queues it, and a command already inside an
  // updateMeta turn calls it directly. `fn` may run more than once.
  async swapMeta(id, fn, fallback = null) {
    for (let attempt = 0; ; attempt++) {
      const r = (await this.db.get('meta', id)) ?? null;
      const was = r && JSON.parse(JSON.stringify(r)); // as read: `fn` may change the value it is given in place
      const next = await fn(r ? r.value : fallback);
      try {
        await this.db.put('meta', { id, value: next }, { after: was });
        return next;
      } catch (err) {
        if (err?.name !== 'ConstraintError' || attempt >= 20) throw err;
      }
    }
  }

  // ---- export and import ----
  async exportData() {
    this._notInPractice();
    await this.historyReady();
    await this._afterStored();
    return {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: this.now(),
      // Same reading as kit.js isSynthetic (issue #178): only a device that marks its data synthetic
      // writes the mark the import gate checks.
      synthetic: (await this.getMeta('synthetic', false)) === true,
      actorsVerified: false, // #64 fix 4
      actorsNote: ACTORS_NOTE,
      // A site's own set-up (P23) is never marked synthetic: its export carries its own mark instead,
      // which the import gate reads under the founder's rule (#406, core/own-backup.js).
      ...(await this._ownMark()),
      entities: await this.db.getAll('entities'),
      events: await this.db.getAll('events'),
      audit: await this.db.getAll('audit'),
    };
  }

  async _ownMark() {
    if (!(await this.getMeta('own-site', null))) return {};
    const { ownMarkFor, OWN_MARK } = await import('./own-backup.js');
    const mark = await ownMarkFor(this);
    return mark ? { [OWN_MARK]: mark } : {};
  }

  // Checks everything before touching storage; a bad file changes nothing.
  // `replaceExample`: the person chose to replace the example on this phone with a site's own backup
  // (#406). It opens nothing else: every check below still runs on every file.
  async validateImport(data, { replaceExample = false } = {}) {
    const errs = [];
    if (!data || data.format !== EXPORT_FORMAT) return ['not an Ospeli export file'];
    // An older known version is brought up to this one first, step by step (core/migrate.js, #226);
    // a newer or unknown one is refused in plain words. The checks below read the upgraded copy.
    const up = upgradeExport(data, EXPORT_VERSION);
    if (up.error) return [up.error];
    data = up.data;
    // Rule 1. The one other way in is a site's own backup (#406, founder decision 7 Dec 2026): a file
    // not marked synthetic that carries a valid own set-up mark, on a phone that may take it. Its
    // mark and the phone are checked after every check below has passed.
    const own = data && typeof data === 'object' && Object.hasOwn(data, 'ownSetup');
    if (data.synthetic !== true && !own) return ['This build accepts synthetic data only, and this file is not marked synthetic.'];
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
    const vals = findIdentifierValues(data, { places: own ? data.ownSetup?.setup?.places : null });
    if (vals.length) return [`This file has text that looks like personal details (a name with a title, a phone, record or ID number, an email address or a date) at ${vals.slice(0, 3).join(', ')}. This build accepts synthetic data only.`];
    const ownBackup = own ? await import('./own-backup.js') : null;
    if (own) { const p = await ownBackup.ownMarkProblem(data); if (p) return [p]; }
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
      if (ev && typeof ev === 'object' && 'offline' in ev && !OFFLINE_MARKS.includes(ev.offline)) errs.push(`event ${i + 1}: offline must be ${OFFLINE_MARKS.join(' or ')}`);
    });
    // The same for the audit entries: a field outside the check code is not covered by it, so
    // it could carry anything and the self-check would still pass.
    data.audit.forEach((e, i) => {
      if (!e || typeof e !== 'object' || Object.keys(e).some((k) => !AUDIT_KEYS.has(k))) errs.push(`audit entry ${i + 1}: has a field Ospeli does not write`);
      else if (!isIsoTime(e.at)) errs.push(`audit entry ${i + 1}: at must be a time stamp`);
    });
    if (data.exportedAt != null && !(typeof data.exportedAt === 'string' && ISO_TIME.test(data.exportedAt) && !Number.isNaN(Date.parse(data.exportedAt)))) errs.push('exportedAt must be a time stamp');
    const chain = await verifyChain(data.audit);
    if (!chain.ok) errs.push(`audit trail broken at entry ${chain.at}: ${chain.reason}`);
    // The event log against the check code of the newest export entry that has one (#283). Events
    // added after it are not covered; an older file, from before the check code, has none to read.
    const mark = chain.ok && !errs.length ? eventsMark(data.audit) : null;
    if (mark) {
      const n = mark.detail.events;
      if (!Number.isInteger(n) || n < 0 || n > data.events.length) errs.push(`the events do not match the export recorded at audit entry ${mark.seq}: events are missing`);
      else if (await eventsCheck(data.events.slice(0, n)) !== mark.detail.eventsCheck) errs.push(`the events do not match the export recorded at audit entry ${mark.seq}: an event was changed after export`);
    }
    // Last, a site's own backup: only on a phone that may take it (#406).
    if (own && !errs.length) { const p = await ownBackup.ownPhoneProblem(this, data, { replaceExample }); if (p) return [p]; }
    return errs.slice(0, 20);
  }

  async importData(data, actorRole, { replaceExample = false } = {}) {
    this._notInPractice();
    await this._afterStored();
    return this._serial(async () => {
      this._notInPractice();
      checkActor(actorRole);
      const errs = await this.validateImport(data, { replaceExample });
      if (errs.length) throw new Error(`import refused: ${errs.join('; ')}`);
      // A site's own backup (#406) stays the site's own: not marked synthetic, its own set-up back.
      const own = Object.hasOwn(data, 'ownSetup');
      const replacedExample = own && (await this.getMeta('synthetic', false)) === true;
      const { data: file, from } = upgradeExport(data, EXPORT_VERSION); // the same object at this version
      data = file;
      const was = await this._agentAccessInUse();
      // How many of the file's events its export's check code covered (#71). The file passed the
      // check above, so these are as exported. The rest (an older export with no check code, the
      // export entry taken off the end of the trail, events added after the export) were not checked,
      // and the import row and the lasting "history replaced" note say so.
      const mark = eventsMark(data.audit);
      const eventsChecked = mark ? mark.detail.events : 0;
      // All or nothing (ospeli/ospeli#174): the old data stays if any part of this write fails.
      await this._replace({ entities: data.entities, events: data.events, audit: data.audit }, [
        { id: 'synthetic', value: own ? null : true },
        // The replaced data's seed and end time do not describe the new data (issue #178).
        { id: 'generator', value: null },
        // Nor does a clinic's own setup (P23, #360), unless the file is that site's own backup (#406).
        { id: 'own-site', value: own ? data.ownSetup.setup : null },
        ...(own ? [{ id: 'setup', value: 'done' }] : []),
        { id: 'history-replaced', value: { at: this.now(), by: 'import', events: data.events.length, eventsChecked } },
        // A site's own backup over the example (#469): the example's walks, maps and change marks go
        // with the rest of its made-up data, as the own set-up does (below), so a weekly file saved
        // next carries none of them to the combining phone's report.
        ...(replacedExample ? [{ id: 'process-maps', value: null }, { id: 'process-walks', value: null }] : []),
      ]);
      await this._clearAgentAccess(actorRole, 'import', was);
      await this._audit(actorRole, 'data.imported', null, {
        entities: data.entities.length, events: data.events.length, eventsChecked, exportedAt: data.exportedAt ?? null,
        ...(from !== EXPORT_VERSION ? { upgradedFrom: from } : {}),
        checks: { markedSynthetic: !own, ...(own ? { ownSetup: true, replacedExample } : {}), identifierFields: 0, identifierValues: 0 },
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
    this._notInPractice();
    await this._afterStored();
    return this._serial(async () => {
      this._notInPractice();
      checkActor(actorRole);
      const was = await this._agentAccessInUse();
      const hadHistory = (await this.db.getAll('audit')).length > 0;
      // Nothing is loaded now, so nothing is claimed about it (issue #5 badge, issue #7). Walks go too:
      // their timings must not stay on the phone after a reset, pointing at maps that are gone.
      // 'own-site': a clinic's own setup (pilot pack P23, #360) goes with the places it described.
      // 'week-files-added' and 'pace-staff': the weekly files added from other phones and the staff
      // numbers typed under a walk's result point at phones and maps that go too (site faults, 28 Dec).
      // 'device-refusals': the site server's counted device refusals follow rows of the wiped trail (#50 item 2).
      const meta = ['synthetic', 'generator', 'own-site', 'process-maps', 'process-walks', 'week-files-added', 'pace-staff', 'device-refusals'].map((id) => ({ id, value: null }));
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
