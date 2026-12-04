// The shared budget line object: operations money for one cost centre (a ward, department,
// building or the site) in one period. Finance and budgets (D1), capital projects (C6) and the
// revenue cycle (D2) all keep the same record: a code, a name, a period, the planned amount, what
// is committed (ordered, not yet paid) and what is spent. Each module says which kinds of budget
// it keeps (BUDGET_KINDS in core/modules.js) instead of keeping its own ledger.
//
// Derived only from the event log, like the bed board, tasks and actions: nothing about a line is
// stored except events, so the list, the variance and an auditor all read the same record.
// Pure: no clock and no storage. The caller passes `today` in.
//
// Money is in whole units of the site's currency, never a decimal: no rounding can drift. The
// currency is a site setting (an ISO 4217 code such as XTS, the code kept for testing), set by a
// person before the first line and fixed after it, so no recorded amount changes its meaning.
// Operations only: a line holds no patient, no person and no supplier; the owner is a ROLE, and
// an order or invoice is referred to by a short prefix and digits (po-00012), never by words.
//
// Events (subject: the line's id, bud-00001; the currency: budget-settings):
//   budget.currency-set { currency }
//   budget.created      { code, name, kind, period, placeId, ownerRole, plan }
//   budget.plan-set     { plan, reason }
//   budget.committed    { amount, ref, reason? }     amount below zero releases (reason needed)
//   budget.spent        { amount, ref, reason?, clearsCommitted? }   below zero is a credit (reason
//                       needed); clearsCommitted moves that much out of committed in the same step
//   budget.closed       {}                           the period is closed: nothing moves after it

export const BUDGET_KIND_NAMES = {
  operating: 'Operating (day to day)',
  capital: 'Capital (equipment and building)',
  project: 'Project',
  other: 'Other',
};
export const BUDGET_STATES = { open: { name: 'Open' }, closed: { name: 'Closed' } };
// Picks, never free text.
export const PLAN_REASONS = ['Budget agreed', 'Budget revised', 'Moved from another line', 'Moved to another line', 'Entered in error'];
export const RELEASE_REASONS = ['Order cancelled', 'Order reduced', 'Paid', 'Entered in error'];
export const CREDIT_REASONS = ['Refund or credit', 'Moved to another line', 'Entered in error'];

export const BUDGET_ID_PATTERN = '^bud-[0-9]{5,}$';
export const CODE_PATTERN = '^[A-Z0-9][A-Z0-9-]{1,19}$';
// A year (2027), a quarter (2027-Q1) or a month (2027-01).
export const PERIOD_PATTERN = '^[0-9]{4}(-(0[1-9]|1[0-2])|-Q[1-4])?$';
export const CURRENCY_PATTERN = '^[A-Z]{3}$';
// An order, invoice or other finance record: a short prefix and digits, never words.
export const REF_PATTERN = '^[a-z][a-z0-9]{0,15}-[0-9]{1,10}$';
export const NAME_MAX = 60;
// A plain bound that stops a typing slip, not a standard.
export const MAX_AMOUNT = 1e12;
export const COST_CENTRE_TYPES = ['site', 'building', 'department', 'ward'];
export const SETTINGS_SUBJECT = 'budget-settings';
export const BUDGET_EVENT_TYPES = ['budget.currency-set', 'budget.created', 'budget.plan-set', 'budget.committed', 'budget.spent', 'budget.closed'];

const BUDGET_ID = new RegExp(BUDGET_ID_PATTERN);
const CODE = new RegExp(CODE_PATTERN);
const PERIOD = new RegExp(PERIOD_PATTERN);
const CURRENCY = new RegExp(CURRENCY_PATTERN);
const REF = new RegExp(REF_PATTERN);
const PLAIN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KIND_KEYS = ['kind', 'roles', 'recordRoles'];
const isAmount = (n) => Number.isInteger(n) && Math.abs(n) <= MAX_AMOUNT;
const isPlan = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_AMOUNT;
export const refOk = (r) => typeof r === 'string' && r.length <= 27 && REF.test(r);

