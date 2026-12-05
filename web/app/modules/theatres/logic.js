// Operating rooms (theatres) and procedure lists (area A4): pure functions for the screens, the
// measures and the guide. No screen code, no storage and no clock: the caller passes `now`.
//
// What is written where. An operating list is a session of the shared slot object (core/slots.js),
// one type of session per theatre, with a visit order: the list order. A case is an appointment
// on it, for a patient code of the shared patient code object (core/codes.js). The case's times are
// written once each, in the record that owns them:
//   Patient sent for            code stage 'theatre.sent-for'        (ospeli_codes_stage)
//   Patient arrived     appointment step 'arrived'           (ospeli_slots_step; undo: ospeli_slots_step_correct)
//   In theatre                  appointment step 'called'            (ospeli_slots_step; undo: ospeli_slots_step_correct)
//   Out of theatre              appointment step 'finished'          (ospeli_slots_step)
//   Left recovery               code stage 'theatre.recovery-left'   (ospeli_codes_stage)
// A cancellation is the shared cancel with a picked reason. This module writes only its own late-start
// reason, the checklist pauses (done or not done, by role) and its guide switch.
//
// Operations only: no procedure name, no diagnosis, no clinical note, no fitness decision. A patient
// is a code ("Patient P12"). Measures theatres, sessions and services, never a surgeon, an
// anaesthetist, a nurse or a team: no figure here names, times or ranks a person.

import { deriveSlots, slotCatalogue, firstCalledVsStart, localInstant, localDate, addDays, SLOT_EVENT_TYPES } from '../../core/slots.js';
import { deriveCodes, codeLabel, CODE_EVENT_TYPES } from '../../core/codes.js';

const MIN = 60e3;
const DAY = 864e5;

export const CODE_KIND = 'theatre-case';
export const GUIDE_SUBJECT = 'theatres-guide';
export const STAGE_LISTED = 'theatre.listed';
export const STAGE_SENT_FOR = 'theatre.sent-for';
export const STAGE_RECOVERY_LEFT = 'theatre.recovery-left';

// The theatres, a fixed list until the core has a room place type: each is its own type of session,
// so two lists of one service at the same time in two theatres never look like one list.
export const THEATRES = [
  { id: 'theatre-1', name: 'Theatre 1' },
  { id: 'theatre-2', name: 'Theatre 2' },
  { id: 'theatre-3', name: 'Theatre 3' },
  { id: 'theatre-4', name: 'Theatre 4' },
];
export const THEATRE_IDS = THEATRES.map((t) => t.id);
export const theatreName = (id) => THEATRES.find((t) => t.id === id)?.name || null;

// Example services: a pick list, not a standard. A service is never a person.
export const SERVICES = {
  'general-surgery': 'General surgery',
  orthopaedics: 'Bones and joints (orthopaedics)',
  gynaecology: 'Gynaecology',
  urology: 'Urology',
  ent: 'Ear, nose and throat',
};

// Example settings, not standards. A site sets its own with its theatre team.
export const ON_TIME_MINUTES = 15;      // a list starts on time when the first patient is in theatre within this many minutes of the planned start
export const RELEASE_AHEAD_DAYS = 7;    // a list given back this many days ahead or more is left out of utilisation (time others could use)
export const MIN_GROUP = 3;             // small-number rule: a figure for one service needs at least this many sessions
export const REASON_MIN = 3;            // guide rule 2: at least this many cancellations for one reason in the last four weeks
export const UNDO_MINUTES = 2;          // the screen offers Undo this long after a stamp (the shared undo has its own rules)

// The case's stamps, in order. `record`: which shared record holds it.
export const STEPS = [
  { id: 'sent-for', word: 'Patient sent for', button: 'Patient sent for', record: 'code', stage: STAGE_SENT_FOR },
  { id: 'arrived', word: 'Patient arrived', button: 'Patient arrived', record: 'appointment' },
  { id: 'called', word: 'In theatre', button: 'In theatre', record: 'appointment' },
  { id: 'finished', word: 'Out of theatre', button: 'Out of theatre', record: 'appointment' },
  { id: 'recovery-left', word: 'Left recovery', button: 'Left recovery', record: 'code', stage: STAGE_RECOVERY_LEFT },
];

