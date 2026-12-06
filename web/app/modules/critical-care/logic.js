// Critical care capacity (area A8): pure functions. Derive the unit from the event log, work out
// each measure and run each guide rule. No screen code, no storage, no clock: `now` is passed in.
//
// Operations only. Ospeli records what people decided: it never decides admission to the unit,
// readiness to step down, or which patient goes first. No severity score, diagnosis or clinical
// detail is held anywhere. A patient is a code (the shared patient code, core/codes.js). Every
// event records the role that acted, never a person. Measures the unit's flow, never a clinician.
//
// The unit's beds. The example hospital's bed board has no critical care unit yet (that is a core
// change for the lead: a ward with its beds in core/generator.js). Until it has one, the unit's
// eight beds are kept here as configuration, and their state comes only from critcare.* events.

import { median, MIN, HOUR, DAY } from '../../core/kit.js';

export const CODE_KIND = 'critical-care-stay';
export const GUIDE_SUBJECT = 'critcare-guide';
export const UNIT_NAME = 'Critical care unit';
// Example setting: eight beds. A site sets its own.
export const BEDS = Array.from({ length: 8 }, (_, i) => ({ id: `ccu-bed-${String(i + 1).padStart(2, '0')}`, word: `Bed ${i + 1}` }));
export const BED_IDS = BEDS.map((b) => b.id);
export const bedWord = (id) => BEDS.find((b) => b.id === id)?.word || 'A bed';

// Where a referral came from: a pick list (the shared code's "service"). Example set.
export const FROM = { ed: 'Emergency department', theatres: 'Operating theatres', ward: 'A ward', 'other-hospital': 'Another hospital' };
// Why a bed is closed. No staffing reason on purpose: a bed with no staff stays open and is marked not staffed.
export const CLOSE_REASONS = { equipment: 'Equipment fault', 'infection-clean': 'Infection control clean', estates: 'Repair to the bed space', other: 'Other' };
// Where a patient went on leaving the unit.
export const DESTINATIONS = { ward: 'A ward (step down)', 'transfer-out': 'Transfer to another hospital', other: 'Other' };
// Why a transfer out happened. no-bed and no-staff are capacity reasons.
export const TRANSFER_REASONS = { 'no-bed': 'No bed here', 'no-staff': 'No staff here', 'specialist-care': 'Specialist care elsewhere', other: 'Other' };
// How a referral ended without a bed here. no-bed and no-staff are capacity reasons.
export const END_REASONS = { 'no-bed': 'Turned away: no bed', 'no-staff': 'Turned away: no staff', 'not-needed': 'No longer needed (team decision)', other: 'Other' };
export const CAPACITY = new Set(['no-bed', 'no-staff']);
// Admissions expected: when a held bed's patient is expected (minutes from now; a pick, never typed).
export const HOLD_IN = { 30: 'Within 30 min', 60: 'Within 1 hour', 120: 'Within 2 hours', 240: 'Within 4 hours' };
export const HOLD_MINUTES = Object.keys(HOLD_IN).map(Number);
// Why a hold ended without the patient coming into that bed.
export const RELEASE_REASONS = { 'not-coming': 'Not coming now (team decision)', 'bed-needed': 'Bed needed for another patient', other: 'Other' };

// Example settings, not standards. A site sets its own.
export const STEP_DOWN_LIMIT_HOURS = 4;
export const OUT_OF_HOURS = { from: 22, to: 7 }; // local hours: 22:00 to 06:59
export const MIN_MOVES = 10; // guide rule 2 stays silent below this many moves to a ward in either period
export const UNDO_MINUTES = 10;

// Events a person can undo (within UNDO_MINUTES), and the command that wrote each.
export const UNDOABLE = {
  'critcare.bed-staffed': 'ospeli_critcare_set_staffed', 'critcare.bed-unstaffed': 'ospeli_critcare_set_staffed',
  'critcare.bed-closed': 'ospeli_critcare_close_bed', 'critcare.bed-reopened': 'ospeli_critcare_reopen_bed',
  'critcare.admitted': 'ospeli_critcare_admit', 'critcare.ready': 'ospeli_critcare_mark_ready', 'critcare.ready-withdrawn': 'ospeli_critcare_withdraw_ready',
  'critcare.ward-bed-asked': 'ospeli_critcare_ward_bed_asked', 'critcare.ward-bed-offered': 'ospeli_critcare_ward_bed_offered', 'critcare.left': 'ospeli_critcare_record_left', 'critcare.referral-ended': 'ospeli_critcare_end_referral',
  'critcare.bed-held': 'ospeli_critcare_hold_bed', 'critcare.hold-released': 'ospeli_critcare_release_hold',
};
export const MODULE_TYPES = [...Object.keys(UNDOABLE), 'critcare.undone', 'critcare.guide-set'];
export const READ_TYPES = [...MODULE_TYPES, 'code.opened', 'code.closed'];

