// Infection prevention operations (area C3): pure functions. Derive the module's records from the
// event log, compute each measure, run each guide rule. No screen code, no storage, no clock: the
// caller passes `now` in.
//
// Operations only. An audit round counts what an observer saw in an AREA (hand hygiene done or
// missed at each opportunity; environment items met or not), never who. An isolation room has a
// state (free, in use, being cleaned, closed), never who is in it or why. Nothing here holds or
// infers a patient's infection status or diagnosis, and nothing here decides anything clinical.
// The operational checks follow the World Health Organization's core components of infection
// prevention and control programmes (2016; component 6: monitoring, audit and feedback) as their
// basis; the hand hygiene count follows the WHO "My 5 Moments for Hand Hygiene" observation method.
//
// Events (subject in brackets):
//   ipc.round-recorded (ipc-00001)  hand hygiene: { audit: 'hand-hygiene', areaId, opportunities, done, minutes }
//                                   environment:  { audit: 'environment', areaId, items: { <itemId>: met | not-met | not-seen } }
//   ipc.round-voided   (ipc-00001)  { reason }   a round entered by mistake; left out of every measure
//   ipc.room-state     (iso-a1-1)   { state, reason? }   reason only with "closed"
//   ipc.round-asked    (ask-00001)  { areaId, audit, reason, sourceRule? }   a round asked for; answered by the next round there
//   ipc.guide-set      (ipc-guide)  { on }

import { localDate, weekdayOf } from '../../core/slots.js';

export const GUIDE_SUBJECT = 'ipc-guide';
export const ROUND_ID_PATTERN = '^ipc-[0-9]{5,}$';
export const ASK_ID_PATTERN = '^ask-[0-9]{5,}$';
export const EVENT_TYPES = ['ipc.round-recorded', 'ipc.round-voided', 'ipc.room-state', 'ipc.round-asked', 'ipc.guide-set'];

export const AUDITS = { 'hand-hygiene': 'Hand hygiene', environment: 'Environment' };
export const AUDIT_IDS = Object.keys(AUDITS);
// The environment checklist: things anyone can see in an area, met or not. Example items, set locally.
export const ENV_ITEMS = [
  { id: 'sink', word: 'Hand-wash sink clear, with soap and paper towels' },
  { id: 'hand-rub', word: 'Alcohol hand rub at the point of care' },
  { id: 'gloves-aprons', word: 'Gloves and aprons stocked' },
  { id: 'sharps', word: 'Sharps bins closed and below the fill line' },
  { id: 'waste', word: 'Waste in the right bags, bins not overfull' },
  { id: 'clean-used', word: 'Clean and used items kept apart' },
  { id: 'equipment', word: 'Shared equipment cleaned and marked clean' },
  { id: 'surfaces', word: 'Floors and surfaces visibly clean' },
];
export const ENV_ITEM_IDS = ENV_ITEMS.map((i) => i.id);
export const ITEM_RESULTS = { met: 'Met', 'not-met': 'Not met', 'not-seen': 'Not seen' };
export const MAX_OPPORTUNITIES = 200;
export const MINUTES_PICKS = [10, 20, 30, 45, 60];
export const VOID_REASONS = ['Entered by mistake', 'Wrong area', 'Counted twice'];
export const VOID_DAYS = 7; // a round can be taken back for this many days. Example setting, not a standard.
export const ASK_REASONS = ['Not audited this month', 'Asked by the infection prevention lead', 'Repeat after a low score', 'Follow-up after an action'];

