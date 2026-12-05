// Finance and budgets (area D1): pure functions over the event log. The budget lines themselves are
// the shared budget line object (core/budgets.js); this file reads them for one month the way a
// budget holder asks: "Am I on plan this month, and what is committed but not yet spent?"
// No screen code, no storage and no clock: the caller passes the month and the day.
//
// Plain words for each line, the order lines are shown in (over plan first), the module's measures,
// the guide (three fixed rules, not AI, each with its basis) and the flags a person or an agent
// raises from them. A flag is a suggestion to look at a line: it changes no figure, and only a
// person clears it.
//
// Money is whole minor units (cents) inside, as in the core; on screen it is shown in whole units of
// the site's currency (XXX, "no currency", is shown as "units"). No pay for a person, no patient-level
// cost: a line is a total for a place and a category.
//
// Events this module writes (all { type, subject, actorRole, at, data }):
//   finance.guide-set     subject 'finance-guide'  { on }
//   finance.flag-raised   subject flag id ff-00001 { lineId, costCentreId, category, year, month, reason, source, plan, spent, committed }
//   finance.flag-cleared  subject flag id          { outcome }

import { BUDGET_EVENT_TYPES, OVER_PCT_DEFAULT, figures, overBy, pctOneDecimal, periodOf } from '../../core/budgets.js';

export const GUIDE_SUBJECT = 'finance-guide';
export const FINANCE_EVENT_TYPES = ['finance.guide-set', 'finance.flag-raised', 'finance.flag-cleared'];
export const READ_TYPES = [...BUDGET_EVENT_TYPES, ...FINANCE_EVENT_TYPES];
export const FLAG_ID_PATTERN = '^ff-[0-9]{5,}$';
const FLAG_ID = /^ff-(\d{5,})$/;

// Example settings, not standards: a site sets its own.
export const PACE_FROM_DAY = 7;   // the pace rule waits this many days into the month, so one early order is not "running ahead"
export const PACE_PCT = 125;      // running ahead: spent more than this per cent of the plan for the days gone
export const YTD_OVER_PCT = OVER_PCT_DEFAULT; // over for the year: the core measure's per cent (5)

export const GUIDE_RULES = [
  { id: 'commitments-tip-over', name: 'Commitments would take the month over',
    when: 'Spent this month is within the plan, but spent plus what is committed (ordered, not yet paid) is more than the plan.',
    suggests: 'Check the open commitments on the line before ordering more.',
    basis: 'Plain arithmetic on the line\'s own figures (plan, spent, committed). Example setting, not a standard.' },
  { id: 'spending-ahead', name: 'Spending ahead of the month',
    when: `From day ${PACE_FROM_DAY} of the month, spent so far is more than ${PACE_PCT}% of the plan for the days gone (the plan spread evenly over the month).`,
    suggests: 'Look at what is driving spend before the month ends.',
    basis: `A straight-line pace through the month. Day ${PACE_FROM_DAY} and ${PACE_PCT}% are example settings, not standards; spend that comes in lumps (a monthly contract) can trip it.` },
  { id: 'over-year-to-date', name: 'Over plan for the year so far',
    when: `Spent this financial year so far is more than ${YTD_OVER_PCT}% above the plan so far.`,
    suggests: 'Talk to the finance officer about the rest of the year.',
    basis: `The same test as the shared measure "Lines over budget". ${YTD_OVER_PCT}% is an example setting, not a standard.` },
];
export const RULE_IDS = GUIDE_RULES.map((r) => r.id);
export const ruleById = (id) => GUIDE_RULES.find((r) => r.id === id) || null;
// Where the person or agent raising a flag read it from.
export const FLAG_SOURCES = [
  { id: 'guide-rule', word: 'The finance guide on this page' },
  { id: 'budget-lines', word: 'The budget lines and entries in Ospeli' },
  { id: 'spend-sheet', word: 'A spend sheet from the finance team' },
];
export const FLAG_SOURCE_IDS = FLAG_SOURCES.map((s) => s.id);
export const CLEAR_OUTCOMES = ['Checked: no action needed', 'Order or spend held back', 'Plan to be talked through with finance', 'Flag was not right'];

