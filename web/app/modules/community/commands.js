// Primary and community care (area E2): the module's pack (see core/modules.js).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests and
// on a site's own server.
//
// A home-visit round and an outreach day are sessions of the shared slot object (ospeli_slots_*)
// with a visit order. A visit is an appointment for a patient code of the shared patient code object
// (ospeli_codes_*); the code's service is the programme. Arrived, Done and "could not visit" are the
// shared step, cancel and undo commands (see logic.js for which is which). This module writes no
// booking, step or code command of its own. Its own commands: three reads (today's round; the missed
// queue; the summary with the measures and the guide), the next step for a missed visit and its Undo,
// and the guide switch. Re-planning a missed visit onto its round's next day is the shared booking
// (ospeli_slots_book with requestRef), offered on the queue; its Undo is the shared cancel.
//
// Operations only: no name, address, route, phone number, diagnosis or clinical note; it never
// decides who needs a visit, how often, or whether a code is closed. Measures rounds and sessions,
// never a person. Nothing here calls a model. Every event records the role, never a person.

import {
  CommandError, ALL_ROLES, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, EVENT_SEQS, isSynthetic, MIN, HOUR, DAY, everyWardOrOutside,
} from '../../core/kit.js';
import { APPOINTMENT_ID_PATTERN, DATE_PATTERN, validDate, localDate, localInstant, addDays, weekdayOf, sessionFill } from '../../core/slots.js';
import {
  CODE_KIND, GUIDE_SUBJECT, ROUND, OUTREACH, PROGRAMMES, ROUNDS, AREAS, NOT_VISITED, NEXT_STEPS, GUIDE_RULES, READ_TYPES, UNDO_MINUTES, NEXT_STEP_WORKING_DAYS,
  guideOn, deriveCommunity, stopState, isMissed, missedReason, missedQueue, lastNextStep, visitsCompleted, sessionsHeld, missedWithNextStep, missedHomeVisits, replannedDone, ruleMissedInARow, ruleRoundOverrun,
  REPLAN_MODULE, BOOKED_IN_ERROR, dayWord,
} from './logic.js';

export const id = 'community';
export const PREFIX = 'ospeli_community_';
export const EVENT_PREFIX = 'community.';
export { PROGRAMMES, ROUNDS, AREAS };

const NURSE = 'community-nurse';
const COORDINATOR = 'clinic-coordinator';
const MANAGER = 'community-manager';
const WORKS_THE_LIST = [NURSE, COORDINATOR, MANAGER];

export const SESSION_TYPES = [
  // A wrong Done or "could not visit" tapped at the door can be undone (the shared undo, #269), on the
  // round's own day and until the round is marked held.
  { id: ROUND, word: 'Home-visit round', timed: false, placeTypes: ['site', 'department'], services: ROUNDS, areas: AREAS, undoFinished: true, undoCancelled: true,
    runByRoles: [NURSE], planRoles: [COORDINATOR, MANAGER], bookRoles: [COORDINATOR, NURSE], stepRoles: [NURSE, COORDINATOR] },
  { id: OUTREACH, word: 'Outreach day', timed: false, placeTypes: ['site', 'department'],
    // The receptionist at an outreach day (walk-ins and arrivals on a tablet) is a later slice: the shared
    // commands' first role per verb is read by the example checks, so it is added with that slice.
    runByRoles: [NURSE, COORDINATOR], planRoles: [COORDINATOR, MANAGER], bookRoles: [COORDINATOR], stepRoles: [NURSE, COORDINATOR] },
];
export const SLOT_TYPES = { 'home-visit': 'Home visit', 'outreach-visit': 'Outreach visit' };
// A visit order has no set time: "no answer at the door" is known when the nurse is there, so it may
// be recorded from the round's start. Example setting, not a standard.
export const NO_SHOW_GRACE_MINUTES = 0;

export const CODE_KINDS = [{
  id: CODE_KIND, word: 'Community programme', services: PROGRAMMES, sources: ['referral', 'walk-in', 'transfer-in'], placeTypes: ['site', 'department'],
  openRoles: [COORDINATOR], stageRoles: [COORDINATOR, NURSE], closeRoles: [COORDINATOR],
  stages: [{ id: 'referral.accepted', word: 'Referral accepted', after: [] }],
  openStage: 'referral.accepted', dueBy: true, dueRoles: [COORDINATOR, NURSE],
}];

