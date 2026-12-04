// Incidents, risk and actions (area C2): pure functions. The records are derived only from the event
// log; every measure and guide rule is worked out again from it. No screen code, no storage, no
// clock: `now`, `today` and the site's offset are passed in.
//
// Operational incidents and near misses only: what happened (a pick), where (a place), when, and
// what was done straight away. No patient or staff identity, no clinical detail, no blame: the
// contributing factors are about systems, never a person. The grade and the learning response are
// picks a person makes under the site's own framework; Ospeli never suggests one.
//
// Events (EVENT_PREFIX incidents.):
//   incidents.reported       subject inc-00001  { type, nearMiss, placeId, occurredAt, immediate[], note? }
//   incidents.responded      subject inc        { done[] }                first response on the spot
//   incidents.triaged        subject inc        { grade, response, factors[], reason? }  reason on a regrade
//   incidents.duplicate      subject inc        { of }                    counted once, as the earlier report
//   incidents.closed         subject inc        { reason }
//   incidents.risk-added     subject rsk-00001  { category, placeId, title, ownerRole, likelihood, impact, reviewBy }
//   incidents.risk-reviewed  subject rsk        { likelihood, impact, reviewBy }
//   incidents.risk-closed    subject rsk        { reason }
//   incidents.matrix-set     subject incidents-matrix  { moderate, high, veryHigh }   score from which each band starts
//   incidents.guide-set      subject incidents-guide   { on }
// Follow-up actions are the shared action object's (core/actions.js), raised from kind "incident".

import { deriveActions, isOpen, isOverdue, validDate, localDate } from '../../core/actions.js';
import { roleById } from '../../core/model.js';

export const GUIDE_SUBJECT = 'incidents-guide';
export const MATRIX_SUBJECT = 'incidents-matrix';
export const INCIDENT_ID_PATTERN = '^inc-[0-9]{5,}$';
export const RISK_ID_PATTERN = '^rsk-[0-9]{5,}$';
export const NOTE_MAX = 140;
export const RISK_TITLE_MAX = 80;

// What happened: operational kinds of event only (an example list; a site may change it later).
export const TYPES = {
  equipment: 'Equipment fault or failure',
  estate: 'Building, elevator or utilities',
  delay: 'Delay or access (a move or a service held up)',
  supplies: 'Supplies run out',
  fall: 'Slip, trip or fall',
  security: 'Security',
  aggression: 'Violence or aggression',
  information: 'Information or records process',
  'infection-process': 'Infection prevention process (a clean missed, a spill)',
  other: 'Something else',
};
// What was done straight away (more than one may be picked).
export const IMMEDIATE = {
  'area-safe': 'Area made safe',
  'equipment-out': 'Equipment taken out of use',
  'in-charge-told': 'Person in charge told',
  'cleaned-up': 'Spill or hazard cleaned up',
  'help-called': 'Help called (security, facilities)',
  'nothing-yet': 'Nothing yet',
};
// First response by the charge nurse or safety lead (picks only).
export const RESPONSE_DONE = {
  'area-safe': 'Area made safe',
  'equipment-out': 'Equipment taken out of use',
  'in-charge-told': 'Person in charge told',
  'team-told': 'Team told at handover',
  'facilities-called': 'Facilities or engineering called',
  'family-told': 'Patient or family told by the clinical team',
};
// The site's own framework: example lists, labelled so on screen. Ospeli never suggests one.
export const GRADES = { none: 'No harm', low: 'Low harm', moderate: 'Moderate harm', severe: 'Severe harm', 'not-known': 'Not yet known' };
export const HARM_GRADES = ['low', 'moderate', 'severe'];
export const RESPONSES = {
  'no-further': 'No further review',
  'local-review': 'Local review with the team',
  'after-action': 'After-action review',
  thematic: 'Part of a theme review',
  investigation: 'Full investigation',
};
// Contributing factors: systems, never a person.
export const FACTORS = {
  task: 'Task or workload', equipment: 'Equipment', environment: 'Environment or building', 'staffing-levels': 'Staffing levels',
  communication: 'Communication or handover', process: 'Process or checklist', supplies: 'Supplies', other: 'Other',
};
export const REGRADE_REASONS = { 'new-facts': 'New facts came to light', 'review-finding': 'Review finding', 'entered-wrongly': 'Entered wrongly' };
export const CLOSE_REASONS = { 'review-done': 'Review done, learning shared', 'no-further-review': 'No further review needed' };
// The risk register.
export const RISK_CATEGORIES = {
  equipment: 'Equipment', estate: 'Building and utilities', 'staffing-levels': 'Staffing levels', supplies: 'Supplies',
  process: 'Process', security: 'Security', information: 'Information', other: 'Other',
};
export const LIKELIHOOD = { 1: 'Rare', 2: 'Unlikely', 3: 'Possible', 4: 'Likely', 5: 'Almost certain' };
export const IMPACT = { 1: 'Negligible', 2: 'Minor', 3: 'Moderate', 4: 'Major', 5: 'Extreme' };
export const RISK_CLOSE_REASONS = { controlled: 'Controlled: the controls work', 'no-longer-applies': 'No longer applies', merged: 'Merged with another risk' };
// The example matrix: the score (likelihood x impact) at which each band starts. Set locally.
export const DEFAULT_MATRIX = Object.freeze({ moderate: 4, high: 8, veryHigh: 15 });
export const BANDS = { low: 'Low', moderate: 'Moderate', high: 'High', 'very-high': 'Very high' };
export const MATRIX_LABEL = 'Example matrix, set locally: likelihood times impact, each 1 to 5. A matrix can rank risks wrongly, so both numbers are shown beside the score.';

