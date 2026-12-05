// Cases ported from the other build of the budget line (branch core/budget, ospeli/ospeli#275,
// commit 2875999, tests/unit/core-budgets.test.mjs there) that this build (core/budget-b, #280)
// did not test. Each test names the case it comes from. The other build's object had a code, a
// name and a period per line; here a line is a cost centre, a category and a financial year, so
// each case is written in this build's terms with the same thing checked.
// Synthetic data only: every amount and id below is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, listCommands, commandByName, CommandError } from '../../web/app/core/commands.js';
import { OUTSIDE_WARDS } from '../../web/app/core/kit.js';
import { ROLES } from '../../web/app/core/model.js';
import * as B from '../../web/app/core/budgets.js';

const END = '2026-11-06T18:00:00.000Z'; // the example site is UTC-4: financial month 11 of 2026
const ROLE_IDS = ROLES.map((r) => r.id);
const FIN = 'finance-officer';
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'budget-agent') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const MED = 'bl-2026-supplies-dept-medicine';
const A2 = 'bl-2026-supplies-ward-a2';
const OLD = 'bl-2025-supplies-dept-medicine'; // a financial year that has ended

async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END, modules: false });
  const run = (name, input, who = FIN) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run };
}
const budgetEvents = async (core) => (await core.events()).filter((e) => e.type.startsWith('budget.'));
const BUDGET_NAMES = () => listCommands().filter((c) => c.name.startsWith('ospeli_budgets_')).map((c) => commandByName(c.name));

test('ported (catalogue joined): two modules on one category share it, roles joined, modules in order', () => {
  const p1 = { id: 'stores', BUDGET_CATEGORIES: { supplies: { roles: { read: ['storekeeper'], spend: ['supply-manager'], commit: ['supply-manager'] } } } };
  const p2 = { id: 'facilities', BUDGET_CATEGORIES: { supplies: { roles: { read: [], spend: ['facilities-manager'], commit: [] } } } };
  const { categories } = B.budgetCatalogue([p1, p2], ROLE_IDS);
  assert.deepEqual(categories.supplies.modules, ['stores', 'facilities']);
  for (const r of ['supply-manager', 'facilities-manager', FIN]) assert.ok(categories.supplies.roles.spend.includes(r), r);
  assert.ok(!categories.supplies.roles.commit.includes('facilities-manager'));
  assert.ok(categories.supplies.roles.read.includes('facilities-manager'), 'who records spend reads the line');
  // A person's name is not a field a pack may give (the other build's "holder").
  assert.throws(() => B.budgetCatalogue([{ id: 'm', BUDGET_CATEGORIES: { supplies: { roles: p1.BUDGET_CATEGORIES.supplies.roles, holder: 'A Person' } } }], ROLE_IDS), /unknown field/);
  assert.throws(() => B.budgetCatalogue([p1, p1], ROLE_IDS), /listed twice/);
});

test('ported (periods): month lengths, a leap year, and a year that starts in April', () => {
  assert.equal(B.daysIn(2028, 2), 29, 'February 2028');
  assert.equal(B.daysIn(2026, 2), 28);
  assert.equal(B.daysIn(2026, 11), 30);
  assert.equal(B.calendarMonth(2026, 12, 4), '2027-03', 'the last month of a year from April is March of the next');
  assert.equal(B.daysIn(2027, 11, 4), 29, 'month 11 of the year from April 2027 is February 2028');
  for (const [y, m] of [[2026, 13], [2026, 0], [26, 1], [2026, 1.5], ['2026', 1]]) assert.equal(B.validYear(y) && B.validMonth(m), false, `${y}-${m}`);
});

