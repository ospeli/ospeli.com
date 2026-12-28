// The one-screen result of a walked map (walk-first week, crew night 3): pure functions over the
// walk records (core/walk.js recordFromWalk) and the map's saved step list. Nothing here changes a
// number; it lays the records out by step, walk by walk, for the table, the bars, the CSV and the
// plain-text summary. Steps and roles only: no person is named, timed or ranked.
import { minWords, atLeastWords, SECONDS_UNDER, spanOf, stoodWords, longestWalks, longestTimeOf, waitWords, atLeastWait, shareOfShown, shareShort, notedWords } from './result-words.js';
import { waitReasonText, MIN_LONGEST_WAIT_SEC, walkVocab, waitShareOf, wholeWaits, isInfoInWait, afterName, ASK_WAITING_FOR } from '../core/walk.js';
import { endCount, SIDE_MIN, END_COUNT, NEITHER_APART } from './result-run.js';
import { listNumber, listNumberWord } from '../core/walk-order.js';
import { stepTime } from '../core/durations.js';
import { siteDateRange } from '../core/site-clock.js';

// A time on one walk's result (#218): under a minute in seconds ("21 s"), the unit the walk screen
// uses, otherwise whole minutes ("27 min", "1 h 49 min"). The same rule as the time a step stood
// still (result-words.js stoodWords), so "under 1 min" is never said where the seconds are known.
export const secWords = stoodWords;
// A seen time the walk was paused during: the least it can have been. Under a minute in seconds,
// rounded down, as the longest wait says it ("at least 9 s", result-words.js atLeastWait).
export const atLeastSec = (sec) => (Math.max(0, +sec || 0) < 60 ? atLeastWait(sec) : atLeastWords(sec));
// A walk's own waiting: "at least" when the walk was paused during a wait.
export const walkWaitSec = (waitSec, notSeenSec = 0) => (notSeenSec > 0 ? atLeastSec(waitSec) : secWords(waitSec));

// ---- THE waiting total of one walk (ospeli/ospeli#430): the one place it is worked out ----
// Waiting in all = the wait before each step of the visit + the time a step stood still after an
// interruption (core/walk.js keeps that inside the record's waitSec), in seconds. Not in it: time
// not seen (the walk was paused), steps after the visit (their own clock). Said by walkWaitSec, the
// one rounding rule for a total (core/durations.js, P6): rounded to the minute, seconds under a
// minute; "at least", rounded down, only when that walk was paused during a wait. The single-walk
// headline, the bar, Edit map, Copy as text, the CSV, print and each walk of a two-walk view use it.
// list: the map's saved step list; rec: one walk record (or recordFromSteps of a one-walk map).
// One walk's visit steps (walkItems): steps after the visit are left out while the walk has others.
export const visitItems = (list, rec) => { const all = walkItems(list, rec); return all.some((x) => !x.afterVisit) ? all.filter((x) => !x.afterVisit) : all; };
export function walkWaiting(list, rec) {
  const items = visitItems(list, rec);
  const sec = items.reduce((n, x) => n + x.waitSec, 0);
  const notSeenSec = items.reduce((n, x) => n + x.waitNotSeenSec, 0);
  const stoodSec = items.reduce((n, x) => n + x.stoppedSec, 0);
  return { sec, stoodSec, notSeenSec, atLeast: notSeenSec > 0, words: walkWaitSec(sec, notSeenSec) };
}

// The time a step stood still is a hold-up too (#430): one block per step, from its record. items:
// one walk's visit steps (walkItems, after-the-visit steps already left out). Returns the steps whose
// stood-still time is the longest of the walk and at least the floor for a longest wait (30 s), in
// walk order (the one tie rule, core/durations.js), with sec; none when no block reaches the floor.
export function stoodTop(items) {
  const open = items.filter((x) => x.stoppedSec >= MIN_LONGEST_WAIT_SEC);
  const sec = Math.max(0, ...open.map((x) => x.stoppedSec));
  return { sec, top: open.filter((x) => x.stoppedSec === sec) };
}
// Each usable walk whose longest hold-up is a step standing still (#430): its stood-still block is at
// least as long as that walk's own longest wait (walksLongest). Returns [{ n, sec, top }], walk order.
export function walksHoldUps(list, records, lo) {
  return records.map((r, k) => {
    const w = lo?.walks[k];
    if (!w?.usable) return null;
    const st = stoodTop(visitItems(list, r));
    const waitSec = Math.max(0, ...w.longest.map((l) => l.waitSec || 0));
    return st.top.length && st.sec >= waitSec ? { n: k + 1, sec: st.sec, top: st.top } : null;
  }).filter(Boolean);
}

// The waiting share on one walk (local definition, a whole percent), never 0% or 100% short of it.
// A paused walk: waiting over the time seen (start to finish less the time not seen: waiting plus
// hands-on), from the seconds (core/walk.js waitShareOf), never from rounded minutes (#218).
// A walk never paused: waiting over start to finish. From the whole minutes shown beside it while
// both are said in whole minutes, 10 minutes or more (#189 night 5 item 6: "11 min" of "14 min" reads
// 79%); from the seconds once either is said with its seconds (#218, #430), so "21 s" of "36 s" reads 58%.
export function oneWalkShare({ wait, work, elapsed = wait + work, notSeen = 0 }) {
  if (notSeen > 0) { const pct = waitShareOf(wait, work); return pct == null ? null : shareShort(pct, wait, wait + work); }
  if (Math.round(wait) >= SECONDS_UNDER && Math.round(elapsed) >= SECONDS_UNDER) return shareOfShown(wait, elapsed);
  return elapsed > 0 ? shareShort(Math.round((100 * wait) / elapsed), wait, elapsed) : null;
}

// The totals of one walk's result, as the screen, Copy as text and print say them (#218).
// planned: waiting marked planned or required; notSeen: time not seen (the walk was paused).
// waitNotSeen: the part of notSeen that fell in a wait; the waiting then reads "at least" (walkWaitSec, #430).
export function oneWalkTotals({ wait, work, elapsed = wait + work, notSeen = 0, planned = 0, waitNotSeen = 0 }) {
  const share = oneWalkShare({ wait, work, elapsed, notSeen });
  const shareText = share == null ? '' : ` (${share}% of ${notSeen ? 'the time seen on this walk' : 'this walk'})`;
  const waiting = walkWaitSec(wait, waitNotSeen);
  return { share, startToFinish: secWords(elapsed + notSeen), waiting: `${waiting} waiting`, shareText, handsOn: ` · ${secWords(work)} hands-on`,
    line: `${waiting} waiting${shareText} · ${secWords(work)} hands-on`,
    plannedLine: planned ? `Of the waiting, ${secWords(planned)} was marked planned or required.` : null,
    notSeenLine: notSeen ? `${secWords(notSeen)} not seen (walk paused): not counted as waiting or hands-on.` : null };
}

// A call, message or form read as inside the longest wait (#219 point 2) is also hands-on time, as
// timed: one small line under one walk's totals says so (#247 point 1), the same words in Copy as text.
// top: core/walk.js longestWaits over wholeWaits (each may carry infoInWait and infoSec). Null when none.
export function infoHandsOnLine(top) {
  const n = (top || []).reduce((k, x) => k + (x.infoInWait > 0 ? x.infoInWait : 0), 0);
  if (!n) return null;
  const sec = top.reduce((k, x) => k + (x.infoInWait > 0 ? x.infoSec || 0 : 0), 0);
  return n === 1 ? `The ${stepTime(sec)} call, message or form is still counted as hands-on.`
    : `The ${n} calls, messages or forms (${stepTime(sec)}) are still counted as hands-on.`;
}

// Why a wait happened, when the person walking recorded it with one tap (core/walk.js WAIT_REASONS;
// record step field waitReason). Null when none was given. The words say where the reason came
// from first: it is one person's observation on one walk, not a cause found by Ospeli.
export function waitReasonOf(recordStep) {
  const text = waitReasonText(recordStep?.waitReason);
  return text ? `reason recorded on the walk: ${text.charAt(0).toLowerCase()}${text.slice(1)}` : null;
}

// A reason given for the wait under way when the walk was finished, still waiting (#467 item 4;
// record field finishWaitReason): that last wait was never timed, so it is said apart, never as a
// step's own wait. Null when none was given.
export function finishWaitReasonOf(record) {
  const text = waitReasonText(record?.finishWaitReason);
  return text ? `Reason noted on the wait when the walk was finished: ${text}` : null;
}

// The wait before a step (#180 point 2): the record's wait less the time the step itself stood still
// after it started (interrupted, then carried on; core/walk.js keeps that inside waitSec). The
// longest wait is picked by it, and the time stood still is said apart, on the step's row.
export const waitBeforeOf = (s) => Math.max(0, (s?.waitSec || 0) - (s?.interruptedWaitSec || 0));

