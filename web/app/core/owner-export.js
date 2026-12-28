// Export for the owner (pilot pack P24, ospeli/ospeli#361): the month's walks, clinic measures and
// actions as one CSV file a spreadsheet opens, made on the device and kept there (a download; nothing
// is sent anywhere). Pure: no clock, no storage, no screen. The Data page passes in what it read.
//
// The month: the same calendar month as the one-page monthly report (P19, modules/monthly-report.js),
// one definition in core/month-report-actions.js (monthBounds, defaultMonth): the site's own month, and
// in its first 7 days the month just ended. Its measures are counted by monthMeasures below, which the
// report reads too, so the CSV and the report give the same seen and left-unseen figures. The file says
// its own From and To (the last day counted: the month's end, or today while the month is running).
//
// One file with sections, not one file per table: a phone saves one download per tap without asking
// again, and Excel and LibreOffice open a single .csv straight into one sheet, where each section is
// a title row, a header row and its rows, with an empty row between sections.
// Spreadsheet-safe: UTF-8 with a byte order mark (so Excel reads the accents and dashes as UTF-8),
// commas, CRLF line ends, a cell quoted when it holds a comma, a quote or a line break, and a text
// cell that starts with = + - @ (or a tab or carriage return) given a leading apostrophe, so a
// spreadsheet never runs it as a formula. Dates are ISO (YYYY-MM-DD) and times HH:MM at the site;
// durations are plain numbers of minutes (whole minutes, the one rounding rule, core/durations.js),
// with the exact seconds beside the median wait.
//
// Feedback (#408): counts of complaints, concerns, compliments and feedback cards received in the
// month, per site and for all sites (core/month-feedback.js, the report's own figures). Never a person,
// a role, a record id or a typed note.
// After the file's own lines, the report's part 1 (the longest wait and where) and part 2 (before and
// after the change marked on each walk map), as the report counts them (#403), then its parts 3 and 4
// as the Clinic measures section ("Patients seen", "Left before being seen").
// Measures come from the one calculation (core/clinic-measures.js clinicMeasures), per site and for
// both sites. Walks are listed by map and walk code; actions by their code, with the owner as a role.
// No patient names (there are none in these records) and no person: flows by role and site only.
import { clinicMeasures, clinicWeeks, NO_SITE, allSitesName, lateStartsOf, LATE_STARTS_OFF, LATE_TAP_WORDS } from './clinic-measures.js';
// The report's parts 1 and 2 (longest wait, before and after the change), read from the report's own
// data so the file says the same figures and words (#403). The report reads monthMeasures from here:
// the two modules import each other, and each uses the other only inside functions.
import { monthReportData, longestLines } from '../modules/monthly-report.js';
import { slotCatalogue } from './slots.js';
import { MODULE_PACKS } from './modules.js';
import { walkRecords } from './walk.js';
import { inDateOrder } from './walk-order.js';
import { visitTimes } from './visit-words.js';
import { deriveActions, ACTION_STATES, CHECK_RESULTS, SOURCE_KINDS } from './actions.js';
import { roleById, currentWords } from './model.js';
import { monthBounds, defaultMonth } from './month-report-actions.js';
// The dated walk chart's own split (P5): the mark sits at the start of the walk after it, and a walk
// at it or later is after the change. One rule, read here as the chart and the report read it.
import { runChart } from '../modules/result-run.js';
import { markAt } from '../modules/result-chart.js';
import { monthFeedback, FEEDBACK_NO_SITE } from './month-feedback.js';

const MIN = 60e3;
export const BOM = '﻿';
export const EOL = '\r\n';

const localDay = (ms, off) => new Date(ms + off * MIN).toISOString().slice(0, 10);
const localHm = (ms, off) => new Date(ms + off * MIN).toISOString().slice(11, 16);
const wholeMin = (sec) => (sec == null ? null : Math.round(sec / 60));

// The month for a device clock `now` (ISO or ms) at a site `offsetMinutes` from UTC, or a given month
// ('YYYY-MM'): { month, label, from, to } with from and to in ms (to not included), the report's dates.
export function monthPeriod(now, offsetMinutes = 0, month = null) {
  const b = monthBounds(month ?? defaultMonth(typeof now === 'number' ? new Date(now).toISOString() : now, offsetMinutes), offsetMinutes);
  if (!b) throw new Error('month is YYYY-MM, for example 2026-11');
  return { month: b.month, label: b.label, from: Date.parse(b.from), to: Date.parse(b.to) };
}