// The three pauses of the surgical safety checklist. Recorded only as done or not done, by role.
// The theatre team runs the checklist; Ospeli holds none of its content.
export const PAUSES = [
  { id: 'sign-in', word: 'Sign in', when: 'before anaesthesia' },
  { id: 'time-out', word: 'Time out', when: 'before the procedure starts' },
  { id: 'sign-out', word: 'Sign out', when: 'before the patient leaves theatre' },
];
export const PAUSE_IDS = PAUSES.map((p) => p.id);

// Why the first case of a list went into theatre late. A pick, never text, and never a person.
export const LATE_START_REASONS = ['Patient not ready', 'Ward bed not ready', 'Kit not ready', 'Team not in place', 'Previous list overran', 'Theatre not ready', 'Emergency case first', 'Other'];

// Why a case was cancelled. Added to the shared cancel reasons (SLOT_REASONS in the pack). Whether a
// reason is usually avoidable by the site is an example setting, set locally with the theatre team.
export const CANCEL_REASONS = [
  { reason: 'No ward bed', by: 'site', avoidable: true },
  { reason: 'No critical care bed', by: 'site', avoidable: true },
  { reason: 'List ran out of time', by: 'site', avoidable: true },
  { reason: 'Team not available', by: 'site', avoidable: true },
  { reason: 'Kit or equipment not ready', by: 'site', avoidable: true },
  { reason: 'Theatre not available', by: 'site', avoidable: true },
  { reason: 'Paperwork not ready', by: 'site', avoidable: true },
  { reason: 'Emergency case took the time', by: 'site', avoidable: false },
  { reason: 'Clinical team decision on the day', by: 'site', avoidable: false },
  { reason: 'Patient did not come', by: 'patient', avoidable: false },
  { reason: 'Patient asked to cancel', by: 'patient', avoidable: false },
  { reason: 'Other', by: 'site', avoidable: false },
];
export const THEATRE_CANCEL_REASONS = CANCEL_REASONS.map((c) => c.reason).filter((r) => r !== 'Patient asked to cancel' && r !== 'Other');
export const BOOKED_IN_ERROR = 'Booked in error';
const avoidableOf = (reason) => CANCEL_REASONS.find((c) => c.reason === reason)?.avoidable ?? false;

// The guide is on until a person switches it off (theatres.guide-set, a people-only command).
export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'theatres.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

export const READ_TYPES = [...new Set([...SLOT_EVENT_TYPES, ...CODE_EVENT_TYPES, 'theatres.late-start-reason', 'theatres.checklist-recorded', 'theatres.guide-set'])];