// The records a one-walk map shows: its own steps in seconds, so a time changed by hand on the map
// is the time the result shows. A step added by hand was not timed on the walk.
// list: the map's steps with times in seconds (core/walk.js stepsInSeconds). stored: the walk's own
// stored record, for what only it holds (the reason for the wait under way at Finish, #467 item 4).
export function recordFromSteps(list, walk, stored = null) {
  const timed = list.filter((s) => !(s.waitSec == null && s.workSec == null && !s.edited));
  return { id: walk?.id || 'walk-1', startedAt: walk?.startedAt, finishedAt: walk?.finishedAt, ...(walk?.clockMoved ? { clockMoved: true } : {}), ...(walk?.namesConfirmedAt ? { namesConfirmed: true } : {}),
    steps: timed.map((s) => ({ stepId: s.id, waitSec: s.wait, workSec: s.work,
      ...(s.waitNotSeenSec ? { waitNotSeenSec: s.waitNotSeenSec } : {}), ...(s.workNotSeenSec ? { workNotSeenSec: s.workNotSeenSec } : {}),
      ...(s.interrupted ? { interrupted: true } : {}), ...(s.interruptedWaitSec ? { interruptedWaitSec: s.interruptedWaitSec } : {}), ...(s.interruptions ? { interruptions: s.interruptions } : {}),
      ...(s.waitReason ? { waitReason: s.waitReason } : {}), ...(s.stopReason ? { stopReason: s.stopReason } : {}), ...(s.typed ? { typed: true } : {}),
      // From the walk (Builder, 27 Nov): the step was done again on that visit; where its name and role came from (#170).
      ...(s.again ? { again: true } : {}), ...(s.nameFrom ? { nameFrom: s.nameFrom } : {}), ...(s.roleFrom ? { roleFrom: s.roleFrom } : {}),
      ...(s.afterVisit ? { afterVisit: true } : {}), ...(s.moment ? { moment: true } : {}),
      // "Mark a moment" during the wait before it (#219): a count, and how far into the wait each was made (#223 item 1).
      ...(s.notedInWait ? { notedInWait: s.notedInWait } : {}), ...(s.notedAtSec?.length ? { notedAtSec: s.notedAtSec } : {}),
      // Where its taps fell, from the walk's start (#124 item 5), and "time unsure" (#124 item 4): kept off a time changed by hand.
      ...(s.startSec != null && s.endSec != null ? { startSec: s.startSec, endSec: s.endSec } : {}), ...(s.unsure ? { unsure: true } : {}),
      // What its hands-on time was for (#331): absent when nobody marked it.
      ...(s.handsOn ? { handsOn: s.handsOn } : {}) })),
    notTimed: list.filter((s) => !timed.includes(s)).map((s) => s.id),
    ...(stored && stored.id === walk?.id && waitReasonText(stored.finishWaitReason) ? { finishWaitReason: stored.finishWaitReason } : {}) };
}

const interruptionsOf = (s) => s.interruptions || (s.interrupted ? 1 : 0);

// One walk's steps in the order they happened, each with what the table and bars need.
// list: the saved step list ({ id, name, role, plannedWait }); rec: one record.
export function walkItems(list, rec) {
  const byId = new Map(list.map((s, i) => [s.id, { ...s, i }]));
  const ids = list.map((s) => s.id);
  const seen = new Map();
  return rec.steps.map((s, p) => {
    const on = s.stepId != null && byId.has(s.stepId);
    const st = on ? byId.get(s.stepId) : null;
    const times = (seen.get(s.stepId) || 0) + 1; if (on) seen.set(s.stepId, times);
    return { p, stepId: on ? s.stepId : null, num: listNumberWord(on ? listNumber(s, ids) : null), name: on ? st.name : s.name || `Step ${p + 1}`, role: on ? st.role : s.role || 'Not set', onList: on, again: on && times > 1,
      // Marked on the walk as done again (#189 item 2): a step with its own taps. On a first walk it is its own list step.
      marked: !!s.again,
      planned: !!(on && st.plannedWait), waitSec: s.waitSec || 0, workSec: s.workSec || 0, waitNotSeenSec: s.waitNotSeenSec || 0, workNotSeenSec: s.workNotSeenSec || 0,
      interruptions: interruptionsOf(s), stoppedSec: s.interruptedWaitSec || 0, waitBeforeSec: waitBeforeOf(s), reason: waitReasonOf(s), rec: s,
      // How many times "Mark a moment" was tapped during the wait before it (#219): a count, no words;
      // and how far into that wait each was, in seconds, where the walk kept it (#223 item 1), else null.
      noted: s.notedInWait || 0, notedAt: s.notedAtSec?.length === s.notedInWait ? s.notedAtSec : null,
      // The person walking said its times may be off (#124 item 4): said beside them, every figure as tapped.
      unsure: !!s.unsure,
      // Only a call, message or form (the list step's own tick, or the walk's for a step not on the list);
      // inWait: it is read as inside the wait it happened in when the longest wait is picked (#219 point 2).
      info: on ? !!st.msg : !!s.msg, inWait: on ? isInfoInWait(st) : !!s.inWait,
      // After the patient or item has left: marked on the walk, or by a person on the map's step (Builder, 28 Nov).
      afterVisit: !!(s.afterVisit || (on && st.afterVisit)),
      // A moment (Builder, 29 Nov): one tap, no hands-on time, the wait before it kept. A walk whose
      // first tap is a moment (the patient arrived) starts its clock there, so that row has no wait.
      ...momentOf(s, p, on ? st : null) };
  });
}
// { moment, clockStart } of one record step at position p (st: its list step, when on the list).
// clockStart only where the core started the clock at that tap: nothing was timed before it.
export function momentOf(s, p, st = null) {
  const moment = !!(s?.moment || st?.moment);
  return { moment, clockStart: moment && p === 0 && !s.afterVisit && !(s.waitSec > 0) && !(s.waitNotSeenSec > 0) };
}
// Words said in place of a time for a moment, on screen, in Copy as text and on paper.
export const CLOCK_START = 'The clock started here';
export const MOMENT_WORD = 'a moment';
// A step after the visit, said the same way in the walk-by-walk table and in Before and after
// (Domain lead, 28 Nov; #213 point 5): how long after the visit it started and what it took, never
// a "wait". count: "(on 1 of 2 walks)" when it is a range over fewer walks than the side.
export const afterVisitText = (when, took, count = '') => `${when} after the visit · took ${took}${count}`;

// The marks of the minutes scale under the bars (#189 item 3): 0, then a round step in whole
// minutes, at most four marks after 0, none past the longest walk. maxSec: the longest walk.
const SCALE_STEPS = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440, 2880];
export function scaleTicks(maxSec) {
  const maxMin = Math.max(0, maxSec) / 60;
  const step = SCALE_STEPS.find((m) => Math.floor(maxMin / m) <= 4) || SCALE_STEPS[SCALE_STEPS.length - 1];
  const out = [{ sec: 0, label: '0' }];
  for (let m = step; m <= maxMin; m += step) out.push({ sec: m * 60, label: minWords(m * 60) });
  return out;
}

// A list step's wait and hands-on time across the walks where it happened (#182 item 22), so
// Result and Edit map say the same thing: the walks are counted where the step was timed, whatever
// came before it. On a walk where it was done again, its longest single wait (the one a walk's
// longest wait is named from) and all its hands-on time. A wait the walk was paused during is the
// least it can have been. usable: per walk, false when its clock moved back (left out).
// Returns Map stepId -> { stepId, wait, work (spans as result-words.js spanOf), happened, of, again? }.
export function stepSpans(list, records, usable = null) {
  const ok = records.map((r, k) => (usable ? usable[k] !== false : !r.clockMoved));
  const per = records.map((r, k) => (ok[k] ? walkItems(list, r) : null));
  const of = ok.filter(Boolean).length;
  return new Map(list.map((st) => {
    const waits = []; const works = []; let again = 0;
    per.forEach((items) => {
      const at = items ? items.filter((x) => x.stepId === st.id) : [];
      if (!at.length) return;
      if (at.length > 1) again += 1;
      const top = at.reduce((a, x) => (x.waitSec > a.waitSec ? x : a), at[0]);
      waits.push([top.waitSec, top.waitNotSeenSec > 0]);
      works.push([at.reduce((n, x) => n + x.workSec, 0), at.some((x) => x.workNotSeenSec > 0)]);
    });
    return [st.id, { stepId: st.id, wait: spanOf(waits), work: spanOf(works), happened: waits.length, of, ...(again ? { again } : {}) }];
  }));
}

