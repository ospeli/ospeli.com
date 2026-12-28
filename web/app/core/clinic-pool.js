// Combine clinic queue taps across phones (ospeli/ospeli#398, #404; pilot pack, phones on their own).
// Each phone on its own keeps only its own taps: the desk phone's Arrived, the nurse phone's Call in,
// one site's phone, the other's. A clinic taps file carries a phone's clinic taps, with the set-up they
// were tapped on, to another phone set up the same way; adding it there combines them, each tap once.
// Like walk pooling (core/walk-pool.js, P4).
//
// Each tap is known across phones by a pooled id: 16 letters made from the tap itself (what, which
// record, when, which role, what was picked), so the same tap read twice has the same id. A tap added
// from a file keeps the id it came with (in its data, `pool`), so a file that holds this phone's own
// taps, back from another phone, adds nothing.
//
// Record ids are per phone: ses-00002 and apt-00001 exist on every phone. So a file's clinic is found
// here by what it is (place, date, start, clinic), and a file's booking by its visit (that clinic, the
// patient code, the slot): the same visit booked on two phones is one visit here, and its Arrived from
// one phone and Call in from the other make one wait. A booking that is not here takes a free id.
// A patient code opened the same way on two phones, and booked for the same visit on both, is one code;
// otherwise both openings are kept and the waiting list says "Opened twice: check your list"
// (core/codes.js): it may be two people.
// A walk-in (no slot time) is never matched by its visit: only the same tap is the same walk-in (#441).
//
// Adding a file only ever adds: no tap, record or setting here is changed or removed. A file from a
// phone set up differently (other sites, hours or clinics) is refused in plain words, and nothing is
// changed. A phone's own settings (the long-wait limit, the guide) stay on that phone.
import { SLOT_EVENT_TYPES, localInstant, addDays, deriveSlots, CALL_IN_NAME } from './slots.js';
import { CODE_EVENT_TYPES, codeLabel } from './codes.js';
import { siteOffsetMinutes } from './site-clock.js';
import { CHECKED_IN, CHECK_IN_UNDONE, WAIT_LIMIT_SET, waitLimitOf, defaultWaitLimit, isOwnSite } from '../modules/clinics/logic.js';
import { canonical, sha256 } from './audit.js';
import { allSitesName, inTimeOrder } from './clinic-measures.js';
import { validateEntity, validateEvent, roleById } from './model.js';
import { findIdentifierFields, findIdentifierValues, placeAnswerKey, PRACTICE_REFUSED } from './core.js';

export const CLINIC_FILE_FORMAT = 'ospeli-clinic-taps';
export const CLINIC_FILE_VERSION = 1;
export const CLINIC_REFUSED = 'Clinic taps not added. Nothing was changed.';
const MAX_FILE_CHARS = 20_000_000;
const MAX_EVENTS = 200_000;
const MAX_PLACES = 500;

// What a clinic taps file carries: the clinic queue's own records, and nothing else.
export const TAP_TYPES = new Set([...SLOT_EVENT_TYPES, ...CODE_EVENT_TYPES, CHECKED_IN, CHECK_IN_UNDONE]);
const SETUP_TYPES = new Set(['slot.template-set', 'session.planned']);
// A tap someone made for a patient at a clinic, read to say which sites a phone holds taps from.
const VISIT_TAPS = new Set(['appointment.arrived', 'appointment.called', 'appointment.finished', 'appointment.no-show', 'appointment.cancelled',
  'appointment.seen-no-times', 'appointment.step-undone', CHECKED_IN, CHECK_IN_UNDONE]);
const PLACE_TYPES = new Set(['site', 'building', 'department']);
const POOL_ID = /^[a-p]{16}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/;
const FILE_EVENT_KEYS = new Set(['pool', 'type', 'subject', 'actorRole', 'at', 'data']);
const isTime = (v) => typeof v === 'string' && ISO.test(v) && !Number.isNaN(Date.parse(v));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const withoutPool = (d) => { if (!isObj(d)) return null; const { pool: _p, ...rest } = d; return Object.keys(rest).length ? rest : null; };

// A tap's pooled id: the one it came with, or one made from the tap itself. Letters only, so it never
// reads as a phone, record or ID number.
export async function poolIdOf(e) {
  if (typeof e?.data?.pool === 'string' && POOL_ID.test(e.data.pool)) return e.data.pool;
  const hex = await sha256(canonical([e.type, e.subject, new Date(e.at).toISOString(), e.actorRole, withoutPool(e.data)]));
  return [...hex.slice(0, 16)].map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join('');
}