// ---- the record ----
// Replay the log into operating lists and cases. `pack` is this module's pack (session types and
// code kinds); it is passed in so this file never imports the pack (the pack imports this file).
//   list { id, theatre, theatreName, service, date, start, minutes, startMs, endMs, state, closedAt, reason, lateReason, cases: [case] }
//   case { id, code, label, order, state, cancelReason, cancelBy, cancelledAt, sentForAt, arrivedAt, calledAt, finishedAt, recoveryLeftAt, codeStage, checklist: { pause: { done, at, byRole } } }
export function deriveTheatres(events, { pack, offsetMinutes = 0 }) {
  const catalogue = slotCatalogue([pack], null);
  const d = deriveSlots(events, { catalogue, offsetMinutes });
  const cd = deriveCodes(events, { packs: [pack] });
  const lateReasons = new Map();
  const checks = new Map();
  for (const e of events) {
    if (e.type === 'theatres.late-start-reason' && LATE_START_REASONS.includes(e.data?.reason)) lateReasons.set(e.subject, { reason: e.data.reason, at: e.at, byRole: e.actorRole });
    if (e.type === 'theatres.checklist-recorded' && PAUSE_IDS.includes(e.data?.pause) && typeof e.data?.done === 'boolean') {
      if (!checks.has(e.subject)) checks.set(e.subject, {});
      checks.get(e.subject)[e.data.pause] = { done: e.data.done, at: e.at, byRole: e.actorRole };
    }
  }
  const lists = new Map();
  for (const s of d.sessions.values()) {
    if (!THEATRE_IDS.includes(s.sessionType)) continue;
    const cases = s.appointments.map((id) => d.appointments.get(id)).filter(Boolean).map((a) => {
      const c = cd.codes.get(a.code);
      const stageAt = (stage) => c?.stages.find((x) => x.stage === stage)?.at ?? null;
      return {
        id: a.id, code: a.code, label: codeLabel(a.code), order: a.visitOrder, state: a.state,
        cancelReason: a.state === 'cancelled' ? a.cancelReason : null, cancelBy: a.state === 'cancelled' ? a.cancelBy : null, cancelledAt: a.state === 'cancelled' ? a.closedAt : null,
        sentForAt: stageAt(STAGE_SENT_FOR), arrivedAt: a.arrivedAt, calledAt: a.calledAt, finishedAt: a.finishedAt, recoveryLeftAt: stageAt(STAGE_RECOVERY_LEFT),
        codeStage: c?.stage ?? null, codeState: c?.state ?? null, corrections: a.corrections.length, checklist: { ...(checks.get(a.id) || {}) },
      };
    }).sort((x, y) => (x.order ?? 0) - (y.order ?? 0) || (x.id < y.id ? -1 : 1));
    lists.set(s.id, {
      id: s.id, theatre: s.sessionType, theatreName: theatreName(s.sessionType), service: s.service, date: s.date, start: s.start, minutes: s.minutes,
      startMs: s.startMs, endMs: s.endMs, state: s.state, closedAt: s.closedAt, reason: s.reason, lateReason: lateReasons.get(s.id) || null, cases,
    });
  }
  return { lists, slots: d, codes: cd, offsetMinutes };
}

const ms = (iso) => (iso ? Date.parse(iso) : null);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const inPeriod = ({ since = null, until }) => { const lo = since == null ? -Infinity : Date.parse(since); const hi = Date.parse(until); return (t) => t != null && t >= lo && t < hi; };
const rate = (numerator, denominator) => ({ value: denominator ? numerator / denominator : null, numerator, denominator });
const forService = (l, service) => !service || l.service === service;

// The step a case is at, and the next one (null when nothing is left to stamp).
export function caseStage(c) {
  if (c.state === 'cancelled') return { at: 'cancelled', next: null };
  const done = { 'sent-for': c.sentForAt, arrived: c.arrivedAt, called: c.calledAt, finished: c.finishedAt, 'recovery-left': c.recoveryLeftAt };
  let last = null;
  for (const s of STEPS) if (done[s.id]) last = s.id;
  const idx = last ? STEPS.findIndex((s) => s.id === last) : -1;
  // A patient already arrived without "sent for" skips it; nothing after Left recovery.
  return { at: last, next: STEPS[idx + 1]?.id ?? null };
}

// Was a list given back (cancelled) far enough ahead to leave out of utilisation?
export const releasedEarly = (l, aheadDays = RELEASE_AHEAD_DAYS) => l.state === 'cancelled' && ms(l.closedAt) != null && ms(l.closedAt) <= l.startMs - aheadDays * DAY;

// Minutes patients were in theatre (in theatre to out of theatre) within the planned session.
// Only cases with both times count; `leftOut` says how many were in theatre with no out time.
export function usedMinutes(l) {
  let used = 0; let leftOut = 0;
  for (const c of l.cases) {
    if (!c.calledAt) continue;
    if (!c.finishedAt) { leftOut++; continue; }
    const from = Math.max(ms(c.calledAt), l.startMs); const to = Math.min(ms(c.finishedAt), l.endMs);
    if (to > from) used += (to - from) / MIN;
  }
  return { used, leftOut };
}

