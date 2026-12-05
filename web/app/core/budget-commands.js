// Commands for the shared budget line (core/budgets.js). One set for the whole site: Finance and
// budgets (D1) builds its screens on them, and a module that pays from a category (BUDGET_CATEGORIES
// in its pack) gets its roles on these commands without writing a budget command of its own.
//
// People decide, Ospeli suggests. Setting or changing a budget, the site's currency, commitments
// and corrections are for people only, and setting a budget needs a finance role. An agent may
// read, and may propose actual spend imported from a sheet: the proposal waits for a person, and
// is checked again when the person accepts.
// No personal pay: a line is a total for a place and a category, never an amount for a person,
// a name or a staff id. No field takes typed text: amounts, months, ids and picks only.
// Money is whole minor units (cents) in the site's one currency.

import {
  CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, idsHint, WRITE_STATUS, PROPOSAL_OUT, EVENT_SEQS,
  OUTSIDE_WARDS, OMITTED, OMITTED_NOTE, omittedOut, isSynthetic, MIN,
} from './kit.js';
import { roleById, currentWords } from './model.js';
import {
  BUDGET_EVENT_TYPES, SETTINGS_SUBJECT, COST_CENTRE_TYPES, FINANCE_ROLES, ACTUAL_SOURCES, RELEASE_REASONS, CORRECT_REASONS, DEFAULT_CURRENCY,
  CURRENCY_PATTERN, MAX_AMOUNT, MAX_LINE_TOTAL, MAX_YEAR_TOTAL, available, lastDayOf, YEAR_MIN, YEAR_MAX, OVER_PCT_DEFAULT, ENTRY_ID_PATTERN, LINE_ID_PATTERN, BUDGET_KPIS,
  budgetCatalogue, deriveBudgets, lineIdOf, validYear, splitEven, periodOf, calendarMonth, figures, overBy, openCommitments, budgetKpis, nextEntryId, categoryById,
} from './budgets.js';

const REPEAT = 2 * MIN; // the same entry again within this time is a double tap unless the caller says otherwise
const MAX_ENTRIES = 100; // lines one sheet import may carry
const roleNames = (ids) => ids.map((r) => roleById(r)?.name || r).join(', ');

const AMOUNT = (min, what) => ({ type: 'integer', minimum: min, maximum: MAX_AMOUNT, description: `${what} A whole number of the currency's minor unit (cents): 1250 means 12.50. From ${min} to ${MAX_AMOUNT}; no decimals, never below ${min}.` });
const YEAR = { type: 'integer', minimum: YEAR_MIN, maximum: YEAR_MAX, description: 'The financial year, as the calendar year it starts in, for example 2026. ospeli_budgets_categories says the year and month now.' };
const MONTH = { type: 'integer', minimum: 1, maximum: 12, description: 'The month of the financial year, 1 to 12; 1 is the year\'s first month (the site\'s yearStartMonth, January unless set).' };
const CURRENCY = { type: 'string', pattern: CURRENCY_PATTERN, maxLength: 3, description: 'Optional check: the site\'s currency code (three capital letters, ISO 4217). If it is not the site\'s, nothing is saved.' };
const COST_CENTRE = { ...ID, description: `The cost centre: a ${COST_CENTRE_TYPES.join(', ')} id from the hospital model, for example dept-medicine or ward-a1.` };
const LINE_ID = { type: 'string', pattern: LINE_ID_PATTERN, maxLength: 120, description: 'A budget line id from ospeli_budgets_list, for example bl-2026-supplies-dept-medicine (year, category, cost centre).' };
const ENTRY_ID = { type: 'string', pattern: ENTRY_ID_PATTERN, maxLength: 20, description: 'An entry id from ospeli_budgets_entries, for example be-00001.' };
const AGAIN = { type: 'boolean', description: 'Send true only when the command said the same entry was saved a moment ago and this really is a second one.' };
const REF = { type: 'object', additionalProperties: false, required: ['module', 'id'], description: 'Optional: the record in another module this cost belongs to, as { module, id } (ids only, no text), for example a stock request or a work order. Never for staff pay or extra staff cover.',
  properties: { module: { type: 'string', pattern: '^[a-z][a-z0-9-]{1,30}$', maxLength: 31, description: 'The module the record belongs to, for example "stores".' },
    id: { ...ID, description: 'The record\'s id in that module, for example req-00001. An id only.' } } };
const PEOPLE_ONLY = 'People only.';

