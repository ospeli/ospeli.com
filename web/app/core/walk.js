// Walk mode (backlog PM2): pure functions only, no storage. A person follows one patient visit
// or one item from start to finish and taps as things happen, so the map holds measured times.
//
// What a walk keeps: the clock time of each tap, a name and a role for each step. Never a
// person's name, never a patient detail. Steps are timed, people are not.
//
// Definitions (local definitions, in the manner of lean value stream mapping; not a standard):
//   hands-on time of a step = "Step starts" tap to "Step done" tap: someone is doing something
//     to or for the patient or item being followed;
//   waiting before a step   = the tap that ended the step before (or the start of the walk) to
//     this step's "Step starts" tap: everything else, even when staff are busy elsewhere.
//   the start of the walk   = the first tap, when that tap is an arrival moment (the patient arrived,
//     the item was handed in): the visit's clock starts there, and the time between "Start the walk"
//     and that tap is in no figure (#199, 29 Nov 2026: it was the person getting ready, not the
//     patient waiting, and it was named as the longest wait). A walk whose first tap is any other
//     step still counts from "Start the walk", as before: the person may have joined a queue;
//   a moment               = a step with no length of its own (the patient arrived, the patient left,
//     a result came back): one tap, start and end at the same instant, no hands-on time. It still
//     has the wait before it. Which list steps are moments is an example setting, not a standard;
//   not seen               = time between "Pause" and "I am back": the person walking stepped out
//     (a private moment). It is neither waiting nor hands-on. It stays inside start to finish,
//     is taken out of the step or wait it fell in. The seen part of a wait that was partly not
//     seen is a floor: such a wait is compared by its seen part and named as "at least" that long;
//   interrupted and carried on = a step whose work stopped ("Step held up") and later went on
//     again is one step, not two. The time it stood still is waiting (nothing was being done for
//     the patient or item), kept inside that step's waiting as interruptedWaitSec, and the step
//     says how many times it was interrupted. Practice in the manner of value stream mapping,
//     not a standard;
//   after the visit        = a step that happens once the patient or item has left (the department
//     list's "later" steps, for example a report being signed). It is timed on its own clock, from the
//     end of the visit's last step before it, and is in none of the visit's figures: not in start to
//     finish, waiting, hands-on, the share of waiting or the longest wait. Start to finish ends at the
//     visit's last step. Where a walk timed nothing but such steps, they are ordinary steps;
//   information only, inside a wait = a step the person walking added themselves (it was not taken
//     from a step list) and marked "Only a call, message or form". The patient or item did not move
//     while it happened, so for one question only, which wait was the longest, the wait before
//     it, its own length and the wait after it are read as one wait before the next step, and the
//     step itself is never named as the place of the longest wait. Nothing else changes: its row,
//     its own times and every total stay as they were timed. A step taken from a list is never
//     folded in. Local definition, in the manner of value stream mapping; not a standard (#219);
//   planned or required wait = a wait a person marked on the map as needed by the process itself.
//     It still counts as waiting; it is only left out of "longest wait". Ospeli holds no list of
//     such waits: the mark records what staff said.
// Times are computed from the stored clock times in whole seconds and rounded only for display;
// a timer on screen is never the record. One walk is one observation, not the process.

import { percentOf, stepTime, tiedWords } from './durations.js';
import { inStartOrder } from './walk-order.js';
import { siteMinutes } from './site-clock.js';

export const MAX_WALK_STEPS = 60;
export const ROLE_NOT_SET = 'Not set';
// What a person reads where no role was given (ospeli/ospeli#429): the stored word above is the
// map's own mark for "nobody has said yet" and is never shown. A blank reads as not recorded yet,
// never as a role; where a role would stand alone (a lane, brackets in copied text) it says so.
export const NO_ROLE_YET = 'No role yet';
export const roleGiven = (role) => !!role && role !== ROLE_NOT_SET;
export const roleWords = (role) => (roleGiven(role) ? role : NO_ROLE_YET);
export const roleInText = (role) => (roleGiven(role) ? role : NO_ROLE_YET.toLowerCase());
// A "Step done" tap less than this long after "Step starts" is taken as a double tap, not a step.
export const MIN_STEP_MS = 1000;
// Waits shorter than this are not named as the longest wait (a stated local definition, not a standard).
export const MIN_LONGEST_WAIT_SEC = 30;
// #102: a clock set forward during a wait reads as a long wait, and tap times cannot tell the two
// apart. A longest wait at least this long and this many times the rest of the walk carries a note
// to check the phone's time. Example settings, not a standard; the times are kept as tapped.
export const PACE_CHECK_MIN_SEC = 1800;
export const PACE_CHECK_TIMES = 10;

// Whole seconds a stopwatch started with the walk would show at a tap. Every recorded time on a
// walk is a difference of two of these, so waiting, hands-on and not seen always add up to start
// to finish. (Rounding each part alone drifted a second or two on a long walk with taps between
// whole seconds; #141.)
const offSec = (walk, t) => Math.floor((Date.parse(t) - Date.parse(walk.startedAt)) / 1000);
const secs = (walk, a, b) => Math.max(0, offSec(walk, b) - offSec(walk, a));
// The latest moment any tap on the walk was stamped with.
function latestTap(walk) {
  const all = [walk.startedAt];
  for (const s of walk.steps) all.push(s.startAt, s.endAt);
  if (walk.current) { all.push(walk.current.startAt); for (const g of walk.current.gaps || []) all.push(g.startAt, g.endAt); }
  for (const p of walk.pauses || []) { all.push(p.startAt); if (p.endAt) all.push(p.endAt); }
  return Math.max(...all.map((t) => Date.parse(t)));
}

// What the person walking confirms before the first tap (issue #124; decision record 18 Nov 2026).
// The stop rule comes first. Nothing about anyone is stored: only the time the points were confirmed.
export const WALK_BEFORE = [
  'If care is affected or the patient looks unwell, stop and tell the person in charge.',
  'The patient was asked and agreed, or the person who speaks for them did. They can stop the walk at any time.',
  'Step out for private moments: tap Pause walk.',
  'Staff know you are timing steps, not people. Not for appraisal or staffing: in a small team a role can point to one person.',
];
// Said once under the points (30 reviews, 25 Dec 2026).
export const walkPractice = (thing) => (thing && thing !== 'patient' ? `Practise with a made-up ${thing}. Timing real work needs your organisation's approval first.`
  : 'Practise with a made-up visit. A real patient needs your organisation\'s approval first.');
// A walk that follows a prescription or a sample, not a patient (ospeli/ospeli#220): the same points in
// the same order, in that walk's words. The stop rule stays first, and the people whose work is timed are
// asked and can stop the walk. A patient walk reads exactly as above.
export const WALK_BEFORE_ITEM = [
  'If care is affected, stop and tell the person in charge.',
  'The team here was asked and agreed, and can stop the walk at any time.',
  ...WALK_BEFORE.slice(2),
];
export const walkBefore = (thing) => (thing && thing !== 'patient' ? WALK_BEFORE_ITEM : WALK_BEFORE);
// What the walk screen says the two states mean, in the walk's own word (ospeli/ospeli#220).
export function walkStateLine(state, thing) {
  const what = thing && thing !== 'patient' ? `this ${thing}` : 'this patient or item';
  return state === 'step' ? `Hands-on: someone is working on ${what}.` : `Waiting: no one is working on ${what} right now.`;
}
export const PLANNED_WAIT_RULE = 'Mark it only if the whole wait was needed by the process itself, for example a booked time not yet reached or a test that must finish. If part of it was queueing, leave it unmarked.';
export const NOT_ALWAYS_WASTE = 'Waiting is not always waste. Some waits are planned or needed.';

// guidanceSeenAt: when the person confirmed the before-you-walk points, or null. No name, no device.
// A repeat walk (issue #124 item 1) carries the saved step list of the map it repeats: plan is
// that map's steps (id, name, role, msg) at the moment the walk started, repeatOf is the map and
// walkNo says which walk of that map this is. A first walk has none of the three.
// department: the department chosen on the device when the walk began (WALK_DEPARTMENTS), or null.
export function newWalk({ id, title, at, role, guidanceSeen = false, plan = null, repeatOf = null, walkNo = null, department = null }) {
  // A repeat walk carries its map's title, so it keeps the words of the list that map was first walked on
  // (its roles, and the words for a moment button); its steps are still the map's own (ospeli/ospeli#220).
  const listKey = listKeyFor(department, title);
  return { id, title, startedAt: at, steps: [], current: null, pauses: [], last: null, status: 'walking', mapId: null, createdByRole: role, finishedAt: null, guidanceSeenAt: guidanceSeen ? at : null,
    ...(department ? { department } : {}), ...(listKey ? { listKey } : {}), ...(plan ? { plan, repeatOf, walkNo, skipped: [] } : {}) };
}

// ---- repeat walks: the saved step list ----
// The walks a site is asked to make of one step list before reading a range: 8 to 10, spread across
// the times of day, pooled from several phones if need be (ospeli/ospeli#327; example setting, not a standard).
export const WALKS_AIM = 8;
export const WALKS_AIM_UP_TO = 10;
// The times of day a walk can start in, on the site's clock (core/site-clock.js), as the top bar shows it: before 11:00, 11:00 to 13:59,
// 14:00 to 16:59, and 17:00 on (a night walk counts as evening). Example setting.
export const TIMES_OF_DAY = ['morning', 'midday', 'afternoon', 'evening'];
const timeOfDay = (h) => (h < 11 ? 'morning' : h < 14 ? 'midday' : h < 17 ? 'afternoon' : 'evening');
// The time of day a walk started in (ISO or ms), or null with no readable time. The one rule: the
// walk aim and the dated walk chart both read it (ospeli/ospeli#390).
export function timeOfDayAt(at) {
  const t = typeof at === 'number' ? at : Date.parse(at);
  return Number.isNaN(t) ? null : timeOfDay(Math.floor(siteMinutes(t) / 60));
}
// "in the morning", "at midday": a time of day said inside a sentence.
export const timeOfDayPhrase = (x) => (x === 'midday' ? 'at midday' : `in the ${x}`);
export function timesOfDay(records) {
  const seen = new Set(records.map((r) => timeOfDayAt(r.startedAt)).filter(Boolean));
  return { walked: TIMES_OF_DAY.filter((x) => seen.has(x)), missing: TIMES_OF_DAY.filter((x) => !seen.has(x)) };
}
// The aim line's words for the times of day (ospeli/ospeli#327): which are still to walk.
export const timesWords = (t) => (!t ? '' : t.missing.length ? `Still to walk: ${listWords(t.missing)}.` : 'Walked at every time of day.');
export const listWords = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
export const MAX_WALKS_PER_MAP = 20;
// The place on the list (from 0) of the step that comes next, or null when the list is used up
// or the walk has no list. It is one past the furthest list step timed, running or marked "did
// not happen", so a list step done again (rework) does not move it.
export function nextPlanIndex(walk) {
  if (!walk.plan) return null;
  let top = -1;
  for (const s of walk.steps) if (s.planIndex != null) top = Math.max(top, s.planIndex);
  if (walk.current?.planIndex != null) top = Math.max(top, walk.current.planIndex);
  for (const i of walk.skipped || []) top = Math.max(top, i);
  // A step that happens after the visit is never offered as next: its row can still be tapped.
  return top + 1 < walk.plan.length && !walk.plan[top + 1].afterVisit ? top + 1 : null;
}
// The next list step did not happen on this visit: one tap, and it can be undone.
export function skipNext(walk) {
  if (!walk.plan) throw new Error('This walk has no saved step list.');
  if (openPause(walk)) throw new Error('The walk is paused. Say you are back first.');
  if (walk.current) throw new Error('A step is running. Mark it done first.');
  const i = nextPlanIndex(walk);
  if (i == null) throw new Error('Every step on the list has been timed or marked.');
  walk.skipped.push(i);
  // When it was tapped, counted in ended steps: undo takes it back once nothing tapped after it is left (#158 point 2).
  walk.skipTaps = [...(walk.skipTaps || []), { i, steps: walk.steps.length }];
  walk.last = 'skip';
  return i;
}
// The step that just ended was a different list step (listIndex, from 0: a step done again, or one
// out of order), or a step that is not on the list (offList; it is then named like a first walk's).
export function assignLast(walk, { listIndex = null, offList = false }) {
  const last = walk.steps[walk.steps.length - 1];
  if (!walk.plan) throw new Error('This walk has no saved step list.');
  if (!last) throw new Error('No step has ended yet.');
  // The name is no longer the one that was typed (#190 point 3).
  delete last.typed; delete last.nameFrom; delete last.roleFrom; delete last.atStart; delete last.afterVisit; delete last.listN;
  // The marks of the list step it was taken for go too (#211 item 2): a moment is one only as that list step.
  delete last.wasSkipped;
  if (!(listIndex != null && walk.plan[listIndex]?.moment && last.startAt === last.endAt)) delete last.moment;
  if (offList) { last.planIndex = null; last.name = null; last.role = null; last.msg = false; return walk; }
  const p = walk.plan[listIndex];
  if (!p) throw new Error(`The list has ${walk.plan.length} steps.`);
  last.planIndex = listIndex; last.name = p.name; last.role = p.role; last.msg = !!p.msg;
  if (p.afterVisit) last.afterVisit = true;
  // A list step that was timed after all is no longer "did not happen": the record says one or the other.
  walk.skipped = (walk.skipped || []).filter((i) => i !== listIndex);
  return walk;
}
// The list steps not timed and not marked "did not happen", in list order. A step that happens
// after the visit is not among them: leaving it untimed is neither stopping early nor "did not happen".
export function planLeft(walk) {
  if (!walk.plan) return [];
  const seen = new Set([...walk.steps.map((s) => s.planIndex), ...(walk.skipped || [])].filter((i) => i != null));
  return walk.plan.map((p, i) => ({ ...p, n: i + 1 })).filter((p) => !seen.has(p.n - 1) && !p.afterVisit);
}

