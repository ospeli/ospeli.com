// The shared budget line: money planned and spent at a place in the hospital model. Finance and
// budgets (D1) builds on it, and stores, facilities, staffing and any other module can point a
// cost at it. A module opts in with BUDGET_CATEGORIES in its pack (roles for a category it pays
// from); it writes no budget command of its own.
//
// A budget line is a cost centre (a site, building, department, ward or store), a category from
// the pick list below and a financial year. It has a budget for each of its 12 months, and the
// spend recorded against it: actual spend, and commitments (money promised, for example an order
// placed and not yet paid) that are later released. A mistake is put right by a reversing entry,
// never by changing an entry: the log keeps both.
//
// Derived only from the event log (budget.* events), like the task object and the stock item:
// nothing about a budget is stored except events, so a screen, a KPI and an auditor read one
// record. Pure: no clock. The time ("this month") is always given by the caller.
//
// Money is whole numbers of the currency's minor unit (cents), never fractions, with one currency
// code per site (ISO 4217 shape, three capital letters). Until a person sets it, the site's code is
// XXX ("no currency"), so examples never pretend to be in a real one.
//
// No personal pay. A line holds totals for a place and a category: never an amount for one person,
// never a name or a staff id. Staff pay and extra staff cover take no link to another record at
// all, so nothing ties a pay amount to a roster or a person. No field takes typed text.
//
// Events (all { type, subject, actorRole, at, data }):
//   budget.settings-set        subject 'budget-settings'  { currency, yearStartMonth }   once per site; after an amount, only the values in use
//   budget.set                 subject line id            { costCentreId, category, year, months[12], currency }
//   budget.actual-recorded     subject entry id           { lineId, costCentreId, category, year, month, amount, currency, source, ref?, corrects? }
//   budget.commitment-recorded subject entry id           { lineId, costCentreId, category, year, month, amount, currency, ref?, corrects? }
//   budget.commitment-released subject entry id           { commitmentId, amount, currency, reason }
//   budget.entry-reversed      subject entry id           { reverses, amount, currency, reason }
//   budget.line-closed         subject line id            { costCentreId, category, year }     after the year's last day; then nothing moves on the line
// Over budget, variance, available and "committed but not spent" are never stored: they come from the month asked.

export const SETTINGS_SUBJECT = 'budget-settings';
export const BUDGET_EVENT_TYPES = ['settings-set', 'set', 'actual-recorded', 'commitment-recorded', 'commitment-released', 'entry-reversed', 'line-closed'].map((t) => `budget.${t}`);

// The pick list. `pay`: an amount for people's work. It is only ever a total for a place, and takes no record link.
export const CATEGORIES = [
  { id: 'staff-pay', name: 'Staff pay', pay: true },
  { id: 'extra-staff-cover', name: 'Extra staff cover', pay: true },
  { id: 'supplies', name: 'Supplies' },
  { id: 'medicines', name: 'Medicines' },
  { id: 'equipment-repairs', name: 'Equipment and repairs' },
  { id: 'utilities', name: 'Utilities' },
  { id: 'services-contracts', name: 'Services and contracts' },
  { id: 'other', name: 'Other' },
];
export const COST_CENTRE_TYPES = ['site', 'building', 'department', 'ward', 'store'];
// Setting a budget, the site's currency and putting an entry right are for a finance role only.
export const FINANCE_ROLES = ['finance-officer'];
// Who reads every line, whatever a module adds.
export const CORE_READ_ROLES = ['finance-officer', 'coo', 'ops-manager'];
// What a module may give its roles for a category: read the lines, record spend, record and release commitments.
export const BUDGET_VERBS = ['read', 'spend', 'commit'];
export const ACTUAL_SOURCES = ['entered', 'sheet']; // typed from a paper or system record by a person; imported from a sheet
export const RELEASE_REASONS = ['Spent: the actual is recorded', 'Cancelled', 'Smaller than expected', 'Other'];
export const CORRECT_REASONS = ['Wrong amount', 'Wrong month', 'Recorded twice', 'Recorded on the wrong line', 'Other'];