// The commands for one catalogue. commands.js calls this once with the modules' packs; tests call it with their own.
export function budgetCommands(packs = []) {
  const { categories } = budgetCatalogue(packs, ALL_ROLES);
  const catList = Object.values(categories);
  const CATEGORY = { type: 'string', enum: catList.map((c) => c.id), description: `The category, from the list: ${catList.map((c) => `${c.id} (${c.name})`).join(', ')}.` };
  const rolesFor = (...verbs) => ALL_ROLES.filter((r) => catList.some((c) => verbs.some((v) => c.roles[v].includes(r))));
  const READ_ROLES = rolesFor('read');
  // A role's first is the finance role, so an example is run as a finance officer.
  const first = (list) => [...FINANCE_ROLES.filter((r) => list.includes(r)), ...list.filter((r) => !FINANCE_ROLES.includes(r))];

  // ---- reading the record ----
  async function ctx(core, input, actor, events) {
    const [evs, ents] = await Promise.all([events ?? core.events({ type: BUDGET_EVENT_TYPES }), core.listEntities()]);
    const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    const places = new Map(ents.filter((e) => COST_CENTRE_TYPES.includes(e.type) || e.type === 'bed').map((e) => [e.id, e]));
    const b = deriveBudgets(evs);
    const now = core.now();
    return { core, input, actor, role: actor?.role ?? null, events: evs, places, wards: ents.filter((e) => e.type === 'ward').map((e) => e.id), offsetMinutes, now, b,
      period: periodOf(now, { offsetMinutes, yearStartMonth: b.settings.yearStartMonth }) };
  }
  const placeName = (c, id) => (c.places.has(id) ? currentWords(c.places.get(id).name) : id);
  const wardOfPlace = (c, id) => (c.places.get(id)?.type === 'ward' ? id : null);
  // A ward-limited agent sees the lines of its wards. A line outside any ward (a department, a
  // store) follows the #126 rule: only an agent allowed on every ward of the site sees it.
  const visible = (c, allowed) => {
    if (!allowed) return () => true;
    const every = c.wards.length > 0 && c.wards.every((w) => allowed.has(w));
    return (line) => { const w = wardOfPlace(c, line.costCentreId); return w ? allowed.has(w) : every; };
  };

  // ---- checks shared by a person's action, an agent's proposal and its acceptance ----
  function costCentre(c, id) {
    const p = c.places.get(id);
    if (!p || !COST_CENTRE_TYPES.includes(p.type)) {
      const some = [...c.places.values()].filter((x) => ['department', 'ward', 'store'].includes(x.type));
      throw new CommandError('not-found', `No cost centre with that id. Use a ${COST_CENTRE_TYPES.join(', ')} id, for example ${idsHint(some, 5)}.`);
    }
    return p;
  }
  function may(c, category, verb, doing) {
    const list = verb === 'finance' ? FINANCE_ROLES : categories[category].roles[verb];
    if (c.role && !list.includes(c.role)) throw new CommandError('forbidden', `${roleById(c.role)?.name || 'This role'} cannot ${doing} for ${categories[category].name.toLowerCase()}. That is for: ${roleNames(list) || 'nobody on this site'}.`, { roles: list });
  }
  function currency(c) {
    if (c.input.currency != null && c.input.currency !== c.b.settings.currency) {
      throw new CommandError('conflict', `This site keeps its budgets in ${c.b.settings.currency}, not ${c.input.currency}. One currency per site: nothing was saved.`, { currency: c.b.settings.currency });
    }
  }
  // A line an entry goes on: by its id, which names its cost centre, category and year. The line
  // need not have a budget yet: spend with no budget shows as over budget.
  function lineFrom(c, lineId) {
    const line = c.b.lines.get(lineId);
    if (line) return line;
    const m = /^bl-(\d{4})-(.+)$/.exec(lineId);
    const cat = m && catList.find((x) => m[2].startsWith(`${x.id}-`));
    const cc = cat ? m[2].slice(cat.id.length + 1) : null;
    if (!cat || !c.places.has(cc) || !validYear(Number(m[1])) || lineIdOf(cc, cat.id, Number(m[1])) !== lineId) throw new CommandError('not-found', 'No budget line with that id. ospeli_budgets_list lists the lines; a line id is bl-<year>-<category>-<cost centre>, for example bl-2026-supplies-dept-medicine.');
    costCentre(c, cc);
    return { id: lineId, costCentreId: cc, category: cat.id, year: Number(m[1]), actualTotal: 0, budgeted: false, closed: false };
  }
  function notRepeat(c, same) {
    if (c.input.again === true) return;
    const t = Date.parse(c.now);
    for (let i = c.events.length - 1; i >= 0; i--) {
      const e = c.events[i];
      if (t - Date.parse(e.at) >= REPEAT) break;
      if (same(e)) throw new CommandError('conflict', 'The same entry was saved a moment ago, so nothing new was saved. If this really is a second one, send it again with again: true.', { confirm: 'again' });
    }
  }
  // Nothing moves on a closed line: no budget, spend, commitment, release or correction.
  function notClosed(c, line) {
    if (line.closed) throw new CommandError('conflict', `${line.id} is closed: the financial year ${line.year} was closed on ${String(line.closedAt).slice(0, 10)}, and nothing moves on a closed line.`, { closed: true });
  }
  // The site's year cap, so every total a KPI adds up stays exact (budgets.js MAX_YEAR_TOTAL).
  function yearRoom(c, year, what, adding) {
    const y = c.b.years.get(year) || { budget: 0, actual: 0, committed: 0 };
    if (y[what] + adding > MAX_YEAR_TOTAL) throw new CommandError('invalid-input', `The ${what === 'budget' ? 'budgets' : what === 'actual' ? 'spend' : 'commitments'} of the year ${year} would be over ${MAX_YEAR_TOTAL} in all. Check the amounts.`);
  }
  // The ward a write touches: the line's ward, or OUTSIDE_WARDS for a department, store or site.
  const wardOfLine = (c, lineId) => { try { const l = lineFrom(c, lineId); return wardOfPlace(c, l.costCentreId) ?? OUTSIDE_WARDS; } catch { return null; } };
  const wardOfEntry = (c, id) => { const en = c.b.entries.get(id); return en ? wardOfLine(c, en.lineId) : null; };
  function entryOf(c, id) {
    const en = c.b.entries.get(id);
    if (!en) throw new CommandError('not-found', 'No budget entry with that id. ospeli_budgets_entries lists the entries.');
    return en;
  }

  const WRITE_OUT = (props = {}) => ({ type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: EVENT_SEQS, proposal: PROPOSAL_OUT, ...props } });
  // One write: verify (for a person, a proposal, a dry run and an acceptance), then one checked
  // append (verify runs again on the log as it is at that moment, and ids are allocated there) and
  // one audit entry holding ids, amounts and picks only.
  // witness (#227): money recorded from an invoice, a delivery note or an order placed is a physical
  // fact, recorded by a person who saw the paper. The registry flag refuses every agent's call in
  // the core (commands.js), and a proposal queued before it expires at Accept.
  // An agent never runs a write: its call becomes a proposal that a person accepts (the person then
  // runs it). A people-only write is refused to an agent at its precheck too, so whatever calls
  // a command (the command layer, a proposal check, a test) gets the same answer.
  function noAgent(actor, input, { people, witness }) {
    if (actor?.type !== 'agent') return;
    if (people || witness === true || (witness && witness.values.includes(input?.[witness.field]))) {
      throw new CommandError('forbidden', 'People only: a person records this on screen. Nothing was saved or queued.', { peopleOnly: true });
    }
  }
  function write({ name, summary, roles, people = false, witness, props, required = [], out = {}, target, wardOf, verify, make, example }) {
    return {
      name, summary: people ? `${summary} ${PEOPLE_ONLY}` : summary, kind: 'write', approval: true, ...(witness ? { witness } : people ? { agents: false } : {}), roles,
      input: { type: 'object', additionalProperties: false, required, properties: props },
      output: WRITE_OUT(out), ...(target ? { target } : {}),
      async wardOf(core, input) { return wardOf(await ctx(core, input, null), input); },
      async precheck(core, input, { actor } = {}) { noAgent(actor, input, { people, witness }); await verify(await ctx(core, input, actor)); },
      async run(core, input, { actor }) {
        noAgent(actor, input, { people, witness });
        if (actor?.type === 'agent') throw new CommandError('forbidden', 'An agent\'s write is a proposal that waits for a person; it is never run directly.', { proposalOnly: true });
        let res = null;
        const recs = await core.appendChecked(async (evs) => {
          const c = await ctx(core, input, actor, evs.filter((e) => BUDGET_EVENT_TYPES.includes(e.type)));
          res = make(c, await verify(c), evs);
          return res.events.map((e) => ({ ...e, actorRole: actor.role, at: c.now }));
        });
        await core.recordAs(actor, ...res.audit);
        return { status: 'done', ...res.out, events: recs.map((r) => r.seq) };
      },
      example,
    };
  }

  // A line's numbers for month `month` and year to date, as an answer.
  const MONTH_FIGS = { type: 'object', required: ['budget', 'actual', 'variance', 'variancePct'], properties: {
    budget: { type: 'integer' }, actual: { type: 'integer' }, committed: { type: 'integer' }, variance: { type: 'integer', description: 'Budget minus actual. Below zero: over budget.' },
    variancePct: { type: ['number', 'null'], description: 'Variance as a per cent of budget, one decimal, rounded half away from zero. null when the budget is 0.' } } };
  function lineRow(c, line, month, overPct, short) {
    const m = figures(line, month); const y = figures(line, month, { ytd: true });
    const base = { lineId: line.id, costCentreId: line.costCentreId, costCentreName: placeName(c, line.costCentreId), category: line.category, categoryName: categories[line.category].name, year: line.year,
      month, ytd: y, committedOpen: openCommitments(line), available: available(line), overBudget: overBy(y.budget, y.actual, overPct) };
    if (short) return base;
    return { ...base, wardId: wardOfPlace(c, line.costCentreId), closed: line.closed, closedAt: line.closedAt, budgeted: line.budgeted, revision: line.revision, yearBudget: line.months.reduce((s, x) => s + x, 0), setAt: line.setAt, setByRole: line.setByRole,
      thisMonth: m, months: line.months.map((budget, i) => ({ month: i + 1, calendarMonth: calendarMonth(line.year, i + 1, c.b.settings.yearStartMonth), budget, actual: line.actual[i], committed: line.committed[i] })) };
  }
  const entryRow = (c, en, short) => {
    const line = c.b.lines.get(en.lineId);
    const base = { id: en.id, kind: en.kind, lineId: en.lineId, month: en.month, amount: en.amount, at: en.at, reversedBy: en.reversedBy };
    if (short) return base;
    return { ...base, costCentreId: line?.costCentreId ?? null, category: line?.category ?? null, year: line?.year ?? null, byRole: en.byRole, source: en.source ?? null, ref: en.ref ?? null,
      reason: en.reason ?? null, reverses: en.reverses ?? null, commitmentId: en.commitmentId ?? null, corrects: en.corrects ?? null,
      open: en.kind === 'commitment' ? (en.reversedBy ? 0 : en.amount - en.released) : null };
  };
  // The period a read is about: the year asked (this year by default) and its month (this month in this year, else 12).
  const periodAsked = (c) => {
    const year = c.input.year ?? c.period.year;
    return { year, month: c.input.month ?? (year === c.period.year ? c.period.month : year < c.period.year ? 12 : 1) };
  };

  const list = [
    // ---------------------------------------------------------------- reads
    {
      name: 'ospeli_budgets_categories',
      summary: 'The budget categories (staff pay, extra staff cover, supplies, medicines, equipment and repairs, utilities, services and contracts, other) with the roles that read, record spend and record commitments for each, the site\'s currency and financial year start, the financial year and month now, and the reasons to pick from. Read-only.',
      kind: 'read', roles: first(READ_ROLES), approval: false,
      input: { type: 'object', additionalProperties: false, properties: {} },
      output: { type: 'object', required: ['synthetic', 'categories', 'settings', 'now', 'picks'], properties: {
        synthetic: SYNTHETIC, categories: { type: 'array' }, costCentreTypes: { type: 'array', items: { type: 'string' } },
        settings: { type: 'object', description: '{ currency, yearStartMonth, set (true once a person set them), canSet (true until set), canChange (true while no amount is recorded and nobody set them: other values may be chosen), maxAmount }' },
        now: { type: 'object', description: 'The financial { year, month } now, in the site\'s time, and its calendar month.' },
        picks: { type: 'object', description: 'actualSources, releaseReasons, correctReasons.' }, financeRoles: { type: 'array' } } },
      async run(core, input) {
        const c = await ctx(core, input, null);
        const s = c.b.settings;
        return {
          synthetic: await isSynthetic(core), costCentreTypes: [...COST_CENTRE_TYPES], financeRoles: [...FINANCE_ROLES],
          categories: catList.map((x) => ({ id: x.id, name: x.name, pay: x.pay, roles: { read: [...x.roles.read], spend: [...x.roles.spend], commit: [...x.roles.commit] }, modules: [...x.modules] })),
          settings: { currency: s.currency, yearStartMonth: s.yearStartMonth, set: !!s.setAt, canSet: !s.setAt, canChange: !s.setAt && !c.events.some((e) => e.type !== 'budget.settings-set'), maxAmount: MAX_AMOUNT,
            note: 'Amounts are whole minor units (cents). XXX means no currency set yet.' },
          now: { ...c.period, calendarMonth: calendarMonth(c.period.year, c.period.month, s.yearStartMonth) },
          picks: { actualSources: [...ACTUAL_SOURCES], releaseReasons: [...RELEASE_REASONS], correctReasons: [...CORRECT_REASONS] },
        };
      },
      example: { input: {} },
    },
    {
      name: 'ospeli_budgets_list',
      summary: 'Budget lines for a financial year: for each cost centre and category its budget, actual spend and variance (budget minus actual) for the month and year to date, in amount and per cent, the commitments not yet spent, and whether it is over budget by more than a set per cent. The most overspent lines come first. Amounts are whole minor units (cents). Read-only.',
      kind: 'read', roles: first(READ_ROLES), approval: false,
      input: { type: 'object', additionalProperties: false, properties: {
        year: YEAR, month: { ...MONTH, description: 'The month the figures run to. Default: this month in this year, 12 for an earlier year.' },
        costCentreId: { ...COST_CENTRE, description: 'Only this cost centre.' }, category: CATEGORY,
        overOnly: { type: 'boolean', description: 'true: only lines over budget year to date by more than overPct.' },
        overPct: { type: 'integer', minimum: 0, maximum: 1000, description: `Over budget means spend so far more than this per cent above budget so far. Default ${OVER_PCT_DEFAULT}: an example setting, not a standard.` },
        format: FORMAT('year to date, commitments and over budget', 'this month, every month and who set the budget too'), limit: LIMIT(50, 500, 'lines') } },
      output: { type: 'object', required: ['asOf', 'synthetic', 'currency', 'year', 'month', 'lines', 'total', 'truncated'], properties: {
        asOf: TIME, synthetic: SYNTHETIC, currency: { type: 'string' }, year: { type: 'integer' }, month: { type: 'integer' }, overPct: { type: 'integer' },
        lines: { type: 'array', items: { type: 'object', required: ['lineId', 'costCentreId', 'category', 'ytd', 'committedOpen', 'available', 'overBudget'], properties: { ytd: MONTH_FIGS, thisMonth: MONTH_FIGS,
          available: { type: 'integer', description: 'The year\'s budget minus all spend this year minus commitments still open. Worked out when asked, never stored.' } } } },
        total: TOTAL, truncated: TRUNCATED, omitted: OMITTED, note: OMITTED_NOTE } },
      wardOf: (core, input) => (input.costCentreId ? core.getEntity(input.costCentreId).then((p) => (p?.type === 'ward' ? p.id : null)) : null),
      async run(core, input, { wards } = {}) {
        const c = await ctx(core, input, null);
        if (input.costCentreId) costCentre(c, input.costCentreId);
        const { year, month } = periodAsked(c);
        const overPct = input.overPct ?? OVER_PCT_DEFAULT;
        const see = visible(c, wards);
        const matching = [...c.b.lines.values()].filter((l) => l.year === year && (!input.costCentreId || l.costCentreId === input.costCentreId) && (!input.category || l.category === input.category));
        const rows = matching.filter(see).map((l) => lineRow(c, l, month, overPct, input.format === 'short')).filter((r) => !input.overOnly || r.overBudget)
          .sort((a, b) => (a.ytd.variance - b.ytd.variance) || (a.lineId < b.lineId ? -1 : 1));
        const cut = page(rows, input.limit, 50);
        const narrowed = !!(input.costCentreId || input.category || input.overOnly);
        return { asOf: c.now, synthetic: await isSynthetic(core), currency: c.b.settings.currency, year, month, overPct, lines: cut.items, total: cut.total, truncated: cut.truncated,
          ...omittedOut(wards, matching.filter((l) => !see(l)).length, ['budget line', 'budget lines'], narrowed) };
      },
      example: { input: { format: 'short' } },
    },
    {
      name: 'ospeli_budgets_entries',
      summary: 'The entries on the budget lines, newest first: actual spend, commitments, releases and reversing entries, each with its amount, month, the role that recorded it (never a person) and what reversed it. A mistake shows as the entry and its reversal: nothing is ever changed in place. Read-only.',
      kind: 'read', roles: first(READ_ROLES), approval: false,
      input: { type: 'object', additionalProperties: false, properties: {
        lineId: LINE_ID, kind: { type: 'string', enum: ['actual', 'commitment', 'release', 'reversal'], description: 'Only this kind of entry.' },
        openOnly: { type: 'boolean', description: 'true: only commitments with something not yet released or reversed.' },
        format: FORMAT('id, kind, line, month, amount and reversal', 'role, source, link, reason and open amount too'), limit: LIMIT(50, 500, 'entries') } },
      output: { type: 'object', required: ['asOf', 'synthetic', 'currency', 'entries', 'total', 'truncated'], properties: {
        asOf: TIME, synthetic: SYNTHETIC, currency: { type: 'string' }, entries: { type: 'array', items: { type: 'object', required: ['id', 'kind', 'lineId', 'month', 'amount'] } },
        total: TOTAL, truncated: TRUNCATED, omitted: OMITTED, note: OMITTED_NOTE } },
      async wardOf(core, input) { if (!input.lineId) return null; const c = await ctx(core, input, null); const l = c.b.lines.get(input.lineId); return l ? wardOfPlace(c, l.costCentreId) : null; },
      async run(core, input, { wards } = {}) {
        const c = await ctx(core, input, null);
        if (input.lineId && !c.b.lines.has(input.lineId)) lineFrom(c, input.lineId);
        const see = visible(c, wards);
        const matching = [...c.b.entries.values()].filter((en) => (!input.lineId || en.lineId === input.lineId) && (!input.kind || en.kind === input.kind)
          && (!input.openOnly || (en.kind === 'commitment' && !en.reversedBy && en.amount > en.released)));
        const mine = matching.filter((en) => see(c.b.lines.get(en.lineId)));
        const rows = mine.sort((a, b) => b.seq - a.seq || (a.id < b.id ? 1 : -1)).map((en) => entryRow(c, en, input.format === 'short'));
        const cut = page(rows, input.limit, 50);
        return { asOf: c.now, synthetic: await isSynthetic(core), currency: c.b.settings.currency, entries: cut.items, total: cut.total, truncated: cut.truncated,
          ...omittedOut(wards, matching.length - mine.length, ['entry', 'entries'], !!(input.lineId || input.kind || input.openOnly)) };
      },
      example: { input: { format: 'short', limit: 10 } },
    },
    {
      name: 'ospeli_budgets_kpis',
      summary: 'Budget KPIs for the whole site, each with its written definition and source: variance this month and year to date (amount and per cent), the number of lines over budget by more than a set per cent, and commitments not yet spent. Per-line figures are in ospeli_budgets_list. Read-only.',
      kind: 'read', roles: first(READ_ROLES), approval: false, siteWide: true,
      input: { type: 'object', additionalProperties: false, properties: {
        year: YEAR, month: { ...MONTH, description: 'The month the figures run to. Default: this month in this year, 12 for an earlier year.' },
        overPct: { type: 'integer', minimum: 0, maximum: 1000, description: `The per cent above budget that counts as over. Default ${OVER_PCT_DEFAULT}: an example setting, not a standard.` } } },
      output: { type: 'object', required: ['asOf', 'synthetic', 'currency', 'year', 'month', 'kpis'], properties: {
        asOf: TIME, synthetic: SYNTHETIC, currency: { type: 'string' }, year: { type: 'integer' }, month: { type: 'integer' },
        kpis: { type: 'array', items: { type: 'object', required: ['id', 'name', 'unit', 'definition', 'source', 'value'] } }, problems: { type: 'integer', description: 'Budget events in the log that did not fit and were left out.' } } },
      async run(core, input) {
        const c = await ctx(core, input, null);
        const { year, month } = periodAsked(c);
        const k = budgetKpis(c.b, { year, month, overPct: input.overPct ?? OVER_PCT_DEFAULT });
        return { asOf: c.now, synthetic: await isSynthetic(core), currency: c.b.settings.currency, year, month, problems: c.b.problems,
          kpis: BUDGET_KPIS.map((d) => ({ ...d, value: k[d.id] })) };
      },
      example: { input: {} },
    },

    // ---------------------------------------------------------------- people only: settings and budgets
    write({
      name: 'ospeli_budgets_settings_set', people: true, roles: [...FINANCE_ROLES],
      summary: 'Set the site\'s currency (an ISO 4217 code, three capital letters) and the month its financial year starts. Once per site. Once any budget or spend is recorded they can only be fixed as they are in use, never changed: every amount stays in the currency it was recorded in. Until set, the site uses XXX (no currency) and a year from January.',
      required: ['currency', 'yearStartMonth'],
      props: { currency: { ...CURRENCY, description: 'The site\'s currency code, three capital letters (ISO 4217), for example XXX for none.' },
        yearStartMonth: { type: 'integer', minimum: 1, maximum: 12, description: 'The calendar month the financial year starts in: 1 for January, 4 for April.' } },
      out: { currency: { type: 'string' }, yearStartMonth: { type: 'integer' } },
      target: () => ({ id: SETTINGS_SUBJECT, word: 'settings' }),
      wardOf: (c) => [...c.wards], // site-wide
      verify(c) {
        if (c.role && !FINANCE_ROLES.includes(c.role)) throw new CommandError('forbidden', `${roleById(c.role)?.name || 'This role'} cannot set the currency. That is for: ${roleNames(FINANCE_ROLES)}.`, { roles: FINANCE_ROLES });
        if (c.b.settings.setAt) throw new CommandError('conflict', `The currency is already set (${c.b.settings.currency}, year from month ${c.b.settings.yearStartMonth}). It is set once per site.`, { currency: c.b.settings.currency });
        const s = c.b.settings;
        if (c.events.some((e) => e.type !== 'budget.settings-set') && (c.input.currency !== s.currency || c.input.yearStartMonth !== s.yearStartMonth)) {
          throw new CommandError('conflict', `Budgets or spend are already recorded in ${s.currency} with the year from month ${s.yearStartMonth}, so these can only be fixed as they are, not changed: send currency ${s.currency} and yearStartMonth ${s.yearStartMonth}.`, { currency: s.currency, yearStartMonth: s.yearStartMonth });
        }
      },
      make(c) {
        const data = { currency: c.input.currency, yearStartMonth: c.input.yearStartMonth };
        return { events: [{ type: 'budget.settings-set', subject: SETTINGS_SUBJECT, data }], out: data, audit: ['budget.settings-set', SETTINGS_SUBJECT, data] };
      },
      example: { input: { currency: DEFAULT_CURRENCY, yearStartMonth: 1 } },
    }),
    write({
      name: 'ospeli_budgets_set', people: true, roles: [...FINANCE_ROLES],
      summary: 'Set or change a financial year\'s budget for a line (a cost centre and a category): split evenly over the 12 months from a year total (the cents that do not divide go to the first months), or given month by month. Changing a budget needs the revision last seen (expectedRevision), so two people cannot overwrite each other. A finance role sets budgets; a guide may suggest one, a person sets it.',
      required: ['costCentreId', 'category', 'year', 'split'],
      props: { costCentreId: COST_CENTRE, category: CATEGORY, year: YEAR,
        split: { type: 'string', enum: ['even', 'given'], description: 'even: send total, split evenly over 12 months. given: send months, the 12 monthly amounts.' },
        total: { type: 'integer', minimum: 0, maximum: 12 * MAX_AMOUNT, description: 'The year\'s budget in minor units, for split even. With split given, an optional check that the months add up to it.' },
        months: { type: 'array', minItems: 12, maxItems: 12, items: { type: 'integer', minimum: 0, maximum: MAX_AMOUNT }, description: 'For split given: exactly 12 whole amounts in minor units, month 1 first.' },
        expectedRevision: { type: 'integer', minimum: 0, maximum: 100000, description: 'The revision last seen (ospeli_budgets_list, detailed): 0 for a line with no budget yet. Needed to change a budget that is set.' },
        currency: CURRENCY },
      out: { lineId: { type: 'string' }, revision: { type: 'integer' }, yearBudget: { type: 'integer' }, months: { type: 'array' } },
      target: (input) => ({ id: lineIdOf(input.costCentreId, input.category, input.year), word: 'budget line' }),
      wardOf: (c, input) => (c.places.has(input.costCentreId) ? wardOfPlace(c, input.costCentreId) ?? OUTSIDE_WARDS : null),
      verify(c) {
        const { input } = c;
        may(c, input.category, 'finance', 'set a budget');
        costCentre(c, input.costCentreId);
        const existing = c.b.lines.get(lineIdOf(input.costCentreId, input.category, input.year));
        if (existing) notClosed(c, existing);
        currency(c);
        let months;
        if (input.split === 'even') {
          if (input.months != null) throw new CommandError('invalid-input', 'With split even, send total and leave months out.');
          if (input.total == null) throw new CommandError('invalid-input', 'With split even, send total: the year\'s budget in minor units.');
          months = splitEven(input.total);
          if (months.some((m) => m > MAX_AMOUNT)) throw new CommandError('invalid-input', `One month would be over ${MAX_AMOUNT}. Send a smaller total.`);
        } else {
          if (!Array.isArray(input.months) || input.months.length !== 12) throw new CommandError('invalid-input', 'With split given, send months: exactly 12 whole amounts, month 1 first.');
          months = [...input.months];
          const sum = months.reduce((s, x) => s + x, 0);
          if (input.total != null && input.total !== sum) throw new CommandError('invalid-input', `The 12 months add up to ${sum}, not ${input.total}.`, { sum });
        }
        const line = c.b.lines.get(lineIdOf(input.costCentreId, input.category, input.year));
        const revision = line?.revision ?? 0;
        if (input.expectedRevision != null && input.expectedRevision !== revision) throw new CommandError('conflict', `This budget changed since you opened it (revision ${revision} now). Read it again.`, { revision });
        if (revision > 0 && input.expectedRevision == null) throw new CommandError('conflict', `This line already has a budget (revision ${revision}). To change it, send expectedRevision: ${revision}.`, { revision });
        if (line?.budgeted && line.months.every((m, i) => m === months[i])) throw new CommandError('conflict', 'The budget is already exactly this. Nothing was changed.');
        yearRoom(c, input.year, 'budget', months.reduce((s, x) => s + x, 0) - (line ? line.months.reduce((s, x) => s + x, 0) : 0));
        return { months, revision };
      },
      make(c, { months, revision }) {
        const { costCentreId, category, year } = c.input;
        const lineId = lineIdOf(costCentreId, category, year);
        const yearBudget = months.reduce((s, x) => s + x, 0);
        return { events: [{ type: 'budget.set', subject: lineId, data: { costCentreId, category, year, months, currency: c.b.settings.currency } }],
          out: { lineId, revision: revision + 1, yearBudget, months },
          audit: ['budget.set', lineId, { costCentreId, category, year, yearBudget, revision: revision + 1, currency: c.b.settings.currency }] };
      },
      example: { input: { costCentreId: 'dept-surgery', category: 'supplies', year: 2026, split: 'even', total: 1200000 } },
    }),

    // ---------------------------------------------------------------- spend
    write({
      name: 'ospeli_budgets_actual_record', witness: { field: 'source', values: ['entered'] }, roles: first(rolesFor('spend')),
      summary: `Record actual spend on budget lines: one entry, or up to ${MAX_ENTRIES} imported from a sheet, each with its line, month and amount in minor units (cents). A line with no budget yet takes spend and shows as over budget. A mistake is put right with ospeli_budgets_correct, never by changing an entry. An agent may propose spend imported from a sheet (source "sheet"), and the proposal waits for a person; anything else is for people only.`,
      required: ['entries', 'source'],
      props: {
        entries: { type: 'array', minItems: 1, maxItems: MAX_ENTRIES, items: { type: 'object', additionalProperties: false, required: ['lineId', 'month', 'amount'], properties: {
          lineId: LINE_ID, month: MONTH, amount: AMOUNT(1, 'The amount spent.'), ref: REF } },
          description: `1 to ${MAX_ENTRIES} entries: { lineId, month, amount, ref? }. A refund is not a negative amount: correct the entry it belongs to.` },
        source: { type: 'string', enum: ACTUAL_SOURCES, description: 'entered: typed by a person from an invoice or a finance report. sheet: imported from a spreadsheet (the only source an agent may propose).' },
        currency: CURRENCY, again: AGAIN },
      out: { entryIds: { type: 'array', items: { type: 'string' } }, total: { type: 'integer' } },
      target: (input) => ({ id: [...new Set((input.entries || []).map((e) => e.lineId))].sort().join(',').slice(0, 200), word: 'budget line' }),
      // Each entry's line is about its cost centre: a ward, or OUTSIDE_WARDS for a department, store
      // or other place (#126: only an agent allowed on every ward may act there).
      wardOf: (c, input) => (input.entries || []).map((en) => wardOfLine(c, en.lineId)).filter((w) => w != null),
      verify(c) {
        const { input } = c;
        // Source "entered" is a witness step (#227) and refused to agents in the core; this stays as a
        // second check at Accept and for any source added later.
        if (c.actor?.type === 'agent' && input.source !== 'sheet') throw new CommandError('forbidden', 'People only: an agent may propose spend imported from a sheet (source "sheet"), nothing else. A person records other spend on screen.', { peopleOnly: true });
        currency(c);
        if (!input.entries.length || input.entries.length > MAX_ENTRIES) throw new CommandError('invalid-input', `Send 1 to ${MAX_ENTRIES} entries.`);
        const adding = new Map();
        const byYear = new Map();
        const lines = input.entries.map((en) => {
          const line = lineFrom(c, en.lineId);
          notClosed(c, line);
          may(c, line.category, 'spend', 'record spend');
          byYear.set(line.year, (byYear.get(line.year) || 0) + en.amount);
          if (en.ref && categoryById(line.category).pay) throw new CommandError('invalid-input', `${categories[line.category].name} takes no link to another record: pay is a total for a place, never tied to a roster or a person.`);
          adding.set(line.id, (adding.get(line.id) || 0) + en.amount);
          if ((line.actualTotal || 0) + adding.get(line.id) > MAX_LINE_TOTAL) throw new CommandError('invalid-input', `Spend on ${line.id} would be over ${MAX_LINE_TOTAL} in all. Check the amounts.`);
          return line;
        });
        for (const [year, add] of byYear) yearRoom(c, year, 'actual', add);
        notRepeat(c, (e) => e.type === 'budget.actual-recorded' && input.entries.some((en) => en.lineId === e.data?.lineId && en.month === e.data?.month && en.amount === e.data?.amount));
        return lines;
      },
      make(c, lines, evs) {
        let next = Number(nextEntryId(evs).slice(3));
        const cur = c.b.settings.currency;
        const events = c.input.entries.map((en, i) => {
          const l = lines[i];
          return { type: 'budget.actual-recorded', subject: `be-${String(next++).padStart(5, '0')}`,
            data: { lineId: l.id, costCentreId: l.costCentreId, category: l.category, year: l.year, month: en.month, amount: en.amount, currency: cur, source: c.input.source, ref: en.ref ?? null } };
        });
        const total = c.input.entries.reduce((s, en) => s + en.amount, 0);
        return { events, out: { entryIds: events.map((e) => e.subject), total },
          audit: ['budget.actual-recorded', events[0].subject, { entries: events.length, entryIds: events.slice(0, 20).map((e) => e.subject), lineIds: [...new Set(lines.map((l) => l.id))].slice(0, 20), total, currency: cur, source: c.input.source }] };
      },
      example: { input: { entries: [{ lineId: 'bl-2026-supplies-dept-surgery', month: 11, amount: 125000 }], source: 'sheet' } },
    }),
    write({
      name: 'ospeli_budgets_commitment_record', people: true, witness: true, roles: first(rolesFor('commit')),
      summary: 'Record a commitment on a budget line: money promised and not yet spent (an order placed, a contract signed), with its month and amount in minor units. It shows as committed until it is released.',
      required: ['lineId', 'month', 'amount'],
      props: { lineId: LINE_ID, month: MONTH, amount: AMOUNT(1, 'The amount committed.'), ref: REF, currency: CURRENCY, again: AGAIN },
      out: { entryId: { type: 'string' } },
      target: (input) => ({ id: input.lineId, word: 'budget line' }),
      wardOf: (c, input) => wardOfLine(c, input.lineId),
      verify(c) {
        const line = lineFrom(c, c.input.lineId);
        notClosed(c, line);
        may(c, line.category, 'commit', 'record a commitment');
        yearRoom(c, line.year, 'committed', c.input.amount);
        currency(c);
        if (c.input.ref && categoryById(line.category).pay) throw new CommandError('invalid-input', `${categories[line.category].name} takes no link to another record: pay is a total for a place, never tied to a roster or a person.`);
        notRepeat(c, (e) => e.type === 'budget.commitment-recorded' && e.data?.lineId === line.id && e.data?.month === c.input.month && e.data?.amount === c.input.amount);
        return line;
      },
      make(c, l, evs) {
        const entryId = nextEntryId(evs);
        const data = { lineId: l.id, costCentreId: l.costCentreId, category: l.category, year: l.year, month: c.input.month, amount: c.input.amount, currency: c.b.settings.currency, ref: c.input.ref ?? null };
        return { events: [{ type: 'budget.commitment-recorded', subject: entryId, data }], out: { entryId },
          audit: ['budget.commitment-recorded', entryId, { lineId: l.id, month: data.month, amount: data.amount, currency: data.currency }] };
      },
      example: { input: { lineId: 'bl-2026-supplies-dept-surgery', month: 11, amount: 50000 } },
    }),
    write({
      name: 'ospeli_budgets_commitment_release', people: true, roles: first(rolesFor('commit')),
      summary: 'Release a commitment, in full or in part, with a reason from the list (spent and the actual recorded, cancelled, smaller than expected). What is released is no longer counted as committed.',
      required: ['commitmentId', 'reason'],
      props: { commitmentId: { ...ENTRY_ID, description: 'The commitment\'s entry id, from ospeli_budgets_entries with { "kind": "commitment", "openOnly": true }.' },
        amount: AMOUNT(1, 'How much to release. Leave out to release all that is still open.'),
        reason: { type: 'string', enum: RELEASE_REASONS, description: `Why: ${RELEASE_REASONS.join(', ')}.` }, currency: CURRENCY },
      out: { entryId: { type: 'string' }, released: { type: 'integer' }, stillOpen: { type: 'integer' } },
      target: (input) => ({ id: input.commitmentId, word: 'commitment' }),
      wardOf: (c, input) => wardOfEntry(c, input.commitmentId),
      verify(c) {
        const en = entryOf(c, c.input.commitmentId);
        notClosed(c, c.b.lines.get(en.lineId));
        if (en.kind !== 'commitment') throw new CommandError('invalid-input', `${en.id} is ${en.kind === 'actual' ? 'actual spend' : `a ${en.kind}`}, not a commitment.`);
        may(c, c.b.lines.get(en.lineId).category, 'commit', 'release a commitment');
        currency(c);
        const open = en.reversedBy ? 0 : en.amount - en.released;
        if (!open) throw new CommandError('conflict', 'Nothing is left open on this commitment.', { open });
        const amount = c.input.amount ?? open;
        if (amount > open) throw new CommandError('conflict', `Only ${open} is still open on this commitment, so ${amount} cannot be released.`, { open });
        return { en, amount, open };
      },
      make(c, { en, amount, open }, evs) {
        const entryId = nextEntryId(evs);
        return { events: [{ type: 'budget.commitment-released', subject: entryId, data: { commitmentId: en.id, amount, currency: c.b.settings.currency, reason: c.input.reason } }],
          out: { entryId, released: amount, stillOpen: open - amount }, audit: ['budget.commitment-released', entryId, { commitmentId: en.id, amount, reason: c.input.reason }] };
      },
      example: { input: { commitmentId: 'be-00001', reason: RELEASE_REASONS[1] } }, // the example hospital's open commitment
    }),
    write({
      name: 'ospeli_budgets_correct', people: true, roles: [...FINANCE_ROLES],
      summary: 'Put a budget entry right with a reversing entry: the entry stays in the record and a new entry takes its amount back out, with a reason. Send amount (and month if that was wrong too) to record the right entry in the same step. A reversal is not reversed; a commitment with releases is corrected after its releases are. A finance role puts entries right.',
      required: ['entryId', 'reason'],
      props: { entryId: { ...ENTRY_ID, description: 'The entry to reverse, from ospeli_budgets_entries.' },
        reason: { type: 'string', enum: CORRECT_REASONS, description: `Why: ${CORRECT_REASONS.join(', ')}.` },
        amount: AMOUNT(1, 'Optional: the right amount, recorded again as a new entry on the same line (actual spend or a commitment only).'),
        month: { ...MONTH, description: 'Optional, with amount: the right month. Default: the month of the entry reversed.' }, currency: CURRENCY },
      out: { reversalId: { type: 'string' }, entryId: { type: ['string', 'null'], description: 'The new, right entry, when amount was sent.' } },
      target: (input) => ({ id: input.entryId, word: 'entry' }),
      wardOf: (c, input) => wardOfEntry(c, input.entryId),
      verify(c) {
        const en = entryOf(c, c.input.entryId);
        notClosed(c, c.b.lines.get(en.lineId));
        may(c, c.b.lines.get(en.lineId).category, 'finance', 'put an entry right');
        currency(c);
        if (en.kind === 'reversal') throw new CommandError('conflict', `${en.id} is itself a reversal. Record the entry again instead.`);
        if (en.reversedBy) throw new CommandError('conflict', `${en.id} was already reversed by ${en.reversedBy}.`, { reversedBy: en.reversedBy });
        if (en.kind === 'commitment' && en.released > 0) throw new CommandError('conflict', `${en.id} has releases recorded. Reverse those first (ospeli_budgets_entries with { "kind": "release" }).`);
        if (c.input.month != null && c.input.amount == null) throw new CommandError('invalid-input', 'Send month together with amount: the right entry is recorded again in full.');
        if (c.input.amount != null && !['actual', 'commitment'].includes(en.kind)) throw new CommandError('invalid-input', `A ${en.kind} is only reversed here; record a new one if needed.`);
        if (c.input.amount != null) {
          // As replay counts it: the year cap is on amounts recorded (a reversal gives no room back), the line cap on spend net of reversals.
          const l = c.b.lines.get(en.lineId);
          yearRoom(c, l.year, en.kind === 'actual' ? 'actual' : 'committed', c.input.amount);
          if (en.kind === 'actual' && l.actualTotal - en.amount + c.input.amount > MAX_LINE_TOTAL) throw new CommandError('invalid-input', `Spend on ${l.id} would be over ${MAX_LINE_TOTAL} in all. Check the amount.`);
        }
        return en;
      },
      make(c, en, evs) {
        const reversalId = nextEntryId(evs);
        const cur = c.b.settings.currency;
        const events = [{ type: 'budget.entry-reversed', subject: reversalId, data: { reverses: en.id, amount: en.amount, currency: cur, reason: c.input.reason } }];
        let entryId = null;
        if (c.input.amount != null) {
          const l = c.b.lines.get(en.lineId);
          entryId = `be-${String(Number(reversalId.slice(3)) + 1).padStart(5, '0')}`;
          events.push({ type: en.kind === 'actual' ? 'budget.actual-recorded' : 'budget.commitment-recorded', subject: entryId,
            data: { lineId: l.id, costCentreId: l.costCentreId, category: l.category, year: l.year, month: c.input.month ?? en.month, amount: c.input.amount, currency: cur,
              ...(en.kind === 'actual' ? { source: en.source } : {}), ref: en.ref ?? null, corrects: en.id } });
        }
        return { events, out: { reversalId, entryId }, audit: ['budget.entry-reversed', reversalId, { reverses: en.id, amount: en.amount, reason: c.input.reason, entryId, newAmount: c.input.amount ?? null }] };
      },
      example: { input: { entryId: 'be-00002', reason: CORRECT_REASONS[0], amount: 125000 } }, // an actual on the example hospital
    }),
    write({
      name: 'ospeli_budgets_close', people: true, roles: [...FINANCE_ROLES],
      summary: 'Close a budget line once its financial year is over (on or after the day after the year\'s last day). After that nothing moves on the line: no budget, spend, commitment, release or correction. A line is closed once. A finance role closes lines.',
      required: ['lineId'],
      props: { lineId: LINE_ID, currency: CURRENCY },
      out: { lineId: { type: 'string' }, closed: { type: 'boolean' } },
      target: (input) => ({ id: input.lineId, word: 'budget line' }),
      wardOf: (c, input) => wardOfLine(c, input.lineId),
      verify(c) {
        const line = lineFrom(c, c.input.lineId);
        may(c, line.category, 'finance', 'close a budget line');
        currency(c);
        if (line.closed) throw new CommandError('conflict', `${line.id} is already closed. A line is closed once.`, { closed: true });
        if (line.year >= c.period.year) throw new CommandError('conflict', `The financial year ${line.year} runs to ${lastDayOf(line.year, c.b.settings.yearStartMonth)}, so ${line.id} cannot be closed before then.`);
        return line;
      },
      make(c, l) {
        const data = { costCentreId: l.costCentreId, category: l.category, year: l.year };
        return { events: [{ type: 'budget.line-closed', subject: l.id, data }], out: { lineId: l.id, closed: true }, audit: ['budget.line-closed', l.id, data] };
      },
      example: { input: { lineId: 'bl-2025-supplies-dept-medicine' } }, // last year's line on the example hospital: closed once
    }),
  ];
  return list;
}