// Where a step's name and its role came from (#170, decision record 23 Nov 2026), kept apart:
//   chosen: the person tapped that step's row or that word; list: it was the step offered next (or
//   the role the list gives that step) and the person did not change it, so it is not confirmed by
//   the observer; typed: the person's own words. Absent: not recorded (a walk made before 27 Nov
//   2026, a repeat walk's list step, or a name given later on the map).
//   atStart: the step was named when it started (its row or the main button named it), so the name
//   stays with it through an undo of "Step done".
//   again: the step was done again on this visit (a list step timed a second time, or marked by the
//   person). It is its own step with its own taps; nothing says why.
//   confirmed: it came from the list, and at Finish the person who walked said the step names and
//   roles match what they saw on this one walk ("Check the names", #170 point 3). It says nothing
//   about the times, about the department's usual way of working, or about anyone else agreeing.
export const NAME_SOURCES = ['chosen', 'list', 'typed', 'confirmed'];
export const CONFIRM_MEANS = 'The person who walked says these step names and roles match what they saw on this one walk. It does not mean the times were checked, that this is the usual process, or that anyone else agreed.';
// How many ended steps still carry a name, or a role, that came from the list and nobody confirmed.
export const fromListCount = (walk) => ({ names: walk.steps.filter((s) => s.nameFrom === 'list').length, roles: walk.steps.filter((s) => s.roleFrom === 'list').length });
// "Check the names", confirmed in one tap: every name and role still marked as the list's becomes
// "confirmed", and the walk keeps when. Names and roles the person chose or typed are left as they are.
export function confirmNames(walk, at) {
  const n = fromListCount(walk);
  for (const s of walk.steps) { if (s.nameFrom === 'list') s.nameFrom = 'confirmed'; if (s.roleFrom === 'list') s.roleFrom = 'confirmed'; }
  walk.namesConfirmedAt = at;
  return n;
}
// Name an earlier step of a first walk (its number, from 1): at "Check the names" any one step can be
// changed. The words are the person's own answer now, so their source is what is passed (chosen or typed).
export function nameStep(walk, n, { name, role, typed = false, nameFrom = null, roleFrom = null }) {
  if (walk.plan) throw new Error('On a repeat walk a step keeps the name on the saved list. Change it on the map.');
  const s = walk.steps[n - 1];
  if (!s) throw new Error(`This walk has ${walk.steps.length} ${walk.steps.length === 1 ? 'step that has' : 'steps that have'} ended.`);
  if (name != null) {
    s.name = name;
    if (typed) { s.typed = true; s.nameFrom = 'typed'; } else { delete s.typed; if (nameFrom) s.nameFrom = nameFrom; else delete s.nameFrom; }
    if (laterName(walk, name)) s.afterVisit = true; else delete s.afterVisit;
  }
  if (role != null) { s.role = role; if (roleFrom) s.roleFrom = roleFrom; else delete s.roleFrom; }
  return walk;
}
const sourced = (s) => ({ ...(s.listN != null ? { listN: s.listN } : {}), ...(s.nameFrom ? { nameFrom: s.nameFrom } : {}), ...(s.roleFrom ? { roleFrom: s.roleFrom } : {}), ...(s.atStart ? { atStart: true } : {}) });
const openPause = (walk) => (walk.pauses || []).find((p) => !p.endAt) || null;
// ---- steps after the visit ----
// True when the walk keeps its after-the-visit steps apart: it has at least one step of the visit itself.
const keepsApart = (walk) => walk.steps.some((s) => !s.afterVisit) && walk.steps.some((s) => s.afterVisit);
// Is this step (of walk.steps) kept apart from the visit?
export const isAfterVisit = (walk, s) => !!s.afterVisit && keepsApart(walk);
// When the visit ended: the end of its last step that is not after the visit (any step when none is). Null with no step.
export function visitEndAt(walk) {
  const apart = keepsApart(walk);
  for (let i = walk.steps.length - 1; i >= 0; i--) if (!apart || !walk.steps[i].afterVisit) return walk.steps[i].endAt;
  return null;
}
// Is this name one of the department list's steps that happen after the visit? (First walks only.)
const laterName = (walk, name) => !walk.plan && !!name && !!vocabOf(walk)?.later.some((x) => x[0] === name);
// When the visit's clock started: the first tap when it was a moment (the patient arrived), otherwise "Start the walk" (#199).
export const visitStartAt = (walk) => (walk.steps[0]?.moment ? walk.steps[0].startAt : walk.startedAt);
// Before the first tap of a walk whose list begins with an arrival moment: the visit's clock has not
// started, so nothing is being counted (#199).
export const walkReady = (walk) => walk.status === 'walking' && !walk.steps.length && !walk.current
  && !!(walk.plan ? walk.plan[nextPlanIndex(walk) ?? -1]?.moment : walkList(walk)?.[nextListIndex(walk) ?? -1]?.moment);
// The visit is over and only Finish is left: a step has ended, nothing runs or waits to carry on,
// and the list offers nothing more (on a first walk, every step of the visit on the list was timed).
// The clock then stands at the visit's end (#199 point 2). Since 2 Dec 2026 this holds whether the
// last step was a moment (the patient left) or a timed step (the pharmacy's "Handed over"): Finish
// has always ended the walk at the end of its last step, so nothing after it was ever counted, and
// the screen no longer shows a wait there (#199, design audit 1 Dec 2026).
export function walkAllDone(walk) {
  const last = walk.steps[walk.steps.length - 1];
  if (walk.status !== 'walking' || walk.current || !last || last.interrupted) return false;
  if (walk.plan) return nextPlanIndex(walk) == null;
  // A first walk is over once its list offers no further step, as a repeat walk is: a list step left
  // out behind the furthest one tapped does not keep the walk open, or the screen offered "Step starts"
  // for a step that does not exist (ospeli/ospeli#258). The step left out can still be tapped on the list.
  return !!walkList(walk) && nextListIndex(walk) == null;
}
// 'paused' while the person has stepped out, 'step' while a step is running, otherwise 'waiting'.
export const walkState = (walk) => (openPause(walk) ? 'paused' : walk.current ? 'step' : 'waiting');
// What is under way behind a pause: 'step' or 'waiting'.
export const walkUnder = (walk) => (walk.current ? 'step' : 'waiting');

// Seconds between two moments that fell inside a pause (an open pause runs to `now`).
export function pausedSec(walk, a, b, now = null) {
  const A = Date.parse(a); const B = Date.parse(b);
  let ms = 0;
  for (const p of walk.pauses || []) {
    const end = p.endAt || now;
    // A pause stamped by a clock that had been set back cannot be placed: it takes nothing out of any step.
    if (!end || p.clockBack) continue;
    ms += Math.max(0, Math.min(B, Date.parse(end)) - Math.max(A, Date.parse(p.startAt)));
  }
  // Whole seconds, rounded down: rounding half a second up took a second off the clock on the walk
  // screen after "I am back" (1:39 where 1:40 had been seen).
  return Math.max(0, Math.floor(ms / 1000));
}
// The same for a recorded wait or step, in the walk's whole seconds, so the parts add up.
// Seconds the running step stood still between interruptions and carrying on, less any paused
// time inside: waiting, not hands-on, so the step's clock leaves it out (#177 item 3).
export function stoodSoFar(walk) {
  return (walk.current?.gaps || []).reduce((n, g) => n + Math.max(0, secs(walk, g.startAt, g.endAt) - pausedWhole(walk, g.startAt, g.endAt)), 0);
}

function pausedWhole(walk, a, b) {
  const A = offSec(walk, a); const B = offSec(walk, b);
  let sec = 0;
  for (const p of walk.pauses || []) if (p.endAt && !p.clockBack) sec += Math.max(0, Math.min(B, offSec(walk, p.endAt)) - Math.max(A, offSec(walk, p.startAt)));
  return sec;
}

// The person walking steps out: nothing is counted until they are back.
export function pauseWalk(walk, at) {
  if (openPause(walk)) throw new Error('The walk is already paused.');
  // A Pause stamped earlier than the tap before it: the device clock was set back (#141).
  const back = Date.parse(at) < latestTap(walk);
  if (back) walk.clockBack = true;
  (walk.pauses ||= []).push({ startAt: at, ...(back ? { clockBack: true } : {}) });
  walk.last = 'pause';
  return walk;
}
export function resumeWalk(walk, at) {
  const p = openPause(walk);
  if (!p) throw new Error('The walk is not paused.');
  if (Date.parse(at) < latestTap(walk)) { walk.clockBack = true; p.clockBack = true; }
  p.endAt = at;
  walk.last = 'resume';
  return walk;
}

// When the present wait (or step) began; while paused, when the pause began.
export function sinceAt(walk) {
  const p = openPause(walk);
  if (p) return p.startAt;
  if (walk.current) return walk.current.startAt;
  const last = walk.steps[walk.steps.length - 1];
  return last ? last.endAt : walk.startedAt;
}

// True when the step that ended last was interrupted, so the next "Step starts" can be the same
// step carrying on (the default on the walk screen) and not a new step.
// Why a wait happened, as the person walking saw it (#180 point 1). One tap, never asked for, never
// typed, so no name and no clinical word can be kept. The words say what was missing, never who.
// An example setting, not a standard: the set follows the general idea of waiting as a waste in
// Lean practice and is no published list. "Could not tell" is an answer; no answer stores nothing.
export const WAIT_REASONS = [
  { id: 'others-ahead', text: 'Others ahead in line' },
  { id: 'staff-busy', text: 'Staff busy elsewhere' },
  { id: 'room-equipment', text: 'Room or equipment' },
  // Results are information that was waited for (#200 item 2, 29 Nov 2026): the list stays at seven, so every reason is seen at once.
  { id: 'information', text: 'A result, information or paperwork' },
  { id: 'approval', text: 'An approval or answer' },
  { id: 'transport', text: 'Transport or moving' },
  { id: 'could-not-tell', text: 'Could not tell' },
];
export const WAIT_REASONS_BASIS = 'Example setting, not a standard.';
// A wait shorter than this is not asked about (local definition; the walk-first brief's "2 min or more").
export const WAIT_REASON_MIN_SEC = 120;
export const waitReasonText = (id) => WAIT_REASONS.find((r) => r.id === id)?.text || null;
// What a step keeps when it is interrupted, carried on, ended or brought back by an undo.
const carried = (s) => ({ ...(s.waitNotes?.length ? { waitNotes: s.waitNotes } : {}), ...(s.waitReason ? { waitReason: s.waitReason } : {}), ...(s.stopReason ? { stopReason: s.stopReason, stopOf: s.stopOf || 0 } : {}), ...(s.stopWas?.length ? { stopWas: s.stopWas } : {}), ...(s.typed ? { typed: true } : {}), ...(s.again ? { again: true } : {}), ...(s.afterVisit ? { afterVisit: true } : {}), ...(s.handsOn ? { handsOn: s.handsOn } : {}), ...(s.unsure ? { unsure: true } : {}) });
// The answer for a stop is taken away (the stop was undone, or the reason was): the answer given
// for the stop before it, if any, is the step's answer again (#190 points 1 and 2).
function dropStopReason(s) {
  const was = (s.stopWas || []).pop();
  if (was) { s.stopReason = was.reason; s.stopOf = was.of; } else { delete s.stopReason; delete s.stopOf; }
  if (!s.stopWas?.length) delete s.stopWas;
}
// A step keeps the reason for its last stop only: an answer given for an earlier stop does not
// explain a later one, so it is not shown and the question can be put again (stopOf: which stop it was for).
export const stopReasonOf = (s) => (s.stopReason && (s.stopOf || 0) === (s.gaps || []).length + (s.interrupted ? 1 : 0) - 1 ? s.stopReason : null);
// Which reason could be given now, if any: 'wait' for the wait that ended when the running step
// began (the running step, or the step that ended last while nothing runs), 'stop' for a step that
// was interrupted and has not carried on. seenWaitSec: that wait without any time not seen.
export function reasonTarget(walk, of) {
  const last = walk.steps[walk.steps.length - 1] || null;
  if (of === 'open') return openWaitNow(walk) ? walk : null;
  if (of === 'stop') return !walk.current && last?.interrupted ? last : null;
  return walk.current || last;
}
export function waitBeforeSec(walk, step) {
  const i = walk.steps.indexOf(step); const n = i < 0 ? walk.steps.length : i;
  // The same start as the recorded wait (walkSteps): where the walk keeps its after-the-visit steps
  // apart, a step waits from the end of the visit's last step before it (#213 point 3).
  const all = i < 0 ? [...walk.steps, step] : walk.steps;
  const apart = all.some((s) => !s.afterVisit) && all.some((s) => s.afterVisit);
  let visitEnd = walk.startedAt;
  if (apart) for (let k = 0; k < n; k++) if (!all[k].afterVisit) visitEnd = all[k].endAt;
  const from = n === 0 ? (step.moment ? step.startAt : walk.startedAt) : apart ? visitEnd : walk.steps[n - 1].endAt;
  return Math.max(0, secs(walk, from, step.startAt) - Math.min(secs(walk, from, step.startAt), pausedWhole(walk, from, step.startAt)));
}
// A wait under way now (#463): the clock has started, nothing runs or stands interrupted, the list's
// last step has not ended and the walk is not paused. The same wait "Mark a moment" notes in.
export const openWaitNow = (walk) => walk.status === 'walking' && !openPause(walk) && !walk.current && !walkReady(walk) && !canResume(walk) && !walkAllDone(walk);
// Keep, change or (reason null) take away a reason. Never asked for: a walk works the same without one.
// of 'open' (#463): the wait under way now, before any step starts. The reason is kept on the walk
// (walk.waitReason) and goes with the step that starts next as that step's waitReason, as the times
// noted in the wait do; an undone start gives it back to the wait.
export function setReason(walk, { of = 'wait', reason = null }) {
  if (reason != null && !waitReasonText(reason)) throw new Error('That reason is not on the list.');
  const step = reasonTarget(walk, of);
  if (!step) throw new Error(of === 'stop' ? 'No step is interrupted right now.' : of === 'open' ? 'Nothing is waiting right now.' : 'No step has started yet, so no wait has ended.');
  if (of === 'open') { if (reason == null) delete walk.waitReason; else walk.waitReason = reason; return walk; }
  const key = of === 'stop' ? 'stopReason' : 'waitReason';
  if (of !== 'stop') { if (reason == null) delete step.waitReason; else step.waitReason = reason; return step; }
  const n = (step.gaps || []).length;
  if (reason == null) { if (step.stopReason && (step.stopOf || 0) === n) dropStopReason(step); return step; }
  // An answer for an earlier stop is kept behind this one, so undoing this stop brings it back.
  if (step.stopReason && (step.stopOf || 0) !== n) (step.stopWas ||= []).push({ reason: step.stopReason, of: step.stopOf || 0 });
  step.stopReason = reason; step.stopOf = n;
  return step;
}
// The question the screen may put now, or null: a wait of two minutes or more that just ended and
// has no reason yet, or a step interrupted with no reason yet.
export function reasonAsk(walk) {
  if (openPause(walk)) return null;
  const stop = reasonTarget(walk, 'stop');
  if (stop) return stopReasonOf(stop) ? null : { of: 'stop' };
  // A moment has no running step: the wait that ended at its tap is asked about once it is saved.
  const last = walk.steps[walk.steps.length - 1];
  const c = walk.current || (last?.moment ? last : null);
  if (!c || c.gaps?.length || c.waitReason) return null;
  const waitSec = waitBeforeSec(walk, c);
  return waitSec >= WAIT_REASON_MIN_SEC ? { of: 'wait', waitSec } : null;
}

