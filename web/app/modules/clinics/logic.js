// Outpatient clinics (area A1): pure functions for the screens, the measures and the guide.
// No screen code, no storage and no clock: the caller passes `now`. Every measure is worked out
// by the shared helpers of the slot object (core/slots.js) and the patient code object
// (core/codes.js); this file only picks which sessions and codes they are asked about (clinic
// sessions, one service) and never counts in its own way (one breakdown, usedSlots, splits the
// helper's used slots with the helper's own rules).
//
// Operations only. A clinic is a service at a place, never a person: no figure here names, times
// or ranks a clinician. A patient is a code ("Patient P12"); two codes are never matched.

import { roundPercent } from '../../core/durations.js';
import {
  utilisation, noShowRate, waitInClinic, waitPastBooked, firstCalledVsStart, overrun, sessionFill, appointmentsOf, holdsPlace, cameIn, slotTimes, placeTaken, dueMs, localInstant, localDate, addDays, weekdayOf,
  serviceMismatched, dueAddedOnTheDay, usedAddedOnTheDay,
} from '../../core/slots.js';
import { stageToFirstAttended, codeLabel, waitingDays, attendanceOf } from '../../core/codes.js';

const MIN = 60e3;
const DAY = 864e5;

export const SESSION_TYPE = 'clinic';
export const CODE_KIND = 'outpatient-referral';
export const ACCEPTED = 'referral.accepted';
export const GUIDE_SUBJECT = 'clinics-guide';

