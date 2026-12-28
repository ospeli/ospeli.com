// The one-page monthly report for the clinic's owner (pilot pack P19, ospeli/ospeli#356; X2).
//   #/month-report               this month so far (in the first 7 days of a month: the month before)
//   #/month-report?month=YYYY-MM that month, on the site's own calendar
// Five parts on one A4 page: (1) the longest wait and where it is (the step, from the month's
// walks), (2) before and after the change a person marked on a walk map (the dated walk chart's
// mark, P5, read by the same run-chart rules), (3) patients seen and (4) left before being seen,
// per site and for both (P18's shared calculation, core/clinic-measures.js, so the Clinic day
// screen, this report and the owner's export say the same figures), with how patients felt beside
// (4) (ospeli/ospeli#408: one line per site of complaint, concern, compliment and feedback card
// counts, core/month-feedback.js, the same reads as the Feedback page; counts only, never a person,
// a role or a typed note), and (5) one action sentence a person types. Print waits for that sentence; the browser's own print makes the paper or the PDF.
//
// Where the sentence is kept: as an action on the shared action object (core/actions.js; source
// "Monthly report", id month-YYYYMM, core/month-report-actions.js), not as a controlled document
// (core/documents.js). The document register is for policies and procedures that are drafted,
// sent for review, approved and reviewed by a date; a month's one sentence has none of those steps,
// and no module opts in to the register yet. An action is what the sentence is: what is to be done
// next, by a role, checked later for whether it worked; it is saved in the event log, exported and
// audited like every other action. The rest of the report is counted again from the log each time.
//
// No AI: every figure is counted by fixed rules and the sentence is typed by a person, so the
// report reads and prints the same with AI helpers off. Measures flows, never people: steps,
// sites and roles only. Synthetic data only in this build.
import { daySignal, daySignalWords } from '../core/day-signal.js';
import { h, setKids, redrawOnChange, ymdDay } from './ui.js';
import { deriveActions, actionDates, localDate } from '../core/actions.js';
import { openDaysOf } from '../core/backup-age.js';
import { minWords } from '../core/durations.js';
import { roleById } from '../core/model.js';
import { chartPoints, markAt } from './result-chart.js';
import { runChart, runWords, median } from './result-run.js';
import { walksLongest, walkItems, waitBeforeOf, compareModel, sideWords, namedStepDiff } from './result-data.js';
// The report says a step's waits in whole minutes, as every other time on it (#481 item 1 kept the
// Result's table to its own printed rule; the report prints no rounding rule and stays one A4 page).
const WHOLE = { whole: true };
import { stepIdOfSource } from '../core/walk-actions.js';
import { inDateOrder } from '../core/walk-order.js';
import { clinicMeasures, measureWords, changeMarks, longWaitCount, longWaitWords, LATE_TAP_SHORT, offlineWords } from '../core/clinic-measures.js';
import { defaultWaitLimit, isOwnSite, WAIT_LIMIT_MINUTES } from './clinics/logic.js';
import { slotCatalogue, LEFT_REASON, NO_TIMES_NAME } from '../core/slots.js';
import { MODULE_PACKS } from '../core/modules.js';
import { MONTH_REPORT_ACTIONS, REPORT_ROLES, reportSourceId, MONTH_NAMES, monthBounds, defaultMonth, shiftMonth } from '../core/month-report-actions.js';
import { monthMeasures, seenOf, NEVER_CLOSED, neverClosedWords } from '../core/owner-export.js';
import { allSitesName } from '../core/clinic-measures.js';
import { clinicScope } from '../core/clinic-pool.js';
import { monthFeedback } from '../core/month-feedback.js';

// The month itself (monthBounds, defaultMonth) is the core's, so the owner's CSV (core/owner-export.js) covers the same dates.
export { MONTH_REPORT_ACTIONS, REPORT_ROLES, reportSourceId, monthBounds, defaultMonth, shiftMonth };
export const SENTENCE_MAX = 80; // the action object's title length (core/actions.js TITLE_MAX)
const MIN = 60e3;
const MONTH = /^([0-9]{4})-(0[1-9]|1[0-2])$/;
const msOf = (t) => (typeof t === 'number' ? t : Date.parse(t));
const siteDate = (t, offset) => new Date(msOf(t) + offset * MIN);

// A map's step list: the stored map keeps it as `today`; ospeli_maps_get answers it as today.steps.
const stepsOf = (m) => (Array.isArray(m?.today) ? m.today : m?.today?.steps || []);

const NO_RANGE = { walks: [] }; // no range from ospeli_maps_get: every walk usable unless its clock moved
const usableRec = (r) => r && r.startedAt && !r.clockMoved && !r.stoppedEarly;