export const canResume = (walk) => !walk.current && !!walk.steps.length && !!walk.steps[walk.steps.length - 1].interrupted;

// The interrupted step carries on: it runs again as the same step (the same place on a repeat
// walk's list, the same name), and the time it stood still is kept as a gap inside it.
export function stepResume(walk, at) {
  if (openPause(walk)) throw new Error('The walk is paused. Say you are back first.');
  if (walk.current) throw new Error('A step is already running.');
  if (!canResume(walk)) throw new Error('The last step was not interrupted, so there is nothing to carry on.');
  if (isDoubleStart(walk, at)) throw new Error('That tap came less than a second after the step before ended.');
  const last = walk.steps.pop();
  // A coming back stamped before the interruption: the device clock was set back. The gap is then empty.
  const back = Date.parse(at) < Date.parse(last.endAt);
  if (back) walk.clockBack = true;
  walk.current = { startAt: last.startAt, gaps: [...(last.gaps || []), { startAt: last.endAt, endAt: back ? last.endAt : at }],
    ...(last.planIndex != null ? { planIndex: last.planIndex } : {}), ...(last.name ? { name: last.name } : {}), ...(last.role ? { role: last.role } : {}), ...(last.msg ? { msg: true } : {}), ...sourced(last), ...carried(last) };
  walk.last = 'start';
  return walk;
}

// The department's example step list a first walk is walked against (the tap-through sheet), or
// null: a repeat walk follows its map's own list, and wards or the whole hospital have none.
export function walkList(walk) {
  const v = vocabOf(walk);
  return v && !walk.plan ? [...v.steps, ...v.later].map(([name, role, kind], i) => ({ n: i + 1, name, role, ...(kind === 'moment' ? { moment: true } : {}), ...(i >= v.steps.length ? { later: true } : {}) })) : null;
}
// First walk: the place on the department's list (from 0) of the step offered next: one past the
// furthest list step timed or running. Null when there is no list or it is used up. Steps that
// happen after the visit ("later") are never offered as next.
export function nextListIndex(walk) {
  const v = vocabOf(walk);
  if (!v || walk.plan) return null;
  const names = v.steps.map((x) => x[0]);
  let top = -1;
  for (const s of [...walk.steps, ...(walk.current ? [walk.current] : [])]) top = Math.max(top, listPlace(names, s));
  return top + 1 < names.length ? top + 1 : null;
}
// The place on the department's list (from 0) a first-walk step was timed as, or -1. A step started
// from the list keeps its place (listN) when it is given other words afterwards, so a renamed step
// stays done and is not offered again (#199 point 3). Older walks are matched by name.
export const listPlace = (names, s) => (s.listN != null ? (s.listN < names.length ? s.listN : -1) : s.name ? names.indexOf(s.name) : -1);
// Has a step with this place on the list (from 0) been timed already on this walk?
function timedBefore(walk, i) {
  if (walk.plan) return walk.steps.some((s) => s.planIndex === i);
  const name = walkList(walk)?.[i]?.name;
  return !!name && walk.steps.some((s) => (s.listN != null ? s.listN === i : s.name === name));
}

// listStep (from 1): the step that starts is this one of the list (a repeat walk's saved list, or on
// a first walk the department's example list). Any step can start at any time: the list never
// forces an order. picked: the person tapped that step's row; otherwise it was the step offered
// next. A list step that was timed before on this walk starts as "done again".
// offList: the step is not on the list (named afterwards), whatever the list offers next.
// With no listStep and no offList, a repeat walk starts the step its list offers next. Where that is
// a moment, nothing is recorded for it without listStep: the step that starts is one that is not on
// the list (#211 item 2). The one exception is the first tap of a walk whose list begins with an
// arrival moment: nothing can be timed before the visit's clock starts, so that tap is the arrival.
// ---- something happened during a wait (ospeli/ospeli#219, Builder 2 Dec 2026) ----
// Local definition, not a standard: while the patient or item waits, a person can note that something
// happened (a call, a query). The note is a time and nothing else: no words, so nothing clinical and
// no name can be kept in it. It does not end or split the wait: the wait stays one wait, and the step
// that starts next carries the times of the notes made in the wait before it (waitNotes).
// Not while a step runs or stands interrupted ("Step held up" marks a stop in a step), not before
// the clock has started, not after the list's last step, not while paused.
export const MAX_WAIT_NOTES = 9;
export function noteWait(walk, at) {
  if (openPause(walk)) throw new Error('The walk is paused. Say you are back first.');
  if (walk.current) throw new Error('A step is running. “Step held up” marks a stop in a step.');
  if (walkReady(walk)) throw new Error('Nothing is being timed yet: the clock starts with the first step.');
  if (canResume(walk)) throw new Error('The step before was interrupted, and that stop is already marked.');
  if (walkAllDone(walk)) throw new Error('The last step has ended: there is no wait to note.');
  if ((walk.waitNotes || []).length >= MAX_WAIT_NOTES) throw new Error(`A wait holds at most ${MAX_WAIT_NOTES} notes.`);
  walk.waitNotes = [...(walk.waitNotes || []), at];
  walk.last = 'note';
  return walk;
}
// ---- time unsure (ospeli/ospeli#124 item 4; panel night list, 28 Dec 2026) ----
// The person walking says a step's taps may be off (a tap came late or early). The times are kept as
// tapped and every figure is worked out as before: the mark only says so beside them, on the map, the
// Result and the CSV. Ended steps only (n from 1, the last ended step by default); on: false takes it
// away. It is a tap like any other: Undo takes it back while it is the last tap (unsureTap holds the
// step and what it was, nothing else).
export function setUnsure(walk, { on = true, n = null } = {}) {
  if (openPause(walk)) throw new Error('The walk is paused. Say you are back first.');
  const i = (n ?? walk.steps.length) - 1;
  const s = walk.steps[i];
  if (!s) throw new Error(n == null ? 'No step has ended yet.' : `This walk has ${walk.steps.length} ended steps.`);
  walk.unsureTap = { i, was: !!s.unsure };
  if (on) s.unsure = true; else delete s.unsure;
  walk.last = 'unsure';
  return s;
}
// Start a step. Notes made during the wait before it go with it.
export function stepStart(walk, at, opts = {}) {
  const notes = walk.waitNotes; const said = walk.waitReason;
  stepStartInner(walk, at, opts);
  const s = walk.current || walk.steps[walk.steps.length - 1];
  if (notes?.length) s.waitNotes = notes;
  // The reason given during the wait (#463) is the wait before this step. A step carrying on after an
  // interruption keeps its own: no open-wait reason can be given then (openWaitNow).
  if (said && !s.waitReason) s.waitReason = said;
  delete walk.waitNotes; delete walk.waitReason;
  return walk;
}
function stepStartInner(walk, at, { listStep = null, picked = false, offList = false } = {}) {
  if (openPause(walk)) throw new Error('The walk is paused. Say you are back first.');
  if (walk.current) throw new Error('A step is already running.');
  if (walk.steps.length >= MAX_WALK_STEPS) throw new Error(`A walk holds at most ${MAX_WALK_STEPS} steps.`);
  // A step may start the instant the step before ended (ospeli/ospeli#220: in a pharmacy the check often
  // starts as dispensing ends), so a start is never refused for coming soon. The second half of a double
  // tap is caught where it happens, on the one button (sameButtonTwice), and is not a rule of the record.
  // Repeat walk: the step offered next is a moment on the saved list, so this one tap is the whole step.
  if (listStep == null && !offList && walk.plan) { const n = nextPlanIndex(walk); if (n != null && walk.plan[n].moment) { if (walk.steps.length) offList = true; else listStep = n + 1; } }
  if (listStep != null) {
    const i = listStep - 1; const again = timedBefore(walk, i);
    if (walk.plan) {
      if (!walk.plan[i]) throw new Error(`The list has ${walk.plan.length} steps.`);
      // A list step marked "did not happen" and then started after all: the mark comes back if the tap is undone.
      const was = (walk.skipped || []).includes(i);
      walk.skipped = (walk.skipped || []).filter((x) => x !== i);
      const p = walk.plan[i];
      // A moment: one tap, start and end at the same instant.
      if (p.moment) { walk.steps.push({ startAt: at, endAt: at, name: p.name, role: p.role, msg: !!p.msg, planIndex: i, moment: true, ...(again ? { again: true } : {}), ...(was ? { wasSkipped: true } : {}), ...(p.afterVisit ? { afterVisit: true } : {}) }); walk.last = 'done'; return walk; }
      walk.current = { startAt: at, planIndex: i, ...(again ? { again: true } : {}), ...(was ? { wasSkipped: true } : {}), ...(p.afterVisit ? { afterVisit: true } : {}) };
    } else {
      const item = walkList(walk)?.[i];
      if (!item) throw new Error('This walk has no step list with that step.');
      const c = { startAt: at, name: item.name, listN: i, ...(item.role ? { role: item.role, roleFrom: 'list' } : {}), nameFrom: picked ? 'chosen' : 'list', atStart: true, ...(again ? { again: true } : {}), ...(item.later ? { afterVisit: true } : {}) };
      if (item.moment) { walk.steps.push({ ...c, endAt: at, role: c.role || null, msg: false, moment: true }); walk.last = 'done'; return walk; }
      walk.current = c;
    }
    walk.last = 'start';
    return walk;
  }
  const next = offList ? null : nextPlanIndex(walk);
  walk.current = { startAt: at, ...(next != null ? { planIndex: next } : {}) };
  walk.last = 'start';
  return walk;
}

// End the running step. interrupted: the work stopped before it was finished.
export function stepDone(walk, at, { interrupted = false } = {}) {
  if (openPause(walk)) throw new Error('The walk is paused. Say you are back first.');
  if (!walk.current) throw new Error('No step is running.');
  if (isDoubleTap(walk, at)) throw new Error('That tap came less than a second after the step started.');
  // On a repeat walk the step takes its name and role from the saved list: nothing to name.
  const p = walk.plan && walk.current.planIndex != null ? walk.plan[walk.current.planIndex] : null;
  // A step that was interrupted and carried on keeps the name it was given at the interruption.
  const c = walk.current;
  walk.steps.push({ startAt: c.startAt, endAt: at, name: p ? p.name : c.name || null, role: p ? p.role : c.role || null, msg: p ? !!p.msg : !!c.msg,
    ...(p ? { planIndex: c.planIndex } : {}), ...(interrupted ? { interrupted: true } : {}), ...(c.gaps?.length ? { gaps: c.gaps } : {}), ...(p ? {} : sourced(c)), ...carried(c) });
  walk.current = null;
  walk.last = 'done';
  return walk;
}

// True when "Step done" at this time would end the running step under a second after it began.
// A step that carried on after an interruption is measured from the moment it carried on (the end
// of its last stop), so the second half of a double tap on "Step carries on" is caught too (#177 item 2).
export function isDoubleTap(walk, at) {
  if (!walk.current) return false;
  const gaps = walk.current.gaps || [];
  const from = gaps.length ? gaps[gaps.length - 1].endAt : walk.current.startAt;
  const ms = Date.parse(at) - Date.parse(from);
  return ms >= 0 && ms < MIN_STEP_MS;
}

// True when "Step starts" at this time would come under a second after the step before ended:
// the second half of a double tap on "Step done" (the same button then reads "Step starts").
// A hand-over with no wait is still recorded: nameLast starts the next step at the same moment
// on purpose and does not pass through here with a later time.
export function isDoubleStart(walk, at) {
  const last = walk.steps[walk.steps.length - 1];
  if (!last || walk.current) return false;
  const ms = Date.parse(at) - Date.parse(last.endAt);
  return ms > 0 && ms < MIN_STEP_MS;
}