// The lists a period's measures are about: planned to start in the period and ended by `until`.
const listsIn = (view, { since, until, service = null }) => {
  const inP = inPeriod({ since, until });
  return [...view.lists.values()].filter((l) => inP(l.startMs) && l.endMs <= Date.parse(until) && forService(l, service));
};

// 1. Theatre session utilisation: minutes patients were in theatre within the planned session, out
// of planned session minutes. A list given back 7 days or more ahead (example setting) is left out; a
// list given back later, or planned and never used, counts as planned time with 0 used. Local definition.
export function sessionUtilisation(view, { since, until, service = null, aheadDays = RELEASE_AHEAD_DAYS }) {
  let used = 0; let planned = 0; let leftOut = 0; let releasedEarlyN = 0; let releasedLateN = 0; let unused = 0;
  for (const l of listsIn(view, { since, until, service })) {
    if (releasedEarly(l, aheadDays)) { releasedEarlyN++; continue; }
    planned += l.minutes;
    if (l.state === 'cancelled') { releasedLateN++; continue; }
    const u = usedMinutes(l);
    if (!l.cases.some((c) => c.calledAt)) unused++;
    used += u.used; leftOut += u.leftOut;
  }
  return { ...rate(used, planned), leftOut, releasedEarly: releasedEarlyN, releasedLate: releasedLateN, unused };
}

// First patient in theatre against the planned start, minutes (below zero: early). null: nobody yet.
// Through the shared helper firstCalledVsStart (core/slots.js): "called" is "in theatre".
export const startMinutes = (view, l) => firstCalledVsStart(view.slots, { sessionId: l.id }).minutes;

// 2. On-time starts: lists held (anyone in theatre) whose first patient was in theatre no later than
// the window after the planned start, out of lists held. Late starts are the rest. Local definition.
export function onTimeStarts(view, { since, until, service = null, windowMinutes = ON_TIME_MINUTES }) {
  let onTime = 0; let held = 0;
  for (const l of listsIn(view, { since, until, service })) {
    if (l.state === 'cancelled') continue;
    const m = startMinutes(view, l);
    if (m == null) continue;
    held++;
    if (m <= windowMinutes) onTime++;
  }
  return { ...rate(onTime, held), late: held - onTime };
}

// When a cancellation happened, against the list's own day (the site's calendar).
export const cancelledOnTheDay = (l, c, offsetMinutes) => c.state === 'cancelled' && ms(c.cancelledAt) >= localInstant(l.date, '00:00', offsetMinutes);

// 3. Cancellations on the day: cases cancelled on the list's own day, out of cases listed for that
// day (left out: cases cancelled before the day, and cases booked in error). By reason and by the
// "usually avoidable" example flag. Local definition.
export function onTheDayCancellations(view, { since, until, service = null }) {
  let listed = 0; let cancelled = 0; let avoidable = 0;
  const byReason = {};
  const cases = [];
  for (const l of listsIn(view, { since, until, service })) {
    if (l.state === 'cancelled') continue;
    for (const c of l.cases) {
      if (c.state === 'cancelled' && (c.cancelReason === BOOKED_IN_ERROR || !cancelledOnTheDay(l, c, view.offsetMinutes))) continue;
      listed++;
      if (c.state !== 'cancelled') continue;
      cancelled++;
      if (avoidableOf(c.cancelReason)) avoidable++;
      byReason[c.cancelReason || 'Other'] = (byReason[c.cancelReason || 'Other'] || 0) + 1;
      cases.push({ code: c.code, label: c.label, listId: l.id, date: l.date, reason: c.cancelReason });
    }
  }
  return { ...rate(cancelled, listed), avoidable, byReason, cases };
}