// ---- money in words ----
// Whole units from minor units, rounded half away from zero, with a comma every three digits.
export function wholeUnits(minor) {
  if (!Number.isInteger(minor)) throw new Error('whole minor units only');
  const a = Math.abs(minor);
  const q = Math.floor((a + 50) / 100);
  return (minor < 0 && q ? -q : q);
}
const commas = (n) => String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export const unitWord = (currency) => (currency === 'XXX' || !currency ? 'units' : currency);
const oneWord = (currency) => (currency === 'XXX' || !currency ? 'unit' : currency);
// "1 unit", "2 units", "under 1 unit"; a negative amount keeps its sign ("minus under 1 unit").
export function money(minor, currency) {
  const a = Math.abs(minor);
  const sign = minor < 0 ? 'minus ' : '';
  if (a > 0 && a < 50) return `${sign}under 1 ${oneWord(currency)}`;
  const n = wholeUnits(a);
  return `${sign}${commas(n)} ${n === 1 ? oneWord(currency) : unitWord(currency)}`;
}
// A share as words, one decimal: "99.6%", "0.4%", "100%". Something that is not nothing never reads
// "0%": below 0.05% it reads "under 0.1%". null when there is nothing to divide by.
export function pctText(num, den) {
  const p = pctOneDecimal(num, den);
  if (p == null) return null;
  if (num !== 0 && p === 0) return 'under 0.1%';
  return `${Math.abs(p)}%`;
}
// A measure's value as the page shows it.
export function kpiText(k, currency) {
  if (k.value == null) return 'None yet';
  if (k.unit === 'money') return money(k.value, currency);
  if (k.unit === '%') return `${pctText(k.numerator, k.denominator)} (${k.numerator} of ${k.denominator})`;
  return `${k.numerator} of ${k.denominator}`;
}

// Undo: the budget holder may take back an entry they recorded for this long after saving it. After
// that, the finance officer puts it right (ospeli_budgets_correct). Example setting, not a standard.
export const UNDO_MINUTES = 15;

// ---- the guide switch: on until a person switches it off ----
export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'finance.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

// ---- flags ----
export function deriveFlags(events) {
  const flags = new Map();
  for (const e of events) {
    if (e.type === 'finance.flag-raised' && typeof e.subject === 'string' && FLAG_ID.test(e.subject) && !flags.has(e.subject) && e.data && typeof e.data === 'object') {
      const d = e.data;
      flags.set(e.subject, { id: e.subject, lineId: d.lineId, costCentreId: d.costCentreId, category: d.category, year: d.year, month: d.month, reason: d.reason, source: d.source,
        seen: { plan: d.plan, spent: d.spent, committed: d.committed }, at: e.at, byRole: e.actorRole, cleared: null });
    } else if (e.type === 'finance.flag-cleared') {
      const f = flags.get(e.subject);
      if (f && !f.cleared) f.cleared = { outcome: e.data?.outcome ?? null, at: e.at, byRole: e.actorRole };
    }
  }
  return flags;
}
export const openFlagOn = (flags, lineId) => [...flags.values()].find((f) => f.lineId === lineId && !f.cleared) || null;
export function nextFlagId(events) {
  let max = 0;
  for (const e of events) { const m = e.type === 'finance.flag-raised' ? FLAG_ID.exec(e.subject) : null; if (m) max = Math.max(max, Number(m[1])); }
  return `ff-${String(max + 1).padStart(5, '0')}`;
}

// ---- one line, one month ----
// state: over (spent more than the plan), at-risk (within plan, but spent plus committed is over),
// on (within plan with commitments), none (nothing planned, spent or committed this month).
export function monthFigures(line, month) {
  const plan = line.months[month - 1]; const spent = line.actual[month - 1]; const committed = line.committed[month - 1];
  const left = plan - spent - committed;
  const state = spent > plan ? 'over' : spent + committed > plan ? 'at-risk' : plan === 0 && spent === 0 && committed === 0 ? 'none' : 'on';
  return { plan, spent, committed, left, state };
}
const pctWords = (num, den) => { const p = pctText(num, den); return p == null ? '' : ` (${p})`; };
export function monthWords(f, currency) {
  const m = (x) => money(x, currency);
  if (f.state === 'over') return f.plan === 0 ? `No plan this month, and ${m(f.spent)} spent` : `Over plan by ${m(f.spent - f.plan)}${pctWords(f.spent - f.plan, f.plan)}`;
  if (f.state === 'at-risk') return `On plan so far, but the ${m(f.committed)} committed would take it ${m(f.spent + f.committed - f.plan)} over`;
  if (f.state === 'none') return 'Nothing planned, spent or committed this month';
  return `On plan: ${m(f.left)} left to spend after commitments`;
}
export function yearFigures(line, month) {
  const y = figures(line, month, { ytd: true });
  const state = overBy(y.budget, y.actual, YTD_OVER_PCT) ? 'over' : y.actual > y.budget ? 'just-over' : 'on';
  return { plan: y.budget, spent: y.actual, committed: y.committed, variance: y.variance, variancePct: y.variancePct, state };
}
export function yearWords(y, currency) {
  const m = (x) => money(x, currency);
  if (y.plan === 0 && y.spent === 0) return 'Year to date: nothing planned or spent yet';
  if (y.state === 'over') return `Year to date: over plan by ${m(-y.variance)}${y.plan ? pctWords(-y.variance, y.plan) : ''}`;
  if (y.state === 'just-over') return `Year to date: ${m(-y.variance)} over plan, within ${YTD_OVER_PCT}%`;
  return `Year to date: ${m(y.variance)} under plan`;
}