// Example settings, not standards. A site sets its own.
export const ON_TIME_MINUTES = 15;       // clinic start punctuality: first patient called within this many minutes of the planned start
export const MIN_GROUP = 5;              // small-number rule: a figure for one clinic needs at least this many cases
export const MISSED_LOOKBACK_WEEKS = 4;  // guide rule 1
export const MISSED_ABOVE = 0.12;        // guide rule 1: the usual level the site set (12%)
export const MISSED_MIN_DUE = 20;        // guide rule 1: at least this many appointments due over the weeks
export const EMPTY_WITHIN_HOURS = 48;    // guide rule 2: empty slots within two days of the clinic
export const OFFER_AT_MOST = 3;          // guide rule 2: at most this many prefilled bookings per clinic
export const MOVE_NOTICE_HOURS = 24;       // a booking moved off a cancelled clinic goes no sooner than this (example setting, not a standard)
export const LATE_MINUTES = 15;           // queue: a patient waiting this long past the booked time is shown as late
// Issue #193: minutes past the booked time, as the queue shows it (0 before it). Not arrived: from the booked
// time to now. Arrived: from the later of arrival and the booked time to now, the same rule as the 28-day measure
// (waitPastBooked, core/slots.js), so neither an early nor a late arrival reads as the clinic running late.
// The Now page (modules/home.js waitPastBooked) gets the same figure today; it could call this helper later.
export function pastBookedMinutes(nowMs, bookedMs, arrivedMs = null) {
  if (bookedMs == null || !Number.isFinite(nowMs)) return null;
  const from = Number.isFinite(arrivedMs) ? Math.max(arrivedMs, bookedMs) : bookedMs;
  return Math.max(0, Math.round((nowMs - from) / MIN));
}
// Minutes the patient arrived after the booked time (0 when early or on time); null before arrival.
export function arrivedAfterBookedMinutes(bookedMs, arrivedMs) {
  if (bookedMs == null || !Number.isFinite(arrivedMs)) return null;
  return Math.max(0, Math.round((arrivedMs - bookedMs) / MIN));
}
// Pilot pack P9 (#339): the front-desk long-wait prompt. A patient waiting this long since arriving
// (or since the last check-in) shows "Check in with them". Example setting, not a standard: the site
// sets its own (clinics.wait-limit-set). A courtesy check-in, not triage: it ranks nobody.
export const WAIT_LIMIT_MINUTES = 30;
export const WAIT_LIMIT_PICKS = [15, 20, 30, 45, 60, 90];
export const CHECK_IN_WORDS = 'Check in with them';
export const CHECKED_IN = 'clinics.checked-in-with';
export const CHECK_IN_UNDONE = 'clinics.check-in-undone';
export const WAIT_LIMIT_SET = 'clinics.wait-limit-set';
// #394: a site may switch the prompt Off ({ off: true } in the log); Off reads as null here, never 0.
// `start`: the limit before any entry (defaultWaitLimit). Old { minutes } entries read as before.
export function waitLimitOf(events, start = WAIT_LIMIT_MINUTES) {
  let m = start;
  for (const e of events) {
    if (e.type !== WAIT_LIMIT_SET) continue;
    if (e.data?.off === true) m = null;
    else if (Number.isInteger(e.data?.minutes)) m = e.data.minutes;
  }
  return m;
}
// #394 (founder decision 6 Dec 2026): the example sites keep the 30 minute example; a site set up as
// its own site (not an example) starts with the prompt Off until its manager chooses a limit.
export const defaultWaitLimit = ({ ownSite = false } = {}) => (ownSite ? null : WAIT_LIMIT_MINUTES);
// "Own site, not the example", from the phone's meta: the P23 set-up marks it either as the generator
// note's example 'own' or as an 'own-site' entry. An example site, or nothing, is not.
export const isOwnSite = ({ generator = null, ownSite = null } = {}) => generator?.example === 'own' || Boolean(ownSite);
export const waitLimitWords = (m) => `Long-wait check-in: ${m == null ? 'Off' : `${m} min`}`;
// Each appointment's check-in times (ms), oldest first; an undo takes back the latest one.
export function checksByAppointment(events) {
  const out = new Map();
  for (const e of events) {
    if (e.type === CHECKED_IN) { if (!out.has(e.subject)) out.set(e.subject, []); out.get(e.subject).push(Date.parse(e.at)); }
    else if (e.type === CHECK_IN_UNDONE) out.get(e.subject)?.pop();
  }
  return out;
}
// Due once the wait since arrival, as the queue row shows it, or since the last check-in after it, reaches the limit; only while
// the patient is waiting (arrived, not yet called). Checks from before this arrival do not count.
export function checkInPrompt({ state, arrivedMs, nowMs, limit, checks = [] }) {
  if (state !== 'arrived' || !Number.isFinite(arrivedMs)) return { due: false, lastCheckedMinutes: null, waitMinutes: null };
  const last = checks.filter((t) => t >= arrivedMs).at(-1) ?? null;
  // #351 item 3 (P6's one rule, #329): the wait in the minutes the queue row shows: whole seconds between
  // the taps, said in whole minutes (core/clinic-measures.js liveWaitSec and waitMinutesOf; not imported,
  // as that file imports this one). So 29 min 31 s reads "30 min" and is due at a 30 min limit.
  const sec = Math.max(0, Math.floor(nowMs / 1000) - Math.floor(arrivedMs / 1000));
  const waitMinutes = sec < 60 ? 0 : Math.round(sec / 60);
  // Since a check-in: due when "Checked N min ago" (whole minutes, rounded down) reaches the limit.
  const lastCheckedMinutes = last == null ? null : Math.max(0, Math.floor((nowMs - last) / MIN));
  // #394: Off (limit null) is never due; the wait and the last check still read.
  const due = Number.isInteger(limit) && (last == null ? waitMinutes >= limit : lastCheckedMinutes >= limit);
  return { due, lastCheckedMinutes, waitMinutes };
}
export const EARLY_MINUTES = 30;        // guide rule 3: arrived this long or more before the booked slot
export const BUNCHED_SHARE = 0.5;        // guide rule 3: share of arrivals that early
export const BUNCHED_MIN_ARRIVED = 20;   // guide rule 3: at least this many arrivals over the weeks