// The gaps between cases of one list: out of theatre to the next patient in theatre, in minutes,
// in the order patients went in. A pair with a missing time is counted apart (leftOut).
export function turnarounds(l) {
  const inOrder = l.cases.filter((c) => c.calledAt).sort((a, b) => ms(a.calledAt) - ms(b.calledAt));
  const out = []; let leftOut = 0;
  for (let i = 1; i < inOrder.length; i++) {
    const prev = inOrder[i - 1]; const next = inOrder[i];
    if (!prev.finishedAt) { leftOut++; continue; }
    out.push({ minutes: Math.max(0, (ms(next.calledAt) - ms(prev.finishedAt)) / MIN), at: next.calledAt });
  }
  return { gaps: out, leftOut };
}

// 4. Theatre turnaround: out of theatre to the next patient in theatre, same theatre and list, median
// minutes, for next patients in theatre in the period. Local definition (glossary "turnover time").
export function theatreTurnaround(view, { since, until, service = null }) {
  const inP = inPeriod({ since, until });
  const xs = []; let leftOut = 0;
  for (const l of view.lists.values()) {
    if (!forService(l, service)) continue;
    const t = turnarounds(l);
    for (const g of t.gaps) if (inP(ms(g.at))) xs.push(g.minutes);
    if (inP(l.startMs)) leftOut += t.leftOut;
  }
  return { value: median(xs), n: xs.length, leftOut };
}

// 5. Checklist recorded complete: cases out of theatre in the period with all three pauses recorded
// "done", out of cases out of theatre in the period. Ospeli does not check how the checklist was run.
export function checklistComplete(view, { since, until, service = null }) {
  const inP = inPeriod({ since, until });
  let n = 0; let complete = 0; let notDone = 0; let missing = 0;
  for (const l of view.lists.values()) {
    if (!forService(l, service)) continue;
    for (const c of l.cases) {
      if (!inP(ms(c.finishedAt))) continue;
      n++;
      const vals = PAUSE_IDS.map((p) => c.checklist[p]?.done);
      if (vals.every((v) => v === true)) complete++;
      else if (vals.some((v) => v === false)) notDone++;
      else missing++;
    }
  }
  return { ...rate(complete, n), notDone, missing };
}

// One list's day in numbers, for the session review.
export function listReview(view, l, now) {
  const u = usedMinutes(l);
  const start = startMinutes(view, l);
  const outs = l.cases.filter((c) => c.finishedAt).map((c) => ms(c.finishedAt));
  const ended = Date.parse(now) >= l.endMs;
  const lastOut = outs.length ? Math.max(...outs) : null;
  const t = turnarounds(l);
  const cancelled = l.cases.filter((c) => c.state === 'cancelled');
  return {
    plannedMinutes: l.minutes, usedMinutes: Math.round(u.used), noOutTime: u.leftOut,
    utilisation: l.state === 'cancelled' ? null : l.minutes ? u.used / l.minutes : null,
    startMinutes: start == null ? null : Math.round(start),
    // Early finish: the planned end minus the last patient out, once the list has ended (below zero: it overran).
    earlyFinishMinutes: ended && lastOut != null && !l.cases.some((c) => c.calledAt && !c.finishedAt) ? Math.round((l.endMs - lastOut) / MIN) : null,
    turnaroundMedian: median(t.gaps.map((g) => g.minutes)), turnarounds: t.gaps.length,
    cases: l.cases.length, done: l.cases.filter((c) => c.finishedAt).length,
    cancelledOnTheDay: cancelled.filter((c) => cancelledOnTheDay(l, c, view.offsetMinutes) && c.cancelReason !== BOOKED_IN_ERROR).map((c) => ({ label: c.label, reason: c.cancelReason })),
    lateReason: l.lateReason?.reason ?? null,
  };
}

