// The one-page monthly report (pilot pack P19, ospeli/ospeli#356): five parts for one calendar
// month, per site and for both sites, for the clinic's owner. One pure function, read by the
// Monthly report screen (modules/clinics/month-view.js) through ospeli_clinics_month_report.
//
//   1. The longest wait on the month's walks and where it is: the step it is before, its time and
//      the number of walks it rests on, picked by the Result's own rule (modules/result-data.js
//      walksLongest: 30 s or more, planned waits left out, the wait before the step). Beside it,
//      P18's median "Wait to be seen" from the clinic queue (core/clinic-measures.js). Two different
//      waits, two different names: "Longest wait on the walks" and "Wait to be seen (median)".
//   2. Before and after a change a person marked on a walked map (ospeli_maps_change_set) in or
//      before the month, read by the SAME run-chart rule as the Result's dated chart
//      (modules/result-run.js runChart and runWords, P5). With too few walks after the mark it says
//      "Not enough walks yet"; it never says a change worked unless the rule says so, and even then
//      only what the rule shows.
//   3. Patients seen (called in, plus closed as "Seen, no times"), from P18.
//   4. Left before being seen, and missed appointments, from P18.
//   5. One action sentence typed by a person for that month and site set (MONTH_NOTE_EVENT). No AI
//      writes or suggests it.
// Anything with no data is null and said as NOT_RECORDED ("not recorded this month"), never a 0.
//
// Sites: a clinic session's site is its place's (P18). Walked maps carry no site of their own: a map
// is read as a site's when an action raised from one of its steps (P3) names a place at that site,
// or when the record holds one site only; any other map is counted under both sites only, and a
// site's report says how many such maps there are.
// No clock: the caller passes the month. Steps and roles only; no person is named, timed or ranked.
import { clinicMeasures } from './clinic-measures.js';
import { walkRecords, walkRanges } from './walk.js';
import { minWords } from './durations.js';
import { deriveActions, ACTION_STATES } from './actions.js';
import { stepIdOfSource } from './walk-actions.js';
import { walksLongest } from '../modules/result-data.js';
import { MIN_LONGEST_WAIT_SEC } from './walk.js';
import { longestTimeOf } from '../modules/result-words.js';
import { runChart, runWords } from '../modules/result-run.js';

export const NOT_RECORDED = 'not recorded this month';
export const NOT_ENOUGH_WALKS = 'Not enough walks yet';
export const BOTH = 'both';
export const MONTH_PATTERN = '^[0-9]{4}-(0[1-9]|1[0-2])$';
// The typed sentence: one line, plain text, at most this many characters (local setting).
export const MONTH_NOTE_MAX = 200;
export const MONTH_NOTE_EVENT = 'report.month-note-set';
export const LONGEST_NAME = 'Longest wait on the walks';
export const WAIT_SEEN_NAME = 'Wait to be seen (median, clinic queue)';
// The one line under the title: definitions and sources, example settings marked as such.
export const HOW_TO_READ = `How to read this: ${LONGEST_NAME} is the longest wait before one step, on walks timed this month (30 seconds or more; planned waits left out; local definition). ${WAIT_SEEN_NAME} is from the Arrived tap to the first call, from the clinic queue. Before and after uses the walk chart's rule: 6 walks in a row on one side of the middle line, or 5 in a row going one way (standard run-chart rules). Seen, left before being seen and missed come from the clinic queue. The sentence is typed by a person. Example data, not a real clinic.`;

const MONTH = new RegExp(MONTH_PATTERN);
// Control characters and the two Unicode line breaks: a sentence is one plain line.
const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f\\u2028\\u2029]');
const MIN_MS = 60e3;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NO_LONG_WAIT_MONTH = (n) => `No wait of ${MIN_LONGEST_WAIT_SEC} seconds or more on the ${n === 1 ? 'walk' : `${n} walks`} timed this month.`;
// "46 to 51 min" says the unit once; "54 min to 1 h 8 min" keeps both (the Result's way).
const spanWords = (lo, hi) => { const a = minWords(lo); const b = minWords(hi); return /^\d+ min$/.test(a) && /^\d+ min$/.test(b) ? `${a.replace(' min', '')} to ${b}` : `${a} to ${b}`; };
const walksN = (n) => `${n} ${n === 1 ? 'walk' : 'walks'}`;
const patientsN = (n) => `${n} ${n === 1 ? 'patient' : 'patients'}`;