test('ported (command rules): strings and integers bounded, money never a decimal, every write has a precheck and names its wards, KPIs written out', () => {
  const cmds = BUDGET_NAMES();
  assert.ok(cmds.length >= 9);
  for (const c of cmds) {
    for (const [k, s] of Object.entries(c.input.properties)) {
      const t = [].concat(s.type);
      if (t.includes('string')) assert.ok(s.enum || (s.pattern && s.maxLength > 0), `${c.name}.${k}: strings are bounded`);
      if (t.includes('integer')) assert.ok(s.minimum != null && s.maximum != null, `${c.name}.${k}: integers are bounded`);
      assert.ok(!t.includes('number'), `${c.name}.${k}: money is whole units, never a decimal`);
    }
    if (c.kind === 'write') {
      assert.equal(typeof c.precheck, 'function', `${c.name}: a write has a precheck`);
      assert.equal(typeof c.wardOf, 'function', `${c.name}: every write says which ward it touches`);
    }
  }
  assert.equal(commandByName('ospeli_budgets_kpis').siteWide, true);
  for (const k of B.BUDGET_KPIS) for (const key of ['id', 'name', 'unit', 'definition', 'source']) assert.ok(typeof k[key] === 'string' && k[key].trim(), `${k.id}: ${key}`);
  assert.equal(new Set(B.BUDGET_KPIS.map((k) => k.id)).size, B.BUDGET_KPIS.length);
});

test('ported (currency, agent): an agent\'s precheck and run of the currency are refused as people only; the same again writes nothing', async () => {
  const { core, run } = await site();
  const cmd = commandByName('ospeli_budgets_settings_set');
  const input = { currency: 'XTS', yearStartMonth: 1 };
  await assert.rejects(cmd.precheck(core, input, { actor: agent(FIN) }), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true);
  await assert.rejects(cmd.run(core, input, { actor: agent(FIN) }), code('forbidden'));
  assert.equal((await budgetEvents(core)).length, 0);
  await run('ospeli_budgets_settings_set', input);
  await assert.rejects(run('ospeli_budgets_settings_set', input));
  assert.equal((await budgetEvents(core)).length, 1, 'the same again writes nothing');
});

test('ported (close): not before the year\'s last day, a recording role cannot close, closing twice writes nothing, then nothing moves', async () => {
  const { core, run } = await site();
  const pack = { costCentreId: 'dept-medicine', category: 'supplies' };
  await run('ospeli_budgets_set', { ...pack, year: 2026, split: 'even', total: 12000 });
  await assert.rejects(run('ospeli_budgets_close', { lineId: MED }), (e) => code('conflict')(e) && /2026-12-31/.test(e.message), 'the year runs to 31 December');
  await run('ospeli_budgets_set', { ...pack, year: 2025, split: 'even', total: 9000 });
  const c = await run('ospeli_budgets_commitment_record', { lineId: OLD, month: 12, amount: 400 });
  await run('ospeli_budgets_actual_record', { entries: [{ lineId: OLD, month: 12, amount: 9500 }], source: 'entered' });
  await assert.rejects(run('ospeli_budgets_close', { lineId: OLD }, 'coo'), code('forbidden'), 'reading is not closing');
  const closed = await run('ospeli_budgets_close', { lineId: OLD });
  assert.equal(closed.status, 'done');
  await assert.rejects(run('ospeli_budgets_close', { lineId: OLD }), code('conflict'));
  assert.equal((await budgetEvents(core)).filter((e) => e.type === 'budget.line-closed').length, 1, 'closing twice writes once');
  for (const [name, input] of [
    ['ospeli_budgets_actual_record', { entries: [{ lineId: OLD, month: 12, amount: 10 }], source: 'entered' }],
    ['ospeli_budgets_commitment_record', { lineId: OLD, month: 12, amount: 10 }],
    ['ospeli_budgets_commitment_release', { commitmentId: c.entryId, reason: 'Cancelled' }],
    ['ospeli_budgets_correct', { entryId: c.entryId, reason: 'Other' }],
    ['ospeli_budgets_set', { ...pack, year: 2025, split: 'even', total: 9500, expectedRevision: 1 }],
  ]) await assert.rejects(run(name, input), (e) => code('conflict')(e) && /closed/.test(e.message), name);
  const row = (await run('ospeli_budgets_list', { year: 2025, format: 'detailed' })).lines.find((l) => l.lineId === OLD);
  assert.deepEqual([row.closed, row.ytd.variance, row.overBudget], [true, -500, true]);
  // The audit: one entry per write, in order.
  const audit = (await core.auditLog()).filter((x) => String(x.action).startsWith('budget.')).map((x) => x.action);
  assert.deepEqual(audit, ['budget.set', 'budget.set', 'budget.commitment-recorded', 'budget.actual-recorded', 'budget.line-closed']);
});