// The places a clinic set-up is made of, as they are compared: sites, buildings and departments
// with their names, hours and clinics, in id order. Not their version or when they were stored.
export function placeSetup(entities) {
  return (entities || []).filter((e) => PLACE_TYPES.has(e?.type)).map(({ version: _v, updatedAt: _u, ...rest }) => rest)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
// "Main site", "Main site and Second site", "A, B and C".
export const andList = (names) => (names.length < 2 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const siteNames = (places) => places.filter((e) => e.type === 'site').map((e) => e.name);

// Why this phone cannot take a file with these places, in plain words; null when set up the same way.
export function setupProblem(fileSetup, localEntities) {
  const here = placeSetup(localEntities);
  if (!here.some((e) => e.type === 'site')) return 'This phone is not set up yet. Set it up the same way as the other phone, then try again.';
  if (canonical(placeSetup(fileSetup)) === canonical(here)) return null;
  const theirs = siteNames(placeSetup(fileSetup)); const mine = siteNames(here);
  const why = canonical(theirs) !== canonical(mine) ? `its sites are ${andList(theirs) || 'none'}; this phone's are ${andList(mine)}` : 'the same sites, but other opening hours or clinics';
  return `This file is from a phone set up differently: ${why}. Set up both phones the same way, then try again.`;
}

// This phone's clinic taps as one file. Records the save in the audit trail by role, with a count.
export async function clinicFileFrom(core, actor) {
  const [events, entities, generator, ownSite] = await Promise.all([core.events(), core.listEntities(), core.getMeta('generator', null), core.getMeta('own-site', null)]);
  const own = isOwnSite({ generator, ownSite });
  // #479 point 3: an Arrived tapped here while this phone's long-wait prompt was Off says so in the file
  // (`limitOff`), so the phone that combines it never counts that wait as "past the limit, not spoken
  // to": the desk was never shown the prompt. Its pooled id is made from the tap as it is here, as before.
  const offAt = limitOffAt(events, defaultWaitLimit({ ownSite: own }));
  const out = [];
  for (const e of events) {
    if (!TAP_TYPES.has(e.type)) continue;
    let data = withoutPool(e.data);
    if (e.type === 'appointment.arrived' && e.data?.pool == null && offAt(e.at)) data = { ...(data || {}), limitOff: true };
    out.push({ pool: await poolIdOf(e), type: e.type, subject: e.subject, actorRole: e.actorRole, at: e.at, data });
  }
  const taps = out.filter((e) => !SETUP_TYPES.has(e.type)).length;
  // #479: one site, one long-wait limit. A phone set up as its own site carries its limit (minutes, or
  // null for Off) with its set-up, so a phone that takes its set-up from this file starts with the same
  // pick. Older phones ignore the key; a combine never sets a limit from it.
  const limit = own ? { waitLimit: waitLimitOf(events, defaultWaitLimit({ ownSite: true })) } : {};
  // #478: the names a person on this phone answered "a place, not a person" at set-up travel with it,
  // so the phone that reads the file takes the same answer (never one it was not given).
  const answered = own && Array.isArray(ownSite?.places) && ownSite.places.length ? { places: ownSite.places.filter((x) => typeof x === 'string') } : {};
  const file = { format: CLINIC_FILE_FORMAT, version: CLINIC_FILE_VERSION, exportedAt: core.now(), setup: placeSetup(entities), ...limit, ...answered, events: out };
  await core.recordAs(actor, 'clinic.taps-saved', null, { taps });
  return { file, taps };
}

// #479 point 3: was this phone's long-wait prompt Off at time `at`? From its own limit entries, in time
// order; `start` is the limit before any entry (defaultWaitLimit).
function limitOffAt(events, start) {
  const sets = (events || []).filter((e) => e.type === WAIT_LIMIT_SET && e.data?.pool == null && (e.data?.off === true || Number.isInteger(e.data?.minutes)))
    .map((e, i) => ({ t: Date.parse(e.at), off: e.data.off === true, i })).filter((x) => Number.isFinite(x.t)).sort((a, b) => a.t - b.t || a.i - b.i);
  return (at) => { const t = Date.parse(at); let off = start == null; for (const x of sets) { if (x.t > t) break; off = x.off; } return off; };
}

// #479: the set-up's long-wait limit in a file: null (Off) or whole minutes, 5 to 240 (as own-setup.js allows).
export const isFileLimit = (v) => v === null || (Number.isInteger(v) && v >= 5 && v <= 240);

// The plain-words reason a file is refused, or the file. Never the parser's own words.
const NOT_CLINIC_FILE = 'This is not an Ospeli clinic taps file.';
const damaged = (where) => ({ error: `This clinic taps file is damaged (${where}). Save it again on the phone it came from.` });
export function readClinicFile(text) {
  if (typeof text !== 'string' || !text.length || text.length > MAX_FILE_CHARS) return { error: NOT_CLINIC_FILE };
  let f;
  try { f = JSON.parse(text); } catch { return { error: NOT_CLINIC_FILE }; }
  if (!isObj(f)) return { error: NOT_CLINIC_FILE };
  if (f.format === 'ospeli-export') return { error: 'This is a full data export, not a clinic taps file. Save a clinic taps file on the other phone.' };
  if (f.format === 'ospeli-walks') return { error: 'This is a walks file. Add it under Walks from other phones.' };
  if (f.format !== CLINIC_FILE_FORMAT) return { error: NOT_CLINIC_FILE };
  if (Number.isInteger(f.version) && f.version > CLINIC_FILE_VERSION) return { error: 'This clinic taps file is from a newer Ospeli. Update this phone, then try again.' };
  if (f.version !== CLINIC_FILE_VERSION) return { error: 'This clinic taps file\'s version cannot be read.' };
  if (!Array.isArray(f.setup) || f.setup.length > MAX_PLACES) return damaged('its set-up');
  const ids = new Set();
  for (const [i, e] of f.setup.entries()) {
    if (!isObj(e) || !PLACE_TYPES.has(e.type) || validateEntity(e).length || ids.has(e.id)) return damaged(`its set-up, place ${i + 1}`);
    ids.add(e.id);
  }
  if (Object.hasOwn(f, 'waitLimit') && !isFileLimit(f.waitLimit)) return damaged('its long-wait limit');
  // #478: each answered name is a site's or a clinic's own name in this file's set-up, and nothing else.
  if (Object.hasOwn(f, 'places')) {
    const own = new Set(f.setup.flatMap((e) => [e.type === 'site' ? e.name : null, ...Object.values(isObj(e.serviceNames) ? e.serviceNames : {})])
      .filter((x) => typeof x === 'string').map(placeAnswerKey));
    if (!Array.isArray(f.places) || !f.places.length || f.places.length > MAX_PLACES || f.places.some((x) => typeof x !== 'string' || !own.has(placeAnswerKey(x)))) return damaged('its place answers');
  }
  if (!Array.isArray(f.events) || f.events.length > MAX_EVENTS) return damaged('the list of taps');
  const pools = new Set();
  for (const [i, e] of f.events.entries()) {
    const at = `tap ${i + 1}`;
    if (!isObj(e) || Object.keys(e).some((k) => !FILE_EVENT_KEYS.has(k))) return damaged(at);
    if (typeof e.pool !== 'string' || !POOL_ID.test(e.pool) || pools.has(e.pool)) return damaged(at);
    pools.add(e.pool);
    if (!TAP_TYPES.has(e.type) || validateEvent(e).length || !roleById(e.actorRole)) return damaged(at);
    if (!isTime(e.at)) return damaged(`${at}, its time`);
    if (e.data != null && !isObj(e.data)) return damaged(at);
  }
  // Every value and field name is read, as an import reads them: codes, picks and times only.
  // A clinic place's serviceNames (P23, #360: the clinic names the site typed at its own setup) is the
  // set-up's own key, not a person's name: its field name is set aside here, its values are still read.
  const probe = { entities: f.setup.map(({ serviceNames, ...e }) => (serviceNames === undefined ? e : { ...e, clinicWords: serviceNames })),
    events: f.events.map(({ pool: _p, ...e }) => e) };
  if (findIdentifierFields(probe).length || findIdentifierValues(probe, { places: f.places }).length) return { error: 'This clinic taps file has text that looks like personal details (a name with a title, a phone, record or ID number, an email address or a date). Clinic taps carry patient codes, picks and times only.' };
  return { file: f };
}

const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
export function addWords({ added = 0, already = 0, left = 0, events = added }) {
  let s = `${n(added, 'new clinic tap')}, ${already} already here.`;
  if (left) s += ` ${n(left, 'tap')} not added: the record ${left === 1 ? 'it names is' : 'they name are'} not in the file.`;
  if (!events) s += ' Nothing was changed.';
  return s;
}

const num = (prefix, id) => { const m = new RegExp(`^${prefix}-(\\d{5,})$`).exec(id || ''); return m ? Number(m[1]) : 0; };
const tplKey = (d) => canonical([d.placeId ?? null, d.weekday ?? null, d.sessionType ?? null, d.service ?? null]);
const sesKey = (d) => canonical([d.placeId ?? null, d.assetId ?? null, d.date ?? null, d.start ?? null, d.sessionType ?? null, d.service ?? null]);
const visitKey = (sessionId, d) => canonical([sessionId, d.code ?? null, d.slotTime ?? null, d.visitOrder ?? null]);
// A walk-in added at the desk now (#402) has no slot time and is never booked ahead on two phones, and
// each phone numbers its own patients from P1: its visit key would match another phone's walk-in with the
// same number at the same clinic (#441). So a walk-in is one visit across phones only when it is the same
// tap (its pooled id), never by its key.
const byKey = (d) => !(d.bookedFrom === 'walk-in' && d.slotTime == null);
const openingKey = (d) => canonical([d.kind ?? null, d.service ?? null, d.source ?? null, d.placeId ?? null]);

// The new events a file adds to this log (`fresh`), and the counts. Pure apart from the hashing.
async function plan(fresh, file) {
  const here = new Map(); // pooled id -> this log's event
  const tpls = new Map(); const sess = new Map(); const visits = new Map(); const openings = new Map();
  const used = { tpl: new Set(), ses: new Set(), apt: new Set() };
  const top = { tpl: 0, ses: 0, apt: 0 };
  for (const e of fresh) {
    if (!TAP_TYPES.has(e.type)) continue;
    here.set(await poolIdOf(e), e);
    const d = e.data || {};
    if (e.type === 'slot.template-set') { if (!tpls.has(tplKey(d))) tpls.set(tplKey(d), e.subject); used.tpl.add(e.subject); top.tpl = Math.max(top.tpl, num('tpl', e.subject)); }
    if (e.type === 'session.planned') { if (!sess.has(sesKey(d))) sess.set(sesKey(d), e.subject); used.ses.add(e.subject); top.ses = Math.max(top.ses, num('ses', e.subject)); }
    if (e.type === 'appointment.booked') { if (byKey(d) && !visits.has(visitKey(d.sessionId, d))) visits.set(visitKey(d.sessionId, d), e.subject); used.apt.add(e.subject); top.apt = Math.max(top.apt, num('apt', e.subject)); }
    if (e.type === 'code.opened' && !openings.has(e.subject)) openings.set(e.subject, openingKey(d));
  }
  const PREFIX = { tpl: 'tpl', ses: 'ses', apt: 'apt' };
  const idFor = (k, theirs) => {
    if (!used[k].has(theirs) && num(PREFIX[k], theirs)) { used[k].add(theirs); return theirs; }
    let id;
    do { top[k] += 1; id = `${PREFIX[k]}-${String(top[k]).padStart(5, '0')}`; } while (used[k].has(id));
    used[k].add(id); return id;
  };
  // A code is the same patient here only when one of its bookings in the file is a visit already here
  // (the same clinic, code and slot). Otherwise both openings are kept: maybe two people.
  const sameCodes = new Set();
  const fileSes = new Map();
  for (const fe of file.events) {
    const d = fe.data || {};
    if (fe.type === 'session.planned' && sess.has(sesKey(d))) fileSes.set(fe.subject, sess.get(sesKey(d)));
    if (fe.type === 'appointment.booked' && byKey(d) && fileSes.has(d.sessionId) && visits.has(visitKey(fileSes.get(d.sessionId), d))) sameCodes.add(d.code);
  }
  // #474: a pooled id is made from the tap alone, and record ids are per phone, so two phones' taps on
  // their own apt-00001 (or code P1) in the same millisecond make the same id at two sites. A tap is the
  // same tap here only when it names the same visit here; otherwise it is another tap, known by a second
  // id made from what it is on any phone (its clinic and booking), so adding the file again, or the same
  // tap from another phone's file, still adds it once. What the file's own records are, by what they are:
  // A log's records by what they are on any phone: its clinics (place, date, start, clinic) and its
  // bookings (that clinic, code, slot, order, when booked), and each code's bookings.
  const keysOf = (events, onlyOwn) => {
    const ses = new Map(); const book = new Map(); const codes = new Map();
    for (const e of events) {
      const d = e.data || {};
      if (e.type === 'session.planned' && !ses.has(e.subject)) ses.set(e.subject, sesKey(d));
      if (e.type === 'appointment.booked' && !book.has(e.subject)) {
        book.set(e.subject, canonical([ses.get(d.sessionId) ?? null, d.code ?? null, d.slotTime ?? null, d.visitOrder ?? null, new Date(e.at).toISOString()]));
        if (d.code != null && (!onlyOwn || d.pool == null)) codes.set(d.code, [...(codes.get(d.code) || []), e.subject]);
      }
    }
    return { ses, book, codes };
  };
  const hereKeys = keysOf(fresh.filter((e) => TAP_TYPES.has(e.type)), true);
  const fileKeys = keysOf(file.events, false);
  const bookHere = new Set();
  for (const fe of file.events) {
    const d = fe.data || {};
    if (fe.type === 'appointment.booked' && (here.has(fe.pool) || (byKey(d) && fileSes.has(d.sessionId) && visits.has(visitKey(fileSes.get(d.sessionId), d))))) bookHere.add(fe.subject);
  }
  // The second id: the first one with what the tap names. A code's bookings here are this phone's own; in
  // a file, those not here yet (the ones a clash is about).
  const secondId = async (pool, e, keys, books) => {
    const what = e.type.startsWith('code.') ? books.map((s) => keys.book.get(s)).sort()
      : e.type.startsWith('session.') ? keys.ses.get(e.subject) ?? null : keys.book.get(e.subject) ?? null;
    const hex = await sha256(canonical(['another visit', pool, what]));
    return [...hex.slice(0, 16)].map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join('');
  };
  const seconds = new Set(); // second ids of this phone's own taps: a match on one is the same tap
  const SECOND = (t) => !SETUP_TYPES.has(t) && t !== 'appointment.booked';
  // This phone's own taps are also known by their second id, so a file that holds one under it (from a
  // phone that took both clashing taps) finds it here.
  for (const e of fresh) {
    if (!TAP_TYPES.has(e.type) || !SECOND(e.type) || e.data?.pool != null) continue;
    const id = await secondId(await poolIdOf(e), e, hereKeys, hereKeys.codes.get(e.subject) || []);
    if (!here.has(id)) { here.set(id, e); seconds.add(id); }
  }
  const sameTap = (fe, mine) => {
    if (!SECOND(fe.type)) return true;
    if (fe.type.startsWith('code.')) { const books = fileKeys.codes.get(fe.subject) || []; return books.every((s) => bookHere.has(s)); }
    const want = fe.type.startsWith('session.') ? map.ses.get(fe.subject) : map.apt.get(fe.subject);
    return !want || want === mine.subject;
  };
  const otherPool = (fe) => secondId(fe.pool, fe, fileKeys, (fileKeys.codes.get(fe.subject) || []).filter((s) => !bookHere.has(s)));
  const map = { tpl: new Map(), ses: new Map(), apt: new Map() };
  const KIND = { 'slot.template-set': 'tpl', 'session.planned': 'ses', 'appointment.booked': 'apt' };
  const matchedTpl = new Set(); // the file's templates that are this phone's own: their later versions are its too
  const out = []; let already = 0; let left = 0;
  for (const fe of file.events) {
    const k = KIND[fe.type];
    let pool = fe.pool;
    let mine = here.get(pool);
    if (mine && !seconds.has(pool) && !sameTap(fe, mine)) { pool = await otherPool(fe); mine = here.get(pool); } // #474
    if (mine) { if (k && !map[k].has(fe.subject)) map[k].set(fe.subject, mine.subject); if (!SETUP_TYPES.has(fe.type)) already += 1; continue; }
    const d = fe.data ? clone(fe.data) : {};
    let subject = fe.subject;
    if (fe.type === 'slot.template-set') {
      const local = tpls.get(tplKey(d));
      if (matchedTpl.has(fe.subject) || (local && !map.tpl.has(fe.subject))) { if (!map.tpl.has(fe.subject)) map.tpl.set(fe.subject, local); matchedTpl.add(fe.subject); continue; } // the set-up both phones share: not a tap
      subject = map.tpl.get(fe.subject) || idFor('tpl', fe.subject);
      map.tpl.set(fe.subject, subject); tpls.set(tplKey(d), subject);
      if (d.templateId != null) d.templateId = subject;
    } else if (fe.type === 'session.planned') {
      const local = sess.get(sesKey(d));
      if (local) { map.ses.set(fe.subject, local); continue; } // a clinic both phones planned: not a tap
      subject = idFor('ses', fe.subject);
      map.ses.set(fe.subject, subject); sess.set(sesKey(d), subject);
      if (d.templateId != null) { if (map.tpl.has(d.templateId)) d.templateId = map.tpl.get(d.templateId); else delete d.templateId; }
    } else if (fe.type.startsWith('session.')) {
      subject = map.ses.get(fe.subject);
      if (!subject) { left += 1; continue; }
    } else if (fe.type === 'appointment.booked') {
      const sid = map.ses.get(d.sessionId);
      if (!sid) { left += 1; continue; }
      const local = byKey(d) ? visits.get(visitKey(sid, d)) : null;
      if (local) { map.apt.set(fe.subject, local); already += 1; continue; }
      subject = idFor('apt', fe.subject);
      map.apt.set(fe.subject, subject); if (byKey(d)) visits.set(visitKey(sid, d), subject);
      d.sessionId = sid;
      if (d.rebookOf != null) { if (map.apt.has(d.rebookOf)) d.rebookOf = map.apt.get(d.rebookOf); else delete d.rebookOf; }
    } else if (fe.type.startsWith('appointment.') || fe.type === CHECKED_IN || fe.type === CHECK_IN_UNDONE) {
      subject = map.apt.get(fe.subject);
      if (!subject) { left += 1; continue; }
      if (d.sessionId != null) { const sid = map.ses.get(d.sessionId); if (!sid) { left += 1; continue; } d.sessionId = sid; }
    } else if (fe.type === 'code.opened') {
      // The same code opened the same way on another phone, for a visit booked here too: one patient, not two.
      if (openings.get(fe.subject) === openingKey(d) && sameCodes.has(fe.subject)) { already += 1; continue; }
      if (!openings.has(fe.subject)) openings.set(fe.subject, openingKey(d));
    } else if (fe.type === 'code.stage' && d.appointmentId != null) {
      if (map.apt.has(d.appointmentId)) d.appointmentId = map.apt.get(d.appointmentId); else delete d.appointmentId;
    }
    out.push({ type: fe.type, subject, actorRole: fe.actorRole, at: fe.at, data: { ...d, pool } });
  }
  return { events: out, added: out.filter((e) => !SETUP_TYPES.has(e.type)).length, already, left };
}

// #475: the visits a log holds as closed two ways (a found desk phone and its restored replacement each
// closed the same visit, differently). The earliest close is kept and counted, as the replay always
// did; these words say so on the add and on Clinic day, so nobody is left believing the other close.
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const whenWords = (iso, offsetMinutes) => {
  if (!iso) return '';
  const t = new Date(Date.parse(iso) + offsetMinutes * 60e3);
  return `${DAY[t.getUTCDay()]} ${t.getUTCDate()} ${MON[t.getUTCMonth()]}, ${t.toISOString().slice(11, 16)}`;
};
export function twoClosesWords({ label, kept, keptWhen, other, otherWhen }) {
  // #481 item 6: a call-in is not a close; it is said as one.
  if (other === CALL_IN_NAME) return `${label} was closed on one phone as ${kept}${keptWhen ? ` (${keptWhen})` : ''} and called in on another${otherWhen ? ` (${otherWhen})` : ''}. Only the close is counted. Ask the desk which is right.`;
  return `${label} was closed on two phones: kept ${kept}${keptWhen ? ` (${keptWhen})` : ''}; the other phone said ${other}${otherWhen ? ` (${otherWhen})` : ''}. Only the kept close is counted. Ask the desk which is right.`;
}
function closedTwoWays(events, offsetMinutes) {
  const out = new Map();
  for (const a of deriveSlots(inTimeOrder(events), { offsetMinutes }).appointments.values()) {
    const x = a.otherCloses?.[0];
    if (x) out.set(a.id, { label: codeLabel(a.code), kept: x.kept, keptWhen: whenWords(x.keptAt, offsetMinutes), other: x.other, otherWhen: whenWords(x.at, offsetMinutes) });
  }
  return out;
}

// #479 point 2: one site, one limit. When the file's phone checked in after a different limit than this
// phone does now, say so in one line; nothing is changed (each phone keeps its own setting). Only a
// file that carries a limit (an own site's, #479 point 1) and an own-site phone; null: nothing to say.
const limitText = (m) => (m == null ? 'had it Off' : `checked in after ${m} min`);
async function limitDiffWords(core, file) {
  if (!Object.hasOwn(file, 'waitLimit')) return null;
  const [generator, ownSite] = await Promise.all([core.getMeta('generator', null), core.getMeta('own-site', null)]);
  if (!isOwnSite({ generator, ownSite })) return null;
  const here = waitLimitOf(await core.events(), defaultWaitLimit({ ownSite: true }));
  if (here === file.waitLimit) return null;
  const mine = here == null ? 'This phone has the long-wait check-in Off' : `This phone checks in after ${here} min`;
  return `${mine}; the other phone ${limitText(file.waitLimit)} when it saved this file.${file.waitLimit == null ? ' Waits that phone took in while Off are not counted as past the limit.' : ''}`;
}

// SIM-1 layer 2 item 2: the week 0 set-up check (a set-up-only weekly file) also compares the long-wait
// check-in, so a desk phone set to 30 min while the lead's is Off is caught before the first clinic day.
// Words only, as a setting (never "checked in after", which reads as something that happened); nothing is
// changed. Only a file that carries a limit and an own-site phone; null: the same, or nothing to compare.
const limitSetting = (m) => (m == null ? 'Off' : `at ${m} min`);
export async function limitSetupWords(core, waitLimit) {
  if (waitLimit === undefined) return null;
  const [generator, ownSite] = await Promise.all([core.getMeta('generator', null), core.getMeta('own-site', null)]);
  if (!isOwnSite({ generator, ownSite })) return null;
  const here = waitLimitOf(await core.events(), defaultWaitLimit({ ownSite: true }));
  if (here === waitLimit) return null;
  return `this phone has it ${limitSetting(here)}, the phone that saved this file has it ${limitSetting(waitLimit)}`;
}

// Add a clinic taps file's taps to this phone. Returns { ok, words, added, already, left }; a refused
// file changes nothing.
const AHEAD_MS = 12 * 3600e3;
export async function addClinicFile(core, text, actor) {
  if (core.practice) return { ok: false, words: `${CLINIC_REFUSED} ${PRACTICE_REFUSED}` };
  const read = readClinicFile(text);
  if (read.error) return { ok: false, words: `${CLINIC_REFUSED} ${read.error}` };
  const problem = setupProblem(read.file.setup, await core.listEntities());
  if (problem) return { ok: false, words: `${CLINIC_REFUSED} ${problem}` };
  let counts = { added: 0, already: 0, left: 0 };
  let recs;
  let twoWays = [];
  const offsetMinutes = siteOffsetMinutes(await core.listEntities()) ?? 0;
  try {
    recs = await core.appendChecked(async (fresh) => {
      const p = await plan(fresh, read.file);
      counts = { added: p.added, already: p.already, left: p.left };
      // #475: only a visit this file makes closed two ways is said (one said on an earlier add is on Clinic day).
      if (p.events.some((e) => e.type.startsWith('appointment.'))) {
        const before = closedTwoWays(fresh, offsetMinutes);
        twoWays = [...closedTwoWays([...fresh, ...p.events], offsetMinutes)].filter(([id]) => !before.has(id)).map(([, x]) => x);
      }
      return p.events;
    });
  } catch (err) {
    // A browser's refusal may carry no message (a full phone's QuotaExceededError): still said (reliability lane 1).
    return { ok: false, words: `${CLINIC_REFUSED} ${err?.message || `This phone could not save${err?.name ? ` (${err.name})` : ''}.`}` };
  }
  // Counted as taps: a clinic planned on the other phone and not here is added too, but is not a tap.
  const detail = { taps: read.file.events.filter((e) => !SETUP_TYPES.has(e.type)).length, events: recs.length, ...counts };
  await core.recordAs(actor, 'clinic.taps-added', null, detail);
  // #472 item 4: taps dated well after now on this phone (the saving phone's clock ran fast, by a day or
  // more) are added, as every tap is, and said in one line, so the person can check that phone's clock.
  // 12 hours are allowed: two phones a few minutes or hours apart on the same clinic day say nothing.
  const nowMs = Date.parse(core.now());
  const ahead = (recs || []).filter((r) => !SETUP_TYPES.has(r.type) && Date.parse(r.at) > nowMs + AHEAD_MS).length;
  const clock = ahead ? ` ${ahead === 1 ? '1 tap in this file is' : `${ahead} taps in this file are`} dated more than 12 hours after now on this phone. Check the clock on the phone that saved it.` : '';
  const two = twoWays.length ? ` ${twoWays.slice(0, 3).map(twoClosesWords).join(' ')}${twoWays.length > 3 ? ` And ${twoWays.length - 3} more: see Clinic day.` : ''}` : '';
  const limit = await limitDiffWords(core, read.file);
  return { ok: true, ...detail, ...(twoWays.length ? { closedTwoWays: twoWays.length } : {}), ...(limit ? { limitDiffers: true } : {}), words: `${addWords(detail)}${clock}${two}${limit ? ` ${limit}` : ''}` };
}

// ---- "this phone only" (#398) ----
// What a "Both sites" figure on this phone is counted from, in plain words. null: nothing to say (a
// device linked to its site's server holds every phone's taps, or there are fewer than two sites).
// example: the example site's made-up data. Otherwise: this phone's own taps (label 'this phone
// only'), or this phone's with other phones' files added ('this phone and files added'), and the
// sites it holds visit taps from, and those it holds none from. from, to: only taps in that period.
// period: the period's name in words ('Fri 15 Jan'); when it has no taps but the phone holds taps for
// other days, the words say so instead of "no clinic taps yet" (#448: right after a weekly combine).
// #487: a role that never combines (the clinic nurse: TRAINING card 2 item 6, "only the site lead's
// phone" adds the other phones' weekly files) is not invited to; it is told whose phone does.
export const combinesFiles = (role) => role !== 'clinic-nurse';
export function clinicScope({ events = [], entities = [], linked = false, example = false, from = null, to = null, period = null, combines = true } = {}) {
  if (linked) return null;
  const sites = (entities || []).filter((e) => e.type === 'site');
  if (sites.length < 2) return null;
  const both = sites.length === 2 ? 'both sites' : `all ${sites.length} sites`;
  if (example) return { kind: 'example', label: '', words: `Example data, made on this phone for ${both}. It is not taps from your phones.`, withTaps: sites.map((s) => s.name), without: [] };
  const ms = (v, none) => (v == null ? none : typeof v === 'number' ? v : Date.parse(v));
  const lo = ms(from, -Infinity); const hi = ms(to, Infinity);
  const byId = new Map((entities || []).map((e) => [e.id, e]));
  const siteOf = (id) => { let e = byId.get(id); let k = 0; while (e && e.type !== 'site' && k++ < 20) e = byId.get(e.parentId); return e?.type === 'site' ? e.id : null; };
  const sesPlace = new Map(); const aptSes = new Map(); const tapped = new Set(); const tappedEver = new Set(); let combined = false;
  for (const e of events || []) {
    if (!TAP_TYPES.has(e.type)) continue;
    if (typeof e.data?.pool === 'string') combined = true;
    if (e.type === 'session.planned' && !sesPlace.has(e.subject)) sesPlace.set(e.subject, e.data?.placeId);
    else if (e.type === 'appointment.booked' && !aptSes.has(e.subject)) aptSes.set(e.subject, e.data?.sessionId);
    else if (e.type === 'appointment.moved') aptSes.set(e.subject, e.data?.sessionId);
    else if (VISIT_TAPS.has(e.type)) {
      const site = siteOf(sesPlace.get(aptSes.get(e.subject)));
      if (!site) continue;
      tappedEver.add(site);
      const t = Date.parse(e.at);
      if (t >= lo && t < hi) tapped.add(site);
    }
  }
  const withTaps = sites.filter((s) => tapped.has(s.id)).map((s) => s.name);
  const without = sites.filter((s) => !tapped.has(s.id)).map((s) => s.name);
  const none = without.length && withTaps.length ? `, none from ${andList(without)}` : '';
  // #448: none in this period, but taps for other days are here (say so; never a bare "yet").
  const elsewhere = withTaps.length ? [] : sites.filter((s) => tappedEver.has(s.id)).map((s) => s.name);
  const otherDays = elsewhere.length ? `No clinic taps for ${period || 'these dates'}. Taps from ${andList(elsewhere)} are here for other days: see A month or the Monthly report.` : '';
  if (combined) {
    return { kind: 'combined', label: 'this phone and files added', withTaps, without,
      words: otherDays ? `This phone and the clinic taps added from other phones. ${otherDays} A phone whose file was not added is not counted.`
        : `This phone and the clinic taps added from other phones: ${withTaps.length ? `taps from ${andList(withTaps)}${none}` : 'no clinic taps yet'}. A phone whose file was not added is not counted.` };
  }
  const addWords = combines ? `To count ${both}, add the other phones’ clinic taps on the Data page.` : `Only the site lead’s phone adds the other phones’ files, to count ${both}.`;
  return { kind: 'phone', label: 'this phone only', withTaps, without,
    words: otherDays ? `This phone only. ${otherDays} ${addWords}`
      : `This phone only: ${withTaps.length ? `it holds clinic taps from ${andList(withTaps)}${none}` : 'it holds no clinic taps yet'}. ${addWords}` };
}
export { allSitesName };

// A site day ('YYYY-MM-DD') in short words, "Fri 8 Jan": spelled from fixed names (as reporting/logic.js
// does), so no screen pins a locale for dates (#41) and every phone says the same day the same way.
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dayWords(day) {
  const d = new Date(`${day}T12:00:00Z`);
  return `${DAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]}`;
}

// What a page needs to say it: the scope for this device, read from what it holds. ctx: the app's
// context (core, site). day: 'YYYY-MM-DD' at the site, or from, to: the period of the figures.
export async function scopeFor(ctx, { day = null, from = null, to = null } = {}) {
  if (ctx.site || ctx.storage === 'site') return null;
  const [events, entities, gen] = await Promise.all([ctx.core.events(), ctx.core.listEntities(), ctx.core.getMeta('generator', null)]);
  if (day) {
    const off = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    from = localInstant(day, '00:00', off); to = localInstant(addDays(day, 1), '00:00', off);
  }
  const period = day ? dayWords(day) : null;
  return clinicScope({ events, entities, example: !!gen, from, to, period, combines: combinesFiles(ctx.role) });
}
