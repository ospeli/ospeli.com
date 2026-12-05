// Operating rooms (theatres) and procedure lists (area A4): the module's pack (see core/modules.js).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests and
// on a site's own server.
//
// Operating lists are sessions of the shared slot object (ospeli_slots_*), one session type per
// theatre, with a visit order (the list order). A case is an appointment for a patient code of the
// shared patient code object (ospeli_codes_*). The case's times are the appointment's steps and the
// code's stages (see logic.js for which is which); a cancellation is the shared cancel with a picked
// reason. This module writes no booking, step or code command of its own. Its own commands: two
// reads (today's lists; the session review with the measures and the guide), the late-start reason,
// the checklist pauses (done or not done, by role) and the guide switch.
//
// Operations only: no procedure name, diagnosis, clinical note or fitness decision; it never decides
// who goes first or whether a case goes ahead. Measures theatres and sessions, never a person.
// Nothing here calls a model. Every event records the role, never a person.

import {
  CommandError, ALL_ROLES, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, EVENT_SEQS, isSynthetic, MIN, HOUR, DAY, everyWardOrOutside,
} from '../../core/kit.js';
import { SESSION_ID_PATTERN, APPOINTMENT_ID_PATTERN, DATE_PATTERN, APPOINTMENT_STATES, SESSION_STATES, validDate, localDate, localInstant, addDays, weekdayOf } from '../../core/slots.js';
import {
  CODE_KIND, GUIDE_SUBJECT, STAGE_LISTED, STAGE_SENT_FOR, STAGE_RECOVERY_LEFT, THEATRES, THEATRE_IDS, SERVICES, ON_TIME_MINUTES, RELEASE_AHEAD_DAYS, MIN_GROUP, UNDO_MINUTES,
  STEPS, PAUSES, PAUSE_IDS, LATE_START_REASONS, CANCEL_REASONS, THEATRE_CANCEL_REASONS, READ_TYPES, GUIDE_RULES,
  guideOn, deriveTheatres, caseStage, startMinutes, sessionUtilisation, onTimeStarts, onTheDayCancellations, theatreTurnaround, checklistComplete, listReview,
  ruleLateStartNoReason, ruleCancelReasonRising,
} from './logic.js';

export const id = 'theatres';
export const PREFIX = 'ospeli_theatres_';
export const EVENT_PREFIX = 'theatres.';
export { SERVICES, THEATRES };

const COORDINATOR = 'theatre-coordinator';
const NURSE = 'theatre-nurse';
const MANAGER = 'theatre-manager';

export const SESSION_TYPES = THEATRES.map((t) => ({
  id: t.id, word: `${t.name} list`, timed: false, placeTypes: ['department'], services: SERVICES,
  runByRoles: [COORDINATOR], planRoles: [COORDINATOR, MANAGER], bookRoles: [COORDINATOR], stepRoles: [NURSE, COORDINATOR],
  // "Out of theatre" tapped on the wrong case can be undone (the shared undo; a clinic visit stays final).
  undoFinished: true,
}));
export const SLOT_TYPES = { case: 'Case' };
// A missed case may be recorded this long after the list starts. Example setting, not a standard.
export const NO_SHOW_GRACE_MINUTES = 60;
export const SLOT_REASONS = { appointmentCancel: THEATRE_CANCEL_REASONS, sessionChange: ['List given back'] };

export const CODE_KINDS = [{
  id: CODE_KIND, word: 'Theatre case', services: SERVICES, sources: ['referral', 'transfer-in'], placeTypes: ['department'],
  openRoles: [COORDINATOR], stageRoles: [NURSE, COORDINATOR], closeRoles: [COORDINATOR],
  stages: [
    { id: STAGE_LISTED, word: 'Listed for theatre', after: [] },
    { id: STAGE_SENT_FOR, word: 'Patient sent for', after: [STAGE_LISTED] },
    { id: STAGE_RECOVERY_LEFT, word: 'Left recovery', after: [STAGE_LISTED, STAGE_SENT_FOR] },
  ],
  openStage: STAGE_LISTED,
  // "Patient sent for" and "Left recovery" tapped by mistake can be undone (ospeli_codes_stage_correct).
  undoStages: true,
}];

