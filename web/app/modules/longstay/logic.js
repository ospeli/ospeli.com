// Mental health and long-stay beds (area A9): pure functions. Derive the two wards from the event
// log, work out each measure and run each guide rule. No screen code, no storage, no clock: `now`
// is passed in.
//
// Operations only. Ospeli records what people decided and what they saw: who is in which bed, the
// team's planned date for leaving, what the stay is waiting for (a named wait, never a clinical
// reason), leave out and back as a place and times, and leaving. It never records a diagnosis,
// clinical detail, a risk score, observations, legal status or anything about the patient's mind,
// and it never decides leave, readiness to leave or who goes first. A patient is a code (the shared
// patient code, core/codes.js). Every event records the role that acted, never a person.
//
// The wards. The example hospital's bed board has only acute wards (a mental health or long-stay
// ward there is a core change for the lead: wards with a unit type in core/generator.js). Until it
// has them, the two wards and their beds are kept here as configuration, and their state comes
// only from longstay.* events.

import { MIN, HOUR, DAY } from '../../core/kit.js';

export const CODE_KIND = 'longstay-stay';
export const GUIDE_SUBJECT = 'longstay-guide';
// Example setting: two fictional wards. A site sets its own.
export const UNITS = [
  { id: 'm1', name: 'Ward M1 (adult mental health)', short: 'Ward M1', beds: 12 },
  { id: 'm2', name: 'Ward M2 (rehabilitation and long-stay)', short: 'Ward M2', beds: 10 },
];
export const BEDS = UNITS.flatMap((u) => Array.from({ length: u.beds }, (_, i) => ({ id: `ls-${u.id}-bed-${String(i + 1).padStart(2, '0')}`, unitId: u.id, word: `${u.short} bed ${i + 1}` })));
export const BED_IDS = BEDS.map((b) => b.id);
export const bedWord = (id) => BEDS.find((b) => b.id === id)?.word || 'A bed';
export const unitOf = (bedId) => BEDS.find((b) => b.id === bedId)?.unitId || null;

// Where an admission came from: the shared code's "service". Example set.
export const FROM = { community: 'From the community', ed: 'Emergency department', 'acute-ward': 'An acute ward', 'other-hospital': 'Another hospital' };
// Where a patient is while on leave: a place only. No leave type, reason, condition or risk.
export const LEAVE_PLACES = { home: 'Home', family: 'Family or carer\'s home', community: 'Out in the community', other: 'Elsewhere' };
// What a stay past its planned date is waiting for: named waits, never a clinical reason. Starting
// list after the reason groups in Teale 2024 (PMID 38582904); a site agrees its own.
export const WAIT_TYPES = {
  placement: 'Waiting for a placement',
  funding: 'Waiting for funding',
  housing: 'Waiting for housing',
  'community-support': 'Waiting for community support',
  'placement-assessment': 'Waiting for a placement assessment',
  'family-carer': 'Waiting for family or carer arrangements',
  'home-area-bed': 'Waiting for a bed in the home area',
  'outside-decision': 'Waiting for an outside decision',
  other: 'Other',
};
// Where a patient went on leaving.
export const LEFT_TO = { home: 'Home', placement: 'A placement (residential or nursing care)', 'other-hospital': 'Another hospital', other: 'Other' };
// Why a bed is closed (no staffing reason and nothing about a patient).
export const CLOSE_REASONS = { repair: 'Repair to the room', clean: 'Deep clean', other: 'Other' };

// Example settings, not standards. A site sets its own.
export const NO_WAIT_TYPE_DAYS = 2;
export const NO_ACTION_DAYS = 14;
export const UNDO_MINUTES = 10;
export const LEAVE_MAX_DAYS = 14;

