// Primary and community care (area E2): pure functions for the screens, the measures and the guide.
// No screen code, no storage and no clock: the caller passes `now`.
//
// What is written where. A home-visit round and an outreach day are sessions of the shared slot
// object (core/slots.js) with a visit order, not timed slots. A visit is an appointment on it, for
// a patient code of the shared patient code object (core/codes.js); the code's service is the
// programme (a generic service name, never a diagnosis). At each stop the community nurse taps:
//   Arrived                    appointment step 'arrived'                 (ospeli_slots_step; undo: ospeli_slots_step_correct)
//   Done                       appointment steps 'called' then 'finished' (ospeli_slots_step, twice; each is safe to send again)
//   Could not visit: no answer appointment step 'no-show' with the reason  (ospeli_slots_step; undo the same day)
//   Could not visit: other     the shared cancel with a picked reason     (ospeli_slots_cancel)
// A missed visit is a no-show (no answer, or other) or a "not reached" (the site's cancel when the
// round ran out of time): both go to the coordinator's queue for a next step (#305). A patient's own
// cancel is not a miss.
// This module writes only the next step a person picks for a missed visit, and its guide switch.
//
// Operations only: no name, address, route, phone number, diagnosis or clinical note. A patient is a
// code ("Patient P12"); an area is a zone code ("North 2"), never a street. Measures rounds, sessions
// and lists, never a nurse: no figure here names, times or ranks a person.

import { deriveSlots, slotCatalogue, overrun, noShowRate, dueMs, localInstant, localDate, addDays, weekdayOf, SLOT_EVENT_TYPES } from '../../core/slots.js';
import { deriveCodes, codeLabel, CODE_EVENT_TYPES } from '../../core/codes.js';

const MIN = 60e3;
const DAY = 864e5;

export const CODE_KIND = 'community-programme';
export const GUIDE_SUBJECT = 'community-guide';
export const ROUND = 'home-visit-round';
export const OUTREACH = 'outreach-day';
export const SESSION_TYPE_IDS = [ROUND, OUTREACH];

// Example programmes: generic service names, never a diagnosis. A site sets its own list.
export const PROGRAMMES = {
  'after-hospital': 'After a hospital stay',
  'wound-care': 'Wound care visits',
  'long-term-review': 'Long-term condition review',
  'new-baby': 'New baby visits',
  'home-equipment': 'Home equipment check',
};
// The rounds a site runs, as the session's service: one round per team area. Example list.
export const ROUNDS = { 'round-north': 'North round', 'round-east': 'East round' };
// Zone codes, never an address. Example list.
export const AREAS = ['North 1', 'North 2', 'North 3', 'East 1', 'East 2'];

// Example settings, not standards. A site sets its own with its community team.
export const NEXT_STEP_WORKING_DAYS = 2; // a missed visit should have a next step within this many working days
export const MISSED_IN_A_ROW = 2;        // guide rule: this many missed visits in a row for one code
export const OVERRUN_DAYS = 3;           // guide rule: a round finished after its planned end on this many…
export const OVERRUN_OF = 5;             // …of its last this many held days
export const UNDO_MINUTES = 5;           // the screen offers Undo this long after Arrived or No answer (the shared undo has its own rules)

export const NOT_REACHED = 'Not reached: round ran out of time';
// Why a stop could not be visited. Each pick is one shared command: a no-show (with the shared
// reason) or a cancel (by the patient or by the site, with the shared reason). No typed text.
export const NOT_VISITED = [
  { id: 'no-answer', word: 'No answer at the door', step: 'no-show', reason: 'No answer at the door' },
  { id: 'patient-cancelled', word: 'Patient asked to cancel', cancel: 'patient', reason: 'Patient asked to cancel' },
  { id: 'not-reached', word: NOT_REACHED, cancel: 'site', reason: NOT_REACHED },
  { id: 'other', word: 'Other reason', step: 'no-show', reason: 'Other' },
];

