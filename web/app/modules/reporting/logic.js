// Performance reporting (area D4): pure functions. No screen code, no storage, no clock (now is passed in).
//
// This module adds no measure of its own in slice 1. Every value on a report is the measure's own
// calculation run on the event log: the bed board's and engineering's measures through the core
// KPI library (core/kpi.js computeKpi), the same function the KPI tiles and ospeli_kpi_get call.
// Nothing here counts a measure a second way. Reports flows and services, never people.

import { KPIS as CORE_KPIS, computeKpi, formatKpi } from '../../core/kpi.js';
import { deriveCodes, ERROR_REASON } from '../../core/codes.js';

const MIN = 60e3;
const DAY = 864e5;
export const GUIDE_SUBJECT = 'reporting-guide';

// The periods a report covers. A week starts on Monday at midnight, site time; a month on the 1st.
export const PERIODS = { 'this-week': 'This week', 'last-week': 'Last week', 'this-month': 'This month' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
// A moment in site time, as y, m (0-11), d, plus weekday (0 Sunday).
const local = (ms, off) => { const d = new Date(ms + off * MIN); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay() }; };
// Midnight site time of a local calendar day, as a UTC moment in milliseconds.
const midnight = (y, m, d, off) => Date.UTC(y, m, d) - off * MIN;
export const dayWords = (ms, off) => { const l = local(ms, off); return `${l.d} ${MONTHS[l.m]} ${l.y}`; };
const dateId = (ms, off) => { const l = local(ms, off); return `${l.y}-${pad(l.m + 1)}-${pad(l.d)}`; };
const iso = (ms) => new Date(ms).toISOString();
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// A moment in site time, in words: "Thu 26 Nov 2026, 14:00 site time" (never the device's clock).
export function siteTimeWords(at, off = 0) {
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + off * MIN);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} site time`;
}

// { key, id, label, since, until, partial, before: { label, since, until } }
// id is the stable name of the period (w-2026-11-23 for the week from Monday 23 Nov; m-2026-11).
export function periodBounds(key, nowIso, offsetMinutes = 0) {
  if (!PERIODS[key]) throw new Error(`unknown period ${key}`);
  const off = offsetMinutes;
  const now = Date.parse(nowIso);
  const l = local(now, off);
  if (key === 'this-month' ) {
    const start = midnight(l.y, l.m, 1, off);
    const prev = midnight(l.m === 0 ? l.y - 1 : l.y, l.m === 0 ? 11 : l.m - 1, 1, off);
    return { key, id: `m-${l.y}-${pad(l.m + 1)}`, label: `${MONTHS[l.m]} ${l.y} so far (to ${dayWords(now, off)})`, since: iso(start), until: iso(now), partial: true,
      before: { label: `${MONTHS[local(prev, off).m]} ${local(prev, off).y} (whole month)`, since: iso(prev), until: iso(start) } };
  }
  const monday = midnight(l.y, l.m, l.d - ((l.wd + 6) % 7), off);
  const week = (from) => `Week from Monday ${dayWords(from, off)}`;
  if (key === 'this-week') {
    return { key, id: `w-${dateId(monday, off)}`, label: `${week(monday)}, so far`, since: iso(monday), until: iso(now), partial: true,
      before: { label: `${week(monday - 7 * DAY)} (whole week)`, since: iso(monday - 7 * DAY), until: iso(monday) } };
  }
  const start = monday - 7 * DAY;
  return { key, id: `w-${dateId(start, off)}`, label: week(start), since: iso(start), until: iso(monday), partial: false,
    before: { label: `${week(start - 7 * DAY)}`, since: iso(start - 7 * DAY), until: iso(start) } };
}

// The measures on a report, by the module that owns them. Slice 1: the measures the core KPI
// library counts (the bed board's and engineering's). Other modules' measures are listed on the
// page with their definitions and read on their own pages until the core can hand them over for a
// chosen period (reported as a needed core change).
export const MODULE_OF = {
  occupancy: 'beds', alos: 'beds', 'patient-hours-waiting-bed': 'beds', 'decision-to-bed': 'beds', 'bed-turnaround': 'beds', 'discharge-timing': 'beds',
  'open-work-orders': 'engineering', 'overdue-work-orders': 'engineering',
};
export const MODULE_NAMES = { beds: 'Bed board', engineering: 'Engineering' };
// Counted at the end of the period, not over it.
export const POINT_IN_TIME = new Set(['occupancy', 'open-work-orders', 'overdue-work-orders']);
// What "a case" is for a measure worked out over cases (a median, a mean or a share of cases).
// A count or a bed census has no cases to be too few of.
export const CASES = {
  alos: 'patients discharged', 'patient-hours-waiting-bed': 'patients who waited', 'decision-to-bed': 'patients admitted from the emergency department',
  'bed-turnaround': 'beds cleaned', 'discharge-timing': 'discharges',
};

// ---- the guide: one fixed rule, one switch ----
// Example setting, not a standard: below this many cases a median, mean or share moves a lot by
// chance from one period to the next, so it is flagged, never hidden.
export const MIN_CASES = 10;
export const GUIDE_RULES = [
  { id: 'too-few-cases', name: 'Too few cases to read',
    text: `A measure worked out from fewer than ${MIN_CASES} cases in the period is flagged: with so few, a change from the period before can be chance. Read it with the count beside it.`,
    basis: `Example setting (${MIN_CASES} cases), not a standard: the same small-number rule the clinics and diagnostics pages use. Set locally.` },
];
export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'reporting.guide-set' && e.subject === GUIDE_SUBJECT) on = e.data?.on !== false;
  return on;
}
export const casesOf = (id, res) => (CASES[id] ? (res.denominator ?? 0) : null);
export function ruleTooFew(rows) {
  return rows.filter((r) => r.cases != null && r.value != null && r.cases < MIN_CASES)
    .map((r) => ({ rule: 'too-few-cases', kpiId: r.id, text: `${r.name}: only ${r.cases} ${CASES[r.id]} in the period. Too few cases to read a change from the period before; read the count with it.` }));
}

const sortEvents = (events) => [...events].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : (a.seq ?? 0) - (b.seq ?? 0)));
const keep = (res) => ({ value: res.value ?? null, numerator: res.numerator ?? null, denominator: res.denominator ?? null, ...(res.p90 != null ? { p90: res.p90 } : {}) });

// A target says once that it is an example: the library's own "(example target; set locally)" is
// folded into "example setting, not a standard; set locally".
export function targetWords(k) {
  if (k.target == null) return k.targetText;
  const bare = k.targetText.replace(/\s*\(example target; set locally\)\s*$/, '');
  if (bare !== k.targetText) return `${bare}: example setting, not a standard; set locally`;
  return `${k.targetText.replace(/\(local example; /, '(')}: example setting, not a standard`;
}

// The words "how this was counted", one line per measure.
export function howCounted(kpi, { period, eventCount, offsetMinutes }) {
  const range = POINT_IN_TIME.has(kpi.id)
    ? `counted at the end of the period (${dayWords(Date.parse(period.until), offsetMinutes)})`
    : `over ${dayWords(Date.parse(period.since), offsetMinutes)} to ${dayWords(Date.parse(period.until) - 1, offsetMinutes)}, site time`;
  const beds = kpi.id === 'occupancy' ? ' Uses today\'s bed count for a past period.' : '';
  const record = RECORD_WORDS[kpi.id] ? ` Counted from ${RECORD_WORDS[kpi.id]}.` : '';
  return `${MODULE_NAMES[MODULE_OF[kpi.id]]}'s own calculation (the same as its KPI tile), ${range}, from ${eventCount.toLocaleString('en')} events in the event log on this device.${beds}${record}`;
}

