// Finance and budgets (area D1): the module's pack (see core/modules.js). Plain data and pure
// functions; no screen code, so the same file runs in the browser, in tests and on a site's own server.
//
// The budget lines, spend, commitments, budgets and corrections are the shared budget line object
// (core/budgets.js, ospeli_budgets_*): this module writes no budget command of its own. It opts the
// budget holder (a ward or department manager) in with BUDGET_CATEGORIES: read every line, record
// spend and commitments outside pay. Its own commands: one read (my lines this month, in plain
// words, over plan first, with the measures and the guide), raising and clearing a flag on a line,
// and the guide switch.
//
// People record spend. An agent may only propose a flag (a line likely to go over), with its reason
// and source; the proposal waits for a person, and the numbers must show the reason, at the
// proposal and again at Accept. With the guide off nothing is flagged. Operations only: no payroll,
// no pay for a person, no patient-level cost, no clinical choice. Measures lines, never a person.

import {
  CommandError, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, PROPOSAL_OUT, EVENT_SEQS, OUTSIDE_WARDS, OMITTED, OMITTED_NOTE, omittedOut, isSynthetic, idsHint,
} from '../../core/kit.js';
import { CATEGORIES, FINANCE_ROLES, LINE_ID_PATTERN, COST_CENTRE_TYPES, YEAR_MIN, YEAR_MAX, deriveBudgets, periodOf, calendarMonth, daysIn, categoryById } from '../../core/budgets.js';
import { currentWords } from '../../core/model.js';
import {
  GUIDE_SUBJECT, READ_TYPES, FLAG_ID_PATTERN, GUIDE_RULES, RULE_IDS, ruleById, FLAG_SOURCES, FLAG_SOURCE_IDS, CLEAR_OUTCOMES, PACE_FROM_DAY, PACE_PCT, YTD_OVER_PCT,
  KPIS, guideOn, deriveFlags, openFlagOn, nextFlagId, monthFigures, monthWords, yearFigures, yearWords, lineOrder, totalsOf, ruleCheck, suggestions, unitWord,
  linesOverPlan, committedNotSpent, leftAfterCommitments, flagsChecked, wholeUnits,
} from './logic.js';

export const id = 'finance';
export const PREFIX = 'ospeli_finance_';
export const EVENT_PREFIX = 'finance.';
export { KPIS };

const HOLDER = 'budget-holder';
const OFFICER = FINANCE_ROLES[0]; // finance-officer
const READERS = [HOLDER, OFFICER, 'ops-manager', 'coo'];
const FLAGGERS = [HOLDER, OFFICER];

// The budget holder reads every line, and records spend and commitments on lines outside pay.
// Pay lines (staff pay, extra staff cover) are recorded by the finance role only: no payroll here.
export const BUDGET_CATEGORIES = Object.fromEntries(CATEGORIES.map((c) => [c.id,
  { roles: c.pay ? { read: [HOLDER], spend: [], commit: [] } : { read: [HOLDER], spend: [HOLDER], commit: [HOLDER] } }]));

const NOT_FOR = 'Not an accounting ledger, payroll, invoicing or payment system: Ospeli holds the plan, the spend and the commitments people record, and sends nothing. Never a cost for a person or for a patient\'s care, and never a clinical choice to save money. Flags and the guide suggest; a person decides.';
const OFFLINE = 'No connection: note the spend on paper and enter it when back in signal.';

// ---- the record, read once per call ----
async function state(core, fresh = null) {
  const [events, ents] = await Promise.all([fresh ? fresh.filter((e) => READ_TYPES.includes(e.type)) : core.events({ type: READ_TYPES }), core.listEntities()]);
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const b = deriveBudgets(events);
  const now = core.now();
  const period = periodOf(now, { offsetMinutes, yearStartMonth: b.settings.yearStartMonth });
  const places = new Map(ents.filter((e) => COST_CENTRE_TYPES.includes(e.type)).map((e) => [e.id, e]));
  return { events, now, offsetMinutes, b, period, places, wards: ents.filter((e) => e.type === 'ward').map((e) => e.id), flags: deriveFlags(events), guide: guideOn(events),
    day: new Date(Date.parse(now) + offsetMinutes * 60e3).getUTCDate() };
}
const placeName = (st, pid) => (st.places.has(pid) ? currentWords(st.places.get(pid).name) : pid);
const catName = (cid) => categoryById(cid)?.name || cid;
const wardOfLine = (st, line) => (st.places.get(line.costCentreId)?.type === 'ward' ? line.costCentreId : null);
// A ward-limited agent sees the lines of its wards; a line outside any ward only when it is allowed on every ward (#126).
function visible(st, allowed) {
  if (!allowed) return () => true;
  const every = st.wards.length > 0 && st.wards.every((w) => allowed.has(w));
  return (line) => { const w = wardOfLine(st, line); return w ? allowed.has(w) : every; };
}
function atOf(st, year, month) {
  const isNow = year === st.period.year && month === st.period.month;
  const days = daysIn(year, month, st.b.settings.yearStartMonth);
  return { year, month, isNow, days, day: isNow ? st.day : days };
}
const flagOut = (st, f) => f && ({ flagId: f.id, lineId: f.lineId, reason: f.reason, reasonWords: ruleById(f.reason)?.name || f.reason, source: f.source,
  sourceWords: FLAG_SOURCES.find((s) => s.id === f.source)?.word || f.source, month: f.month, seen: f.seen, at: f.at, byRole: f.byRole, cleared: f.cleared });