// A visit that should be re-planned: a no-show, or a stop the round did not reach (the site's cancel
// with the shared "not reached" reason). The shared slot object keeps its own states; this is only
// how community care reads them.
export const isMissed = (v) => v.state === 'no-show' || (v.state === 'cancelled' && v.cancelBy === 'site' && v.cancelReason === NOT_REACHED);
export const missedReason = (v) => (v.state === 'no-show' ? v.noShowReason : v.state === 'cancelled' ? v.cancelReason : null);
export const isNotReached = (v) => isMissed(v) && v.state === 'cancelled';

// What happens after a missed visit: a pick by a person, never by a rule. There is no "close": only
// the clinician closes a code, outside this queue (McQueenie 2019: missed appointments are a risk marker).
export const NEXT_STEPS = ['Book again', 'Try contact again (outside Ospeli)', 'Return to the clinician to decide', 'Closed by the clinician'];

export const GUIDE_RULES = [
  { id: 'missed-in-a-row', name: 'Missed visits in a row',
    when: `A patient code has missed ${MISSED_IN_A_ROW} visits or more in a row.`,
    suggests: 'Put it at the top of the missed queue with "Return to the clinician to decide". It never suggests closing the code or dropping the patient.',
    basis: 'Missed primary care appointments are a risk marker (McQueenie R et al., BMC Med 2019;17:2, PMID 30630493; an association, not a cause). The number in a row is an example setting, not a standard.' },
  { id: 'round-overrun', name: 'Round running past its planned end',
    when: `A round finished after its planned end on ${OVERRUN_DAYS} or more of its last ${OVERRUN_OF} held days.`,
    suggests: 'Look at grouping tomorrow\'s visits by area. A person sets the visit order; Ospeli changes nothing.',
    basis: 'Example setting, not a standard (spec).' },
];

// The guide is on until a person switches it off (community.guide-set, a people-only command).
export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'community.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

export const READ_TYPES = [...new Set([...SLOT_EVENT_TYPES, ...CODE_EVENT_TYPES, 'community.missed-next-step', 'community.missed-next-step-undone', 'community.guide-set'])];