// The walk screen's own guard (ospeli/ospeli#220): the main button changes its meaning the moment it ends a
// step ("Step done" becomes "Step starts"; a moment's button becomes the next step's), so a second tap on
// that same button under a second later is the other half of a double tap and is ignored, without a
// message. Any other control (a list row, "+ Another step") starts its step at once. Times in ms.
export const sameButtonTwice = (endedAtMs, nowMs) => endedAtMs != null && nowMs - endedAtMs >= 0 && nowMs - endedAtMs < MIN_STEP_MS;

// True when any tap is earlier than the tap before it (the device clock moved back mid-walk),
// so the walk's times cannot be trusted and the totals may not add up.
export function clockMoved(walk) {
  if (walk.clockBack) return true;
  const taps = [walk.startedAt];
  for (const s of walk.steps) taps.push(s.startAt, s.endAt);
  if (walk.current) taps.push(walk.current.startAt);
  if (walk.finishedAt) taps.push(walk.finishedAt);
  // The stops inside a step lie between its start and its end, in order.
  for (const s of [...walk.steps, ...(walk.current ? [walk.current] : [])]) {
    let t = Date.parse(s.startAt);
    for (const g of s.gaps || []) { if (Date.parse(g.startAt) < t || Date.parse(g.endAt) < Date.parse(g.startAt)) return true; t = Date.parse(g.endAt); }
    if (s.endAt && Date.parse(s.endAt) < t) return true;
  }
  for (let i = 1; i < taps.length; i++) if (Date.parse(taps[i]) < Date.parse(taps[i - 1])) return true;
  for (const p of walk.pauses || []) if (Date.parse(p.startAt) < Date.parse(walk.startedAt) || (p.endAt && Date.parse(p.endAt) < Date.parse(p.startAt))) return true;
  return false;
}

// Name the step that is running, while it runs (#219 point 3): only a step the person started as
// their own ("+ Another step": not a list step, and not one carried on after an interruption, which
// nameLast names). The name, role and tick are then on the step when it ends, so nothing is asked
// afterwards and no time is spent typing while the next wait runs.
export function canNameRunning(walk) {
  const c = walk.current;
  return !!c && c.planIndex == null && c.listN == null && !c.gaps?.length;
}
export function nameRunning(walk, { name, role, msg, typed, roleFrom = null }) {
  if (!canNameRunning(walk)) throw new Error('No step of your own is running.');
  const c = walk.current;
  if (name != null) { c.name = name; if (typed) { c.typed = true; c.nameFrom = 'typed'; } else { delete c.typed; c.nameFrom = 'chosen'; } }
  if (role != null) { c.role = role; if (roleFrom) c.roleFrom = roleFrom; else delete c.roleFrom; }
  if (msg != null) c.msg = !!msg;
  return walk;
}

// Name the step that just ended. nextStarted: the next step began the moment this one ended
// (a hand-over with no wait), so it starts at this step's end time, not at the time of this tap.
// While a step that carried on after an interruption is running, the name is for that step: the
// "Step saved as ... · Change" line on screen is about it, and the step before is finished and named
// (#177 item 1).
export function nameLast(walk, { name, role, msg, typed, nameFrom = null, roleFrom = null, again = null, nextStarted = false }) {
  // Where the words came from goes with the words: a new name or role without a source has none.
  const src = (s) => {
    if (name != null) { if (typed) s.nameFrom = 'typed'; else if (nameFrom) s.nameFrom = nameFrom; else delete s.nameFrom; }
    if (role != null) { if (roleFrom) s.roleFrom = roleFrom; else delete s.roleFrom; }
    if (again != null) { if (again) s.again = true; else delete s.again; }
    // First walk: a step given the name of a list step that happens after the visit is one; given another name, it is not.
    if (name != null && !walk.plan) { if (laterName(walk, name)) s.afterVisit = true; else delete s.afterVisit; }
  };
  if (walk.current?.gaps?.length && !nextStarted) {
    const c = walk.current; src(c);
    if (walk.plan && c.planIndex != null && ((name != null && name !== walk.plan[c.planIndex].name) || (role != null && role !== walk.plan[c.planIndex].role))) { delete c.planIndex; delete c.afterVisit; }
    if (name != null) { c.name = name; if (typed) c.typed = true; else delete c.typed; }
    if (role != null) c.role = role;
    if (msg != null) c.msg = !!msg;
    return walk;
  }
  const last = walk.steps[walk.steps.length - 1];
  if (!last) throw new Error('No step has ended yet.');
  src(last);
  // A step given its own words on a repeat walk is no longer the list step it was offered as.
  if (walk.plan && last.planIndex != null && ((name != null && name !== last.name) || (role != null && role !== last.role))) { delete last.planIndex; delete last.afterVisit; }
  if (name != null) { last.name = name; if (typed) last.typed = true; else delete last.typed; }
  if (role != null) last.role = role;
  if (msg != null) last.msg = !!msg;
  if (nextStarted) {
    if (walk.current) throw new Error('The next step is already running.');
    const n = walk.plan ? nextPlanIndex(walk) : null;
    stepStart(walk, last.endAt, n != null ? { listStep: n + 1 } : {});
  }
  return walk;
}

// Take back the last tap: a running step goes back to waiting; otherwise the last ended step
// runs again (its name is dropped with it).
export function undoLast(walk) {
  const pauses = walk.pauses || [];
  // A pause or a coming back is a tap like any other: it can be taken back while it is the last tap.
  if (walk.last === 'pause' && openPause(walk)) { pauses.pop(); walk.last = null; return 'pause'; }
  if (walk.last === 'resume' && pauses.length && pauses[pauses.length - 1].endAt) { delete pauses[pauses.length - 1].endAt; walk.last = null; return 'resume'; }
  if (openPause(walk)) throw new Error('The walk is paused. Say you are back first.');
  if (walk.last === 'skip' && walk.skipped?.length) { walk.skipped.pop(); walk.last = null; return 'skip'; }
  // "Time unsure" (#124 item 4) taken back: the step's mark is as it was before that tap.
  if (walk.last === 'unsure' && walk.unsureTap && walk.steps[walk.unsureTap.i]) {
    const { i, was } = walk.unsureTap; if (was) walk.steps[i].unsure = true; else delete walk.steps[i].unsure;
    delete walk.unsureTap; walk.last = null; return 'unsure';
  }
  delete walk.unsureTap;
  // A note made during a wait is a tap like any other (#219).
  if (walk.last === 'note' && walk.waitNotes?.length) { walk.waitNotes.pop(); if (!walk.waitNotes.length) delete walk.waitNotes; walk.last = null; return 'note'; }
  // The newest "did not happen" still standing, when every tap made after it has been taken back
  // (nothing runs and no step has ended since): it is the last tap now (#158 point 2).
  const skipTap = !walk.current && walk.skipped?.length && (walk.skipTaps || []).filter((t) => walk.skipped.includes(t.i)).pop();
  if (skipTap && skipTap.i === walk.skipped[walk.skipped.length - 1] && skipTap.steps === walk.steps.length) { walk.skipped.pop(); walk.last = null; return 'skip'; }
  walk.last = null;
  // A step that carried on after an interruption goes back to being interrupted: its earlier part is kept.
  if (walk.current?.gaps?.length) {
    const c = walk.current; const gaps = c.gaps.slice(0, -1); const g = c.gaps[c.gaps.length - 1];
    walk.steps.push({ startAt: c.startAt, endAt: g.startAt, name: c.name || null, role: c.role || null, msg: !!c.msg,
      ...(c.planIndex != null ? { planIndex: c.planIndex } : {}), interrupted: true, ...(gaps.length ? { gaps } : {}), ...sourced(c), ...carried(c) });
    // On a repeat walk the list step keeps its list name.
    const p = walk.plan && c.planIndex != null ? walk.plan[c.planIndex] : null;
    if (p) Object.assign(walk.steps[walk.steps.length - 1], { name: p.name, role: p.role, msg: !!p.msg });
    walk.current = null;
    return 'step-resume';
  }
  // A start taken back: the notes made in the wait before it belong to that wait again (#219).
  // So does a reason given during that wait (#463): the step it went to is taken back with it.
  const backToWait = (s) => { if (!(s.gaps || []).length) { if (s.waitNotes?.length) walk.waitNotes = s.waitNotes; if (s.waitReason) walk.waitReason = s.waitReason; } };
  if (walk.current) { if (walk.current.wasSkipped) walk.skipped.push(walk.current.planIndex); backToWait(walk.current); walk.current = null; return 'step-start'; }
  const last = walk.steps.pop();
  if (!last) throw new Error('There is nothing to undo.');
  // A moment was one tap: taking it back leaves nothing running.
  if (last.moment) { if (last.wasSkipped) walk.skipped.push(last.planIndex); backToWait(last); return 'step-start'; }
  // A step that carried on was named at its interruption, before this "Step done": that name stays (#177 item 5).
  const kept = last.gaps?.length || last.atStart ? { ...(last.name ? { name: last.name } : {}), ...(last.role ? { role: last.role } : {}), ...(last.msg ? { msg: true } : {}) } : {};
  // The stop being taken back was never a stop: an answer given for it goes with it (#190 point 1).
  if (last.interrupted && last.stopReason && (last.stopOf || 0) === (last.gaps || []).length) dropStopReason(last);
  // "Typed" goes with the name: a name dropped here was the typed one (#190 point 3).
  if (!kept.name) delete last.typed;
  // So do "after the visit" and "done again" on a step that is not a list step: both were read from
  // the name (or said about it), and a step with no name is an ordinary step of the visit (#211 item 1).
  if (!kept.name && last.planIndex == null) { delete last.afterVisit; delete last.again; }
  walk.current = { startAt: last.startAt, ...(last.planIndex != null ? { planIndex: last.planIndex } : {}), ...(last.gaps?.length ? { gaps: last.gaps } : {}), ...kept, ...(kept.name ? sourced(last) : {}), ...carried(last) };
  return 'step-done';
}

// The measured steps, recomputed from the stored tap times.
// Time that fell inside a pause is taken out of the wait or the step it fell in and kept beside
// it as "not seen" (waitNotSeenSec, workNotSeenSec), so nothing is counted that nobody watched.
// A step of the visit waits from the end of the visit step before it; a step after the visit waits
// from the end of the visit's last step before it, on its own clock (see "after the visit" above).
export function walkSteps(walk) {
  const apart = keepsApart(walk);
  let visitEnd = walk.startedAt;
  return walk.steps.map((s, i) => {
    const after = apart && !!s.afterVisit;
    // A walk that begins with a moment (the patient arrived) starts its clock there: no wait before it (#199).
    const from = i === 0 && s.moment ? s.startAt : apart ? visitEnd : i === 0 ? walk.startedAt : walk.steps[i - 1].endAt;
    if (!after) visitEnd = s.endAt;
    const waitNotSeenSec = Math.min(secs(walk, from, s.startAt), pausedWhole(walk, from, s.startAt));
    const workNotSeenSec = Math.min(secs(walk, s.startAt, s.endAt), pausedWhole(walk, s.startAt, s.endAt));
    // The time the step stood still between an interruption and carrying on, less any of it not
    // seen: waiting, inside this step. It is part of waitSec and not of workSec, so the parts add up.
    const stood = (s.gaps || []).reduce((n, g) => n + Math.max(0, secs(walk, g.startAt, g.endAt) - pausedWhole(walk, g.startAt, g.endAt)), 0);
    const interruptedWaitSec = Math.min(stood, secs(walk, s.startAt, s.endAt) - workNotSeenSec);
    const interruptions = (s.gaps || []).length + (s.interrupted ? 1 : 0);
    return {
      name: s.name || `Step ${i + 1}`, role: s.role || ROLE_NOT_SET, msg: !!s.msg, interrupted: !!s.interrupted, ...(s.planIndex != null ? { planIndex: s.planIndex } : {}),
      waitSec: secs(walk, from, s.startAt) - waitNotSeenSec + interruptedWaitSec, workSec: secs(walk, s.startAt, s.endAt) - workNotSeenSec - interruptedWaitSec,
      ...(waitNotSeenSec ? { waitNotSeenSec } : {}), ...(workNotSeenSec ? { workNotSeenSec } : {}),
      ...(interruptedWaitSec ? { interruptedWaitSec } : {}), ...(interruptions ? { interruptions } : {}),
      ...(s.waitReason ? { waitReason: s.waitReason } : {}), ...(stopReasonOf(s) ? { stopReason: s.stopReason } : {}), ...(s.typed ? { typed: true } : {}),
      ...(s.nameFrom ? { nameFrom: s.nameFrom } : {}), ...(s.roleFrom ? { roleFrom: s.roleFrom } : {}), ...(s.again ? { again: true } : {}), ...(after ? { afterVisit: true } : {}),
      ...(s.moment ? { moment: true } : {}), ...(s.listN != null ? { listN: s.listN } : {}),
      // Marked "only a call, message or form" by the person, and not a step from a list: read as
      // inside the wait when the longest wait is picked (#219 point 2; wholeWaits below).
      ...(s.msg && !s.moment && s.planIndex == null && s.listN == null ? { inWait: true } : {}),
      // How many times something was noted during the wait before this step (#219): a count, never words.
      // And how far into that wait each note was made, in whole seconds from its start (#223 item 1):
      // offsets only, never a clock time; never added up across waits or walks.
      ...(s.waitNotes?.length ? { notedInWait: s.waitNotes.length, notedAtSec: s.waitNotes.map((t) => secs(walk, from, t)) } : {}),
      // The person walking said the step's taps may be off (#124 item 4). The times are as tapped.
      ...(s.unsure ? { unsure: true } : {}),
      // What its hands-on time was for, as the person walking marked it (#331; core/walk-hands-on.js). Absent: not recorded.
      ...(s.handsOn ? { handsOn: s.handsOn } : {}),
    };
  });
}