// Events a person can undo (their own tap, within UNDO_MINUTES), and the command that wrote each.
export const UNDOABLE = {
  'longstay.admitted': 'ospeli_longstay_admit', 'longstay.planned-set': 'ospeli_longstay_planned_set', 'longstay.planned-cleared': 'ospeli_longstay_planned_set',
  'longstay.wait-set': 'ospeli_longstay_wait_set', 'longstay.wait-cleared': 'ospeli_longstay_wait_set', 'longstay.leave-out': 'ospeli_longstay_leave_out',
  'longstay.leave-back': 'ospeli_longstay_leave_back', 'longstay.left': 'ospeli_longstay_left', 'longstay.bed-closed': 'ospeli_longstay_bed_close',
  'longstay.bed-reopened': 'ospeli_longstay_bed_reopen',
};
export const MODULE_TYPES = [...Object.keys(UNDOABLE), 'longstay.undone', 'longstay.guide-set'];
export const READ_TYPES = [...MODULE_TYPES, 'code.opened', 'code.closed'];

const ms = (iso) => Date.parse(iso);
const isIso = (x) => typeof x === 'string' && x.length <= 40 && !Number.isNaN(Date.parse(x));
const isDate = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(`${x}T00:00:00Z`)) && new Date(`${x}T00:00:00Z`).toISOString().slice(0, 10) === x;
// The keys an event touches: its subject and the bed it names. Undo only when nothing later touched them.
export const touches = (e) => [e.subject, e.data?.bedId].filter((x) => typeof x === 'string');

export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'longstay.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

// The moment a stay goes past its planned date: the midnight after that date, site time.
export const delayStart = (date, offsetMinutes = 0) => ms(`${date}T00:00:00.000Z`) + DAY - offsetMinutes * MIN;

// Replay the log. Returns { beds: Map(bedId -> bed), stays: Map(code -> stay), undone: Set(seq) }.
// A bed: { id, word, unitId, closed, reason, closedSince, code, since, onLeave }.
// A stay: { code, from, openedAt, state: waiting|in|left|ended, bedId, unitId, admittedAt, plannedDate,
//   plannedSetAt, waitType, waitSince, leave: { place, out, dueBack } | null, leftAt, to }.
// onStep(at, beds) is called before each event is applied (for time-weighted measures).
export function deriveWard(events, { onStep = null } = {}) {
  const undone = new Set();
  for (const e of events) if (e.type === 'longstay.undone' && Number.isInteger(e.data?.seq)) undone.add(e.data.seq);
  const beds = new Map(BEDS.map((b) => [b.id, { id: b.id, word: b.word, unitId: b.unitId, closed: false, reason: null, closedSince: null, code: null, since: null, onLeave: false }]));
  const stays = new Map();
  for (const e of events) {
    if (e.seq != null && undone.has(e.seq)) continue;
    if (!e.type.startsWith('longstay.') && !e.type.startsWith('code.')) continue;
    const d = e.data || {};
    if (onStep) onStep(e.at, beds);
    const bed = beds.get(e.subject);
    const stay = stays.get(e.subject);
    const inBed = stay && stay.state === 'in' ? beds.get(stay.bedId) : null;
    switch (e.type) {
      case 'code.opened':
        if (d.kind === CODE_KIND && FROM[d.service] && !stays.has(e.subject)) {
          stays.set(e.subject, { code: e.subject, from: d.service, openedAt: e.at, state: 'waiting', bedId: null, unitId: null, admittedAt: null,
            plannedDate: null, plannedSetAt: null, waitType: null, waitSince: null, leave: null, leftAt: null, to: null });
        }
        break;
      case 'code.closed': if (stay && stay.state === 'waiting') stay.state = 'ended'; break;
      case 'longstay.bed-closed': if (bed && !bed.closed && !bed.code) Object.assign(bed, { closed: true, reason: CLOSE_REASONS[d.reason] ? d.reason : 'other', closedSince: e.at }); break;
      case 'longstay.bed-reopened': if (bed && bed.closed) Object.assign(bed, { closed: false, reason: null, closedSince: e.at }); break;
      case 'longstay.admitted': {
        const b = beds.get(d.bedId);
        if (!stay || stay.state !== 'waiting' || !b || b.closed || b.code) break;
        // An opening census (synthetic history only) carries the earlier admission time.
        const admittedAt = isIso(d.since) && ms(d.since) < ms(e.at) ? new Date(ms(d.since)).toISOString() : e.at;
        Object.assign(stay, { state: 'in', bedId: b.id, unitId: b.unitId, admittedAt });
        Object.assign(b, { code: stay.code, since: admittedAt, onLeave: false });
        break;
      }
      case 'longstay.planned-set': if (inBed && isDate(d.date)) Object.assign(stay, { plannedDate: d.date, plannedSetAt: e.at }); break;
      case 'longstay.planned-cleared': if (inBed) Object.assign(stay, { plannedDate: null, plannedSetAt: e.at, waitType: null, waitSince: null }); break;
      case 'longstay.wait-set': if (inBed && stay.plannedDate && WAIT_TYPES[d.waitType]) Object.assign(stay, { waitType: d.waitType, waitSince: e.at }); break;
      case 'longstay.wait-cleared': if (inBed) Object.assign(stay, { waitType: null, waitSince: null }); break;
      case 'longstay.leave-out':
        if (inBed && !stay.leave && LEAVE_PLACES[d.place] && isIso(d.dueBack)) { stay.leave = { place: d.place, out: e.at, dueBack: d.dueBack }; inBed.onLeave = true; }
        break;
      case 'longstay.leave-back': if (inBed && stay.leave) { stay.leave = null; inBed.onLeave = false; } break;
      case 'longstay.left':
        if (!inBed) break;
        Object.assign(inBed, { code: null, since: e.at, onLeave: false });
        Object.assign(stay, { state: 'left', leftAt: e.at, to: LEFT_TO[d.to] ? d.to : 'other', leave: null });
        break;
      default: break;
    }
  }
  return { beds, stays, undone };
}