const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
// The first and last day of a period, or null when it is not one.
export function periodRange(period) {
  if (typeof period !== 'string' || !PERIOD.test(period)) return null;
  const y = Number(period.slice(0, 4));
  let m1 = 1; let m2 = 12;
  if (/-Q/.test(period)) { const q = Number(period.slice(-1)); m1 = 3 * q - 2; m2 = 3 * q; } else if (period.length === 7) { m1 = Number(period.slice(5)); m2 = m1; }
  return { from: `${y}-${pad(m1)}-01`, to: `${y}-${pad(m2)}-${pad(lastDay(y, m2))}` };
}

// Put the modules' kinds of budget together. A kind is refused (throws at load, so a test catches
// it) when it is not in BUDGET_KIND_NAMES, names a role that does not exist, or carries a key that
// is not known (a holder's name has no place here). Two modules may keep the same kind: their
// roles are joined. roles open lines, set the plan and close; recordRoles (default roles) record
// commitments and spending. The line's owner role records too.
export function budgetCatalogue(packs = [], roleIds = []) {
  const kinds = new Map();
  for (const p of packs) {
    for (const k of p.BUDGET_KINDS || []) {
      const bad = (why) => { throw new Error(`module ${p.id}: budget kind ${k?.kind}: ${why}`); };
      if (!k || !Object.hasOwn(BUDGET_KIND_NAMES, k.kind)) bad(`kind must be one of ${Object.keys(BUDGET_KIND_NAMES).join(', ')}`);
      for (const key of Object.keys(k)) if (!KIND_KEYS.includes(key)) bad(`${key} is not allowed (keys: ${KIND_KEYS.join(', ')})`);
      for (const list of ['roles', 'recordRoles']) {
        if (list === 'recordRoles' && k.recordRoles == null) continue;
        if (!Array.isArray(k[list]) || !k[list].length) bad(`${list} is required`);
        for (const r of k[list]) if (!roleIds.includes(r)) bad(`unknown role ${r} in ${list}`);
      }
      const was = kinds.get(k.kind);
      kinds.set(k.kind, {
        kind: k.kind, name: BUDGET_KIND_NAMES[k.kind],
        roles: [...new Set([...(was?.roles || []), ...k.roles])],
        recordRoles: [...new Set([...(was?.recordRoles || []), ...(k.recordRoles || k.roles)])],
        modules: [...(was?.modules || []), p.id],
      });
    }
  }
  return { kinds };
}

// The site's currency: the last well-formed setting, or null when none is set.
export function deriveCurrency(events) {
  let cur = null;
  for (const e of events) if (e?.type === 'budget.currency-set' && typeof e.data?.currency === 'string' && CURRENCY.test(e.data.currency)) cur = e.data.currency;
  return cur;
}

// Worked out from the three amounts, never stored.
function figures(l) {
  l.variance = l.plan - l.spent;
  l.available = l.plan - l.committed - l.spent;
  l.over = l.committed + l.spent > l.plan;
  l.spentShare = l.plan > 0 ? Math.round((100 * l.spent) / l.plan) : null;
  return l;
}