// elapsedSec is the whole walk, start to finish, with any time not seen inside it.
// notSeenSec is the paused time inside the steps and waits recorded so far.
// Steps after the visit are counted in steps and kept in afterVisit ({ steps, waitSec, workSec });
// they are in no other figure, and start to finish ends at the visit's last step.
export function walkTotals(walk, now = null) {
  const all = walkSteps(walk);
  const steps = all.filter((s) => !s.afterVisit); const later = all.filter((s) => s.afterVisit);
  const workSec = steps.reduce((n, s) => n + s.workSec, 0); const waitSec = steps.reduce((n, s) => n + s.waitSec, 0);
  const notSeenSec = steps.reduce((n, s) => n + (s.waitNotSeenSec || 0) + (s.workNotSeenSec || 0), 0);
  const from = visitStartAt(walk);
  // Getting ready is in no figure, and after the patient left the clock stands at the visit's end (#213 point 2).
  const end = walkReady(walk) ? from : walk.finishedAt || (walkAllDone(walk) ? null : now) || visitEndAt(walk) || walk.startedAt;
  const interruptions = steps.reduce((n, s) => n + (s.interruptions || 0), 0);
  return { steps: all.length, workSec, waitSec, notSeenSec, elapsedSec: secs(walk, from, end), ...(interruptions ? { interruptions } : {}),
    ...(later.length ? { afterVisit: { steps: later.length, waitSec: later.reduce((n, s) => n + s.waitSec, 0), workSec: later.reduce((n, s) => n + s.workSec, 0) } } : {}) };
}

// Share of the observed time that was waiting, as a whole percentage: waiting / (waiting + hands-on).
// Time not seen is in neither part. Null when nothing was observed.
export const waitShareOf = (waitSec, workSec) => percentOf(waitSec, waitSec + workSec);

// A first walk on a department's list (#467 item 6, #293): the list steps not tapped before the last
// one tapped, each with the id it gets on the map (after the walk's own steps). Not timed, never "did
// not happen": a missed tap is not a step that did not happen. One after the last tapped was not reached.
function firstWalkGaps(walk, mapId) {
  const list = walkList(walk);
  if (!list || !walk.steps.some((s) => s.listN != null)) return [];
  const names = list.map((p) => p.name); const places = walk.steps.map((s) => listPlace(names, s));
  const top = Math.max(-1, ...places.filter((x) => x >= 0 && !list[x].later));
  return list.filter((p, i) => !p.later && i < top && !places.includes(i)).map((p, j) => ({ p, i: p.n - 1, id: `${mapId}-s${walk.steps.length + j + 1}`, places }));
}
// The steps of the map a finished walk becomes. Minutes are rounded for the map's own fields;
// the seconds stay beside them and are what the screen and the totals use. A first walk's list step
// not tapped (firstWalkGaps) sits in its list place with no time: right after the list step before it.
export function mapStepsFromWalk(walk, mapId) {
  const steps = mapStepsOfWalk(walk, mapId); const gaps = firstWalkGaps(walk, mapId);
  const placeOf = new Map(gaps.length ? steps.map((s, n) => [s.id, gaps[0].places[n]]) : []);
  for (const { p, i, id } of gaps) {
    const k = steps.reduce((last, s, n) => (placeOf.get(s.id) >= 0 && placeOf.get(s.id) < i ? n : last), -1);
    steps.splice(k + 1, 0, { id, name: p.name, role: p.role || ROLE_NOT_SET, wait: 0, work: 0, msg: false, par: false, ...(p.moment ? { moment: true } : {}) });
    placeOf.set(id, i);
  }
  return steps;
}
function mapStepsOfWalk(walk, mapId) {
  const taps = tapOffsets(walk);
  return walkSteps(walk).map((s, i) => ({
    id: `${mapId}-s${i + 1}`, name: s.name, role: s.role, wait: Math.round(s.waitSec / 60), work: Math.round(s.workSec / 60),
    waitSec: s.waitSec, workSec: s.workSec, msg: s.msg, par: false, ...(s.interrupted ? { interrupted: true } : {}),
    ...(s.waitNotSeenSec ? { waitNotSeenSec: s.waitNotSeenSec } : {}), ...(s.workNotSeenSec ? { workNotSeenSec: s.workNotSeenSec } : {}),
    ...(s.interruptedWaitSec ? { interruptedWaitSec: s.interruptedWaitSec } : {}), ...(s.interruptions ? { interruptions: s.interruptions } : {}),
    ...(s.waitReason ? { waitReason: s.waitReason } : {}), ...(s.stopReason ? { stopReason: s.stopReason } : {}), ...(s.typed ? { typed: true } : {}),
    ...(s.nameFrom ? { nameFrom: s.nameFrom } : {}), ...(s.roleFrom ? { roleFrom: s.roleFrom } : {}), ...(s.again ? { again: true } : {}), ...(s.afterVisit ? { afterVisit: true } : {}), ...(s.moment ? { moment: true } : {}),
    ...(s.notedInWait ? { notedInWait: s.notedInWait } : {}), ...(s.inWait ? { inWait: true } : {}), ...(s.handsOn ? { handsOn: s.handsOn } : {}),
    ...tapsOf(s, taps[i]),
  }));
}
// Where a step's taps fell (#124 item 5): its start and end in whole seconds from the visit's start
// (the record's startedAt). Offsets only: a record keeps no clock time beyond the walk's start and end.
function tapOffsets(walk) {
  // On the walk's one stopwatch (offSec), so a step's end less its start is what the step's own times add up to.
  const from = offSec(walk, visitStartAt(walk));
  const off = (t) => offSec(walk, t) - from;
  return walk.steps.map((s) => ({ startSec: off(s.startAt), endSec: off(s.endAt) }));
}
// The fields a record or a map step keeps from a step for #124 items 4 and 5 and #223 item 1, each
// only when there is something to keep, so a walk without them reads as before (additive: no version mark, #226).
const tapsOf = (s, t) => ({ ...(t ? t : {}), ...(s.notedAtSec?.length ? { notedAtSec: s.notedAtSec } : {}), ...(s.unsure ? { unsure: true } : {}) });

// A map's steps with times in seconds: measured seconds where a walk gave them, otherwise the
// step's minutes. A step whose minutes were changed by hand no longer carries seconds.
export const stepsInSeconds = (list) => list.map((s) => ({ ...s, wait: s.waitSec ?? (+s.wait || 0) * 60, work: s.workSec ?? (+s.work || 0) * 60 }));

// After any change to a map: a step whose minutes no longer match its measured seconds was
// changed by hand, so the seconds are dropped and the step is marked as edited.
export function dropStaleSeconds(list) {
  for (const s of list) {
    // Where the taps fell and when the notes were made go with the seconds they came from (#124 item 5, #223 item 1).
    if (s.waitSec != null && Math.round(s.waitSec / 60) !== s.wait) { delete s.waitSec; delete s.interruptedWaitSec; delete s.notedAtSec; delete s.startSec; delete s.endSec; s.edited = true; }
    if (s.workSec != null && Math.round(s.workSec / 60) !== s.work) { delete s.workSec; delete s.startSec; delete s.endSec; s.edited = true; }
  }
  return list;
}

export function fmtSeconds(sec) {
  sec = Math.max(0, Math.round(+sec || 0));
  if (sec < 60) return `${sec} s`;
  const m = Math.floor(sec / 60); const s = sec % 60;
  if (m < 60) return s ? `${m} min ${s} s` : `${m} min`;
  const h = Math.floor(m / 60); const r = m % 60;
  return `${h} h${r ? ` ${r < 10 ? '0' : ''}${r}` : ''}`;
}

// A clock for the walk screen: 0:07, 12:40, 1:02:05.
// How far this phone's clock is from the clock that answered (#499). Only a real difference counts,
// to the whole second: on one phone the two clocks are the same, and the time the answer took to come
// back (a slow phone, the storage check) used to make the timer lag the core's own stamps, so a wait
// of 100 s read 1:39 after a paused reload. A site server's clock that is out by seconds is kept.
export function clockOffsetMs(beforeMs, afterMs, coreIso) {
  const at = Date.parse(coreIso);
  if (!Number.isFinite(at)) return 0;
  const diff = (beforeMs + afterMs) / 2 - at;
  return Math.abs(diff) <= Math.max(1000, (afterMs - beforeMs) / 2 + 500) ? 0 : Math.round(diff / 1000) * 1000;
}

// A clock reading, "m:ss" or "h:mm:ss" (in core/durations.js since the cold-start gate, so the walk
// ribbon on every first screen reads it without this file).
export { fmtClock } from './durations.js';

// The longest wait or waits on a walked map: every step whose wait equals the longest, when
// that is at or above the floor. An empty list when no wait reaches the floor.
// Left out: a wait marked planned or required (it is needed, so it is not the question to ask).
// A wait that was partly not seen is compared by its seen part, which is the least it can have
// been, and is then named as "at least" that long: a shorter wait is never named over it.
export const waitCanBeNamed = (x) => !x.plannedWait && !x.afterVisit;
// How a named wait reads: "27 min", or "at least 27 min" with the part not seen beside it.
// One step's time by the one rounding rule (core/durations.js stepTime, #329).
export const waitWords = (x) => (x.waitNotSeenSec ? `at least ${stepTime(x.wait, { floor: true })}` : stepTime(x.wait));
export const notSeenWords = (x) => (x.waitNotSeenSec ? ` (${stepTime(x.waitNotSeenSec)} more of it not seen)` : '');
// A wait that includes time the step itself stood still (interrupted, then carried on): where it was, and how much.
// An information-only step with no visit step after it (#246 point 1) is never named by itself: "after
// <the step before>" (afterOf, from wholeWaits; its name, or the list's name for its stepId).
export const waitPlace = (x) => (x.afterOf?.name ? `after “${x.afterOf.name}”` : x.interruptedWaitSec ? `at “${x.name}”` : `before “${x.name}”`);
export const interruptedWords = (x) => (x.interruptedWaitSec ? ` (${stepTime(x.interruptedWaitSec)} of it while the step was interrupted)` : '');
// The wait before a step, without the time the step itself stood still after an interruption. That
// time is still waiting, and stays in the step's and the walk's waiting totals; it is only never
// ranked or named as "the wait before" the step (#180 point 2). x.wait or x.waitSec, in seconds.
export const waitBeforeOf = (x) => Math.max(0, (x.wait ?? x.waitSec ?? 0) - (x.interruptedWaitSec || 0));
// Waits read whole, for picking the longest wait only (#219 point 2; the definition is at the top
// of this file). steps: one walk's steps in the order they happened, times in seconds (wait and
// work, or waitSec and workSec). isInfo(s): the step is information only and inside a wait.
// isLater(s): the step is after the visit. Each run of information-only steps is taken out and its
// time (the wait before each, and each one's own length) is added to the wait before the next
// step, which then says infoInWait (how many), infoSec (their own length together) and ownWaitSec
// (its wait before the step as timed). Never across the line to the steps after the visit; a run
// with no visit step after it stays as it was timed, each step of it a copy that says afterOf
// ({ stepId, name } of the visit step before the run, #246 point 1), so it is named "after" that
// step, never by itself. The steps handed in are not changed.
// A step whose own wait a person marked planned or required is never read as inside a wait (#246
// point 2): that wait is left out of the longest wait, and the mark covers that wait only.
export const isInfoInWait = (s) => !!s.inWait && s.msg !== false && !s.plannedWait;
export function wholeWaits(steps, isInfo = isInfoInWait, isLater = (s) => !!s.afterVisit) {
  const out = []; let held = []; let prev = null;
  const lenOf = (x, k) => x[k] ?? x[`${k}Sec`] ?? 0;
  const left = () => (prev ? held.map((x) => ({ ...x, afterOf: { stepId: prev.stepId ?? null, name: prev.name } })) : held);
  for (const s of steps) {
    if (isLater(s)) { out.push(...left(), s); held = []; continue; }
    if (isInfo(s)) { held.push(s); continue; }
    prev = s;
    if (!held.length) { out.push(s); continue; }
    const infoSec = held.reduce((n, x) => n + lenOf(x, 'work'), 0);
    const add = infoSec + held.reduce((n, x) => n + lenOf(x, 'wait'), 0);
    const notSeen = held.reduce((n, x) => n + (x.waitNotSeenSec || 0) + (x.workNotSeenSec || 0), 0);
    const noted = held.reduce((n, x) => n + (x.notedInWait || 0), 0);
    // When each note was made is said only for a wait timed whole (#223 item 1): the parts of a wait read
    // whole began at different taps, so their offsets are not into one wait. The count is kept.
    const { notedAtSec: _at, ...own } = s;
    out.push({ ...own, ...(s.wait != null ? { wait: s.wait + add } : {}), ...(s.waitSec != null ? { waitSec: s.waitSec + add } : {}),
      ownWaitSec: waitBeforeOf(s), infoInWait: held.length, infoSec,
      ...(notSeen ? { waitNotSeenSec: (s.waitNotSeenSec || 0) + notSeen } : {}), ...(noted ? { notedInWait: (s.notedInWait || 0) + noted } : {}) });
    held = [];
  }
  out.push(...left());
  return out;
}
// { after: name } of a wait named "after" the step before it (#246 point 1), the name from the list where it has a stepId.
export const afterName = (s, nameOf = () => undefined) => { const a = s.afterOf; const n = a && ((a.stepId && nameOf(a.stepId)) || a.name); return n ? { after: n } : {}; };
// Beside a wait that was read whole: " (includes a 20 s call, message or form)"; two or more:
// " (includes 2 calls, messages or forms, 45 s)". The length is the steps' own, so the rows add up to the wait.
export const infoWords = (x) => (x?.infoInWait > 0 ? (x.infoInWait === 1 ? ` (includes a ${stepTime(x.infoSec || 0)} call, message or form)` : ` (includes ${x.infoInWait} calls, messages or forms, ${stepTime(x.infoSec || 0)})`) : '');
// Each step returned is a copy whose wait is the wait before it; stoodSec is what it stood still.
export function longestWaits(stepsSec) {
  const open = stepsSec.filter(waitCanBeNamed).map((x) => (x.interruptedWaitSec ? { ...x, wait: waitBeforeOf(x), stoodSec: x.interruptedWaitSec, interruptedWaitSec: 0 } : x));
  const max = Math.max(0, ...open.map((x) => x.wait || 0));
  return max >= MIN_LONGEST_WAIT_SEC ? open.filter((x) => x.wait === max) : [];
}