// Isolation rooms: a room and its state, never who is in it or why.
export const ROOM_STATES = {
  free: { word: 'Free and clean' },
  'in-use': { word: 'In use' },
  cleaning: { word: 'Being cleaned' },
  closed: { word: 'Closed' },
};
export const ROOM_STATE_IDS = Object.keys(ROOM_STATES);
export const CLOSE_REASONS = ['Ventilation fault', 'Door or seal fault', 'Repair work', 'Deep clean', 'Other'];
// The example hospital's isolation rooms: two on each ward, two in the emergency department.
// Fictional; a site lists its own.
const WARD_IDS = ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'];
export const ISOLATION_ROOMS = [
  ...WARD_IDS.flatMap((w) => [1, 2].map((n) => ({ id: `iso-${w.slice(5)}-${n}`, name: `Isolation room ${n}`, placeId: w }))),
  { id: 'iso-ed-1', name: 'Isolation room 1', placeId: 'dept-emergency' },
  { id: 'iso-ed-2', name: 'Isolation room 2', placeId: 'dept-emergency' },
];
export const ROOM_IDS = ISOLATION_ROOMS.map((r) => r.id);
// Areas audited: every ward, and these departments. Example list, set locally.
export const AUDIT_DEPARTMENTS = ['dept-emergency', 'dept-theatres', 'dept-outpatients'];
// The guide's "not audited this month" waits until this day of the month. Example setting, not a standard.
export const ASK_FROM_DAY = 10;
const NIGHT_FROM = 19;
const NIGHT_UNTIL = 7;

const MIN = 60e3;
const ROUND_ID = new RegExp(ROUND_ID_PATTERN);
const ASK_ID = new RegExp(ASK_ID_PATTERN);
const PLAIN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const isInt = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;

export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'ipc.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

// Replay the log. Readers are strict: an event that is not the right shape (an edited import) is left out.
export function deriveIpc(events) {
  const rounds = new Map();
  const rooms = new Map();
  const asks = [];
  for (const e of events) {
    const d = e?.data || {};
    if (e.type === 'ipc.round-recorded') {
      if (!ROUND_ID.test(e.subject) || rounds.has(e.subject) || !PLAIN_ID.test(d.areaId || '')) continue;
      const base = { id: e.subject, audit: d.audit, areaId: d.areaId, at: e.at, byRole: e.actorRole, voided: null };
      if (d.audit === 'hand-hygiene') {
        if (!isInt(d.opportunities, 1, MAX_OPPORTUNITIES) || !isInt(d.done, 0, d.opportunities) || !isInt(d.minutes, 1, 240)) continue;
        rounds.set(e.subject, { ...base, opportunities: d.opportunities, done: d.done, missed: d.opportunities - d.done, minutes: d.minutes });
      } else if (d.audit === 'environment') {
        const items = {};
        for (const id of ENV_ITEM_IDS) if (Object.hasOwn(ITEM_RESULTS, d.items?.[id])) items[id] = d.items[id];
        const met = Object.values(items).filter((x) => x === 'met').length;
        const notMet = Object.values(items).filter((x) => x === 'not-met').length;
        if (!met && !notMet) continue;
        rounds.set(e.subject, { ...base, items, met, notMet, notSeen: Object.values(items).filter((x) => x === 'not-seen').length });
      }
    } else if (e.type === 'ipc.round-voided') {
      const r = rounds.get(e.subject);
      if (r && !r.voided && VOID_REASONS.includes(d.reason)) r.voided = { reason: d.reason, at: e.at, byRole: e.actorRole };
    } else if (e.type === 'ipc.room-state') {
      if (!ROOM_IDS.includes(e.subject) || !Object.hasOwn(ROOM_STATES, d.state)) continue;
      const was = rooms.get(e.subject);
      if (was?.state === d.state && was?.reason === (d.state === 'closed' ? d.reason : null)) continue;
      if (d.state === 'closed' && !CLOSE_REASONS.includes(d.reason)) continue;
      rooms.set(e.subject, { state: d.state, reason: d.state === 'closed' ? d.reason : null, since: was?.state === d.state ? was.since : e.at, byRole: e.actorRole });
    } else if (e.type === 'ipc.round-asked') {
      if (!ASK_ID.test(e.subject) || asks.some((a) => a.id === e.subject) || !PLAIN_ID.test(d.areaId || '') || !AUDIT_IDS.includes(d.audit) || !ASK_REASONS.includes(d.reason)) continue;
      asks.push({ id: e.subject, areaId: d.areaId, audit: d.audit, reason: d.reason, sourceRule: typeof d.sourceRule === 'string' && GUIDE_RULES.some((g) => g.id === d.sourceRule) ? d.sourceRule : null, at: e.at, byRole: e.actorRole });
    }
  }
  const list = [...rounds.values()];
  const live = list.filter((r) => !r.voided);
  // An ask is answered by the first round of that audit in that area at or after it (a voided round does not answer).
  for (const a of asks) {
    const r = live.find((x) => x.areaId === a.areaId && x.audit === a.audit && x.at >= a.at);
    a.answeredBy = r ? r.id : null;
    a.answeredAt = r ? r.at : null;
  }
  return { rounds, list, live, rooms, asks };
}