const BASIS = 'Example setting, not a standard: a site sets its own level. Fixed rule, not AI; it suggests and a person decides.';
export const GUIDE_RULES = [
  { id: 'missed-high', name: 'Missed appointments above the usual level',
    when: `A clinic's missed appointment rate over the last ${MISSED_LOOKBACK_WEEKS} weeks is above ${Math.round(MISSED_ABOVE * 100)}%, with at least ${MISSED_MIN_DUE} appointments due. Clinic sessions only.`,
    suggests: 'A review of how that clinic books (and, once reminders are recorded here, extra reminders). What happens after each missed appointment is for the follow-up team, not this rule.',
    basis: `${BASIS} The level of ${Math.round(MISSED_ABOVE * 100)}% is an example.` },
  { id: 'empty-soon', name: 'Empty slots within two days',
    when: `A clinic in the next ${EMPTY_WITHIN_HOURS / 24} days still has empty slots, and referrals for the same service are waiting with no appointment.`,
    suggests: `Offer the empty slots to the longest-waiting referrals for that service (by wait only, never by urgency): up to ${OFFER_AT_MOST} prefilled bookings a person taps. The guide never books.`,
    basis: `${BASIS} Two days and ${OFFER_AT_MOST} offers are examples.` },
  { id: 'arrivals-bunched', name: 'Patients arrive at the start, not at their slot',
    when: `Over the last ${MISSED_LOOKBACK_WEEKS} weeks at least ${Math.round(BUNCHED_SHARE * 100)}% of a clinic's patients arrived ${EARLY_MINUTES} minutes or more before their booked slot (at least ${BUNCHED_MIN_ARRIVED} arrivals).`,
    suggests: 'A staggered template, or telling each patient their own slot time, with the current arrived-to-called waits beside it.',
    basis: `${BASIS} ${EARLY_MINUTES} minutes and ${Math.round(BUNCHED_SHARE * 100)}% are examples.` },
];

// The guide is on until a person switches it off (clinics.guide-set, a people-only command).
export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'clinics.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

// ---- which sessions and codes a measure is asked about ----
// The derived slot record narrowed to clinic sessions (and one service, when given), so a shared
// helper counts exactly those. Nothing is counted here.
export function clinicView(d, service = null) {
  const keep = (s) => s && s.sessionType === SESSION_TYPE && (!service || s.service === service);
  const sessions = new Map([...d.sessions].filter(([, s]) => keep(s)));
  const appointments = new Map([...d.appointments].filter(([, a]) => sessions.has(a.sessionId)));
  return { ...d, sessions, appointments };
}
export const servicesOf = (d) => [...new Set([...d.sessions.values()].filter((s) => s.sessionType === SESSION_TYPE && s.service).map((s) => s.service))];

// ---- the five measures (each through a shared helper) ----
// 1. Missed appointment rate: appointments in clinic sessions marked missed, out of those due in
//    the period, leaving out those cancelled before the day. Helper noShowRate.
export const missedRate = (d, { since, until, service = null }) => noShowRate(clinicView(d, service), { since, until, sessionType: SESSION_TYPE });
// 2. Slot utilisation: slots used (a missed appointment used its slot) out of slots released in
//    clinic sessions held in the period, after reductions. Helper utilisation.
export const slotUtilisation = (d, { since, until, service = null }) => utilisation(clinicView(d, service), { since, until, sessionType: SESSION_TYPE });
// #144 "added on the day" (booked on the clinic's own day, walk-ins included), beside measures 1 and 2:
// of the appointments due, and of the slots used, those added on the day. Each keeps its figure.
export const missedAddedOnTheDay = (d, { since, until, service = null }) => dueAddedOnTheDay(clinicView(d, service), { since, until, sessionType: SESSION_TYPE });
export const usedSlotsAddedOnTheDay = (d, { since, until, service = null }) => usedAddedOnTheDay(clinicView(d, service), { since, until, sessionType: SESSION_TYPE });
// Beside it (#184), the same used slots split into attended and missed, so a reader can see that a
// missed appointment counts as a used slot. The same sessions as the helper utilisation (held,
// released, started in the period) and the same "kept its place" rule (holdsPlace); capped at the
// session's capacity as the helper is, missed first. Not a sixth measure: a breakdown of the second.
export function usedSlots(d, { since, until, service = null }) {
  const v = clinicView(d, service);
  const lo = since == null ? -Infinity : Date.parse(since); const hi = Date.parse(until);
  let used = 0; let attended = 0; let missed = 0;
  for (const s of v.sessions.values()) {
    if (s.state !== 'held' || !s.released || !(s.startMs >= lo && s.startMs < hi)) continue;
    const f = sessionFill(v, s.id);
    const kept = appointmentsOf(v, s.id).filter(holdsPlace);
    const m = Math.min(kept.filter((a) => a.state === 'no-show').length, f.capacity);
    const n = Math.min(f.booked, f.capacity);
    used += n; missed += m; attended += Math.min(kept.filter(cameIn).length, n - m); // #144: seen from booked too
  }
  return { used, attended, missed };
}
// 3. Referral to first appointment: days from referral accepted to the first finished visit,
//    median, by service; with the referrals still waiting beside it. Helper stageToFirstAttended.
//    #496: a walk-in whose every visit ended with the patient leaving before being seen is left out:
//    the code exists only because they walked in, so nobody waits for a first appointment. A booked
//    referral who left is still waiting, and a walk-in booked again is counted.
const walkedInAndLeft = (c, index) => {
  if (c.source !== 'walk-in') return false;
  const visits = index?.get(c.code) || [];
  return visits.length > 0 && visits.every((a) => a.state === 'cancelled' && a.arrivedAt);
};
export const referralToFirst = (codesD, index, { since, until, minGroup = MIN_GROUP }) => stageToFirstAttended(
  { ...codesD, codes: new Map([...codesD.codes].filter(([, c]) => !walkedInAndLeft(c, index))) }, index,
  { stage: ACCEPTED, since, until, kind: CODE_KIND, minGroup });
