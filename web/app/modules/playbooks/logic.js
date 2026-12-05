// Playbooks (area X2), slice 1: the pilot's one-page monthly report for one department.
// Pure functions: no screen code, no storage and no clock (the caller passes `now`).
//
// Every figure is worked out from what the site already records, read the same way every time:
//   - clinic appointments (the shared slot object, core/slots.js): patients seen, patients who left
//     before being seen, and the wait from arrived to called in;
//   - process walks (core/walk.js; a walk's map keeps its measured steps): the longest wait between
//     steps, picked the same way the walk's own result picks it;
//   - patient feedback (feedback.logged events): how many were received for the department.
// The month is the site's own calendar month. Before/after compares the month with the month before;
// while the month is still running, with the same days of the month before, so a part month is never
// set against a whole one. A period the log does not cover (the site's records start later) is never
// read as zero: its figures are null and the report says there is no fair comparison.
//
// Operations only. Counts of patients and minutes of waiting at a department, never a person: no
// figure names, times or ranks a member of staff. No clinical content of any kind.

import { deriveSlots } from '../../core/slots.js';
import { walkRecords, wholeWaits, longestWaits, MIN_LONGEST_WAIT_SEC } from '../../core/walk.js';

const MIN = 60e3;

export const REPORT_KIND = 'report';              // the action object's source kind (core/actions.js)
export const MONTH_PATTERN = '^[0-9]{4}-(0[1-9]|1[0-2])$';
export const REPORT_ID_PATTERN = '^rep-[0-9]{4}(0[1-9]|1[0-2])$';  // rep-YYYYMM of a real month
export const GUIDE_SUBJECT = 'playbooks-guide';
export const MAPS_KEY = 'process-maps';           // where the process maps and their walks are kept (read only here)
export const FEEDBACK_LOGGED = 'feedback.logged';
export const FEEDBACK_KINDS = { complaint: 'Complaints', concern: 'Concerns', compliment: 'Compliments', card: 'Feedback cards' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---- the month ----
export const validMonth = (m) => typeof m === 'string' && new RegExp(MONTH_PATTERN).test(m);
export const monthOf = (iso, offsetMinutes = 0) => new Date(Date.parse(iso) + offsetMinutes * MIN).toISOString().slice(0, 7);
export function monthBounds(month, offsetMinutes = 0) {
  const [y, m] = month.split('-').map(Number);
  return { since: new Date(Date.UTC(y, m - 1, 1) - offsetMinutes * MIN).toISOString(), until: new Date(Date.UTC(y, m, 1) - offsetMinutes * MIN).toISOString() };
}
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
export const monthName = (month) => { const [y, m] = month.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };
// The report's id, the source id of its actions: one report per month (the department is the action's place).
export const reportId = (month) => `rep-${month.replace('-', '')}`;
export const monthOfReport = (id) => (new RegExp(REPORT_ID_PATTERN).test(id || '') ? `${id.slice(4, 8)}-${id.slice(8, 10)}` : null);
// The months offered: this month and the eleven before it, newest first.
export const monthsOffered = (now, offsetMinutes = 0, count = 12) => Array.from({ length: count }, (_, i) => addMonths(monthOf(now, offsetMinutes), -i));
// The site's date, for "up to" words.
const siteDay = (iso, offsetMinutes) => { const d = new Date(Date.parse(iso) + offsetMinutes * MIN); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };

// When the site's records start: the first clinic record (session or appointment), feedback record or
// process walk, whichever is earliest. null: none yet. Read from when each was recorded, so feedback
// received before the records start but logged later does not move it.
export const SOURCE_TYPE = (t) => typeof t === 'string' && (t.startsWith('session.') || t.startsWith('appointment.') || t === FEEDBACK_LOGGED);
export function recordsFrom(events, maps = []) {
  let first = null;
  const see = (iso) => { if (iso && Number.isFinite(Date.parse(iso)) && (first == null || Date.parse(iso) < Date.parse(first))) first = new Date(Date.parse(iso)).toISOString(); };
  for (const e of events) if (SOURCE_TYPE(e.type)) see(e.at);
  for (const map of maps || []) if (map?.walk) for (const rec of walkRecords(map)) see(rec.startedAt || rec.finishedAt);
  return first;
}
const siteDate = (iso, offsetMinutes) => new Date(Date.parse(iso) + offsetMinutes * MIN).toISOString().slice(0, 10);

// The two periods compared. A month that has ended: the whole month against the whole month
// before. The month still running: the month so far against the same length of time from the
// start of the month before (never past its end). `records`: when the site's records start
// (recordsFrom). A period is covered when the records start on or before its first day; a period
// that starts before the records do is not compared, and one that ends before they start has no figures.
export function periods(month, { now, offsetMinutes = 0, records = undefined }) {
  const cur = monthBounds(month, offsetMinutes);
  if (Date.parse(cur.since) > Date.parse(now)) return null;  // the month has not started
  const partial = Date.parse(now) < Date.parse(cur.until);
  const until = partial ? now : cur.until;
  const prevMonth = addMonths(month, -1);
  const prev = monthBounds(prevMonth, offsetMinutes);
  const prevUntil = partial ? new Date(Math.min(Date.parse(prev.until), Date.parse(prev.since) + (Date.parse(until) - Date.parse(cur.since)))).toISOString() : prev.until;
  // The last day in a period; at the very first moment of a month, that month's first day (never the day before it).
  const lastDay = (u, from) => siteDay(new Date(Math.max(Date.parse(u) - 1, Date.parse(from))).toISOString(), offsetMinutes);
  // Coverage. Without `records` (a caller that does not know), every period is taken as covered.
  const known = records !== undefined;
  const fromDay = records ? siteDay(records, offsetMinutes) : null;
  const covers = (since) => !known || (records != null && siteDate(records, offsetMinutes) <= siteDate(since, offsetMinutes));
  const none = known && (records == null || Date.parse(records) >= Date.parse(until));
  const base = partial ? `${monthName(month)}, 1 to ${lastDay(until, cur.since)} (month so far)` : monthName(month);
  const label = !none && covers(cur.since) ? base
    : none ? `${base} (no records${fromDay ? `: they start on ${fromDay}` : ''})` : `${base} (records from ${fromDay})`;
  return {
    month, monthName: monthName(month), partial, since: cur.since, until,
    label, covered: covers(cur.since), none, recordsFrom: known ? records : null, recordsFromDay: fromDay,
    previous: { month: prevMonth, monthName: monthName(prevMonth), since: prev.since, until: prevUntil, sameDays: partial, covered: covers(prev.since),
      label: partial ? `${monthName(prevMonth)}, 1 to ${lastDay(prevUntil, prev.since)} (the same days)` : monthName(prevMonth) },
  };
}

const within = (iso, since, until) => iso != null && Date.parse(iso) >= Date.parse(since) && Date.parse(iso) < Date.parse(until);

// ---- clinics: the shared slot object ----
// Appointments of sessions held at the department (the session's place), any type of session.
//   seen:       finished in the period ("Seen" tapped through, or closed as seen with no times).
//   leftUnseen: arrived, then left before being seen (the only way an arrived patient is cancelled), closed in the period.
//   longest:    the longest wait between "Arrived" and "Called in" for patients called in the period, in whole minutes.
export function clinicFigures(d, { placeId, since, until }) {
  let seen = 0; let leftUnseen = 0; let called = 0; let longest = null;
  for (const a of d.appointments.values()) {
    const s = d.sessions.get(a.sessionId);
    if (!s || s.placeId !== placeId) continue;
    if (a.state === 'finished' && within(a.closedAt, since, until)) seen += 1;
    if (a.state === 'cancelled' && a.arrivedAt && within(a.closedAt, since, until)) leftUnseen += 1;
    if (a.arrivedAt && a.calledAt && within(a.calledAt, since, until)) {
      called += 1;
      const minutes = Math.max(0, Math.round((Date.parse(a.calledAt) - Date.parse(a.arrivedAt)) / MIN));
      // The longest; on a tie, the earlier call, so the same log always names the same wait.
      if (!longest || minutes > longest.minutes || (minutes === longest.minutes && a.calledAt < longest.calledAt)) {
        longest = { minutes, seconds: minutes * 60, atLeast: false, from: 'clinic', service: s.service, sessionType: s.sessionType, date: s.date, appointmentId: a.id, calledAt: a.calledAt };
      }
    }
  }
  return { seen, leftUnseen, called, longest };
}

// ---- process walks ----
// The department a walk was made in: the walk keeps the department chosen on the device
// ('outpatients'), and the example hospital's place for it is 'dept-outpatients'. A walk in a
// department with no place of its own (wards, whole hospital, pharmacy) belongs to no department here.
export const walkPlaceOf = (map) => (map?.walk?.department ? `dept-${map.walk.department}` : null);
// One walk's steps with their names, for picking its longest wait the way the walk's own result does.
function stepsOfRecord(map, rec) {
  const byId = new Map((map.today || []).map((s) => [s.id, s]));
  return (rec.steps || []).map((s, i) => {
    const m = s.stepId ? byId.get(s.stepId) : null;
    return { ...s, name: m?.name || s.name || `Step ${i + 1}`, wait: s.waitSec || 0, work: s.workSec || 0, ...(m?.plannedWait ? { plannedWait: true } : {}), ...(m?.afterVisit ? { afterVisit: true } : {}) };
  });
}
// The longest wait between steps on any walk at the department finished in the period. A walk
// whose device clock was set back is left out (its times cannot be trusted). A wait part of which
// was not seen (paused) is compared by its seen part and named "at least" (core/walk.js).
export function walkFigures(maps, { placeId, since, until }) {
  let walks = 0; let left = 0; let longest = null;
  for (const map of maps || []) {
    if (!map?.walk || walkPlaceOf(map) !== placeId) continue;
    for (const rec of walkRecords(map)) {
      if (!within(rec.finishedAt, since, until)) continue;
      if (rec.clockMoved) { left += 1; continue; }
      walks += 1;
      for (const x of longestWaits(wholeWaits(stepsOfRecord(map, rec)))) {
        if (!longest || x.wait > longest.seconds || (x.wait === longest.seconds && rec.finishedAt < longest.finishedAt)) {
          longest = { seconds: x.wait, minutes: Math.round(x.wait / 60), atLeast: !!x.waitNotSeenSec, from: 'walk', step: x.name, title: map.title, mapId: map.id, walkId: rec.id, finishedAt: rec.finishedAt };
        }
      }
    }
  }
  return { walks, clockMovedLeftOut: left, longest };
}

// ---- patient feedback ----
// Feedback logged for the department (its service) and received in the period, by kind.
export function feedbackFigures(events, { placeId, since, until }) {
  const byKind = Object.fromEntries(Object.keys(FEEDBACK_KINDS).map((k) => [k, 0]));
  let total = 0;
  // One item per record: a record logged again (a re-sent import) is read as the feedback module reads it, the last one kept.
  const records = new Map();
  for (const e of events) if (e.type === FEEDBACK_LOGGED) records.set(e.subject, e);
  for (const e of records.values()) {
    if (e.data?.serviceId !== placeId || !Object.hasOwn(byKind, e.data?.kind)) continue;
    if (!within(e.data.receivedAt || e.at, since, until)) continue;
    byKind[e.data.kind] += 1; total += 1;
  }
  return { total, byKind };
}

// ---- the figures, with their definitions ----
export const KPIS = [
  { id: 'longest-wait', name: 'Longest wait', unit: 'minutes',
    definition: 'The single longest wait at the department in the period, in whole minutes, and where it was. Two kinds of wait are compared: in a clinic, between "Arrived" and "Called in" for patients called in the period; on a process walk finished in the period, the wait before a step, picked the way the walk\'s own result picks it. The longer of the two is shown. A wait part of which was not seen on a walk is named "at least" that long.',
    counts: 'One wait: the longest. A tie goes to the earlier one.',
    outOf: 'None (a single value).',
    leavesOut: `Patients still waiting or who left before being called (they have no call time: see "Left before being seen"), patients closed as "Seen, no times", walk waits marked planned or needed, walk waits under ${MIN_LONGEST_WAIT_SEC} seconds, and walks whose device clock was set back (their number is shown). Walks in wards, the whole hospital or pharmacy have no department place here.`,
    source: 'local definition (from clinic check-in and call times, and from process walks)' },
  { id: 'patients-seen', name: 'Patients seen', unit: 'patients',
    definition: 'Clinic appointments at the department marked seen ("Seen" tapped, or closed as "Seen, no times") whose visit was closed in the period. An operational count of visits, not of people: a patient seen twice counts twice.',
    counts: 'Appointments of sessions held at the department, finished in the period.',
    outOf: 'None (a count).',
    leavesOut: 'Missed appointments, cancelled appointments, patients still in the clinic, and anyone seen outside a booked session. A department with no booked clinic sessions is not counted here, and the report says so.',
    source: 'local definition (from the clinic\'s booked sessions and the times patients are marked in and out)' },
  { id: 'left-unseen', name: 'Left before being seen', unit: 'patients',
    definition: 'Clinic appointments at the department where the patient arrived and then left before being seen ("Left before being seen"), closed in the period. An operational count, never a reason or a judgement.',
    counts: 'Appointments marked arrived and then cancelled by the patient as "Left before being seen", in the period.',
    outOf: 'None (a count). Shown beside patients seen.',
    leavesOut: 'Patients who never arrived (missed appointments) and appointments cancelled before arrival.',
    source: 'local definition (from the clinic\'s check-in and close times, counted by the day the visit was closed)' },
  { id: 'feedback-received', name: 'Feedback received', unit: 'items',
    definition: 'Complaints, concerns, compliments and feedback cards logged for the department, by the date they were received, in the period. A count of items only: no words from them are shown here.',
    counts: 'Feedback records whose service is the department, received in the period.',
    outOf: 'None (a count).',
    leavesOut: 'Feedback logged for another department or a ward.',
    source: 'local definition (from the patient feedback records)' },
];
export const kpiById = (id) => KPIS.find((k) => k.id === id) || null;

// A department with booked clinic sessions (at any time): only then are patients seen and left counted.
export const hasSessions = (slots, placeId) => [...slots.sessions.values()].some((s) => s.placeId === placeId);
const CLINIC_COUNTS = ['patients-seen', 'left-unseen'];

// The figures for one department in one period.
export function figuresFor({ slots, maps, events, placeId, since, until }) {
  const c = clinicFigures(slots, { placeId, since, until });
  const w = walkFigures(maps, { placeId, since, until });
  const f = feedbackFigures(events, { placeId, since, until });
  // The longer wait in whole minutes (the unit shown); a tie goes to the earlier one (the call, or the walk's end).
  const when = (x) => Date.parse(x.from === 'clinic' ? x.calledAt : x.finishedAt);
  const pick = [c.longest, w.longest].filter(Boolean).sort((a, b) => b.minutes - a.minutes || when(a) - when(b))[0] || null;
  return {
    values: { 'longest-wait': pick ? pick.minutes : null, 'patients-seen': c.seen, 'left-unseen': c.leftUnseen, 'feedback-received': f.total },
    longest: pick, clinicLongest: c.longest, walkLongest: w.longest,
    feedback: f.byKind,
    completeness: { patientsCalled: c.called, walks: w.walks, walksLeftOut: w.clockMovedLeftOut, feedback: f.total },
  };
}

// The whole report: this period and the one before, from the event log and the walks' maps.
// A period with no records: every figure is null (never 0), so nothing is read as a count.
function blank(f) {
  return { ...f, values: Object.fromEntries(Object.keys(f.values).map((k) => [k, null])), longest: null, clinicLongest: null, walkLongest: null,
    feedback: Object.fromEntries(Object.keys(f.feedback).map((k) => [k, null])), covered: false };
}
export function buildReport(events, maps, { placeId, month, now, offsetMinutes = 0 }) {
  const p = periods(month, { now, offsetMinutes, records: recordsFrom(events, maps) });
  if (!p) return null;
  const slots = deriveSlots(events, { offsetMinutes });
  let cur = { ...figuresFor({ slots, maps, events, placeId, since: p.since, until: p.until }), covered: p.covered };
  let before = { ...figuresFor({ slots, maps, events, placeId, since: p.previous.since, until: p.previous.until }), covered: p.previous.covered };
  if (p.none) cur = blank(cur);
  if (!p.previous.covered) before = blank(before);
  const sessions = hasSessions(slots, placeId);
  if (!sessions) for (const f of [cur, before]) for (const k of CLINIC_COUNTS) f.values[k] = null;
  return { period: p, reportId: reportId(month), now: cur, before, hasSessions: sessions, care: careFlag(cur.completeness) };
}

// When a report rests on few waits, it says so on the sheet. Example setting, not a standard.
export const CARE_MIN_WAITS = 20;
export function careFlag({ patientsCalled = 0, walks = 0 } = {}, setting = CARE_MIN_WAITS) {
  const waits = (patientsCalled || 0) + (walks || 0);
  const flag = waits < setting;
  return {
    flag, setting, waits,
    text: flag ? `Few records this month: read with care. The longest wait rests on ${waits} wait${waits === 1 ? '' : 's'} (fewer than ${setting}).` : null,
    basis: `Example setting, not a standard: fewer than ${setting} waits measured (patients called in, and process walks).`,
  };
}

// "up 3 from 2", "down 5 from 20", "the same as", "no figure to compare". noRecordsBefore: the day
// the site's records start, when the period before starts earlier (no fair comparison); notCounted:
// a clinic count at a department with no booked clinic sessions.
export function changeWords(now, before, unit = '', { noRecordsBefore = null, notCounted = false } = {}) {
  if (notCounted) return 'Not counted here: no booked clinic sessions';
  if (noRecordsBefore) return `No records before ${noRecordsBefore}: no fair comparison`;
  if (now == null && before == null) return 'No figure either time';
  if (now == null) return `No figure this time (${before}${unit ? ` ${unit}` : ''} before)`;
  if (before == null) return 'No figure before to compare';
  const u = unit ? ` ${unit}` : '';
  if (now === before) return `The same as before (${before}${u})`;
  return now > before ? `Up ${now - before} from ${before}${u}` : `Down ${before - now} from ${before}${u}`;
}

// Where the longest wait was, in plain words. serviceWords: service id -> what people call it.
export function whereWords(x, { serviceWords = {}, placeName = '' } = {}) {
  if (!x) return null;
  if (x.from === 'clinic') return `${serviceWords[x.service] || (x.service ? 'Clinic' : 'Clinic session')} on ${x.date}: from arrived to called in`;
  return `Process walk "${x.title}": the wait before "${x.step}"${placeName ? ` (${placeName})` : ''}`;
}
export const waitText = (x) => (x ? `${x.atLeast ? 'at least ' : ''}${x.minutes} min` : 'None recorded');

// ---- the guide: fixed rules that suggest the words of an action; a person decides ----
export const GUIDE_RULES = [
  { id: 'longest-wait', text: 'When the report names a longest wait, suggests an action that asks what that wait was waiting for, and a walk of the same visit next month.',
    basis: 'Example setting, not a standard. Method context: value stream mapping (Rother and Shook, Learning to See), where the longest wait is the first question to ask.' },
  { id: 'left-unseen-up', text: 'When more patients left before being seen than in the period before, suggests an action to look at the waits on those days.',
    basis: 'Example setting, not a standard.' },
];
export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'playbooks.guide-set' && e.subject === GUIDE_SUBJECT && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}
// Suggested wording only. Nothing is recorded: the person reads it, may copy it into the action
// and changes it as they like; who does it and by when are always the person's own pick.
export function guideSuggestions(report, { on = true } = {}) {
  if (!on || !report) return [];
  const out = [];
  const x = report.now.longest;
  if (x) {
    const text = x.from === 'walk' ? `Find what the wait before "${x.step}" waits for; walk the visit again next month`
      : 'Find what the arrived-to-called wait waits for; walk one clinic visit next month';
    out.push({ rule: 'longest-wait', text: text.slice(0, 80), why: `The longest wait this period was ${waitText(x)}.`, basis: GUIDE_RULES[0].basis });
  }
  const a = report.now.values['left-unseen']; const b = report.before.values['left-unseen'];
  if (a != null && b != null && a > b) out.push({ rule: 'left-unseen-up', text: 'Look at the waits on the days patients left before being seen', why: `${a} left before being seen, ${b} in the period before.`, basis: GUIDE_RULES[1].basis });
  return out;
}