const NO_TARGET = 'No target set: track the trend.';
const GLOSSARY = 'local definition; words follow the procedural times glossary of the Association of Anesthesia Clinical Directors (Donham RT, Int Anesthesiol Clin 1998;36(1):15-29, PMID 9604722)';
export const KPIS = [
  { id: 'session-utilisation', name: 'Theatre session utilisation', unit: '%',
    definition: `Minutes patients were in theatre (In theatre to Out of theatre) within the planned session, divided by planned session minutes. A list given back ${RELEASE_AHEAD_DAYS} days or more ahead is left out (its time could be used by others); a list given back later, or planned and never used, counts as planned time with nothing used. Not the same as clinic slot utilisation.`,
    counts: 'Minutes in theatre inside the planned start and end, for cases with both times.',
    outOf: 'Planned minutes of lists that started and ended in the period.',
    leavesOut: `Lists given back ${RELEASE_AHEAD_DAYS} days or more ahead (example setting, set locally). Cases in theatre with no out time (their number is shown beside it). Time before the planned start or after the planned end.`,
    source: GLOSSARY, target: null, targetText: NO_TARGET },
  { id: 'on-time-starts', name: 'On-time starts', unit: '%',
    definition: `Lists held in the period whose first patient was in theatre no later than ${ON_TIME_MINUTES} minutes after the planned start (earlier counts as on time), divided by lists held. Late starts are shown beside it. Start means "In theatre". The ${ON_TIME_MINUTES}-minute window is an example setting, not a standard.`,
    counts: `Lists whose first "In theatre" came within ${ON_TIME_MINUTES} minutes of the planned start, or before it.`,
    outOf: 'Lists that ended in the period with at least one patient in theatre.',
    leavesOut: 'Lists given back, and lists with nobody in theatre (they count as unused in utilisation).',
    source: 'local definition (shared helper firstCalledVsStart, core/slots.js, as for clinic start punctuality)', target: null, targetText: NO_TARGET },
  { id: 'on-the-day-cancellations', name: 'Cancellations on the day', unit: '%',
    definition: 'Cases cancelled on the list\'s own day (the site\'s calendar), divided by cases listed for that day. Split by reason, and by whether the reason is usually avoidable by the site (an example setting, set locally).',
    counts: 'Cases cancelled on the day of their list.',
    outOf: 'Cases on lists that ended in the period, not counting those cancelled before the day or booked in error.',
    leavesOut: 'Cases cancelled before the day, cases booked in error, and lists given back.',
    source: 'local definition; Wong DJN et al., Br J Anaesth 2018;121(4):730-8 (PMID 30236235) is one published example of the measure, not a benchmark', target: null, targetText: NO_TARGET },
  { id: 'theatre-turnaround', name: 'Theatre turnaround', unit: 'minutes',
    definition: 'Minutes from one patient out of theatre to the next patient in theatre, same theatre and list, median, for next patients in theatre in the period. Not the same as bed turnaround.',
    counts: 'Each gap between two cases of one list, both times recorded.',
    outOf: 'None (a median).',
    leavesOut: 'Gaps where the earlier case has no out time (their number is shown beside it), and the first case of each list.',
    source: GLOSSARY.replace('local definition', 'local definition ("turnover time" in the glossary)'), target: null, targetText: NO_TARGET },
  { id: 'checklist-recorded', name: 'Checklist recorded complete', unit: '%',
    definition: 'Cases out of theatre in the period with all three pauses of the surgical safety checklist (sign in, time out, sign out) recorded as done, divided by cases out of theatre in the period. Shown as "recorded complete": Ospeli records yes or no, and does not check how the checklist was run.',
    counts: 'Cases with sign in, time out and sign out each recorded "Done".',
    outOf: 'Cases out of theatre in the period.',
    leavesOut: 'Nothing; cases with a pause recorded "Not done" and cases with nothing recorded are each counted beside it.',
    source: 'local definition; the recorded item is from the World Health Organization Surgical Safety Checklist (2009)', target: null, targetText: NO_TARGET },
];
const COMING_LATER = [
  { id: 'readiness', name: 'Readiness check for tomorrow (bed, kit and team, gaps first)' },
  { id: 'list-building', name: 'Building and changing lists on this page (lists are planned and booked with the shared session and booking commands)' },
  { id: 'by-service', name: 'Session review by service, with lost minutes by cause' },
  { id: 'released-late', name: 'Measure: session time given back late or unused' },
  { id: 'release-rule', name: 'Guide rule: a service gives lists back late again and again' },
];
const NOT_FOR = 'Not for clinical decisions: Ospeli does not decide who goes first, whether a patient is fit, or whether a case goes ahead. It holds no procedure name, diagnosis or clinical note: a patient is a code. It records whether each checklist pause was done, not its content. Measures theatres and lists, never a surgeon, an anaesthetist or a nurse.';
const OFFLINE = 'No connection: note the times on paper and enter them when back in signal.';

// ---- the record, read once per call ----
const pack = { id, SESSION_TYPES, SLOT_TYPES, NO_SHOW_GRACE_MINUTES, SLOT_REASONS, CODE_KINDS };
async function state(core, fresh = null) {
  const [events, ents] = await Promise.all([fresh ? fresh.filter((e) => READ_TYPES.includes(e.type)) : core.events({ type: READ_TYPES }), core.listEntities()]);
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const now = core.now();
  return { events, now, offsetMinutes, today: localDate(now, offsetMinutes), view: deriveTheatres(events, { pack, offsetMinutes }) };
}
const hhmm = (st, iso) => (iso ? new Date(Date.parse(iso) + st.offsetMinutes * MIN).toISOString().slice(11, 16) : null);
const listName = (l) => `${l.theatreName}, ${SERVICES[l.service] || 'list'}`;

const SESSION = { type: 'string', pattern: SESSION_ID_PATTERN, maxLength: 20, description: 'An operating list (a session) id, for example ses-00001. ospeli_theatres_today lists today\'s lists with their ids.' };
const APPOINTMENT = { type: 'string', pattern: APPOINTMENT_ID_PATTERN, maxLength: 20, description: 'A case (an appointment on a list) id, for example apt-00001. ospeli_theatres_today lists each case with its id.' };
const DATE = (what) => ({ type: 'string', pattern: DATE_PATTERN, maxLength: 10, description: `${what} As YYYY-MM-DD on the site's own calendar.` });
const NULLABLE = (t) => ({ type: [t, 'null'] });
const STEP_WORDS = Object.fromEntries(STEPS.map((s) => [s.id, s.word]));

