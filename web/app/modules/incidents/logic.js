// Incidents, risk and actions (module incidents): pure functions. Records are derived from the
// event log only; the KPIs and the guide rules are computed from it. No screen code, no storage and
// no clock: the caller passes `now` (and the site's offset from UTC) in.
//
// Operations only. An incident here is something that went wrong with the running of the place:
// an elevator out of service, a stock-out, a patient move held up, a slip in a corridor recorded
// as an event. It holds no clinical detail and no patient or staff identity: picks, a place, a time
// and an optional short note checked for personal details. No blame: measure flows, never people.
// The role that reported is kept (as every event keeps its role); no report, list or measure is ever
// counted by role or by person.
//
// Events (subject: the incident's id inc-00001, or the risk's id rsk-00001):
//   incidents.reported       { type, nearMiss, placeId, occurredAt, immediate: [pick], note? }
//   incidents.reviewed       { impact, factors: [pick] }       a person's review; may be done again
//   incidents.closed         { reason, sameAs? }              sameAs only with reason "duplicate"
//   incidents.risk-added     { title, category, placeId|null, ownerRole, likelihood, impact, reviewBy }
//   incidents.risk-reviewed  { likelihood, impact, reviewBy }
//   incidents.risk-closed    { reason }
// Follow-up actions are the core action object (core/actions.js), raised from an incident
// (source kind "incident") or from a risk (source kind "other", id rsk-00001).

import { deriveActions, isOpen as actionOpen, isOverdue as actionOverdue, localDate, validDate } from '../../core/actions.js';

export const EVENT = {
  reported: 'incidents.reported', reviewed: 'incidents.reviewed', closed: 'incidents.closed',
  riskAdded: 'incidents.risk-added', riskReviewed: 'incidents.risk-reviewed', riskClosed: 'incidents.risk-closed',
};
export const EVENT_TYPES = Object.values(EVENT);
export const INCIDENT_ID_PATTERN = '^inc-[0-9]{5,}$';
export const RISK_ID_PATTERN = '^rsk-[0-9]{5,}$';
export const NOTE_MAX = 140;
export const TITLE_MAX = 80;
const INC_ID = new RegExp(INCIDENT_ID_PATTERN);
const RSK_ID = new RegExp(RISK_ID_PATTERN);
const PLAIN_ID = /^[a-z0-9][a-z0-9-]*$/;
const HOUR = 3600e3;
const DAY = 864e5;

// What happened: operational kinds only. "Fall" is a slip, trip or fall in a public area recorded as
// an event about the place: no patient detail, no injury, no clinical judgement.
export const TYPES = {
  elevator: { name: 'Elevator out of service or stuck', short: 'elevator' },
  equipment: { name: 'Equipment not working', short: 'equipment' },
  'stock-out': { name: 'Ran out of stock or supplies', short: 'stock-out' },
  'move-held-up': { name: 'Patient move held up', short: 'patient move' },
  fall: { name: 'Slip, trip or fall in a corridor or public area', short: 'slip, trip or fall' },
  building: { name: 'Building, water or power problem', short: 'building' },
  systems: { name: 'Computer or phone system down', short: 'systems' },
  security: { name: 'Security or aggression', short: 'security' },
  spill: { name: 'Spill or waste problem', short: 'spill or waste' },
  other: { name: 'Something else', short: 'other' },
};
// What was done straight away (more than one allowed; none is fine too).
export const IMMEDIATE = {
  'made-safe': 'Area made safe',
  'out-of-use': 'Taken out of use and labelled',
  'told-lead': 'Person in charge told',
  'called-team': 'Repair or support team called',
  'work-around': 'Work-around in place',
};
// When it happened, as picks: never in the future, never a typed date.
export const WHEN = { now: 'Just now', today: 'Earlier today', yesterday: 'Yesterday' };
// Impact on the service: the review's pick. Your local framework; example set, not a standard.
// It is about the service, never about care or harm to a person.
export const IMPACT = {
  none: 'No effect on the service',
  minor: 'Minor: a short delay, worked around',
  moderate: 'Moderate: the service slowed or work was moved',
  major: 'Major: the service stopped for a time',
};
// What contributed: system factors only, never a person.
export const FACTORS = {
  equipment: 'Equipment',
  building: 'Building or utilities',
  supplies: 'Supplies',
  process: 'How the work is set up',
  communication: 'Hand-over or communication',
  cover: 'Not enough people on duty',
  systems: 'Computer or phone systems',
  demand: 'More demand than usual',
  other: 'Other',
};
export const CLOSE_REASONS = {
  'actions-raised': 'Actions raised to fix it',
  'no-further-action': 'No further action needed',
  duplicate: 'Same as another report',
  mistake: 'Reported by mistake',
};
// Not counted in any measure: the same event reported twice, or a report made by mistake.
const NOT_COUNTED = new Set(['duplicate', 'mistake']);