// What the guide says about a walked map. One walk is one observation, so nothing here offers
// to change a time: it asks what the longest wait was waiting for, and to walk again.
export const WALK_BASIS = {
  longestWait: `Example setting, not a standard: waits under ${MIN_LONGEST_WAIT_SEC} seconds are not named, so the gap between two taps is not read as a wait.`,
  unnamed: 'Local definition: a step needs a name and a role to be read on a map.',
  limits: 'Method: a process walk in the manner of lean value stream mapping (Rother and Shook, Learning to See). One walk is one observation.',
  clock: 'Local definition: a tap stamped earlier than the tap before it (a step tap, Pause walk or I am back) means the device clock was set back.',
  planned: 'Local definition: a planned or required wait is one a person marked as needed by the process itself. It counts as waiting and is left out of the longest wait. Ospeli keeps no list of such waits.',
  afterVisit: 'Local definition: a step that happens after the patient or item has left is timed from the end of the visit\'s last step and is in none of the visit\'s figures.',
  interrupted: 'Local definition, in the manner of value stream mapping practice (not a standard): a step that was interrupted and carried on is one step. The time it stood still counts as waiting, inside that step, and the step says how many times it was interrupted. It is not part of the wait before the step, so it is never named as the longest wait.',
  infoInWait: 'Local definition, in the manner of value stream mapping (not a standard): a step the person walking added and marked as only a call, message or form is read as inside the wait when the longest wait is picked, because the patient or item did not move. Its own row and every total stay as timed.',
  pace: `Example setting, not a standard: a longest wait of ${PACE_CHECK_MIN_SEC / 60} minutes or more that is at least ${PACE_CHECK_TIMES} times the rest of the walk carries a note to check the phone's time. Its time is kept as tapped.`,
  notSeen: 'Local definition: time between Pause walk and I am back is not seen. It is neither waiting nor hands-on. A wait that was partly not seen is compared by the part that was seen and named as "at least" that long.',
};
// True when the walk's longest wait is far longer than everything else on the walk put together
// (#102): the one sign left of a clock set forward. A note only; nothing is changed or left out.
export function waitBeyondPace(list) {
  const inSec = stepsInSeconds(list).filter((x) => !x.afterVisit);
  const top = longestWaits(wholeWaits(inSec))[0];
  if (!top || top.wait < PACE_CHECK_MIN_SEC) return false;
  const all = inSec.reduce((n, x) => n + x.wait + x.work + (x.waitNotSeenSec || 0) + (x.workNotSeenSec || 0), 0);
  return top.wait >= PACE_CHECK_TIMES * (all - top.wait);
}
export const PACE_CHECK_WORDS = 'Check the phone\'s time: this wait is far longer than the rest of the walk. A clock set forward during a wait reads as a long wait, and the taps cannot tell the two apart. If the phone\'s time was right, the wait is real.';
// The repeat walk's button in the guide's advice, in the department's word (#182 item 5: never "Walk it again").
const walkNextWords = (department) => `walk the next ${WALK_VOCAB[department]?.thing || 'patient'}`;
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export function suggestWalk(list, { clockMoved: moved = false, department = null } = {}) {
  const out = [];
  const inSec = stepsInSeconds(list);
  const top = longestWaits(wholeWaits(inSec));
  const left = inSec.some((x) => !waitCanBeNamed(x));
  const stoodAny = inSec.some((x) => x.interruptedWaitSec);
  if (moved) {
    // Times from a clock that was set back cannot be ranked: name no longest wait.
    out.push({ id: 'walk-clock', kind: 'ask', title: 'The phone\'s clock changed during this walk',
      text: `The times on this map may be wrong. Your steps are kept. ${capital(walkNextWords(department))} to get times you can use. A clock that jumps forward cannot be detected, so check the phone's time before a walk.`,
      why: 'One tap was stamped earlier than the tap before it.', basis: WALK_BASIS.clock });
  } else if (top.length) {
    const pace = waitBeyondPace(list);
    out.push({ id: `walk-wait-${top[0].id}`, kind: 'ask', stepId: top[0].id, ...(pace ? { checkClock: true } : {}),
      title: top.length === 1 ? `Longest wait on this walk: ${waitWords(top[0])} ${waitPlace(top[0])}${notSeenWords(top[0])}${infoWords(top[0])}`
        : `Longest wait on this walk, tied: ${tiedWords(top.map((x) => ({ time: waitWords(x), place: waitPlace(x), rest: `${notSeenWords(x)}${infoWords(x)}`, plain: !x.waitNotSeenSec })))}`,
      text: `${pace ? `${PACE_CHECK_WORDS} ` : ''}Ask what it was waiting for: a person, information, a room, equipment or supplies, transport, a decision, or a queue. A wait belongs to the process, not to the role that comes next. Then ${walkNextWords(department)} on another day or at another time before changing anything.`,
      why: `Calculated from the tap times of this one walk.${left ? ' Waits marked planned or required are left out.' : ''}${stoodAny ? ' Time a step stood still after an interruption is not part of the wait before it.' : ''}${top.some((x) => x.waitNotSeenSec) ? ' Part of this wait was not seen, so it was at least this long.' : ''}${top.some((x) => x.infoInWait) ? ' A step marked as only a call, message or form is read as part of the wait it happened in; its own row and the totals are unchanged.' : ''}`, basis: `${top.some((x) => x.infoInWait) ? `${WALK_BASIS.longestWait} ${WALK_BASIS.infoInWait}` : WALK_BASIS.longestWait}${pace ? ` ${WALK_BASIS.pace}` : ''}` });
  }
  const planned = inSec.filter((x) => x.plannedWait);
  if (planned.length) {
    out.push({ id: 'walk-planned', kind: 'ask', title: `${planned.length} ${planned.length === 1 ? 'wait is' : 'waits are'} marked planned or required: ${stepTime(planned.reduce((n, x) => n + (x.wait || 0), 0))}`,
      text: `These still count as waiting and are left out of the longest wait. ${PLANNED_WAIT_RULE}`,
      why: 'A person marked them on this map. Ospeli does not judge which waits are needed.', basis: WALK_BASIS.planned });
  }
  const notSeen = inSec.reduce((n, x) => n + (x.waitNotSeenSec || 0) + (x.workNotSeenSec || 0), 0);
  if (notSeen) {
    out.push({ id: 'walk-not-seen', kind: 'ask', title: `${stepTime(notSeen)} of this walk was not seen`,
      text: 'The walk was paused while the person walking stepped out. That time is inside start to finish, and is counted as neither waiting nor hands-on.',
      why: 'Calculated from the Pause walk and I am back taps.', basis: WALK_BASIS.notSeen });
  }
  const stops = list.reduce((n, x) => n + (x.interruptions || 0), 0);
  if (stops) {
    const stood = list.reduce((n, x) => n + (x.interruptedWaitSec || 0), 0);
    out.push({ id: 'walk-interrupted', kind: 'ask', title: `${stops} ${stops === 1 ? 'interruption' : 'interruptions'} on this walk${stood ? `: ${stepTime(stood)} stood still` : ''}`,
      text: 'Ask what stopped the work each time: a call, a missing item, another patient, equipment, or a person who was needed elsewhere. Time a step stood still counts as waiting.',
      why: 'Counted from the “Step held up” taps of this one walk.', basis: WALK_BASIS.interrupted });
  }
  const unnamed = list.filter((s) => s.role === ROLE_NOT_SET || /^Step \d+$/.test(s.name));
  if (unnamed.length) {
    out.push({ id: 'walk-unnamed', kind: 'ask', title: `${unnamed.length} step${unnamed.length > 1 ? 's have' : ' has'} no name or role yet`,
      text: 'Tap the step and say what happened and which role did it, while you still remember.', why: 'Steps saved with “Name it later”.', basis: WALK_BASIS.unnamed });
  }
  out.push({ id: 'walk-limits', kind: 'ask', title: 'What one walk can and cannot show',
    text: 'This is what happened once. People may work differently when someone is watching, and work that ran at the same time as another step is not recorded. Tell staff what you are doing: the steps are timed, not the people.',
    why: 'A single observation is not a measurement of the process.', basis: WALK_BASIS.limits });
  return out;
}

// Short lists to tap while walking, so nothing has to be typed. Example settings, not a
// standard: a site's own words come from the steps and roles it has already used.
export const WALK_STEP_CHIPS = ['Checked in at reception', 'Seen by a nurse', 'Seen by a doctor', 'Test or scan done', 'Medicines collected', 'Next visit booked'];
export const WALK_ROLE_CHIPS = ['Reception', 'Nurse', 'Doctor', 'Pharmacy', 'Laboratory', 'Imaging'];