const ms = (iso) => Date.parse(iso);
// The keys an event touches: its subject and the bed it names. An undo is allowed only when nothing
// later touched the same keys, so an undo can never leave the unit in a state nobody recorded.
export const touches = (e) => [e.subject, e.data?.bedId].filter((x) => typeof x === 'string');

export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'critcare.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

// Replay the log. Returns { beds: Map(bedId -> bed), stays: Map(code -> stay), undone: Set(seq) }.
// A bed: { id, word, staffed, staffedSince, closed, reason, closedSince, code, since, heldFor, heldAt, expectedAt }.
// A stay: { code, from, source, referredAt, state: waiting|in-unit|left|ended, bedId, admittedAt,
//   readyAt, wardAskedAt, wardId, offeredAt, offeredWardId, leftAt, destination, wardTo, reason, endedAt, endReason,
//   heldBedId, heldAt, expectedAt }. A hold: an empty open bed kept for a referral that is expected.
// onStep(at, beds) is called before each event is applied (for time-weighted measures).
export function deriveUnit(events, { onStep = null } = {}) {
  const undone = new Set();
  for (const e of events) if (e.type === 'critcare.undone' && Number.isInteger(e.data?.seq)) undone.add(e.data.seq);
  const beds = new Map(BEDS.map((b) => [b.id, { id: b.id, word: b.word, staffed: true, staffedSince: null, closed: false, reason: null, closedSince: null, code: null, since: null, heldFor: null, heldAt: null, expectedAt: null }]));
  const unhold = (stay) => {
    const hb = stay && stay.heldBedId ? beds.get(stay.heldBedId) : null;
    if (hb && hb.heldFor === stay.code) Object.assign(hb, { heldFor: null, heldAt: null, expectedAt: null });
    if (stay) Object.assign(stay, { heldBedId: null, heldAt: null, expectedAt: null });
  };
  const stays = new Map();
  for (const e of events) {
    if (e.seq != null && undone.has(e.seq)) continue;
    const d = e.data || {};
    if (onStep && (e.type.startsWith('critcare.') || e.type.startsWith('code.'))) onStep(e.at, beds);
    const bed = beds.get(e.subject);
    const stay = stays.get(e.subject);
    switch (e.type) {
      case 'code.opened':
        if (d.kind === CODE_KIND && FROM[d.service] && !stays.has(e.subject)) {
          stays.set(e.subject, { code: e.subject, from: d.service, source: d.source ?? null, referredAt: e.at, state: 'waiting', bedId: null, admittedAt: null,
            readyAt: null, wardAskedAt: null, wardId: null, offeredAt: null, offeredWardId: null, leftAt: null, destination: null, wardTo: null, reason: null, endedAt: null, endReason: null,
            heldBedId: null, heldAt: null, expectedAt: null });
        }
        break;
      case 'code.closed':
        if (stay && stay.state === 'waiting') { unhold(stay); Object.assign(stay, { state: 'ended', endedAt: e.at, endReason: 'closed' }); }
        break;
      case 'critcare.bed-staffed': if (bed && !bed.staffed) Object.assign(bed, { staffed: true, staffedSince: e.at }); break;
      case 'critcare.bed-unstaffed': if (bed && bed.staffed) Object.assign(bed, { staffed: false, staffedSince: e.at }); break;
      case 'critcare.bed-closed': if (bed && !bed.closed && !bed.code && !bed.heldFor) Object.assign(bed, { closed: true, reason: CLOSE_REASONS[d.reason] ? d.reason : 'other', closedSince: e.at }); break;
      case 'critcare.bed-reopened': if (bed && bed.closed) Object.assign(bed, { closed: false, reason: null, closedSince: e.at }); break;
      case 'critcare.admitted': {
        const b = beds.get(d.bedId);
        if (!stay || stay.state !== 'waiting' || !b || b.closed || b.code || (b.heldFor && b.heldFor !== stay.code)) break;
        unhold(stay);
        Object.assign(stay, { state: 'in-unit', bedId: b.id, admittedAt: e.at });
        Object.assign(b, { code: stay.code, since: e.at });
        break;
      }
      case 'critcare.ready': if (stay && stay.state === 'in-unit' && !stay.readyAt) stay.readyAt = e.at; break;
      case 'critcare.ready-withdrawn': if (stay && stay.state === 'in-unit' && stay.readyAt) Object.assign(stay, { readyAt: null, wardAskedAt: null, wardId: null, offeredAt: null, offeredWardId: null }); break;
      // A new ask starts again: an offer made before it fell through.
      case 'critcare.ward-bed-asked': if (stay && stay.state === 'in-unit' && stay.readyAt) Object.assign(stay, { wardAskedAt: e.at, wardId: typeof d.wardId === 'string' ? d.wardId : null, offeredAt: null, offeredWardId: null }); break;
      case 'critcare.ward-bed-offered': if (stay && stay.state === 'in-unit' && stay.wardAskedAt && !stay.offeredAt) Object.assign(stay, { offeredAt: e.at, offeredWardId: typeof d.wardId === 'string' ? d.wardId : null }); break;
      case 'critcare.left': {
        if (!stay || stay.state !== 'in-unit') break;
        const b = beds.get(stay.bedId);
        if (b && b.code === stay.code) Object.assign(b, { code: null, since: e.at });
        Object.assign(stay, { state: 'left', leftAt: e.at, destination: DESTINATIONS[d.destination] ? d.destination : 'other',
          wardTo: d.destination === 'ward' && typeof d.wardId === 'string' ? d.wardId : null, reason: d.destination === 'transfer-out' && TRANSFER_REASONS[d.reason] ? d.reason : null });
        break;
      }
      case 'critcare.bed-held': {
        const b = beds.get(d.bedId);
        if (!stay || stay.state !== 'waiting' || stay.heldBedId || !b || b.closed || b.code || b.heldFor) break;
        const expectedAt = typeof d.expectedAt === 'string' ? d.expectedAt : null;
        Object.assign(b, { heldFor: stay.code, heldAt: e.at, expectedAt });
        Object.assign(stay, { heldBedId: b.id, heldAt: e.at, expectedAt });
        break;
      }
      case 'critcare.hold-released': if (stay && stay.state === 'waiting' && stay.heldBedId) unhold(stay); break;
      case 'critcare.referral-ended':
        if (stay && stay.state === 'waiting') unhold(stay);
        if (stay && stay.state === 'waiting') Object.assign(stay, { state: 'ended', endedAt: e.at, endReason: END_REASONS[d.reason] ? d.reason : 'other' });
        break;
      default: break;
    }
  }
  return { beds, stays, undone };
}