// Each walk's own longest wait, picked by the wait before the step (the time a step stood still is
// left out, #180 point 2; the core's range still holds it inside the wait: reported to the Builder).
// Otherwise the core's rule: 30 s or more, waits marked planned or required left out, ties all
// named, a walk whose clock moved back names none. only: the walk numbers to read (one side of a
// change), others name none. Returns the shape of ospeli_maps_get's range that result-words.js
// longestWalks reads ({ walks[].longest, longest, longestOf, steps, usable }), and reason: the
// reason recorded on the walk for the first named wait, said with the walk it came from.
export function walksLongest(list, records, rg, only = null) {
  const order = list.map((s) => s.id);
  const planned = new Set(list.filter((s) => s.plannedWait).map((s) => s.id));
  // A step after the visit is on its own clock, never a wait before a visit step (core/walk.js
  // walkRanges leaves it out too): left out whenever the walk also has visit steps (crew night 7).
  const later = new Set(list.filter((s) => s.afterVisit).map((s) => s.id));
  const isLater = (s) => !!(s.afterVisit || (s.stepId && later.has(s.stepId)));
  const nameOf = (id) => list.find((s) => s.id === id)?.name;
  const infoIds = new Set(list.filter(isInfoInWait).map((s) => s.id));
  const inSet = records.map((r, k) => rg.walks[k]?.usable !== false && !r.clockMoved && (!only || only.includes(k + 1)));
  const walks = records.map((r, k) => {
    const apart = r.steps.some((s) => !isLater(s));
    // The tap that started the clock is never a wait (crew night 15).
    // A step that was only a call, message or form, added by the person walking, is read as inside
    // the wait it happened in (core/walk.js wholeWaits, #219 point 2): the next step's wait holds it.
    const open = wholeWaits(r.steps.map((s, p) => ({ ...s, p })), (s) => (s.stepId ? infoIds.has(s.stepId) : !!s.inWait), (s) => apart && isLater(s))
      .filter((s) => !(s.stepId && planned.has(s.stepId)) && (!s.stepId || order.includes(s.stepId)) && !(apart && isLater(s))
      && !momentOf(s, s.p, list.find((x) => x.id === s.stepId)).clockStart);
    const max = Math.max(0, ...open.map(waitBeforeOf));
    const longest = inSet[k] && max >= MIN_LONGEST_WAIT_SEC ? open.filter((s) => waitBeforeOf(s) === max).map((s) => ({ key: s.stepId || `off:${s.name}`, name: s.stepId ? nameOf(s.stepId) : s.name,
      ...afterName(s, nameOf), waitSec: max, before: true, ...(s.waitNotSeenSec ? { atLeast: true } : {}), ...(s.notedInWait ? { noted: s.notedInWait, ...(s.notedAtSec ? { notedAt: s.notedAtSec } : {}) } : {}), ...(s.unsure ? { unsure: true } : {}), ...(s.infoInWait ? { info: s.infoInWait, infoSec: s.infoSec, ownWaitSec: s.ownWaitSec } : {}), ...(waitReasonText(s.waitReason) ? { reason: waitReasonText(s.waitReason) } : {}) })) : [];
    return { n: k + 1, usable: inSet[k], longest };
  });
  const tally = new Map();
  for (const w of walks) for (const l of w.longest) { const t = tally.get(l.key) || { stepId: l.key.startsWith('off:') ? null : l.key, name: l.name, ...(l.after ? { after: l.after } : {}), walks: [] }; t.walks.push(w.n); tally.set(l.key, t); }
  const longest = [...tally.values()].sort((a, b) => b.walks.length - a.walks.length);
  const steps = list.map((st) => ({ stepId: st.id, happened: records.filter((r, k) => inSet[k] && r.steps.some((s) => s.stepId === st.id)).length }));
  const used = inSet.filter(Boolean).length;
  // The reason a person recorded for that wait, walk by walk; never a count of reasons.
  let reason = null;
  if (longest.length) {
    // Every wait the headline names (longestWalks names each of longest), each walk's own reason
    // for it, in walk order (#467 item 2); a walk with no reason for its named wait gets none.
    const said = [];
    for (const w of walks) for (const l of w.longest) if (l.reason && !said.some((x) => x[0] === w.n && x[1] === l.reason)) said.push([w.n, l.reason]);
    if (said.length) {
      reason = records.length === 1 ? `Reason recorded on the walk: ${said[0][1]}.`
        : said.every((x) => x[1] === said[0][1]) ? `Reason recorded on ${walkNos(said.map((x) => x[0]))}: ${said[0][1]}.`
          : `Reasons recorded: ${said.map(([n, t]) => `walk ${n}, ${t}`).join('; ')}.`;
    }
  }
  return { count: records.length, usable: used, walks, steps, longest, longestOf: walks.filter((w) => w.longest.length).length, reason };
}

// The headline once a change is marked and walks on both sides can be read (#189 night 5 item 1,
// review fix 1): each line names the longest wait of its own side, by the same rule as the page
// (the wait before the step, stood-still time left out, a range across that side's walks; walks
// that disagree are said in longestWalks's own words). When the sides name different steps, same:
// one more line with the after-side step's own wait before the change (its first time on each
// walk, as the before-and-after table). Never an average and never a verdict. Null while one side
// has no walk.
export function changeHeadline({ list, records, rg, afterWalk }) {
  const usable = records.map((r, k) => rg.walks[k]?.usable !== false && !r.clockMoved);
  const ak = records.map((_, k) => k + 1).filter((n) => usable[n - 1] && n > afterWalk);
  const bk = records.map((_, k) => k + 1).filter((n) => usable[n - 1] && n <= afterWalk);
  if (!ak.length || !bk.length) return null;
  // The same rule as the dated chart (result-run.js), said first, so the figures under it are not read as a result (30 reviews).
  const few = ak.length < SIDE_MIN || bk.length < SIDE_MIN ? 'Too few walks to compare yet.' : null;
  const lo = walksLongest(list, records, rg, ak);
  const lw = longestWalks(lo);
  const sides = countWalks(bk.length);
  const loB = walksLongest(list, records, rg, bk);
  const lwB = longestWalks(loB);
  let before;
  if (!lwB) before = `Before the change, no wait was ${MIN_LONGEST_WAIT_SEC} seconds or more (${sides}).`;
  else if (loB.longest.length === 1) {
    const l = loB.longest[0];
    before = `Before the change, the longest wait was ${longestTimeOf(loB, l)} ${l.after ? `after “${l.after}”` : `before “${l.name}”`} (${l.walks.length < bk.length ? `on ${l.walks.length} of ${sides}` : sides}).`;
  } else before = lwB.lead.startsWith('Longest wait moved') ? `Before the change, the longest wait moved: ${lwB.text}.` : `Before the change, the longest wait was ${lwB.text}.`;
  if (!lw) return { lead: '', text: `No wait of ${MIN_LONGEST_WAIT_SEC} seconds or more on the ${ak.length === 1 ? 'walk' : 'walks'} after the change.`, none: true, few, before, same: null, reason: null };
  const top = lo.longest[0];
  const keyOf = (l) => l.stepId || `off:${l.name}`;
  let same = null;
  if (!loB.longest.some((l) => keyOf(l) === keyOf(top))) {
    const vals = [];
    for (const n of bk) {
      const at = records[n - 1].steps.find((s) => (s.stepId || `off:${s.name}`) === keyOf(top));
      if (at) vals.push([waitBeforeOf(at), !!at.waitNotSeenSec]);
    }
    same = vals.length ? `“${top.name}” before the change: ${sideWords(spanOf(vals))} (${vals.length < bk.length ? `on ${vals.length} of ${sides}` : sides}).`
      : `“${top.name}” was not on the ${sides} before the change.`;
  }
  // The same wait is the longest on every walk of both sides, with walks enough: one line says both (reviews of 26 Dec).
  const b0 = loB.longest[0];
  if (!few && loB.longest.length === 1 && lo.longest.length === 1 && b0 && keyOf(b0) === keyOf(top) && !b0.after && !top.after && b0.walks.length === bk.length && top.walks.length === ak.length) {
    return { lead: `Longest wait, before “${top.name}”: `, text: `${longestTimeOf(loB, b0)} before the change, ${longestTimeOf(lo, top)} after it`, both: true, few, before: null, same, reason: lo.reason };
  }
  return { lead: 'Longest wait after the change: ', text: lw.text, few, before, same, reason: lo.reason };
}

// The guide's longest-wait note (core/walk.js suggestWalks) while a change is marked with walks on both
// sides: the headline's own two lines, never one range across the change. split: changeHeadline's answer.
export const guideAfterChange = (split) => ({ said: true, title: split.none ? split.text : `${split.lead}${split.text}`,
  text: [split.before, split.none ? '' : ASK_WAITING_FOR].filter(Boolean).join(' ') });

// ---- before and after a change (#189 item 6) ----
// A person marks "we changed how this works after walk N" (ospeli_maps_change_set). Walks 1 to N are
// before, later walks after. Each side is said as its range (lowest to highest, never an average);
// the difference is read from the ranges' ends, and where the ranges overlap it says so. Ospeli
// shows the difference; it never says whether the change worked.
export const CHANGE_CAVEAT = (n) => `Ospeli shows the difference. It does not say whether the change worked. ${n} ${n === 1 ? 'walk is one visit' : 'walks are a few visits'}, not every visit.`;

// The whole minutes a side's cell shows (sideWords): its low end and its high end ("at least"
// rounds down; under a minute shows as 0).
const shownMin = (sec, floor = false) => (sec < 60 ? 0 : floor ? Math.floor(sec / 60) : Math.round(sec / 60));
// "6 to 11 min", "8 min", "1 h 13 min to 1 h 47 min", "up to 2 min" (from under a minute); whole minutes.
function gapMinWords(lo, hi) {
  const a = lo ? minWords(lo * 60) : 'under 1 min'; const b = minWords(hi * 60);
  if (lo === hi) return a;
  if (!lo) return `up to ${b}`;
  return /^\d+ min$/.test(a) && /^\d+ min$/.test(b) ? `${a.replace(' min', '')} to ${b}` : `${a} to ${b}`;
}
// The difference between a "before" and an "after" span ({ n, min, max, maxAtLeast?, partly? }, seconds),
// worked out from the whole minutes the two cells show (review fix 2), so the sum a reader checks
// gives the same answer: range ends, smallest gap to largest gap; ranges that overlap or touch in
// whole minutes: no clear difference. A side of one walk says so (review fix 4).
// A side whose high end is a floor (the walk was paused during it: "at least", or "partly not seen")
// may really be longer (ospeli/ospeli#212). It is never called the shorter side: "cannot tell";
// when it is already the longer side, the difference is said "at least".
// what: the time the row is about ("the wait", "the hands-on time").
// Returns { dir: shorter | longer | same | overlap | unclear | none, text }.
// Since ospeli/ospeli#445 the before-and-after table no longer uses this for its Difference column
// (see compareDiff below); it stays for one-off readings of two spans.
export function diffWords(before, after, what = 'the wait') {
  if (!before?.n || !after?.n) return { dir: 'none', text: 'not timed on both sides' };
  const partly = [before, after].some((x) => x.maxAtLeast || x.partly) ? ' · partly not seen' : '';
  const one = [before.n === 1 ? '1 walk before' : null, after.n === 1 ? '1 walk after' : null].filter(Boolean);
  const from = one.length ? ` (${one.join(', ')})` : '';
  const [bl, bh] = [shownMin(before.min), shownMin(before.max, before.maxAtLeast)];
  const [al, ah] = [shownMin(after.min), shownMin(after.max, after.maxAtLeast)];
  // A side under a minute shows as "under 1 min" (#198 point 4): 60 s before and 30 s after is not
  // "shorter by 1 min". There a gap end of under a minute in seconds is said as "under 1 min".
  const fine = before.min < 60 || after.min < 60;
  const floorB = !!(before.maxAtLeast || before.partly); const floorA = !!(after.maxAtLeast || after.partly);
  const unclear = { dir: 'unclear', text: `cannot tell: part of ${what} was not seen${from}` };
  // atLeast: the longer side is a floor, so only the smallest gap holds, and only as "at least".
  const said = (dir, lo, hi, loSec, hiSec, atLeast = false) => {
    const [a, b] = fine ? [loSec < 60 ? 0 : lo, hiSec < 60 ? 0 : hi] : [lo, hi];
    if (atLeast) return a ? { dir, text: `${dir} by at least ${minWords(a * 60)}${partly}${from}` } : unclear;
    return { dir, text: `${dir}${b ? ` by ${gapMinWords(a, b)}` : ', by under 1 min'}${partly}${from}` };
  };
  if (before.n === 1 && after.n === 1) {
    const d = ah - bh;
    if (d === 0) return floorA || floorB ? unclear : { dir: 'same', text: `the same in whole minutes${partly}${from}` };
    if (d < 0 ? floorA : floorB) return unclear;
    const sec = Math.abs(after.max - before.max);
    return said(d < 0 ? 'shorter' : 'longer', Math.abs(d), Math.abs(d), sec, sec, d < 0 ? floorB : floorA);
  }
  if (ah < bl) return floorA ? unclear : said('shorter', bl - ah, bh - al, before.min - after.max, before.max - after.min, floorB);
  if (al > bh) return floorB ? unclear : said('longer', al - bh, ah - bl, after.min - before.max, after.max - before.min, floorA);
  return { dir: 'overlap', text: `ranges overlap: no clear difference${partly}` };
}