// 4. Wait to be seen (core/visit-words.js): arrived to called, median minutes. Helper waitInClinic.
export const clinicWait = (d, { since, until, service = null }) => waitInClinic(clinicView(d, service), { since, until, sessionType: SESSION_TYPE });
//    Beside it (#185): called against the later of arrival and the booked time. Helper waitPastBooked.
export const clinicWaitPastBooked = (d, { since, until, service = null }) => waitPastBooked(clinicView(d, service), { since, until, sessionType: SESSION_TYPE });
// 5. Clinic start punctuality: clinic sessions held in the period whose first patient was called
//    no later than ON_TIME_MINUTES after the planned start (early counts as on time), out of the
//    sessions held in which anyone was called. Helper firstCalledVsStart for each session.
export function startPunctuality(d, { since, until, service = null, windowMinutes = ON_TIME_MINUTES }) {
  const lo = since == null ? -Infinity : Date.parse(since); const hi = Date.parse(until);
  // noCallTimes: held sessions with patients seen ("Seen, no times") but no call time at all: seen, not "nobody called".
  // lateMaybe: counted late on the first recorded call, but a patient seen with no times arrived before it, so the
  // clinic may have started on time (firstCalledVsStart's atMost).
  let onTime = 0; let held = 0; let nobodyCalled = 0; let noCallTimes = 0; let lateMaybe = 0;
  for (const s of clinicView(d, service).sessions.values()) {
    if (s.state !== 'held' || !(s.startMs >= lo && s.startMs < hi)) continue;
    const { minutes, leftOut, atMost } = firstCalledVsStart(d, { sessionId: s.id });
    if (minutes == null) { if (leftOut) noCallTimes++; else nobodyCalled++; continue; }
    held++;
    if (minutes <= windowMinutes) onTime++;
    else if (atMost) lateMaybe++;
  }
  return { value: held ? onTime / held : null, numerator: onTime, denominator: held, nobodyCalled, noCallTimes, lateMaybe };
}

// ---- the queue for one clinic session ----
// The open patient keeps its place: the list is in booked-time order and never re-sorts by state,
// so a second tap lands where the first did.
export function queueOf(d, sessionId, now) {
  const s = d.sessions.get(sessionId);
  if (!s) return [];
  return (s.appointments || []).map((id) => d.appointments.get(id)).filter(Boolean)
    .filter((a) => a.state !== 'cancelled' || a.arrivedAt) // cancelled before arriving: not coming, counted only
    .map((a) => ({ a, dueMs: dueMs(d, a) }))
    // A walk-in has no slot (#402): it sits at the time it arrived.
    .sort((x, y) => x.dueMs - y.dueMs || (x.a.id < y.a.id ? -1 : 1));
}
export const minutesBetween = (fromIso, toIso) => Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / MIN));