// Counts right now. Occupied but not staffed is counted, never hidden.
export function countsOf(beds) {
  const all = [...beds.values()];
  const open = all.filter((b) => !b.closed);
  return {
    beds: all.length,
    open: open.length,
    closed: all.length - open.length,
    staffed: open.filter((b) => b.staffed).length,
    occupied: open.filter((b) => b.code).length,
    staffedFree: open.filter((b) => b.staffed && !b.code && !b.heldFor).length, // a bed held for an expected admission is not free
    occupiedNotStaffed: open.filter((b) => b.code && !b.staffed).length,
  };
}

const hoursBetween = (a, b) => (ms(b) - ms(a)) / HOUR;
const inPeriod = (iso, since, until) => iso != null && iso >= since && iso < until;
const localHour = (iso, offsetMinutes) => new Date(ms(iso) + offsetMinutes * MIN).getUTCHours();
export const isOutOfHours = (iso, offsetMinutes = 0, win = OUT_OF_HOURS) => { const hr = localHour(iso, offsetMinutes); return hr >= win.from || hr < win.to; };

// KPI 1: occupancy, time-weighted. Occupied bed-hours over open bed-hours, and over staffed bed-hours
// (that one can go over 100% when patients are in beds marked not staffed).
export function occupancy(events, { since, until }) {
  const s = ms(since); const u = ms(until);
  let last = null; let occupied = 0; let open = 0; let staffed = 0;
  const add = (to, beds) => {
    const from = Math.max(last ?? s, s); const end = Math.min(to, u);
    if (end > from) {
      const hrs = (end - from) / HOUR;
      for (const b of beds.values()) {
        if (b.closed) continue;
        open += hrs;
        if (b.staffed) staffed += hrs;
        if (b.code) occupied += hrs;
      }
    }
    last = Math.max(last ?? -Infinity, to);
  };
  const { beds } = deriveUnit(events.filter((e) => ms(e.at) < u), { onStep: (at, b) => add(ms(at), b) });
  add(u, beds);
  const r = (x) => Math.round(x * 100) / 100;
  return { value: open ? occupied / open : null, numerator: r(occupied), denominator: r(open),
    staffedValue: staffed ? occupied / staffed : null, staffedDenominator: r(staffed) };
}