// Every measure for a period and the period before: (events, { period, bedCount, offsetMinutes }).
// Each value is computeKpi(id, events, { since, until, bedCount, utcOffsetMinutes }), unchanged.
export function measureRows(events, { period, bedCount, offsetMinutes = 0 }) {
  const sorted = sortEvents(events);
  const opts = (p) => ({ since: p.since, until: p.until, bedCount, utcOffsetMinutes: offsetMinutes });
  return CORE_KPIS.filter((k) => MODULE_OF[k.id]).map((k) => {
    const res = computeKpi(k.id, sorted, opts(period));
    const was = computeKpi(k.id, sorted, opts(period.before));
    return {
      id: k.id, module: MODULE_OF[k.id], moduleName: MODULE_NAMES[MODULE_OF[k.id]], name: k.name, unit: k.unit, diagnostic: !!k.diagnostic,
      ...keep(res), display: formatKpi(k, res.value ?? null),
      cases: casesOf(k.id, res), casesWord: CASES[k.id] ?? null,
      before: { ...keep(was), display: formatKpi(k, was.value ?? null) },
      pointInTime: POINT_IN_TIME.has(k.id),
      counts: k.numerator, outOf: k.denominator, leavesOut: k.exclusions, source: k.source,
      targetText: targetWords(k),
      howCounted: howCounted(k, { period, eventCount: events.length, offsetMinutes }),
      ...(k.id === 'decision-to-bed' ? { alongside: edAlongside(sorted, period) } : {}),
    };
  });
}