// Step and role words by department (walk-first week, founder 22 Nov 2026; the department is the
// one chosen in the app's department chip). Every set is an example setting a site can change,
// not a standard: plain words that read the same in any health system, operations only.
//   steps: in the usual order of one visit (or one item), each with the role that usually does it
//     (an example: it comes with the step and is kept as "from the list", not confirmed by the
//     person, until they choose a role themselves; null where no role is usual);
//   later: a step that happens after the patient or item has left, so it is never offered as "next";
//   titles: examples for "What are you walking?";
//   moments (#199 point 1; emergency since 29 Nov 2026, outpatients, pharmacy and laboratory since
//     1 Dec 2026, imaging since 2 Dec 2026; the Domain lead's list): the step that
//     starts the clock is one tap (the patient arrived, the prescription was handed in, the sample
//     was taken), and so is leaving and a hand-off that has no length of its own. A moment the
//     staff do not do carries no role. "Handed over" in the pharmacy stays a timed step: talking the
//     medicines through at the counter takes time. Sample to result is "taken to released", not a
//     turnaround time: sites start that clock at different points;
//   thing: what the walk follows, in one word, for the question about a wait;
//   ready: the line shown before the first tap; taps: the main button's words for a moment.
// The ids are the app's department ids (modules/departments.js); a unit test keeps the two in step.
export const WALK_VOCAB = {
  // Imaging (#199 point 1, 2 Dec 2026): "Arrived" starts the clock and "Left" ends the visit, one tap each.
  imaging: { follows: 'one patient visit', thing: 'patient', ready: 'Tap when the patient arrives.', taps: { Arrived: 'Patient arrived', Left: 'Patient left' },
    steps: [['Arrived', 'Patient', 'moment'], ['Registered', 'Reception'], ['Safety questions', 'Imaging staff'], ['Changed into gown', 'Patient'], ['Cannula or prep', 'Radiology nurse'], ['Scan', 'Imaging staff'], ['Recovery', 'Radiology nurse'], ['Left', 'Patient', 'moment']],
    later: [['Report signed', 'Radiologist']],
    roles: ['Reception', 'Imaging staff', 'Radiology nurse', 'Transport assistant', 'Radiologist', 'Patient'],
    titles: ['Outpatient CT', 'Outpatient MRI', 'Walk-in X-ray', 'Inpatient ultrasound'] },
  outpatients: { follows: 'one patient visit',
    steps: [['Arrived', null, 'moment'], ['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor'], ['Test or scan done', null], ['Medicines collected', 'Pharmacy'], ['Next visit booked', 'Reception'], ['Left', null, 'moment']],
    thing: 'patient', ready: 'Tap when the patient arrives.', taps: { Arrived: 'Patient arrived', Left: 'Patient left' },
    later: [], roles: WALK_ROLE_CHIPS, titles: ['Morning clinic visit', 'Follow-up visit'] },
  // Emergency department (#200; Domain lead 29 Nov 2026): a walk-in list and, under lists, one for an
  // arrival by ambulance, chosen by the walk's title when it starts. Step and role names only.
  emergency: { follows: 'one patient visit', thing: 'patient', ready: 'Tap when the patient arrives.',
    steps: [['Arrived', 'Patient', 'moment'], ['Booked in', 'Reception'], ['Triage', 'Nurse'], ['Seen by a clinician', 'Doctor'], ['Test or scan', 'Imaging staff'], ['Results looked at', 'Doctor'], ['Treatment and advice', 'Nurse'], ['Left department', 'Patient', 'moment']],
    // Six roles to a list, so the row of role words stays short; any other role is typed once and is then offered first.
    later: [], roles: ['Reception', 'Nurse', 'Nurse practitioner', 'Doctor', 'Imaging staff', 'Patient'], titles: ['Walk-in visit', 'Arrival by ambulance'],
    lists: { ambulance: { title: 'Arrival by ambulance', roles: ['Reception', 'Nurse', 'Doctor', 'Ambulance crew', 'Laboratory', 'Patient'],
      steps: [['Arrived by ambulance', 'Patient', 'moment'], ['Handover from ambulance crew', 'Nurse'], ['Booked in', 'Reception'], ['Assessed by a nurse', 'Nurse'], ['Seen by a clinician', 'Doctor'], ['Tests taken', 'Nurse'], ['Results back', null, 'moment'], ['Decision made', 'Doctor'], ['Left department', 'Patient', 'moment']] } } },
  pharmacy: { follows: 'one prescription',
    thing: 'prescription', ready: 'Tap when the prescription is handed in.', taps: { 'Handed in': 'Prescription handed in' },
    steps: [['Handed in', null, 'moment'], ['Entered', 'Counter staff'], ['Picked', 'Pharmacy assistant'], ['Labelled', 'Pharmacy technician'], ['Final check', 'Pharmacist'], ['Handed over', 'Counter staff']],
    later: [], roles: ['Counter staff', 'Pharmacy assistant', 'Pharmacy technician', 'Pharmacist', 'Patient'], titles: ['Outpatient prescription', 'Medicines to take home'],
    // Medicines to take home when a patient leaves a ward (ospeli/ospeli#220; Domain lead 3 Dec 2026), chosen
    // by the walk's title like the emergency department's second list. An example setting a site can change,
    // not a standard: no published definition of these stages was found (ospeli/ospeli docs/EVIDENCE.md, A6).
    // Step and role names only: "Screened" is timed, and what was looked at is never recorded.
    //   "Handed in" starts the clock when the pharmacy receives the prescription, not when it was written.
    //   "Dispensed" is one step (picked and labelled, in either order); a site can split it.
    //   "Ready for the ward" is one tap, a moment: nobody works on the prescription after it, so the time
    //     until "Collected" counts as waiting, never as hands-on. Handed in to Ready is the pharmacy's
    //     time; Ready to Collected is the wait for the ward. The walk shows them apart.
    //   It carries the role of the final check before it (the person who releases it), so the map does not
    //     show a role nobody chose as missing; a moment has no hands-on time for that role to gain.
    lists: { takeHome: { title: 'Medicines to take home', roles: ['Ward staff', 'Transport assistant', 'Pharmacy assistant', 'Pharmacy technician', 'Pharmacist', 'Counter staff'],
      taps: { Collected: 'Collected by the ward' },
      steps: [['Handed in', 'Ward staff', 'moment'], ['Screened', 'Pharmacist'], ['Dispensed', 'Pharmacy technician'], ['Final check', 'Pharmacist'], ['Ready for the ward', 'Pharmacist', 'moment'], ['Collected', 'Ward staff', 'moment']] } } },
  laboratory: { follows: 'one sample', thing: 'sample', ready: 'Tap when the sample is taken.',
    steps: [['Sample taken', 'Sample taker', 'moment'], ['Labelled', 'Sample taker'], ['Sent', 'Transport assistant'], ['Received in lab', 'Lab reception', 'moment'], ['Booked in', 'Lab reception'], ['Prepared', 'Lab assistant'], ['Analysed', 'Lab scientist'], ['Result checked', 'Lab scientist'], ['Result released', 'Lab scientist', 'moment']],
    later: [], roles: ['Sample taker', 'Transport assistant', 'Lab reception', 'Lab assistant', 'Lab scientist'], titles: ['Routine sample from a clinic', 'Urgent sample'] },
  // Day surgery and operating rooms (ospeli/ospeli#429; design audit 7 Dec 2026): one day-case visit,
  // from arriving to going home. Where the patient is, never what is done to them: no procedure,
  // check or medicine is named. "Arrived at reception" starts the clock and "Went home" ends the
  // visit, one tap each. "Waiting in the day-ward lounge" is a moment too, so the time sat there until
  // the walk to the operating room is counted as waiting, never as anyone's hands-on time.
  // "Operating-room team" is one role on purpose: the step is timed, never a profession inside it.
  'day-surgery': { follows: 'one patient visit', thing: 'patient', ready: 'Tap when the patient arrives.',
    taps: { 'Arrived at reception': 'Patient arrived', 'Waiting in the day-ward lounge': 'Patient in the lounge', 'Went home': 'Patient went home' },
    steps: [['Arrived at reception', 'Patient', 'moment'], ['Admission checks', 'Day-ward nurse'], ['Waiting in the day-ward lounge', 'Patient', 'moment'], ['Walked to the operating room', 'Transport assistant'], ['In the operating room', 'Operating-room team'], ['Recovery', 'Recovery nurse'], ['Back on the day ward', 'Day-ward nurse'], ['Went home', 'Patient', 'moment']],
    later: [], roles: ['Reception', 'Day-ward nurse', 'Transport assistant', 'Operating-room team', 'Recovery nurse', 'Patient'], titles: ['Day-case visit', 'Afternoon day-case visit'] },
};
// Departments a walk can be started from. Wards and the whole hospital have no one visit order,
// so they keep the short general lists above and nothing is offered as "next".
export const WALK_DEPARTMENTS = ['imaging', 'outpatients', 'emergency', 'pharmacy', 'laboratory', 'wards', 'day-surgery', 'whole-hospital'];
export const WALK_TITLES_GENERAL = ['Clinic visit', 'Discharge from a ward'];
// key: one of the department's other lists (WALK_VOCAB[department].lists), kept on the walk as listKey.
export function walkVocab(department, key = null) {
  const v = WALK_VOCAB[department] || null;
  return v && key && v.lists?.[key] ? { ...v, steps: v.lists[key].steps, roles: v.lists[key].roles || v.roles, ...(v.lists[key].taps ? { taps: { ...v.taps, ...v.lists[key].taps } } : {}) } : v;
}
// The name of the map a first walk makes (ospeli/ospeli#376): the walk's own title, or, for a walk
// nobody named ("Walk 23", a counter), what the walk followed, so a counter never reaches a map, a
// report or a CSV as its name. The person can rename the map at any time.
export const UNNAMED_WALK = /^Walk \d+$/;
export function mapTitleOf(walk) {
  if (!UNNAMED_WALK.test(walk.title || '')) return walk.title;
  const thing = WALK_VOCAB[walk.department]?.thing || null;
  return !thing ? 'Visit' : thing === 'patient' ? 'Patient visit' : `${thing.charAt(0).toUpperCase()}${thing.slice(1)}`;
}
// Which of the department's lists a first walk with this title follows: the list whose title it is, or null (the usual one).
export const listKeyFor = (department, title) => Object.entries(WALK_VOCAB[department]?.lists || {}).find(([, l]) => l.title === title)?.[0] || null;
const vocabOf = (walk) => walkVocab(walk.department, walk.listKey || null);
// A step done again by a slip of the thumb is taken out (its number, from 1): only a step marked
// "done again", and only on a first walk or for a step that is not the running one. Its taps go;
// the time it covered becomes part of the wait before the step after it (#199 point 4).
export function removeAgain(walk, n) {
  const s = walk.steps[n - 1];
  if (!s) throw new Error(`This walk has ${walk.steps.length} ${walk.steps.length === 1 ? 'step that has' : 'steps that have'} ended.`);
  if (!s.again) throw new Error('Only a step marked as done again can be removed. Undo takes back the last tap.');
  walk.steps.splice(n - 1, 1);
  walk.last = null;
  return walk;
}

// The step to offer, already chosen, for the step that just ended on a first walk: the one after
// the furthest step of the department's list named so far on this walk, with its usual role.
// Null when the walk has no department list, follows a saved list (a repeat walk), or the list is used up.
// It is an offer on the screen only: nothing is saved until the person's next tap.
export function suggestStep(walk) {
  const v = vocabOf(walk);
  if (!v || walk.plan) return null;
  const names = v.steps.map((x) => x[0]);
  let top = -1;
  for (const s of walk.steps) top = Math.max(top, listPlace(names, s));
  const next = v.steps[top + 1];
  return next ? { name: next[0], role: next[1] } : null;
}
// The chips for the walk screen: the person's own words from this walk first (a name typed once
// is offered straight away), then the department's list starting at the step offered as next.
export function walkChips(walk, department) {
  const v = walk ? vocabOf(walk) : walkVocab(department);
  if (!v) return null;
  const uniq = (list) => [...new Set(list.filter(Boolean))];
  const mine = walk ? [...walk.steps].reverse() : [];
  const names = v.steps.map((x) => x[0]);
  const at = walk ? Math.max(0, names.indexOf(suggestStep(walk)?.name)) : 0;
  const own = uniq(mine.map((s) => s.name)).filter((n) => !names.includes(n) && !v.later.some((x) => x[0] === n));
  return { stepChips: uniq([...own, ...names.slice(at), ...names.slice(0, at), ...v.later.map((x) => x[0])]),
    roleChips: uniq([...mine.map((s) => s.role).filter((r) => !v.roles.includes(r)), ...v.roles]),
    usualRoles: Object.fromEntries([...v.steps, ...v.later].filter((x) => x[1])), titles: v.titles, follows: v.follows,
    ...(v.thing ? { thing: v.thing } : {}), ...(v.ready ? { ready: v.ready } : {}), ...(v.taps ? { momentWords: v.taps } : {}) };
}

// ---- repeat walks: one record per walk, and the ranges across walks (issue #124 item 1) ----
// Local definitions, not a standard (decision record 18 Nov 2026):
//   a range is the lowest to the highest value across the walks, with the number of walks beside
//     it. Never a mean or a median: two or three walks are examples, not a sample;
//   totals (start to finish, waiting, hands-on) use every walk that was walked to its end on a
//     clock that did not move back. A walk that stopped early is listed and left out of totals;
//   a step's hands-on time on a walk is the sum of the times it was done on that walk (a step done
//     again is rework, and is said so);
//   the wait before a step is compared only on walks where the step happened and the step timed
//     just before it was the step before it on the list (for the first list step: nothing before
//     it). Otherwise it is not the same wait, and it belongs to that walk alone;
//   a walk whose clock moved back is listed and left out of every range;
//   no percentage is given for more than one walk.
// A record keeps seconds only: no clock time beyond the walk's start and end.
export function recordFromWalk(walk, { finishedAt, mapId = null, leftover = 'not-seen' } = {}) {
  const ids = (walk.plan || []).map((p) => p.id);
  const left = planLeft(walk).map((p) => p.id);
  const tot = walkTotals({ ...walk, finishedAt });
  const taps = tapOffsets(walk);
  return {
    id: walk.id, startedAt: visitStartAt(walk), finishedAt, guidanceSeen: !!walk.guidanceSeenAt, ...(walk.namesConfirmedAt ? { namesConfirmed: true } : {}),
    ...(clockMoved(walk) ? { clockMoved: true } : {}), ...(tot.notSeenSec ? { notSeenSec: tot.notSeenSec } : {}),
    steps: walkSteps(walk).map((s, i) => ({
      stepId: walk.plan ? (s.planIndex != null ? ids[s.planIndex] : null) : `${mapId}-s${i + 1}`,
      ...(walk.plan && s.planIndex == null ? { name: s.name, role: s.role } : {}),
      waitSec: s.waitSec, workSec: s.workSec, ...(s.waitNotSeenSec ? { waitNotSeenSec: s.waitNotSeenSec } : {}), ...(s.workNotSeenSec ? { workNotSeenSec: s.workNotSeenSec } : {}),
      ...(s.interrupted ? { interrupted: true } : {}), ...(s.interruptedWaitSec ? { interruptedWaitSec: s.interruptedWaitSec } : {}), ...(s.interruptions ? { interruptions: s.interruptions } : {}),
      ...(s.waitReason ? { waitReason: s.waitReason } : {}), ...(s.stopReason ? { stopReason: s.stopReason } : {}), ...(s.typed ? { typed: true } : {}),
      ...(s.nameFrom ? { nameFrom: s.nameFrom } : {}), ...(s.roleFrom ? { roleFrom: s.roleFrom } : {}), ...(s.again ? { again: true } : {}), ...(s.afterVisit ? { afterVisit: true } : {}), ...(s.moment ? { moment: true } : {}), ...(s.notedInWait ? { notedInWait: s.notedInWait } : {}),
      // A step not on the list says itself whether it only passed on information; a list step's own tick is on the list.
      ...(walk.plan && s.planIndex == null && s.msg ? { msg: true } : {}), ...(s.inWait ? { inWait: true } : {}), ...(s.handsOn ? { handsOn: s.handsOn } : {}),
      // Where its taps fell, when each note was made, and "time unsure" (#124 items 4 and 5, #223 item 1).
      ...tapsOf(s, taps[i]) })),
    ...(walk.plan ? { didNotHappen: [...(walk.skipped || []).map((i) => ids[i]), ...(leftover === 'did-not-happen' ? left : [])] } : {}),
    // A first walk's list steps not tapped before the last one tapped (#467 item 6): not timed, in no total.
    ...((gaps) => (gaps.length ? { notTimed: gaps.map((g) => g.id) } : {}))(!walk.plan && mapId ? firstWalkGaps(walk, mapId) : []),
    // List steps left when the walk was finished and not said to be missing: the person stopped early.
    ...(walk.plan && left.length && leftover !== 'did-not-happen' ? { stoppedEarly: true, notTimed: left } : {}),
    // A reason given for the wait under way when the walk was finished, waiting (#467 item 4): that wait's own.
    ...(waitReasonText(walk.waitReason) ? { finishWaitReason: walk.waitReason } : {}),
  };
}
// The record of a first walk made before records were kept, from the map's own measured steps.
export function recordFromMap(map) {
  return { id: map.walk.id, startedAt: map.walk.startedAt, finishedAt: map.walk.finishedAt, guidanceSeen: map.walk.guidanceSeen,
    ...(map.walk.clockMoved ? { clockMoved: true } : {}), ...(map.walk.notSeenSec ? { notSeenSec: map.walk.notSeenSec } : {}),
    steps: map.today.filter((s) => s.waitSec != null && s.workSec != null).map((s) => ({ stepId: s.id, waitSec: s.waitSec, workSec: s.workSec,
      ...(s.waitNotSeenSec ? { waitNotSeenSec: s.waitNotSeenSec } : {}), ...(s.workNotSeenSec ? { workNotSeenSec: s.workNotSeenSec } : {}), ...(s.interrupted ? { interrupted: true } : {}), ...(s.handsOn ? { handsOn: s.handsOn } : {}),
      ...(s.notedInWait ? { notedInWait: s.notedInWait } : {}), ...tapsOf(s, s.startSec != null && s.endSec != null ? { startSec: s.startSec, endSec: s.endSec } : null) })) };
}
// A map's walks as stored: in the order they were added to this phone (core/walk-order.js, #444).
export const storedWalks = (map) => (map.walk ? (map.walks?.length ? map.walks : [recordFromMap(map)]) : []);
// A map's walks as every screen and file reads them: in the order they started (#444).
export const walkRecords = (map) => inStartOrder(storedWalks(map));