// The command a person taps for a step, with its input. A step on the code goes through
// ospeli_codes_stage; a step on the appointment through ospeli_slots_step.
function stepCommand(c, stepId) {
  const s = STEPS.find((x) => x.id === stepId);
  if (!s) return null;
  return s.record === 'code'
    ? { command: 'ospeli_codes_stage', input: { code: c.code, stage: s.stage, expectedStage: c.codeStage } }
    : { command: 'ospeli_slots_step', input: { appointmentId: c.id, step: s.id, expectedState: c.state } };
}
const STAMPED = { 'sent-for': 'sentForAt', arrived: 'arrivedAt', called: 'calledAt', finished: 'finishedAt', 'recovery-left': 'recoveryLeftAt' };
// The shared command that undoes a step, with its input. Nothing is erased: the wrong stamp and the undo both stay in the log.
function undoCommand(c, stepId) {
  const s = STEPS.find((x) => x.id === stepId);
  return s.record === 'code'
    ? { command: 'ospeli_codes_stage_correct', input: { code: c.code, undo: s.stage, expectedStage: s.stage } }
    : { command: 'ospeli_slots_step_correct', input: { appointmentId: c.id, undo: s.id, expectedState: s.id } };
}
// The coordinator runs the list, so may put the last stamp right until the list is finished; anyone
// who stamps gets Undo for a short time after the tap.
const FIXES_ALL_DAY = [COORDINATOR];
function caseOut(st, l, c) {
  const { at, next } = caseStage(c);
  const open = c.state !== 'cancelled' && c.state !== 'no-show';
  const nowMs = Date.parse(st.now);
  // Undo: the latest stamp only (any of the five). An appointment step needs the list still open.
  const codeStep = at === 'sent-for' || at === 'recovery-left';
  const undoable = open && at && (codeStep ? c.codeState === 'open' : at === c.state) && l.state !== 'held' && l.state !== 'cancelled';
  const undoUntil = undoable ? Date.parse(c[STAMPED[at]]) + UNDO_MINUTES * MIN : null;
  const allDay = FIXES_ALL_DAY.includes(st.role);
  const showUndo = undoable && (nowMs <= undoUntil || allDay);
  const firstNext = open ? next : null;
  return {
    appointmentId: c.id, code: c.code, label: c.label, order: c.order, state: c.state, stateName: APPOINTMENT_STATES[c.state]?.name || c.state,
    stage: at, stageWord: at === 'cancelled' ? 'Cancelled' : at ? STEP_WORDS[at] : 'Listed',
    times: { sentFor: hhmm(st, c.sentForAt), arrived: hhmm(st, c.arrivedAt), inTheatre: hhmm(st, c.calledAt), outOfTheatre: hhmm(st, c.finishedAt), recoveryLeft: hhmm(st, c.recoveryLeftAt) },
    next: firstNext ? { step: firstNext, word: STEP_WORDS[firstNext], ...stepCommand(c, firstNext) } : null,
    // "Patient sent for" may be skipped when the patient is already here.
    skipTo: firstNext === 'sent-for' ? { step: 'arrived', word: STEP_WORDS.arrived, ...stepCommand(c, 'arrived') } : null,
    undo: showUndo ? { step: at, word: STEP_WORDS[at], until: allDay ? null : new Date(undoUntil).toISOString(), recent: nowMs <= undoUntil, ...undoCommand(c, at) } : null,
    // After the short window: who can still put the last stamp right.
    fixBy: undoable && !showUndo ? `Wrong stamp? The theatre coordinator can undo "${STEP_WORDS[at]}" until the list is finished.` : null,
    mayCancel: c.state === 'booked' && !c.sentForAt,
    cancelled: c.state === 'cancelled' ? { reason: c.cancelReason, by: c.cancelBy, clock: hhmm(st, c.cancelledAt), onTheDay: Date.parse(c.cancelledAt) >= localInstant(l.date, '00:00', st.offsetMinutes) } : null,
    checklist: Object.fromEntries(PAUSE_IDS.map((p) => [p, c.checklist[p] ? { done: c.checklist[p].done, clock: hhmm(st, c.checklist[p].at), byRole: c.checklist[p].byRole } : null])),
    mayRecordChecklist: open && Boolean(c.arrivedAt),
  };
}
function listOut(st, l, { cases = true } = {}) {
  const m = startMinutes(st.view, l);
  const nowMs = Date.parse(st.now);
  const waiting = l.state !== 'cancelled' && m == null && nowMs > l.startMs + ON_TIME_MINUTES * MIN && l.cases.some((c) => c.state === 'booked');
  const late = m != null ? m > ON_TIME_MINUTES : waiting;
  const counts = { cases: l.cases.length, done: l.cases.filter((c) => c.finishedAt).length, inTheatre: l.cases.filter((c) => c.state === 'called').length, cancelled: l.cases.filter((c) => c.state === 'cancelled').length };
  return {
    sessionId: l.id, theatre: l.theatre, theatreName: l.theatreName, service: l.service, serviceWord: SERVICES[l.service] || l.service, name: listName(l),
    date: l.date, start: l.start, end: hhmm(st, new Date(l.endMs).toISOString()), minutes: l.minutes, state: l.state, stateName: l.state === 'cancelled' ? 'Given back' : l.state === 'held' ? 'List finished' : SESSION_STATES[l.state]?.name || l.state,
    reason: l.reason,
    firstCase: { minutes: m == null ? null : Math.round(m), firstInTheatre: hhmm(st, l.cases.map((c) => c.calledAt).filter(Boolean).sort()[0] || null), late, minutesSoFar: waiting ? Math.round((nowMs - l.startMs) / MIN) : null,
      reason: l.lateReason?.reason ?? null, mayRecordReason: late && l.date <= st.today },
    counts, ...(cases ? { cases: l.cases.map((c) => caseOut(st, l, c)) } : {}),
  };
}