export const validMonth = (m) => typeof m === 'string' && MONTH.test(m);
export const monthWords = (m) => (validMonth(m) ? `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '');
// The month's start and end on the site's own clock, in ms: [from, to).
export function monthBounds(month, offsetMinutes = 0) {
  const y = Number(month.slice(0, 4)); const mo = Number(month.slice(5, 7));
  return { from: Date.UTC(y, mo - 1, 1) - offsetMinutes * MIN_MS, to: Date.UTC(y, mo, 1) - offsetMinutes * MIN_MS };
}
export const monthOf = (at, offsetMinutes = 0) => new Date(Date.parse(at) + offsetMinutes * MIN_MS).toISOString().slice(0, 7);
const prevMonth = (m) => { const y = Number(m.slice(0, 4)); const mo = Number(m.slice(5, 7)); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; };

// The typed sentence: plain text on one line. Returns the trimmed text, or throws a plain-words Error.
export function checkMonthNote(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Type one sentence: what will be done next month.');
  const t = text.trim();
  if (t.length > MONTH_NOTE_MAX) throw new Error(`Keep it to one sentence of at most ${MONTH_NOTE_MAX} characters (this one has ${t.length}).`);
  if (CONTROL.test(t)) throw new Error('One line only: no line breaks or tabs.');
  return t;
}
// The latest sentence for a month and site set ({ text, at, role }), or null. Events are read strictly.
export function monthNoteOf(events, month, scope) {
  let out = null;
  for (const e of events || []) {
    if (e?.type !== MONTH_NOTE_EVENT || e.data?.month !== month || e.data?.scope !== scope) continue;
    const t = e.data.text;
    if (typeof t === 'string' && t.trim() && t.length <= MONTH_NOTE_MAX) out = { text: t, at: e.at, role: e.actorRole };
    else if (t === null) out = null;
  }
  return out;
}

function siteFinder(entities) {
  const byId = new Map((entities || []).map((e) => [e.id, e]));
  return (id) => {
    let e = id ? byId.get(id) : null; let n = 0;
    while (e && e.type !== 'site' && n++ < 20) e = byId.get(e.parentId);
    return e?.type === 'site' ? e.id : null;
  };
}

// Months with any clinic session or walk, newest first, never after `latest`.
export function reportMonths(events, maps, { offsetMinutes = 0 } = {}) {
  const set = new Set();
  for (const e of events || []) if (e?.type === 'session.planned' && typeof e.data?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.data.date)) set.add(e.data.date.slice(0, 7));
  for (const m of maps || []) for (const r of walkRecords(m)) if (r.startedAt) set.add(monthOf(r.startedAt, offsetMinutes));
  return [...set].filter(validMonth).sort().reverse();
}
// The last full month with data before `now`; else this month if it has data; else last month.
export function defaultMonth(events, maps, now, { offsetMinutes = 0 } = {}) {
  const current = monthOf(now, offsetMinutes);
  const months = reportMonths(events, maps, { offsetMinutes });
  return months.find((m) => m < current) || (months.includes(current) ? current : prevMonth(current));
}

// One walked map, read once: its records, the Result's range, its site, and its walk actions.
function readMap(map, actions, siteOf, oneSite) {
  const records = walkRecords(map);
  if (!records.length) return null;
  const list = map.today || [];
  const rg = walkRanges(list, records);
  const mine = actions.filter((a) => a.sources.some((s) => s.kind === 'walk' && stepIdOfSource(s.id)?.replace(/-s\d+$/, '') === map.id));
  const sites = new Set(mine.map((a) => siteOf(a.placeId)).filter(Boolean));
  const site = sites.size === 1 ? [...sites][0] : sites.size === 0 && oneSite ? oneSite : null;
  return { map, records, list, rg, site, actions: mine };
}

// Part 1 for a set of maps: the longest wait on the month's walks, by the Result's rule.
function longestOf(maps, lo, hi) {
  let best = null; let walks = 0; let none = 0;
  for (const x of maps) {
    const ns = x.records.map((r, k) => k + 1).filter((n) => { const t = Date.parse(x.records[n - 1].startedAt); return t >= lo && t < hi && x.rg.walks[n - 1]?.usable !== false; });
    if (!ns.length) continue;
    walks += ns.length;
    const l = walksLongest(x.list, x.records, x.rg, ns);
    if (!l.longest.length) { none += ns.length; continue; }
    const top = l.longest[0];
    const key = top.stepId || `off:${top.name}`;
    const vals = top.walks.map((n) => l.walks[n - 1].longest.find((y) => y.key === key)).filter(Boolean);
    const maxSec = Math.max(...vals.map((v) => v.waitSec));
    const c = { mapId: x.map.id, mapTitle: x.map.title, stepName: top.name, after: top.after || null, walksOn: top.walks.length, walksInMonth: ns.length, maxSec,
      atLeast: vals.some((v) => v.atLeast), time: longestTimeOf(l, top) };
    if (!best || c.maxSec > best.maxSec || (c.maxSec === best.maxSec && c.walksOn > best.walksOn)) best = c;
  }
  if (!walks) return null;
  if (!best) return { none: true, walks, words: NO_LONG_WAIT_MONTH(walks) };
  const where = best.after ? `after “${best.after}”` : `before “${best.stepName}”`;
  const on = best.walksOn === best.walksInMonth ? `on ${best.walksOn === 1 ? 'the 1 walk' : `all ${best.walksOn} walks`}` : `on ${best.walksOn} of ${best.walksInMonth} walks`;
  return { ...best, walks, words: `${best.time} ${where}: the longest wait ${on} of map “${best.mapTitle}” this month.` };
}

// Part 2: before and after each change marked in or before the month, by the walk chart's rule.
function changesOf(maps, hi) {
  const out = [];
  for (const x of maps) {
    const n = Number.isInteger(x.map.changeAfterWalk) && x.map.changeAfterWalk > 0 ? Math.min(x.map.changeAfterWalk, x.records.length) : null;
    if (!n) continue;
    // The mark's time, as the Result's chart sets it: the start of the first walk after it; with none yet, just after the last walk.
    const next = x.records[n]?.startedAt;
    const markMs = next ? Date.parse(next) : Date.parse(x.records[x.records.length - 1].startedAt) + 1;
    if (!(markMs < hi)) continue;
    // The chart's points: walks walked to the end, on a clock that held, started before the month ends.
    const points = x.records.map((r, k) => ({ r, w: x.rg.walks[k] })).filter(({ r, w }) => w?.usable !== false && !r.clockMoved && !r.stoppedEarly && r.startedAt && Date.parse(r.startedAt) < hi)
      .map(({ r, w }) => ({ at: r.startedAt, sec: w.elapsedSec }));
    const c = runChart(points, markMs);
    const after = c.points.filter((p) => p.side === 'after').map((p) => p.sec);
    const said = runWords(c);
    const words = c.verdict === 'not-yet' ? said.replace(/^Not a real change yet:/, `${NOT_ENOUGH_WALKS}:`) : said;
    const span = after.length ? (minWords(Math.min(...after)) === minWords(Math.max(...after)) ? minWords(after[0]) : spanWords(Math.min(...after), Math.max(...after))) : null;
    const acts = x.actions.filter((a) => Date.parse(a.createdAt) < hi).map((a) => ({ id: a.id, title: a.title, status: ACTION_STATES[a.status]?.name || a.status }));
    out.push({ mapId: x.map.id, mapTitle: x.map.title, markAt: new Date(markMs).toISOString(), verdict: c.verdict, dir: c.dir, before: c.before, after: c.after,
      middleSec: c.median, afterSpan: span, real: c.verdict === 'shift' || c.verdict === 'trend', notEnough: c.verdict === 'not-yet', words, actions: acts });
  }
  return out.sort((a, b) => Date.parse(b.markAt) - Date.parse(a.markAt));
}

// events: the event log; month: 'YYYY-MM'; entities: places and sites; maps: the walked maps
// (setting "process-maps": { maps }); offsetMinutes: the site clock (default: the first site's).
// Returns { month, label, from, to, sites: [{ id, name }], scopes: { <siteId>|both: report } }.
export function monthlyReport(events, { month, entities = [], maps = [], offsetMinutes = null } = {}) {
  if (!validMonth(month)) throw new Error('month must be YYYY-MM, for example 2026-11.');
  const offset = offsetMinutes ?? (entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const { from, to } = monthBounds(month, offset);
  const sites = entities.filter((e) => e.type === 'site').map((s) => ({ id: s.id, name: typeof s.name === 'string' ? s.name : s.id }));
  const siteOf = siteFinder(entities);
  const cm = clinicMeasures(events, { from, to, entities, offsetMinutes: offset });
  const actions = deriveActions(events || []).all;
  const read = (maps || []).map((m) => readMap(m, actions, siteOf, sites.length === 1 ? sites[0].id : null)).filter(Boolean);
  const scope = (id) => {
    const mine = id === BOTH ? read : read.filter((x) => x.site === id);
    const m = id === BOTH ? cm.both : cm.bySite[id] || null;
    const recorded = !!m && (m.seen + m.noTimes + m.missed + m.leftUnseen + m.sessions) > 0;
    const seenN = recorded ? m.seen + m.noTimes : null;
    const changes = changesOf(mine, to);
    return {
      id, name: id === BOTH ? (sites.length > 1 ? 'Both sites' : 'All') : sites.find((s) => s.id === id)?.name || id,
      // A site's report: walked maps not read as any site's are in the both-sites report only.
      unlinkedMaps: id === BOTH ? 0 : read.filter((x) => !x.site).length,
      longest: longestOf(mine, from, to),
      waitToBeSeen: recorded && m.waitToBeSeenMedianSec != null ? { sec: m.waitToBeSeenMedianSec, of: m.seen, words: `${minWords(m.waitToBeSeenMedianSec)}, the median of ${patientsN(m.seen)} called in` } : null,
      change: changes.length ? changes : null,
      seen: recorded ? { n: seenN, noTimes: m.noTimes, words: `${patientsN(seenN)}${m.noTimes ? ` (${m.noTimes} of them closed as "Seen, no times")` : ''}` } : null,
      leftUnseen: recorded ? { n: m.leftUnseen, words: patientsN(m.leftUnseen) } : null,
      missed: recorded ? { n: m.missed, words: `${m.missed} missed ${m.missed === 1 ? 'appointment' : 'appointments'}` } : null,
      note: monthNoteOf(events, month, id),
    };
  };
  const scopes = { [BOTH]: scope(BOTH) };
  for (const s of sites) scopes[s.id] = scope(s.id);
  return { month, label: monthWords(month), from: new Date(from).toISOString(), to: new Date(to).toISOString(), sites, scopes };
}

// A report's parts in words, NOT_RECORDED where there is nothing, for the screen and the print alike.
export function reportWords(r) {
  const change = r.change ? r.change.map((c) => `Map “${c.mapTitle}”: ${c.words}${c.afterSpan ? ` After the mark: ${walksN(c.after)}, ${c.afterSpan} start to finish.` : ''}`) : null;
  return {
    longest: r.longest ? r.longest.words : NOT_RECORDED,
    waitToBeSeen: r.waitToBeSeen ? r.waitToBeSeen.words : NOT_RECORDED,
    change: change || [NOT_RECORDED],
    seen: r.seen ? r.seen.words : NOT_RECORDED,
    leftUnseen: r.leftUnseen ? r.leftUnseen.words : NOT_RECORDED,
    missed: r.missed ? r.missed.words : NOT_RECORDED,
    note: r.note ? r.note.text : NOT_RECORDED,
  };
}