// Over plan first (most over first), then lines the commitments would take over (most first), then
// lines on plan (least left first), then lines with nothing this month.
const RANK = { over: 0, 'at-risk': 1, on: 2, none: 3 };
export function lineOrder(a, b) {
  const fa = a.month; const fb = b.month;
  if (RANK[fa.state] !== RANK[fb.state]) return RANK[fa.state] - RANK[fb.state];
  const key = (f) => (f.state === 'over' ? -(f.spent - f.plan) : f.state === 'at-risk' ? -(f.spent + f.committed - f.plan) : f.left);
  return key(fa) - key(fb) || (a.lineId < b.lineId ? -1 : a.lineId > b.lineId ? 1 : 0);
}

// The month for a set of lines added up, with its words.
export function totalsOf(lines, month, currency) {
  const t = { plan: 0, spent: 0, committed: 0 };
  for (const l of lines) { const f = monthFigures(l, month); t.plan += f.plan; t.spent += f.spent; t.committed += f.committed; }
  const f = { ...t, left: t.plan - t.spent - t.committed };
  f.state = f.spent > f.plan ? 'over' : f.spent + f.committed > f.plan ? 'at-risk' : f.plan === 0 && f.spent === 0 && f.committed === 0 ? 'none' : 'on';
  const m = (x) => money(x, currency);
  f.words = f.state === 'over' ? `Over plan this month by ${m(f.spent - f.plan)}`
    : f.state === 'at-risk' ? `On plan so far this month, but what is committed would take you ${m(f.spent + f.committed - f.plan)} over`
      : f.state === 'none' ? 'Nothing planned for this month yet'
        : `On plan this month: ${m(f.left)} left to spend after commitments`;
  return f;
}

// The warning the total carries: lines that commitments would take over this month, and lines over
// plan for the year so far by more than the set per cent (the guide's third rule), named.
export function riskOf(lines, month) {
  const atRisk = lines.filter((l) => monthFigures(l, month).state === 'at-risk').length;
  const yearOver = lines.filter((l) => yearFigures(l, month).state === 'over');
  return { atRisk, overForYear: yearOver.length, words: `${atRisk} at risk this month, ${yearOver.length} over for the year`, overForYearIds: yearOver.map((l) => l.id) };
}

// ---- the guide's rules, for one line ----
// at: { month, day, days, isNow } where day is the day of the month now and days the days in it.
export function ruleCheck(ruleId, line, at, currency) {
  const f = monthFigures(line, at.month);
  const m = (x) => money(x, currency);
  if (ruleId === 'commitments-tip-over') {
    return f.state === 'at-risk'
      ? { holds: true, why: `Plan ${m(f.plan)}, spent ${m(f.spent)}, committed ${m(f.committed)}: if all of it is spent, the month ends ${m(f.spent + f.committed - f.plan)} over.` }
      : { holds: false, why: f.state === 'over' ? 'the line is already over plan this month' : 'spent plus committed is within the plan this month' };
  }
  if (ruleId === 'spending-ahead') {
    if (!at.isNow) return { holds: false, why: 'the pace rule is for the month now only' };
    if (at.day < PACE_FROM_DAY) return { holds: false, why: `the pace rule starts on day ${PACE_FROM_DAY} of the month` };
    if (f.plan <= 0) return { holds: false, why: 'the line has no plan this month' };
    if (f.state === 'over') return { holds: false, why: 'the line is already over plan this month' };
    const ahead = BigInt(f.spent) * BigInt(at.days) * 100n > BigInt(f.plan) * BigInt(at.day) * BigInt(PACE_PCT);
    const pace = Math.round((f.spent * at.days) / at.day);
    return ahead
      ? { holds: true, why: `Day ${at.day} of ${at.days}: spent ${m(f.spent)} of a ${m(f.plan)} plan. At this pace the month ends near ${m(pace)}, about ${m(pace - f.plan)} over.` }
      : { holds: false, why: 'spend is not running ahead of the month' };
  }
  if (ruleId === 'over-year-to-date') {
    const y = yearFigures(line, at.month);
    return y.state === 'over'
      ? { holds: true, why: `Plan so far ${m(y.plan)}, spent so far ${m(y.spent)}: ${m(-y.variance)} over${y.plan ? pctWords(-y.variance, y.plan) : ''}.` }
      : { holds: false, why: `spend this year is not more than ${YTD_OVER_PCT}% over the plan so far` };
  }
  return { holds: false, why: 'no such rule' };
}
export const GUIDE_SOURCE = 'Fixed rule in Ospeli, worked out from the budget line\'s own figures (not AI)';
export function suggestions(lines, at, currency, { categoryName = (c) => c, placeName = (p) => p } = {}) {
  const out = [];
  for (const line of lines) {
    for (const r of GUIDE_RULES) {
      const c = ruleCheck(r.id, line, at, currency);
      if (!c.holds) continue;
      out.push({ rule: r.id, lineId: line.id, costCentreId: line.costCentreId, text: `${categoryName(line.category)}, ${placeName(line.costCentreId)}: ${r.name.toLowerCase()}. ${r.suggests}`,
        why: c.why, basis: r.basis, source: GUIDE_SOURCE });
    }
  }
  return out;
}