// A missed visit re-planned from the queue is the shared booking on a later day of its round, linked
// to the missed visit by requestRef { module: 'community', id } (not rebookOf, so an Undo, the shared
// cancel "Booked in error", leaves it free to be re-planned again). Slice 2, #269.
export const REPLAN_MODULE = 'community';
export const BOOKED_IN_ERROR = 'Booked in error';
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayWord = (date) => `${DAY_NAMES[weekdayOf(date) - 1]} ${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
const voided = (a) => a.state === 'cancelled' && a.cancelReason === BOOKED_IN_ERROR;
// The re-plan that stands for a missed visit (the latest not undone), or null.
export function activeReplan(view, v) {
  const list = (view.replans.get(v.id) || []).filter((a) => !voided(a));
  return list.at(-1) || null;
}
const replanStep = (view, a) => {
  const s = view.d.sessions.get(a.sessionId);
  return { step: `Re-planned: ${ROUNDS[s?.service] || 'Home-visit round'}, ${s ? dayWord(s.date) : ''}`, at: a.bookedAt, byRole: a.bookedByRole, replan: a.id };
};

// ---- working days (site calendar, Monday to Friday) ----
export function addWorkingDays(date, n) {
  let d = date; let left = n;
  while (left > 0) { d = addDays(d, 1); if (weekdayOf(d) <= 5) left--; }
  return d;
}

// ---- the record ----
// Replay the log into community sessions and visits. `pack` is this module's pack (session types
// and code kinds); passed in so this file never imports the pack (the pack imports this file).
//   view { d (shared slots), codes (shared codes), sessions: [session of a community type], visits: Map(id → visit), nextSteps: Map(apt → [{ step, at, byRole }]) }
//   visit = the shared appointment plus { label, programme, round, date, missedInARow }
export function deriveCommunity(events, { pack, offsetMinutes = 0 }) {
  const catalogue = slotCatalogue([pack], null);
  const d = deriveSlots(events, { catalogue, offsetMinutes });
  const cd = deriveCodes(events, { packs: [pack] });
  const nextSteps = new Map();
  const lastPickEvent = new Map(); // apt → { undone, step }: the latest pick or undo, so a second Undo tap writes nothing
  for (const e of events) {
    if (!NEXT_STEPS.includes(e.data?.step)) continue;
    const list = nextSteps.get(e.subject) || [];
    if (e.type === 'community.missed-next-step') {
      list.push({ step: e.data.step, at: e.at, byRole: e.actorRole });
      lastPickEvent.set(e.subject, { undone: false, step: e.data.step });
    } else if (e.type === 'community.missed-next-step-undone') {
      // Undo takes back the step shown now (the latest pick); nothing is erased from the log.
      if (list.at(-1)?.step !== e.data.step) continue;
      list.pop();
      lastPickEvent.set(e.subject, { undone: true, step: e.data.step });
    } else continue;
    nextSteps.set(e.subject, list);
  }
  const replans = new Map();
  for (const a of d.appointments.values()) {
    if (a.requestRef?.module !== REPLAN_MODULE || !a.requestRef.id) continue;
    const l = replans.get(a.requestRef.id) || [];
    l.push(a);
    replans.set(a.requestRef.id, l);
  }
  for (const l of replans.values()) l.sort((x, y) => Date.parse(x.bookedAt) - Date.parse(y.bookedAt));
  const sessions = [...d.sessions.values()].filter((s) => SESSION_TYPE_IDS.includes(s.sessionType));
  const visits = new Map();
  for (const s of sessions) {
    for (const id of s.appointments) {
      const a = d.appointments.get(id);
      if (!a || a.sessionId !== s.id) continue;
      const code = cd.codes.get(a.code);
      visits.set(id, { ...a, label: codeLabel(a.code), programme: code?.service ?? null, round: s.service, date: s.date, sessionStartMs: s.startMs,
        replanOf: a.requestRef?.module === REPLAN_MODULE ? a.requestRef.id : null });
    }
  }
  // Missed in a row, per code, in the order the visits were due.
  const byCode = new Map();
  for (const v of visits.values()) { const l = byCode.get(v.code) || []; l.push(v); byCode.set(v.code, l); }
  for (const list of byCode.values()) {
    list.sort((x, y) => x.sessionStartMs - y.sessionStartMs || (x.visitOrder ?? 0) - (y.visitOrder ?? 0));
    let run = 0;
    for (const v of list) {
      if (v.state === 'no-show') run++;
      else if (v.state === 'finished') run = 0;
      v.missedInARow = v.state === 'no-show' ? run : 0;
    }
  }
  return { d, codes: cd, sessions, visits, nextSteps, lastPickEvent, replans, offsetMinutes };
}

// The next steps for a missed visit, oldest first: the picks a person made and not undone, a booking
// that replaces it (ospeli_slots_book with rebookOf), and a re-plan from the queue not undone.
function nextStepsOf(view, v) {
  const picks = view.nextSteps.get(v.id) || [];
  const rebook = v.rebookedBy ? view.d.appointments.get(v.rebookedBy) : null;
  const replan = activeReplan(view, v);
  const all = [...picks.map((p) => ({ step: p.step, at: p.at, byRole: p.byRole, pick: true })), ...(rebook ? [{ step: 'Booked again', at: rebook.bookedAt, byRole: rebook.bookedByRole }] : []),
    ...(replan ? [replanStep(view, replan)] : [])];
  return all.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
}
// The first next step (null: none yet), and the one shown now.
export const firstNextStep = (view, v) => nextStepsOf(view, v)[0] || null;
export const lastNextStep = (view, v) => nextStepsOf(view, v).at(-1) || null;

// What the nurse sees for a stop: to visit, arrived, done, or not visited (and why).
export function stopState(v) {
  if (v.state === 'finished') return { id: 'done', word: 'Done' };
  if (v.state === 'arrived' || v.state === 'called') return { id: 'arrived', word: 'Arrived' };
  if (v.state === 'no-show') return { id: 'not-visited', word: `Not visited: ${v.noShowReason || 'missed'}` };
  if (v.state === 'cancelled') return { id: 'not-visited', word: `Not visited: ${v.cancelReason || 'cancelled'}` };
  return { id: 'to-visit', word: 'To visit' };
}

// The missed queue: missed visits (no answer, another miss, or not reached) with no next step yet,
// oldest first. With the guide on, codes missed MISSED_IN_A_ROW times or more in a row go to the top.
export function missedQueue(view, { guide = true } = {}) {
  const open = [...view.visits.values()].filter((v) => isMissed(v) && !firstNextStep(view, v));
  open.sort((x, y) => Date.parse(x.closedAt) - Date.parse(y.closedAt) || (x.id < y.id ? -1 : 1));
  if (!guide) return open;
  return [...open.filter((v) => v.missedInARow >= MISSED_IN_A_ROW), ...open.filter((v) => v.missedInARow < MISSED_IN_A_ROW)];
}

// ---- measures (pure; rounds, sessions and lists, never a person) ----
const period = ({ since = null, until }) => {
  if (!until) throw new Error('until is required');
  const lo = since == null ? -Infinity : Date.parse(since); const hi = Date.parse(until);
  return (ms) => ms != null && ms >= lo && ms < hi;
};
const rate = (numerator, denominator) => ({ value: denominator ? numerator / denominator : null, numerator, denominator });

// Visits completed as planned: home visits done on their planned day, out of home visits planned for
// days in the period (rounds that started before `until`, so today counts as it goes). Cancelled by
// the patient is left out and shown apart; booked in error is left out; not reached (by the site)
// and no answer count as not done. Local definition (spec).
export function visitsCompleted(view, { since, until }) {
  const inPeriod = period({ since, until });
  let done = 0; let planned = 0; const beside = { byPatient: 0, noAnswer: 0, notReached: 0, otherMissed: 0, stillOpen: 0 };
  for (const v of view.visits.values()) {
    if (v.sessionType !== ROUND || !inPeriod(v.sessionStartMs)) continue;
    const s = view.d.sessions.get(v.sessionId);
    if (s.state === 'cancelled') continue; // a round that did not run is counted in sessions held as planned
    if (v.state === 'cancelled' && v.cancelReason === 'Booked in error') continue;
    if (v.state === 'cancelled' && v.cancelBy === 'patient' && !v.arrivedAt) { beside.byPatient++; continue; }
    planned++;
    if (v.state === 'finished' && localDate(v.closedAt, view.offsetMinutes) === v.date) done++;
    else if (v.state === 'no-show') { if (v.noShowReason === 'No answer at the door') beside.noAnswer++; else beside.otherMissed++; }
    else if (isNotReached(v)) beside.notReached++;
    else if (v.state === 'booked' || v.state === 'arrived' || v.state === 'called') beside.stillOpen++;
  }
  return { ...rate(done, planned), beside };
}

// Sessions held as planned: rounds and outreach days marked held, out of those planned to start in
// the period, cancelled and reduced counted by reason. Sessions still running or to come (not
// closed, not yet ended) are left out and counted beside. Local definition.
export function sessionsHeld(view, { since, until }) {
  const inPeriod = period({ since, until });
  const hi = Date.parse(until);
  let held = 0; let planned = 0; const beside = { cancelledByReason: {}, reduced: 0, notMarked: 0, running: 0 };
  for (const s of view.sessions) {
    if (!inPeriod(s.startMs)) continue;
    const open = s.state === 'planned' || s.state === 'reduced';
    if (open && s.endMs > hi) { beside.running++; continue; }
    planned++;
    if (s.state === 'held') held++;
    if (s.state === 'cancelled') beside.cancelledByReason[s.reason || 'No reason'] = (beside.cancelledByReason[s.reason || 'No reason'] || 0) + 1;
    if (s.plannedCapacity != null && s.capacity != null && s.capacity < s.plannedCapacity) beside.reduced++;
    if (open) beside.notMarked++;
  }
  return { ...rate(held, planned), beside };
}

// Missed visits with a next step in time: missed visits recorded in the period whose first next step
// (a pick, or a booking that replaces it) came by the end of the NEXT_STEP_WORKING_DAYS-th working day
// after the miss (site calendar), out of those whose window has ended by `until`. Misses still inside
// their window with no step yet are left out and counted beside. Local definition; the window is an
// example setting, not a standard.
export function missedWithNextStep(view, { since, until }) {
  const inPeriod = period({ since, until });
  const hi = Date.parse(until);
  let inTime = 0; let counted = 0; const beside = { withinWindow: 0, late: 0, none: 0 };
  for (const v of view.visits.values()) {
    if (!isMissed(v) || !inPeriod(Date.parse(v.closedAt))) continue;
    const deadline = localInstant(addWorkingDays(localDate(v.closedAt, view.offsetMinutes), NEXT_STEP_WORKING_DAYS), '00:00', view.offsetMinutes) + DAY;
    const first = firstNextStep(view, v);
    const firstMs = first && Date.parse(first.at) < hi ? Date.parse(first.at) : null;
    if (firstMs != null && firstMs < deadline) { counted++; inTime++; continue; }
    if (deadline > hi) { beside.withinWindow++; continue; }
    counted++;
    if (firstMs != null) beside.late++; else beside.none++;
  }
  return { ...rate(inTime, counted), beside };
}

// Missed home visits: no-shows and not reached on rounds out of home visits due in the period. The
// no-shows and the denominator are the shared helper's, filtered to rounds (so a clinic's rate never
// includes "no answer at the door"); the not reached are added and shown apart (#305). A not reached
// is cancelled on its own day, so the shared helper already counts it as due. Local definition.
export function missedHomeVisits(view, { since, until }) {
  const base = noShowRate(view.d, { since, until, sessionType: ROUND });
  const inPeriod = period({ since, until });
  let notReached = 0;
  for (const v of view.visits.values()) {
    if (v.sessionType !== ROUND || !isNotReached(v) || !inPeriod(dueMs(view.d, v))) continue;
    const s = view.d.sessions.get(v.sessionId);
    if (Date.parse(v.closedAt) < localInstant(s.date, '00:00', view.d.offsetMinutes)) continue; // cancelled before its day: not due (as the shared helper)
    notReached++;
  }
  return { ...rate(base.numerator + notReached, base.denominator), beside: { notReached } };
}

// Re-planned visits done (slice 2): visits re-planned from the missed queue (not undone) on rounds
// that started in the period and have run (held, cancelled, or past their planned end), marked Done on
// their own day, out of those. Rounds still running or to come are left out and counted beside.
// Local definition.
export function replannedDone(view, { since, until }) {
  const inPeriod = period({ since, until });
  const hi = Date.parse(until);
  let done = 0; let counted = 0; const beside = { notDone: 0, stillToCome: 0 };
  for (const v of view.visits.values()) {
    if (!v.replanOf || v.sessionType !== ROUND || voided(v) || !inPeriod(v.sessionStartMs)) continue;
    const s = view.d.sessions.get(v.sessionId);
    if ((s.state === 'planned' || s.state === 'reduced') && s.endMs > hi) { beside.stillToCome++; continue; }
    counted++;
    if (v.state === 'finished' && localDate(v.closedAt, view.offsetMinutes) === v.date) done++;
    else beside.notDone++;
  }
  return { ...rate(done, counted), beside };
}

// ---- guide rules ----
export function ruleMissedInARow(view) {
  return missedQueue(view, { guide: true }).filter((v) => v.missedInARow >= MISSED_IN_A_ROW).map((v) => ({
    rule: 'missed-in-a-row', appointmentId: v.id, code: v.code,
    text: `${v.label} has missed ${v.missedInARow} visits in a row: return to the clinician to decide.`,
    suggest: 'Return to the clinician to decide',
    why: GUIDE_RULES[0].basis,
  }));
}
export function ruleRoundOverrun(view, { now }) {
  const out = [];
  const nowMs = Date.parse(now);
  for (const [round, word] of Object.entries(ROUNDS)) {
    const held = view.sessions.filter((s) => s.sessionType === ROUND && s.service === round && s.state === 'held' && s.endMs <= nowMs)
      .sort((a, b) => b.startMs - a.startMs).slice(0, OVERRUN_OF);
    const over = held.filter((s) => { const o = overrun(view.d, { sessionId: s.id }); return o.minutes != null && o.minutes > 0; });
    if (held.length >= OVERRUN_DAYS && over.length >= OVERRUN_DAYS) {
      out.push({ rule: 'round-overrun', round, text: `${word} finished after its planned end on ${over.length} of its last ${held.length} days: look at grouping tomorrow's visits by area.`, why: GUIDE_RULES[1].basis });
    }
  }
  return out;
}