// ---- one clinic's day ----
export function dayOf(d, s, now) {
  const appts = (s.appointments || []).map((id) => d.appointments.get(id)).filter(Boolean);
  const fill = sessionFill(d, s.id);
  const count = (f) => appts.filter(f).length;
  const waiting = appts.filter((a) => a.state === 'arrived').map((a) => minutesBetween(a.arrivedAt, now));
  const open = appts.filter((a) => ['booked', 'arrived', 'called'].includes(a.state));
  const first = firstCalledVsStart(d, { sessionId: s.id });
  const end = overrun(d, { sessionId: s.id });
  return {
    // Used + empty = offered, always: a missed appointment and a patient who left before being seen
    // used their slot; a cancelled booking's slot is empty again, or refilled by another booking.
    templateSlots: s.timed ? s.plannedCapacity : null, capacity: s.state === 'cancelled' ? 0 : fill.capacity, used: s.state === 'cancelled' ? 0 : fill.booked,
    empty: s.state === 'cancelled' ? 0 : Math.max(0, fill.capacity - fill.booked),
    cancelled: count((a) => a.state === 'cancelled' && !a.arrivedAt), missed: count((a) => a.state === 'no-show'),
    cancelledOnTheDay: cancelledOnTheDay(d, s), // #185: of those, cancelled on the clinic's own day (site clock)
    attended: count(cameIn), finished: count((a) => a.state === 'finished'),
    toCome: count((a) => a.state === 'booked'), waitingNow: waiting.length, longestWaitMinutes: waiting.length ? Math.max(...waiting) : null,
    withClinician: count((a) => a.state === 'called'), leftBeforeSeen: count((a) => a.state === 'cancelled' && a.arrivedAt),
    firstCalledMinutes: first.minutes, overrunMinutes: open.length ? null : end.minutes, // only once nobody is still booked, waiting or in
    // #144 point 4: when nobody had arrived by the planned start (the first booked patients missed or came
    // late), the start figure alone blames the clinic; beside it, the first call against the first arrival.
    firstCalledFromArrivalMinutes: first.minutesFromFirstArrival, nobodyHereAtStart: first.nobodyHereAtStart === true,
    // Patients closed as "Seen, no times" have no finish time, and no call time unless Call in was tapped: the start figure may be later than
    // the truth (atMost) and the overrun only the earliest the clinic can have ended (atLeast).
    noTimes: count((a) => a.state === 'finished' && a.noTimes), firstCalledAtMost: Boolean(first.atMost), overrunAtLeast: !open.length && Boolean(end.atLeast),
    corrections: appts.reduce((n, a) => n + (a.corrections?.length || 0), 0),
    // #144 point 5: on this clinic's list, booked from another service's list on purpose (a person picked it).
    otherService: count((a) => holdsPlace(a) && serviceMismatched(d, a)),
    open,
  };
}

// ---- short-notice cancellations (#185 item 9) ----
// Bookings of one clinic cancelled on the clinic's own date (the site's clock) before the patient
// arrived, worked out from what each appointment already keeps: its cancel time (closedAt) and who
// cancelled (cancelBy, site or patient). A booking cancelled as made in error is left out: nobody
// was ever coming. A patient who arrived and left is not here (that is "left before being seen").
export const BOOKED_IN_ERROR = 'Booked in error';
export function cancelledOnTheDay(d, s) {
  const out = { total: 0, bySite: 0, byPatient: 0 };
  for (const id of s.appointments || []) {
    const a = d.appointments.get(id);
    if (!a || a.state !== 'cancelled' || a.arrivedAt || !a.closedAt || a.cancelReason === BOOKED_IN_ERROR) continue;
    if (localDate(a.closedAt, d.offsetMinutes || 0) !== s.date) continue;
    out.total++;
    if (a.cancelBy === 'site') out.bySite++; else if (a.cancelBy === 'patient') out.byPatient++;
  }
  return out;
}