// Counts right now (all beds, or one ward's). A bed on leave is held: occupied, and counted beside it.
export function countsOf(beds, unitId = null) {
  const all = [...beds.values()].filter((b) => !unitId || b.unitId === unitId);
  const open = all.filter((b) => !b.closed);
  return { beds: all.length, open: open.length, closed: all.length - open.length, occupied: open.filter((b) => b.code).length,
    onLeave: open.filter((b) => b.code && b.onLeave).length, free: open.filter((b) => !b.code).length };
}

const round1 = (x) => Math.round(x * 10) / 10;
const round2 = (x) => Math.round(x * 100) / 100;

// KPI 1: bed occupancy (average). Occupied bed-hours (a bed on leave is held, so counted) over open
// bed-hours (closed beds left out), in the period. Beside it: bed-hours on leave.
export function occupancy(events, { since, until }) {
  const s = ms(since); const u = ms(until);
  let last = null; let occupied = 0; let open = 0; let leave = 0;
  const add = (to, beds) => {
    const from = Math.max(last ?? s, s); const end = Math.min(to, u);
    if (end > from) {
      const hrs = (end - from) / HOUR;
      for (const b of beds.values()) {
        if (b.closed) continue;
        open += hrs;
        if (b.code) occupied += hrs;
        if (b.code && b.onLeave) leave += hrs;
      }
    }
    last = Math.max(last ?? -Infinity, to);
  };
  const { beds } = deriveWard(events.filter((e) => ms(e.at) < u), { onStep: (at, b) => add(ms(at), b) });
  add(u, beds);
  return { value: open ? occupied / open : null, numerator: round2(occupied), denominator: round2(open), leaveHours: round2(leave) };
}