// The Difference column of the before-and-after table (ospeli/ospeli#445; decision record
// 2026-12-09-before-and-after-a-change, points 2 and 3). A handful of walks cannot carry "shorter" or
// "longer": with 1 walk a side and nothing changed, ranges apart read that way 94% of the time.
//   - under SIDE_MIN walks on either side: no direction anywhere, and how many more each side needs;
//   - from SIDE_MIN a side, only the walk total (Start to finish) is read, with the end count shared
//     with the dated chart (result-run.js): END_COUNT or more walks outside the other side's range is
//     a signal worth a closer look, said with the count; every other row shows its two ranges only;
//   - hands-on time never reads shorter or longer.
// dir: too-few | signal | no-signal | ranges | none; a signal also carries way: shorter | longer and count.
export function tooFewWords(nb, na) {
  const b = Math.max(0, SIDE_MIN - nb); const a = Math.max(0, SIDE_MIN - na);
  // Short, as it sits in every row's cell (a 9-step table still prints on one A4 page).
  const need = b && a ? `${b} more before, ${a} more after` : b ? `${b} more before` : `${a} more after`;
  return `too few walks to compare: ${need}`;
}
// The one step an action names (#445 points 2 and 6): read as the walk total is, on that step's wait
// before it on each walk. row: a compareModel row; its before and after carry the walk numbers.
export function namedStepDiff(row) {
  if (!row?.before || !row?.after) return row?.diff || { dir: 'none', text: 'not timed on both sides' };
  if (row.before.wait.maxAtLeast || row.after.wait.maxAtLeast || row.before.wait.partly || row.after.wait.partly) return { dir: 'unclear', text: 'cannot tell: part of the wait was not seen' };
  const secs = (sd) => sd.walks.map((n) => row.walks[n].waitSec);
  const [vb, va] = [secs(row.before), secs(row.after)];
  if (vb.length < SIDE_MIN || va.length < SIDE_MIN) return { dir: 'too-few', text: tooFewWords(vb.length, va.length) };
  const d = totalDiff(vb, va);
  return { ...d, text: d.text.replace('the walks after the change took less time', 'the waits after the change were shorter').replace('the walks after the change took more time', 'the waits after the change were longer') };
}
export const TOO_FEW = 'too few walks to compare';
// The line under the table while a side has fewer than SIDE_MIN walks (#445 points 1 and 4).
// On screen and in the copy text; on paper every cell says it already (a 9-step table stays one A4 page).
export const needLine = (nb, na) => `${tooFewWords(nb, na).replace(/^t/, 'T')}. Once each side has ${SIDE_MIN} walks, Ospeli says whether the two look clearly apart.`;
export const RANGES_ONLY = 'ranges only: a single step is not compared (see Start to finish)';
// before, after: each walk's seconds on that side (the walk total).
export function totalDiff(before, after) {
  const e = endCount(before, after);
  const n = before.length + after.length;
  if (e.count >= END_COUNT) {
    const way = e.dir === 'down' ? 'shorter' : 'longer';
    return { dir: 'signal', way, count: e.count, text: `a signal worth a closer look: ${e.count} of the ${n} walks sit outside the other side's range; the walks after the change took ${way === 'shorter' ? 'less' : 'more'} time` };
  }
  if (!e.dir) return { dir: 'no-signal', count: 0, text: `no clear difference: ${NEITHER_APART}` }; // #481 item 2
  return { dir: 'no-signal', count: e.count, text: `no clear difference: ${e.count} of the ${n} walks sit outside the other side's range; a signal needs ${END_COUNT}` };
}

// A span's ends by the one rounding rule (core/durations.js stepTime, #430; #481 item 1: the table
// keeps the rule printed on its page): "5 min 30 s to 6 min 40 s", "20 s to 30 s", "6 to 11 min",
// "9 min 59 s to 12 min", "1 h 13 min to 1 h 47 min". whole: whole minutes, as the monthly report
// says every time ("6 to 11 min", "up to 2 min" from under a minute); it prints no rounding rule.
function gapWords(lo, hi, whole = false) {
  const t = whole ? minWords : stepTime;
  const a = t(lo); const b = t(hi);
  if (a === b) return a;
  if (a === 'under 1 min') return `up to ${b}`;
  return /^\d+ min$/.test(a) && /^\d+ min$/.test(b) ? `${a.replace(' min', '')} to ${b}` : `${a} to ${b}`;
}
// One side's span in a cell, kept short: "10 to 13 min", "3 min 20 s" (when every walk gives the same
// time by the rule), "at least 8 min", "… · partly not seen", "(on 1 of 2 walks)".
// whole: the monthly report's whole minutes (above).
export function sideWords(sp, of = null, { whole = false } = {}) {
  if (!sp?.n) return 'not timed';
  const t = whole ? minWords : stepTime;
  const count = of && sp.n < of ? ` (on ${sp.n} of ${of} walks)` : '';
  const hi = sp.maxAtLeast ? atLeastWords(sp.max) : t(sp.max);
  const text = t(sp.min) === t(sp.max) ? hi : sp.maxAtLeast ? `${t(sp.min)} to ${hi}` : gapWords(sp.min, sp.max, whole);
  return `${text}${count}${sp.partly ? ' · partly not seen' : ''}`;
}
const walkNos = (ns) => (ns.length === 1 ? `walk ${ns[0]}` : `walks ${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`);
const countWalks = (n) => `${n} ${n === 1 ? 'walk' : 'walks'}`;
// "walk 3", "walks 1 and 2", "walks 1 to 4".
const walksFromTo = (a, b) => (a === b ? `walk ${a}` : b === a + 1 ? `walks ${a} and ${b}` : `walks ${a} to ${b}`);
// The line beside "Remove the mark": what counts as before and after. count: the walks on the map.
// movedOn (#445 point 5): the day the mark was moved once a walk after it existed, in words; said after.
export function changeLine(afterWalk, count, movedOn = '') {
  const n = Math.min(afterWalk, count);
  const before = `${walksFromTo(1, n)} ${n === 1 ? 'is' : 'are'} before it`;
  const moved = movedOn ? ` Mark moved on ${movedOn}, after a walk after it had been made.` : '';
  return `${n < count ? `Change marked after walk ${n}: ${before}, ${walksFromTo(n + 1, count)} after.` : `Change marked after walk ${n}: ${before}. The next walk will be the first after the change.`}${moved}`;
}
// #445 point 5 (the mark is a record): what changed, one pick from a fixed list (no free text), stored as
// these keys (core-process.js ospeli_maps_change_set lists the same); the direction a person expected.
export const CHANGE_WHAT = { staffing: 'Staffing', 'room-layout': 'Room or layout', 'step-order': 'Order of steps', equipment: 'Equipment', 'booking-times': 'Booking times', other: 'Something else' };
export const CHANGE_EXPECT = { shorter: 'Shorter', longer: 'Longer', 'not-sure': 'Not sure' };
// The record in words: "Change marked 17 Dec by Outpatient manager: Order of steps; expected Seen by
// nurse to be shorter." mark: ospeli_maps_get's changeMark; list: the step list (for the step's name);
// day: the date in words. An expectation only, never a finding: nothing here says whether it worked.
export function markWords(mark, list, day) {
  if (!mark || !mark.at) return '';
  const who = mark.roleName ? ` by ${mark.roleName}` : '';
  const what = CHANGE_WHAT[mark.what] ? `: ${CHANGE_WHAT[mark.what]}` : '';
  // A picked step later taken off the map is named as such, never as the whole walk (lead read).
  const step = mark.stepId ? (list || []).find((s) => s.id === mark.stepId)?.name || 'a step no longer on the map' : '';
  const dir = CHANGE_EXPECT[mark.expect] ? mark.expect : '';
  const exp = dir === 'shorter' || dir === 'longer' ? `expected ${step || 'the walk'} to be ${dir}`
    : dir === 'not-sure' ? (step ? `expected ${step} to change, not sure which way` : 'not sure which way it will go')
      : step ? `expected ${step} to change` : '';
  return `Change marked ${day(mark.at)}${who}${what}${exp ? `; ${exp}` : ''}.`;
}