// KPI 2: step-down delay. Ready to step down to left the unit for a ward, for moves to a ward in the period.
export function stepDownDelay(events, { since, until, limitHours = STEP_DOWN_LIMIT_HOURS }) {
  const { stays } = deriveUnit(events);
  const moves = [...stays.values()].filter((x) => x.state === 'left' && x.destination === 'ward' && inPeriod(x.leftAt, since, until));
  const timed = moves.filter((x) => x.readyAt).map((x) => hoursBetween(x.readyAt, x.leftAt));
  return { value: median(timed), n: timed.length, overLimit: timed.filter((hrs) => hrs > limitHours).length, noReady: moves.length - timed.length };
}

// KPI 3: out-of-hours moves to a ward: left for a ward in the local window, over all moves to a ward.
export function outOfHours(events, { since, until, offsetMinutes = 0 }) {
  const { stays } = deriveUnit(events);
  const moves = [...stays.values()].filter((x) => x.state === 'left' && x.destination === 'ward' && inPeriod(x.leftAt, since, until));
  const n = moves.filter((x) => isOutOfHours(x.leftAt, offsetMinutes)).length;
  return { value: moves.length ? n / moves.length : null, numerator: n, denominator: moves.length };
}

// KPI 4: referrals turned away for capacity: ended for no bed or no staff, over referrals admitted or
// turned away for capacity, in the period. Beside it: transfers out for no bed or no staff.
export function turnedAway(events, { since, until }) {
  const { stays } = deriveUnit(events);
  const all = [...stays.values()];
  const away = all.filter((x) => x.state === 'ended' && CAPACITY.has(x.endReason) && inPeriod(x.endedAt, since, until)).length;
  const admitted = all.filter((x) => inPeriod(x.admittedAt, since, until)).length;
  const transfersOut = all.filter((x) => x.state === 'left' && x.destination === 'transfer-out' && CAPACITY.has(x.reason) && inPeriod(x.leftAt, since, until)).length;
  return { value: away + admitted ? away / (away + admitted) : null, numerator: away, denominator: away + admitted, transfersOut };
}

// KPI 5: wait for a critical care bed: referral to admitted here, median hours, for admissions in the period.
export function bedWait(events, { since, until }) {
  const { stays } = deriveUnit(events);
  const waits = [...stays.values()].filter((x) => inPeriod(x.admittedAt, since, until)).map((x) => hoursBetween(x.referredAt, x.admittedAt));
  return { value: median(waits), n: waits.length };
}

// KPI 6: ward bed asked to offered, median hours, for offers recorded in the period (from the latest ask
// before the offer). Beside it: patients with a ward bed asked for and no offer yet, now (at the period's end).
export function wardOffer(events, { since, until }) {
  const offers = []; let waiting = 0;
  const { stays } = deriveUnit(events.filter((e) => e.at < until));
  // Each offer is timed from the latest ask before it (deriveUnit keeps only the latest of each).
  const asked = new Map();
  const undone = new Set(events.filter((e) => e.type === 'critcare.undone' && Number.isInteger(e.data?.seq)).map((e) => e.data.seq));
  for (const e of events) {
    if ((e.seq != null && undone.has(e.seq)) || e.at >= until) continue;
    if (e.type === 'critcare.ward-bed-asked') asked.set(e.subject, e.at);
    else if (e.type === 'critcare.ready-withdrawn' || e.type === 'critcare.left') asked.delete(e.subject);
    else if (e.type === 'critcare.ward-bed-offered' && asked.has(e.subject)) {
      if (inPeriod(e.at, since, until)) offers.push(hoursBetween(asked.get(e.subject), e.at));
      asked.delete(e.subject);
    }
  }
  for (const x of stays.values()) if (x.state === 'in-unit' && x.wardAskedAt && !x.offeredAt) waiting += 1;
  return { value: median(offers), n: offers.length, waiting };
}