const NO_TARGET = 'No target set: track the trend.';
export const KPIS = [
  { id: 'visits-completed', name: 'Visits completed as planned', unit: '%',
    definition: 'Home visits done on their planned day, divided by home visits planned for days in the period. Today\'s rounds count as they go. A visit the patient asked to cancel is left out and shown apart; "not reached" and "no answer" count as not done.',
    counts: 'Home visits marked Done on the round\'s own day (site calendar).',
    outOf: 'Home visits on rounds that started in the period, not counting rounds cancelled, visits booked in error, or visits the patient asked to cancel.',
    leavesOut: 'Rounds cancelled (counted in sessions held as planned); visits booked in error; visits the patient asked to cancel (their number is shown beside it).',
    source: 'local definition (spec, area E2)', target: null, targetText: NO_TARGET },
  { id: 'sessions-held', name: 'Sessions held as planned', unit: '%',
    definition: 'Home-visit rounds and outreach days marked held, divided by those planned to start in the period. Cancelled sessions are counted by reason; reduced sessions are counted beside.',
    counts: 'Rounds and outreach days marked held.',
    outOf: 'Rounds and outreach days planned to start in the period that have ended or were closed.',
    leavesOut: 'Sessions still running or still to come (their number is shown beside it).',
    source: 'local definition (spec, area E2)', target: null, targetText: NO_TARGET },
  { id: 'missed-with-next-step', name: 'Missed visits with a next step', unit: '%',
    definition: `Missed visits (no answer at the door, missed for another reason, or not reached because the round ran out of time) recorded in the period whose first next step was recorded by the end of the ${NEXT_STEP_WORKING_DAYS}nd working day after the miss, divided by those whose window has ended. A next step is a pick by a person or a booking that replaces the visit. The window is an example setting, not a standard.`,
    counts: `Missed visits with a next step recorded within ${NEXT_STEP_WORKING_DAYS} working days (Monday to Friday, site calendar).`,
    outOf: 'Missed visits recorded in the period whose window has ended.',
    leavesOut: 'Missed visits still inside their window with no step yet (their number is shown beside it).',
    source: 'local definition (spec, area E2); the window is an example setting, not a standard', target: null, targetText: NO_TARGET },
  { id: 'missed-home-visits', name: 'Missed home visits', unit: '%',
    definition: 'Home visits recorded as missed (no answer at the door, another miss, or not reached because the round ran out of time), divided by home visits due in the period, not counting those cancelled before their day. The not reached are also shown apart. Rounds only: a clinic\'s missed appointments are not in it.',
    counts: 'Home visits recorded as missed, and home visits not reached (their number is shown beside it).',
    outOf: 'Home visits on rounds that started in the period, not counting those cancelled before their day.',
    leavesOut: 'Clinic sessions and outreach days; visits cancelled before their day.',
    source: 'local definition (shared helper noShowRate, core/slots.js, filtered to rounds, plus the not reached)', target: null, targetText: NO_TARGET },
  { id: 'replanned-done', name: 'Re-planned visits done', unit: '%',
    definition: 'Missed home visits re-planned from the missed queue onto a later day of their round, marked Done on that day, divided by re-planned visits whose round has run. A re-plan that was undone is left out. Rounds still running or to come are left out and counted beside.',
    counts: 'Re-planned visits marked Done on their round\'s own day (site calendar).',
    outOf: 'Re-planned visits on rounds that started in the period and have run (held, cancelled, or past their planned end).',
    leavesOut: 'Re-plans undone; re-planned visits on rounds still running or to come (their number is shown beside it).',
    source: 'local definition (spec, area E2: "follow-up due and attended or missed, to drive recalls")', target: null, targetText: NO_TARGET },
];
const COMING_LATER = [
  { id: 'register', name: 'Follow-up register: open codes by programme, overdue first, with recall state' },
  { id: 'planner', name: 'Session planner: the next two weeks of rounds and outreach days, booked against capacity' },
  { id: 'readiness', name: 'Readiness check (WHO service availability and readiness critical items), slice 2' },
  { id: 'capacity', name: 'Community capacity board (step-down and home-care places), slice 3' },
  { id: 'missed-follow-up', name: 'Measures: missed follow-up rate and recall attendance' },
  { id: 'recall-rule', name: 'Guide rules: a recall list for a programme with many overdue; reminders not recorded' },
];
const NOT_FOR = 'Not for clinical decisions: Ospeli does not decide who needs a visit, how often, or whether a patient is eligible. It never closes or drops a patient for missing visits. It holds no name, address, phone number or route, and sends no messages: a patient is a code and an area is a zone code. The address list stays in the site\'s own system, matched by code. Measures rounds and sessions, never a nurse.';
const OFFLINE = 'No connection: note it on paper and enter it when back in signal.';

// ---- the record, read once per call ----
const pack = { id, SESSION_TYPES, SLOT_TYPES, NO_SHOW_GRACE_MINUTES, CODE_KINDS };
async function state(core, fresh = null) {
  const [events, ents] = await Promise.all([fresh ? fresh.filter((e) => READ_TYPES.includes(e.type)) : core.events({ type: READ_TYPES }), core.listEntities()]);
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const now = core.now();
  return { events, now, offsetMinutes, today: localDate(now, offsetMinutes), view: deriveCommunity(events, { pack, offsetMinutes }) };
}
const hhmm = (st, iso) => (iso ? new Date(Date.parse(iso) + st.offsetMinutes * MIN).toISOString().slice(11, 16) : null);
const sessionName = (s) => (s.sessionType === ROUND ? ROUNDS[s.service] || 'Home-visit round' : 'Outreach day');

const APPOINTMENT = { type: 'string', pattern: APPOINTMENT_ID_PATTERN, maxLength: 20, description: 'A visit (an appointment on a round) id, for example apt-00001. ospeli_community_missed lists each missed visit with its id.' };
const DATE = (what) => ({ type: 'string', pattern: DATE_PATTERN, maxLength: 10, description: `${what} As YYYY-MM-DD on the site's own calendar.` });
const NULLABLE = (t) => ({ type: [t, 'null'] });
const step = (appointmentId, s, extra = {}) => ({ command: 'ospeli_slots_step', input: { appointmentId, step: s, ...extra } });