// The before-and-after table. list: the saved step list; records: one per walk, in walk order;
// rg: ospeli_maps_get's range (usable and complete walks); afterWalk: the mark.
// Returns { both: false, line } while one side has no walk, else { both: true, before, after,
// heads, rows, totals, caveat }. Each row: { kind, stepId?, order?, name, role, beforeText,
// afterText, diff, before, after } (spans in seconds, for data-sec and the CSV).
export function compareModel({ list, records, rg, afterWalk, movedOn = '', record = '' }) {
  const usable = records.map((r, k) => rg.walks[k]?.usable !== false && !r.clockMoved);
  const side = (after) => records.map((_, k) => k).filter((k) => usable[k] && ((k + 1 > afterWalk) === after));
  const bk = side(false); const ak = side(true);
  // Too few walks on a side for any direction (#445): said on every row that has both sides.
  const few = bk.length < SIDE_MIN || ak.length < SIDE_MIN;
  // Each cell says it briefly; how many more walks each side needs is said once under the table.
  const tooFew = { dir: 'too-few', text: TOO_FEW };
  if (!bk.length || !ak.length) {
    return { both: false, line: ak.length ? `${changeLine(afterWalk, records.length, movedOn)} No walk before the change can be compared.` : changeLine(afterWalk, records.length, movedOn) };
  }
  // Every timed step of every usable walk lands in exactly one row (#189 night 5 item 2), so each
  // side's rows add up, walk by walk, to that walk's waiting and hands-on: a list step's first time
  // on a walk is its own row; its later times on that walk (done again) are the row under it; a
  // step not on the list is its own row under the list step it followed. Each row keeps, per walk,
  // the wait before the step, the time it stood still and the hands-on, in seconds (walks).
  const add = (row, n, x) => {
    const o = row.walks[n] || (row.walks[n] = { waitSec: 0, stoodSec: 0, workSec: 0, interruptions: 0, times: 0, paused: false, workPaused: false, reasons: [], moment: true, clockStart: false });
    // A moment and the tap that started the clock (crew night 15); a step after the visit (#213 point 5).
    o.moment = o.moment && x.moment; o.clockStart = o.clockStart || x.clockStart; if (x.afterVisit) row.afterVisit = true;
    o.waitSec += x.waitBeforeSec; o.stoodSec += x.stoppedSec; o.workSec += x.workSec; o.interruptions += x.interruptions; o.times += 1;
    o.paused = o.paused || x.waitNotSeenSec > 0; o.workPaused = o.workPaused || x.workNotSeenSec > 0;
    const rs = waitReasonText(x.rec.waitReason); if (rs) o.reasons.push(rs);
  };
  const stepRows = new Map(list.map((st, i) => [st.id, { kind: 'step', stepId: st.id, order: i + 1, name: st.name, role: st.role, ...(st.afterVisit ? { afterVisit: true } : {}), walks: {} }]));
  const againRows = new Map(list.map((st, i) => [st.id, { kind: 'again', stepId: st.id, order: i + 1, name: st.name, role: st.role, walks: {} }]));
  const extras = new Map(); // anchor step id ('' first) -> Map(key -> row)
  records.forEach((r, k) => {
    if (!usable[k]) return;
    let anchor = '';
    const items = walkItems(list, r);
    // As the walk-by-walk table: steps after the visit are apart only where the walk has visit steps.
    const apart = items.some((x) => !x.afterVisit);
    for (const x of items.map((y) => (apart ? y : { ...y, afterVisit: false }))) {
      if (x.onList) { anchor = x.stepId; add(x.again ? againRows.get(x.stepId) : stepRows.get(x.stepId), k + 1, x); continue; }
      const key = `${x.name}\u0000${x.role}`;
      const at = extras.get(anchor) || extras.set(anchor, new Map()).get(anchor);
      add(at.get(key) || at.set(key, { kind: 'extra', name: x.name, role: x.role, walks: {} }).get(key), k + 1, x);
    }
  });
  const sideOf = (row, ks) => {
    const on = ks.map((k) => k + 1).filter((n) => row.walks[n]);
    if (!on.length) return null;
    const v = on.map((n) => row.walks[n]);
    return { walks: on, happened: on.length, wait: spanOf(v.map((o) => [o.waitSec, o.paused])), work: spanOf(v.map((o) => [o.workSec, o.workPaused])),
      moment: v.every((o) => o.moment && !o.workSec), clockStart: v.every((o) => o.clockStart && o.times === 1),
      stood: on.filter((n) => row.walks[n].interruptions).map((n) => [n, row.walks[n]]) };
  };
  const stoodText = (sd, n) => (sd.stood.length ? ` · ${sd.stood.map(([w, o]) => `${o.stoodSec ? `stood still ${stoodWords(o.stoodSec)}, ` : ''}interrupted ${o.interruptions} ${o.interruptions === 1 ? 'time' : 'times'}${n > 1 ? ` on walk ${w}` : ''}`).join('; ')}` : '');
  const reasonsOf = (row) => {
    const said = Object.entries(row.walks).flatMap(([n, o]) => o.reasons.map((t) => [Number(n), t]));
    if (!said.length) return null;
    return said.every((x) => x[1] === said[0][1]) ? `Reason recorded on ${walkNos([...new Set(said.map((x) => x[0]))])}: ${said[0][1]}` : `Reasons recorded: ${said.map(([n, t]) => `walk ${n}, ${t}`).join('; ')}`;
  };
  const rows = [];
  // One side's words for a row: a step after the visit as the walk-by-walk table says it, never a
  // "wait" (#213 point 5); the tap that started the clock, "The clock started here"; a moment has
  // no hands-on, so it says "a moment" (crew night 15). n: the walks on that side (null: some walks only).
  const sideText = (row, sd, n) => {
    const count = n && sd.happened < n ? ` (on ${sd.happened} of ${n} walks)` : '';
    if (row.afterVisit) return afterVisitText(sideWords(sd.wait), sideWords(sd.work), count) + stoodText(sd, n || sd.walks.length);
    if (sd.clockStart) return `${CLOCK_START}${count}`;
    return `wait ${sideWords(sd.wait, n)} · ${sd.moment ? MOMENT_WORD : sideWords(sd.work)}${stoodText(sd, n || sd.walks.length)}`;
  };
  // A step after the visit is in no visit figure and has no wait to compare; nor has the clock's start.
  const diffOf = (row, b, a, none) => (row.afterVisit ? { dir: 'none', text: 'after the visit, not compared' }
    : b && a && b.clockStart && a.clockStart ? { dir: 'none', text: 'the clock started here, nothing to compare' }
      : b && a ? (few ? tooFew : { dir: 'ranges', text: RANGES_ONLY }) : { dir: 'none', text: none });
  const listedRow = (row) => {
    const b = sideOf(row, bk); const a = sideOf(row, ak);
    const cell = (sd, n) => (!sd ? 'did not happen' : sideText(row, sd, n));
    return { ...row, before: b, after: a, reasonText: reasonsOf(row),
      againText: Object.keys(againRows.get(row.stepId).walks).length ? `Done again on ${walkNos(Object.keys(againRows.get(row.stepId).walks).map(Number))}` : null,
      beforeText: cell(b, bk.length), afterText: cell(a, ak.length),
      diff: diffOf(row, b, a, b ? 'did not happen after the change' : a ? 'did not happen before the change' : 'did not happen') };
  };
  // A row that is on some walks only: the step not on the list, and a list step's later times.
  const someRow = (row) => {
    const b = sideOf(row, bk); const a = sideOf(row, ak);
    const text = (sd) => (sd ? `on ${walkNos(sd.walks)}: ${sideText(row, sd, null)}` : 'not on these walks');
    return { ...row, before: b, after: a, beforeText: text(b), afterText: text(a), reasonText: reasonsOf(row),
      diff: diffOf(row, b, a, b ? 'only before the change' : 'only after the change') };
  };
  const pushExtras = (anchor) => { for (const row of (extras.get(anchor) || new Map()).values()) rows.push(someRow(row)); };
  pushExtras('');
  list.forEach((st) => {
    rows.push(listedRow(stepRows.get(st.id)));
    if (Object.keys(againRows.get(st.id).walks).length) rows.push(someRow(againRows.get(st.id)));
    pushExtras(st.id);
  });
  // Totals over the walks walked to the end, from each walk's own numbers. The column head counts
  // every walk on that side, so a total over fewer walks says its own base (#213 point 4).
  const full = (ks) => ks.filter((k) => rg.walks[k]?.complete !== false);
  const tot = (ks, pick) => spanOf(full(ks).map((k) => pick(rg.walks[k])));
  const baseOf = (ks) => (full(ks).length < ks.length ? ` (${full(ks).length} of ${countWalks(ks.length)}, walked to the end)` : '');
  const totText = (sp, ks) => (sp.n ? `${sideWords(sp)}${baseOf(ks)}` : 'no walk walked to the end');
  // Only the walk total is read (#445), on the walks walked to the end on each side; hands-on never
  // reads as shorter or longer (a shorter hands-on time may be less care).
  const readTotal = (label, ks, pick) => {
    const [vb, va] = ks.map((k) => full(k).map((i) => pick(rg.walks[i])[0]));
    if (few) return tooFew;
    if (vb.length < SIDE_MIN || va.length < SIDE_MIN) return { dir: 'too-few', text: tooFewWords(vb.length, va.length) };
    if (label === 'Start to finish') return totalDiff(vb, va);
    return { dir: 'ranges', text: label === 'Hands-on in all' ? 'ranges only: hands-on time is not compared (less of it can mean less care)' : 'ranges only: the walk total is compared on Start to finish' };
  };
  const totals = [['Start to finish', (w) => [w.elapsedSec, false]], ['Waiting in all', (w) => [w.waitSec, w.waitNotSeenSec > 0]], ['Hands-on in all', (w) => [w.workSec, w.workNotSeenSec > 0]]]
    .map(([label, pick]) => {
      const b = tot(bk, pick); const a = tot(ak, pick);
      return { label, before: b, after: a, beforeText: totText(b, bk), afterText: totText(a, ak), ...(baseOf(bk) ? { beforeBase: full(bk).length } : {}), ...(baseOf(ak) ? { afterBase: full(ak).length } : {}),
        diff: b.n && a.n ? readTotal(label, [bk, ak], pick) : { dir: 'none', text: `not compared: no walk walked to the end ${b.n ? 'after' : a.n ? 'before' : 'on either side of'} the change` } };
    });
  return { both: true, afterWalk, movedOn, record, line: changeLine(afterWalk, records.length, movedOn), before: { walks: bk.map((k) => k + 1) }, after: { walks: ak.map((k) => k + 1) },
    heads: [`Before (${countWalks(bk.length)})`, `After (${countWalks(ak.length)})`, 'Difference in the wait'],
    rows, totals, need: few ? needLine(bk.length, ak.length) : null, caveat: CHANGE_CAVEAT(bk.length + ak.length) };
}