export const nextId = (events, type, prefix) => {
  let max = 0;
  for (const e of events) {
    const m = e.type === type ? new RegExp(`^${prefix}-(\\d{5,})$`).exec(e.subject) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(5, '0')}`;
};

const inPeriod = (r, since, until) => (since == null || r.at >= since) && (until == null || r.at < until);
const localHour = (iso, off) => new Date(Date.parse(iso) + off * MIN).getUTCHours();
// The calendar month of a site's date: [first day 00:00, first day of next month 00:00) as instants.
export function monthBounds(date, offsetMinutes = 0) {
  const [y, m] = date.split('-').map(Number);
  const start = Date.UTC(y, m - 1, 1) - offsetMinutes * MIN;
  const end = Date.UTC(y, m, 1) - offsetMinutes * MIN;
  return { since: new Date(start).toISOString(), until: new Date(end).toISOString(), month: date.slice(0, 7) };
}

// ---- the measures ----
// Hand hygiene compliance: actions done / opportunities observed, with the observation coverage
// beside it (rounds, minutes watched, rounds at night and at weekends), so a high score from a few
// daytime rounds is not mistaken for a high score.
export function handHygiene(view, { since = null, until = null, areaId = null, offsetMinutes = 0 } = {}) {
  const rs = view.live.filter((r) => r.audit === 'hand-hygiene' && inPeriod(r, since, until) && (!areaId || r.areaId === areaId));
  const numerator = rs.reduce((n, r) => n + r.done, 0);
  const denominator = rs.reduce((n, r) => n + r.opportunities, 0);
  const local = (r) => localDate(r.at, offsetMinutes);
  return {
    value: denominator ? numerator / denominator : null, numerator, denominator, rounds: rs.length,
    minutes: rs.reduce((n, r) => n + r.minutes, 0),
    night: rs.filter((r) => { const h = localHour(r.at, offsetMinutes); return h >= NIGHT_FROM || h < NIGHT_UNTIL; }).length,
    weekend: rs.filter((r) => weekdayOf(local(r)) > 5).length,
  };
}
// Environment audit score: items met / items checked (met or not met). "Not seen" is counted beside.
export function environmentScore(view, { since = null, until = null, areaId = null } = {}) {
  const rs = view.live.filter((r) => r.audit === 'environment' && inPeriod(r, since, until) && (!areaId || r.areaId === areaId));
  const numerator = rs.reduce((n, r) => n + r.met, 0);
  const denominator = rs.reduce((n, r) => n + r.met + r.notMet, 0);
  const failed = {};
  for (const r of rs) for (const [id, v] of Object.entries(r.items)) if (v === 'not-met') failed[id] = (failed[id] || 0) + 1;
  return { value: denominator ? numerator / denominator : null, numerator, denominator, rounds: rs.length, notSeen: rs.reduce((n, r) => n + r.notSeen, 0), failed };
}
// Isolation room availability, now: rooms free and clean / rooms in service (not closed, state recorded).
export function isolationAvailability(view, rooms = ISOLATION_ROOMS) {
  const st = rooms.map((r) => view.rooms.get(r.id)?.state ?? null);
  const numerator = st.filter((s) => s === 'free').length;
  const closed = st.filter((s) => s === 'closed').length;
  const notRecorded = st.filter((s) => s == null).length;
  const denominator = st.length - closed - notRecorded;
  return { value: denominator ? numerator / denominator : null, numerator, denominator, closed, notRecorded, inUse: st.filter((s) => s === 'in-use').length, cleaning: st.filter((s) => s === 'cleaning').length };
}
// Areas audited this month: areas with at least one hand hygiene round in the site's calendar month / areas on the list.
export function areasAudited(view, { areas, today, offsetMinutes = 0, audit = 'hand-hygiene' }) {
  const { since, until } = monthBounds(today, offsetMinutes);
  const done = new Set(view.live.filter((r) => r.audit === audit && inPeriod(r, since, until)).map((r) => r.areaId));
  const ids = areas.map((a) => a.id);
  const audited = ids.filter((id) => done.has(id));
  return { value: ids.length ? audited.length / ids.length : null, numerator: audited.length, denominator: ids.length, notAudited: ids.filter((id) => !done.has(id)) };
}

// ---- the guide: fixed rules, not a model. They suggest; a person decides. ----
const BASIS = 'Monitoring, audit and feedback is core component 6 of the World Health Organization\'s core components of infection prevention and control programmes (2016), named as the basis for the check, not as a target.';
export const GUIDE_RULES = [
  { id: 'area-not-audited', name: 'An area has no hand hygiene round this month',
    when: `From day ${ASK_FROM_DAY} of the month, an area on the list has no hand hygiene round yet this calendar month (the site's calendar), and no round is already asked for there.`,
    suggests: 'An infection prevention nurse asks for a round in that area (it shows on the ward\'s audit screen). A person decides; an agent may only propose it.',
    basis: `${BASIS} One round a month per area and day ${ASK_FROM_DAY} are example settings, not standards.` },
  { id: 'no-isolation-room-free', name: 'No isolation room is free',
    when: 'Every isolation room with a recorded state is in use, being cleaned or closed, and at least one is recorded.',
    suggests: 'The patient flow coordinator and the infection prevention nurse look at room use together: rooms waiting for a clean, and rooms closed for a fault. Advice only; Ospeli does not say who needs a room.',
    basis: 'Local definition: an operational check of room state only. No published standard sets it.' },
];