// (1) The longest wait this month: of the waits that were a walk's longest (the Result page's own
// rule, walksLongest), the step with the longest typical (median) wait, on any walked map.
// Never one figure from walks on both sides of a change a person marked (ospeli/ospeli#410): where
// the month's walks of a map sit on both sides of its mark, the step is the longest wait BEFORE the
// change, and that step's own wait is given for each side apart (its first time on each walk, as
// the Result page's headline says it, result-data.js changeHeadline): `before` and `after`.
const DAY = 24 * 60 * MIN;
const markOf = (m, count) => (Number.isInteger(m?.changeAfterWalk) && m.changeAfterWalk > 0 ? Math.min(m.changeAfterWalk, count) : 0);
const keyOfStep = (s) => s.stepId || `off:${s.name}`;
function longestGroups(list, records, only) {
  const res = walksLongest(list, records, NO_RANGE, only);
  const groups = new Map();
  for (const w of res.walks.filter((x) => only.includes(x.n))) {
    for (const l of w.longest) {
      const g = groups.get(l.key) || { key: l.key, step: l.name, after: l.after || null, waits: [], atLeast: false };
      g.waits.push(l.waitSec); g.atLeast ||= !!l.atLeast;
      groups.set(l.key, g);
    }
  }
  return [...groups.values()].map((g) => ({ ...g, med: Math.round(median(g.waits)) }))
    .sort((a, b) => b.med - a.med || b.waits.length - a.waits.length)[0] || null;
}
// One side's wait before a step: the median over the walks (ns) that have the step.
function sideWait(records, key, ns) {
  const at = ns.map((n) => records[n - 1].steps.find((s) => keyOfStep(s) === key)).filter(Boolean);
  return { medianSec: at.length ? Math.round(median(at.map(waitBeforeOf))) : null, walks: at.length, of: ns.length, atLeast: at.some((s) => s.waitNotSeenSec > 0) };
}
function longestOfMonth(maps, lo, hi) {
  let best = null;
  for (const m of maps) {
    const records = Array.isArray(m?.walks) ? m.walks : [];
    const list = stepsOf(m);
    const only = records.map((r, k) => (usableRec(r) && msOf(r.startedAt) >= lo && msOf(r.startedAt) < hi ? k + 1 : 0)).filter(Boolean);
    if (!only.length || !list.length) continue;
    const mark = markOf(m, records.length);
    const onlyB = mark ? only.filter((n) => n <= mark) : only;
    const onlyA = mark ? only.filter((n) => n > mark) : [];
    let cand;
    if (onlyB.length && onlyA.length) {
      const g = longestGroups(list, records, onlyB);
      if (!g) continue;
      const before = sideWait(records, g.key, onlyB); const after = sideWait(records, g.key, onlyA);
      cand = { map: m.title, mapId: m.id, step: g.step, afterStep: g.after, medianSec: before.medianSec, walks: g.waits.length, ofWalks: onlyB.length, atLeast: before.atLeast, before, after };
    } else {
      const g = longestGroups(list, records, only);
      if (!g) continue;
      cand = { map: m.title, mapId: m.id, step: g.step, afterStep: g.after, medianSec: g.med, walks: g.waits.length, ofWalks: only.length, atLeast: g.atLeast, ...(mark ? { side: onlyA.length ? 'after' : 'before' } : {}) };
    }
    if (!best || cand.medianSec > best.medianSec || (cand.medianSec === best.medianSec && cand.walks > best.walks)) best = cand;
  }
  if (!best) return null;
  // afterStep: the step a wait off the list came after; before, after: the two sides of a mark (#410).
  const where = best.afterStep ? `after “${best.afterStep}”` : `before “${best.step}”`;
  return { ...best, where, words: `${best.atLeast ? 'at least ' : ''}${minWords(best.medianSec)} ${where}` };
}
const walksN = (n) => `${n} ${n === 1 ? 'walk' : 'walks'}`;
// Part 1's big lines: one figure, or (#410) "Before the change: …" and "After: …" for the same step.
export function longestLines(lw) {
  if (!lw) return [];
  if (!lw.before) return [`${lw.words}${lw.side === 'after' ? ' (all walks after the change)' : lw.side === 'before' ? ' (all walks before the change)' : ''}`];
  const t = (sd) => `${sd.atLeast ? 'at least ' : ''}${minWords(sd.medianSec)}`;
  return [`Before the change: ${t(lw.before)} ${lw.where} (${walksN(lw.before.walks)})`,
    lw.after.walks ? `After: ${t(lw.after)} (${walksN(lw.after.walks)})` : `After: not on the ${walksN(lw.after.of)} after the change`];
}

// The parts of a Result model (result-view.js resultModel) that the dated walk chart reads: each
// walk's start-to-finish time as its bar adds it up (steps after the visit left out) and the mark.
function chartModel(m, records) {
  const list = stepsOf(m);
  const walks = records.map((r, i) => {
    const all = walkItems(list, r);
    const items = all.some((x) => !x.afterVisit) ? all.filter((x) => !x.afterVisit) : all;
    const sum = (k) => items.reduce((n, x) => n + (x[k] || 0), 0);
    return { n: i + 1, rec: r, usable: !r.clockMoved, elapsed: sum('waitSec') + sum('workSec') + sum('waitNotSeenSec') + sum('workNotSeenSec') };
  });
  return { walks, afterWalk: Math.min(m.changeAfterWalk, records.length) };
}

// (2) Before and after the change marked on each walk map, with the walks up to the month's end,
// read as the dated walk chart reads them (result-chart.js points and mark, result-run.js rules).
function beforeAfterOf(maps, hi, events) {
  const out = [];
  // The steps that actions name (an action raised from a walk's step, core/walk-actions.js), not dropped.
  const stepIds = new Set(deriveActions(events).all.filter((a) => a.status !== 'dropped')
    .flatMap((a) => a.sources.filter((s) => s.kind === 'walk').map((s) => stepIdOfSource(s.id)).filter(Boolean)));
  for (const m of maps) {
    if (!(Number.isInteger(m?.changeAfterWalk) && m.changeAfterWalk > 0)) continue;
    const all = Array.isArray(m.walks) ? m.walks : [];
    const records = all.filter((r) => r?.startedAt && msOf(r.startedAt) < hi);
    if (!records.length) continue;
    const model = chartModel(m, records);
    const at = markAt(model);
    const c = runChart(chartPoints(model), at);
    const side = (s) => { const xs = c.points.filter((p) => p.side === s).map((p) => p.sec); return { walks: xs.length, medianSec: xs.length ? Math.round(median(xs)) : null }; };
    // The mark keeps no date of its own (#410): the report says the first walk after it, never "changed on".
    // Dated by the one shared function Clinic day's week view uses too (core/clinic-measures.js changeMarks, #422).
    const { firstAfter, lastBefore, siteId } = changeMarks([m], { before: hi })[0] || {};
    out.push({ map: m.title, mapId: m.id, siteId: siteId ?? null, firstAfter: firstAfter ?? null, lastBefore: lastBefore ?? null, changeAt: at == null ? null : new Date(msOf(at)).toISOString(), afterWalk: model.afterWalk,
      before: side('before'), after: side('after'), verdict: c.verdict, endCount: c.count, caution: c.caution, verdictWords: runWords(c), steps: actionSteps(m, records, model.afterWalk, stepIds) });
  }
  return out;
}