export const DEFAULT_CURRENCY = 'XXX';
export const CURRENCY_PATTERN = '^[A-Z]{3}$';
// One entry, or one month's budget, in minor units: ten billion in a currency with cents. Every
// sum stays far below the largest whole number JavaScript counts exactly (2^53).
export const MAX_AMOUNT = 1e12;
export const MAX_LINE_TOTAL = 1e15;
// The same cap for a whole financial year of the site: the budgets set, the spend and the
// commitments recorded. However many lines there are, a KPI total stays exact.
export const MAX_YEAR_TOTAL = 1e15;
export const YEAR_MIN = 2000;
export const YEAR_MAX = 2100;
// Example setting, not a standard: a line is "over budget" when spend so far is more than this
// many per cent above its budget so far.
export const OVER_PCT_DEFAULT = 5;
export const ENTRY_ID_PATTERN = '^be-[0-9]{5,}$';
export const LINE_ID_PATTERN = '^bl-[0-9]{4}-[a-z][a-z0-9-]*$';

const CURRENCY = new RegExp(CURRENCY_PATTERN);
const ENTRY_ID = /^be-(\d{5,})$/;
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const categoryIds = CATEGORIES.map((c) => c.id);
export const categoryById = (id) => CATEGORIES.find((c) => c.id === id) || null;

// A line's id says what it is: the year, the category and the cost centre. The same three always give the same line.
export const lineIdOf = (costCentreId, category, year) => `bl-${year}-${category}-${costCentreId}`;

export const wholeAmount = (n, min = 1, max = MAX_AMOUNT) => Number.isInteger(n) && n >= min && n <= max;
export const validYear = (y) => Number.isInteger(y) && y >= YEAR_MIN && y <= YEAR_MAX;
export const validMonth = (m) => Number.isInteger(m) && m >= 1 && m <= 12;
export const validCurrency = (c) => typeof c === 'string' && CURRENCY.test(c);

// Twelve whole months from a year's total: the same amount each month, and the cents that do not
// divide go one each to the first months, so the twelve always add up to the total exactly.
export function splitEven(total) {
  if (!Number.isInteger(total) || total < 0) throw new Error('total must be a whole number, 0 or more');
  total += 0; // -0 is 0
  const base = Math.floor(total / 12);
  const rest = total - base * 12;
  return Array.from({ length: 12 }, (_, i) => base + (i < rest ? 1 : 0));
}

// Put the core's categories and the modules' roles together. Throws at load (so a test catches
// it) on a category that is not on the list, an unknown verb, a role that does not exist or a
// verb with no list. packs: [{ id, BUDGET_CATEGORIES?: { category: { roles: { verb: [role ids] } } } }].
export function budgetCatalogue(packs = [], roleIds = []) {
  for (const r of [...FINANCE_ROLES, ...CORE_READ_ROLES]) if (!roleIds.includes(r)) throw new Error(`budget: core role ${r} does not exist`);
  const categories = {};
  for (const c of CATEGORIES) {
    categories[c.id] = { id: c.id, name: c.name, pay: c.pay === true, modules: [],
      roles: { read: [...new Set([...CORE_READ_ROLES, ...FINANCE_ROLES])], spend: [...FINANCE_ROLES], commit: [...FINANCE_ROLES] } };
  }
  for (const p of packs) {
    for (const [id, c] of Object.entries(p.BUDGET_CATEGORIES || {})) {
      const bad = (why) => { throw new Error(`module ${p.id}: budget category ${id}: ${why}`); };
      if (!categories[id]) bad(`not on the list (${categoryIds.join(', ')}); a module points costs at a category, it does not add one`);
      if (categories[id].modules.includes(p.id)) bad('listed twice');
      if (!c || typeof c !== 'object' || !c.roles || typeof c.roles !== 'object') bad('roles is required');
      for (const v of Object.keys(c.roles)) if (!BUDGET_VERBS.includes(v)) bad(`unknown verb ${v}`);
      for (const k of Object.keys(c)) if (k !== 'roles') bad(`unknown field ${k}`);
      for (const v of BUDGET_VERBS) {
        const list = c.roles[v];
        if (!Array.isArray(list)) bad(`roles.${v} is required (an empty list when nobody does this)`);
        for (const r of list) if (!roleIds.includes(r)) bad(`unknown role ${r} in roles.${v}`);
        // Anyone who records spend or commitments reads the line it goes on.
        categories[id].roles[v] = [...new Set([...categories[id].roles[v], ...list, ...(v === 'read' ? [...c.roles.spend || [], ...c.roles.commit || []] : [])])];
      }
      categories[id].modules.push(p.id);
    }
  }
  return { categories };
}