const replannedFrom = (st, v) => {
  const date = v.replanOf ? st.view.visits.get(v.replanOf)?.date ?? null : null;
  return { replannedFrom: date, replannedFromWord: date ? `Re-planned from the missed visit of ${dayWord(date)}` : null };
};
// One stop of a round, with the shared commands a person taps for it.
function stopOut(st, s, v) {
  const nowMs = Date.parse(st.now);
  const isToday = s.date === st.today && (s.state === 'planned' || s.state === 'reduced');
  const open = v.state === 'booked' || v.state === 'arrived' || v.state === 'called';
  const actions = { arrived: null, done: null, notVisited: [], undo: null };
  if (isToday && v.state === 'booked') actions.arrived = step(v.id, 'arrived', { expectedState: 'booked' });
  // Done is two shared steps, each answered "done" with nothing written if sent again, so a dropped
  // connection halfway is put right by tapping Done again.
  if (open && v.state !== 'booked') actions.done = { steps: [...(v.state === 'arrived' ? [step(v.id, 'called')] : []), step(v.id, 'finished')] };
  if (v.state === 'booked' && (s.state === 'planned' || s.state === 'reduced') && s.date <= st.today) {
    actions.notVisited = NOT_VISITED.map((n) => ({ id: n.id, word: n.word,
      ...(n.step ? step(v.id, 'no-show', { reason: n.reason, expectedState: 'booked' }) : { command: 'ospeli_slots_cancel', input: { appointmentId: v.id, by: n.cancel, reason: n.reason, expectedState: 'booked' } }) }));
  }
  // Undo a slip (#269): every step the nurse records. Arrived, Done (back to Arrived), and every
  // "could not visit" pick (back to visit), on the round's own day while the round is not marked held.
  // The nurse is offered it for a few minutes after the tap; the clinic coordinator until the round is
  // held. Nothing is erased: the wrong step and the undo both stay in the log.
  const fix = (undo) => ({ command: 'ospeli_slots_step_correct', input: { appointmentId: v.id, undo, expectedState: undo } });
  const onRound = s.sessionType === ROUND;
  const undoable = !isToday ? null
    : v.state === 'arrived' ? { word: 'Arrived', from: v.arrivedAt, steps: [fix('arrived')] }
      : v.state === 'called' ? { word: 'Arrived', from: v.arrivedAt, steps: [fix('called'), fix('arrived')] }
        : v.state === 'finished' && onRound && !v.noTimes ? { word: 'Done', from: v.finishedAt, steps: [fix('finished'), fix('called')] }
          : v.state === 'no-show' ? { word: 'Not visited', from: v.closedAt, steps: [fix('no-show')] }
            : v.state === 'cancelled' && onRound && !v.arrivedAt && !v.rebookedBy && v.cancelReason !== 'Booked in error' ? { word: 'Not visited', from: v.closedAt, steps: [fix('cancelled')] }
              : null;
  let undoNote = null;
  if (undoable) {
    const until = st.role === COORDINATOR ? null : Date.parse(undoable.from) + UNDO_MINUTES * MIN;
    if (until == null || nowMs <= until) actions.undo = { word: undoable.word, until: until == null ? null : new Date(until).toISOString(), ...undoable.steps[0], steps: undoable.steps };
    else undoNote = `Tapped by mistake? The clinic coordinator can undo "${undoable.word}" today, until the round is marked held.`;
  }
  const ss = stopState(v);
  return {
    appointmentId: v.id, code: v.code, label: v.label, order: v.visitOrder, area: v.area, programme: v.programme, programmeWord: PROGRAMMES[v.programme] || null,
    state: v.state, stop: ss.id, stopWord: ss.word, times: { arrived: hhmm(st, v.arrivedAt), done: hhmm(st, v.finishedAt), closed: hhmm(st, v.closedAt) },
    actions, undoNote, ...replannedFrom(st, v),
  };
}
function sessionOut(st, s, { stops = true } = {}) {
  const vs = s.appointments.map((x) => st.view.visits.get(x)).filter(Boolean).sort((a, b) => (a.visitOrder ?? 0) - (b.visitOrder ?? 0));
  // A booking made in error (a re-plan undone, for example) is not a stop: the nurse never sees it.
  const counted = vs.filter((v) => !(v.state === 'cancelled' && v.cancelReason === BOOKED_IN_ERROR));
  const fill = sessionFill(st.view.d, s.id);
  return {
    sessionId: s.id, sessionType: s.sessionType, round: s.service, name: sessionName(s), date: s.date, start: s.start, end: hhmm(st, new Date(s.endMs).toISOString()),
    state: s.state, stateName: { planned: 'Planned', reduced: 'Reduced', held: 'Held', cancelled: 'Cancelled' }[s.state] || s.state, reason: s.reason,
    counts: { stops: counted.length, done: counted.filter((v) => v.state === 'finished').length, notVisited: counted.filter((v) => v.state === 'no-show' || v.state === 'cancelled').length,
      toVisit: counted.filter((v) => v.state === 'booked' || v.state === 'arrived' || v.state === 'called').length, capacity: fill.capacity, booked: fill.booked },
    ...(stops ? { stops: counted.map((v) => stopOut(st, s, v)) } : {}),
  };
}

const STOP_OUT = { type: 'object', required: ['appointmentId', 'code', 'label', 'state', 'stop', 'actions'], properties: {
  appointmentId: { type: 'string' }, code: { type: 'string' }, label: { type: 'string', description: 'What to call the patient on screen, for example "Patient P12". Never a name.' },
  order: NULLABLE('integer'), area: { type: ['string', 'null'], description: 'A zone code such as "North 2", never an address.' }, programme: NULLABLE('string'), programmeWord: NULLABLE('string'),
  state: { type: 'string' }, stop: { type: 'string', enum: ['to-visit', 'arrived', 'done', 'not-visited'] }, stopWord: { type: 'string' },
  times: { type: 'object', description: 'The site\'s own clock (HH:MM): arrived, done, closed; null until then.' },
  actions: { type: 'object', description: 'The shared commands a person taps: arrived (ospeli_slots_step), done.steps (ospeli_slots_step "called" then "finished", each safe to send again), notVisited (a pick, each one shared command: a no-show with a reason or a cancel), undo (ospeli_slots_step_correct: steps in order; for a few minutes, or for the clinic coordinator until the round is held). null or [] when not offered.' },
  undoNote: { type: ['string', 'null'], description: 'When Undo is no longer offered to this role: who can still undo the step.' },
  replannedFrom: { type: ['string', 'null'], description: 'For a visit re-planned from the missed queue: the day (YYYY-MM-DD) it was missed.' },
  replannedFromWord: { type: ['string', 'null'], description: 'The same, in words for the screen.' } } };
const SESSION_OUT = { type: 'object', required: ['sessionId', 'sessionType', 'name', 'date', 'start', 'state', 'counts'], properties: {
  sessionId: { type: 'string' }, sessionType: { type: 'string' }, round: NULLABLE('string'), name: { type: 'string' }, date: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
  state: { type: 'string' }, stateName: { type: 'string' }, reason: NULLABLE('string'), counts: { type: 'object' }, stops: { type: 'array', items: STOP_OUT } } };