// The positions (in walkItems) of a walk's longest wait or waits. longest: that walk's entries in
// ospeli_maps_get's range.walks[n].longest ({ key, waitSec }), keyed by step id or "off:<name>", or
// walksLongest's (before: true, whose waitSec is the wait before the step, stood-still time left out).
export function longestPositions(items, longest) {
  const out = [];
  for (const l of longest || []) {
    const hit = items.find((x) => !out.includes(x.p) && (x.stepId || `off:${x.name}`) === l.key && (l.before ? x.waitBeforeSec : x.waitSec) === (l.ownWaitSec ?? l.waitSec));
    if (hit) out.push(hit.p);
  }
  return out;
}

// The table: one row per list step, in list order, with one cell per walk; a step not on the list
// is its own row under the list step it followed on its walk (at the top when it came first).
// Each cell keeps the seconds; a list step done more than once on a walk adds its times together.
export function resultTable(list, records) {
  const perWalk = records.map((r) => walkItems(list, r));
  const rows = [];
  const extrasAfter = new Map(); // list step id (or '') -> off-list rows
  perWalk.forEach((items, w) => {
    let anchor = '';
    for (const x of items) {
      if (x.onList) { anchor = x.stepId; continue; }
      const cells = records.map((_, k) => (k === w ? cellOf([x], records[k], null) : { status: 'not-on-walk' }));
      const row = { kind: 'extra', name: x.name, role: x.role, walk: w + 1, after: anchor || null, cells, ...(x.afterVisit ? { afterVisit: true } : {}), ...(x.moment ? { moment: true } : {}) };
      (extrasAfter.get(anchor) || extrasAfter.set(anchor, []).get(anchor)).push(row);
    }
  });
  rows.push(...(extrasAfter.get('') || []));
  list.forEach((st, i) => {
    rows.push({ kind: 'step', order: i + 1, stepId: st.id, name: st.name, role: st.role, ...(st.again ? { marked: true } : {}), ...(st.afterVisit ? { afterVisit: true } : {}), ...(st.moment ? { moment: true } : {}),
      cells: records.map((r, k) => cellOf(perWalk[k].filter((x) => x.stepId === st.id), r, st.id, k > 0 && isInfoInWait(st))) });
    rows.push(...(extrasAfter.get(st.id) || []));
  });
  return rows;
}
// leftOut: a call, message or form walk 1 added inside a wait, which later walks' lists leave out
// (#259 point 2): untimed there, it was not on that walk, not missed.
function cellOf(at, rec, stepId, leftOut = false) {
  if (!at.length) {
    if (stepId && (rec.didNotHappen || []).includes(stepId)) return { status: 'did-not-happen' };
    if (leftOut && !(rec.notTimed || []).includes(stepId)) return { status: 'not-on-list' };
    return { status: 'not-timed' };
  }
  const sum = (k) => at.reduce((n, x) => n + (x[k] || 0), 0);
  // waitSec: the wait before the step, the time it stood still apart (stoppedSec; #180 point 2).
  const reason = at.map((x) => waitReasonText(x.rec.waitReason)).find(Boolean);
  const stop = at.map((x) => waitReasonText(x.rec.stopReason)).find(Boolean);
  return { status: 'timed', times: at.length, ...(reason ? { reason: `Reason recorded on the walk: ${reason}` } : {}), ...(stop ? { stopReason: `What stopped it, recorded on the walk: ${stop}` } : {}),
    each: at.map((x) => ({ waitSec: x.waitBeforeSec, workSec: x.workSec, waitNotSeenSec: x.waitNotSeenSec, workNotSeenSec: x.workNotSeenSec, interruptions: x.interruptions, stoppedSec: x.stoppedSec, noted: x.noted, notedAt: x.notedAt, ...(x.unsure ? { unsure: true } : {}), ...(x.moment ? { moment: true } : {}), ...(x.clockStart ? { clockStart: true } : {}) })),
    ...(at.every((x) => x.moment) ? { moment: true } : {}), ...(at.length === 1 && at[0].clockStart ? { clockStart: true } : {}), waitSec: sum('waitBeforeSec'), workSec: sum('workSec'), waitNotSeenSec: sum('waitNotSeenSec'), workNotSeenSec: sum('workNotSeenSec'),
    interruptions: sum('interruptions'), stoppedSec: sum('stoppedSec'), noted: sum('noted'),
    // Said for the one time only: a step done more than once says each time's own notes and marks (each), never a sum.
    notedAt: at.length === 1 ? at[0].notedAt : null, ...(at.some((x) => x.unsure) ? { unsure: true } : {}) };
}

// A cell in words (#218, #228): the wait by the one rule for a wait ("wait 9 s", "wait 1 min 31 s", "wait 13 min"), the
// hands-on in whole minutes or seconds under a minute: "wait 13 min · 4 min", "did not happen", "not timed".
// The wait is the wait before the step; time the step stood still once started is said apart
// (#180 point 2): "wait 5 min · 4 min · stood still 3 min, interrupted 1 time".
// A step done more than once on a walk says each time on its own, so no wait reads longer than
// the walk's longest wait: "1st: wait 13 min · 15 min; 2nd: wait 5 min · 6 min".
// 1st, 2nd, 3rd, 4th … 11th, 12th, 13th … 21st, 22nd, 23rd (#192 point 4: not "21th").
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
// Every wait, the longest or not, by the one rule the headline uses (#228, result-words.js waitWords):
// seconds under 10 minutes, whole minutes from 10 minutes up (#430).
function onceWords(c) {
  if (c.clockStart) return CLOCK_START;
  const wait = c.waitNotSeenSec > 0 ? atLeastWait(c.waitSec) : waitWords(c.waitSec);
  // Hands-on and the time a step stood still follow the rule a wait follows (#228; #168; one rule, #329:
  // core/durations.js stepTime): seconds under 10 minutes, so rows of 2 min 30 s add up to the total beside them.
  const work = c.moment && !c.workSec ? MOMENT_WORD : c.workNotSeenSec > 0 ? atLeastWait(c.workSec) : waitWords(c.workSec);
  const times = c.interruptions ? `interrupted ${c.interruptions} ${c.interruptions === 1 ? 'time' : 'times'}` : '';
  const stood = c.interruptions ? ` · ${c.stoppedSec ? `stood still ${waitWords(c.stoppedSec)}, ` : ''}${times}` : '';
  return `wait ${wait} · ${work}${stood}${notedTail(c)}${unsureTail(c)}`;
}
// "Mark a moment" during this wait (#219), after the cell's other words: " · 1 time noted during this wait".
// When the walk kept how far into the wait each was made (#223 item 1): " · noted 4 and 11 min into this wait".
const notedTail = (c) => (c.noted > 0 ? ` · ${notedWords(c.noted, c.notedAt)}` : '');
// "Time unsure" (#124 item 4), last on the cell: the times beside it are as tapped.
const unsureTail = (c) => (c.unsure ? ` · ${UNSURE_WORDS}` : '');
export const UNSURE_WORDS = 'time unsure';
export function cellWords(c) {
  if (c.status === 'did-not-happen') return 'did not happen';
  if (c.status === 'not-timed') return 'not timed';
  if (c.status === 'not-on-list') return 'not on this walk'; // #259 point 2: left out of this walk's list
  if (c.status === 'not-on-walk') return '–';
  if (c.times > 1 && c.each) return c.each.map((x, i) => `${ordinal(i + 1)}: ${onceWords(x)}`).join('; ');
  return onceWords(c);
}
// A row's cell as the table, Copy as text and print say it. A step after the visit is not a wait
// before a step: how long after the visit it started and what it took (Domain lead, 28 Nov).
// Done more than once on a walk: the usual words.
export function rowCellWords(r, c) {
  if (r.afterVisit && c.status === 'timed' && !(c.times > 1)) return `${afterVisitText(waitWords(c.waitSec), waitWords(c.workSec))}${notedTail(c)}${unsureTail(c)}`;
  return cellWords(c);
}