// ---- measures (each recomputed from the event log in tests/unit/finance.test.mjs) ----
export const KPIS = [
  { id: 'lines-over-plan', name: 'Lines over plan this month', unit: 'lines',
    definition: 'Budget lines whose actual spend recorded for the month is more than the plan for the month, out of the lines with a plan, spend or a commitment that month.',
    counts: 'Lines with spent > plan for the month.', outOf: 'Lines with a plan, spend or a commitment in the month.',
    leavesOut: 'Reversed entries. Lines with nothing planned, spent or committed that month. Commitments (a line only committed over is not counted here; see "Left to spend after commitments").',
    source: 'local definition', target: null, targetText: 'No target set: example measure, not a standard.' },
  { id: 'committed-not-spent', name: 'Committed but not yet spent, this month', unit: 'money',
    definition: 'Commitments recorded for the month (orders placed, contracts signed) minus what was released from them, with reversed commitments left out: money promised that is not yet recorded as spent.',
    counts: 'Open commitment amounts for the month.', outOf: 'None (a total).',
    leavesOut: 'Commitments for other months. Released amounts. Reversed commitments.',
    source: 'local definition (the arithmetic of the shared measure "Committed but not spent", for one month)', target: null, targetText: 'No target set.' },
  { id: 'left-after-commitments', name: 'Left to spend after commitments', unit: 'money',
    definition: 'The plan for the month minus actual spend for the month minus open commitments for the month. Below zero: the month goes over if every commitment is spent.',
    counts: 'Plan - spent - committed.', outOf: 'None (a total).', leavesOut: 'Reversed entries; other months.',
    source: 'local definition', target: null, targetText: 'No target set.' },
  { id: 'flags-checked', name: 'Flags checked by a person', unit: '%',
    definition: 'Flags raised on these lines in the month (by a person, or by an agent and accepted by a person) that a person has since cleared with an outcome, out of the flags raised in the month.',
    counts: 'Flags raised in the month and cleared.', outOf: 'Flags raised in the month.', leavesOut: 'Agent suggestions still waiting for a person (they are not flags yet).',
    source: 'local definition', target: null, targetText: 'No target set.' },
];

export function linesOverPlan(lines, month) {
  const used = lines.filter((l) => monthFigures(l, month).state !== 'none');
  const over = used.filter((l) => monthFigures(l, month).state === 'over');
  return { value: used.length ? over.length : null, numerator: over.length, denominator: used.length };
}
export function committedNotSpent(lines, month) {
  const v = lines.reduce((s, l) => s + monthFigures(l, month).committed, 0);
  return { value: v, numerator: v, denominator: null };
}
export function leftAfterCommitments(lines, month) {
  const v = lines.reduce((s, l) => s + monthFigures(l, month).left, 0);
  return { value: v, numerator: v, denominator: null };
}
// Flags on `lineIds` raised in financial year `year`, month `month` (the site's own calendar).
export function flagsChecked(flags, { lineIds, year, month, offsetMinutes = 0, yearStartMonth = 1 }) {
  const ids = new Set(lineIds);
  const raised = [...flags.values()].filter((f) => ids.has(f.lineId) && (() => { const p = periodOf(f.at, { offsetMinutes, yearStartMonth }); return p.year === year && p.month === month; })());
  const cleared = raised.filter((f) => f.cleared);
  return { value: raised.length ? cleared.length / raised.length : null, numerator: cleared.length, denominator: raised.length };
}