function rowOf(st, line, at, short) {
  const cur = st.b.settings.currency;
  const m = monthFigures(line, at.month); const y = yearFigures(line, at.month);
  const base = { lineId: line.id, costCentreId: line.costCentreId, costCentreName: placeName(st, line.costCentreId), category: line.category, categoryName: catName(line.category),
    pay: categoryById(line.category)?.pay === true, month: { ...m, words: monthWords(m, cur) }, ytd: { ...y, words: yearWords(y, cur) }, flag: flagOut(st, openFlagOn(st.flags, line.id)) };
  if (short) return base;
  return { ...base, budgeted: line.budgeted, yearPlan: line.months.reduce((s, x) => s + x, 0), wardId: wardOfLine(st, line) };
}

// ---- my lines ----
async function myLines(core, input, wards) {
  const st = await state(core);
  const cur = st.b.settings.currency;
  const year = input.year ?? st.period.year;
  const month = input.month ?? (year === st.period.year ? st.period.month : year < st.period.year ? 12 : 1);
  const at = atOf(st, year, month);
  const see = visible(st, wards);
  const ofYear = [...st.b.lines.values()].filter((l) => l.year === year);
  const mine = ofYear.filter(see);
  if (input.costCentreId && !st.places.has(input.costCentreId)) {
    throw new CommandError('not-found', `No cost centre with that id. Use one from costCentres in this read, for example ${idsHint([...new Map(mine.map((l) => [l.costCentreId, { id: l.costCentreId }])).values()], 5) || 'dept-medicine'}.`);
  }
  // The pick list: every cost centre with a line this year, with how many lines are over or at risk this month.
  const byCc = new Map();
  for (const l of mine) {
    const c = byCc.get(l.costCentreId) || { id: l.costCentreId, name: placeName(st, l.costCentreId), type: st.places.get(l.costCentreId)?.type ?? null, lines: 0, over: 0, atRisk: 0 };
    const s = monthFigures(l, month).state;
    c.lines += 1; if (s === 'over') c.over += 1; if (s === 'at-risk') c.atRisk += 1;
    byCc.set(l.costCentreId, c);
  }
  const chosen = mine.filter((l) => !input.costCentreId || l.costCentreId === input.costCentreId);
  const rows = chosen.map((l) => rowOf(st, l, at, input.format === 'short')).sort(lineOrder);
  const cut = page(rows, input.limit, 50);
  const totals = totalsOf(chosen, month, cur);
  const ids = chosen.map((l) => l.id);
  const kv = {
    'lines-over-plan': linesOverPlan(chosen, month), 'committed-not-spent': committedNotSpent(chosen, month), 'left-after-commitments': leftAfterCommitments(chosen, month),
    'flags-checked': flagsChecked(st.flags, { lineIds: ids, year, month, offsetMinutes: st.offsetMinutes, yearStartMonth: st.b.settings.yearStartMonth }),
  };
  const short = input.format === 'short';
  const kpis = KPIS.map((k) => {
    const base = { id: k.id, name: k.name, unit: k.unit, ...kv[k.id], targetText: k.targetText };
    return short ? base : { ...base, definition: k.definition, counts: k.counts, outOf: k.outOf, leavesOut: k.leavesOut, source: k.source };
  });
  const flags = [...st.flags.values()].filter((f) => ids.includes(f.lineId) && !f.cleared).map((f) => flagOut(st, f));
  return {
    asOf: st.now, synthetic: await isSynthetic(core), currency: cur, unitWord: unitWord(cur), minorPerUnit: 100,
    period: { year, month, calendarMonth: calendarMonth(year, month, st.b.settings.yearStartMonth), day: at.day, days: at.days, isNow: at.isNow },
    costCentres: [...byCc.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    costCentre: input.costCentreId ? { id: input.costCentreId, name: placeName(st, input.costCentreId), type: st.places.get(input.costCentreId).type } : null,
    totals, lines: cut.items, total: cut.total, truncated: cut.truncated, flags, kpis,
    guide: { on: st.guide, rules: GUIDE_RULES.map((r) => ({ ...r })),
      suggestions: st.guide ? suggestions(chosen, at, cur, { categoryName: catName, placeName: (p) => placeName(st, p) }).filter((s) => !openFlagOn(st.flags, s.lineId)) : [] },
    picks: { flagReasons: GUIDE_RULES.map((r) => ({ id: r.id, word: r.name })), flagSources: FLAG_SOURCES.map((s) => ({ ...s })), clearOutcomes: [...CLEAR_OUTCOMES] },
    settings: { paceFromDay: PACE_FROM_DAY, pacePct: PACE_PCT, ytdOverPct: YTD_OVER_PCT, note: 'Example settings, not standards: a site sets its own.' },
    offlineNote: OFFLINE, notFor: NOT_FOR,
    ...omittedOut(wards, ofYear.length - mine.length, ['budget line', 'budget lines'], !!input.costCentreId),
  };
}

// ---- writes ----
const conflict = (why, detail = null) => new CommandError('conflict', why, detail);
const ev = (type, subject, role, at, data) => ({ type, subject, actorRole: role, at, data });
function lineOr404(st, lineId) {
  const l = st.b.lines.get(lineId);
  if (!l) throw new CommandError('not-found', 'No budget line with that id. ospeli_finance_my_lines lists the lines with their ids (lineId).');
  return l;
}
function decideRaise(st, input, role) {
  if (!st.guide) throw conflict('The finance guide is switched off on this site, so nothing can be flagged. A finance officer can switch it on (ospeli_finance_guide_set).', { guide: false });
  const line = lineOr404(st, input.lineId);
  if (line.year !== st.period.year) throw conflict(`Only lines of this financial year (${st.period.year}) can be flagged.`);
  const open = openFlagOn(st.flags, line.id);
  if (open) throw conflict(`This line is already flagged (${open.id}). A person clears it with ospeli_finance_flag_clear.`, { flagId: open.id });
  const at = atOf(st, st.period.year, st.period.month);
  const c = ruleCheck(input.reason, line, at, st.b.settings.currency);
  if (!c.holds) throw conflict(`The line's figures do not show "${ruleById(input.reason).name}" now: ${c.why}. Nothing was flagged.`, { reason: input.reason });
  const f = monthFigures(line, at.month);
  const flagId = nextFlagId(st.events);
  const data = { lineId: line.id, costCentreId: line.costCentreId, category: line.category, year: line.year, month: at.month, reason: input.reason, source: input.source, plan: f.plan, spent: f.spent, committed: f.committed };
  return { events: [ev('finance.flag-raised', flagId, role, st.now, data)], out: { flagId, why: c.why }, audit: ['finance.flag-raised', flagId, { lineId: line.id, reason: input.reason, source: input.source }] };
}
function decideClear(st, input, role) {
  const f = st.flags.get(input.flagId);
  if (!f) throw new CommandError('not-found', 'No flag with that id. ospeli_finance_my_lines lists the open flags (flags).');
  if (f.cleared) throw conflict(`This flag was already cleared: ${f.cleared.outcome}.`, { outcome: f.cleared.outcome });
  return { events: [ev('finance.flag-cleared', f.id, role, st.now, { outcome: input.outcome })], out: { flagId: f.id }, audit: ['finance.flag-cleared', f.id, { lineId: f.lineId, outcome: input.outcome }] };
}
function writeCommand({ name, summary, roles, people = false, required, properties, out = {}, target, wardOf, decide, example }) {
  return {
    name, summary, kind: 'write', roles, approval: true, ...(people ? { agents: false } : {}),
    input: { type: 'object', additionalProperties: false, required, properties },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: EVENT_SEQS, proposal: PROPOSAL_OUT, ...out } },
    ...(target ? { target } : {}), ...(wardOf ? { wardOf } : {}),
    async precheck(core, input, { actor } = {}) { decide(await state(core), input, actor?.role); },
    async run(core, input, { actor }) {
      let res = null;
      const recs = await core.appendChecked(async (evs) => { res = decide(await state(core, evs), input, actor.role); return res.events; });
      await core.recordAs(actor, ...res.audit);
      return { status: 'done', ...res.out, events: recs.map((r) => r.seq) };
    },
    example,
  };
}
const LINE_ID = { type: 'string', pattern: LINE_ID_PATTERN, maxLength: 120, description: 'A budget line id from ospeli_finance_my_lines, for example bl-2026-equipment-repairs-dept-estates (year, category, cost centre).' };
const FLAG_ID = { type: 'string', pattern: FLAG_ID_PATTERN, maxLength: 20, description: 'A flag id from ospeli_finance_my_lines (flags), for example ff-00001.' };
async function wardOfLineId(core, input) {
  const m = /^bl-\d{4}-(.+)$/.exec(input.lineId || '');
  if (!m) return null;
  const cat = CATEGORIES.find((c) => m[1].startsWith(`${c.id}-`));
  const place = cat ? await core.getEntity(m[1].slice(cat.id.length + 1)) : null;
  if (!place) return null;
  return place.type === 'ward' ? place.id : OUTSIDE_WARDS;
}
const MONEY = { type: 'integer', description: 'Whole minor units (cents) of the site\'s currency.' };
const FIGS = { type: 'object', required: ['plan', 'spent', 'committed', 'state', 'words'], properties: { plan: MONEY, spent: MONEY, committed: MONEY, left: MONEY, variance: MONEY,
  state: { type: 'string', description: 'Month: over, at-risk (commitments would take it over), on, none. Year to date: over (more than the set per cent), just-over, on.' }, words: { type: 'string' } } };