// The clinic measures of a month: the one calculation (clinicMeasures, with the slot catalogue as the
// Clinic day screen counts it), read by both this export and the monthly report.
// lateStarts false (#371): no late-start figure (the report never shows one).
// now (optional, #453): also count neverClosed, visits still "Arrived" at a clinic that has ended.
export function monthMeasures(events, { month, entities = [], offsetMinutes = 0, lateStarts = true, now = null } = {}) {
  const b = monthBounds(month, offsetMinutes);
  if (!b) throw new Error('month is YYYY-MM, for example 2026-11');
  return clinicMeasures(events || [], { from: b.from, to: b.to, entities, offsetMinutes, catalogue: slotCatalogue(MODULE_PACKS, null), lateStarts, ...(now == null ? {} : { now }) });
}
// Patients seen, as the report counts them: seen with times plus seen with no times.
// #453: the column beside "Left before being seen" (at the row's end, so earlier columns keep their place):
// visits still Arrived at a clinic that has ended, never called in or closed. Counted, never closed for anyone.
export const NEVER_CLOSED = 'Never closed';
// #144 first arrival: of the late clinic starts, those whose first patient came after the planned start.
// At the row's end, as Never closed was (#453), so the earlier columns keep their place.
export const NOBODY_AT_START = 'Late starts with nobody waiting at the start';
export const neverClosedWords = (n) => `${n} ${n === 1 ? 'visit was' : 'visits were'} never closed, so Left before being seen may be too low.`;
export const seenOf = (x) => (x?.seen || 0) + (x?.noTimes || 0);

// One cell. Numbers as they are; text made safe for a spreadsheet (formula injection) and quoted when needed.
export function csvCell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const csvLine = (cells) => cells.map(csvCell).join(',');

// A place's name in today's words, or its id.
const nameOf = (places, id) => (id && places.get(id) ? currentWords(places.get(id).name) : id || '');
const roleName = (id) => roleById(id)?.name || id || '';
const yesNo = (b) => (b ? 'Yes' : 'No');

// The steps of one walk record with their names, for the visit times (Arrived to Left).
function recordItems(list, rec) {
  const byId = new Map(list.map((s) => [s.id, s]));
  return (rec.steps || []).map((s) => {
    const st = s.stepId != null ? byId.get(s.stepId) : null;
    return { name: st ? st.name : s.name || '', waitSec: s.waitSec || 0, workSec: s.workSec || 0, afterVisit: !!(s.afterVisit || st?.afterVisit) };
  });
}

// Each walk of a map ('Before' | 'After' | '' when no change is marked), by record id, split as the
// dated walk chart splits it (#413): walks 1 to N before the change a person marked, later walks after.
function changeSides(map, records) {
  const sides = new Map();
  // Counted with the walks in date order, as walkRecords gives them (core/walk-order.js, #444).
  const n = inDateOrder(map).changeAfterWalk;
  if (!(Number.isInteger(n) && n > 0) || !records.length) return sides;
  const model = { afterWalk: Math.min(n, records.length), walks: records.map((rec) => ({ rec })) };
  const at = markAt(model);
  if (at == null) return sides;
  const c = runChart(records.map((rec, i) => ({ at: rec.startedAt, sec: 0, i })).filter((p) => p.at), at);
  for (const p of c.points) sides.set(records[p.i].id, p.side === 'after' ? 'After' : 'Before');
  return sides;
}

// Everything the file holds. events: the event log; maps: the 'process-maps' setting's maps;
// entities: places and sites; now: the device clock; offsetMinutes: the site clock (default: the
// first site's); month: 'YYYY-MM' (default: the report's month for now). Returns { text, fileName,
// period, measures, sites, walks, actions } (rows as arrays).
// scope: what "Both sites" is counted from on this device (core/clinic-pool.js clinicScope; #398): its
// label goes in the row's name ("Both sites (this phone only)") and its words in the file's head.
// lateStarts (#371): whether late clinic starts are counted at this site (core/clinic-measures.js
// lateStartsAt, which the Data page reads); left out, the log's own setting over "on". Off: the
// late-start columns are left out and the file's head says "Late starts: off at this site".
// A walk's ID in the file (#450). A walk made on this phone keeps its own ID (walk-001). A walk added
// from another phone's file carries that phone's pool label (walk-001@k3f9a2c1, core/walk-pool.js), and
// every phone has a walk-001, so it reads walk-001-k3f9a2c1: different walks never share an ID, and the
// same walk reads the same every time the file is made. The label is random and names no one. Any
// other "@" suffix is left off as before, so a spreadsheet cell never starts or carries an "@" part.
export function walkIdOf(id) {
  const s = String(id);
  const m = /^(.*)@([a-z0-9]{6,16})$/.exec(s);
  return m ? `${m[1]}-${m[2]}` : s.replace(/@.*$/, '');
}