// ---- free slots, offered only in sessions of the referral's own service ----
// The core does not tie a booking to a service; this does, for every screen and the guide.
// `sessions` is a neutral list: [{ id, service, state, released, startMs, start, slots: [{ time, taken }] }].
const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
export function nextFreeSlots(sessions, { service, nowMs, exceptSessionId = null, limit = 3, untilMs = Infinity }) {
  if (!service) return [];
  const out = [];
  const list = sessions.filter((s) => s.service === service && s.id !== exceptSessionId && (s.state === 'planned' || s.state === 'reduced') && s.released !== false)
    .sort((a, b) => a.startMs - b.startMs || (a.id < b.id ? -1 : 1));
  for (const s of list) {
    for (const slot of s.slots) {
      if (slot.taken) continue;
      const at = s.startMs + (toMinutes(slot.time) - toMinutes(s.start)) * MIN;
      if (at <= nowMs || at > untilMs) continue;
      out.push({ sessionId: s.id, slotTime: slot.time, atMs: at, date: s.date ?? null });
      if (out.length >= limit) return out;
    }
  }
  return out;
}
// Move-or-Cancel: one distinct free slot for each open booking of a clinic being cancelled, in
// booked-time order: same service, never sooner than now plus the notice, and on or after the
// booking's own date. null when none is free: then only Cancel is offered.
export function moveTargets(sessions, { service, exceptSessionId, bookings, nowMs, fromDate, noticeHours = MOVE_NOTICE_HOURS }) {
  const all = nextFreeSlots(sessions, { service, nowMs: nowMs + noticeHours * 60 * MIN, exceptSessionId, limit: 500 })
    .filter((x) => !fromDate || (x.date ?? '') >= fromDate);
  const used = new Set();
  return [...bookings].sort((a, b) => (a.slotTime < b.slotTime ? -1 : a.slotTime > b.slotTime ? 1 : a.appointmentId < b.appointmentId ? -1 : 1))
    .map((b) => {
      const to = all.find((x) => !used.has(`${x.sessionId} ${x.slotTime}`)) || null;
      if (to) used.add(`${to.sessionId} ${to.slotTime}`);
      return { ...b, moveTo: to };
    });
}
// The neutral list from the derived record (pack) …
export const sessionsFromDerived = (d) => [...clinicView(d).sessions.values()].map((s) => ({
  id: s.id, service: s.service, state: s.state, released: s.released, startMs: s.startMs, start: s.start, date: s.date, placeId: s.placeId,
  slots: slotTimes(s).map((time) => ({ time, taken: Boolean(placeTaken(d, s, { slotTime: time })) })) }));
// … and from what ospeli_slots_sessions answers (screens).
export const sessionsFromRead = (list) => (list || []).filter((s) => s.sessionType === SESSION_TYPE && s.timed !== false).map((s) => ({
  id: s.id, service: s.service, state: s.state, released: s.released, startMs: Date.parse(s.startsAt), start: s.start, date: s.date,
  slots: (s.slots || []).map((x) => ({ time: x.time, taken: Boolean(x.appointmentId) })) }));

// The waiting list for a first appointment, longest wait first (wait only: no urgency). ONE order
// for the screen (rows from ospeli_codes_list) and the guide (rows from the derived record):
// rows are { code, service, state, openedAt, booked, attended }.
export function firstAppointmentList(rows, { service = null } = {}) {
  return rows.filter((r) => r.state === 'open' && !r.booked && !r.attended && (!service || r.service === service))
    .sort((x, y) => Date.parse(x.openedAt) - Date.parse(y.openedAt) || (x.code < y.code ? -1 : 1));
}
// The rows from what ospeli_codes_list answers (screens) …
export const rowsFromList = (codes) => (codes || []).map((c) => ({ ...c, booked: Boolean(c.booked), attended: c.lastAttendedAt != null }));
// … and from the derived record (pack). rebookOf: the last missed or cancelled appointment not yet rebooked.
export function waitingReferrals(codesD, index, { service = null, now }) {
  const rows = [...codesD.codes.values()].filter((c) => c.kind === CODE_KIND).map((c) => {
    const att = attendanceOf(index, c.code);
    const last = (index?.get(c.code) || []).filter((a) => (a.state === 'no-show' || a.state === 'cancelled') && !a.rebookedBy).at(-1) || null;
    return { code: c.code, service: c.service, state: c.state, openedAt: c.openedAt, booked: att.open.length > 0, attended: att.everAttended,
      label: codeLabel(c.code), waitingDays: waitingDays(c, now), appointments: att.count, rebookOf: last?.id ?? null };
  });
  return firstAppointmentList(rows, { service });
}
// "today", "1 day", "12 days".
export const daysWords = (n) => (n <= 0 ? 'today' : n === 1 ? '1 day' : `${n} days`);
export const waitedWords = (n) => (n <= 0 ? 'added today' : `waiting ${daysWords(n)}`);