// ---- reading the log ----
const blankLine = (id, costCentreId, category, year) => ({
  id, costCentreId, category, year, months: Array(12).fill(0), budgeted: false, revision: 0, setAt: null, setByRole: null,
  actual: Array(12).fill(0), committed: Array(12).fill(0), actualTotal: 0, lastSeq: 0, closed: false, closedAt: null,
});
// What a financial year of the site holds so far, for the year cap: budgets set now, spend and commitments recorded.
const blankYear = () => ({ budget: 0, actual: 0, committed: 0 });

// Everything about budgets, read from the event log. An event that does not fit (an edited
// import, a currency that is not the site's, an amount out of range) is left out and counted in
// `problems`; nothing is guessed.
export function deriveBudgets(events) {
  const settings = { currency: DEFAULT_CURRENCY, yearStartMonth: 1, setAt: null, setByRole: null };
  const lines = new Map();
  const entries = new Map();
  const years = new Map();
  const yearOf = (y) => { if (!years.has(y)) years.set(y, blankYear()); return years.get(y); };
  let problems = 0; let lastSeq = 0; let amounts = 0;
  const bad = () => { problems += 1; };
  const lineFor = (d) => {
    if (typeof d.costCentreId !== 'string' || !ID_RE.test(d.costCentreId) || d.costCentreId.length > 64 || !categoryIds.includes(d.category) || !validYear(d.year)) return null;
    const id = lineIdOf(d.costCentreId, d.category, d.year);
    if (d.lineId != null && d.lineId !== id) return null;
    // A line is kept only once an event on it fits (touch), so an event left out makes no line.
    return lines.get(id) || blankLine(id, d.costCentreId, d.category, d.year);
  };
  const touch = (line, e) => { lines.set(line.id, line); if ((e.seq ?? 0) > line.lastSeq) line.lastSeq = e.seq ?? 0; };
  const sameCurrency = (d) => d.currency === settings.currency;
  const entry = (e, d, kind, extra) => {
    const en = { id: e.subject, kind, at: e.at, byRole: e.actorRole, seq: e.seq ?? 0, amount: d.amount, reversedBy: null, reason: d.reason ?? null, ...extra };
    entries.set(e.subject, en);
    return en;
  };
  const fresh = (e) => typeof e.subject === 'string' && ENTRY_ID.test(e.subject) && !entries.has(e.subject);

  for (const e of events) {
    if (typeof e.type !== 'string' || !e.type.startsWith('budget.')) continue;
    if ((e.seq ?? 0) > lastSeq) lastSeq = e.seq;
    const d = e.data && typeof e.data === 'object' ? e.data : {};
    switch (e.type) {
      case 'budget.settings-set': {
        // Once per site. After the first amount it can only fix the values already in use: an amount is
        // always in the currency, and a month in the year, it was recorded in.
        if (settings.setAt || e.subject !== SETTINGS_SUBJECT || !validCurrency(d.currency) || !validMonth(d.yearStartMonth)
          || (amounts && (d.currency !== settings.currency || d.yearStartMonth !== settings.yearStartMonth))) { bad(); break; }
        Object.assign(settings, { currency: d.currency, yearStartMonth: d.yearStartMonth, setAt: e.at, setByRole: e.actorRole });
        break;
      }
      case 'budget.set': {
        const line = lineFor(d);
        if (!line || line.closed || e.subject !== line.id || !sameCurrency(d) || !Array.isArray(d.months) || d.months.length !== 12 || !d.months.every((m) => wholeAmount(m, 0))) { bad(); break; }
        // The same budget again is a copy (a log merged twice): the command never writes one.
        if (line.budgeted && line.months.every((m, i) => m === d.months[i])) { bad(); break; }
        const y = yearOf(line.year); const was = sum(line.months); const now = sum(d.months);
        if (y.budget - was + now > MAX_YEAR_TOTAL) { bad(); break; }
        y.budget += now - was;
        Object.assign(line, { months: [...d.months], budgeted: true, revision: line.revision + 1, setAt: e.at, setByRole: e.actorRole });
        touch(line, e); amounts += 1;
        break;
      }
      case 'budget.actual-recorded':
      case 'budget.commitment-recorded': {
        const line = lineFor(d);
        const actual = e.type === 'budget.actual-recorded';
        const y = line && yearOf(line.year);
        if (!line || line.closed || !fresh(e) || !sameCurrency(d) || !validMonth(d.month) || !wholeAmount(d.amount) || (actual && line.actualTotal + d.amount > MAX_LINE_TOTAL)
          || (actual && !ACTUAL_SOURCES.includes(d.source)) || (actual ? y.actual : y.committed) + d.amount > MAX_YEAR_TOTAL) { bad(); break; }
        if (actual) y.actual += d.amount; else y.committed += d.amount;
        // Pay takes no link to another record (nothing ties it to a roster or a person).
        const ref = d.ref && typeof d.ref === 'object' && !categoryById(line.category).pay ? { module: String(d.ref.module), id: String(d.ref.id) } : null;
        entry(e, d, actual ? 'actual' : 'commitment', { lineId: line.id, month: d.month, ref, source: actual ? d.source : null, corrects: typeof d.corrects === 'string' ? d.corrects : null, ...(actual ? {} : { released: 0 }) });
        if (actual) { line.actual[d.month - 1] += d.amount; line.actualTotal += d.amount; } else line.committed[d.month - 1] += d.amount;
        touch(line, e); amounts += 1;
        break;
      }
      case 'budget.commitment-released': {
        const c = entries.get(d.commitmentId);
        if (!fresh(e) || !c || c.kind !== 'commitment' || c.reversedBy || lines.get(c.lineId).closed || !sameCurrency(d) || !wholeAmount(d.amount) || d.amount > c.amount - c.released) { bad(); break; }
        entry(e, d, 'release', { lineId: c.lineId, month: c.month, commitmentId: c.id, ref: null, source: null });
        c.released += d.amount;
        const line = lines.get(c.lineId);
        line.committed[c.month - 1] -= d.amount; touch(line, e);
        break;
      }
      case 'budget.entry-reversed': {
        const t = entries.get(d.reverses);
        // A reversal is not reversed (record the entry again instead); a commitment with releases is
        // reversed only after its releases are; an entry is reversed once.
        if (!fresh(e) || !t || t.kind === 'reversal' || t.reversedBy || lines.get(t.lineId).closed || !sameCurrency(d) || d.amount !== t.amount || (t.kind === 'commitment' && t.released > 0)) { bad(); break; }
        entry(e, d, 'reversal', { lineId: t.lineId, month: t.month, reverses: t.id, ref: null, source: null });
        t.reversedBy = e.subject;
        const line = lines.get(t.lineId);
        if (t.kind === 'actual') { line.actual[t.month - 1] -= t.amount; line.actualTotal -= t.amount; } else if (t.kind === 'commitment') line.committed[t.month - 1] -= t.amount;
        else if (t.kind === 'release') { line.committed[t.month - 1] += t.amount; entries.get(t.commitmentId).released -= t.amount; }
        touch(line, e);
        break;
      }
      case 'budget.line-closed': {
        const line = lineFor(d);
        if (!line || line.closed || e.subject !== line.id) { bad(); break; }
        Object.assign(line, { closed: true, closedAt: e.at });
        touch(line, e);
        break;
      }
      default: bad(); break;
    }
  }
  return { settings, lines, entries, years, problems, lastSeq };
}

