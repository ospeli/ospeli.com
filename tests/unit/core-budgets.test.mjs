// The shared budget line object (core/budgets.js, core/budget-commands.js): operations money for
// a department or cost centre in one period: the plan, what is committed (ordered, not yet paid)
// and what is spent, with the variance worked out from the event log. Finance (D1), capital
// projects (C6) and the revenue cycle (D2) point to it. Commands are run without any screen.
// Synthetic data only: every code, name and figure below is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { listCommands, CommandError } from '../../web/app/core/commands.js';
import { OUTSIDE_WARDS } from '../../web/app/core/kit.js';
import { validate } from '../../web/app/core/schema.js';
import { ROLES } from '../../web/app/core/model.js';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import * as budgets from '../../web/app/core/budgets.js';
import { budgetCommands } from '../../web/app/core/budget-commands.js';

const END = '2026-11-06T18:00:00.000Z'; // 14:00 on 6 Nov on the example site (UTC-4)
const TODAY = '2026-11-06';
const ROLE_IDS = ROLES.map((r) => r.id);
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'budget-bot') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;

// Kinds of budget written the way a module pack would, with roles that exist in every build.
const PACK = {
  id: 'testbudgets',
  BUDGET_KINDS: [
    { kind: 'operating', roles: ['ops-manager', 'coo'], recordRoles: ['ops-manager', 'supply-manager'] },
    { kind: 'capital', roles: ['coo'] },
  ],
};
const CMD_LIST = budgetCommands([PACK]);
const CMDS = Object.fromEntries(CMD_LIST.map((c) => [c.name, c]));

// Run a command the way the command layer does for a person: schema, role list, typed-text check, run.
async function run(core, name, input, role = 'ops-manager') {
  const c = CMDS[name];
  assert.ok(c, `command ${name} exists`);
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
  if (!c.roles.includes(role)) throw new CommandError('forbidden', `${role} cannot run ${name}`);
  if (c.check) c.check(input);
  return c.run(core, input, { actor: human(role), wards: null });
}
const agentRead = (core, name, input, wards, role = 'ops-manager') => CMDS[name].run(core, input, { actor: agent(role), wards: new Set(wards) });

async function site({ currency = 'XTS' } = {}) {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  // XTS is the ISO 4217 code kept for testing: no real currency.
  if (currency) await run(core, 'ospeli_budget_currency_set', { currency }, 'coo');
  return { core, time };
}
const later = (time, hours) => { time.now = new Date(Date.parse(time.now) + hours * 3600e3).toISOString(); };
const create = (core, over = {}, role = 'ops-manager') => run(core, 'ospeli_budget_create', {
  code: 'CC-4100', name: 'Ward A1 cleaning supplies', kind: 'operating', period: '2026-11', placeId: 'ward-a1', ownerRole: 'ward-nurse', plan: 12000, ...over }, role);
const budgetEvents = (core) => core.events({ type: budgets.BUDGET_EVENT_TYPES });

test('a pack\'s kinds of budget are checked when they are added, and joined when two modules share a kind', () => {
  const bad = (k, why) => assert.throws(() => budgets.budgetCatalogue([{ id: 'm', BUDGET_KINDS: [k] }], ROLE_IDS), why);
  bad({ kind: 'pocket-money', roles: ['coo'] }, /kind must be one of/);
  bad({ kind: 'operating', roles: [] }, /roles is required/);
  bad({ kind: 'operating', roles: ['made-up-role'] }, /unknown role/);
  bad({ kind: 'operating', roles: ['coo'], recordRoles: ['nobody'] }, /unknown role/);
  bad({ kind: 'operating', roles: ['coo'], holder: 'A Person' }, /not allowed/);
  const { kinds } = budgets.budgetCatalogue([PACK, { id: 'other', BUDGET_KINDS: [{ kind: 'operating', roles: ['facilities-manager'] }] }], ROLE_IDS);
  assert.deepEqual(kinds.get('operating').roles, ['ops-manager', 'coo', 'facilities-manager']);
  assert.deepEqual(kinds.get('operating').recordRoles, ['ops-manager', 'supply-manager', 'facilities-manager']);
  assert.deepEqual(kinds.get('capital').recordRoles, ['coo'], 'recordRoles default to the roles');
  assert.deepEqual(kinds.get('operating').modules, ['testbudgets', 'other']);
});