test('ported (refusals): a ref is an id, never words; amount 0; a role that does not record; nothing kept', async () => {
  const { core, run } = await site();
  await assert.rejects(run('ospeli_budgets_commitment_record', { lineId: MED, month: 11, amount: 100, ref: { module: 'stores', id: 'Mr Smith order' } }), code('invalid-input'));
  await assert.rejects(run('ospeli_budgets_commitment_record', { lineId: MED, month: 11, amount: 0 }), code('invalid-input'));
  await assert.rejects(run('ospeli_budgets_commitment_record', { lineId: MED, month: 11, amount: 100 }, 'storekeeper'), code('forbidden'));
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'nowhere-1', category: 'supplies', year: 2026, split: 'even', total: 1 }), code('not-found'));
  await assert.rejects(run('ospeli_budgets_list', { costCentreId: 'nowhere-1' }), code('not-found'));
  assert.equal((await budgetEvents(core)).length, 0, 'nothing was kept');
});

test('ported (double tap): two first budgets at once save one; another amount at once is another entry', async () => {
  const { core, run } = await site();
  const set = () => run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 12000 });
  const both = await Promise.allSettled([set(), set()]);
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.ok(code('conflict')(both.find((r) => r.status === 'rejected').reason));
  await run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: 700 }], source: 'entered' });
  // A part payment on the same line and month, of another amount, is another entry.
  await run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: 300 }], source: 'entered' });
  assert.equal(B.deriveBudgets(await budgetEvents(core)).lines.get(MED).actual[10], 1000);
});

test('ported (agents): a precheck writes nothing; people-only writes refused by precheck and by run; Accept refuses after the line is closed', async () => {
  const { core, run } = await site();
  await run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2025, split: 'even', total: 1200 });
  const bot = agent(FIN);
  const pre = (name, input) => commandByName(name).precheck(core, input, { actor: bot, wards: null });
  await pre('ospeli_budgets_actual_record', { entries: [{ lineId: OLD, month: 3, amount: 5 }], source: 'sheet' });
  assert.equal((await budgetEvents(core)).length, 1, 'a precheck writes nothing');
  for (const [name, input] of [
    ['ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 1 }],
    ['ospeli_budgets_commitment_record', { lineId: OLD, month: 3, amount: 5 }],
    ['ospeli_budgets_close', { lineId: OLD }],
  ]) {
    await assert.rejects(pre(name, input), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true, `${name} precheck`);
    await assert.rejects(commandByName(name).run(core, input, { actor: bot }), code('forbidden'), `${name} run`);
  }
  assert.equal((await budgetEvents(core)).length, 1);
  // A sheet entry proposed for a line, accepted after the line was closed: refused, nothing saved.
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'].map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'sheet-agent', role: FIN, wards: ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'], days: 30 }, 'coo');
  const p = await run('ospeli_budgets_actual_record', { entries: [{ lineId: OLD, month: 3, amount: 5 }], source: 'sheet' }, agent(FIN, 'sheet-agent'));
  assert.equal(p.status, 'proposed');
  await run('ospeli_budgets_close', { lineId: OLD });
  const yes = await run('ospeli_proposals_accept', { id: p.proposal.id }).catch((e) => e);
  assert.notEqual(yes.status, 'accepted');
  assert.equal((await budgetEvents(core)).filter((e) => e.type === 'budget.actual-recorded').length, 0);
});