// Whole minutes for a time across walks: seconds read as more exact than a tap is.
export const fmtWholeMin = (sec, { floor = false } = {}) => (sec < 60 ? 'under 1 min' : fmtSeconds((floor ? Math.floor(sec / 60) : Math.round(sec / 60)) * 60));
// A floor ("at least"), rounded down by the one rule (core/durations.js); under a minute it says what
// was seen, never "at least under 1 min" (#182 item 1).
const fmtFloor = (sec) => (sec < 60 ? 'under 1 min seen' : `at least ${fmtWholeMin(sec, { floor: true })}`);
// "41 to 58 min", lowest to highest. Equal values: "27 min (the same on both walks)". One walk: "27 min (1 walk)".
// A value that rests on a walk part of which was not seen (paused) is a floor and reads "at least":
// the highest value whenever any walk was partly not seen (its true time may be higher than every
// other), the lowest value only when the walk that gave it was.
export function fmtRange(r, { count = true } = {}) {
  if (!r || !r.n) return 'not timed';
  const a = r.minAtLeast ? fmtWholeMin(r.min, { floor: true }) : fmtWholeMin(r.min); const b = r.maxAtLeast ? fmtWholeMin(r.max, { floor: true }) : fmtWholeMin(r.max);
  const hi = r.maxAtLeast ? fmtFloor(r.max) : b;
  if (r.n === 1) return `${hi}${count ? ' (1 walk)' : ''}`;
  if (a === b) return `${hi} (the same on ${r.n === 2 ? 'both' : `all ${r.n}`} walks)`;
  // "54 min to 1 h 08" keeps both units; "41 to 58 min" says the unit once.
  const short = /^\d+ min$/.test(a) && /^\d+ min$/.test(b);
  const lo = short ? a.replace(' min', '') : a;
  return `${r.minAtLeast ? (r.min < 60 ? fmtFloor(r.min) : `at least ${lo}`) : lo} to ${hi}`;
}
// vals: [seconds, partlyNotSeen] for each walk.
function span(vals) {
  if (!vals.length) return { n: 0 };
  const v = vals.map((x) => x[0]); const min = Math.min(...v); const max = Math.max(...v);
  const any = vals.some((x) => x[1]);
  return { min, max, n: vals.length, ...(any ? { maxAtLeast: true } : {}), ...(any && vals.filter((x) => x[0] === min).every((x) => x[1]) ? { minAtLeast: true } : {}) };
}

// The ranges of a map's walks. list: the map's saved step list (its first version's steps).
export function walkRanges(list, records) {
  const order = list.map((s) => s.id);
  const planned = new Set(list.filter((s) => s.plannedWait).map((s) => s.id));
  const laterIds = new Set(list.filter((s) => s.afterVisit).map((s) => s.id));
  const nameOf = (id) => list.find((s) => s.id === id)?.name;
  // A list step's own marks decide for every walk of the map; a step not on the list says it itself (#219 point 2).
  const infoIds = new Set(list.filter(isInfoInWait).map((s) => s.id));
  const isInfo = (s) => (s.stepId ? infoIds.has(s.stepId) : !!s.inWait);
  const walks = records.map((r, i) => {
    // Steps after the visit are in none of the walk's figures; afterVisit says what they were.
    // (marked on the walk, or by a person on the map's step afterwards; a walk of nothing else keeps them in.)
    const isLater = (s) => !!s.afterVisit || (!!s.stepId && laterIds.has(s.stepId));
    const apart = r.steps.some((s) => !isLater(s));
    const visit = apart ? r.steps.filter((s) => !isLater(s)) : r.steps; const later = apart ? r.steps.filter(isLater) : [];
    const sum = (k) => visit.reduce((n, s) => n + (s[k] || 0), 0);
    const waitSec = sum('waitSec'); const workSec = sum('workSec'); const notSeenSec = sum('waitNotSeenSec') + sum('workNotSeenSec');
    const usable = !r.clockMoved; const complete = usable && !r.stoppedEarly;
    // This walk's own longest wait: by the seen part, 30 s or more, planned waits left out, ties all named.
    const open = wholeWaits(visit.map((s, p) => ({ ...s, p })), isInfo, () => false).filter((s) => !(s.stepId && planned.has(s.stepId)) && (!s.stepId || order.includes(s.stepId)));
    // The wait before the step: time it stood still after an interruption is not ranked (#180 point 2).
    const max = Math.max(0, ...open.map(waitBeforeOf));
    const longest = usable && max >= MIN_LONGEST_WAIT_SEC ? open.filter((s) => waitBeforeOf(s) === max).map((s) => ({ key: s.stepId || `off:${s.name}`, name: s.stepId ? nameOf(s.stepId) : s.name, ...afterName(s, nameOf), waitSec: waitBeforeOf(s), ...(s.waitNotSeenSec ? { atLeast: true } : {}), ...(s.infoInWait ? { info: s.infoInWait, infoSec: s.infoSec, ownWaitSec: s.ownWaitSec } : {}) })) : [];
    return { n: i + 1, id: r.id, startedAt: r.startedAt, finishedAt: r.finishedAt, usable, complete, ...(r.clockMoved ? { clockMoved: true } : {}), ...(r.stoppedEarly ? { stoppedEarly: true } : {}),
      guidanceSeen: r.guidanceSeen, elapsedSec: waitSec + workSec + notSeenSec, waitSec, workSec, notSeenSec, waitNotSeenSec: sum('waitNotSeenSec'), workNotSeenSec: sum('workNotSeenSec'),
      plannedWaitSec: visit.reduce((n, s) => n + (s.stepId && planned.has(s.stepId) ? s.waitSec : 0), 0),
      steps: r.steps.length, offList: r.steps.filter((s) => !s.stepId).length, longest,
      ...(later.length ? { afterVisit: { steps: later.length, waitSec: later.reduce((n, s) => n + s.waitSec, 0), workSec: later.reduce((n, s) => n + s.workSec, 0) } } : {}) };
  });
  const used = records.filter((r) => !r.clockMoved);
  const full = walks.filter((w) => w.complete);
  // A call, message or form inside a wait is inside the wait of the step after it, which is compared
  // from the step before the call (#259 point 2): later walks' lists leave the call out. The call's own row is as timed.
  const whole = new Map(used.map((r) => [r, wholeWaits(r.steps, isInfo, (s) => !!s.afterVisit || (!!s.stepId && laterIds.has(s.stepId)))]));
  const steps = list.map((st, li) => {
    const work = []; const wait = []; let happened = 0; let again = 0; let didNot = 0; let unsure = 0;
    const info = infoIds.has(st.id); const prevId = info ? order[li - 1] : order.slice(0, li).filter((id) => !infoIds.has(id)).at(-1);
    for (const r of used) {
      const at = r.steps.map((s, p) => ({ ...s, p })).filter((s) => s.stepId === st.id);
      if (!at.length) { if ((r.didNotHappen || []).includes(st.id)) didNot += 1; continue; }
      happened += 1; if (at.length > 1) again += 1;
      // A time the person walking marked unsure stays in the range as tapped (#124 item 4); the walks are counted.
      if (at.some((s) => s.unsure)) unsure += 1;
      work.push([at.reduce((n, s) => n + s.workSec, 0), at.some((s) => s.workNotSeenSec)]);
      // A step after the visit waits from the visit's last step, whichever step that was.
      const seq = info ? r.steps : whole.get(r); const k = seq.findIndex((s) => s.stepId === st.id);
      const first = seq[k]; const before = k > 0 ? seq[k - 1].stepId : null;
      if (first.afterVisit || (prevId == null ? k === 0 : before === prevId)) wait.push([waitBeforeOf(first), !!first.waitNotSeenSec]);
    }
    return { stepId: st.id, happened, of: used.length, didNotHappen: didNot, again, work: span(work), wait: span(wait), ...(st.afterVisit ? { afterVisit: true } : {}), ...(unsure ? { unsureOn: unsure } : {}) };
  });
  // Where the longest wait fell, walk by walk: the test of whether it stays in one place.
  const tally = new Map();
  for (const w of walks) for (const l of w.longest) { const t = tally.get(l.key) || { stepId: l.key.startsWith('off:') ? null : l.key, name: l.name, walks: [] }; t.walks.push(w.n); tally.set(l.key, t); }
  const usable = walks.filter((w) => w.usable);
  return {
    count: records.length, usable: usable.length, complete: full.length, aim: WALKS_AIM, aimUpTo: WALKS_AIM_UP_TO, times: timesOfDay(records), walks, steps,
    // Start to finish holds the time not seen, so it is exact; waiting and hands-on are floors on a walk that was paused.
    totals: { elapsed: span(full.map((w) => [w.elapsedSec, false])), wait: span(full.map((w) => [w.waitSec, w.waitNotSeenSec > 0])), work: span(full.map((w) => [w.workSec, w.workNotSeenSec > 0])),
      notSeen: span(full.filter((w) => w.notSeenSec).map((w) => [w.notSeenSec, false])) },
    longest: [...tally.values()].sort((a, b) => b.walks.length - a.walks.length), longestOf: usable.filter((w) => w.longest.length).length,
  };
}

// What the guide says about a map with two or more walks: it reads the range, never a middle value.
export const RANGE_BASIS = {
  range: `Local definition, not a standard: a range is the lowest to the highest value across the walks. No average is given: ${WALKS_AIM} walks are a few visits, not every visit. The aim of ${WALKS_AIM} to ${WALKS_AIM_UP_TO} walks, spread across the times of day, is an example setting.`,
  compare: 'Local definition: the wait before a step is compared only on walks where the step happened and the step timed just before it was the step before it on the list; time the step stood still after an interruption is not in it. A step\'s hands-on time on a walk is the sum of the times it was done on that walk. A walk that stopped early or whose clock moved back is left out.',
  when: 'Practice, no published source: walks at one hour of one day show that hour, not the service.',
};
export const ASK_WAITING_FOR = 'Ask what it was waiting for: a person, information, a room, equipment or supplies, transport, a decision, or a queue. A wait belongs to the process, not to the role that comes next.';
export function suggestWalks(list, ranges, { sameHour = false, department = null } = {}) {
  const out = [];
  const name = (l) => `“${l.name}”`;
  // Where the longest wait fell, counted from the walks where that step happened, as the result says
  // it (modules/result-words.js longestWalks; #182 item 3: never "on all 1 walks").
  const happened = (l) => Math.max(l.walks.length, (l.stepId && ranges.steps.find((s) => s.stepId === l.stepId)?.happened) || 0);
  const onWalks = (k, m) => (k < m ? `on ${k} of ${m} walks` : m === 1 ? 'on 1 walk' : m === 2 ? 'on both walks' : `on all ${m} walks`);
  const where = (l) => (!l.stepId && l.walks.length === 1 ? `on walk ${l.walks[0]} only`
    : `${onWalks(l.walks.length, happened(l))}${happened(l) < (ranges.usable ?? happened(l)) && l.walks.length === happened(l) ? ' it happened on' : ''}`);
  const top = ranges.longest;
  if (top.length) {
    const of = ranges.longestOf;
    const stays = top[0].walks.length === of && top.length === 1;
    const moved = top.every((l) => l.walks.length === 1) && top.length > 1;
    out.push({ id: 'walks-longest', kind: 'ask', ...(top[0].stepId ? { stepId: top[0].stepId } : {}),
      title: moved ? 'The longest wait moved on each walk' : `The longest wait was before ${name(top[0])} ${where(top[0])}`,
      text: stays ? ASK_WAITING_FOR
        : `${top.map((l) => `Before ${name(l)} on walk ${l.walks.join(' and ')}`).join('. ')}. When the longest wait moves, ask what was different on each visit before changing anything.`,
      why: `Each walk's own longest wait, from its tap times. Waits under ${MIN_LONGEST_WAIT_SEC} seconds and waits marked planned or required are left out.`, basis: WALK_BASIS.longestWait });
  }
  if (ranges.count < ranges.aim || sameHour) {
    out.push({ id: 'walks-more', kind: 'ask', title: ranges.count < ranges.aim ? `${ranges.count} of ${ranges.aim} to ${ranges.aimUpTo || WALKS_AIM_UP_TO} walks so far` : 'Every walk started at about the same hour',
      text: `${capital(walkNextWords(department))} on another day or at another hour. The same steps can take a different time when the service is busier or quieter.${ranges.times?.missing.length ? ` Still to walk: ${listWords(ranges.times.missing)}.` : ''}`,
      why: sameHour ? 'The walks on this map all started within an hour of each other\'s time of day.' : 'Calculated from the number of walks on this map.', basis: RANGE_BASIS.when });
  }
  const gaps = ranges.steps.filter((s) => s.happened < s.of || s.again || s.wait.n < s.happened);
  const left = ranges.walks.filter((w) => !w.usable || !w.complete);
  out.push({ id: 'walks-compare', kind: 'ask', title: 'How the walks are compared',
    text: `Each range is the shortest to the longest across the walks. ${gaps.length ? `${gaps.length} ${gaps.length === 1 ? 'step was' : 'steps were'} not the same on every walk; the step list says on how many walks each was compared. ` : ''}${left.length ? `Walk ${left.map((w) => w.n).join(' and ')} ${left.length === 1 ? 'is' : 'are'} listed and left out of the totals. ` : ''}People may work differently when someone is watching, and work that ran at the same time as another step is not recorded.`,
    why: 'Two or three walks are examples. They are not a measurement of the service.', basis: `${RANGE_BASIS.range} ${RANGE_BASIS.compare}` });
  return out;
}