// Guide rules: fixed, checkable; each an example setting, not a standard. One switch for all.
export const CLUSTER = { count: 3, days: 30 };
export const TRIAGE_WAIT_HOURS = 48;
export const GUIDE_RULES = [
  { id: 'cluster', words: `${CLUSTER.count} or more reports of the same kind in the same place within ${CLUSTER.days} days: consider one shared review of them together. A person links them or leaves it.`,
    basis: `Example setting, not a standard (${CLUSTER.count} in ${CLUSTER.days} days, set locally). Plain counting, not a statistical signal.` },
  { id: 'triage-waiting', words: `Reports waiting more than ${TRIAGE_WAIT_HOURS} hours for triage: the oldest first.`,
    basis: `Example setting, not a standard (${TRIAGE_WAIT_HOURS} hours, set locally).` },
  { id: 'risk-review-due', words: 'Risks past their review date: review them, or say why not.',
    basis: 'Example setting, not a standard (the review date each risk was given).' },
];

const HOUR = 3600e3;
const DAY = 864e5;
const INC = new RegExp(INCIDENT_ID_PATTERN);
const RSK = new RegExp(RISK_ID_PATTERN);
const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);
const picks = (list, o) => (Array.isArray(list) ? [...new Set(list.filter((x) => has(o, x)))] : []);
const isPlainId = (x) => typeof x === 'string' && x.length <= 64 && /^[a-z0-9][a-z0-9-]*$/.test(x);
const score15 = (n) => Number.isInteger(n) && n >= 1 && n <= 5;

export const READ_TYPES = ['incidents.reported', 'incidents.responded', 'incidents.triaged', 'incidents.duplicate', 'incidents.closed',
  'incidents.risk-added', 'incidents.risk-reviewed', 'incidents.risk-closed', 'incidents.matrix-set', 'incidents.guide-set'];

// ---- incidents ----
// { all, byId }. An incident: { id, type, nearMiss, placeId, occurredAt, reportedAt, reportedByRole,
//   immediate, note, responses: [{ at, role, done }], grades: [{ at, role, grade, response, factors, reason }],
//   grade, response, factors, firstTriagedAt, duplicateOf, closedAt, closeReason, state }
// state: new (not triaged) | triaged | closed | duplicate. Readers are strict: a step the commands
// would refuse (an edited or merged file) is left out.
export function deriveIncidents(events) {
  const all = []; const byId = new Map();
  for (const e of events) {
    const d = e?.data || {};
    if (e?.type === 'incidents.reported') {
      if (!INC.test(e.subject) || byId.has(e.subject) || !has(TYPES, d.type) || !isPlainId(d.placeId)) continue;
      const i = {
        id: e.subject, type: d.type, nearMiss: d.nearMiss === true, placeId: d.placeId,
        occurredAt: typeof d.occurredAt === 'string' && !Number.isNaN(Date.parse(d.occurredAt)) && d.occurredAt <= e.at ? d.occurredAt : e.at,
        reportedAt: e.at, reportedByRole: e.actorRole, immediate: picks(d.immediate, IMMEDIATE), note: typeof d.note === 'string' ? d.note.slice(0, NOTE_MAX) : null,
        responses: [], grades: [], grade: null, response: null, factors: [], firstTriagedAt: null, duplicateOf: null, closedAt: null, closeReason: null, state: 'new',
      };
      all.push(i); byId.set(i.id, i);
      continue;
    }
    if (typeof e?.type !== 'string' || !e.type.startsWith('incidents.')) continue;
    const i = byId.get(e.subject);
    if (!i) continue;
    const live = i.state === 'new' || i.state === 'triaged';
    switch (e.type) {
      case 'incidents.responded': {
        const done = picks(d.done, RESPONSE_DONE);
        if (live && done.length) i.responses.push({ at: e.at, role: e.actorRole, done });
        break;
      }
      case 'incidents.triaged':
        if (!live || !has(GRADES, d.grade) || !has(RESPONSES, d.response)) break;
        if (i.grades.length && !has(REGRADE_REASONS, d.reason)) break;
        i.grades.push({ at: e.at, role: e.actorRole, grade: d.grade, response: d.response, factors: picks(d.factors, FACTORS), reason: d.reason ?? null });
        Object.assign(i, { grade: d.grade, response: d.response, factors: picks(d.factors, FACTORS), state: 'triaged' });
        if (!i.firstTriagedAt) i.firstTriagedAt = e.at;
        break;
      case 'incidents.duplicate': {
        const of = byId.get(d.of);
        if (!live || !of || of === i || of.reportedAt > i.reportedAt || of.state === 'duplicate') break;
        Object.assign(i, { duplicateOf: of.id, state: 'duplicate', closedAt: e.at });
        break;
      }
      case 'incidents.closed':
        if (i.state === 'triaged' && has(CLOSE_REASONS, d.reason)) Object.assign(i, { state: 'closed', closedAt: e.at, closeReason: d.reason });
        break;
      default: break;
    }
  }
  return { all, byId };
}