// KPI 7: bed held to admitted, median hours from the hold to the patient coming into that bed, for
// admissions in the period that had a hold. Beside it: holds that ended unused in the period (released,
// the referral ended, or the patient went to another bed), and beds held now (at the period's end).
export function holdToAdmit(events, { since, until }) {
  const undone = new Set(events.filter((e) => e.type === 'critcare.undone' && Number.isInteger(e.data?.seq)).map((e) => e.data.seq));
  const held = new Map(); const waits = []; let released = 0;
  const end = (code, at) => { if (held.has(code)) { if (inPeriod(at, since, until)) released += 1; held.delete(code); } };
  for (const e of events) {
    if ((e.seq != null && undone.has(e.seq)) || e.at >= until) continue;
    if (e.type === 'critcare.bed-held' && !held.has(e.subject)) held.set(e.subject, { at: e.at, bedId: e.data?.bedId });
    else if (e.type === 'critcare.admitted' && held.has(e.subject)) {
      const h = held.get(e.subject);
      if (h.bedId === e.data?.bedId) { if (inPeriod(e.at, since, until)) waits.push(hoursBetween(h.at, e.at)); held.delete(e.subject); } else end(e.subject, e.at);
    } else if (e.type === 'critcare.hold-released' || e.type === 'critcare.referral-ended' || e.type === 'code.closed') end(e.subject, e.at);
  }
  const { beds } = deriveUnit(events.filter((e) => e.at < until));
  return { value: median(waits), n: waits.length, released, heldNow: [...beds.values()].filter((b) => b.heldFor).length };
}

// Waiting now: referrals waiting for a bed (longest first) and patients ready to step down (longest first).
export function waitingNow(stays, now) {
  const all = [...stays.values()];
  const referrals = all.filter((x) => x.state === 'waiting').map((x) => ({ ...x, waitMinutes: Math.max(0, Math.round((ms(now) - ms(x.referredAt)) / MIN)) }))
    .sort((a, b) => b.waitMinutes - a.waitMinutes || (a.code < b.code ? -1 : 1));
  const ready = all.filter((x) => x.state === 'in-unit' && x.readyAt).map((x) => ({ ...x, waitMinutes: Math.max(0, Math.round((ms(now) - ms(x.readyAt)) / MIN)) }))
    .sort((a, b) => b.waitMinutes - a.waitMinutes || (a.code < b.code ? -1 : 1));
  return { referrals, ready };
}

// ---- guide rules: fixed and checkable, one switch for all. A rule suggests; a person decides. ----
export const GUIDE_RULES = [
  { id: 'step-down-over-limit', words: `Patients waiting to step down longer than ${STEP_DOWN_LIMIT_HOURS} hours: raise their ward bed at the bed meeting.`,
    basis: `The ${STEP_DOWN_LIMIT_HOURS}-hour limit is an example setting, not a standard; a site sets its own. Delays leaving critical care are most often for want of a ward bed: Tiruvoipati R et al., PLoS One 2017, PMID 28750010.` },
  { id: 'out-of-hours-rising', words: 'Moves to a ward out of hours were a higher share in the last 30 days than in the 30 days before: consider reviewing the morning step-down routine.',
    basis: `Out-of-hours discharge from critical care is associated with higher in-hospital death and readmission (association, not cause): Vollam S et al., Intensive Care Med 2018, PMID 29938369. The window (22:00 to 06:59) and the minimum of ${MIN_MOVES} moves in each period are example settings, not standards.` },
];

export function ruleStepDownOverLimit(stays, now) {
  const over = waitingNow(stays, now).ready.filter((x) => x.waitMinutes > STEP_DOWN_LIMIT_HOURS * 60);
  return over.length ? { rule: 'step-down-over-limit', codes: over.map((x) => ({ code: x.code, waitMinutes: x.waitMinutes, wardId: x.wardId })) } : null;
}
export function ruleOutOfHoursRising(events, { now, offsetMinutes = 0 }) {
  const n = ms(now);
  const iso = (t) => new Date(t).toISOString();
  const recent = outOfHours(events, { since: iso(n - 30 * DAY), until: iso(n + 1), offsetMinutes });
  const before = outOfHours(events, { since: iso(n - 60 * DAY), until: iso(n - 30 * DAY), offsetMinutes });
  if (recent.denominator < MIN_MOVES || before.denominator < MIN_MOVES) return { rule: 'out-of-hours-rising', silent: true, note: 'Too few moves to a ward to compare.', recent, before };
  return recent.value > before.value ? { rule: 'out-of-hours-rising', recent, before } : null;
}