// The risk register: likelihood × impact on an example 5 × 5 matrix, set locally (Cox 2008: a
// matrix can rank risks wrongly, so both numbers are always shown beside the score).
export const RISK_CATEGORIES = {
  equipment: 'Equipment', building: 'Building or utilities', supplies: 'Supplies', systems: 'Computer or phone systems',
  transport: 'Patient moves and transport', security: 'Security', cover: 'Not enough people on duty', process: 'How the work is set up', other: 'Other',
};
export const LIKELIHOOD = { 1: 'Rare', 2: 'Unlikely', 3: 'Possible', 4: 'Likely', 5: 'Almost certain' };
export const RISK_IMPACT = { 1: 'Negligible', 2: 'Minor', 3: 'Moderate', 4: 'Major', 5: 'Severe' };
export const RISK_CLOSE_REASONS = { controlled: 'Controls in place, risk now low', gone: 'The cause has gone', merged: 'Merged with another risk', mistake: 'Added by mistake' };
export const MATRIX_TEXT = 'Example matrix, set locally: likelihood 1 to 5 × impact 1 to 5. Not a standard.';
export function band(score) {
  if (score >= 15) return { id: 'very-high', name: 'Very high' };
  if (score >= 10) return { id: 'high', name: 'High' };
  if (score >= 5) return { id: 'medium', name: 'Medium' };
  return { id: 'low', name: 'Low' };
}

// Operations only (#281, Critic 2): typed text that reads as a clinical record is refused, with where
// clinical incidents go. A medicine or a dose, an injury or a wound, a diagnosis, treatment or symptom,
// a test sent for, or a bed number (a bed may point to a patient). Equipment and rooms are fine:
// "CT scanner", "bed lift", "drip stand". A word list, not a model: it catches the plain cases, and the
// form says the same line, so a person knows before typing.
export const NOT_CLINICAL = 'Operations only: no medicines or doses, injuries, diagnoses, treatment or bed numbers. Clinical incidents go to your site\'s own clinical incident system, not here.';
const CLINICAL = [
  /\b(?:over)?dos(?:e|es|age|ing)\b/i, /\binsulin\b/i, /\bmedicat\w*/i, /\bmedicines?\b/i, /\bdrugs?\b/i, /\btablets?\b/i, /\binjections?\b/i, /\binfusions?\b/i, /\bprescri\w*/i,
  /\b\d+(?:\.\d+)?\s?(?:mg|mcg|micrograms?|ml|units?)\b/i, /\bblood (?:sugar|pressure|glucose)\b/i, /\bglucose\b/i,
  /\binjur\w*/i, /\bfractur\w*/i, /\bbleed\w*/i, /\bwounds?\b/i, /\bulcers?\b/i, /\bbruis\w*/i, /\bhit (?:his|her|their|the|its) head\b/i, /\bunconscious\b/i,
  /\bdiagnos\w*/i, /\btreatment\w*/i, /\btreated\b/i, /\bsymptoms?\b/i, /\bsepsis\b/i, /\ballerg\w*/i, /\bcardiac\b/i, /\bresuscitat\w*/i, /\b(?:died|death|deceased)\b/i,
  /\b(?:CT|MRI|x-?ray)\s+scan\b(?!ner)/i, /\bsent for (?:a |an )?(?:CT|MRI|x-?ray|scan|test|bloods)\b/i,
  /\bbed\s*(?:no\.?\s*|number\s*)?\d+\b/i,
];
export const looksClinical = (text) => typeof text === 'string' && CLINICAL.some((re) => re.test(text));
const isPlainId = (x) => typeof x === 'string' && x.length <= 64 && PLAIN_ID.test(x);
const pickOk = (o, x) => typeof x === 'string' && Object.hasOwn(o, x);
const intIn = (x) => Number.isInteger(x) && x >= 1 && x <= 5;