const KPI_OUT = { type: 'object', required: ['id', 'name', 'unit', 'value'], properties: {
  id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, value: { type: ['number', 'null'], description: 'null when nothing was counted in the period.' },
  numerator: NULLABLE('number'), denominator: NULLABLE('number'), beside: { type: 'object', description: 'The counts shown beside the figure (left out, by reason, and so on).' },
  definition: { type: 'string' }, counts: { type: 'string' }, outOf: { type: 'string' }, leavesOut: { type: 'string' }, source: { type: 'string' }, targetText: { type: 'string' } } };

// ---- today's round ----
async function round(core, input, role = null) {
  const st = { ...(await state(core)), role };
  const date = input.date ?? st.today;
  if (!validDate(date)) throw new CommandError('invalid-input', 'date is not a real date. Use YYYY-MM-DD, for example "2026-11-09".');
  let list = st.view.sessions.filter((s) => s.date === date && (!input.round || s.service === input.round))
    .sort((a, b) => (a.sessionType === b.sessionType ? 0 : a.sessionType === ROUND ? -1 : 1) || a.startMs - b.startMs || (a.id < b.id ? -1 : 1));
  const cut = page(list, input.limit, 10);
  list = cut.items;
  return {
    asOf: st.now, synthetic: await isSynthetic(core), date, rounds: Object.entries(ROUNDS).map(([rid, word]) => ({ id: rid, word })),
    sessions: list.map((s) => sessionOut(st, s)), total: cut.total, truncated: cut.truncated,
    picks: { notVisited: NOT_VISITED.map((n) => ({ id: n.id, word: n.word })), undoMinutes: UNDO_MINUTES },
    offlineNote: OFFLINE, addressNote: 'The address list stays in your site\'s own system, matched by code.', note: NOT_FOR,
  };
}

// ---- the missed queue ----
// The next planned day of the missed visit's own round (after today, released, with room, and the code
// not already on it), for a re-plan: the shared booking at the end of that day's list, same zone.
const REPLAN_DAYS_AHEAD = 14;
function replanFor(st, v) {
  if (v.sessionType !== ROUND || !v.area) return null;
  const lastDay = addDays(st.today, REPLAN_DAYS_AHEAD);
  const options = st.view.sessions.filter((s) => s.sessionType === ROUND && s.service === v.round && s.date > st.today && s.date > v.date && s.date <= lastDay
    && (s.state === 'planned' || s.state === 'reduced') && s.released).sort((a, b) => a.startMs - b.startMs);
  for (const s of options) {
    const apts = s.appointments.map((x) => st.view.d.appointments.get(x)).filter((a) => a && a.sessionId === s.id);
    const open = apts.filter((a) => a.state === 'booked' || a.state === 'arrived' || a.state === 'called');
    if (open.some((a) => a.code === v.code)) continue;
    const fill = sessionFill(st.view.d, s.id);
    if (fill.capacity != null && fill.booked >= fill.capacity) continue;
    const visitOrder = Math.max(0, ...apts.map((a) => a.visitOrder ?? 0)) + 1;
    return { sessionId: s.id, round: s.service, date: s.date, area: v.area, visitOrder, word: `${ROUNDS[s.service]}, ${dayWord(s.date)}, ${v.area}`,
      command: 'ospeli_slots_book', input: { sessionId: s.id, visitOrder, area: v.area, code: v.code, slotType: v.slotType || 'home-visit', bookedFrom: 'referral', requestRef: { module: REPLAN_MODULE, id: v.id } } };
  }
  return null;
}
const mayBook = (role) => SESSION_TYPES[0].bookRoles.includes(role);
const mayPick = (role) => [COORDINATOR, MANAGER].includes(role);
// The Undo for the next step shown now: the module's own undo for a pick; the shared cancel "booked in
// error" for a re-plan while its round has not started. null when this role cannot take it back.
function nextStepUndo(st, v, last, role) {
  if (!last) return null;
  if (last.pick) return mayPick(role) ? { word: last.step, command: 'ospeli_community_missed_next_step_undo', input: { appointmentId: v.id, step: last.step } } : null;
  if (!last.replan || !mayBook(role)) return null;
  const a = st.view.d.appointments.get(last.replan);
  const s = a && st.view.d.sessions.get(a.sessionId);
  if (!a || a.state !== 'booked' || !s || !(s.state === 'planned' || s.state === 'reduced') || s.startMs <= Date.parse(st.now)) return null;
  return { word: 'Re-plan', command: 'ospeli_slots_cancel', input: { appointmentId: a.id, by: 'site', reason: BOOKED_IN_ERROR, expectedState: 'booked' } };
}
async function missed(core, input, role = null) {
  const st = await state(core);
  const on = guideOn(st.events);
  const flagged = new Set(on ? ruleMissedInARow(st.view).map((s) => s.appointmentId) : []);
  const queue = missedQueue(st.view, { guide: on });
  const cut = page(queue, input.limit, 30);
  const nowMs = Date.parse(st.now);
  const recent = [...st.view.visits.values()].filter((v) => isMissed(v) && lastNextStep(st.view, v) && nowMs - Date.parse(lastNextStep(st.view, v).at) < 7 * DAY)
    .sort((a, b) => Date.parse(lastNextStep(st.view, b).at) - Date.parse(lastNextStep(st.view, a).at)).slice(0, 10);
  const itemOut = (v) => {
    const s = st.view.d.sessions.get(v.sessionId);
    const last = lastNextStep(st.view, v);
    return { appointmentId: v.id, code: v.code, label: v.label, programme: v.programme, programmeWord: PROGRAMMES[v.programme] || null, area: v.area,
      session: sessionName(s), date: v.date, reason: missedReason(v), missedAt: v.closedAt, daysWaiting: Math.max(0, Math.floor((nowMs - Date.parse(v.closedAt)) / DAY)),
      missedInARow: v.missedInARow, flagged: flagged.has(v.id), suggest: flagged.has(v.id) ? 'Return to the clinician to decide' : null,
      nextStep: last ? { step: last.step, at: last.at, clock: hhmm(st, last.at), byRole: last.byRole } : null,
      replan: !last && mayBook(role) ? replanFor(st, v) : null,
      replanNote: !last && mayBook(role) && v.sessionType === ROUND && !replanFor(st, v) ? `No planned day of the ${ROUNDS[v.round] || 'round'} in the next ${REPLAN_DAYS_AHEAD} days has room for it. Plan one, or pick a next step.` : null,
      undo: nextStepUndo(st, v, last, role) };
  };
  return {
    asOf: st.now, synthetic: await isSynthetic(core),
    items: cut.items.map(itemOut), total: cut.total, truncated: cut.truncated,
    recent: recent.map(itemOut),
    picks: { nextSteps: [...NEXT_STEPS] }, windowWorkingDays: NEXT_STEP_WORKING_DAYS,
    guide: { on, suggestions: on ? ruleMissedInARow(st.view) : [] }, note: NOT_FOR,
  };
}