export function ruleAreaNotAudited(view, { areas, today, offsetMinutes = 0, fromDay = ASK_FROM_DAY }) {
  if (Number(today.slice(8, 10)) < fromDay) return [];
  const { notAudited } = areasAudited(view, { areas, today, offsetMinutes });
  const asked = new Set(view.asks.filter((a) => !a.answeredBy && a.audit === 'hand-hygiene').map((a) => a.areaId));
  const name = new Map(areas.map((a) => [a.id, a.name]));
  return notAudited.filter((id) => !asked.has(id)).map((areaId) => ({
    rule: 'area-not-audited', id: `area-not-audited:${areaId}`, areaId,
    text: `${name.get(areaId) || areaId}: no hand hygiene round yet this month.`,
    why: `No hand hygiene round recorded in ${areaId} since the 1st of this month (the site's calendar), and none asked for.`,
    basis: GUIDE_RULES[0].basis,
    propose: { command: 'ospeli_ipc_round_ask', input: { areaId, audit: 'hand-hygiene', reason: 'Not audited this month', sourceRule: 'area-not-audited' } },
  }));
}
export function ruleNoIsolationFree(view, rooms = ISOLATION_ROOMS) {
  const a = isolationAvailability(view, rooms);
  if (!a.denominator && !a.closed) return [];
  if (a.numerator > 0) return [];
  return [{ rule: 'no-isolation-room-free', id: 'no-isolation-room-free', text: `No isolation room is free: ${a.inUse} in use, ${a.cleaning} being cleaned, ${a.closed} closed.`,
    why: `${rooms.length - a.notRecorded} rooms with a recorded state; none is free and clean.`, basis: GUIDE_RULES[1].basis, propose: null }];
}