// ---- incidents ----
// Replay the log: Map id → incident, oldest first. Readers are strict: a field that is not the
// right shape (an edited import) is left out.
export function deriveIncidents(events) {
  const map = new Map();
  for (const e of events) {
    if (typeof e?.type !== 'string' || !e.type.startsWith('incidents.') || !INC_ID.test(e.subject || '')) continue;
    const d = e.data || {};
    if (e.type === EVENT.reported) {
      if (map.has(e.subject) || !pickOk(TYPES, d.type) || !isPlainId(d.placeId)) continue;
      map.set(e.subject, {
        id: e.subject, type: d.type, nearMiss: d.nearMiss === true, placeId: d.placeId,
        occurredAt: typeof d.occurredAt === 'string' && !Number.isNaN(Date.parse(d.occurredAt)) ? d.occurredAt : e.at,
        reportedAt: e.at, reportedByRole: e.actorRole,
        immediate: Array.isArray(d.immediate) ? d.immediate.filter((x) => pickOk(IMMEDIATE, x)) : [],
        note: typeof d.note === 'string' && d.note.trim() ? d.note.slice(0, NOTE_MAX) : null,
        status: 'new', impact: null, factors: [], reviewedAt: null, lastReviewedAt: null, reviews: 0,
        closedAt: null, closeReason: null, sameAs: null,
      });
      continue;
    }
    const x = map.get(e.subject);
    if (!x) continue;
    if (e.type === EVENT.reviewed && x.status !== 'closed' && pickOk(IMPACT, d.impact)) {
      x.impact = d.impact;
      x.factors = Array.isArray(d.factors) ? d.factors.filter((f) => pickOk(FACTORS, f)) : [];
      if (!x.reviewedAt) x.reviewedAt = e.at;
      x.lastReviewedAt = e.at; x.reviews += 1; x.status = 'reviewed';
    } else if (e.type === EVENT.closed && x.status !== 'closed' && pickOk(CLOSE_REASONS, d.reason)) {
      x.status = 'closed'; x.closedAt = e.at; x.closeReason = d.reason;
      x.sameAs = d.reason === 'duplicate' && INC_ID.test(d.sameAs || '') ? d.sameAs : null;
    }
  }
  return map;
}
export const isCounted = (x) => !(x.status === 'closed' && NOT_COUNTED.has(x.closeReason));
export const isOpenIncident = (x) => x.status !== 'closed';