// ---- guide rules: fixed, checkable rules. A rule suggests; a person decides. ----
const pct = (x) => `${roundPercent(x * 100)}%`;
const dayWord = (date) => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][weekdayOf(date) - 1];
const shortDate = (date) => `${dayWord(date)} ${Number(date.slice(8))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(date.slice(5, 7)) - 1]}`;
export const slotWords = (date, hhmm) => `${shortDate(date)}, ${hhmm}`;
const sameService = (word) => word || 'this clinic';

// Rule 1. Weeks run back from `now` in whole weeks, newest last.
export function ruleMissedHigh(d, { now, serviceWords = {} }) {
  const out = [];
  const end = Date.parse(now);
  for (const service of servicesOf(d)) {
    const weeks = [];
    for (let w = MISSED_LOOKBACK_WEEKS; w >= 1; w--) {
      const since = new Date(end - w * 7 * DAY).toISOString(); const until = new Date(end - (w - 1) * 7 * DAY).toISOString();
      weeks.push({ until, ...missedRate(d, { since, until, service }) });
    }
    const all = missedRate(d, { since: new Date(end - MISSED_LOOKBACK_WEEKS * 7 * DAY).toISOString(), until: now, service });
    if (all.denominator < MISSED_MIN_DUE || !(all.value > MISSED_ABOVE)) continue;
    const word = sameService(serviceWords[service]);
    out.push({ rule: 'missed-high', id: `missed-high:${service}`, service,
      text: `Review how the ${word} books: ${pct(all.value)} of appointments were missed over the last ${MISSED_LOOKBACK_WEEKS} weeks.`,
      why: `${all.numerator} of ${all.denominator} appointments due were missed (the usual level set here is ${pct(MISSED_ABOVE)}, an example setting). Week by week, oldest first: ${weeks.map((x) => `${x.numerator} of ${x.denominator}`).join('; ')}.`,
      basis: GUIDE_RULES[0].basis, weeks: weeks.map((x) => ({ until: x.until, missed: x.numerator, due: x.denominator })), action: null, actions: [] });
  }
  return out;
}

// Rule 2. Prefilled bookings for a person to tap; the guide never books.
export function ruleEmptySoon(d, codesD, index, { now, serviceWords = {}, offsetMinutes = 0, siteOf = () => null }) {
  const out = [];
  const offered = new Set();
  const nowMs = Date.parse(now);
  const all = sessionsFromDerived(d);
  for (const s of all.filter((x) => (x.state === 'planned' || x.state === 'reduced') && x.released !== false && x.startMs > nowMs - 12 * 60 * MIN && x.startMs <= nowMs + EMPTY_WITHIN_HOURS * 60 * MIN)
    .sort((a, b) => a.startMs - b.startMs)) {
    const free = nextFreeSlots([s], { service: s.service, nowMs, limit: 50 });
    if (!free.length) continue;
    const list = waitingReferrals(codesD, index, { service: s.service, now });
    const waiting = list.filter((r) => !offered.has(r.code)); // the same order as the waiting list; never one patient in two suggestions
    if (!waiting.length) continue;
    const n = Math.min(free.length, waiting.length, OFFER_AT_MOST);
    const word = sameService(serviceWords[s.service]);
    const date = localDate(new Date(s.startMs).toISOString(), offsetMinutes);
    const actions = [];
    for (let i = 0; i < n; i++) {
      const w = waiting[i];
      offered.add(w.code);
      actions.push({ command: 'ospeli_slots_book', label: `Book ${w.label} (${waitedWords(w.waitingDays)}) at ${free[i].slotTime}`,
        input: { sessionId: s.id, slotTime: free[i].slotTime, code: w.code, slotType: 'new', bookedFrom: w.rebookOf ? 'rebook' : 'referral', ...(w.rebookOf ? { rebookOf: w.rebookOf } : {}) } });
    }
    const site = siteOf(s.placeId); // two sites: the card names the session's site (Critic, #271)
    out.push({ rule: 'empty-soon', id: `empty-soon:${s.id}`, service: s.service, sessionId: s.id,
      text: `${free.length} empty slot${free.length === 1 ? '' : 's'} in the ${word}${site ? ` at ${site}` : ''} on ${shortDate(date)}: offer ${n === 1 ? 'it' : 'them'} to the longest-waiting referrals.`,
      why: `${list.length} referral${list.length === 1 ? ' is' : 's are'} waiting for a first ${word} appointment (the longest: ${waitedWords(list[0].waitingDays)}). Offered in the waiting list's own order, by wait only, in sessions of the same service.`,
      basis: GUIDE_RULES[1].basis, action: actions[0], actions });
  }
  return out;
}