// The steps not on the list and the list steps done again, walk by walk, never dropped.
export function extrasOf(list, records) {
  const extra = []; const again = []; const marked = []; let againSec = 0; let againTimes = 0;
  records.forEach((r, w) => {
    const items = walkItems(list, r);
    for (const x of items) if (!x.onList) extra.push({ walk: w + 1, name: x.name, role: x.role, waitSec: x.waitSec, workSec: x.workSec, after: items.slice(0, x.p).reverse().find((y) => y.onList)?.name || null });
    const counts = new Map();
    for (const x of items) if (x.onList) counts.set(x.stepId, (counts.get(x.stepId) || 0) + 1);
    for (const [id, n] of counts) if (n > 1) again.push({ walk: w + 1, stepId: id, name: list.find((s) => s.id === id)?.name, times: n });
    // Marked on the walk as done again and not already counted above (a first walk keeps it as its own list step).
    for (const x of items) if (x.marked && !x.again) marked.push({ walk: w + 1, name: x.name, role: x.role, waitSec: x.waitSec, workSec: x.workSec });
    for (const x of items) if (x.marked || x.again) { againSec += x.workSec; againTimes += 1; }
  });
  const steps = (n) => `${n} ${n === 1 ? 'step' : 'steps'}`;
  const words = [extra.length ? `${extra.length} extra ${extra.length === 1 ? 'step' : 'steps'}` : null, again.length + marked.length ? `${steps(again.length + marked.length)} done again` : null].filter(Boolean).join(', ');
  // againSec: the hands-on time of every step time that was a second or later time, or marked so on the walk.
  return { extra, again, marked, againSec, againTimes, words };
}

// A step done again, on its own line on the first result (#182, Builder's note of 27 Nov, item 1):
// "Done again: Cannula or prep, 2 times, 6 min hands-on after the first time." Per walk, each step
// that was done again (a list step timed twice, or a step marked done again on the walk): the times
// it was done on that walk, and the hands-on of the times after the first (extrasOf's againSec).
// With two or more walks the walk is named. Null when no step was done again.
export function againLines(list, records) {
  const bits = [];
  records.forEach((r, w) => {
    const groups = new Map();
    for (const x of walkItems(list, r)) {
      const key = x.name;
      const g = groups.get(key) || groups.set(key, { name: x.name, times: 0, againSec: 0, again: 0 }).get(key);
      g.times += 1;
      if (x.marked || x.again) { g.again += 1; g.againSec += x.workSec; }
    }
    for (const g of groups.values()) {
      if (!g.again) continue;
      const times = Math.max(g.times, g.again + 1);
      bits.push(`${g.name}${records.length > 1 ? ` on walk ${w + 1}` : ''}, ${times} times, ${minWords(g.againSec)} hands-on after the first time`);
    }
  });
  return bits.length ? `Done again: ${bits.join('; ')}.` : null;
}

// Where a step's name and role came from (#170 point 2), as recorded on the walk: chosen, list
// (the step the list offered next, kept without the person choosing it) or typed. Null when the
// walk did not record it (a walk from before the fields existed, or a repeat walk, whose names are
// the map's own list). A name or role changed on the map after the walk is no longer the list's
// words: Edit map does not clear the field (reported to the Builder), so a "list" name that is not
// on the department's list, or a "list" role that is none of its roles, is not said to be the list's.
export function sourceOf(x, department) {
  const v = walkVocab(deptIdOf(department));
  const s = x.rec || {};
  const names = v ? [...v.steps, ...v.later].map((y) => y[0]) : null;
  const roles = v ? [...v.steps, ...v.later].map((y) => y[1]).filter(Boolean) : null;
  const name = s.nameFrom === 'list' && names && !names.includes(x.name) ? null : s.nameFrom || null;
  const role = s.roleFrom === 'list' && roles && !roles.includes(x.role) ? null : s.roleFrom || null;
  return { name, role };
}
// The one line that says how many step names (and roles) came from the list without the person
// walking choosing them: "5 of 8 step names came from the list and were not confirmed on the walk."
// Only the walks that recorded where names came from are counted; with two or more walks they are
// named. Null when no name and no role came from the list, or no walk recorded it.
export function sourceLine(list, records, department) {
  const used = []; let steps = 0; let names = 0; let roles = 0;
  records.forEach((r, w) => {
    if (!r.steps.some((s) => s.nameFrom || s.roleFrom)) return;
    used.push(w + 1);
    for (const x of walkItems(list, r)) {
      const src = sourceOf(x, department);
      steps += 1; if (src.name === 'list') names += 1; if (src.role === 'list') roles += 1;
    }
  });
  if (!names && !roles) return null;
  const lead = records.length > 1 ? `On ${walkNos(used)}, ` : '';
  // One sentence, kept short for a phone: names and roles together when both came from the list.
  const of = (n, what) => `${n} of ${steps} ${what}`;
  const out = names && roles ? `${of(names, 'step names')} and ${of(roles, 'roles')} came from the list and were not confirmed on the walk.`
    : names ? `${of(names, 'step names')} came from the list and ${names === 1 ? 'was' : 'were'} not confirmed on the walk.`
      : `${of(roles, steps === 1 ? 'role' : 'roles')} came with the list step and ${roles === 1 ? 'was' : 'were'} not chosen on the walk.`;
  return `${lead}${out}`;
}
// Which steps kept the list's name or role (#170 point 2, "with those steps drawn apart"): a label in
// words on the step's own row, so the reader knows which steps, not only how many. Map of list step
// id -> "Name and role from the list, not confirmed"; with two or more walks the walks are named.
// A walk that did not record where names came from adds nothing (sourceOf).
export function listMarks(list, records, department) {
  const at = new Map(); // stepId -> { name: [walk numbers], role: [walk numbers] }
  records.forEach((r, w) => {
    for (const x of walkItems(list, r)) {
      if (!x.onList) continue;
      const src = sourceOf(x, department);
      const e = at.get(x.stepId) || at.set(x.stepId, { name: [], role: [] }).get(x.stepId);
      if (src.name === 'list' && !e.name.includes(w + 1)) e.name.push(w + 1);
      if (src.role === 'list' && !e.role.includes(w + 1)) e.role.push(w + 1);
    }
  });
  const on = (ns) => (records.length > 1 ? ` on ${walkNos(ns)}` : '');
  const out = new Map();
  for (const [id, { name, role }] of at) {
    if (!name.length && !role.length) continue;
    const same = name.length && name.join() === role.join();
    const text = same ? `Name and role from the list${on(name)}` : [name.length ? `Name from the list${on(name)}` : null, role.length ? `${name.length ? 'role' : 'Role'} from the list${on(role)}` : null].filter(Boolean).join('; ');
    out.set(id, `${text}, not confirmed`);
  }
  return out;
}
// One line on every walked result and its print (#170 point 6): a list name such as "Safety
// questions" kept by a habitual tap must not read as proof that a check was done.
export function lookLine(count, department) {
  const what = walkVocab(deptIdOf(department))?.follows || 'one visit';
  return `${count > 1 ? 'Each walk is a timed look' : 'A timed look'} at ${what}. It does not show that any check was or was not done.`;
}
// Names checked at Finish (Builder, 28 Nov): on a walk where the person who walked said at "Check
// the names" that the names match what they saw, the record says namesConfirmed (core/walk.js
// recordFromWalk), or its steps say "confirmed" (a one-walk map's own steps). Said once: "Step names
// were checked at the end of the walk." With two or more walks, the walks are named. Null when none.
export function confirmedLine(list, records) {
  const ns = records.map((r, w) => (r.namesConfirmed || r.steps.some((s) => s.nameFrom === 'confirmed' || s.roleFrom === 'confirmed') ? w + 1 : null)).filter(Boolean);
  if (!ns.length) return null;
  return `Step names were checked at the end of ${records.length === 1 ? 'the walk' : walkNos(ns)}.`;
}
// A department's id from its id or its name ("Imaging" -> "imaging"), for the list check above.
const deptIdOf = (d) => (walkVocab(d) ? d : walkVocab(String(d || '').toLowerCase()) ? String(d).toLowerCase() : null);

// The Result header's dates for two or more walks (#242): first to last start, as a range in the
// device's own format, on the site's clock. A walk with no start time (an imported or older record) is left out; with
// none left, nothing is said, never "Invalid Date" or a throw.
export function walksDatesText(walks, f) {
  const ts = (walks || []).map((w) => Date.parse(w?.startedAt)).filter((t) => Number.isFinite(t));
  return ts.length ? siteDateRange(Math.min(...ts), Math.max(...ts), { day: 'numeric', month: 'short', year: 'numeric' }, f) : '';
}

// Which walks show as table columns: the newest `max`, oldest first. Returns walk indexes (from 0).
export function newestWalks(count, max) {
  const from = Math.max(0, count - max);
  return Array.from({ length: count - from }, (_, i) => from + i);
}
// "Showing walks 2 to 4 of 4. Print and CSV hold all of them." Null when every walk shows.
export function columnsNote(count, max, { where = 'phone' } = {}) {
  if (count <= max) return null;
  const from = count - max + 1;
  return where === 'print' ? `Showing the newest ${max} walks (${from} to ${count} of ${count}). The CSV holds all of them.`
    : `Showing walks ${from} to ${count} of ${count}. Print and CSV hold all of them.`;
}