// ---- the guide: fixed rules, not AI. They suggest; a person decides. ----
const BASIS = 'Example setting, not a standard: a site sets its own with its theatre team. Fixed rule, not AI; it suggests and a person decides.';
export const GUIDE_RULES = [
  { id: 'late-start-no-reason', name: 'A list started late with no reason recorded',
    when: `Today, the first patient went into theatre more than ${ON_TIME_MINUTES} minutes after the planned start (or nobody is in theatre yet and that time has passed), and no reason is recorded.`,
    suggests: 'The theatre coordinator records why, from the list of reasons, while the day is fresh. Lost time can only be counted by cause if the cause is recorded.',
    basis: `${BASIS} The ${ON_TIME_MINUTES}-minute window is an example.` },
  { id: 'cancel-reason-rising', name: 'One cancellation reason is rising',
    when: `In the last 4 weeks, one reason for cancelling on the day was picked at least ${REASON_MIN} times and more often than its average over the 12 weeks before (both counts shown). Needs 16 weeks of lists on this site.`,
    suggests: 'A short review of that cause with the people who own it, with the cases listed by patient code. Advice only.',
    basis: `${BASIS} ${REASON_MIN} cancellations and 4 weeks against 12 weeks are examples. A simple comparison, not a statistical test.` },
];

export function ruleLateStartNoReason(view, { now, offsetMinutes = 0, windowMinutes = ON_TIME_MINUTES }) {
  const today = localDate(now, offsetMinutes);
  const nowMs = Date.parse(now);
  const out = [];
  for (const l of view.lists.values()) {
    if (l.date !== today || l.state === 'cancelled' || l.lateReason) continue;
    const m = startMinutes(view, l);
    const late = m != null ? m > windowMinutes : nowMs > l.startMs + windowMinutes * MIN && l.cases.some((c) => c.state !== 'cancelled');
    if (!late) continue;
    const mins = m != null ? Math.round(m) : Math.round((nowMs - l.startMs) / MIN);
    out.push({ rule: 'late-start-no-reason', id: `late-start-no-reason:${l.id}`, listId: l.id,
      text: `${l.theatreName}, ${SERVICES[l.service] || 'list'} from ${l.start}: ${m != null ? `first patient in theatre ${mins} minutes after the planned start` : `nobody in theatre ${mins} minutes after the planned start`}. Record why.`,
      why: `No late-start reason is recorded for this list. The window is ${windowMinutes} minutes (example setting).`, basis: GUIDE_RULES[0].basis,
      action: { command: 'ospeli_theatres_late_start_record', input: { sessionId: l.id }, needs: 'reason' } });
  }
  return out;
}

export function ruleCancelReasonRising(view, { now, minCount = REASON_MIN }) {
  const until = now;
  const since = new Date(Date.parse(now) - 28 * DAY).toISOString();
  const before = new Date(Date.parse(now) - 16 * 7 * DAY).toISOString();
  const recent = onTheDayCancellations(view, { since, until });
  const prior = onTheDayCancellations(view, { since: before, until: since });
  const out = [];
  // No comparison without the 12 weeks before: a site new to Ospeli gets no suggestion from this rule.
  const firstList = Math.min(...[...view.lists.values()].map((l) => l.startMs));
  if (!(firstList <= Date.parse(before))) return out;
  for (const [reason, n] of Object.entries(recent.byReason)) {
    const avg = (prior.byReason[reason] || 0) / 3;
    if (n < minCount || n <= avg) continue;
    const cases = recent.cases.filter((c) => c.reason === reason);
    out.push({ rule: 'cancel-reason-rising', id: `cancel-reason-rising:${reason}`, reason, count: n, priorAverage: Math.round(avg * 10) / 10,
      text: `"${reason}": ${n} cancellations on the day in the last 4 weeks, against an average of ${Math.round(avg * 10) / 10} per 4 weeks in the 12 weeks before. A short review of this cause may help.`,
      why: `Cases: ${cases.map((c) => c.label).join(', ')}.`, basis: GUIDE_RULES[1].basis, cases: cases.map((c) => ({ code: c.code, label: c.label, date: c.date })), action: null });
  }
  return out.sort((a, b) => b.count - a.count);
}

export { localDate, addDays, localInstant };