test('ported (wardOf on every write): a ward line names its ward, a department is outside the wards, the settings are site-wide', async () => {
  const { core, run } = await site();
  await run('ospeli_budgets_set', { costCentreId: 'ward-a2', category: 'supplies', year: 2026, split: 'even', total: 1200 });
  await run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 1200 });
  const ca = await run('ospeli_budgets_commitment_record', { lineId: A2, month: 11, amount: 5 });
  const cm = await run('ospeli_budgets_commitment_record', { lineId: MED, month: 11, amount: 5 });
  const w = async (name, input) => [].concat(await commandByName(name).wardOf(core, input));
  assert.deepEqual(await w('ospeli_budgets_set', { costCentreId: 'ward-a2', category: 'supplies', year: 2026, split: 'even', total: 1 }), ['ward-a2']);
  assert.deepEqual(await w('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 1 }), [OUTSIDE_WARDS]);
  for (const name of ['ospeli_budgets_commitment_record', 'ospeli_budgets_close']) {
    assert.deepEqual(await w(name, { lineId: A2, month: 11, amount: 1 }), ['ward-a2'], name);
    assert.deepEqual(await w(name, { lineId: MED, month: 11, amount: 1 }), [OUTSIDE_WARDS], name);
  }
  for (const [name, key] of [['ospeli_budgets_commitment_release', 'commitmentId'], ['ospeli_budgets_correct', 'entryId']]) {
    assert.deepEqual(await w(name, { [key]: ca.entryId }), ['ward-a2'], name);
    assert.deepEqual(await w(name, { [key]: cm.entryId }), [OUTSIDE_WARDS], name);
  }
  const wards = (await core.listEntities('ward')).map((x) => x.id);
  assert.deepEqual(await w('ospeli_budgets_settings_set', { currency: 'XTS', yearStartMonth: 1 }), wards, 'the currency is site-wide');
});

test('ported (reads): a person\'s answer has no omitted count; the short row has exactly its keys', async () => {
  const { run } = await site();
  await run('ospeli_budgets_set', { costCentreId: 'ward-a2', category: 'supplies', year: 2026, split: 'even', total: 1200 });
  const all = await run('ospeli_budgets_list', {}, 'coo');
  assert.equal(all.omitted, undefined);
  assert.equal(all.note, undefined);
  const short = await run('ospeli_budgets_list', { format: 'short' });
  assert.deepEqual(Object.keys(short.lines[0]).sort(), ['available', 'category', 'categoryName', 'committedOpen', 'costCentreId', 'costCentreName', 'lineId', 'month', 'overBudget', 'year', 'ytd']);
});