export const COMMANDS = [
  {
    name: 'ospeli_finance_my_lines',
    summary: 'A budget holder\'s lines for a month: for one cost centre (a ward or department) or the whole site, each line\'s plan, spent and committed (ordered, not yet paid) for the month and the year so far, what is left after commitments, and the position in plain words, with lines over plan first. Also the totals, the open flags, the four measures with their definitions, and the guide\'s suggestions with their reason and basis (none while the guide is off). Amounts are whole minor units (cents). Read-only.',
    kind: 'read', roles: READERS, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      costCentreId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$', maxLength: 64, description: 'Only this cost centre (from costCentres in this read), for example ward-a1 or dept-medicine. Leave out for the whole site.' },
      year: { type: 'integer', minimum: YEAR_MIN, maximum: YEAR_MAX, description: 'The financial year. Default: this year.' },
      month: { type: 'integer', minimum: 1, maximum: 12, description: 'The month of the financial year, 1 to 12. Default: this month in this year, 12 for an earlier year.' },
      format: FORMAT('figures and words only', 'with the year plan, ward and the measures\' definitions'), limit: LIMIT(50, 500, 'lines') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'currency', 'period', 'costCentres', 'totals', 'lines', 'total', 'truncated', 'flags', 'kpis', 'guide'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, currency: { type: 'string' }, unitWord: { type: 'string', description: 'What to call the money on screen: "units" while the site has no currency (XXX).' }, minorPerUnit: { type: 'integer' },
      period: { type: 'object', description: '{ year, month, calendarMonth (YYYY-MM), day (of the month now), days, isNow }' },
      costCentres: { type: 'array', description: 'Every cost centre with a line this year: { id, name, type, lines, over, atRisk } (this month).' },
      costCentre: { type: ['object', 'null'] }, totals: { type: 'object', description: 'The month added up: plan, spent, committed, left, state, words.' },
      lines: { type: 'array', items: { type: 'object', required: ['lineId', 'costCentreId', 'category', 'month', 'ytd'], properties: { month: FIGS, ytd: FIGS, flag: { type: ['object', 'null'] } } } },
      total: TOTAL, truncated: TRUNCATED, flags: { type: 'array', description: 'Open flags on these lines, each with its reason, source, the figures seen when raised and the role that raised it.' },
      kpis: { type: 'array', items: { type: 'object', required: ['id', 'name', 'unit', 'value'] } },
      guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' }, suggestions: { type: 'array', description: 'Each: rule, lineId, text, why (the numbers), basis, source.' } } },
      picks: { type: 'object' }, settings: { type: 'object' }, offlineNote: { type: 'string' }, notFor: { type: 'string' }, omitted: OMITTED, note: OMITTED_NOTE } },
    wardOf: (core, input) => (input.costCentreId ? core.getEntity(input.costCentreId).then((p) => (p?.type === 'ward' ? p.id : null)) : null),
    async run(core, input, { wards } = {}) { return myLines(core, input, wards); },
    example: { input: { costCentreId: 'dept-estates', format: 'short' } },
  },
  writeCommand({
    name: 'ospeli_finance_flag_raise', roles: FLAGGERS,
    summary: `Flag a budget line as likely to go over, with the reason (one of the guide's rules: ${GUIDE_RULES.map((r) => r.name.toLowerCase()).join('; ')}) and the source it was read from. The line's figures this month must show the reason, now and again when a person accepts; the figures seen are kept with the flag. A flag changes no figure: it asks the budget holder to look. An agent may propose a flag; it waits for a person. With the finance guide off nothing is flagged. One open flag per line.`,
    required: ['lineId', 'reason', 'source'],
    properties: { lineId: LINE_ID,
      reason: { type: 'string', enum: RULE_IDS, description: `Why: ${GUIDE_RULES.map((r) => `${r.id} (${r.name}: ${r.when})`).join(' ')}` },
      source: { type: 'string', enum: FLAG_SOURCE_IDS, description: `Where it was read from: ${FLAG_SOURCES.map((s) => `${s.id} (${s.word})`).join(', ')}.` } },
    out: { flagId: { type: 'string' }, why: { type: 'string', description: 'The figures that show the reason.' } },
    target: (input) => ({ id: input.lineId, word: 'budget line' }),
    wardOf: wardOfLineId,
    decide: decideRaise,
    example: { input: { lineId: 'bl-2026-equipment-repairs-dept-estates', reason: 'commitments-tip-over', source: 'budget-lines' } },
  }),
  writeCommand({
    name: 'ospeli_finance_flag_clear', roles: FLAGGERS, people: true,
    summary: `Clear a flag on a budget line with what was done: ${CLEAR_OUTCOMES.join(', ')}. The flag and its outcome stay in the record. People only.`,
    required: ['flagId', 'outcome'],
    properties: { flagId: FLAG_ID, outcome: { type: 'string', enum: CLEAR_OUTCOMES, description: `Pick one: ${CLEAR_OUTCOMES.join(', ')}.` } },
    out: { flagId: { type: 'string' } },
    target: (input) => ({ id: input.flagId, word: 'flag' }),
    decide: decideClear,
    example: { input: { flagId: 'ff-00001', outcome: CLEAR_OUTCOMES[0] }, needs: 'An open flag: ospeli_finance_my_lines lists the open flags (flags); raise one first with ospeli_finance_flag_raise.' },
  }),
  {
    name: 'ospeli_finance_guide_set',
    summary: 'Switch the finance guide on or off for this site. The guide is three fixed rules (commitments would take the month over; spending ahead of the month; over plan for the year so far) that suggest a line to look at, and flags are raised from them; a person decides. With it off nothing is suggested or flagged, and everything else works the same. People only.',
    kind: 'write', roles: [OFFICER], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: the guide suggests and lines may be flagged. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { if (guideOn(await core.events({ type: 'finance.guide-set' })) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events.filter((e) => e.type === 'finance.guide-set')) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`);
        return [ev('finance.guide-set', GUIDE_SUBJECT, actor.role, core.now(), { on: input.on })];
      });
      await core.recordAs(actor, 'finance.guide-set', GUIDE_SUBJECT, { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
];

// The flag to clear: a person records a commitment that takes a line over this month, then flags it.
export async function prepareExample(core, command, { run }) {
  if (command.name !== 'ospeli_finance_flag_clear') return {};
  const st = await state(core);
  const line = [...st.b.lines.values()].find((l) => l.year === st.period.year && !categoryById(l.category).pay && !openFlagOn(st.flags, l.id) && monthFigures(l, st.period.month).state === 'on');
  const f = monthFigures(line, st.period.month);
  await run('ospeli_budgets_commitment_record', { lineId: line.id, month: st.period.month, amount: f.left + 100 }, OFFICER);
  const { flagId } = await run('ospeli_finance_flag_raise', { lineId: line.id, reason: 'commitments-tip-over', source: 'budget-lines' }, HOLDER);
  return { flagId };
}

// ---- synthetic history ----
// The budget lines and their spend are the shared object's own example history (core/budgets.js,
// seedBudgets). This pack only records that the finance officer switched the guide on at setup.
export function seed({ startMs, endMs }) {
  const t = startMs + 13 * 60e3;
  return t <= endMs ? [{ t, type: 'finance.guide-set', subject: GUIDE_SUBJECT, actorRole: OFFICER, data: { on: true } }] : [];
}

export { wholeUnits };