// KPI 2: delayed discharge days. For each stay with a planned date, the days from the midnight after
// that date (site time) to leaving, or to the period end if still in, inside the period; summed.
// By the wait type recorded last ("none" when no wait type was recorded).
export function delayDays(events, { since, until, offsetMinutes = 0 }) {
  const s = ms(since); const u = ms(until);
  const { stays } = deriveWard(events.filter((e) => ms(e.at) < u));
  let total = 0; let patients = 0; const by = {};
  for (const x of stays.values()) {
    if (!x.plannedDate || !x.admittedAt) continue;
    const from = Math.max(delayStart(x.plannedDate, offsetMinutes), s);
    const to = Math.min(x.leftAt ? ms(x.leftAt) : u, u);
    if (to <= from) continue;
    const days = (to - from) / DAY;
    total += days; patients += 1;
    const k = x.waitType || 'none';
    by[k] = (by[k] || 0) + days;
  }
  return { value: patients ? round1(total) : null, patients, byWaitType: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, round1(v)])) };
}

// KPI 3: patients past their planned date at a moment, out of the patients in (on leave included).
export function delayedNow(events, { at, offsetMinutes = 0 }) {
  const { stays } = deriveWard(events.filter((e) => ms(e.at) <= ms(at)));
  const inNow = [...stays.values()].filter((x) => x.state === 'in');
  const n = inNow.filter((x) => x.plannedDate && delayStart(x.plannedDate, offsetMinutes) <= ms(at)).length;
  return { value: inNow.length ? n / inNow.length : null, numerator: n, denominator: inNow.length };
}

// Stays past their planned date now, longest past first.
export function delaysNow(stays, now, offsetMinutes = 0) {
  const n = ms(now);
  return [...stays.values()].filter((x) => x.state === 'in' && x.plannedDate && delayStart(x.plannedDate, offsetMinutes) <= n)
    .map((x) => ({ ...x, pastMs: n - delayStart(x.plannedDate, offsetMinutes), daysPast: Math.floor((n - delayStart(x.plannedDate, offsetMinutes)) / DAY), daysIn: Math.floor((n - ms(x.admittedAt)) / DAY) }))
    .sort((a, b) => b.pastMs - a.pastMs || (a.code < b.code ? -1 : 1));
}

// ---- guide rules: fixed and checkable, one switch for all. A rule suggests; a person decides. ----
export const GUIDE_RULES = [
  { id: 'no-wait-type', words: `Past the planned date for ${NO_WAIT_TYPE_DAYS} days or more with no wait recorded: record what the stay is waiting for, so the wait can be chased.`,
    basis: `${NO_WAIT_TYPE_DAYS} days is an example setting, not a standard; a site sets its own. Naming the wait in consistent terms follows Teale AL et al., Int J Ment Health Syst 2024;18:14, PMID 38582904.` },
  { id: 'no-action', words: `Past the planned date for ${NO_ACTION_DAYS} days or more with no open follow-up action: consider raising one at the delays review.`,
    basis: `${NO_ACTION_DAYS} days is an example setting, not a standard; a site sets its own. The team decides whether an action is needed.` },
];

export function ruleNoWaitType(stays, now, offsetMinutes = 0) {
  const over = delaysNow(stays, now, offsetMinutes).filter((x) => !x.waitType && x.pastMs >= NO_WAIT_TYPE_DAYS * DAY);
  return over.length ? { rule: 'no-wait-type', codes: over.map((x) => ({ code: x.code, daysPast: x.daysPast })) } : null;
}
// actions: the shared action object's derived actions ({ status, sources }).
export function ruleNoAction(stays, actions, now, offsetMinutes = 0) {
  const answered = new Set(actions.filter((a) => a.status === 'open' || a.status === 'in-progress').flatMap((a) => a.sources.filter((s) => s.kind === 'other').map((s) => s.id)));
  const over = delaysNow(stays, now, offsetMinutes).filter((x) => x.pastMs >= NO_ACTION_DAYS * DAY && !answered.has(x.code));
  return over.length ? { rule: 'no-action', codes: over.map((x) => ({ code: x.code, daysPast: x.daysPast })) } : null;
}