const CASE_OUT = { type: 'object', required: ['appointmentId', 'code', 'label', 'state', 'stage', 'times'], properties: {
  appointmentId: { type: 'string' }, code: { type: 'string' }, label: { type: 'string', description: 'What to call the patient on screen, for example "Patient P12". Never a name.' },
  order: NULLABLE('integer'), state: { type: 'string' }, stateName: { type: 'string' }, stage: NULLABLE('string'), stageWord: { type: 'string' },
  times: { type: 'object', description: 'The site\'s own clock (HH:MM) for each stamp: sentFor, arrived, inTheatre, outOfTheatre, recoveryLeft; null until then.' },
  next: { type: ['object', 'null'], description: 'The next stamp: its step, its words, and the shared command and input a person taps (ospeli_codes_stage or ospeli_slots_step). null: nothing left.' },
  skipTo: { type: ['object', 'null'], description: 'When the patient is already here: "Patient arrived" without "Patient sent for".' },
  undo: { type: ['object', 'null'], description: `Undo the latest stamp (any of the five): for ${UNDO_MINUTES} minutes after the tap, and for the theatre coordinator until the list is finished. The shared undo: ospeli_slots_step_correct for an appointment step, ospeli_codes_stage_correct for "Patient sent for" and "Left recovery". The wrong stamp and the undo both stay in the log.` },
  fixBy: { type: ['string', 'null'], description: 'After the short window, for a role that can no longer undo: who can still put the latest stamp right.' },
  mayCancel: { type: 'boolean', description: 'true: booked and not yet sent for, so it may be cancelled with ospeli_slots_cancel and a reason.' },
  cancelled: { type: ['object', 'null'], description: 'reason, by (site or patient), clock, onTheDay.' },
  checklist: { type: 'object', description: 'For sign-in, time-out and sign-out: null (nothing recorded) or { done, clock, byRole }. The role is recorded, never a person.' },
  mayRecordChecklist: { type: 'boolean' } } };
const LIST_OUT = { type: 'object', required: ['sessionId', 'theatre', 'service', 'date', 'start', 'state'], properties: {
  sessionId: { type: 'string' }, theatre: { type: 'string' }, theatreName: { type: 'string' }, service: NULLABLE('string'), serviceWord: NULLABLE('string'), name: { type: 'string' },
  date: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, minutes: { type: 'integer' }, state: { type: 'string' }, stateName: { type: 'string' }, reason: NULLABLE('string'),
  firstCase: { type: 'object', description: 'minutes: first patient in theatre against the planned start (below zero: early; null: nobody yet); late; minutesSoFar while nobody is in theatre after the window; reason: the late-start reason recorded; mayRecordReason.' },
  counts: { type: 'object' }, cases: { type: 'array', items: CASE_OUT }, review: { type: 'object' } } };
const KPI_OUT = { type: 'object', required: ['id', 'name', 'unit', 'value'], properties: {
  id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, value: { type: ['number', 'null'], description: 'null when nothing was counted in the period.' },
  numerator: NULLABLE('number'), denominator: NULLABLE('number'), n: NULLABLE('integer'), beside: { type: 'object', description: 'The counts shown beside the figure (left out, late, by reason, and so on).' },
  definition: { type: 'string' }, counts: { type: 'string' }, outOf: { type: 'string' }, leavesOut: { type: 'string' }, source: { type: 'string' }, targetText: { type: 'string' } } };
const PICKS = () => ({
  lateStartReasons: [...LATE_START_REASONS],
  cancelReasons: CANCEL_REASONS.map((c) => ({ reason: c.reason, by: c.by, avoidable: c.avoidable })),
  pauses: PAUSES.map((p) => ({ ...p })), steps: STEPS.map((s) => ({ id: s.id, word: s.word })), onTimeMinutes: ON_TIME_MINUTES, undoMinutes: UNDO_MINUTES,
});

// ---- today's lists ----
async function today(core, input, role = null) {
  const st = { ...(await state(core)), role };
  const date = input.date ?? st.today;
  if (!validDate(date)) throw new CommandError('invalid-input', 'date is not a real date. Use YYYY-MM-DD, for example "2026-11-09".');
  let lists = [...st.view.lists.values()].filter((l) => l.date === date && (!input.theatre || l.theatre === input.theatre))
    .sort((a, b) => a.startMs - b.startMs || (a.theatre < b.theatre ? -1 : 1));
  const cut = page(lists, input.limit, 20);
  lists = cut.items;
  const on = guideOn(st.events);
  return {
    asOf: st.now, synthetic: await isSynthetic(core), date, theatres: THEATRES.map((t) => ({ ...t })),
    lists: lists.map((l) => listOut(st, l)), total: cut.total, truncated: cut.truncated,
    summary: { lists: cut.total, given: lists.filter((l) => l.state === 'cancelled').length, lateStarts: lists.filter((l) => listOut(st, l, { cases: false }).firstCase.late).length,
      cancelledOnTheDay: lists.reduce((n, l) => n + l.cases.filter((c) => c.state === 'cancelled' && Date.parse(c.cancelledAt) >= localInstant(l.date, '00:00', st.offsetMinutes)).length, 0),
      inTheatreNow: lists.reduce((n, l) => n + l.cases.filter((c) => c.state === 'called').length, 0) },
    guide: { on, suggestions: on ? ruleLateStartNoReason(st.view, { now: st.now, offsetMinutes: st.offsetMinutes }).filter((s) => lists.some((l) => l.id === s.listId)) : [] },
    picks: PICKS(), offlineNote: OFFLINE, note: NOT_FOR,
  };
}