// (2, #410) The wait of each step an action names, before and after, split at the mark: the Result
// page's own before-and-after table (result-data.js compareModel), each side as its range.
function actionSteps(m, records, afterWalk, stepIds) {
  const list = stepsOf(m);
  const mine = list.filter((st) => stepIds.has(st.id));
  if (!mine.length) return [];
  // Only the step rows are read: the totals' range is left empty (complete: false), as Part 2 has its own.
  const cm = compareModel({ list, records, rg: { walks: records.map(() => ({ complete: false })) }, afterWalk });
  if (!cm.both) return [];
  // The step an action names is read with the end count, as the action card reads it (#445).
  return mine.map((st) => cm.rows.find((r) => r.kind === 'step' && r.stepId === st.id)).filter(Boolean).map((r) => ({ r, d: namedStepDiff(r) })).map(({ r, d }) => ({
    stepId: r.stepId, step: r.name, before: r.before?.wait || null, after: r.after?.wait || null, diff: d.text, dir: d.dir,
    words: `“${r.name}”: wait ${r.before ? sideWords(r.before.wait, null, WHOLE) : 'did not happen'} before, ${r.after ? sideWords(r.after.wait, null, WHOLE) : 'did not happen'} after; ${d.text}`,
  }));
}

// (#411, #422) The clinic's wait to be seen (P18, core/clinic-measures.js) before and after the change,
// each site at its own change. The mark keeps no date, so a change is somewhere between the last walk
// before it and the first walk after it: the days in between are left out of both sides.
//  - A map that says its site (map.siteId) sets that site's split; a map that names no site counts for
//    every site. A map whose first walk after the mark is before the month sets nothing this month (the
//    month is all after it), nor does one with no walk after the mark yet.
//  - Several changes for one row: before is up to the earliest change, after from the latest, so no
//    day on either side mixes before and after. "Both sites" is split the same way across the sites'
//    own dates, and only when every site is split; otherwise it is given for the whole month.
// No change for a row: that row's whole month, with the reason (reason: none, no-walk-after, before-month).
const dayStart = (t, offset) => { const l = t + offset * MIN; return l - (((l % DAY) + DAY) % DAY) - offset * MIN; };
function clinicWaitOf(events, entities, offset, lo, hi, ba, month) {
  const sites = entities.filter((e) => e.type === 'site');
  // Each marked map's own window, from its first walk after the mark and its last walk before it.
  const win = (c) => {
    const fa = dayStart(msOf(c.firstAfter), offset);
    return { map: c.map, siteId: c.siteId, beforeTo: Math.min(fa, dayStart(msOf(c.lastBefore), offset) + DAY), afterFrom: fa };
  };
  const marked = ba.filter((c) => c.lastBefore);
  const inMonth = marked.filter((c) => c.firstAfter && msOf(c.firstAfter) >= lo).map(win);
  const combine = (ws) => ({ split: true, beforeTo: Math.min(...ws.map((w) => w.beforeTo)), afterFrom: Math.max(...ws.map((w) => w.afterFrom)), maps: [...new Set(ws.flatMap((w) => w.maps || [w.map]))] });
  const forSite = (id) => (c) => c.siteId === id || !c.siteId || !sites.some((s) => s.id === c.siteId);
  const windows = {};
  for (const s of sites) {
    const mine = inMonth.filter(forSite(s.id));
    if (mine.length) { windows[s.id] = combine(mine); continue; }
    const any = marked.filter(forSite(s.id));
    windows[s.id] = { split: false, reason: !any.length ? 'none' : any.some((c) => !c.firstAfter) ? 'no-walk-after' : 'before-month', maps: any.map((c) => c.map) };
  }
  const unsplit = sites.filter((s) => !windows[s.id].split);
  windows.both = sites.length && !unsplit.length
    ? { ...combine(sites.map((s) => windows[s.id])), dates: sites.map((s) => ({ siteId: s.id, afterFrom: windows[s.id].afterFrom })) }
    : { split: false, reason: 'site-not-split', sites: unsplit.map((s) => s.id) };
  if (!sites.some((s) => windows[s.id].split)) return { split: false, month, windows };
  const catalogue = slotCatalogue(MODULE_PACKS, null);
  const of = (from, to) => clinicMeasures(events, { from: Math.max(lo, from), to: Math.min(hi, to), entities, offsetMinutes: offset, catalogue, lateStarts: false });
  const iso = (t) => new Date(t).toISOString();
  const before = { bySite: {}, both: null }; const after = { bySite: {}, both: null };
  for (const [id, w] of Object.entries(windows)) {
    if (!w.split) continue;
    w.beforeTo = iso(w.beforeTo); w.afterFrom = iso(w.afterFrom);
    if (w.dates) w.dates = w.dates.map((d) => ({ ...d, afterFrom: iso(d.afterFrom) }));
    const b = of(lo, msOf(w.beforeTo)); const a = of(msOf(w.afterFrom), hi);
    if (id === 'both') { before.both = b.both; after.both = a.both; } else { before.bySite[id] = b.bySite[id]; after.bySite[id] = a.bySite[id]; }
  }
  // #446 point 4: each split row's clinic days, one median wait each, read by core/day-signal.js. The
  // days between the two sides are left out; a day with nobody called in has no value.
  const days = [];
  for (let d = dayStart(lo, offset); d < hi; d += DAY) days.push({ from: d, m: of(d, d + DAY) });
  for (const [id, w] of Object.entries(windows)) {
    if (!w.split) continue;
    const bt = msOf(w.beforeTo); const af = msOf(w.afterFrom);
    const val = (m) => (id === 'both' ? m.both : m.bySite[id])?.waitToBeSeenMedianSec ?? null;
    const side = (keep) => days.filter((x) => keep(x.from)).map((x) => val(x.m)).filter((v) => v != null);
    const b = side((t) => t < bt); const a = side((t) => t >= af);
    w.days = daySignal([...b, ...a], b.length);
  }
  // beforeTo, afterFrom: the "Both sites" window when it is split (as before #422).
  return { split: true, month, windows, beforeTo: windows.both.split ? windows.both.beforeTo : null, afterFrom: windows.both.split ? windows.both.afterFrom : null, before, after };
}