// ---- the summary: today's sessions, the measures, the guide ----
function kpisOut(st, p, short) {
  const values = {
    'visits-completed': visitsCompleted(st.view, p),
    'sessions-held': sessionsHeld(st.view, p),
    'missed-with-next-step': missedWithNextStep(st.view, p),
    'missed-home-visits': missedHomeVisits(st.view, p),
    'replanned-done': replannedDone(st.view, p),
  };
  return KPIS.map((x) => {
    const v = values[x.id];
    const base = { id: x.id, name: x.name, unit: x.unit, value: v.value, numerator: v.numerator, denominator: v.denominator, beside: v.beside, targetText: x.targetText };
    return short ? base : { ...base, definition: x.definition, counts: x.counts, outOf: x.outOf, leavesOut: x.leavesOut, source: x.source };
  });
}
async function summary(core, input) {
  const st = await state(core);
  const days = input.days ?? 28;
  const since = new Date(Date.parse(st.now) - days * DAY).toISOString();
  const short = input.format === 'short';
  const on = guideOn(st.events);
  const today = st.view.sessions.filter((s) => s.date === st.today).sort((a, b) => a.startMs - b.startMs).map((s) => sessionOut(st, s, { stops: false }));
  const queue = missedQueue(st.view, { guide: false });
  const suggestions = on ? [...ruleMissedInARow(st.view), ...ruleRoundOverrun(st.view, { now: st.now })] : [];
  return {
    asOf: st.now, synthetic: await isSynthetic(core), period: { since, until: st.now, days },
    today, missedQueue: { open: queue.length, oldestDays: queue.length ? Math.floor((Date.parse(st.now) - Date.parse(queue[0].closedAt)) / DAY) : null },
    kpis: kpisOut(st, { since, until: st.now }, short),
    guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions },
    ...(short ? {} : { comingLater: COMING_LATER.map((x) => ({ ...x })), settings: { nextStepWorkingDays: NEXT_STEP_WORKING_DAYS, undoMinutes: UNDO_MINUTES, note: 'Example settings, not standards: a site sets its own.' } }),
    note: NOT_FOR,
  };
}

// ---- writes ----
const everyWard = everyWardOrOutside; // rounds and visits are site-wide, as in the slot object
const ev = (type, subject, role, at, data) => ({ type, subject, actorRole: role, at, data });
const conflict = (why, detail = null) => new CommandError('conflict', why, detail);

function decideNextStepUndo(st, input, role) {
  const v = st.view.visits.get(input.appointmentId);
  if (!v) throw new CommandError('not-found', 'No visit with that id on a round or outreach day. ospeli_community_missed lists each missed visit with its id.');
  const last = (st.view.nextSteps.get(v.id) || []).at(-1);
  if (last?.step === input.step) {
    return { events: [ev('community.missed-next-step-undone', v.id, role, st.now, { step: input.step })], audit: ['community.missed-next-step-undone', v.id, { step: input.step }] };
  }
  const was = st.view.lastPickEvent.get(v.id);
  if (was?.undone && was.step === input.step) return { events: [] }; // already undone: a second tap writes nothing
  throw conflict(last ? `The next step shown now is "${last.step}": only that one can be undone.` : 'This visit has no next step to undo.', { step: last?.step ?? null });
}

function decideNextStep(st, input, role) {
  const v = st.view.visits.get(input.appointmentId);
  if (!v) throw new CommandError('not-found', 'No visit with that id on a round or outreach day. ospeli_community_missed lists each missed visit with its id.');
  if (!isMissed(v)) throw conflict(`This visit is not recorded as missed (it is ${stopState(v).word.toLowerCase()}). A next step is for a missed visit.`, { state: v.state });
  const last = (st.view.nextSteps.get(v.id) || []).at(-1);
  if (last?.step === input.step) return { events: [] };
  return { events: [ev('community.missed-next-step', v.id, role, st.now, { step: input.step })],
    audit: ['community.missed-next-step', v.id, { step: input.step, changed: Boolean(last) }] };
}