// ---- the session review: each list that ended, the measures, the guide ----
function kpisOut(st, { since, until }, short) {
  const p = { since, until };
  const u = sessionUtilisation(st.view, p);
  const s = onTimeStarts(st.view, p);
  const c = onTheDayCancellations(st.view, p);
  const t = theatreTurnaround(st.view, p);
  const k = checklistComplete(st.view, p);
  const values = {
    'session-utilisation': { value: u.value, numerator: u.numerator == null ? null : Math.round(u.numerator), denominator: u.denominator, n: null, beside: { noOutTime: u.leftOut, givenBackEarly: u.releasedEarly, givenBackLate: u.releasedLate, unused: u.unused } },
    'on-time-starts': { value: s.value, numerator: s.numerator, denominator: s.denominator, n: s.denominator, beside: { late: s.late } },
    'on-the-day-cancellations': { value: c.value, numerator: c.numerator, denominator: c.denominator, n: c.denominator, beside: { avoidable: c.avoidable, byReason: c.byReason } },
    'theatre-turnaround': { value: t.value, numerator: null, denominator: null, n: t.n, beside: { noOutTime: t.leftOut } },
    'checklist-recorded': { value: k.value, numerator: k.numerator, denominator: k.denominator, n: k.denominator, beside: { notDone: k.notDone, nothingRecorded: k.missing } },
  };
  return KPIS.map((x) => {
    const v = values[x.id];
    const base = { id: x.id, name: x.name, unit: x.unit, value: v.value, numerator: v.numerator, denominator: v.denominator, n: v.n, beside: v.beside, targetText: x.targetText };
    return short ? base : { ...base, definition: x.definition, counts: x.counts, outOf: x.outOf, leavesOut: x.leavesOut, source: x.source };
  });
}
async function review(core, input) {
  const st = await state(core);
  const days = input.days ?? 28;
  const since = new Date(Date.parse(st.now) - days * DAY).toISOString();
  const short = input.format === 'short';
  const nowMs = Date.parse(st.now);
  const ended = [...st.view.lists.values()].filter((l) => l.endMs <= nowMs && l.startMs >= Date.parse(since))
    .sort((a, b) => b.startMs - a.startMs || (a.theatre < b.theatre ? -1 : 1));
  const cut = page(ended, input.limit, 40);
  const on = guideOn(st.events);
  const suggestions = on ? [...ruleLateStartNoReason(st.view, { now: st.now, offsetMinutes: st.offsetMinutes }), ...ruleCancelReasonRising(st.view, { now: st.now })] : [];
  return {
    asOf: st.now, synthetic: await isSynthetic(core), period: { since, until: st.now, days },
    lists: cut.items.map((l) => ({ ...listOut(st, l, { cases: false }), review: listReview(st.view, l, st.now) })), total: cut.total, truncated: cut.truncated,
    kpis: kpisOut(st, { since, until: st.now }, short),
    guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions },
    ...(short ? {} : { comingLater: COMING_LATER.map((x) => ({ ...x })), picks: PICKS(), settings: { onTimeMinutes: ON_TIME_MINUTES, releaseAheadDays: RELEASE_AHEAD_DAYS, minGroup: MIN_GROUP, note: 'Example settings, not standards: a site sets its own.' } }),
    note: NOT_FOR,
  };
}

// ---- writes ----
const everyWard = everyWardOrOutside; // lists and cases are site-wide, as in the slot object
const ev = (type, subject, role, at, data) => ({ type, subject, actorRole: role, at, data });
const conflict = (why, detail = null) => new CommandError('conflict', why, detail);
function listOr404(st, sessionId) {
  const l = st.view.lists.get(sessionId);
  if (!l) throw new CommandError('not-found', 'No operating list with that id. ospeli_theatres_today lists today\'s lists with their ids.');
  return l;
}
function caseOr404(st, appointmentId) {
  for (const l of st.view.lists.values()) {
    const c = l.cases.find((x) => x.id === appointmentId);
    if (c) return { l, c };
  }
  throw new CommandError('not-found', 'No case with that id on an operating list. ospeli_theatres_today lists each case with its id.');
}

function decideLateStart(st, input, role) {
  const l = listOr404(st, input.sessionId);
  if (l.state === 'cancelled') throw conflict('This list was given back: it has no start to explain.');
  if (l.date > st.today) throw conflict(`This list is on ${l.date}. A late start is recorded on the day or after it.`, { date: l.date });
  const out = listOut(st, l, { cases: false });
  if (!out.firstCase.late) {
    throw conflict(out.firstCase.minutes == null
      ? `Nobody is in theatre yet, and the list is not late until ${ON_TIME_MINUTES} minutes after its planned start (${l.start}).`
      : `The first patient went into theatre ${out.firstCase.minutes <= 0 ? 'on time' : `${out.firstCase.minutes} minutes after the planned start`}, within the ${ON_TIME_MINUTES}-minute window: no reason is needed.`, { startMinutes: out.firstCase.minutes });
  }
  if (l.lateReason?.reason === input.reason) return { events: [] };
  return { events: [ev('theatres.late-start-reason', l.id, role, st.now, { reason: input.reason })], audit: ['theatres.late-start-reason', l.id, { reason: input.reason, changed: Boolean(l.lateReason) }] };
}
function decideChecklist(st, input, role) {
  const { l, c } = caseOr404(st, input.appointmentId);
  if (c.state === 'cancelled' || c.state === 'no-show') throw conflict('This case was cancelled: there is no checklist to record.', { state: c.state });
  if (!c.arrivedAt) throw conflict('Record the checklist once the patient has arrived (tap "Patient arrived" first).', { state: c.state });
  if (l.state === 'held') throw conflict('This list is marked finished: its checklist can no longer be changed.');
  const had = c.checklist[input.pause];
  if (had && had.done === input.done) return { events: [] };
  return { events: [ev('theatres.checklist-recorded', c.id, role, st.now, { pause: input.pause, done: input.done })],
    audit: ['theatres.checklist-recorded', c.id, { sessionId: l.id, pause: input.pause, done: input.done, changed: Boolean(had) }] };
}
function writeCommand({ name, summary, roles, people = false, required, properties, target, decide, example }) {
  return {
    name, summary, kind: 'write', roles, approval: true, ...(people ? { agents: false } : {}),
    input: { type: 'object', additionalProperties: false, required, properties },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: EVENT_SEQS, proposal: { type: 'object' } } },
    target, wardOf: everyWard,
    // Where an agent's proposal belongs (#194 item 2): the list's own place (the theatres), not the
    // first ward the every-ward gate named, as the shared slot and code commands do.
    async placeOf(core, input) {
      const d = (await state(core)).view.slots;
      const s = d.sessions.get(input.sessionId ?? d.appointments.get(input.appointmentId)?.sessionId);
      return s?.placeId ?? null;
    },
    async precheck(core, input, { actor } = {}) { decide(await state(core), input, actor?.role); },
    async run(core, input, { actor }) {
      let res = null;
      const recs = await core.appendChecked(async (evs) => { res = decide(await state(core, evs), input, actor.role); return res.events; });
      if (res.audit && recs.length) await core.recordAs(actor, ...res.audit);
      return { status: 'done', events: recs.map((r) => r.seq) };
    },
    example,
  };
}