// ---- CSV ----
// Every field is quoted. A cell that a spreadsheet would read as a formula (it begins with =, +,
// -, @, a tab or a carriage return, also after leading spaces of any kind, which some spreadsheets
// drop first) gets a ' in front, so it is shown as text and never run.
export function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[\s\u00a0\u3000\ufeff]*[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export const CSV_HEAD = ['map', 'department', 'walk number', 'walk date', 'step order', 'step', 'role', 'on list', 'wait seconds', 'hands-on seconds', 'not-seen seconds', 'interrupted count', 'stood still seconds (not in wait seconds)', 'done again', 'status', 'walk usable', 'before or after the change', 'change mark moved on', 'change mark', 'walk waiting in all seconds (waits plus stood still)', 'walk waiting in all as the Result says it', 'after the visit', 'moment', 'noted during the wait', 'only a call, message or form', 'name from', 'role from', 'wait reason (recorded on the walk)', 'last stop reason (recorded on the walk)', 'step name typed',
  // #124 item 5 and #223 item 1 (panel night list, 28 Dec 2026): added after every column above, which keep their order.
  'step start (seconds from walk start)', 'step end (seconds from walk start)', 'time unsure', 'noted at (seconds into the wait)', 'clock moved'];
// The file's last row (#124 item 5): what every time in it is.
export const CSV_CLOSING = 'Each time is the moment the observer tapped.';
// Whether a walk's times can be used (#191 point 3), as the Result tab says it: a walk whose clock
// moved back is left out of every range, a walk stopped early out of the totals.
export const walkUsableWord = (r) => (r.clockMoved ? 'clock moved back' : r.stoppedEarly ? 'stopped early' : 'yes');
// One row per walk per step, in the order the steps happened, with each list step that did not
// happen or was not timed on that walk (no seconds) in its place by its list number (#293). dateOf: the walk's date as YYYY-MM-DD.
// afterWalk: the change a person marked (ospeli_maps_change_set); each row says before or after it.
// name from, role from (#170 point 2): chosen, list, typed or confirmed, as sourceOf says it; "not recorded" for a
// timed step whose walk did not record it (a walk from before the fields existed, a repeat walk); empty for a step not timed.
// deptId: the department's id, for the list the names are checked against (department is its name).
// wait seconds (#198 point 1): the wait before the step, as the table says it; the time the step stood
// still after an interruption is its own column, so a row's wait plus its stood-still time is the
// waiting it adds to its walk. after the visit: the step was timed after the patient or item left.
// noted during the wait (#219): how many times "Mark a moment" was tapped during the wait before the
// step, 0 when none; empty for a step not timed, as the other counts.
// walk waiting in all (#430): the walk's one waiting total (walkWaiting), in seconds and in the words
// the Result says it ("at least 3 min" for a walk paused during a wait), the same on each of its rows.
// only a call, message or form (#219 point 2): the tick, for every step: no, yes, or "yes (read as part of
// the wait it happened in)" for a step the person walking added themselves, which the longest wait holds whole.
// moment (crew night 15): yes for a one-tap step with no hands-on time, "yes (the clock started here)" for the
// arrival tap a walk's clock started at (its wait seconds are 0 because nothing was timed before it), else no.
const NOT_RECORDED = 'not recorded';
// step start, step end (#124 item 5): whole seconds from the walk's start (its clock's start), as the record keeps them; empty
// on a walk saved before they were kept, on a step whose time was changed by hand and on a step not timed. Never a clock time.
// time unsure (#124 item 4): yes or no for a timed step. noted at (#223 item 1): how far into the wait before the step
// each note was made, in seconds, "240; 660"; "not recorded" where the walk kept only the count; empty with no note.
// clock moved: yes when the device clock moved back during that walk, on every row of the walk.
const tapCells = (rec) => [rec.startSec ?? '', rec.endSec ?? '', rec.unsure ? 'yes' : 'no',
  rec.notedInWait > 0 ? (rec.notedAtSec?.length === rec.notedInWait ? rec.notedAtSec.join('; ') : NOT_RECORDED) : ''];
// change mark moved on (#445 point 5): the date the mark was moved after a walk after it existed, on every row; empty otherwise.
// change mark (#445 point 5): the mark's record in words (markWords, dated as YYYY-MM-DD), on every row; empty otherwise.
export function csvOf({ title, department, list, records, dateOf, afterWalk = null, deptId = null, movedAt = null, mark = null }) {
  const lines = [CSV_HEAD.map(csvCell).join(',')];
  const markText = afterWalk ? markWords(mark, list, dateOf) : '';
  records.forEach((r, w) => {
    const items = walkItems(list, r);
    const side = afterWalk ? (w + 1 <= afterWalk ? 'before' : 'after') : '';
    // The walk's one waiting total (#430, walkWaiting), on each of its rows: the figure the Result says.
    const wt = walkWaiting(list, r);
    const moved = r.clockMoved ? 'yes' : 'no';
    const row = (o, tail, taps = ['', '', '', '']) => lines.push([title, department || '', w + 1, dateOf(r.startedAt), ...o, walkUsableWord(r), side, afterWalk && movedAt ? dateOf(movedAt) : '', markText, wt.sec, wt.words, ...tail, ...taps, moved].map(csvCell).join(','));
    // "step order" is the step's number on the list (core/walk-order.js listNumber, #293): the number the
    // walk, the bars, the table and Copy as text give it; "not on the list" for a step that is not (the
    // screens' "+", in words: a cell starting with + would need the formula guard's '). A list step
    // that did not happen or was not timed on this walk keeps its number and its place: its row comes
    // before the first step of the walk with a higher number.
    const ids = list.map((st) => st.id);
    const missing = list.map((st, i) => ({ st, n: i + 1 })).filter(({ st }) => !items.some((x) => x.stepId === st.id));
    // A call walk 1 added inside a wait, left out of a later walk's list, says "not on this walk", as the table does (#259 point 2).
    const untimedWord = (st) => ((r.didNotHappen || []).includes(st.id) ? 'did not happen' : w > 0 && isInfoInWait(st) && !(r.notTimed || []).includes(st.id) ? 'not on this walk' : 'not timed');
    const untimedRow = ({ st, n }) => row([n, st.name, st.role, 'yes', '', '', '', '', '', 'no', untimedWord(st)], [st.afterVisit ? 'yes' : 'no', st.moment ? 'yes' : 'no', '', st.msg ? 'yes' : 'no', '', '', '', '', st.typed ? 'yes' : 'no']);
    const upTo = (n) => { while (missing.length && missing[0].n < n) untimedRow(missing.shift()); };
    for (const x of items) {
      const n = x.onList ? listNumber(x, ids) : null;
      if (n != null) upTo(n);
      row([n == null ? 'not on the list' : n, x.name, x.role, x.onList ? 'yes' : 'no', x.waitBeforeSec, x.workSec, x.waitNotSeenSec + x.workNotSeenSec, x.interruptions, x.stoppedSec, x.again || x.marked ? 'yes' : 'no', 'timed'], [x.afterVisit ? 'yes' : 'no', x.clockStart ? 'yes (the clock started here)' : x.moment ? 'yes' : 'no', x.noted, x.inWait ? 'yes (read as part of the wait it happened in)' : x.info ? 'yes' : 'no', ...(({ name, role }) => [name || NOT_RECORDED, role || NOT_RECORDED])(sourceOf(x, deptId || department)), waitReasonText(x.rec.waitReason) || '', waitReasonText(x.rec.stopReason) || '', x.rec.typed || (list.find((st) => st.id === x.stepId)?.typed) ? 'yes' : 'no'], tapCells(x.rec));
    }
    upTo(Infinity);
    // The wait under way when the walk was finished, with the reason given for it (#467 item 4): not timed, no seconds.
    const fin = waitReasonText(r.finishWaitReason);
    if (fin) row(['', 'Wait under way when the walk was finished', '', 'no', '', '', '', '', '', 'no', 'not timed (the walk was finished during this wait)'], ['no', 'no', '', 'no', '', '', fin, '', 'no']);
  });
  lines.push(csvCell(CSV_CLOSING));
  return `${lines.join('\r\n')}\r\n`;
}
// A file name from a typed title: letters and digits only, never a path.
export function fileNameOf(title, ext = 'csv') {
  const slug = String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return `ospeli-${slug || 'map'}-walks.${ext}`;
}

// ---- the plain-text summary for "Copy as text" and "Share" ----
// head: [title, header line]; headline, totals: lines; walks: lines, one per walk;
// rows: { name, cells: [words per walk], extra, note }; note: under the row (a step from the list, #170); read: the "How to read this" line.
// look: what one walk cannot show (lookLine, #170 point 6), at the end of "How to read this".
// compare: the before-and-after lines when a change is marked (heads, rows, totals, caveat).
// notes: lines said once under the steps (where the names came from, #170 point 2).
export function summaryText({ head, headline, totals, walks, rows, columns, read, count, compare = null, notes = [], look = null }) {
  const out = [...head.filter(Boolean), '', headline, ...totals.filter(Boolean), '', ...walks, '', `Steps (wait before the step · hands-on), ${columns.join(', ')}:`];
  for (const r of rows) { out.push(`${r.extra ? '  + ' : ''}${r.name}: ${r.cells.join(' | ')}`); if (r.note) out.push(`   ${r.note}`); }
  if (notes.filter(Boolean).length) out.push(...notes.filter(Boolean));
  if (compare?.length) out.push('', ...compare);
  out.push('', `How to read this: ${read}${look ? ` ${look}` : ''}`, `Measured on ${count} ${count === 1 ? 'walk' : 'walks'}: a few visits, not every visit.`);
  return out.join('\n');
}