// ---- the emergency department board's own record, beside the bed board's (#262, #266) ----
// Two records hold a decision to admit. The bed board's emergency department stays (ae.* events)
// give the core measure "Decision to admit to ward bed (ED)": the decision to the patient arriving
// in a ward bed. The emergency department board (module ed) keeps each attendance as a patient code
// of the kind "ed-attendance" and counts "Decision to admit to departure": the first decision to
// admit to leaving the department. They are different records and different end points, so the
// figures differ. This counts the ED board's measure the way its page does, from the same events,
// with the board's own stage order (a stage out of order is ignored, as there); a pack may not
// import another module, so the order is written here: keep it the same as STAGES in modules/ed/logic.js.
const ED_KIND = 'ed-attendance';
const EDS = { arrived: 'ed.arrived', triaged: 'ed.triaged', seen: 'ed.seen', admit: 'ed.decision-admit', home: 'ed.decision-home',
  bed: 'ed.bed-asked', departed: 'ed.departed', lbs: 'ed.left-before-seen' };
const ED_FINAL = [EDS.departed, EDS.lbs];
const ED_STAGES = [
  { id: EDS.arrived, word: 'Arrived', after: [] },
  { id: EDS.triaged, word: 'Triaged', after: [EDS.arrived] },
  { id: EDS.seen, word: 'Seen', after: [EDS.arrived, EDS.triaged] },
  { id: EDS.admit, word: 'Decision: admit', after: [EDS.seen, EDS.home] },
  { id: EDS.home, word: 'Decision: home', after: [EDS.seen, EDS.admit, EDS.bed] },
  { id: EDS.bed, word: 'Bed asked for', after: [EDS.admit] },
  { id: EDS.departed, word: 'Left the department', after: [EDS.home, EDS.admit, EDS.bed] },
  { id: EDS.lbs, word: 'Left before being seen', after: [EDS.arrived, EDS.triaged] },
];
const ED_PACK = [{ id: 'ed', CODE_KINDS: [{ id: ED_KIND, word: 'Emergency attendance', services: { emergency: 'Emergency department' }, sources: ['walk-in', 'referral', 'transfer-in'],
  placeTypes: ['department'], openRoles: ['ae-nic'], stageRoles: ['ae-nic'], closeRoles: ['ae-nic'], stages: ED_STAGES, openStage: EDS.arrived }] }];
// Example setting, not a standard (the ED board's own): decisions to admit counted over this.
export const ED_ADMIT_WAIT_HOURS = 12;
const medianOf = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
// (events, { since, until, hours }) -> { value (median hours), numerator (over the limit), denominator, n, over }
export function edDecisionToDeparture(events, { since, until, hours = ED_ADMIT_WAIT_HOURS }) {
  const { codes } = deriveCodes(events, { packs: ED_PACK });
  const h = [];
  for (const c of codes.values()) {
    if (c.kind !== ED_KIND || c.closeReason === ERROR_REASON) continue;
    const admitAt = c.stages.find((x) => x.stage === EDS.admit)?.at ?? null;
    const decisions = c.stages.filter((x) => x.stage === EDS.admit || x.stage === EDS.home);
    const ended = c.stages.find((x) => ED_FINAL.includes(x.stage)) || null;
    if (!admitAt || decisions.at(-1)?.stage !== EDS.admit || ended?.stage !== EDS.departed) continue;
    if (!(ended.at >= since && ended.at < until)) continue;
    h.push((Date.parse(ended.at) - Date.parse(admitAt)) / MIN / 60); // as the ED page: minutes, then hours
  }
  const over = h.filter((v) => v > hours).length;
  return { value: medianOf(h), numerator: over, denominator: h.length, n: h.length, over };
}
const ED_FORMAT = { unit: 'hours', decimals: 1 };
export const RECORD_WORDS = {
  'decision-to-bed': 'the bed board\'s emergency department stays (the decision to admit, then the patient arriving in a ward bed)',
};
function edAlongside(events, period) {
  const now = edDecisionToDeparture(events, period);
  const was = edDecisionToDeparture(events, period.before);
  return {
    id: 'ed.decision-to-departure', name: 'Decision to admit to departure (emergency department board)', unit: 'hours',
    record: 'The emergency department board\'s own attendances (its patient codes), counted as on its page: the first decision to admit to leaving the department, median, for admitted patients who left in the period.',
    value: now.value, numerator: now.numerator, denominator: now.denominator, over: now.over, display: formatKpi(ED_FORMAT, now.value),
    before: { value: was.value, denominator: was.denominator, display: formatKpi(ED_FORMAT, was.value) },
    overWords: `over ${ED_ADMIT_WAIT_HOURS} hours (example setting, not a standard)`,
    why: 'The two figures count different records and stop at different moments (arriving in a ward bed, or leaving the department), so they are different. Shown for comparison; it is not one of the report\'s checked figures.',
  };
}