export const COMMANDS = [
  {
    name: 'ospeli_theatres_today',
    summary: 'Today\'s operating lists, theatre by theatre: each list\'s planned start and end, whether the first patient went into theatre late (and the reason recorded), and each case in list order by patient code ("Patient P12", never a name) with its stamps (sent for, arrived, in theatre, out of theatre, left recovery), the next stamp and the shared command that records it, Undo for a slip, cancellation, and the three checklist pauses. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      date: DATE('The day to list. Default: today.'),
      theatre: { type: 'string', enum: THEATRE_IDS, description: `Only this theatre: ${THEATRE_IDS.join(', ')}.` },
      limit: LIMIT(20, 50, 'lists') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'date', 'lists', 'total', 'truncated', 'summary', 'guide', 'picks'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, date: { type: 'string' }, theatres: { type: 'array' }, lists: { type: 'array', items: LIST_OUT }, total: TOTAL, truncated: TRUNCATED,
      summary: { type: 'object', description: 'One line for the daily meeting: lists, given back, late starts, cancellations on the day, patients in theatre now.' },
      guide: { type: 'object' }, picks: { type: 'object' }, offlineNote: { type: 'string' }, note: { type: 'string' } } },
    wardOf: everyWard,
    async run(core, input, { actor } = {}) { return today(core, input, actor?.role ?? null); },
    example: { input: {} },
  },
  {
    name: 'ospeli_theatres_review',
    summary: 'The session review: each list that ended in the period with planned and used minutes, start against plan, early finish, turnaround and cancellations on the day with reasons; the five measures (theatre session utilisation, on-time starts, cancellations on the day, theatre turnaround, checklist recorded complete) with definitions and sources; and the guide\'s suggestions with their basis (empty while the guide is off). Theatres and lists, never a person. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period: the last this many days. Default 28.' },
      format: FORMAT('figures only', 'with definitions, sources, pick lists and what is coming later'),
      limit: LIMIT(40, 400, 'lists') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'period', 'lists', 'kpis', 'guide', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, period: { type: 'object' }, lists: { type: 'array', items: LIST_OUT }, total: TOTAL, truncated: TRUNCATED,
      kpis: { type: 'array', items: KPI_OUT }, guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' }, suggestions: { type: 'array' } } },
      comingLater: { type: 'array' }, picks: { type: 'object' }, settings: { type: 'object' }, note: { type: 'string' } } },
    wardOf: everyWard,
    async run(core, input) { return review(core, input); },
    example: { input: { format: 'short' } },
  },
  writeCommand({
    name: 'ospeli_theatres_late_start_record', roles: [COORDINATOR, NURSE],
    summary: `Record why the first patient of a list went into theatre late (more than ${ON_TIME_MINUTES} minutes after the planned start, an example setting), picked from a list: what held it up, never who. A different pick later replaces it; the same pick again writes nothing. Refused for a list that started on time, a list given back, or a list on a later day.`,
    required: ['sessionId', 'reason'],
    properties: { sessionId: SESSION, reason: { type: 'string', enum: LATE_START_REASONS, description: `Pick one: ${LATE_START_REASONS.join(', ')}.` } },
    target: (input) => ({ id: input.sessionId, word: 'operating list' }),
    decide: decideLateStart,
    example: { input: { sessionId: 'ses-05001', reason: 'Ward bed not ready' }, needs: 'A list today that started late with no reason yet: ospeli_theatres_today shows each list\'s start (firstCase.mayRecordReason).' },
  }),
  writeCommand({
    name: 'ospeli_theatres_checklist_record', roles: [NURSE, COORDINATOR], people: true,
    summary: 'Record one pause of the surgical safety checklist for a case as done or not done: sign in (before anaesthesia), time out (before the procedure starts) or sign out (before the patient leaves theatre). Only yes or no, by role: the theatre team runs the checklist and Ospeli holds none of its content. A second pick for the same pause replaces the first until the list is marked finished. People only, by design: a checklist pause is recorded by a person, never proposed by an agent.',
    required: ['appointmentId', 'pause', 'done'],
    properties: { appointmentId: APPOINTMENT, pause: { type: 'string', enum: PAUSE_IDS, description: 'sign-in, time-out or sign-out.' }, done: { type: 'boolean', description: 'true: done. false: not done.' } },
    target: (input) => ({ id: `${input.appointmentId}:${input.pause}`, word: 'checklist pause' }),
    decide: decideChecklist,
    example: { input: { appointmentId: 'apt-50001', pause: 'sign-in', done: true }, needs: 'A case whose patient has arrived today: ospeli_theatres_today lists each case (mayRecordChecklist).' },
  }),
  {
    name: 'ospeli_theatres_guide_set',
    summary: 'Switch the theatres guide on or off for this site. The guide is two fixed rules (a list started late with no reason recorded; one cancellation reason rising) that suggest; a person decides. With it off everything else works the same. People only.',
    kind: 'write', roles: [MANAGER], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { if (guideOn(await core.events({ type: 'theatres.guide-set' })) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events.filter((e) => e.type === 'theatres.guide-set')) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`);
        return [ev('theatres.guide-set', GUIDE_SUBJECT, actor.role, core.now(), { on: input.on })];
      });
      await core.recordAs(actor, 'theatres.guide-set', GUIDE_SUBJECT, { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
];

// The two examples that need a list put in place: a person plans a list today that began an hour
// ago, lists one case on it, and (for the checklist) marks the patient arrived.
export async function prepareExample(core, command, { run }) {
  if (!['ospeli_theatres_late_start_record', 'ospeli_theatres_checklist_record'].includes(command.name)) return {};
  const st = await state(core);
  const local = Date.parse(st.now) + st.offsetMinutes * MIN;
  const startLocal = Math.max(Math.floor(local / DAY) * DAY, local - HOUR);
  const start = new Date(startLocal).toISOString().slice(11, 16);
  const plan = await run('ospeli_slots_session_plan', { sessionType: 'theatre-4', service: 'ent', placeId: PLACE, date: st.today, start, minutes: 240, capacity: 4, runByRole: COORDINATOR }, COORDINATOR);
  const { code } = await run('ospeli_codes_open', { kind: CODE_KIND, service: 'ent', source: 'referral', placeId: PLACE }, COORDINATOR);
  const { appointmentId } = await run('ospeli_slots_book', { sessionId: plan.sessionId, visitOrder: 1, code, slotType: 'case', bookedFrom: 'referral' }, COORDINATOR);
  if (command.name === 'ospeli_theatres_late_start_record') return { sessionId: plan.sessionId };
  await run('ospeli_slots_step', { appointmentId, step: 'arrived' }, NURSE);
  return { appointmentId };
}

// ---- synthetic history: thirty days of Example General Hospital's operating lists ----
// Entirely fictional, generic patterns only: four theatres, a morning and an afternoon list on
// weekdays, five example services; cases listed by the coordinator days ahead; most first cases a
// little late and a few much later (a bed, kit or the team), most with a reason picked; a few
// cancellations on the day, mostly for beds and time; turnaround with a long tail; one list given
// back well ahead and one given back two days ahead; the checklist mostly recorded done. At the end
// time: today's lists running, and lists booked for the coming week.
const LISTS = [['08:00', 300], ['13:30', 270]];
const ROTA = [ // service by theatre, weekday (1-5), morning and afternoon
  ['general-surgery', 'orthopaedics', 'gynaecology', 'urology'],
  ['orthopaedics', 'general-surgery', 'ent', 'gynaecology'],
];
const CASE_MINUTES = { 'general-surgery': 70, orthopaedics: 95, gynaecology: 55, urology: 50, ent: 45 };
const PLACE = 'dept-theatres';
export function seed({ r, startMs, endMs, entities, events = [] }) {
  const site = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  if (!entities.some((e) => e.id === PLACE) || !site) return []; // an older example hospital: no history
  const off = site.utcOffsetMinutes;
  const out = [];
  const push = (t, type, subject, actorRole, data = null) => { out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  const dateOf = (t) => localDate(new Date(t).toISOString(), off);
  const at = (date, h) => localInstant(date, h, off);
  const pad = (n, w = 5) => String(n).padStart(w, '0');
  // Numbered from 5001 (appointments 50001), clear of the ids other histories and the examples use.
  // Codes go after any the history already holds (other modules' seeds run first), and from 5001 at least.
  let nSes = 5000; let nApt = 50000; let nCode = 5000;
  for (const e of events) { const m = e.type === 'code.opened' ? /^pc-(\d+)$/.exec(e.subject) : null; if (m) nCode = Math.max(nCode, Number(m[1])); }
  push(startMs + 11 * MIN, 'theatres.guide-set', GUIDE_SUBJECT, MANAGER, { on: true });
  const first = addDays(dateOf(startMs), 1); const last = addDays(dateOf(endMs), 7);
  const lists = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const wd = weekdayOf(date);
    if (wd > 5) continue;
    THEATRES.forEach((th, ti) => LISTS.forEach(([start, minutes], half) => {
      const service = ROTA[half][(ti + wd) % 4] || 'ent';
      const svc = wd === 3 && ti === 3 ? 'ent' : service;
      const startAt = at(date, start);
      const plannedAt = Math.max(startMs + HOUR + lists.length * 1000, startAt - 14 * DAY);
      if (plannedAt >= endMs) return;
      lists.push({ id: `ses-${pad(++nSes)}`, theatre: th.id, service: svc, date, start, minutes, startMs: startAt, endMs: startAt + minutes * MIN, plannedAt, cases: [] });
    }));
  }
  // Two lists given back: one well ahead (left out of utilisation), one two days ahead (counted as lost time).
  const pick = (from) => lists.find((l) => l.startMs > from && l.plannedAt < from - 3 * DAY);
  const early = pick(startMs + 12 * DAY); const late = pick(startMs + 20 * DAY);
  if (early) early.given = Math.max(early.plannedAt + HOUR, early.startMs - 9 * DAY);
  if (late && late !== early) late.given = late.startMs - 2 * DAY;
  for (const l of lists) {
    push(l.plannedAt, 'session.planned', l.id, COORDINATOR, { sessionType: l.theatre, service: l.service, placeId: PLACE, date: l.date, start: l.start, minutes: l.minutes, capacity: 6, runByRole: COORDINATOR, released: true });
    if (l.given) { push(l.given, 'session.cancelled', l.id, COORDINATOR, { reason: 'List given back' }); continue; }
    // Cases listed a few days ahead, about as many as the list's minutes take.
    const n = Math.max(2, Math.min(6, Math.round((l.minutes * 0.85) / (CASE_MINUTES[l.service] + 22)) + r.int(-1, 1)));
    for (let i = 0; i < n; i++) {
      const listedAt = Math.max(l.plannedAt + (i + 1) * MIN, l.startMs - r.int(2, 9) * DAY);
      if (listedAt >= endMs) break;
      const code = `pc-${pad(++nCode)}`; const apt = `apt-${pad(++nApt, 5)}`;
      push(listedAt, 'code.opened', code, COORDINATOR, { kind: CODE_KIND, service: l.service, source: r.chance(0.9) ? 'referral' : 'transfer-in', placeId: PLACE });
      push(listedAt + 1000, 'code.stage', code, COORDINATOR, { stage: STAGE_LISTED, placeId: PLACE });
      push(listedAt + 2000, 'appointment.booked', apt, COORDINATOR, { sessionId: l.id, sessionType: l.theatre, visitOrder: i + 1, code, slotType: 'case', bookedFrom: 'referral' });
      l.cases.push({ code, apt, order: i + 1 });
    }
  }
  // The days themselves, in time order.
  const CANCEL = [['No ward bed', 30], ['List ran out of time', 20], ['Patient did not come', 10], ['Clinical team decision on the day', 12], ['Team not available', 7], ['Kit or equipment not ready', 7], ['Emergency case took the time', 10], ['No critical care bed', 4]];
  const LATE = [['Ward bed not ready', 25], ['Patient not ready', 25], ['Team not in place', 15], ['Kit not ready', 10], ['Previous list overran', 10], ['Theatre not ready', 10], ['Emergency case first', 5]];
  for (const l of lists.filter((x) => !x.given && x.startMs < endMs)) {
    const firstLate = r.chance(0.35) ? r.lognormal(25, 0.6) : r.int(-5, 12);
    let ready = l.startMs + firstLate * MIN; // when the theatre is ready for the next patient
    let cancelledLate = 0;
    for (const c of l.cases) {
      const sendFor = ready - r.int(25, 40) * MIN;
      // A few cancelled on the day, before they are sent for; mostly beds and time.
      if (r.chance(0.07) || (ready > l.endMs - 15 * MIN && cancelledLate < 1)) {
        const reason = ready > l.endMs - 15 * MIN ? 'List ran out of time' : r.weighted(CANCEL);
        cancelledLate++;
        push(Math.max(at(l.date, '06:30') + r.int(0, 60) * MIN, Math.min(sendFor, ready - 10 * MIN)), 'appointment.cancelled', c.apt, COORDINATOR, { by: reason.startsWith('Patient') ? 'patient' : 'site', reason });
        c.cancelled = true;
        continue;
      }
      const sentFor = r.chance(0.9) ? sendFor : null;
      const arrived = ready - r.int(8, 20) * MIN;
      const inTheatre = ready;
      const outAt = inTheatre + Math.max(20, Math.round(r.lognormal(CASE_MINUTES[l.service], 0.3))) * MIN;
      const recoveryLeft = outAt + r.int(30, 95) * MIN;
      if (sentFor) push(sentFor, 'code.stage', c.code, COORDINATOR, { stage: STAGE_SENT_FOR, placeId: PLACE });
      push(arrived, 'appointment.arrived', c.apt, NURSE);
      const role = () => (r.chance(0.8) ? NURSE : COORDINATOR);
      const pauseMark = (t, pause) => { if (r.chance(0.97)) push(t, 'theatres.checklist-recorded', c.apt, role(), { pause, done: r.chance(0.96) }); };
      pauseMark(arrived + 3 * MIN, 'sign-in');
      push(inTheatre, 'appointment.called', c.apt, NURSE);
      pauseMark(inTheatre + r.int(8, 15) * MIN, 'time-out');
      pauseMark(outAt - r.int(2, 5) * MIN, 'sign-out');
      push(outAt, 'appointment.finished', c.apt, NURSE);
      push(recoveryLeft, 'code.stage', c.code, NURSE, { stage: STAGE_RECOVERY_LEFT, placeId: PLACE });
      push(recoveryLeft + r.int(10, 60) * MIN, 'code.closed', c.code, COORDINATOR, { reason: 'Episode finished' });
      ready = outAt + Math.max(8, Math.round(r.lognormal(22, 0.45))) * MIN; // turnaround, with a long tail
    }
    if (firstLate > ON_TIME_MINUTES && r.chance(0.85)) push(l.startMs + (firstLate + r.int(5, 40)) * MIN, 'theatres.late-start-reason', l.id, COORDINATOR, { reason: r.weighted(LATE) });
    const heldAt = Math.max(l.endMs, ready) + r.int(30, 90) * MIN;
    push(heldAt, 'session.held', l.id, COORDINATOR);
  }
  // Nothing after the end time: today's lists stop where the clock is. A list still running is not
  // held yet, so cut its "held" (and anything else) after the end.
  return out.filter((e) => e.t >= startMs && e.t <= endMs).sort((x, y) => x.t - y.t);
}