test('ported (by hand): a raw log with an entry after closing, a release below zero and a decimal, recomputed without budgets.js', async () => {
  const { core, run } = await site();
  const at = (d) => `${d}T16:00:00.000Z`;
  const ev = (type, subject, t, data) => ({ type, subject, actorRole: FIN, at: at(t), data });
  const d = (cc, year, extra) => ({ lineId: B.lineIdOf(cc, 'supplies', year), costCentreId: cc, category: 'supplies', year, currency: 'XXX', ...extra });
  const months = (n) => Array(12).fill(n);
  const log = [
    ev('budget.set', OLD, '2025-01-02', { costCentreId: 'dept-medicine', category: 'supplies', year: 2025, months: months(1000), currency: 'XXX' }),
    ev('budget.commitment-recorded', 'be-00001', '2025-02-01', d('dept-medicine', 2025, { month: 2, amount: 3000 })),
    ev('budget.commitment-released', 'be-00002', '2025-03-01', { commitmentId: 'be-00001', amount: 3000, currency: 'XXX', reason: 'Spent: the actual is recorded' }),
    ev('budget.actual-recorded', 'be-00003', '2025-03-01', d('dept-medicine', 2025, { month: 3, amount: 2900, source: 'entered' })),
    ev('budget.actual-recorded', 'be-00004', '2025-12-20', d('dept-medicine', 2025, { month: 12, amount: 4100, source: 'entered' })),
    ev('budget.line-closed', OLD, '2026-01-05', { costCentreId: 'dept-medicine', category: 'supplies', year: 2025 }),
    ev('budget.actual-recorded', 'be-00005', '2026-01-06', d('dept-medicine', 2025, { month: 12, amount: 999, source: 'entered' })), // after closing: left out
    ev('budget.set', MED, '2026-01-02', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, months: months(500), currency: 'XXX' }),
    ev('budget.commitment-recorded', 'be-00006', '2026-11-02', d('dept-medicine', 2026, { month: 11, amount: 4500 })),
    ev('budget.commitment-released', 'be-00007', '2026-11-03', { commitmentId: 'be-00006', amount: 4501, currency: 'XXX', reason: 'Cancelled' }), // below zero: left out
    ev('budget.actual-recorded', 'be-00008', '2026-11-04', d('dept-medicine', 2026, { month: 11, amount: 12.5, source: 'entered' })), // not whole: left out
    ev('budget.actual-recorded', 'be-00009', '2026-11-04', d('dept-medicine', 2026, { month: 11, amount: 6000, source: 'entered' })),
  ];
  await core.appendEvents(log, 'system', 'hand-built budget history');
  // By hand: 2025 budget 12000, actual 2900 + 4100 = 7000 (the 999 came after closing), committed 0.
  //          2026 budget 6000, actual to month 11: 6000; committed 4500 (the release would go below zero).
  const derived = B.deriveBudgets(await budgetEvents(core));
  assert.equal(derived.problems, 3);
  const old = derived.lines.get(OLD); const now = derived.lines.get(MED);
  assert.deepEqual([old.actualTotal, B.openCommitments(old), old.closed], [7000, 0, true]);
  assert.deepEqual([now.actualTotal, B.openCommitments(now)], [6000, 4500]);
  const k = Object.fromEntries((await run('ospeli_budgets_kpis', { year: 2025, month: 12 }, 'coo')).kpis.map((x) => [x.id, x.value]));
  assert.deepEqual([k['budget-variance-ytd'].budget, k['budget-variance-ytd'].actual, k['budget-variance-ytd'].variance], [12000, 7000, 5000]);
  const k26 = Object.fromEntries((await run('ospeli_budgets_kpis', { year: 2026, month: 11 }, 'coo')).kpis.map((x) => [x.id, x.value]));
  assert.deepEqual([k26['budget-variance-ytd'].variance, k26['budget-committed-not-spent'].value, k26['budget-lines-over'].value], [5500 - 6000, 4500, 1]);
  const row = (await run('ospeli_budgets_list', { year: 2026 })).lines.find((l) => l.lineId === MED);
  assert.equal(row.available, 6000 - 6000 - 4500, 'available: the year\'s budget minus spend minus open commitments');
  // No budget at all: the per cent is null, not 0.
  assert.equal(B.budgetKpis(B.deriveBudgets([]), { year: 2026, month: 1 })['budget-variance-ytd'].variancePct, null);
});

test('ported (shapes): the reader leaves out what does not fit, and the next id follows the highest', () => {
  assert.equal(B.nextEntryId([{ type: 'budget.actual-recorded', subject: 'be-00041' }]), 'be-00042');
  const d = B.deriveBudgets([
    { type: 'budget.settings-set', subject: B.SETTINGS_SUBJECT, at: END, data: { currency: 'xts', yearStartMonth: 1 } },
    { type: 'budget.settings-set', subject: B.SETTINGS_SUBJECT, at: END, data: { currency: 'XTS', yearStartMonth: 1 } },
    { type: 'budget.set', subject: 'bl-2026-supplies-Office of Mr X', at: END, data: { costCentreId: 'Office of Mr X', category: 'supplies', year: 2026, months: Array(12).fill(1), currency: 'XTS' } },
    { type: 'budget.set', subject: MED, at: END, data: { costCentreId: 'dept-medicine', category: 'supplies', year: 'next year', months: Array(12).fill(1), currency: 'XTS' } },
    { type: 'budget.commitment-recorded', subject: 'be-00001', at: END, data: { lineId: MED, costCentreId: 'dept-medicine', category: 'supplies', year: 2026, month: 1, amount: '100', currency: 'XTS' } },
  ]);
  assert.equal(d.settings.currency, 'XTS');
  assert.equal(d.lines.size, 0);
  assert.equal(d.problems, 4);
});