test('periods: a year, a quarter or a month, each with its first and last day', () => {
  assert.deepEqual(budgets.periodRange('2026'), { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(budgets.periodRange('2026-Q3'), { from: '2026-07-01', to: '2026-09-30' });
  assert.deepEqual(budgets.periodRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
  for (const bad of ['2026-13', '2026-Q5', '26', '2026-1', 'FY26', null]) assert.equal(budgets.periodRange(bad), null, String(bad));
});

test('commands are offered only when a module declares a kind of budget, and follow the command rules', () => {
  assert.deepEqual(budgetCommands([]), [], 'no kind, no commands');
  const declared = MODULE_PACKS.some((p) => (p.BUDGET_KINDS || []).length);
  const offered = listCommands().filter((c) => c.name.startsWith('ospeli_budget_')).map((c) => c.name);
  assert.deepEqual(offered, declared ? budgetCommands(MODULE_PACKS).map((c) => c.name) : []);
  for (const p of MODULE_PACKS) for (const c of p.COMMANDS || []) assert.ok(!c.name.startsWith('ospeli_budget_'), `${p.id} writes no budget command of its own`);
  assert.deepEqual(CMD_LIST.map((c) => c.name).sort(), ['ospeli_budget_close', 'ospeli_budget_commit', 'ospeli_budget_create', 'ospeli_budget_currency_set', 'ospeli_budget_get',
    'ospeli_budget_kpis', 'ospeli_budget_list', 'ospeli_budget_plan_set', 'ospeli_budget_settings', 'ospeli_budget_spend']);
  for (const c of CMD_LIST) {
    assert.equal(c.input.additionalProperties, false, `${c.name}: refuses fields it does not know`);
    assert.equal(c.approval, c.kind === 'write', `${c.name}: approval for writes only`);
    assert.ok(c.roles.length && c.roles.every((r) => ROLE_IDS.includes(r)));
    const unbounded = Object.entries(c.input.properties).filter(([, s]) => [].concat(s.type).includes('string') && !s.enum && !s.pattern && s.format !== 'date-time' && !(s.maxLength > 0));
    assert.deepEqual(unbounded.map(([k]) => k), [], `${c.name}: string inputs are bounded`);
    for (const [k, s] of Object.entries(c.input.properties)) {
      if ([].concat(s.type).includes('integer')) assert.ok(s.maximum != null && s.minimum != null, `${c.name}.${k}: amounts are bounded`);
      assert.ok(![].concat(s.type).includes('number'), `${c.name}.${k}: money is whole units, never a decimal`);
    }
    if (c.kind === 'write') {
      assert.equal(typeof c.precheck, 'function', `${c.name}: a write has a precheck`);
      assert.ok(c.wardOf, `${c.name}: every write says which ward it touches`);
    }
    if (c.input.properties.name) assert.equal(typeof c.check, 'function', `${c.name}: takes a name, so it is checked`);
  }
  assert.equal(CMDS.ospeli_budget_close.agents, false, 'closing a period: people only');
  assert.equal(CMDS.ospeli_budget_currency_set.agents, false, 'the currency: people only');
  assert.ok(CMDS.ospeli_budget_list.freeText && CMDS.ospeli_budget_get.freeText, 'reads that return names are marked freeText');
  assert.equal(CMDS.ospeli_budget_kpis.siteWide, true);
  for (const k of budgets.BUDGET_KPIS) for (const key of ['id', 'name', 'unit', 'definition', 'source']) assert.ok(typeof k[key] === 'string' && k[key].trim(), `${k.id}: ${key}`);
  assert.deepEqual(budgets.BUDGET_KPIS.map((k) => k.id), ['budget-variance', 'budget-available', 'budget-spent-share', 'budget-lines-over']);
  for (const k of budgets.BUDGET_KPIS) assert.match(k.source, /local definition/);
});

test('the currency is a site setting: set by a person before the first line, then fixed', async () => {
  const { core } = await site({ currency: null });
  assert.equal((await run(core, 'ospeli_budget_settings', {})).currency, null);
  await assert.rejects(create(core), (e) => code('conflict')(e) && /currency/.test(e.message), 'no line before the currency is set');
  await assert.rejects(run(core, 'ospeli_budget_currency_set', { currency: 'dollars' }, 'coo'), code('invalid-input'));
  await assert.rejects(run(core, 'ospeli_budget_currency_set', { currency: 'XTS' }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(CMDS.ospeli_budget_currency_set.precheck(core, { currency: 'XTS' }, { actor: agent('coo') }), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true);
  assert.equal((await run(core, 'ospeli_budget_currency_set', { currency: 'XTS' }, 'coo')).events.length, 1);
  assert.equal((await run(core, 'ospeli_budget_currency_set', { currency: 'XTS' }, 'coo')).events.length, 0, 'the same again writes nothing');
  await run(core, 'ospeli_budget_currency_set', { currency: 'XXX' }, 'coo'); // still no line: may change
  await create(core);
  await assert.rejects(run(core, 'ospeli_budget_currency_set', { currency: 'XTS' }, 'coo'), (e) => code('conflict')(e) && /fixed/.test(e.message), 'never changes under recorded amounts');
  const s = await run(core, 'ospeli_budget_settings', {});
  assert.equal(s.currency, 'XXX');
  assert.equal((await run(core, 'ospeli_budget_get', { budgetLineId: 'bud-00001' })).line.currency, 'XXX');
});

test('create, set the plan, commit, spend, close: one record from the event log, and the audit keeps ids, picks and amounts only', async () => {
  const { core, time } = await site();
  const a = await create(core);
  assert.deepEqual([a.status, a.budgetLineId, a.state, a.events.length], ['done', 'bud-00001', 'open', 1]);
  later(time, 1);
  await run(core, 'ospeli_budget_plan_set', { budgetLineId: 'bud-00001', plan: 15000, reason: 'Budget revised' }, 'coo');
  await run(core, 'ospeli_budget_commit', { budgetLineId: 'bud-00001', amount: 4000, ref: 'po-00101' }, 'supply-manager');
  await run(core, 'ospeli_budget_commit', { budgetLineId: 'bud-00001', amount: 2500, ref: 'po-00102' }, 'ward-nurse'); // the owner role records too
  // Paid: 3800 spent, and the order's 4000 cleared from committed in the same step.
  await run(core, 'ospeli_budget_spend', { budgetLineId: 'bud-00001', amount: 3800, ref: 'inv-00501', clearsCommitted: 4000 });
  // An order cut down: commitment released, with a reason.
  await run(core, 'ospeli_budget_commit', { budgetLineId: 'bud-00001', amount: -500, ref: 'po-00102', reason: 'Order reduced' });
  const got = (await run(core, 'ospeli_budget_get', { budgetLineId: 'bud-00001' }, 'coo')).line;
  assert.equal(got.name, 'Ward A1 cleaning supplies');
  assert.deepEqual([got.code, got.kind, got.period, got.periodFrom, got.periodTo, got.placeId, got.wardId, got.ownerRole, got.currency, got.status],
    ['CC-4100', 'operating', '2026-11', '2026-11-01', '2026-11-30', 'ward-a1', 'ward-a1', 'ward-nurse', 'XTS', 'open']);
  // 15000 plan; committed 4000 + 2500 - 4000 - 500 = 2000; spent 3800.
  assert.deepEqual([got.plan, got.committed, got.spent, got.variance, got.available, got.spentShare, got.over], [15000, 2000, 3800, 11200, 9200, 25, false]);
  assert.deepEqual(got.movements.map((m) => [m.type, m.amount, m.ref]), [['plan', 12000, null], ['plan', 15000, null], ['commit', 4000, 'po-00101'], ['commit', 2500, 'po-00102'],
    ['spend', 3800, 'inv-00501'], ['commit', -4000, 'inv-00501'], ['commit', -500, 'po-00102']]);
  // Closing: people only, not before the period's last day, then nothing moves.
  await assert.rejects(run(core, 'ospeli_budget_close', { budgetLineId: 'bud-00001' }, 'coo'), (e) => code('conflict')(e) && /2026-11-30/.test(e.message));
  await create(core, { period: '2026-10', plan: 9000 });
  await run(core, 'ospeli_budget_spend', { budgetLineId: 'bud-00002', amount: 9400, ref: 'inv-00502' });
  await assert.rejects(run(core, 'ospeli_budget_close', { budgetLineId: 'bud-00002' }, 'supply-manager'), code('forbidden'), 'recording is not closing');
  const closed = await run(core, 'ospeli_budget_close', { budgetLineId: 'bud-00002' }, 'coo');
  assert.equal(closed.state, 'closed');
  assert.equal((await run(core, 'ospeli_budget_close', { budgetLineId: 'bud-00002' }, 'coo')).events.length, 0, 'closing twice writes nothing');
  for (const [name, input] of [['ospeli_budget_spend', { amount: 10, ref: 'inv-00503' }], ['ospeli_budget_commit', { amount: 10, ref: 'po-00103' }], ['ospeli_budget_plan_set', { plan: 9500, reason: 'Budget revised' }]]) {
    await assert.rejects(run(core, name, { budgetLineId: 'bud-00002', ...input }), (e) => code('conflict')(e) && /closed/.test(e.message), name);
  }
  const oct = (await run(core, 'ospeli_budget_get', { budgetLineId: 'bud-00002' })).line;
  assert.deepEqual([oct.status, oct.variance, oct.available, oct.over, oct.spentShare], ['closed', -400, -400, true, 104]);
  // The audit trail: one entry per write, the name never in it.
  const audit = (await core.auditLog()).filter((x) => String(x.action).startsWith('budget.'));
  assert.deepEqual(audit.map((x) => x.action), ['budget.currency-set', 'budget.created', 'budget.plan-set', 'budget.committed', 'budget.committed', 'budget.spent', 'budget.committed',
    'budget.created', 'budget.spent', 'budget.closed']);
  for (const x of audit) assert.ok(!/cleaning supplies/i.test(JSON.stringify(x)), `${x.action}: the audit never keeps the name`);
  assert.deepEqual([audit[5].detail.amount, audit[5].detail.ref, audit[5].detail.clearsCommitted], [3800, 'inv-00501', 4000]);
  // The owner is a role, never a person.
  await assert.rejects(create(core, { ownerRole: 'Head of A1', period: '2026-12' }), code('invalid-input'));
});

test('refused: a name with a personal detail, unknown fields, decimals, bad periods, places and refs, money below zero, a repeat code', async () => {
  const { core } = await site();
  await assert.rejects(create(core, { name: 'Dr Mensah\'s ward budget' }), (e) => code('invalid-input')(e) && /names a person|personal/i.test(e.message));
  await assert.rejects(create(core, { name: 'Ask Mensah' }), (e) => code('invalid-input')(e) && e.detail?.confirm === 'notAName' && /never who/.test(e.message));
  await assert.rejects(create(core, { holder: 'someone' }), (e) => code('invalid-input')(e) && /holder is not allowed/.test(e.message));
  await assert.rejects(create(core, { plan: 120.5 }), code('invalid-input'), 'whole units only');
  await assert.rejects(create(core, { plan: -1 }), code('invalid-input'));
  await assert.rejects(create(core, { period: '2026-13' }), code('invalid-input'));
  await assert.rejects(create(core, { code: 'cleaning budget' }), code('invalid-input'));
  await assert.rejects(create(core, { placeId: 'ward-a1-bed-03' }), (e) => code('not-found')(e) && /cost centre/.test(e.message), 'a bed is not a cost centre');
  await assert.rejects(create(core, { placeId: 'nowhere-1' }), code('not-found'));
  await assert.rejects(create(core, { kind: 'capital' }, 'ops-manager'), code('forbidden'), 'only the COO opens capital lines here');
  await assert.rejects(create(core, { kind: 'project' }, 'coo'), (e) => code('invalid-input')(e) && /operating, capital/.test(e.message), 'project is not a kind on this site');
  assert.equal((await budgetEvents(core)).filter((e) => e.type === 'budget.created').length, 0, 'nothing was kept');
  await create(core);
  await assert.rejects(create(core, { name: 'Another name' }), (e) => code('conflict')(e) && e.detail?.existing === 'bud-00001', 'one line per code and period');
  assert.equal((await create(core, { period: '2026-12' })).budgetLineId, 'bud-00002', 'the same code in another period is another line');
  const line = { budgetLineId: 'bud-00001' };
  await assert.rejects(run(core, 'ospeli_budget_commit', { ...line, amount: 100, ref: 'Mr Smith order' }), code('invalid-input'), 'a ref is a prefix and digits, never words');
  await assert.rejects(run(core, 'ospeli_budget_commit', { ...line, amount: 0, ref: 'po-00001' }), code('invalid-input'));
  await assert.rejects(run(core, 'ospeli_budget_commit', { ...line, amount: -100, ref: 'po-00001' }), (e) => code('invalid-input')(e) && /reason/.test(e.message), 'a release needs a reason');
  await assert.rejects(run(core, 'ospeli_budget_commit', { ...line, amount: 100, ref: 'po-00001', reason: 'Order cancelled' }), code('invalid-input'), 'a reason only with a release');
  await assert.rejects(run(core, 'ospeli_budget_commit', { ...line, amount: -100, ref: 'po-00001', reason: 'Order cancelled' }), (e) => code('conflict')(e) && /below zero/.test(e.message));
  await assert.rejects(run(core, 'ospeli_budget_spend', { ...line, amount: -50, ref: 'inv-00001', reason: 'Refund or credit' }), (e) => code('conflict')(e) && /below zero/.test(e.message));
  await assert.rejects(run(core, 'ospeli_budget_spend', { ...line, amount: 50, ref: 'inv-00001', clearsCommitted: 10 }), (e) => code('conflict')(e) && /committed/.test(e.message));
  await assert.rejects(run(core, 'ospeli_budget_plan_set', { ...line, plan: 13000 }), code('invalid-input'), 'a new plan needs a reason');
  await assert.rejects(run(core, 'ospeli_budget_plan_set', { ...line, plan: 13000, reason: 'Because' }), code('invalid-input'));
  await assert.rejects(run(core, 'ospeli_budget_plan_set', { budgetLineId: 'bud-00099', plan: 13000, reason: 'Budget revised' }), code('not-found'));
  await assert.rejects(run(core, 'ospeli_budget_commit', { ...line, amount: 100, ref: 'po-00001' }, 'storekeeper'), code('forbidden'));
});

test('a double tap writes once: two creates at the same moment, the same spend sent twice', async () => {
  const { core } = await site();
  const both = await Promise.allSettled([create(core), create(core)]);
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.ok(code('conflict')(both.find((r) => r.status === 'rejected').reason));
  const spend = () => run(core, 'ospeli_budget_spend', { budgetLineId: 'bud-00001', amount: 700, ref: 'inv-00001' });
  const [s1, s2] = await Promise.all([spend(), spend()]);
  assert.equal(s1.events.length + s2.events.length, 1);
  // Another amount on the same invoice (a part payment) is another movement.
  assert.equal((await run(core, 'ospeli_budget_spend', { budgetLineId: 'bud-00001', amount: 300, ref: 'inv-00001' })).events.length, 1);
  assert.equal((await run(core, 'ospeli_budget_plan_set', { budgetLineId: 'bud-00001', plan: 12000, reason: 'Budget revised' })).events.length, 0, 'the same plan again changes nothing');
  assert.equal((await run(core, 'ospeli_budget_get', { budgetLineId: 'bud-00001' })).line.spent, 1000);
});

test('agents: may propose a line, a plan, a commitment and a spend; the currency and closing are people only', async () => {
  const { core } = await site();
  await create(core, { period: '2026-10' });
  const pre = (name, input) => CMDS[name].precheck(core, input, { actor: agent('ops-manager'), wards: new Set(['ward-a1']) });
  await pre('ospeli_budget_create', { code: 'CC-4200', name: 'Ward A1 linen', kind: 'operating', period: '2026-11', placeId: 'ward-a1', ownerRole: 'ward-nurse', plan: 5000 });
  await pre('ospeli_budget_plan_set', { budgetLineId: 'bud-00001', plan: 13000, reason: 'Budget revised' });
  await pre('ospeli_budget_commit', { budgetLineId: 'bud-00001', amount: 100, ref: 'po-00009' });
  await pre('ospeli_budget_spend', { budgetLineId: 'bud-00001', amount: 100, ref: 'inv-00009' });
  // A precheck writes nothing: proposals wait for a person.
  assert.equal((await budgetEvents(core)).filter((e) => e.type !== 'budget.currency-set').length, 1);
  await assert.rejects(pre('ospeli_budget_close', { budgetLineId: 'bud-00001' }), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true);
  await assert.rejects(CMDS.ospeli_budget_close.run(core, { budgetLineId: 'bud-00001' }, { actor: agent('coo') }), code('forbidden'));
  assert.equal((await budgetEvents(core)).filter((e) => e.type === 'budget.closed').length, 0);
  // A name with a personal detail never waits in the queue.
  await assert.rejects(pre('ospeli_budget_create', { code: 'CC-4300', name: 'Dr Mensah budget', kind: 'operating', period: '2026-11', placeId: 'ward-a1', ownerRole: 'ward-nurse', plan: 1 }), code('invalid-input'));
  // A snapshot keeps the state the agent saw, so Accept refuses if the line was closed since.
  assert.deepEqual(await CMDS.ospeli_budget_spend.snapshot(core, { budgetLineId: 'bud-00001', amount: 1, ref: 'inv-1' }), { seenState: 'open' });
  await run(core, 'ospeli_budget_close', { budgetLineId: 'bud-00001' }, 'coo');
  await assert.rejects(run(core, 'ospeli_budget_spend', { budgetLineId: 'bud-00001', amount: 1, ref: 'inv-00010', expectedState: 'open' }), code('conflict'));
});

test('wardOf on every write: a ward line names its ward, a department or site line is outside the wards', async () => {
  const { core } = await site();
  const wardOf = (name, input) => CMDS[name].wardOf(core, input);
  const base = { code: 'CC-1', name: 'x y z', kind: 'operating', period: '2026-11', ownerRole: 'ward-nurse', plan: 1 };
  assert.equal(await wardOf('ospeli_budget_create', { ...base, placeId: 'ward-b1' }), 'ward-b1');
  assert.equal(await wardOf('ospeli_budget_create', { ...base, placeId: 'dept-imaging' }), OUTSIDE_WARDS);
  await create(core, { placeId: 'ward-a2' });
  await create(core, { placeId: 'dept-imaging', code: 'CC-7700', name: 'Imaging film and contrast stock' });
  for (const c of CMD_LIST.filter((x) => x.kind === 'write' && !['ospeli_budget_create', 'ospeli_budget_currency_set'].includes(x.name))) {
    assert.equal(await c.wardOf(core, { budgetLineId: 'bud-00001' }), 'ward-a2', c.name);
    assert.equal(await c.wardOf(core, { budgetLineId: 'bud-00002' }), OUTSIDE_WARDS, c.name);
  }
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  assert.deepEqual(await wardOf('ospeli_budget_currency_set', { currency: 'XTS' }), wards, 'the currency is site-wide');
  assert.equal(await CMDS.ospeli_budget_get.wardOf(core, { budgetLineId: 'bud-00001' }), 'ward-a2');
});

test('reads: an agent sees only the lines on its wards, with what was left out counted; filters, limit and short', async () => {
  const { core } = await site();
  await create(core, { placeId: 'ward-a1', code: 'CC-4101' });
  await create(core, { placeId: 'ward-a1', code: 'CC-4102', name: 'Ward A1 linen', plan: 3000 });
  await create(core, { placeId: 'ward-b2', code: 'CC-4201', name: 'Ward B2 cleaning supplies' });
  await create(core, { placeId: 'dept-imaging', code: 'CC-7701', name: 'Imaging film' });
  await create(core, { placeId: 'site-main', code: 'CC-0001', name: 'Site generator fuel', kind: 'capital', period: '2026' }, 'coo');
  await run(core, 'ospeli_budget_spend', { budgetLineId: 'bud-00002', amount: 3500, ref: 'inv-00001' });
  const all = await run(core, 'ospeli_budget_list', {}, 'coo');
  assert.deepEqual([all.total, all.truncated, all.currency, all.counts.open, all.counts.over], [5, false, 'XTS', 5, 1]);
  assert.equal(all.omitted, undefined, 'a person\'s answer carries no omitted count');
  const mine = await agentRead(core, 'ospeli_budget_list', {}, ['ward-a1']);
  assert.deepEqual(mine.lines.map((l) => l.id), ['bud-00001', 'bud-00002']);
  assert.deepEqual([mine.total, mine.omitted], [2, 3]);
  assert.match(mine.note, /3 budget lines left out/);
  assert.deepEqual((await run(core, 'ospeli_budget_list', { over: true })).lines.map((l) => l.id), ['bud-00002']);
  assert.deepEqual((await run(core, 'ospeli_budget_list', { period: '2026' })).lines.map((l) => l.kind), ['capital']);
  assert.equal((await run(core, 'ospeli_budget_list', { kind: 'operating', placeId: 'ward-a1' })).total, 2);
  const cut = await run(core, 'ospeli_budget_list', { limit: 2, format: 'short' });
  assert.deepEqual([cut.lines.length, cut.total, cut.truncated], [2, 5, true]);
  assert.deepEqual(Object.keys(cut.lines[0]).sort(), ['available', 'code', 'committed', 'id', 'kind', 'name', 'over', 'period', 'placeId', 'plan', 'spent', 'status', 'variance']);
  await assert.rejects(run(core, 'ospeli_budget_list', { placeId: 'nowhere-1' }), code('not-found'));
});

test('variance: recomputed by hand from the raw event log, and matching the pure function, the command and the list', async () => {
  const { core } = await site();
  const at = (d, h = 12) => new Date(Date.parse(`${d}T00:00:00.000Z`) + (h + 4) * 3600e3).toISOString();
  const ev = (type, subject, t, data, role = 'ops-manager') => ({ type, subject, actorRole: role, at: t, data });
  const line = (id, codeId, period, plan, placeId = 'ward-a1', kind = 'operating') => ev('budget.created', id, at('2026-10-01'),
    { code: codeId, name: `Example line ${codeId}`, kind, period, placeId, ownerRole: 'ward-nurse', plan });
  const log = [
    line('bud-00001', 'CC-1001', '2026-10', 10000),
    ev('budget.committed', 'bud-00001', at('2026-10-02'), { amount: 3000, ref: 'po-00001' }),
    ev('budget.spent', 'bud-00001', at('2026-10-10'), { amount: 2900, ref: 'inv-00001', clearsCommitted: 3000 }),
    ev('budget.spent', 'bud-00001', at('2026-10-20'), { amount: 4100, ref: 'inv-00002' }),
    ev('budget.spent', 'bud-00001', at('2026-10-22'), { amount: -100, ref: 'inv-00002', reason: 'Refund or credit' }),
    ev('budget.closed', 'bud-00001', at('2026-11-02'), {}, 'coo'),
    ev('budget.spent', 'bud-00001', at('2026-11-03'), { amount: 999, ref: 'inv-00003' }), // after closing: ignored
    line('bud-00002', 'CC-1002', '2026-11', 5000),
    ev('budget.plan-set', 'bud-00002', at('2026-11-01'), { plan: 6000, reason: 'Budget revised' }),
    ev('budget.committed', 'bud-00002', at('2026-11-02'), { amount: 4500, ref: 'po-00002' }),
    ev('budget.spent', 'bud-00002', at('2026-11-03'), { amount: 2000, ref: 'inv-00004' }),
    line('bud-00003', 'CC-7001', '2026-11', 20000, 'dept-imaging'),
    ev('budget.spent', 'bud-00003', at('2026-11-04'), { amount: 21000, ref: 'inv-00005' }),
    ev('budget.committed', 'bud-00003', at('2026-11-04'), { amount: -50, ref: 'po-00003', reason: 'Order cancelled' }), // would go below zero: ignored
    line('bud-00004', 'CC-9001', '2026', 50000, 'dept-imaging', 'capital'),
    ev('budget.spent', 'bud-00004', at('2026-11-05'), { amount: 12.5, ref: 'inv-00006' }), // not whole units: ignored
  ];
  await core.appendEvents(log, 'system', 'hand-built budget history');
  const events = await budgetEvents(core);
  // By hand, from the list above:
  //   bud-00001 plan 10000, committed 3000-3000 = 0, spent 2900+4100-100 = 6900 (the 999 came after closing)
  //   bud-00002 plan 6000, committed 4500, spent 2000
  //   bud-00003 plan 20000, committed 0, spent 21000 (the release would go below zero)
  //   bud-00004 plan 50000, nothing spent (12.5 is not whole units)
  //   all: plan 86000, committed 4500, spent 29900; variance 86000-29900 = 56100; available 56100-4500 = 51600;
  //   spent share 29900/86000 = 34.8% -> 35; lines over (committed + spent > plan): bud-00002 (6500 > 6000), bud-00003.
  const expected = { 'budget-variance': 56100, 'budget-available': 51600, 'budget-spent-share': 35, 'budget-lines-over': 2 };
  // Recomputed straight from the raw log, without the derive function.
  const rows = new Map();
  for (const e of events) {
    const r = rows.get(e.subject);
    const d = e.data || {};
    if (e.type === 'budget.created') { rows.set(e.subject, { plan: d.plan, committed: 0, spent: 0, closed: false }); continue; }
    if (!r || r.closed) continue;
    if (e.type === 'budget.plan-set') r.plan = d.plan;
    if (e.type === 'budget.closed') r.closed = true;
    if (e.type === 'budget.committed' && Number.isInteger(d.amount) && r.committed + d.amount >= 0) r.committed += d.amount;
    if (e.type === 'budget.spent' && Number.isInteger(d.amount) && r.spent + d.amount >= 0) { r.spent += d.amount; r.committed -= d.clearsCommitted || 0; }
  }
  const sum = (k) => [...rows.values()].reduce((s, r) => s + r[k], 0);
  const byHand = {
    'budget-variance': sum('plan') - sum('spent'),
    'budget-available': sum('plan') - sum('committed') - sum('spent'),
    'budget-spent-share': Math.round((100 * sum('spent')) / sum('plan')),
    'budget-lines-over': [...rows.values()].filter((r) => r.committed + r.spent > r.plan).length,
  };
  assert.deepEqual(byHand, expected);
  const derived = budgets.deriveBudgets(events);
  assert.deepEqual(derived.all.map((l) => [l.id, l.plan, l.committed, l.spent, l.variance, l.available]),
    [['bud-00001', 10000, 0, 6900, 3100, 3100], ['bud-00002', 6000, 4500, 2000, 4000, -500], ['bud-00003', 20000, 0, 21000, -1000, -1000], ['bud-00004', 50000, 0, 0, 50000, 50000]]);
  const pure = budgets.budgetKpis(derived.all);
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((k) => [k, pure[k]])), expected);
  assert.deepEqual(pure.totals, { lines: 4, plan: 86000, committed: 4500, spent: 29900 });
  const out = await run(core, 'ospeli_budget_kpis', {}, 'coo');
  assert.equal(out.currency, 'XTS');
  assert.deepEqual(Object.fromEntries(out.kpis.map((k) => [k.id, k.value])), expected);
  for (const k of out.kpis) assert.ok(k.definition && k.source);
  // One period, one kind, one place.
  const nov = Object.fromEntries((await run(core, 'ospeli_budget_kpis', { period: '2026-11' }, 'coo')).kpis.map((k) => [k.id, k.value]));
  assert.deepEqual(nov, { 'budget-variance': 26000 - 23000, 'budget-available': 26000 - 4500 - 23000, 'budget-spent-share': 88, 'budget-lines-over': 2 });
  const cap = Object.fromEntries((await run(core, 'ospeli_budget_kpis', { kind: 'capital' }, 'coo')).kpis.map((k) => [k.id, k.value]));
  assert.deepEqual(cap, { 'budget-variance': 50000, 'budget-available': 50000, 'budget-spent-share': 0, 'budget-lines-over': 0 });
  // The list agrees, line by line.
  const list = await run(core, 'ospeli_budget_list', { status: 'all' }, 'coo');
  assert.deepEqual(list.lines.map((l) => [l.id, l.variance, l.available, l.over]).sort(), [['bud-00001', 3100, 3100, false], ['bud-00002', 4000, -500, true], ['bud-00003', -1000, -1000, true], ['bud-00004', 50000, 50000, false]]);
  // No plan at all: the share is null, not 0.
  assert.equal(budgets.budgetKpis([])['budget-spent-share'], null);
});

test('the reader ignores events that are not the right shape (an edited import)', () => {
  const t = '2026-11-01T12:00:00.000Z';
  const { all } = budgets.deriveBudgets([
    { type: 'budget.created', subject: 'bud-1', at: t, data: { code: 'CC-1', plan: 1 } },
    { type: 'budget.created', subject: 'bud-00001', at: t, actorRole: 'ops-manager', data: { code: 'CC-1', name: 'ok', kind: 'operating', period: 'next year', placeId: 'Office of Mr X', ownerRole: 'ward-nurse', plan: 'lots' } },
    { type: 'budget.plan-set', subject: 'bud-00001', at: t, data: { plan: -5 } },
    { type: 'budget.committed', subject: 'bud-00001', at: t, data: { amount: '100' } },
    { type: 'budget.created', subject: 'bud-00001', at: t, data: { code: 'CC-2', plan: 9 } },
  ]);
  assert.equal(all.length, 1);
  assert.deepEqual([all[0].code, all[0].period, all[0].placeId, all[0].plan, all[0].committed], ['CC-1', null, null, 0, 0]);
  assert.equal(budgets.nextBudgetLineId([{ type: 'budget.created', subject: 'bud-00041' }]), 'bud-00042');
  assert.equal(budgets.deriveCurrency([{ type: 'budget.currency-set', data: { currency: 'xts' } }, { type: 'budget.currency-set', data: { currency: 'XTS' } }]), 'XTS');
});