export const COMMANDS = [
  {
    name: 'ospeli_community_round',
    summary: 'Today\'s home-visit rounds and outreach days, each stop in visit order by patient code ("Patient P12", never a name) with its zone code, programme and state (to visit, arrived, done, not visited and why), and the shared commands a person taps: Arrived, Done (two shared steps), a "could not visit" pick, and Undo for a slip. No address, route or phone number: the address list stays in the site\'s own system. Read-only.',
    kind: 'read', roles: WORKS_THE_LIST, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      date: DATE('The day to show. Default: today.'),
      round: { type: 'string', enum: Object.keys(ROUNDS), description: `Only this round: ${Object.keys(ROUNDS).join(', ')}.` },
      limit: LIMIT(10, 40, 'sessions') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'date', 'sessions', 'total', 'truncated', 'picks'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, date: { type: 'string' }, rounds: { type: 'array' }, sessions: { type: 'array', items: SESSION_OUT }, total: TOTAL, truncated: TRUNCATED,
      picks: { type: 'object' }, offlineNote: { type: 'string' }, addressNote: { type: 'string' }, note: { type: 'string' } } },
    wardOf: everyWard,
    async run(core, input, ctx = {}) { return round(core, input, ctx.actor?.role ?? null); },
    example: { input: {} },
  },
  {
    name: 'ospeli_community_missed',
    summary: `The missed queue: every missed home visit or outreach visit (no answer at the door, another miss, or not reached because the round ran out of time) with no next step yet, oldest first, with how many visits that code missed in a row. With the guide on, a code missed twice or more in a row goes to the top with the suggestion "Return to the clinician to decide"; nothing is ever closed by a rule. For a role that books, each item offers a re-plan: the shared booking onto the next planned day of its round, same zone, at the end of the list. Also the next steps recorded in the last seven days, each with its Undo. The window for a next step is ${NEXT_STEP_WORKING_DAYS} working days (example setting). Read-only.`,
    kind: 'read', roles: [COORDINATOR, MANAGER], approval: false,
    input: { type: 'object', additionalProperties: false, properties: { limit: LIMIT(30, 200, 'missed visits') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'items', 'total', 'truncated', 'picks', 'guide'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, items: { type: 'array' }, total: TOTAL, truncated: TRUNCATED, recent: { type: 'array' }, picks: { type: 'object' },
      windowWorkingDays: { type: 'integer' }, guide: { type: 'object' }, note: { type: 'string' } } },
    wardOf: everyWard,
    async run(core, input, ctx = {}) { return missed(core, input, ctx.actor?.role ?? null); },
    example: { input: { limit: 10 } },
  },
  {
    name: 'ospeli_community_summary',
    summary: 'How community care is going: today\'s rounds and outreach days with stops done and not visited, the missed queue size and age, the five measures (visits completed as planned, sessions held as planned, missed visits with a next step, missed home visits, re-planned visits done) with definitions and sources, and the guide\'s suggestions with their basis (empty while the guide is off). Rounds and sessions, never a person. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period: the last this many days. Default 28.' },
      format: FORMAT('figures only', 'with definitions, sources, settings and what is coming later') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'period', 'today', 'kpis', 'guide'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, period: { type: 'object' }, today: { type: 'array', items: SESSION_OUT }, missedQueue: { type: 'object' },
      kpis: { type: 'array', items: KPI_OUT }, guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' }, suggestions: { type: 'array' } } },
      comingLater: { type: 'array' }, settings: { type: 'object' }, note: { type: 'string' } } },
    wardOf: everyWard,
    async run(core, input) { return summary(core, input); },
    example: { input: { format: 'short' } },
  },
  {
    name: 'ospeli_community_missed_next_step',
    summary: `Record what happens next after a missed visit, picked from a list: ${NEXT_STEPS.join('; ')}. A person picks; Ospeli never closes or drops a patient for missing visits, and "Closed by the clinician" only records a decision the clinician made outside Ospeli. Re-planning the visit onto its round's next day is the shared booking (ospeli_slots_book with requestRef { module: "community", id }), offered on ospeli_community_missed as the item's replan; it also counts as a next step. A wrong pick is undone with ospeli_community_missed_next_step_undo. A different pick later replaces the shown step; the same pick again writes nothing.`,
    kind: 'write', roles: [COORDINATOR, MANAGER], approval: true,
    input: { type: 'object', additionalProperties: false, required: ['appointmentId', 'step'], properties: {
      appointmentId: APPOINTMENT, step: { type: 'string', enum: NEXT_STEPS, description: `Pick one: ${NEXT_STEPS.join('; ')}.` } } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: EVENT_SEQS, proposal: { type: 'object' } } },
    target: (input) => ({ id: input.appointmentId, word: 'missed visit' }),
    wardOf: everyWard,
    async precheck(core, input, { actor } = {}) { decideNextStep(await state(core), input, actor?.role); },
    async run(core, input, { actor }) {
      let res = null;
      const recs = await core.appendChecked(async (evs) => { res = decideNextStep(await state(core, evs), input, actor.role); return res.events; });
      if (res.audit && recs.length) await core.recordAs(actor, ...res.audit);
      return { status: 'done', events: recs.map((r) => r.seq) };
    },
    example: { input: { appointmentId: 'apt-70001', step: 'Return to the clinician to decide' }, needs: 'A missed visit: ospeli_community_missed lists each one with its id.' },
  },
  {
    name: 'ospeli_community_missed_next_step_undo',
    summary: 'Undo the next step picked for a missed visit (a slip on the queue): it takes back the step shown now, and the visit goes back on the missed queue if it has no other next step. Nothing is erased: the pick and the undo both stay in the log. The same undo again writes nothing. A re-plan is undone with the shared cancel "Booked in error" (ospeli_community_missed lists it as the item\'s undo).',
    kind: 'write', roles: [COORDINATOR, MANAGER], approval: true,
    input: { type: 'object', additionalProperties: false, required: ['appointmentId', 'step'], properties: {
      appointmentId: APPOINTMENT, step: { type: 'string', enum: NEXT_STEPS, description: 'The step shown now for this visit (ospeli_community_missed, recent[].nextStep.step).' } } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: EVENT_SEQS, proposal: { type: 'object' } } },
    target: (input) => ({ id: input.appointmentId, word: 'missed visit' }),
    wardOf: everyWard,
    async precheck(core, input, { actor } = {}) { decideNextStepUndo(await state(core), input, actor?.role); },
    async run(core, input, { actor }) {
      let res = null;
      const recs = await core.appendChecked(async (evs) => { res = decideNextStepUndo(await state(core, evs), input, actor.role); return res.events; });
      if (res.audit && recs.length) await core.recordAs(actor, ...res.audit);
      return { status: 'done', events: recs.map((r) => r.seq) };
    },
    example: { input: { appointmentId: 'apt-70001', step: 'Return to the clinician to decide' }, needs: 'A missed visit with a next step: ospeli_community_missed lists each one under recent.' },
  },
  {
    name: 'ospeli_community_guide_set',
    summary: 'Switch the community care guide on or off for this site. The guide is two fixed rules (a code missed twice or more in a row goes to the top of the missed queue with "return to the clinician to decide"; a round running past its planned end on several recent days) that suggest; a person decides. With it off everything else works the same. People only.',
    kind: 'write', roles: [MANAGER], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { if (guideOn(await core.events({ type: 'community.guide-set' })) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events.filter((e) => e.type === 'community.guide-set')) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`);
        return [ev('community.guide-set', GUIDE_SUBJECT, actor.role, core.now(), { on: input.on })];
      });
      await core.recordAs(actor, 'community.guide-set', GUIDE_SUBJECT, { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
];

// The example that needs a missed visit: a person plans a round today that began an hour ago, opens
// a code, books it as the first stop and records "no answer at the door".
const PLACE = 'dept-primary-care';
export async function prepareExample(core, command, { run }) {
  if (command.name !== 'ospeli_community_missed_next_step' && command.name !== 'ospeli_community_missed_next_step_undo') return {};
  const st = await state(core);
  const local = Date.parse(st.now) + st.offsetMinutes * MIN;
  const startLocal = Math.max(Math.floor(local / DAY) * DAY, local - HOUR);
  const start = new Date(startLocal).toISOString().slice(11, 16);
  const ents = await core.listEntities();
  const placeId = ents.some((e) => e.id === PLACE) ? PLACE : ents.find((e) => e.type === 'site')?.id;
  const plan = await run('ospeli_slots_session_plan', { sessionType: ROUND, service: 'round-east', placeId, date: st.today, start, minutes: 120, capacity: 4, runByRole: NURSE }, COORDINATOR);
  const { code } = await run('ospeli_codes_open', { kind: CODE_KIND, service: 'after-hospital', source: 'referral', placeId }, COORDINATOR);
  const { appointmentId } = await run('ospeli_slots_book', { sessionId: plan.sessionId, visitOrder: 1, area: 'East 1', code, slotType: 'home-visit', bookedFrom: 'referral' }, COORDINATOR);
  await run('ospeli_slots_step', { appointmentId, step: 'no-show', reason: 'No answer at the door' }, NURSE);
  if (command.name === 'ospeli_community_missed_next_step_undo') await run('ospeli_community_missed_next_step', { appointmentId, step: 'Return to the clinician to decide' }, COORDINATOR);
  return { appointmentId };
}

// ---- synthetic history: thirty days of community rounds at the example hospital's North clinic ----
// Entirely fictional, generic patterns only: two home-visit rounds on weekdays (North, East), 6 to 9
// stops each by zone code; a pool of open programme codes visited again and again; a few "no answer"
// and a few not reached when the East round runs late, which it does most days; most missed visits get
// a next step within a day or two, a few later and a few not at all; one code missed twice in a row;
// two outreach days, one cancelled for weather. At the end time: today's rounds running.
const RND = { 'round-north': { areas: ['North 1', 'North 2', 'North 3'], start: '08:30', minutes: 300, late: 0.2 }, 'round-east': { areas: ['East 1', 'East 2'], start: '08:30', minutes: 270, late: 0.7 } };
export function seed({ r, startMs, endMs, entities }) {
  const site = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  if (!entities.some((e) => e.id === PLACE) || !site) return []; // an older example hospital: no history
  const off = site.utcOffsetMinutes;
  const out = [];
  const push = (t, type, subject, actorRole, data = null) => { out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  const dateOf = (t) => localDate(new Date(t).toISOString(), off);
  const at = (date, h) => localInstant(date, h, off);
  const pad = (n, w = 5) => String(n).padStart(w, '0');
  // Numbered from 7001 (appointments 70001), clear of the ids other histories and the examples use.
  let nSes = 7000; let nApt = 70000; let nCode = 7000;
  push(startMs + 13 * MIN, 'community.guide-set', GUIDE_SUBJECT, MANAGER, { on: true });
  // A pool of open codes per round, opened before the history starts.
  const pool = {};
  for (const [rid, cfg] of Object.entries(RND)) {
    pool[rid] = [];
    for (let i = 0; i < 16; i++) {
      const code = `pc-${pad(++nCode)}`;
      const programme = r.pick(Object.keys(PROGRAMMES));
      push(startMs + HOUR + nCode * 1000, 'code.opened', code, COORDINATOR, { kind: CODE_KIND, service: programme, source: 'referral', placeId: PLACE });
      push(startMs + HOUR + nCode * 1000 + 1, 'code.stage', code, COORDINATOR, { stage: 'referral.accepted', placeId: PLACE });
      pool[rid].push({ code, area: cfg.areas[i % cfg.areas.length] });
    }
  }
  const first = addDays(dateOf(startMs), 2); const last = dateOf(endMs);
  let twice = null; // the code that will miss twice in a row
  for (let date = first; date <= last; date = addDays(date, 1)) {
    if (weekdayOf(date) > 5) continue;
    for (const [rid, cfg] of Object.entries(RND)) {
      const startAt = at(date, cfg.start);
      const plannedAt = Math.max(startMs + 2 * HOUR, startAt - 3 * DAY);
      if (plannedAt >= endMs) continue;
      const ses = `ses-${pad(++nSes)}`;
      push(plannedAt, 'session.planned', ses, COORDINATOR, { sessionType: ROUND, service: rid, placeId: PLACE, date, start: cfg.start, minutes: cfg.minutes, capacity: 10, runByRole: NURSE, released: true });
      // Stops: 6 to 9 codes from the pool, ordered by area.
      const n = r.int(6, 9);
      const shuffled = [...pool[rid]];
      for (let i = shuffled.length - 1; i > 0; i--) { const j = r.int(0, i); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
      const picked = shuffled.slice(0, n);
      if (twice && rid === twice.round && twice.left > 0 && !picked.some((p) => p.code === twice.code)) picked[picked.length - 1] = pool[rid].find((p) => p.code === twice.code);
      picked.sort((a, b) => (a.area < b.area ? -1 : a.area > b.area ? 1 : 0) || (a.code < b.code ? -1 : 1));
      const stops = picked.map((p, i) => {
        const apt = `apt-${pad(++nApt, 5)}`;
        push(plannedAt + (i + 1) * 1000, 'appointment.booked', apt, COORDINATOR, { sessionId: ses, sessionType: ROUND, visitOrder: i + 1, area: p.area, code: p.code, slotType: 'home-visit', bookedFrom: 'referral' });
        return { ...p, apt };
      });
      // The round itself: about 25 to 45 minutes a stop, travel included; the East round runs late most days.
      let clock = startAt + r.int(0, 15) * MIN;
      const late = r.chance(cfg.late);
      const endAt = startAt + cfg.minutes * MIN;
      for (const s of stops) {
        if (clock > endMs) break;
        const reached = clock < endAt + (late ? 40 : 5) * MIN;
        const forceMiss = Boolean(twice && twice.code === s.code && twice.left > 0);
        if (!reached && !forceMiss) {
          push(Math.min(endMs, endAt + 20 * MIN), 'appointment.cancelled', s.apt, NURSE, { by: 'site', reason: 'Not reached: round ran out of time' });
          s.notReachedAt = Math.min(endMs, endAt + 20 * MIN); // on the coordinator's queue like any missed visit (#305)
          continue;
        }
        if (forceMiss || r.chance(0.08)) {
          push(clock + 2 * MIN, 'appointment.no-show', s.apt, NURSE, { reason: r.chance(0.85) || forceMiss ? 'No answer at the door' : 'Other' });
          if (forceMiss) twice.left--;
          else if (!twice && date > addDays(first, 6)) twice = { round: rid, code: s.code, left: 1 };
          s.missedAt = clock + 2 * MIN;
          clock += r.int(10, 20) * MIN;
          continue;
        }
        if (r.chance(0.03)) { push(clock - 3 * HOUR, 'appointment.cancelled', s.apt, COORDINATOR, { by: 'patient', reason: 'Patient asked to cancel' }); continue; }
        const visit = Math.max(12, Math.round(r.lognormal(late ? 32 : 24, 0.3)));
        if (clock + MIN > endMs) break;
        push(clock, 'appointment.arrived', s.apt, NURSE);
        const doneAt = clock + visit * MIN;
        if (doneAt > endMs) break;
        push(doneAt, 'appointment.called', s.apt, NURSE);
        push(doneAt + 1000, 'appointment.finished', s.apt, NURSE);
        clock = doneAt + r.int(8, 22) * MIN;
      }
      // Next steps for the missed visits: most within a day or two, some later, a few never.
      for (const s of stops.filter((x) => x.missedAt)) {
        if (twice && s.code === twice.code) continue; // left for the queue, so the guide has something to show
        const roll = r.int(1, 10);
        if (roll === 10) continue; // no step yet
        const after = roll <= 7 ? r.int(2, 30) * HOUR : r.int(4, 8) * DAY;
        if (s.missedAt + after < endMs) push(s.missedAt + after, 'community.missed-next-step', s.apt, COORDINATOR, { step: r.weighted([['Book again', 5], ['Try contact again (outside Ospeli)', 3], ['Return to the clinician to decide', 2]]) });
      }
      // Not reached: booked again by the coordinator the next morning (no draw from the random stream,
      // so the rest of the example history stays as it was); the latest are still on the queue.
      for (const s of stops.filter((x) => x.notReachedAt)) {
        if (s.notReachedAt + 18 * HOUR < endMs) push(s.notReachedAt + 18 * HOUR, 'community.missed-next-step', s.apt, COORDINATOR, { step: 'Book again' });
      }
      const heldAt = Math.max(endAt, clock) + r.int(20, 60) * MIN;
      if (heldAt < endMs) push(heldAt, 'session.held', ses, COORDINATOR);
    }
  }
  // Two outreach days at the North clinic: one held, one cancelled for weather.
  [addDays(first, 9), addDays(first, 16)].forEach((date, i) => {
    const startAt = at(date, '10:00');
    if (startAt + 5 * HOUR > endMs) return;
    const ses = `ses-${pad(++nSes)}`;
    push(Math.max(startMs + 3 * HOUR, startAt - 5 * DAY), 'session.planned', ses, COORDINATOR, { sessionType: OUTREACH, placeId: 'site-north', date, start: '10:00', minutes: 240, capacity: 20, runByRole: COORDINATOR, released: true });
    if (i === 1) push(startAt - 18 * HOUR, 'session.cancelled', ses, COORDINATOR, { reason: 'Weather or access' });
    else push(startAt + 5 * HOUR, 'session.held', ses, COORDINATOR);
  });
  // The next working day's two rounds are already planned (no stops yet), so a missed visit can be
  // re-planned onto them from the queue (slice 2). No draw from the random stream.
  let next = addDays(last, 1);
  while (weekdayOf(next) > 5) next = addDays(next, 1);
  for (const [rid, cfg] of Object.entries(RND)) {
    const plannedAt = Math.max(startMs + 2 * HOUR, at(next, cfg.start) - 3 * DAY);
    if (plannedAt < endMs) push(plannedAt, 'session.planned', `ses-${pad(++nSes)}`, COORDINATOR, { sessionType: ROUND, service: rid, placeId: PLACE, date: next, start: cfg.start, minutes: cfg.minutes, capacity: 10, runByRole: NURSE, released: true });
  }
  return out.filter((e) => e.t >= startMs && e.t <= endMs).sort((x, y) => x.t - y.t);
}