// ---- periods ----
const DAY = 864e5;
// The financial year and month of a moment, in the site's own time. The year is the calendar year
// in which the financial year starts; month 1 is its first month.
export function periodOf(at, { offsetMinutes = 0, yearStartMonth = 1 } = {}) {
  const local = new Date((typeof at === 'string' ? Date.parse(at) : at) + offsetMinutes * 60e3);
  const y = local.getUTCFullYear(); const m = local.getUTCMonth() + 1;
  const month = ((m - yearStartMonth + 12) % 12) + 1;
  return { year: m >= yearStartMonth ? y : y - 1, month };
}
// The calendar month a financial month falls in, as YYYY-MM.
export function calendarMonth(year, month, yearStartMonth = 1) {
  const i = yearStartMonth - 1 + month - 1;
  return `${year + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}
export const daysIn = (year, month, yearStartMonth = 1) => { const [y, m] = calendarMonth(year, month, yearStartMonth).split('-').map(Number); return Math.round((Date.UTC(y, m, 1) - Date.UTC(y, m - 1, 1)) / DAY); };

// ---- the numbers, in whole minor units ----
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
// A per cent with one decimal, worked out in whole numbers (BigInt) and rounded half away from
// zero: 1/8 is 12.5, -1/8 is -12.5, 1/3 is 33.3, 2/3 is 66.7. null when there is nothing to divide by.
export function pctOneDecimal(num, den) {
  if (!Number.isInteger(num) || !Number.isInteger(den)) throw new Error('whole numbers only');
  if (den === 0) return null;
  const n = BigInt(num) * 1000n; const dd = BigInt(den);
  let q = n / dd; const r = n % dd;
  const neg = (n < 0n) !== (dd < 0n);
  if (2n * (r < 0n ? -r : r) >= (dd < 0n ? -dd : dd)) q += neg ? -1n : 1n;
  return Number(q) / 10;
}
// Budget, actual and variance (budget minus actual: below zero means over budget) for one month,
// or for months 1 to `month` (year to date). variancePct is the variance as a per cent of the budget.
export function figures(line, month, { ytd = false } = {}) {
  const from = ytd ? 0 : month - 1;
  const budget = sum(line.months.slice(from, month));
  const actual = sum(line.actual.slice(from, month));
  const committed = sum(line.committed.slice(from, month));
  return { budget, actual, committed, variance: budget - actual, variancePct: pctOneDecimal(budget - actual, budget) };
}
// Over budget by more than `overPct` per cent: actual * 100 > budget * (100 + overPct), in whole
// numbers. A line with no budget so far is over as soon as anything is spent on it.
export function overBy(budget, actual, overPct = OVER_PCT_DEFAULT) {
  if (!Number.isInteger(overPct) || overPct < 0) throw new Error('overPct must be a whole number, 0 or more');
  return BigInt(actual) * 100n > BigInt(budget) * BigInt(100 + overPct);
}
export const openCommitments = (line) => sum(line.committed);
// What is left to spend or commit this year: the year's budget minus all spend minus open commitments. Never stored.
export const available = (line) => sum(line.months) - line.actualTotal - openCommitments(line);
// The last day of a financial year, as YYYY-MM-DD.
export const lastDayOf = (year, yearStartMonth = 1) => `${calendarMonth(year, 12, yearStartMonth)}-${String(daysIn(year, 12, yearStartMonth)).padStart(2, '0')}`;

// ---- KPIs (all local definitions: ordinary budget-against-actual arithmetic, no external standard is cited) ----
export const BUDGET_KPIS = [
  { id: 'budget-variance-month', name: 'Variance this month', unit: 'minor units and %',
    definition: 'For each line and in total: the budget for the month minus the actual spend recorded for that month (reversed entries left out). Below zero means over budget. The per cent is the variance divided by the month\'s budget, one decimal, rounded half away from zero; none when the budget is 0.',
    source: 'Local definition (budget minus actual, as a share of budget).' },
  { id: 'budget-variance-ytd', name: 'Variance year to date', unit: 'minor units and %',
    definition: 'As variance this month, over the financial year\'s months 1 to the month asked: budget so far minus actual spend so far.',
    source: 'Local definition (budget minus actual, as a share of budget).' },
  { id: 'budget-lines-over', name: 'Lines over budget', unit: 'lines',
    definition: 'Lines whose actual spend year to date is more than the set per cent above their budget year to date (actual x 100 > budget x (100 + per cent)). A line with no budget so far counts as soon as anything is spent on it. The per cent is an example setting (5), not a standard.',
    source: 'Local definition.' },
  { id: 'budget-committed-not-spent', name: 'Committed but not spent', unit: 'minor units',
    definition: 'Commitments recorded minus what was released from them, with reversed entries left out: money promised (an order placed, a contract signed) that is not yet recorded as actual spend. Every open commitment of the year counts, whatever its month.',
    source: 'Local definition.' },
];

// The four KPIs over the lines `pick` keeps, for financial year `year` and month `month`.
export function budgetKpis(budgets, { year, month, overPct = OVER_PCT_DEFAULT, pick = () => true }) {
  if (!validYear(year) || !validMonth(month)) throw new Error('year and month are required');
  // In line id order, so the answer is the same whatever order a merged log came in.
  const lines = [...budgets.lines.values()].filter((l) => l.year === year && pick(l)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const total = (ytd) => {
    const f = lines.map((l) => figures(l, month, { ytd }));
    const budget = sum(f.map((x) => x.budget)); const actual = sum(f.map((x) => x.actual));
    return { budget, actual, variance: budget - actual, variancePct: pctOneDecimal(budget - actual, budget) };
  };
  const over = lines.filter((l) => { const f = figures(l, month, { ytd: true }); return overBy(f.budget, f.actual, overPct); });
  const open = lines.filter((l) => openCommitments(l) !== 0);
  return {
    'budget-variance-month': { ...total(false), lines: lines.length },
    'budget-variance-ytd': { ...total(true), lines: lines.length },
    'budget-lines-over': { value: over.length, numerator: over.length, denominator: lines.length, overPct, lineIds: over.map((l) => l.id) },
    'budget-committed-not-spent': { value: sum(lines.map(openCommitments)), lines: open.length },
  };
}

// ---- ids, allocated inside core.appendChecked so two devices' taps cannot share one ----
export function nextEntryId(events) {
  let max = 0;
  for (const e of events) { const m = typeof e.type === 'string' && e.type.startsWith('budget.') ? ENTRY_ID.exec(e.subject) : null; if (m) max = Math.max(max, Number(m[1])); }
  return `be-${String(max + 1).padStart(5, '0')}`;
}

// ---- synthetic history for the example hospital (generator.js) ----
// A few lines for the financial year of the end time, in the default currency (XXX) and a calendar
// year: budgets set at the start of the window, the months before it imported from a sheet, spend
// and commitments through the window, one commitment released and one entry reversed. Every amount
// is made up; no place, figure or pattern comes from a real hospital.
export function seedBudgets({ r, startMs, endMs, offsetMinutes = 0 }) {
  const out = [];
  const { year, month: now } = periodOf(endMs, { offsetMinutes });
  const plan = [
    ['dept-medicine', 'supplies', 1800000], ['dept-medicine', 'extra-staff-cover', 2400000], ['ward-a1', 'supplies', 360000],
    ['ward-b1', 'supplies', 300000], ['dept-estates', 'utilities', 4800000], ['dept-estates', 'equipment-repairs', 1200000],
    ['store-main', 'medicines', 6000000], ['dept-imaging', 'services-contracts', 960000],
  ];
  // The ids the published examples use are fixed, whatever the month: be-00001 is a commitment
  // with part still open, be-00002 an actual not yet reversed. Ids need not follow time order.
  const ID = (k) => `be-${String(k).padStart(5, '0')}`;
  let n = 9;
  const id = () => ID(++n);
  let t = startMs + 3600e3;
  const step = () => { t += r.int(5, 40) * 60e3; return t; };
  const ev = (at, type, subject, data, role = 'finance-officer') => out.push({ t: at, type, subject, actorRole: role, data });
  const lines = plan.map(([cc, cat, total]) => ({ cc, cat, total, lineId: lineIdOf(cc, cat, year), months: splitEven(total) }));
  for (const l of lines) ev(step(), 'budget.set', l.lineId, { costCentreId: l.cc, category: l.cat, year, months: l.months, currency: DEFAULT_CURRENCY });
  const actual = (at, l, month, amount, source = 'entered', sid = id()) => {
    ev(at, 'budget.actual-recorded', sid, { lineId: l.lineId, costCentreId: l.cc, category: l.cat, year, month, amount, currency: DEFAULT_CURRENCY, source, ref: null });
    return sid;
  };
  // The months already closed, imported from a sheet: spend around budget, a few lines running over.
  const lean = lines.map((l, i) => (i % 3 === 0 ? 115 : i % 3 === 1 ? 98 : 92));
  for (let m = 1; m < now; m++) {
    for (const [i, l] of lines.entries()) actual(step(), l, m, Math.round((l.months[m - 1] * (lean[i] + r.int(-6, 6))) / 100), 'sheet');
  }
  // This month so far: a few entries through the window, a commitment or two.
  const window = Math.max(1, endMs - t - 3600e3);
  const times = Array.from({ length: 10 }, () => t + Math.floor(r.next() * window)).sort((a, b) => a - b);
  for (const [k, at] of times.entries()) {
    const l = lines[k % lines.length];
    actual(at, l, now, Math.round((l.months[now - 1] * r.int(5, 20)) / 100), 'entered', k === 0 ? ID(2) : id());
  }
  const commit = (at, l, amount, sid) => { ev(at, 'budget.commitment-recorded', sid, { lineId: l.lineId, costCentreId: l.cc, category: l.cat, year, month: now, amount, currency: DEFAULT_CURRENCY, ref: null }); return sid; };
  const c1 = commit(times[1] + 60e3, lines[6], 450000, ID(1));
  commit(times[2] + 60e3, lines[5], 180000, ID(3));
  const c3 = commit(times[3] + 60e3, lines[0], 90000, ID(4));
  ev(times[6] + 60e3, 'budget.commitment-released', ID(5), { commitmentId: c3, amount: 90000, currency: DEFAULT_CURRENCY, reason: RELEASE_REASONS[0] });
  ev(times[7] + 60e3, 'budget.commitment-released', ID(6), { commitmentId: c1, amount: 150000, currency: DEFAULT_CURRENCY, reason: RELEASE_REASONS[2] });
  // An entry typed twice, put right by a reversing entry.
  const twice = actual(times[8] + 60e3, lines[2], now, 12345, 'entered', ID(7));
  ev(times[8] + 120e3, 'budget.entry-reversed', ID(8), { reverses: twice, amount: 12345, currency: DEFAULT_CURRENCY, reason: CORRECT_REASONS[2] });
  return out.filter((e) => e.t <= endMs);
}