export function nextId(events, prefix, type) {
  let max = 0;
  const re = new RegExp(`^${prefix}-(\\d{5,})$`);
  for (const e of events) { const m = e.type === type ? re.exec(e.subject) : null; if (m) max = Math.max(max, Number(m[1])); }
  return `${prefix}-${String(max + 1).padStart(5, '0')}`;
}

// ---- risks ----
export function matrixOf(events) {
  let m = { ...DEFAULT_MATRIX };
  for (const e of events) {
    const d = e?.data || {};
    if (e?.type === 'incidents.matrix-set' && validMatrix(d)) m = { moderate: d.moderate, high: d.high, veryHigh: d.veryHigh };
  }
  return m;
}
export const validMatrix = (d) => [d?.moderate, d?.high, d?.veryHigh].every((n) => Number.isInteger(n) && n >= 2 && n <= 25) && d.moderate < d.high && d.high < d.veryHigh;
export function bandOf(score, m = DEFAULT_MATRIX) {
  if (score >= m.veryHigh) return 'very-high';
  if (score >= m.high) return 'high';
  if (score >= m.moderate) return 'moderate';
  return 'low';
}
// { all, byId }. A risk: { id, category, placeId, title, ownerRole, likelihood, impact, score, band,
//   reviewBy, addedAt, addedByRole, reviews (count), lastReviewedAt, slots: [{ due, metAt }], closedAt, closeReason }
// A slot is one review date: met by the next review, or left open (missed once past, pending before).
export function deriveRisks(events, matrix = DEFAULT_MATRIX) {
  const all = []; const byId = new Map();
  for (const e of events) {
    const d = e?.data || {};
    if (e?.type === 'incidents.risk-added') {
      if (!RSK.test(e.subject) || byId.has(e.subject) || !has(RISK_CATEGORIES, d.category) || !score15(d.likelihood) || !score15(d.impact) || !validDate(d.reviewBy)) continue;
      const r = {
        id: e.subject, category: d.category, placeId: isPlainId(d.placeId) ? d.placeId : null, title: typeof d.title === 'string' ? d.title.slice(0, RISK_TITLE_MAX) : '',
        ownerRole: roleById(d.ownerRole) ? d.ownerRole : null, likelihood: d.likelihood, impact: d.impact, reviewBy: d.reviewBy,
        addedAt: e.at, addedByRole: e.actorRole, reviews: 0, lastReviewedAt: null, slots: [{ due: d.reviewBy, metAt: null }], closedAt: null, closeReason: null,
      };
      all.push(r); byId.set(r.id, r);
      continue;
    }
    const r = byId.get(e?.subject);
    if (!r || r.closedAt) continue;
    if (e.type === 'incidents.risk-reviewed' && score15(d.likelihood) && score15(d.impact) && validDate(d.reviewBy)) {
      r.slots[r.slots.length - 1].metAt = e.at;
      Object.assign(r, { likelihood: d.likelihood, impact: d.impact, reviewBy: d.reviewBy, reviews: r.reviews + 1, lastReviewedAt: e.at });
      r.slots.push({ due: d.reviewBy, metAt: null });
    } else if (e.type === 'incidents.risk-closed' && has(RISK_CLOSE_REASONS, d.reason)) {
      Object.assign(r, { closedAt: e.at, closeReason: d.reason });
    }
  }
  for (const r of all) { r.score = r.likelihood * r.impact; r.band = bandOf(r.score, matrix); }
  return { all, byId };
}