// (#395) The long-wait check-in, counted for the clinic: of the patients who waited past the
// long-wait limit this month, how many were spoken to; per site and for both, never by a person or a
// role (core/clinic-measures.js longWaitCount, the count Clinic day shows). With the prompt Off all
// month: "not counted: long-wait prompt is Off".
function longWaitOf(events, { lo, hi, now, entities, offset, start }) {
  const c = longWaitCount(events, { from: lo, to: hi, now, entities, offsetMinutes: offset, catalogue: slotCatalogue(MODULE_PACKS, null), limitStart: start });
  const blank = { pastLimit: 0, spokenTo: 0 };
  return { off: c.off, offPart: c.offPart,
    sites: entities.filter((e) => e.type === 'site').map((x) => { const n = c.bySite[x.id] || blank; return { id: x.id, ...n, words: longWaitWords(n, c) }; }),
    both: { ...c.both, words: longWaitWords(c.both, c) } };
}

// (5) The month's sentence: the newest action raised from this month's report that is not dropped.
function actionOf(events, month) {
  const id = reportSourceId(month);
  const mine = deriveActions(events).all.filter((a) => a.status !== 'dropped' && a.sources.some((s) => s.kind === 'report' && s.id === id));
  const a = mine.sort((x, y) => (x.createdAt < y.createdAt ? -1 : 1)).at(-1);
  return a ? { id: a.id, title: a.title, ownerRole: a.ownerRole, ownerName: roleById(a.ownerRole)?.name || a.ownerRole, status: a.status, createdAt: a.createdAt,
    dueDate: a.dueDate, checkBy: a.checkBy } : null;
}