export function ownerExport({ events = [], maps = [], entities = [], now, offsetMinutes = null, month = null, scope = null, lateStarts = null } = {}) {
  const late = typeof lateStarts === 'boolean' ? lateStarts : lateStartsOf(events, true);
  const lateCols = (cols) => (late ? cols : []);
  const off = offsetMinutes ?? (entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const p = monthPeriod(now, off, month);
  const { from, to } = p;
  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  const places = new Map(entities.map((e) => [e.id, e]));
  const inMonth = (iso) => { const t = Date.parse(iso); return t >= from && t < to; };

  // Clinic measures: per site in the record's own order, a place with no site, then both sites.
  const m = monthMeasures(events, { month: p.month, entities, offsetMinutes: off, lateStarts: late, now: nowMs });
  // The report's longest wait (part 1) and before and after lines (part 2), for the same month (#403).
  const rep = monthReportData(events, { month: p.month, entities, maps, now: nowMs, offsetMinutes: off });
  const lw = rep.longestWait;
  // "In the report": the report's own line(s) for part 1, word for word: one line, or "Before the change: …"
  // and "After: …" when a change is marked (#410, longestLines).
  const longestRows = lw
    ? [[currentWords(lw.map || ''), lw.step, lw.where, wholeMin(lw.medianSec), lw.medianSec, lw.walks, lw.ofWalks, longestLines(lw).map((l) => l.replace(/^./, (c) => c.toUpperCase())).join(' ')]]
    : [['No walk this month.']];
  const changeRows = rep.beforeAfter.length
    ? rep.beforeAfter.map((c) => [currentWords(c.map || ''), c.changeAt ? localDay(Date.parse(c.changeAt), off) : null, c.afterWalk,
      wholeMin(c.before.medianSec), c.before.walks, wholeMin(c.after.medianSec), c.after.walks, c.verdictWords])
    : [['No change marked on a walk map yet.']];
  const sites = entities.filter((e) => e.type === 'site');
  const blank = clinicMeasures([], { lateStarts: late, now: nowMs }).both;
  const measureRows = [
    ...sites.map((s) => [s.id, currentWords(s.name), m.bySite[s.id] || blank]),
    ...(m.bySite[NO_SITE] ? [[NO_SITE, 'No site', m.bySite[NO_SITE]]] : []),
    ...(sites.length > 1 ? [['both', allSitesName(sites.length, scope), m.both]] : []),
  ].map(([, name, x]) => [name, seenOf(x), wholeMin(x.waitToBeSeenMedianSec), x.waitToBeSeenMedianSec, x.seen, x.noTimes, x.missed, x.leftUnseen, ...lateCols([x.lateStarts, x.lateStartsMaybe]), x.sessions, x.neverClosed ?? 0, ...lateCols([x.lateStartsNobodyHere ?? 0])]);

  // #411: the same measures week by week: the last 4 clinic weeks (from Monday, #486) up to the file's To (now while
  // the month is running, else the month's end), one row per week per site and one for both, each
  // week saying whether a change was marked on a walk map in it. Its own section: the month rows above
  // stay as they were.
  const weekEnd = Math.min(to, nowMs);
  const weeks = clinicWeeks(events, { end: weekEnd, maps, entities, offsetMinutes: off, catalogue: slotCatalogue(MODULE_PACKS, null), lateStarts: late, now: nowMs });
  const weekRows = weeks.flatMap((w) => [
    ...sites.map((s) => [currentWords(s.name), w.bySite[s.id] || blank]),
    ...(w.bySite[NO_SITE] ? [['No site', w.bySite[NO_SITE]]] : []),
    ...(sites.length > 1 ? [[sites.length === 2 ? 'Both sites' : 'All sites', w.both]] : []),
  ].map(([name, x]) => [w.n, localDay(w.from, off), localDay(w.to - 1, off), name, yesNo(w.changes.length), seenOf(x), wholeMin(x.waitToBeSeenMedianSec), x.waitToBeSeenMedianSec, x.seen,
    x.missed, x.leftUnseen, ...lateCols([x.lateStarts]), x.neverClosed ?? 0, ...lateCols([x.lateStartsNobodyHere ?? 0])]));

  // How patients felt (ospeli/ospeli#408): the report's counts per site and for all sites, counts only.
  const fb = monthFeedback(events, { month: p.month, entities, offsetMinutes: off });
  const feedbackLines = [
    ['Feedback'],
    ['Site', 'Complaints', 'Concerns', 'Compliments', 'Feedback cards', 'Cards good or very good'],
    ...[...fb.sites.map((x) => [x.id === FEEDBACK_NO_SITE ? 'No site' : currentWords(x.name), x]), ...(sites.length > 1 ? [[sites.length === 2 ? 'Both sites' : 'All sites', fb.all]] : [])]
      .map(([name, x]) => [name, x.complaints, x.concerns, x.compliments, x.cards, x.cardsGood]),
    [],
  ];

  // Walks started in the month, map by map, oldest first. Each with its side of the change marked on
  // its map (a spreadsheet filter on that column splits before from after, #413) and, after the fixed
  // columns, one column per step of its map's list: the wait before that step in whole minutes (a
  // step walked twice adds both waits; a step not walked is empty). With walks on more than one map,
  // each step column is named with its map, so every column holds one step of one map.
  const walkRows = [];
  const stepCols = []; // { mapIdx, stepId, name, title }
  const mapsIn = [];
  for (const map of maps || []) {
    const recs = walkRecords(map);
    if (recs.some((r) => inMonth(r.startedAt))) mapsIn.push(map);
  }
  mapsIn.forEach((map, mapIdx) => {
    const list = Array.isArray(map.today) ? map.today : map.today?.steps || [];
    for (const st of list) if (st?.id != null) stepCols.push({ mapIdx, stepId: st.id, name: currentWords(st.name || ''), title: currentWords(map.title || '') });
  });
  const stepHeads = [];
  for (const c of stepCols) {
    let head = mapsIn.length > 1 ? `${c.title}: wait before ${c.name} (min)` : `Wait before ${c.name} (min)`;
    for (let k = 2; stepHeads.includes(head); k++) head = head.replace(/( \(step \d+\))? \(min\)$/, ` (step ${k}) (min)`);
    stepHeads.push(head);
  }
  mapsIn.forEach((map, mapIdx) => {
    const list = Array.isArray(map.today) ? map.today : map.today?.steps || [];
    const records = walkRecords(map);
    const sides = changeSides(map, records);
    for (const rec of records) {
      if (!inMonth(rec.startedAt)) continue;
      const stepWaits = stepCols.map((c) => {
        if (c.mapIdx !== mapIdx) return null;
        const mine = (rec.steps || []).filter((x) => x.stepId === c.stepId);
        return mine.length ? wholeMin(mine.reduce((n, x) => n + (x.waitSec || 0), 0)) : null;
      });
      const items = recordItems(list, rec);
      const inVisit = items.filter((s) => !s.afterVisit);
      const wait = inVisit.reduce((n, s) => n + s.waitSec, 0);
      const work = inVisit.reduce((n, s) => n + s.workSec, 0);
      const vt = visitTimes(items);
      const t = Date.parse(rec.startedAt);
      walkRows.push([t, [currentWords(map.title || ''), walkIdOf(rec.id), localDay(t, off), localHm(t, off), yesNo(!rec.stoppedEarly), yesNo(rec.clockMoved),
        wholeMin(wait + work), wholeMin(wait), wholeMin(work), vt ? wholeMin(vt.waitToBeSeenSec) : null, vt ? wholeMin(vt.doorToDoorSec) : null,
        sides.get(rec.id) || null, ...stepWaits]]);
    }
  });
  walkRows.sort((a, b) => a[0] - b[0]);

  // Actions open at some time in the month: raised before its end, not done or dropped before its
  // start. Also an action done before the month whose walk-again date falls in it (#413): the month
  // its change is walked again and checked, so its row sits beside the walks that check it.
  const firstDay = localDay(from, off); const lastDay = localDay(to - 1, off);
  const againIn = (a) => a.status === 'done' && a.checkBy != null && a.checkBy >= firstDay && a.checkBy <= lastDay;
  const actionRows = deriveActions(events).all
    .filter((a) => Date.parse(a.createdAt) < to && ((!(a.doneAt && Date.parse(a.doneAt) < from) && !(a.droppedAt && Date.parse(a.droppedAt) < from)) || againIn(a)))
    .map((a) => [a.id, a.title, roleName(a.ownerRole), ACTION_STATES[a.status]?.name || a.status, localDay(Date.parse(a.createdAt), off), a.dueDate,
      a.doneAt ? localDay(Date.parse(a.doneAt), off) : null, a.checkBy, a.checkResult ? CHECK_RESULTS[a.checkResult] : null,
      a.sources.map((s) => SOURCE_KINDS[s.kind]).join('; '), nameOf(places, a.placeId)]);

  const fromDay = localDay(from, off); const toDay = localDay(Math.min(to - 1, nowMs), off);
  const lines = [
    ['Ospeli: the month for the owner'],
    ['What', 'Value'],
    ['Month', p.label], ['From', fromDay], ['To', toDay], ['Made at', `${localDay(nowMs, off)} ${localHm(nowMs, off)}`],
    ['Same as', `The one-page monthly report for ${p.label}.`],
    ['Times', 'Dates and times at the site. Durations in whole minutes.'],
    ['Kept', 'Made on this device. Nothing was sent anywhere.'],
    ['Wait to be seen', LATE_TAP_WORDS], // #490
    ['Weeks', `The last ${weeks.length} clinic weeks, each from Monday, up to ${weekEnd === nowMs ? `${localDay(nowMs, off)} ${localHm(nowMs, off)}` : `the end of ${localDay(to - 1, off)}`}; week 1 may start before the month. A change marked on a walk map is shown in its week.`],
    ...(scope?.words && sites.length > 1 ? [[sites.length === 2 ? 'Both sites' : 'All sites', scope.words]] : []),
    ...(late ? [] : [[LATE_STARTS_OFF]]),
    [],
    ['Longest wait'],
    ['Map', 'Step', 'Where', 'Longest wait (min)', 'Longest wait (seconds)', 'Walks it was the longest', 'Walks in the month', 'In the report'],
    ...longestRows,
    [],
    ['Before and after the change'],
    ['Map', 'First walk after the change', 'Changed after walk', 'Before: start to finish (min)', 'Before: walks', 'After: start to finish (min)', 'After: walks', 'What the chart says'],
    ...changeRows,
    [],
    ['Clinic measures'],
    ['Site', 'Patients seen', 'Median wait to be seen (min)', 'Median wait to be seen (seconds)', 'Patients in the median', 'Seen with no times', 'Missed appointments', 'Left before being seen', ...lateCols(['Late clinic starts', 'Maybe late starts']), 'Clinic sessions counted', NEVER_CLOSED, ...lateCols([NOBODY_AT_START])],
    ...measureRows,
    [],
    ['Clinic measures by week'],
    ['Week', 'From', 'To', 'Site', 'Change marked', 'Patients seen', 'Median wait to be seen (min)', 'Median wait to be seen (seconds)', 'Patients in the median', 'Missed appointments', 'Left before being seen', ...lateCols(['Late clinic starts']), NEVER_CLOSED, ...lateCols([NOBODY_AT_START])],
    ...weekRows,
    [],
    ...feedbackLines,
    ['Walks'],
    ['Map', 'Walk', 'Date', 'Start time', 'Walked to the end', 'Clock changed', 'Start to finish (min)', 'Waiting (min)', 'Hands-on (min)', 'Wait to be seen (min)', 'Door to door (min)', 'Before or after the change', ...stepHeads],
    ...walkRows.map(([, r]) => r),
    [],
    ['Actions'],
    ['Action', 'What', 'Owner (role)', 'Status', 'Raised', 'Due', 'Done', 'Walk again by', 'Did it work', 'Came from', 'Place'],
    ...actionRows,
  ];
  return {
    text: BOM + lines.map(csvLine).join(EOL) + EOL,
    fileName: `ospeli-month-${fromDay}-to-${toDay}.csv`,
    period: { month: p.month, label: p.label, from, to, fromDay, toDay },
    measures: m, weeks, sites: sites.length, walks: walkRows.length, actions: actionRows.length,
  };
}