export function guideOn(events) {
  let on = true;
  for (const e of events) if (e?.type === 'incidents.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

// ---- the five measures ----
const inPeriod = (at, since, until) => at >= since && at < until;
const pct = (n, d) => (d ? Math.round((100 * n) / d) : null);
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const hours = (a, b) => (Date.parse(b) - Date.parse(a)) / HOUR;

// 1. Reports received in the period (by report time), a duplicate counted once; near misses beside.
export function reportsReceived(events, { since, until }) {
  const inc = deriveIncidents(events).all.filter((i) => inPeriod(i.reportedAt, since, until));
  const once = inc.filter((i) => i.state !== 'duplicate');
  return { value: once.length, numerator: once.length, denominator: null, nearMisses: once.filter((i) => i.nearMiss).length, duplicates: inc.length - once.length };
}
// 2. Time to triage: median hours from report to the first triage, for reports first triaged in the period.
export function timeToTriage(events, { since, until }) {
  const all = deriveIncidents(events).all;
  const done = all.filter((i) => i.firstTriagedAt && inPeriod(i.firstTriagedAt, since, until)).map((i) => hours(i.reportedAt, i.firstTriagedAt));
  const waiting = all.filter((i) => i.state === 'new' && i.reportedAt < until);
  return {
    value: round1(median(done)), numerator: done.length, denominator: done.length, waiting: waiting.length,
    oldestHours: waiting.length ? round1(Math.max(...waiting.map((i) => hours(i.reportedAt, until)))) : null,
  };
}
// 3. Open actions raised from an incident past their due date, out of all open ones (now: `today`).
export function overdueActions(events, { today }) {
  const open = deriveActions(events).all.filter((a) => isOpen(a) && a.sources.some((s) => s.kind === 'incident'));
  const late = open.filter((a) => isOverdue(a, today));
  return { value: pct(late.length, open.length), numerator: late.length, denominator: open.length };
}
// 4. Review dates in the period: reviewed on or before the date (site calendar) out of those decided
//    (reviewed, or the date has passed). A date not passed yet and not reviewed is pending; a risk
//    closed before the date leaves that date out.
export function risksReviewedOnTime(events, { since, until, offsetMinutes = 0, today }) {
  const from = localDate(since, offsetMinutes);
  const to = localDate(new Date(Date.parse(until) - 1).toISOString(), offsetMinutes);
  let met = 0; let decided = 0; let pending = 0;
  for (const r of deriveRisks(events).all) {
    for (const s of r.slots) {
      if (s.due < from || s.due > to) continue;
      if (!s.metAt && r.closedAt) continue;
      if (s.metAt) { decided += 1; if (localDate(s.metAt, offsetMinutes) <= s.due) met += 1; } else if (s.due < today) decided += 1; else pending += 1;
    }
  }
  return { value: pct(met, decided), numerator: met, denominator: decided, pending };
}
// 5. Incidents (not near misses, a duplicate once) reported in the period whose latest grade is a harm grade.
export function harmShare(events, { since, until }) {
  const inc = deriveIncidents(events).all.filter((i) => inPeriod(i.reportedAt, since, until) && !i.nearMiss && i.state !== 'duplicate');
  const harm = inc.filter((i) => HARM_GRADES.includes(i.grade)).length;
  return { value: pct(harm, inc.length), numerator: harm, denominator: inc.length, ungraded: inc.filter((i) => !i.grade).length };
}

// ---- guide rules (each returns null when it has nothing to say) ----
// 1. Three or more reports of one type in one place in the last 30 days (duplicates once).
export function ruleCluster(incidents, now) {
  const from = new Date(Date.parse(now) - CLUSTER.days * DAY).toISOString();
  const groups = new Map();
  for (const i of incidents) {
    if (i.state === 'duplicate' || i.reportedAt < from || i.reportedAt > now) continue;
    const k = `${i.type}|${i.placeId}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  const out = [...groups.values()].filter((g) => g.length >= CLUSTER.count)
    .map((g) => ({ type: g[0].type, placeId: g[0].placeId, refs: g.map((i) => i.id).sort() }));
  return out.length ? out : null;
}
// 2. Reports waiting for triage longer than the set hours.
export function ruleTriageWaiting(incidents, now) {
  const refs = incidents.filter((i) => i.state === 'new' && hours(i.reportedAt, now) > TRIAGE_WAIT_HOURS)
    .sort((a, b) => (a.reportedAt < b.reportedAt ? -1 : 1)).map((i) => i.id);
  return refs.length ? { refs } : null;
}
// 3. Open risks past their review date (site calendar).
export function ruleRiskReviewDue(risks, today) {
  const refs = risks.filter((r) => !r.closedAt && r.reviewBy < today).map((r) => r.id);
  return refs.length ? { refs } : null;
}