// The five parts as plain data, from the event log and the walk maps alone; no clock of its own.
// events: the event log; month: 'YYYY-MM'; entities: places and sites; maps: the walk maps
// (the 'process-maps' setting's maps); now: the time it is read (only for "so far");
// offsetMinutes: the site clock (default: the first site's).
// Returns { month, label, from, to, partial, longestWait, beforeAfter: [], clinicWait, sites: [{ id, name, seen,
//   leftUnseen }], both: { seen, leftUnseen }, feedback: { sites: [...], all } (core/month-feedback.js),
//   action, ready } (ready: the sentence is there, so it prints).
// longestWait.before/.after: the two sides of a change mark (#410); beforeAfter[].steps: the steps
// actions name, before and after; clinicWait: wait to be seen split at the change (#411), each site at
// its own map's change, windows: { [siteId], both } (#422).
export function monthReportData(events, { month, entities = [], maps = [], now = null, offsetMinutes = null, waitLimitStart = WAIT_LIMIT_MINUTES } = {}) {
  const offset = offsetMinutes ?? (entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const b = monthBounds(month, offset);
  if (!b) throw new Error('month is YYYY-MM, for example 2026-11');
  const lo = Date.parse(b.from); const hi = Date.parse(b.to);
  // #371: the report shows no late-start figure, so none is counted for it.
  // #453: with `now`, also the visits still Arrived at a clinic that has ended (never closed).
  const ms = monthMeasures(events || [], { month: b.month, entities, offsetMinutes: offset, lateStarts: false, ...(now == null ? {} : { now: msOf(now) }) });
  const count = (m) => ({ seen: seenOf(m), leftUnseen: m?.leftUnseen || 0, neverClosed: m?.neverClosed || 0, corrections: m?.corrections || 0, waits: m?.seen || 0, offline: m?.offline || 0, offlineUnsure: m?.offlineUnsure || 0 });
  const plain = ({ neverClosed, ...rest }) => rest; // eslint-disable-line no-unused-vars
  const sites = entities.filter((e) => e.type === 'site').map((s) => ({ id: s.id, name: s.name, ...count(ms.bySite[s.id]) }));
  const action = actionOf(events || [], b.month);
  // Each map's walks in date order and its mark counted in that order: one rule for every part (#444).
  const mapList = (Array.isArray(maps) ? maps : []).map(inDateOrder);
  const beforeAfter = beforeAfterOf(mapList, hi, events || []);
  return {
    month: b.month, label: b.label, from: b.from, to: b.to, offsetMinutes: offset,
    partial: now != null && msOf(now) < hi,
    longestWait: longestOfMonth(mapList, lo, hi),
    beforeAfter,
    // The wait line reads the four measures as before (#453's count is part 4's alone).
    clinicWait: clinicWaitOf(events || [], entities, offset, lo, hi, beforeAfter, { both: plain(ms.both), bySite: Object.fromEntries(Object.entries(ms.bySite).map(([k, v]) => [k, plain(v)])) }),
    sites, both: count(ms.both),
    feedback: monthFeedback(events || [], { month: b.month, entities, offsetMinutes: offset }),
    longWait: longWaitOf(events || [], { lo, hi, now, entities, offset, start: waitLimitStart }),
    action, ready: !!action,
  };
}

// #501: the label of the month's undone-step count (part 4), the same words as Clinic day's line.
// #144: the count also takes undone missed appointments and undone closes, so the brackets name them.
export const MISTAKES = `Steps undone as marked by mistake (walk-ins added by mistake, Undo Arrived, Undo Call in, Undo missed appointment, Undo "${LEFT_REASON}", Undo "${NO_TIMES_NAME}")`;
// ---- the screen ----
const monthOfHash = () => { const q = /\?(.*)$/.exec(location.hash)?.[1] || ''; const m = new URLSearchParams(q).get('month'); return MONTH.test(m || '') ? m : null; };
const dayWords = (iso, offset) => { const d = siteDate(iso, offset); return `${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()].slice(0, 3)}`; };
// The heading's period, the month said once (#405 item 3): "1 to 12 January 2027 (so far)" while the
// month runs (the site's day), "1 January 2027 (so far)" on its first day, else "January 2027".
export function periodWords(r, now, offset) {
  if (!r.partial) return r.label;
  const day = siteDate(now, offset).getUTCDate();
  return `${day === 1 ? '1' : `1 to ${day}`} ${r.label} (so far)`;
}
// "Changed on" (#410): the mark keeps only the walk number, so the date said is the first walk after it, named so.
export const changedOnWords = (c, offset) => `change marked after walk ${c.afterWalk}; ${c.firstAfter ? `first walk after the change: ${dayWords(c.firstAfter, offset)}` : 'no walk after the change yet'}`;
// (#411, #422) The clinic wait line in words: each row (each site, then both) with its own dates.
// It ends with the late-tap sentence (#490): the wait is counted from the Arrived tap.
const CLINIC_WAIT_HEAD = 'Wait to be seen at the clinic';
const WHY_NOT = { none: 'no change marked for this site', 'no-walk-after': 'no walk after the change yet', 'before-month': 'the change was before this month' };
export function clinicWaitWords(r) {
  const cw = r.clinicWait; const off = r.offsetMinutes;
  const both = r.sites.length === 2 ? 'Both sites' : 'All sites';
  const rows = [...r.sites.map((s) => [s.id, s.name]), ['both', both]];
  const pick = (x, id) => (id === 'both' ? x?.both : x?.bySite?.[id]) || { waitToBeSeenMedianSec: null, seen: 0 };
  const w = (m) => (m.waitToBeSeenMedianSec == null ? 'none called in' : measureWords(m).wait);
  const win = (id) => cw.windows?.[id] || { split: false, reason: 'none' };
  if (!cw.split) {
    const reasons = r.sites.map((s) => win(s.id).reason);
    const why = !r.beforeAfter.length ? 'No change marked, so' : reasons.length && reasons.every((x) => x === 'before-month') ? 'The change was before this month, so' : 'No walk after the change yet, so';
    return `${CLINIC_WAIT_HEAD} (arriving to called in, median), this month: ${rows.map(([id, name]) => `${name} ${w(pick(cw.month, id))}`).join(' · ')}. ${why} not split. ${LATE_TAP_SHORT}`;
  }
  const upTo = (x) => dayWords(new Date(msOf(x.beforeTo) - DAY).toISOString(), off);
  const from = (x) => dayWords(x.afterFrom, off);
  const nameOf = (id) => r.sites.find((s) => s.id === id)?.name || id;
  const row = ([id, name]) => {
    const x = win(id);
    if (x.split) {
      const differ = id === 'both' && new Set(r.sites.map((s) => win(s.id).afterFrom)).size > 1;
      const [any, all] = r.sites.length === 2 ? ['either site\'s change', 'once both had changed'] : ['any site\'s change', 'once all had changed'];
      const sig = daySignalWords(x.days);
      return `${name} ${w(pick(cw.before, id))} → ${w(pick(cw.after, id))} (before: up to ${upTo(x)}${differ ? `, before ${any}` : ''}; after: from ${from(x)}${differ ? `, ${all}` : ''}${sig ? `; ${sig}` : ''})`;
    }
    const why = id === 'both' ? `not split: ${x.sites.map(nameOf).join(' and ')} ${x.sites.length === 1 ? 'has' : 'have'} no change this month` : WHY_NOT[x.reason] || WHY_NOT.none;
    return `${name} ${w(pick(cw.month, id))} this month (${why})`;
  };
  const bw = win('both');
  const seen = bw.split ? ` Patients called in, ${both.toLowerCase()}: ${pick(cw.before, 'both').seen} before, ${pick(cw.after, 'both').seen} after.` : '';
  const gap = Object.values(cw.windows).some((x) => x.split && msOf(x.afterFrom) > msOf(x.beforeTo))
    ? ' The days between the last walk before a change and the first walk after it are left out.' : '';
  return `${CLINIC_WAIT_HEAD} (arriving to called in, median), before → after the change: ${rows.map(row).join(' · ')}.${seen}${gap} ${LATE_TAP_SHORT}`;
}
const sentence = (s) => String(s || '').replace(/^\s*([a-z])/, (_, c) => c.toUpperCase());
// (#423, with #421) The pilot whose window the report sentence's dates keep inside. #421 decides a
// pilot by its map: PILOT_DAYS from the map's first walk. The sentence has no map of its own, so of
// the maps walked in the report's month (from..to, ISO), the pilots still running on today (YYYY-MM-DD,
// site calendar) are taken and the one that ends first wins. Returns that map's first walk day, or
// null (no pilot running: the 14-day rule alone, due 7 days before it). Pure.
export function pilotFirstWalk(maps, { from, to, today, offsetMinutes = 0 }) {
  const lo = Date.parse(from); const hi = Date.parse(to);
  let best = null;
  for (const m of Array.isArray(maps) ? maps : []) {
    const starts = (Array.isArray(m?.walks) ? m.walks : []).map((r) => msOf(r?.startedAt)).filter(Number.isFinite);
    if (!starts.some((t) => t >= lo && t < hi)) continue;
    const first = localDate(new Date(Math.min(...starts)).toISOString(), offsetMinutes);
    const end = actionDates({ today, firstWalk: first }).pilotEnd;
    if (end > today && (!best || end < best.end)) best = { first, end };
  }
  return best ? best.first : null;
}
// (#423) "3 characters too long", or null when the sentence fits. The box never cuts what is typed.
export const tooLongWords = (text) => { const n = String(text || '').trim().length - SENTENCE_MAX; return n > 0 ? `${n} ${n === 1 ? 'character' : 'characters'} too long` : null; };
const ymdWords = ymdDay; // #472 item 7: the app's own day form on every device
const NO_DRAFT = { month: null, text: '', due: null, again: null };
let draft = NO_DRAFT; // what is typed and picked, kept while the page redraws

export async function render(el, ctx) {
  const root = h('div', { class: 'mod-month-report' });
  el.append(root);
  let msg = '';
  let printNote = '';
  let busy = false;
  let editing = false;
  let maps = []; // the walk maps, for the pilot window of the sentence's dates (#421)
  let openDays = null; // the sites' open weekdays from an own set-up, so the dates fall on clinic days (#423 r5)

  async function read() {
    const [events, entities, raw, gen, own] = await Promise.all([ctx.core.events(), ctx.core.listEntities(), ctx.core.getMeta('process-maps', null),
      ctx.core.getMeta('generator', null), ctx.core.getMeta('own-site', null)]);
    const offset = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    const month = monthOfHash() || defaultMonth(ctx.core.now(), offset);
    const waitLimitStart = defaultWaitLimit({ ownSite: isOwnSite({ generator: gen, ownSite: own }) });
    const r = monthReportData(events, { month, entities, maps: raw?.maps || [], now: ctx.core.now(), offsetMinutes: offset, waitLimitStart });
    // What parts 3 and 4's all-sites figure is counted from on this device (#398).
    const linked = !!ctx.site || ctx.storage === 'site';
    const scope = clinicScope({ events, entities, linked, example: !!gen, from: r.from, to: r.to });
    return { r, scope, maps: raw?.maps || [], openDays: openDaysOf(entities.filter((e) => e.type === 'site')), place: gen?.hospital || own?.name || entities.find((e) => e.type === 'site')?.hospital || 'This site', now: ctx.core.now() };
  }

  // (#423) The sentence is an action like a walk's: saved with a due date and a walk-again date (the
  // check date), so it reaches its owner role's Now on the due date (my-actions.js, #385) and the
  // owner's CSV has both. Never saved cut: past SENTENCE_MAX characters it says how many too many.
  async function save(r, text, due, again) {
    if (busy) return;
    const t = text.trim();
    draft = { month: r.month, text, due, again };
    if (t.length < 3) { msg = 'Type one sentence: what is to be done next.'; return load(); }
    const over = tooLongWords(t);
    if (over) { msg = `Not saved: the sentence is ${over}. Make it shorter, then save.`; return load(); }
    if (!due || !again) { msg = 'Pick a due date and a walk-again date.'; return load(); }
    if (again < due) { msg = 'Not saved: the walk-again date is before the due date. Walk again after the work is due.'; return load(); }
    busy = true;
    try {
      const a = r.action;
      if (a) {
        // The check date may not fall before the due date at any moment, so the order of the two writes follows the dates.
        const update = () => ctx.run('ospeli_actions_update', { actionId: a.id, title: t, ...(again !== a.checkBy ? { checkBy: again } : {}) });
        const setDue = () => (due !== a.dueDate ? ctx.run('ospeli_actions_due_set', { actionId: a.id, dueDate: due }) : null);
        if (!a.dueDate || again >= a.dueDate) { await update(); await setDue(); } else { await setDue(); await update(); }
      } else await ctx.run('ospeli_actions_create', { title: t, ownerRole: ctx.role, source: { kind: 'report', id: reportSourceId(r.month) }, dueDate: due, checkBy: again });
      msg = ''; printNote = ''; editing = false; draft = NO_DRAFT;
      ctx.toast?.('Saved. It is also on the list of actions.');
    } catch (err) { msg = `Not saved. ${sentence(err.message)}`; } finally { busy = false; }
    return load();
  }

  async function load() {
    let x;
    try { x = await read(); } catch (err) { setKids(root, h('p', { class: 'notice', role: 'alert' }, `Could not read the report. ${err.message}`)); return; }
    const { r, place, now, scope } = x;
    maps = x.maps;
    openDays = x.openDays;
    const go = (m) => { location.hash = `#/month-report?month=${m}`; };
    const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Monthly report'), h('h1', {}, 'One page for the owner')));
    const nav = h('div', { class: 'mr-nav', role: 'group', 'aria-label': 'Month' },
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'mr-prev', onclick: () => go(shiftMonth(r.month, -1)) }, '‹ Month before'),
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'mr-next', disabled: !r.partial ? null : true, onclick: () => go(shiftMonth(r.month, 1)) }, 'Month after ›'));
    setKids(root, head, nav, sheet(r, place, now, scope));
  }

  // (#411, #422) The clinic's wait to be seen (P18), before and after the change, per site and for both.
  function clinicWaitLine(r) {
    const text = clinicWaitWords(r);
    return h('p', { 'data-test': 'mr-clinic-wait' }, h('b', {}, CLINIC_WAIT_HEAD), text.slice(CLINIC_WAIT_HEAD.length));
  }

  // How patients felt (#408): one plain line per site, counts only. Left out, and why, when nothing was recorded.
  function feelings(r) {
    const f = r.feedback;
    const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const cards = (c) => (c.cards ? `${c.cardsGood} of ${n(c.cards, 'feedback card', 'feedback cards')} good or very good` : 'no feedback cards');
    const body = f.all.records
      ? h('ul', { class: 'mr-feel' }, f.sites.map((s) => h('li', { 'data-feedback-site': s.id }, h('b', {}, s.name), ': ',
        s.records ? `${n(s.complaints, 'complaint', 'complaints')}, ${n(s.concerns, 'concern', 'concerns')}, ${n(s.compliments, 'compliment', 'compliments')}; ${cards(s)}.` : 'none recorded.')))
      : h('p', {}, `No patient feedback recorded on this device for ${r.label}, so there is nothing to count.`);
    return h('div', { class: 'mr-feelings', 'data-test': 'mr-feedback' }, h('p', { class: 'mr-feel-h' }, h('b', {}, 'How patients felt'), ' (feedback received this month, counts only)'), body);
  }

  // (#395) The long-wait check-in, per site and for both: a clinic count, never a person or a role.
  function longWaitLine(r) {
    const lw = r.longWait;
    const head = h('b', {}, 'Long-wait check-in');
    if (lw.off) return h('p', { class: 'mr-lw', 'data-test': 'mr-long-wait' }, head, `: ${lw.both.words}.`);
    const names = new Map(r.sites.map((s) => [s.id, s.name]));
    const rows = [...lw.sites.map((x) => [x.id, names.get(x.id) || x.id, x.words]), ['both', r.sites.length === 2 ? 'Both sites' : 'All sites', lw.both.words]];
    return h('div', { class: 'mr-lw', 'data-test': 'mr-long-wait' }, h('p', {}, head, ', patients this month:'),
      h('ul', { class: 'mr-list' }, rows.map(([id, name, words]) => h('li', { 'data-site': id }, `${name}: ${words}`))));
  }

  function sheet(r, place, now, scope = null) {
    const off = r.offsetMinutes;
    const may = REPORT_ROLES.includes(ctx.role);
    const part = (id, n, title, ...body) => h('section', { class: 'mr-part', 'data-part': id, 'aria-labelledby': `mr-h-${id}` }, h('h3', { id: `mr-h-${id}` }, h('span', { class: 'mr-n' }, `${n}`), ' ', title), ...body);
    const lw = r.longestWait;
    const longest = part('longest', 1, 'Longest wait, and where',
      lw ? [...longestLines(lw).map((l) => h('p', { class: 'mr-big', 'data-test': 'mr-longest' }, sentence(l))),
        h('p', {}, lw.before
          ? `${lw.map}. The longest wait on ${lw.walks} of the ${walksN(lw.ofWalks)} before the change marked on the map; each time is the middle value (median) of that step's wait on the walks of its own side, never both sides together.`
          : `${lw.map}. The longest wait on ${lw.walks} of ${lw.ofWalks} ${lw.ofWalks === 1 ? 'walk' : 'walks'} this month; the time is the middle value (median) of those walks.`)]
        : h('p', {}, 'No walk this month. Walk a patient\'s visit (Process maps) to see where the time goes.'));
    const ba = part('before-after', 2, 'Before and after the change',
      r.beforeAfter.length ? h('ul', { class: 'mr-list' }, r.beforeAfter.map((c) => h('li', {},
        h('b', {}, c.map), `: ${changedOnWords(c, off)}. `,
        `Start to finish, before: ${c.before.medianSec != null ? `${minWords(c.before.medianSec)} (median of ${c.before.walks} ${c.before.walks === 1 ? 'walk' : 'walks'})` : 'no walk'}; `,
        `after: ${c.after.walks ? `${minWords(c.after.medianSec)} (median of ${c.after.walks} ${c.after.walks === 1 ? 'walk' : 'walks'})` : 'no walk yet'}. `,
        c.steps.map((x) => h('span', { class: 'mr-step', 'data-test': 'mr-step' }, `${x.words}.`)),
        h('span', { class: 'mr-verdict' }, c.verdictWords))))
        : h('p', {}, 'No change marked on a walk map yet. Mark one on a walk\'s Result when you change the way the clinic works.'),
      clinicWaitLine(r));
    const table = (id, n, title, key) => part(id, n, title,
      h('dl', { class: 'mr-sites' }, [...r.sites.map((s) => [s.id, s.name, s[key]]), ['both', allSitesName(r.sites.length, scope), r.both[key]]]
        .map(([sid, name, v]) => h('div', { 'data-site': sid }, h('dt', {}, name), h('dd', {}, String(v))))));
    const seen = table('seen', 3, 'Patients seen', 'seen');
    const left = table('left', 4, 'Left before being seen', 'leftUnseen');
    // #453: beside each figure, the visits never closed (arrived at a clinic that has ended, never called
    // in or closed), so a 0 is not read as "nobody left". Counted only; Ospeli closes nothing for anyone.
    // The figures' own boxes keep only the count; this line sits right under them, per site and for all.
    const ncRows = [...r.sites.map((s) => [s.id, s.name, s.neverClosed || 0]), ['both', allSitesName(r.sites.length, scope), r.both.neverClosed || 0]];
    left.append(h('p', { class: 'meta mr-never', 'data-test': 'mr-never-closed' }, ncRows.map(([sid, name, n], i) => h('span', { 'data-site': sid }, `${i ? '; ' : ''}${name}: ${NEVER_CLOSED}: ${n}`))));
    if (r.both.neverClosed > 0) left.append(h('p', { class: 'mr-never-line', 'data-test': 'mr-never-line' }, neverClosedWords(r.both.neverClosed)));
    // #501: the month's "steps undone as marked by mistake" (Clinic day's count, which reaches only
    // Yesterday to Tomorrow), per site and for all: walk-ins added by mistake, Undo Arrived, Undo Call in.
    const mkRows = [...r.sites.map((s) => [s.id, s.name, s.corrections || 0]), ['both', allSitesName(r.sites.length, scope), r.both.corrections || 0]];
    left.append(h('p', { class: 'meta mr-mistakes', 'data-test': 'mr-mistakes', 'data-none': mkRows.every(([, , n]) => !n) ? 'true' : 'false' }, `${MISTAKES}: `, mkRows.map(([sid, name, n], i) => h('span', { 'data-site': sid }, `${i ? '; ' : ''}${name}: ${n}`))));
    // #349: printed only when a wait in the month uses a time recorded offline.
    if (r.both.offline) left.append(h('p', { class: 'meta mr-mistakes', 'data-test': 'mr-offline' }, offlineWords(r.both.offline, r.both.offlineUnsure, r.both.waits)));
    left.append(feelings(r));
    left.append(longWaitLine(r));

    // (5) The sentence: typed and saved by a person; on paper only the saved words.
    const a = r.action;
    const kids = [];
    if (a && !editing) {
      const dates = [a.dueDate ? `Due ${ymdWords(a.dueDate)}` : null, a.checkBy ? `walk again by ${ymdWords(a.checkBy)}` : null].filter(Boolean).join('; ');
      kids.push(h('p', { class: 'mr-big mr-sentence', 'data-test': 'mr-saved' }, a.title),
        h('p', { class: 'meta', 'data-test': 'mr-saved-meta' }, `Owner: ${a.ownerName}. ${dates ? `${dates}. ` : ''}Saved ${dayWords(a.createdAt, off)}; kept on the list of actions.`));
      if (may) kids.push(h('p', { class: 'mr-form' }, h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'mr-change', onclick: () => { editing = true; draft = { month: r.month, text: a.title, due: a.dueDate, again: a.checkBy }; load(); } }, 'Change the sentence')));
    } else if (may) {
      const mine = draft.month === r.month ? draft : NO_DRAFT;
      // The walk action form's dates (core/actions.js actionDates, #421), from the site's today and the
      // pilot still running on a map walked this month (pilotFirstWalk).
      const today = localDate(now, off);
      const dflt = actionDates({ today, firstWalk: pilotFirstWalk(maps, { from: r.from, to: r.to, today, offsetMinutes: off }), openDays });
      const count = h('p', { class: 'meta mr-count', id: 'mr-sentence-count', 'data-test': 'mr-count', 'aria-live': 'polite' });
      const tell = (v) => { const over = tooLongWords(v); count.textContent = over ? `${over}. Make it shorter to save it.` : `${SENTENCE_MAX - v.trim().length} characters left.`; count.classList.toggle('is-over', !!over); };
      // No maxlength: the box never cuts what is typed; the count says how many too many (#423).
      const box = h('input', { type: 'text', id: 'mr-sentence', value: mine.text, autocomplete: 'off', 'aria-describedby': 'mr-sentence-hint mr-sentence-count',
        oninput: (e) => { draft = { ...draft, month: r.month, text: e.target.value }; tell(e.target.value); } });
      const keep = (k) => (e) => { draft = { ...draft, month: r.month, text: box.value, [k]: e.target.value }; };
      const due = h('input', { type: 'date', id: 'mr-due', 'data-test': 'mr-due', min: today, value: mine.due || dflt.due, onchange: keep('due') });
      const again = h('input', { type: 'date', id: 'mr-again', 'data-test': 'mr-again', min: today, value: mine.again || dflt.again, onchange: keep('again') });
      tell(mine.text);
      kids.push(h('div', { class: 'mr-form' },
        h('label', { for: 'mr-sentence' }, 'One sentence: what will be done next'),
        h('p', { class: 'meta', id: 'mr-sentence-hint' }, `At most ${SENTENCE_MAX} characters. What, never who: no names. For example "Open the second desk window at 08:15 on clinic mornings".`),
        box, count,
        h('div', { class: 'mr-dates' }, h('label', { for: 'mr-due' }, 'Due by', due), h('label', { for: 'mr-again' }, 'Walk again by', again)),
        h('p', { class: 'meta' }, `Owner: ${roleById(a?.ownerRole || ctx.role)?.name || ctx.role}. On the due date it shows on that role's Now.`),
        h('p', {}, h('button', { type: 'button', class: 'btn', 'data-test': 'mr-save', onclick: () => save(r, box.value, due.value, again.value) }, 'Save the sentence')),
        msg ? h('p', { class: 'notice', role: 'alert' }, msg) : null));
    } else {
      kids.push(h('p', {}, `Not typed yet. The sentence is typed by the ${REPORT_ROLES.map((x) => roleById(x)?.name || x).join(', the ')}.`));
    }
    const action = part('action', 5, 'What we will do next', ...kids);

    const print = h('div', { class: 'mr-actions' },
      h('button', { type: 'button', class: 'btn', 'data-test': 'mr-print', 'aria-describedby': 'mr-print-note',
        onclick: () => { if (document.documentElement.dataset.practice === 'on') { printNote = 'Practice is on: the report would show practice taps. Print after you leave practice.'; load(); return; } if (!r.ready) { printNote = 'Type and save the action sentence first (part 5). Then print.'; load(); return; } window.print(); } }, 'Print or save as PDF'),
      h('p', { class: printNote ? 'notice' : 'meta', id: 'mr-print-note', 'data-test': 'mr-print-note', role: printNote ? 'alert' : null },
        printNote || (r.ready ? 'Opens your browser\'s print: choose a printer, or "Save as PDF". One A4 page.' : 'Print opens once the action sentence (part 5) is saved.')));

    const period = periodWords(r, now, off);
    return h('article', { class: 'mr-sheet', 'data-test': 'month-report', 'data-print-alone': '', 'aria-labelledby': 'mr-title' },
      h('header', { class: 'mr-head' },
        h('h2', { id: 'mr-title' }, `${place}: ${r.label}`),
        h('p', { class: 'meta' }, `Monthly report, ${period}. Counted on this device from what staff recorded; no AI is used.`),
        scope ? h('p', { class: 'meta', 'data-test': 'mr-scope', style: scope.label ? 'font-weight:700' : null }, scope.words) : null),
      h('div', { class: 'mr-grid' }, longest, ba, seen, left, action),
      h('p', { class: 'meta mr-foot' }, 'How this is counted: walks are timed by step and role, never by person. Patients seen: called in by a clinician, or closed as seen with no times. Left before being seen: arrived, then left. Never closed: arrived at a clinic that has ended, never called in or closed. How patients felt: complaints, concerns, compliments and feedback cards by the day received, as on the Feedback page. Long-wait check-in: patients who waited past the site\'s limit, and of them how many were spoken to; never by person or role. Example settings, not standards.'),
      print);
  }

  await load();
  return redrawOnChange(ctx, () => { if (!busy) load(); });
}