// "12 of 40" beside a share; "from 12" beside a median or mean; nothing beside a count.
export function partsWords(r) {
  if (r.value == null) return '';
  if (r.unit === '%' && r.numerator != null && r.denominator != null) return `${r.numerator} of ${r.denominator}`;
  if (r.unit === 'count') return '';
  if (r.denominator != null) return `from ${r.denominator}${r.casesWord ? ` ${r.casesWord}` : ''}`;
  return '';
}

// ---- the flow report as CSV (made on the device; nothing is sent) ----
export function csvCell(v) {
  let s = v == null ? '' : String(v);
  // A cell a spreadsheet would run as a formula is kept as text.
  if (/^[\s]*[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const num = (v) => (v == null ? '' : Math.round(v * 100) / 100);
export const CSV_HEAD = ['Report', 'Site', 'Module', 'Measure', 'First day (site time)', 'Last day (site time)', 'Period start', 'Period end', 'Value', 'Unit', 'Counted', 'Out of', 'Period before: value',
  'Too few cases', 'Counts', 'Out of (definition)', 'Leaves out', 'Source', 'How this was counted', 'Synthetic data', 'Checked by role', 'Checked at'];
export function csvOf(report) {
  const lines = [CSV_HEAD.map(csvCell).join(',')];
  const flagged = new Set((report.tooFew || []).map((x) => x.kpiId));
  const off = report.utcOffsetMinutes ?? 0;
  const day = (at, back = 0) => (Number.isFinite(Date.parse(at)) ? dayWords(Date.parse(at) - back, off) : '');
  // The figures are for the whole hospital until measures record a site (#262): every row says so.
  const site = report.site.countedFor || report.site.name;
  for (const r of report.measures) {
    lines.push([report.reportId, site, r.moduleName, r.name, day(report.period.since), day(report.period.until, report.period.partial ? 0 : 1), report.period.since, report.period.until, num(r.value), r.unit, num(r.numerator), num(r.denominator), num(r.before.value),
      flagged.has(r.id) ? 'yes' : 'no', r.counts, r.outOf, r.leavesOut, r.source, r.howCounted, report.synthetic ? 'yes' : 'no',
      report.checked?.byRoleName ?? '', report.checked?.at ?? ''].map(csvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

// ---- report status from the log: drafted (a proposal or a person) and checked (people only) ----
export const reportIdOf = (siteId, periodId) => `report-${siteId}-${periodId}`;
// Undo is a step of its own (reporting.report-undone): it takes back the latest step still standing
// (a check, else a draft). Nothing is ever deleted; the status is worked out again from the whole log.
// history lists every step in order, a taken-back one marked takenBack.
export function reportStatus(events, reportId) {
  const standing = []; const history = [];
  for (const e of events) {
    if (e.subject !== reportId) continue;
    if (e.type === 'reporting.report-drafted') {
      const s = { step: 'drafted', at: e.at, byRole: e.actorRole, values: e.data?.values || {} };
      standing.push(s); history.push(s);
    } else if (e.type === 'reporting.report-checked') {
      const s = { step: 'checked', at: e.at, byRole: e.actorRole, values: e.data?.values || {}, note: e.data?.note ?? null };
      standing.push(s); history.push(s);
    } else if (e.type === 'reporting.report-undone') {
      const top = standing.pop();
      if (top) top.takenBack = { at: e.at, byRole: e.actorRole };
      history.push({ step: 'undone', at: e.at, byRole: e.actorRole, tookBack: e.data?.step ?? top?.step ?? null, reason: e.data?.reason ?? null });
    }
  }
  const last = (step) => { const s = standing.filter((x) => x.step === step).at(-1); if (!s) return null; const { step: _s, takenBack: _t, ...rest } = s; return rest; };
  const checked = last('checked'); const drafted = last('drafted');
  return { drafted, checked, status: checked ? 'checked' : drafted ? 'drafted' : 'not-started', mayUndo: standing.at(-1)?.step ?? null, history };
}
export const valuesOf = (rows) => Object.fromEntries(rows.map((r) => [r.id, r.value == null ? null : Math.round(r.value * 1000) / 1000]));
// Measures whose value now differs from the one frozen when the report was checked.
export function changedSince(frozen, rows) {
  const now = valuesOf(rows);
  return Object.keys(now).filter((id) => (frozen?.[id] ?? null) !== now[id]);
}