export function nextId(events, prefix, type) {
  let max = 0;
  const re = new RegExp(`^${prefix}-(\\d{5,})$`);
  for (const e of events) {
    const m = e.type === type ? re.exec(e.subject) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(5, '0')}`;
}
export const nextIncidentId = (events) => nextId(events, 'inc', EVENT.reported);
export const nextRiskId = (events) => nextId(events, 'rsk', EVENT.riskAdded);

// When it happened, from the pick: "now" is the report time; "today" is half-way between the site's
// midnight and now; "yesterday" is midday yesterday on the site's own calendar. Never in the future.
export function occurredFrom(when, nowIso, offsetMinutes = 0) {
  const now = Date.parse(nowIso);
  const off = offsetMinutes * 60e3;
  const midnight = Math.floor((now + off) / DAY) * DAY - off;
  if (when === 'today') return new Date(midnight + Math.floor((now - midnight) / 2)).toISOString();
  if (when === 'yesterday') return new Date(midnight - DAY / 2).toISOString();
  return new Date(now).toISOString();
}

// ---- risks ----
// Map id → risk. A risk keeps every review date it was given, in order, with whether it was met:
// the review that followed came on or before that date on the site's calendar.
export function deriveRisks(events, { offsetMinutes = 0 } = {}) {
  const map = new Map();
  for (const e of events) {
    if (typeof e?.type !== 'string' || !e.type.startsWith('incidents.risk-') || !RSK_ID.test(e.subject || '')) continue;
    const d = e.data || {};
    if (e.type === EVENT.riskAdded) {
      if (map.has(e.subject) || !pickOk(RISK_CATEGORIES, d.category) || !intIn(d.likelihood) || !intIn(d.impact) || !validDate(d.reviewBy)) continue;
      map.set(e.subject, {
        id: e.subject, title: typeof d.title === 'string' ? d.title.slice(0, TITLE_MAX) : '', category: d.category,
        placeId: isPlainId(d.placeId) ? d.placeId : null, ownerRole: typeof d.ownerRole === 'string' ? d.ownerRole : null,
        likelihood: d.likelihood, impact: d.impact, score: d.likelihood * d.impact, firstScore: d.likelihood * d.impact,
        reviewBy: d.reviewBy, addedAt: e.at, lastReviewedAt: null, status: 'open', closedAt: null, closeReason: null,
        dues: [{ date: d.reviewBy, metOn: null }],
      });
      continue;
    }
    const r = map.get(e.subject);
    if (!r || r.status !== 'open') continue;
    if (e.type === EVENT.riskReviewed && intIn(d.likelihood) && intIn(d.impact) && validDate(d.reviewBy)) {
      const on = localDate(e.at, offsetMinutes);
      const last = r.dues[r.dues.length - 1];
      if (last && last.metOn == null) last.metOn = on;
      Object.assign(r, { likelihood: d.likelihood, impact: d.impact, score: d.likelihood * d.impact, reviewBy: d.reviewBy, lastReviewedAt: e.at });
      r.dues.push({ date: d.reviewBy, metOn: null });
    } else if (e.type === EVENT.riskClosed && pickOk(RISK_CLOSE_REASONS, d.reason)) {
      Object.assign(r, { status: 'closed', closedAt: e.at, closeReason: d.reason });
    }
  }
  return map;
}
export const reviewOverdue = (r, today) => r.status === 'open' && r.reviewBy < today;

// ---- actions from this module (core action object) ----
// Actions raised from an incident, or from a risk on the register (source kind "other", rsk- id).
export const isOurAction = (a) => a.sources.some((s) => s.kind === 'incident' || (s.kind === 'other' && RSK_ID.test(s.id)));
export const ourActions = (events) => deriveActions(events).all.filter(isOurAction);

// ---- KPIs (each a local definition; recomputed from the log in tests/unit/incidents-kpis.test.mjs) ----
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const inPeriod = (at, since, until) => (since == null || at >= since) && (until == null || at < until);

export const KPIS = [
  { id: 'incidents-reported', name: 'Reports made', unit: 'reports',
    definition: 'Incidents and near misses reported in the period (by the time of the report). A report closed as "same as another report" or "reported by mistake" is left out, so one event counts once. More reports can mean better reporting, not less safety: it is never a ranking of wards or people.',
    counts: 'Reports in the period, each event once.', outOf: 'None: a count.', leavesOut: 'Duplicates and reports made by mistake.',
    source: 'local definition (context: Hutchinson A, et al. Qual Saf Health Care 2009;18(1):5-10, PMID 19204125, found higher reporting went with a more positive safety culture)' },
  { id: 'incidents-near-miss-share', name: 'Near misses among reports', unit: '%',
    definition: 'Of the reports counted in "Reports made", the share marked "near miss: nothing and no one was affected", in whole per cent. Null when there are none.',
    counts: 'Near misses reported in the period.', outOf: 'All reports counted in the period.', leavesOut: 'Duplicates and reports made by mistake.',
    source: 'local definition' },
  { id: 'incidents-median-hours-to-review', name: 'Median hours from report to review', unit: 'hours',
    definition: 'For reports made in the period that a person has reviewed, the median of the hours from the report to its first review, to one decimal place. Reports not yet reviewed are shown beside it as a count. Null when none is reviewed.',
    counts: 'Hours from report to first review.', outOf: 'Reviewed reports made in the period.', leavesOut: 'Duplicates, reports made by mistake, and reports not yet reviewed (counted apart).',
    source: 'local definition' },
  { id: 'incidents-actions-overdue-share', name: 'Follow-up actions overdue', unit: '%',
    definition: 'Of the open or in-progress actions raised from an incident or a risk on the register, the share whose due date is before today on the site\'s own calendar, in whole per cent. An action with no due date is never overdue; due today is not overdue. Null when none is open.',
    counts: 'Open actions past their due date.', outOf: 'All open actions raised from incidents and risks.', leavesOut: 'Done and dropped actions; actions from other sources.',
    source: 'local definition (the core action object\'s "overdue", core/actions.js)' },
  { id: 'incidents-risks-reviewed-on-time', name: 'Risk reviews on time', unit: '%',
    definition: 'Of the review dates on the risk register that fell in the period and have been decided (reviewed, or already passed), the share reviewed on or before that date on the site\'s calendar, in whole per cent. A date still to come and not yet reviewed is left out; so is a risk closed before its date. Null when there are none.',
    counts: 'Review dates met.', outOf: 'Review dates in the period that were met or have passed.', leavesOut: 'Dates still to come; closed risks.',
    source: 'local definition' },
];

function countedInPeriod(events, since, until) {
  return [...deriveIncidents(events).values()].filter((x) => isCounted(x) && inPeriod(x.reportedAt, since, until));
}
export const KPI_FUNCTIONS = {
  'incidents-reported'(events, { since = null, until = null } = {}) {
    const n = countedInPeriod(events, since, until).length;
    return { value: n, numerator: n, denominator: null };
  },
  'incidents-near-miss-share'(events, { since = null, until = null } = {}) {
    const list = countedInPeriod(events, since, until);
    const near = list.filter((x) => x.nearMiss).length;
    return { value: list.length ? Math.round((100 * near) / list.length) : null, numerator: near, denominator: list.length };
  },
  'incidents-median-hours-to-review'(events, { since = null, until = null } = {}) {
    const list = countedInPeriod(events, since, until);
    const hours = list.filter((x) => x.reviewedAt).map((x) => Math.max(0, Date.parse(x.reviewedAt) - Date.parse(x.reportedAt)) / HOUR);
    return { value: round1(median(hours)), numerator: hours.length, denominator: list.length, notReviewed: list.length - hours.length };
  },
  'incidents-actions-overdue-share'(events, { today }) {
    if (!today) throw new Error('today is required');
    const open = ourActions(events).filter(actionOpen);
    const late = open.filter((a) => actionOverdue(a, today)).length;
    return { value: open.length ? Math.round((100 * late) / open.length) : null, numerator: late, denominator: open.length };
  },
  'incidents-risks-reviewed-on-time'(events, { since = null, until = null, today, offsetMinutes = 0 }) {
    if (!today) throw new Error('today is required');
    const from = since ? localDate(since, offsetMinutes) : '0000-01-01';
    const to = until ? localDate(until, offsetMinutes) : '9999-12-31';
    let met = 0; let all = 0;
    for (const r of deriveRisks(events, { offsetMinutes }).values()) {
      for (const d of r.dues) {
        if (d.date < from || d.date >= to) continue;
        const closedFirst = r.status === 'closed' && d.metOn == null;
        if (closedFirst) continue;
        if (d.metOn == null && d.date >= today) continue; // still to come
        all += 1;
        if (d.metOn != null && d.metOn <= d.date) met += 1;
      }
    }
    return { value: all ? Math.round((100 * met) / all) : null, numerator: met, denominator: all };
  },
};

// ---- guide rules: fixed, checkable rules (not a model). One switch; with it off, all works the same ----
export const GUIDE_RULES = [
  { id: 'repeat', words: 'Three or more reports of the same kind at the same place in 30 days: consider one shared look at them, or a risk on the register.', basis: 'Example setting, not a standard. A count, not a statistical signal.' },
  { id: 'risk-review-due', words: 'A risk whose review date has passed: review it, or close it with a reason.', basis: 'Example setting, not a standard.' },
  { id: 'no-action', words: 'A report reviewed as moderate or major impact with no action raised after 7 days: consider an action, or close it with a reason.', basis: 'Example setting, not a standard.' },
];
export const REPEAT_DAYS = 30;
export const REPEAT_MIN = 3;
export const NO_ACTION_DAYS = 7;
const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const nth = (n) => ORDINAL[n - 1] || `${n}th`;

// What the guide suggests now. Suggestions only: each names the records it is about, and a person
// decides. placeName(id) gives a place's name. Returns [{ rule, text, basis, ids, placeId? }].
export function guideSuggestions(events, { now, offsetMinutes = 0, placeName = (id) => id }) {
  const out = [];
  const inc = [...deriveIncidents(events).values()].filter(isCounted);
  const since = new Date(Date.parse(now) - REPEAT_DAYS * DAY).toISOString();
  const groups = new Map();
  for (const x of inc) {
    if (x.reportedAt < since || x.reportedAt > now) continue;
    const k = `${x.type}|${x.placeId}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  const basis = (id) => GUIDE_RULES.find((g) => g.id === id).basis;
  for (const list of groups.values()) {
    if (list.length < REPEAT_MIN || !list.some(isOpenIncident)) continue;
    const { type, placeId } = list[0];
    out.push({ rule: 'repeat', placeId, ids: list.map((x) => x.id),
      text: `This looks like the ${nth(list.length)} ${TYPES[type].short} report at ${placeName(placeId)} in ${REPEAT_DAYS} days (${list.map((x) => x.id).join(', ')}). Consider one shared look at them, or a risk on the register.`,
      basis: basis('repeat') });
  }
  const today = localDate(now, offsetMinutes);
  for (const r of deriveRisks(events, { offsetMinutes }).values()) {
    if (reviewOverdue(r, today)) out.push({ rule: 'risk-review-due', ids: [r.id], text: `Risk ${r.id} was due for review on ${r.reviewBy}. Review it, or close it with a reason.`, basis: basis('risk-review-due') });
  }
  const acts = ourActions(events);
  for (const x of inc) {
    if (x.status !== 'reviewed' || !['moderate', 'major'].includes(x.impact)) continue;
    if (Date.parse(now) - Date.parse(x.reviewedAt) < NO_ACTION_DAYS * DAY) continue;
    if (acts.some((a) => a.sources.some((s) => s.kind === 'incident' && s.id === x.id))) continue;
    out.push({ rule: 'no-action', ids: [x.id], text: `${x.id} was reviewed as ${x.impact} impact ${NO_ACTION_DAYS} or more days ago and has no action. Consider one, or close it with a reason.`, basis: basis('no-action') });
  }
  return out;
}

// Counts by kind for the manager (counts only; never by role or person).
export function countsByType(events, { since = null, until = null } = {}) {
  const out = Object.fromEntries(Object.keys(TYPES).map((t) => [t, { incidents: 0, nearMisses: 0 }]));
  for (const x of countedInPeriod(events, since, until)) out[x.type][x.nearMiss ? 'nearMisses' : 'incidents'] += 1;
  return out;
}