// Replay the event log. Returns { all: [line], byId: Map }, oldest first. A line is
// { id, code, name, kind, period, periodFrom, periodTo, placeId, ownerRole, plan, committed, spent,
//   variance, available, over, spentShare, status, movements: [{ type, amount, ref, reason, at, role }],
//   createdAt, createdByRole, closedAt, closedByRole, updatedAt }.
// Readers are strict: a field or a movement that is not the right shape (an edited import) is
// left out, and so is anything after a line is closed or that would take an amount below zero.
export function deriveBudgets(events) {
  const all = [];
  const byId = new Map();
  for (const e of events) {
    if (typeof e?.type !== 'string' || !e.type.startsWith('budget.') || e.type === 'budget.currency-set') continue;
    const d = e.data || {};
    if (e.type === 'budget.created') {
      if (typeof e.subject !== 'string' || !BUDGET_ID.test(e.subject) || byId.has(e.subject)) continue;
      const range = periodRange(d.period);
      const plan = isPlan(d.plan) ? d.plan : 0;
      const l = {
        id: e.subject, code: typeof d.code === 'string' && CODE.test(d.code) ? d.code : null,
        name: typeof d.name === 'string' ? d.name.slice(0, NAME_MAX) : '', kind: Object.hasOwn(BUDGET_KIND_NAMES, d.kind) ? d.kind : null,
        period: range ? d.period : null, periodFrom: range?.from ?? null, periodTo: range?.to ?? null,
        placeId: typeof d.placeId === 'string' && PLAIN_ID.test(d.placeId) ? d.placeId : null,
        ownerRole: typeof d.ownerRole === 'string' ? d.ownerRole : null,
        plan, committed: 0, spent: 0, status: 'open',
        movements: [{ type: 'plan', amount: plan, ref: null, reason: null, at: e.at, role: e.actorRole }],
        createdAt: e.at, createdByRole: e.actorRole, closedAt: null, closedByRole: null, updatedAt: e.at,
      };
      all.push(l); byId.set(l.id, l);
      continue;
    }
    const l = byId.get(e.subject);
    if (!l || l.status === 'closed') continue;
    const move = (type, amount, extra = {}) => l.movements.push({ type, amount, ref: refOk(d.ref) ? d.ref : null, reason: typeof d.reason === 'string' ? d.reason : null, at: e.at, role: e.actorRole, ...extra });
    switch (e.type) {
      case 'budget.plan-set':
        if (isPlan(d.plan)) { l.plan = d.plan; move('plan', d.plan); l.updatedAt = e.at; }
        break;
      case 'budget.committed':
        if (isAmount(d.amount) && d.amount !== 0 && l.committed + d.amount >= 0) { l.committed += d.amount; move('commit', d.amount); l.updatedAt = e.at; }
        break;
      case 'budget.spent': {
        const clears = d.clearsCommitted == null ? 0 : d.clearsCommitted;
        if (!isAmount(d.amount) || d.amount === 0 || l.spent + d.amount < 0 || !isPlan(clears) || clears > l.committed) break;
        l.spent += d.amount; move('spend', d.amount);
        if (clears) { l.committed -= clears; move('commit', -clears, { reason: 'Paid' }); }
        l.updatedAt = e.at;
        break;
      }
      case 'budget.closed':
        Object.assign(l, { status: 'closed', closedAt: e.at, closedByRole: e.actorRole, updatedAt: e.at });
        break;
      default: break;
    }
  }
  for (const l of all) figures(l);
  return { all, byId };
}

export function nextBudgetLineId(events) {
  let max = 0;
  for (const e of events) {
    const m = e.type === 'budget.created' ? /^bud-(\d{5,})$/.exec(e.subject) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `bud-${String(max + 1).padStart(5, '0')}`;
}

// The KPIs of the budget line, each with a written definition and its source. Variance against
// budget is ordinary management accounting; no standard sets these exact definitions, so each is
// a local definition.
export const BUDGET_KPIS = [
  { id: 'budget-variance', name: 'Budget variance', unit: 'currency',
    definition: 'Over the lines read (open and closed): the sum of the planned amounts minus the sum of the amounts spent, in whole units of the site\'s currency. Below zero means more was spent than planned. Commitments not yet paid are left out (see available).',
    source: 'local definition' },
  { id: 'budget-available', name: 'Available to commit', unit: 'currency',
    definition: 'Over the lines read: the sum of the planned amounts minus the sum committed (ordered, not yet paid) minus the sum spent, in whole units of the site\'s currency. Below zero means orders and spending together are past the plan.',
    source: 'local definition' },
  { id: 'budget-spent-share', name: 'Share of plan spent', unit: '%',
    definition: 'Over the lines read: the sum spent divided by the sum planned, in whole per cent. Null when nothing is planned.',
    source: 'local definition' },
  { id: 'budget-lines-over', name: 'Lines over plan', unit: 'lines',
    definition: 'How many of the lines read have committed plus spent above their planned amount.',
    source: 'local definition' },
];

// All four KPIs from the derived lines. `pick` keeps a subset (one period, kind or place) first.
export function budgetKpis(all, { pick = () => true } = {}) {
  const mine = all.filter(pick);
  const sum = (k) => mine.reduce((s, l) => s + l[k], 0);
  const plan = sum('plan'); const committed = sum('committed'); const spent = sum('spent');
  return {
    'budget-variance': plan - spent,
    'budget-available': plan - committed - spent,
    'budget-spent-share': plan > 0 ? Math.round((100 * spent) / plan) : null,
    'budget-lines-over': mine.filter((l) => l.committed + l.spent > l.plan).length,
    totals: { lines: mine.length, plan, committed, spent },
  };
}