// Rule 3. Arrival compared with the booked slot (dueMs), never with a person.
export function ruleArrivalsBunched(d, { now, serviceWords = {} }) {
  const out = [];
  const end = Date.parse(now); const lo = end - MISSED_LOOKBACK_WEEKS * 7 * DAY;
  for (const service of servicesOf(d)) {
    const view = clinicView(d, service);
    const arrived = [...view.appointments.values()].filter((a) => a.arrivedAt && a.slotTime && Date.parse(a.arrivedAt) >= lo && Date.parse(a.arrivedAt) < end);
    if (arrived.length < BUNCHED_MIN_ARRIVED) continue;
    const early = arrived.filter((a) => dueMs(d, a) - Date.parse(a.arrivedAt) >= EARLY_MINUTES * MIN).length;
    if (early / arrived.length < BUNCHED_SHARE) continue;
    const wait = clinicWait(d, { since: new Date(lo).toISOString(), until: now, service });
    const word = sameService(serviceWords[service]);
    out.push({ rule: 'arrivals-bunched', id: `arrivals-bunched:${service}`, service,
      text: `Most patients at the ${word} arrive at the start, not at their slot: consider a staggered template, or telling each patient their own slot time.`,
      why: `${early} of ${arrived.length} patients (${pct(early / arrived.length)}) arrived ${EARLY_MINUTES} minutes or more before their booked slot over the last ${MISSED_LOOKBACK_WEEKS} weeks. Median wait from arrived to called: ${wait.medianMinutes == null ? 'none yet' : `${Math.round(wait.medianMinutes)} min`} (${wait.n} patients).`,
      basis: GUIDE_RULES[2].basis, earlyShare: early / arrived.length, medianWaitMinutes: wait.medianMinutes, action: null, actions: [] });
  }
  return out;
}

// The site's own date at `now`, and the dates around it.
export const today = (now, offsetMinutes) => localDate(now, offsetMinutes);
export { addDays, localInstant, shortDate };

// ---- the slip for the patient (#151 point 4) ----
// What the desk prints or copies for a patient on the queue: the patient number in large type, the
// clinic (the service, by the name the site gave it) and the booked time. Only these: paper and pasted
// text leave the phone, so no name, no other time, no id, and neither the room or place nor the site
// goes on it (panel 28 Dec, item 4; security read, 29 Dec). Built when asked; nothing is stored.
export function slipOf(p, clinic) {
  // A walk-in has no booked time; the slip says "Walk-in" and makes none up (no booked-time words, #402).
  return { code: codeLabel(p.code).replace(/^Patient /, ''), label: codeLabel(p.code), clinic: clinic?.serviceWord || 'Clinic',
    booked: p.slotTime ? `Booked for ${p.slotTime}` : 'Walk-in' };
}
export const slipText = (s) => [s.label, s.clinic, s.booked].join('\n');
