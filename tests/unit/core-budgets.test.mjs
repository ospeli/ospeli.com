// The shared budget line (core/budgets.js, core/budget-commands.js): a cost centre, a category from
// the pick list and a financial year, with a budget per month and the spend recorded against it.
// Built 4 Dec 2026 (swarm lane B). Synthetic data only: every amount here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { generateHospital } from '../../web/app/core/generator.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, listCommands, commandByName, CommandError } from '../../web/app/core/commands.js';
import { ROLES } from '../../web/app/core/model.js';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import * as B from '../../web/app/core/budgets.js';
import { budgetCommands } from '../../web/app/core/budget-commands.js';

const END = '2026-11-06T18:00:00.000Z'; // the example site is UTC-4: financial month 11 of 2026
const ROLE_IDS = ROLES.map((r) => r.id);
const FIN = 'finance-officer';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const MED = 'bl-2026-supplies-dept-medicine';
const A1 = 'bl-2026-supplies-ward-a1';

async function site({ modules = false } = {}) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END, modules });
  const run = (name, input, who = FIN) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, skip: (ms) => { t += ms; } };
}
async function agentsOn(run, wards, role = FIN, name = 'sheet-bot') {
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'].map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name, role, wards, days: 30 }, 'coo');
  return { type: 'agent', agent: name, role };
}
const budgetEvents = async (core) => (await core.events()).filter((e) => e.type.startsWith('budget.'));

test('the pick list, the finance role and the commands are registered the way the other shared objects are', () => {
  assert.deepEqual(B.CATEGORIES.map((c) => c.id), ['staff-pay', 'extra-staff-cover', 'supplies', 'medicines', 'equipment-repairs', 'utilities', 'services-contracts', 'other']);
  assert.ok(ROLE_IDS.includes(FIN), 'a finance role exists');
  const names = listCommands().filter((c) => c.name.startsWith('ospeli_budgets_')).map((c) => c.name);
  assert.deepEqual(names, budgetCommands(MODULE_PACKS).map((c) => c.name));
  for (const n of names) {
    const c = commandByName(n);
    assert.equal(c.input.additionalProperties, false, `${n} refuses unknown fields`);
    assert.equal(c.approval, c.kind === 'write');
    if (c.kind === 'write') assert.equal(typeof c.precheck, 'function', `${n} has a precheck`);
    // No string a caller sends is free text.
    const typed = Object.entries(c.input.properties).filter(([, s]) => s.type === 'string' && !s.enum && !s.pattern);
    assert.deepEqual(typed.map(([k]) => k), [], `${n}: no typed text`);
  }
  // People only: everything but reads and actual spend imported from a sheet. A witness command
  // (#227, the registry flag) is people only by that flag instead of agents: false.
  assert.deepEqual(names.filter((n) => commandByName(n).kind === 'write' && commandByName(n).agents !== false && commandByName(n).witness !== true), ['ospeli_budgets_actual_record']);
  for (const n of ['ospeli_budgets_set', 'ospeli_budgets_settings_set', 'ospeli_budgets_correct']) assert.deepEqual(commandByName(n).roles, [FIN], `${n} is for the finance role`);
  // The agent-proposable write names the wards it touches.
  assert.equal(typeof commandByName('ospeli_budgets_actual_record').wardOf, 'function');
  // No module claims the core's names.
  for (const p of MODULE_PACKS) {
    assert.notEqual(p.PREFIX, 'ospeli_budgets_');
    assert.notEqual(p.EVENT_PREFIX, 'budget.');
    for (const c of p.COMMANDS || []) assert.ok(!c.name.startsWith('ospeli_budgets_'));
  }
  B.budgetCatalogue(MODULE_PACKS, ROLE_IDS); // the modules' BUDGET_CATEGORIES (if any) pass
});

test('a pack opts in with BUDGET_CATEGORIES: only for a category on the list, with real roles; it gets those roles on the commands', () => {
  const bad = (cats, why) => assert.throws(() => B.budgetCatalogue([{ id: 'm', BUDGET_CATEGORIES: cats }], ROLE_IDS), why);
  const roles = { read: ['storekeeper'], spend: ['supply-manager'], commit: ['supply-manager'] };
  bad({ catering: { roles } }, /not on the list/);
  bad({ supplies: { roles: { ...roles, approve: [] } } }, /unknown verb/);
  bad({ supplies: { roles: { read: [], spend: [] } } }, /roles.commit is required/);
  bad({ supplies: { roles: { ...roles, spend: ['made-up'] } } }, /unknown role/);
  bad({ supplies: { roles, label: 'x' } }, /unknown field/);
  const pack = { id: 'm', BUDGET_CATEGORIES: { supplies: { roles } } };
  const { categories } = B.budgetCatalogue([pack], ROLE_IDS);
  assert.ok(categories.supplies.roles.spend.includes('supply-manager'));
  assert.ok(categories.supplies.roles.read.includes('supply-manager'), 'who records spend reads the line');
  assert.ok(!categories.medicines.roles.spend.includes('supply-manager'));
  const cmds = Object.fromEntries(budgetCommands([pack]).map((c) => [c.name, c]));
  assert.ok(cmds.ospeli_budgets_actual_record.roles.includes('supply-manager'));
  assert.deepEqual(cmds.ospeli_budgets_set.roles, [FIN], 'a module never gets to set a budget');
});

test('integer arithmetic: an even split always adds up, and per cents round half away from zero', () => {
  assert.deepEqual(B.splitEven(100), [9, 9, 9, 9, 8, 8, 8, 8, 8, 8, 8, 8]);
  assert.deepEqual(B.splitEven(11), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0]);
  for (const n of [0, 1, 12, 1234567, 12 * B.MAX_AMOUNT - 1]) assert.equal(B.splitEven(n).reduce((s, x) => s + x, 0), n);
  assert.throws(() => B.splitEven(10.5));
  assert.equal(B.pctOneDecimal(1, 8), 12.5);
  assert.equal(B.pctOneDecimal(-1, 8), -12.5);
  assert.equal(B.pctOneDecimal(1, 3), 33.3);
  assert.equal(B.pctOneDecimal(2, 3), 66.7);
  assert.equal(B.pctOneDecimal(-2, 3), -66.7);
  assert.equal(B.pctOneDecimal(1, 2000), 0.1); // 0.05 rounds up
  assert.equal(B.pctOneDecimal(1, 2001), 0);
  assert.equal(B.pctOneDecimal(5, 0), null);
  assert.equal(B.pctOneDecimal(12 * B.MAX_AMOUNT, 7), 171428571428571.4, 'huge numbers do not lose the rounding in floating point');
  assert.throws(() => B.pctOneDecimal(0.5, 3));
  // Over by more than 5 per cent, exactly at the edge.
  assert.equal(B.overBy(1000, 1050, 5), false);
  assert.equal(B.overBy(1000, 1051, 5), true);
  assert.equal(B.overBy(0, 1, 5), true, 'no budget and some spend is over');
  assert.equal(B.overBy(0, 0, 5), false);
  // Periods: the site's own time and the year start.
  assert.deepEqual(B.periodOf('2026-11-01T02:00:00Z', { offsetMinutes: -240 }), { year: 2026, month: 10 }, 'still 31 October on the site');
  assert.deepEqual(B.periodOf('2027-02-10T12:00:00Z', { yearStartMonth: 4 }), { year: 2026, month: 11 });
  assert.equal(B.calendarMonth(2026, 10, 4), '2027-01');
});

test('setting a budget: even or given, people only, a finance role, and a change needs the revision last seen', async () => {
  const { core, run } = await site();
  const even = await run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 1200005 });
  assert.equal(even.lineId, MED);
  assert.equal(even.revision, 1);
  assert.deepEqual(even.months, [100001, 100001, 100001, 100001, 100001, 100000, 100000, 100000, 100000, 100000, 100000, 100000]);
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 1 }), code('conflict'), 'a set budget changes only with expectedRevision');
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 1, expectedRevision: 0 }), code('conflict'));
  const given = [0, 0, 0, 100, 100, 100, 100, 100, 100, 100, 100, 100];
  const two = await run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'given', months: given, total: 900, expectedRevision: 1 });
  assert.equal(two.revision, 2);
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'given', months: given, expectedRevision: 2 }), code('conflict'), 'the same budget again changes nothing');
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'given', months: given, total: 901, expectedRevision: 2 }), code('invalid-input'));
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2026, split: 'given', months: [1, 2, 3] }), code('invalid-input'), 'twelve months');
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2026, split: 'even', total: 10, months: given }), code('invalid-input'));
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'ward-a1-bed-01', category: 'supplies', year: 2026, split: 'even', total: 10 }), code('not-found'), 'a bed is not a cost centre');
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'dept-surgery', category: 'supplies', year: 2026, split: 'even', total: 10 }, 'coo'), code('forbidden'), 'the COO reads, finance sets');
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'dept-surgery', category: 'supplies', year: 2026, split: 'even', total: 10 }, 'supply-manager'), code('forbidden'));
  const line = B.deriveBudgets(await budgetEvents(core)).lines.get(MED);
  assert.deepEqual(line.months, given);
  assert.equal((await budgetEvents(core)).filter((e) => e.type === 'budget.set').length, 2, 'both budgets stay in the log');
});

test('huge, negative and non-integer amounts are refused everywhere, and unknown fields too', async () => {
  const { core, run } = await site();
  const set = (over) => run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', ...over });
  for (const total of [-1, 10.5, 12 * B.MAX_AMOUNT + 1, 1e300, '100', null]) await assert.rejects(set({ total }), code('invalid-input'), `total ${total}`);
  for (const m of [-1, 0.01, B.MAX_AMOUNT + 1]) await assert.rejects(set({ split: 'given', months: [m, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }), code('invalid-input'), `month ${m}`);
  await assert.rejects(set({ total: 10, year: 1999 }), code('invalid-input'));
  await assert.rejects(set({ total: 10, note: 'from the meeting' }), code('invalid-input'), 'no field takes typed text');
  const rec = (amount) => run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 3, amount }], source: 'entered' });
  for (const amount of [0, -500, 99.99, B.MAX_AMOUNT + 1, Number.MAX_SAFE_INTEGER, '12']) await assert.rejects(rec(amount), code('invalid-input'), `amount ${amount}`);
  await assert.rejects(run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 13, amount: 5 }], source: 'entered' }), code('invalid-input'));
  await assert.rejects(run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 1, amount: 5, staffId: 'emp-001' }], source: 'entered' }), code('invalid-input'), 'no staff id');
  await assert.rejects(run('ospeli_budgets_actual_record', { entries: [], source: 'entered' }), code('invalid-input'));
  await assert.rejects(run('ospeli_budgets_commitment_record', { lineId: MED, month: 1, amount: -1 }), code('invalid-input'));
  await assert.rejects(run('ospeli_budgets_list', { overPct: -1 }), code('invalid-input'));
  assert.equal((await budgetEvents(core)).length, 0, 'nothing was saved');
  // A line's total spend is capped too, so every sum stays exact.
  await run('ospeli_budgets_actual_record', { entries: Array.from({ length: 100 }, (_, i) => ({ lineId: MED, month: (i % 12) + 1, amount: B.MAX_AMOUNT })), source: 'sheet', again: true });
  assert.equal(B.deriveBudgets(await budgetEvents(core)).lines.get(MED).actualTotal, 100 * B.MAX_AMOUNT);
  // The derivation refuses a stored amount out of range just the same (an edited import).
  const forged = [{ type: 'budget.actual-recorded', subject: 'be-09999', actorRole: FIN, at: END, seq: 1, data: { lineId: A1, costCentreId: 'ward-a1', category: 'supplies', year: 2026, month: 1, amount: 2.5, currency: 'XXX', source: 'entered' } }];
  const d = B.deriveBudgets(forged);
  assert.equal(d.problems, 1);
  assert.equal(d.entries.size, 0);
});

test('the currency is fixed per site: XXX until set, set once, and only before any amount', async () => {
  const { core, run } = await site();
  assert.equal((await run('ospeli_budgets_categories', {})).settings.currency, 'XXX');
  await assert.rejects(run('ospeli_budgets_settings_set', { currency: 'usd', yearStartMonth: 1 }), code('invalid-input'));
  await assert.rejects(run('ospeli_budgets_settings_set', { currency: 'EUR', yearStartMonth: 1 }, 'coo'), code('forbidden'));
  const s = await run('ospeli_budgets_settings_set', { currency: 'EUR', yearStartMonth: 4 });
  assert.equal(s.currency, 'EUR');
  await assert.rejects(run('ospeli_budgets_settings_set', { currency: 'GBP', yearStartMonth: 4 }), code('conflict'), 'once per site');
  const cats = await run('ospeli_budgets_categories', {});
  assert.deepEqual([cats.settings.currency, cats.settings.yearStartMonth, cats.settings.canSet, cats.settings.canChange], ['EUR', 4, false, false]);
  assert.deepEqual(cats.now, { year: 2026, month: 8, calendarMonth: '2026-11' }, 'November is month 8 of a year from April');
  await run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 1200, currency: 'EUR' });
  await assert.rejects(run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 1, amount: 5 }], source: 'entered', currency: 'USD' }), code('conflict'), 'another currency is refused');
  const ev = await budgetEvents(core);
  assert.ok(ev.filter((e) => e.type !== 'budget.settings-set').every((e) => e.data.currency === 'EUR'));

  // On another site, an amount first: the currency can no longer be set.
  const other = await site();
  await other.run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 1200 });
  await assert.rejects(other.run('ospeli_budgets_settings_set', { currency: 'EUR', yearStartMonth: 1 }), code('conflict'));
  await assert.rejects(other.run('ospeli_budgets_settings_set', { currency: 'XXX', yearStartMonth: 4 }), code('conflict'), 'the year start cannot move under recorded months');
  const fixed = await other.run('ospeli_budgets_settings_set', { currency: 'XXX', yearStartMonth: 1 });
  assert.equal(fixed.currency, 'XXX', 'the values in use can be fixed');
  await assert.rejects(other.run('ospeli_budgets_settings_set', { currency: 'XXX', yearStartMonth: 1 }), code('conflict'), 'and only once');
  // A settings event slipped in after an amount (an edited import) is left out, and counted.
  const evs = [...await budgetEvents(other.core), { type: 'budget.settings-set', subject: B.SETTINGS_SUBJECT, actorRole: FIN, at: END, seq: 999, data: { currency: 'EUR', yearStartMonth: 1 } }];
  const d = B.deriveBudgets(evs);
  assert.equal(d.settings.currency, 'XXX');
  assert.equal(d.problems, 1);
});

test('spend, commitments, releases and reversing corrections: an entry is never changed, only reversed', async () => {
  const { core, run } = await site();
  await run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 120000 });
  const a = await run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: 7000 }, { lineId: MED, month: 10, amount: 9000 }], source: 'entered' });
  assert.deepEqual(a.entryIds, ['be-00001', 'be-00002']);
  assert.equal(a.total, 16000);
  const c = await run('ospeli_budgets_commitment_record', { lineId: MED, month: 11, amount: 5000 });
  const part = await run('ospeli_budgets_commitment_release', { commitmentId: c.entryId, amount: 2000, reason: 'Smaller than expected' });
  assert.equal(part.stillOpen, 3000);
  await assert.rejects(run('ospeli_budgets_commitment_release', { commitmentId: c.entryId, amount: 3001, reason: 'Cancelled' }), code('conflict'));
  await assert.rejects(run('ospeli_budgets_commitment_release', { commitmentId: 'be-00001', reason: 'Cancelled' }), code('invalid-input'), 'an actual is not a commitment');
  await assert.rejects(run('ospeli_budgets_correct', { entryId: c.entryId, reason: 'Wrong amount' }), code('conflict'), 'a commitment with releases is reversed after them');

  const before = JSON.stringify((await budgetEvents(core)).find((e) => e.subject === 'be-00001'));
  const fix = await run('ospeli_budgets_correct', { entryId: 'be-00001', reason: 'Wrong amount', amount: 700 });
  assert.equal(fix.reversalId, 'be-00005');
  assert.equal(fix.entryId, 'be-00006');
  assert.equal(JSON.stringify((await budgetEvents(core)).find((e) => e.subject === 'be-00001')), before, 'the wrong entry is still there, unchanged');
  await assert.rejects(run('ospeli_budgets_correct', { entryId: 'be-00001', reason: 'Wrong amount' }), code('conflict'), 'reversed once');
  await assert.rejects(run('ospeli_budgets_correct', { entryId: 'be-00005', reason: 'Wrong amount' }), code('conflict'), 'a reversal is not reversed');
  await assert.rejects(run('ospeli_budgets_correct', { entryId: 'be-00002', reason: 'Other', month: 3 }), code('invalid-input'));
  await assert.rejects(run('ospeli_budgets_correct', { entryId: 'be-00002', reason: 'Other' }, 'coo'), code('forbidden'));
  // Reverse the release: the commitment is open in full again.
  await run('ospeli_budgets_correct', { entryId: part.entryId, reason: 'Recorded twice' });

  const d = B.deriveBudgets(await budgetEvents(core));
  assert.equal(d.problems, 0);
  const line = d.lines.get(MED);
  assert.equal(line.actual[10], 700);
  assert.equal(line.actual[9], 9000);
  assert.equal(B.openCommitments(line), 5000);
  const entries = await run('ospeli_budgets_entries', { lineId: MED, format: 'detailed' });
  assert.equal(entries.total, 7);
  assert.equal(entries.entries[0].kind, 'reversal');
  assert.equal(entries.entries.find((e) => e.id === 'be-00006').corrects, 'be-00001');
  assert.equal(entries.entries.find((e) => e.id === 'be-00001').reversedBy, 'be-00005');
  assert.equal((await run('ospeli_budgets_entries', { openOnly: true })).entries[0].id, c.entryId);
  // The audit trail holds the role, ids, amounts and picks; no person.
  const audit = (await core.auditLog()).filter((r) => r.action.startsWith('budget.'));
  assert.ok(audit.length >= 6);
  for (const r of audit) assert.equal(r.actorRole, FIN);
});

test('pay takes no link to a record; spend with no budget yet shows over budget', async () => {
  const { run } = await site();
  const pay = 'bl-2026-extra-staff-cover-ward-a1';
  await assert.rejects(run('ospeli_budgets_actual_record', { entries: [{ lineId: pay, month: 11, amount: 100, ref: { module: 'staffing', id: 'shift-00012' } }], source: 'entered' }), code('invalid-input'));
  await assert.rejects(run('ospeli_budgets_commitment_record', { lineId: pay, month: 11, amount: 100, ref: { module: 'staffing', id: 'shift-00012' } }), code('invalid-input'));
  await run('ospeli_budgets_actual_record', { entries: [{ lineId: pay, month: 11, amount: 100 }], source: 'entered' });
  await run('ospeli_budgets_actual_record', { entries: [{ lineId: A1, month: 11, amount: 40, ref: { module: 'stores', id: 'req-00001' } }], source: 'entered' });
  const l = (await run('ospeli_budgets_list', { format: 'detailed' })).lines.find((x) => x.lineId === pay);
  assert.equal(l.budgeted, false);
  assert.equal(l.overBudget, true);
  assert.equal(l.ytd.variance, -100);
  assert.equal(l.ytd.variancePct, null);
  await assert.rejects(run('ospeli_budgets_actual_record', { entries: [{ lineId: 'bl-2026-supplies-dept-nowhere', month: 1, amount: 1 }], source: 'entered' }), code('not-found'));
  await assert.rejects(run('ospeli_budgets_actual_record', { entries: [{ lineId: 'bl-2026-catering-ward-a1', month: 1, amount: 1 }], source: 'entered' }), code('not-found'));
});

test('a double tap is one entry: the check runs again inside appendChecked, so two taps at once save once', async () => {
  const { core, run, skip } = await site();
  await run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 120000 });
  const one = { entries: [{ lineId: MED, month: 11, amount: 4321 }], source: 'entered' };
  const both = await Promise.allSettled([run('ospeli_budgets_actual_record', one), run('ospeli_budgets_actual_record', one)]);
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.ok(code('conflict')(both.find((r) => r.status === 'rejected').reason));
  assert.equal((await budgetEvents(core)).filter((e) => e.type === 'budget.actual-recorded').length, 1);
  await run('ospeli_budgets_actual_record', { ...one, again: true });
  skip(3 * 60e3);
  await run('ospeli_budgets_actual_record', one);
  // Two budget changes from the same revision at once: one wins, the other is told it changed.
  const change = (total) => run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total, expectedRevision: 1 });
  const race = await Promise.allSettled([change(240000), change(360000)]);
  assert.deepEqual(race.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  // Ids are allocated in the checked append: none is used twice.
  const ids = (await budgetEvents(core)).filter((e) => e.subject.startsWith('be-')).map((e) => e.subject);
  assert.equal(new Set(ids).size, ids.length);
});

test('agents: off until switched on; they may only propose spend imported from a sheet, which waits for a person', async () => {
  const { core, run } = await site();
  await run('ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2026, split: 'even', total: 12000 });
  const entry = { entries: [{ lineId: A1, month: 11, amount: 250 }], source: 'sheet' };
  const bot0 = { type: 'agent', agent: 'sheet-bot', role: FIN };
  await assert.rejects(run('ospeli_budgets_actual_record', entry, bot0), code('agents-off'));
  const bot = await agentsOn(run, ['ward-a1']);
  for (const [name, input] of [
    ['ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2026, split: 'even', total: 1, expectedRevision: 1 }],
    ['ospeli_budgets_settings_set', { currency: 'EUR', yearStartMonth: 1 }],
    ['ospeli_budgets_commitment_record', { lineId: A1, month: 11, amount: 5 }],
    ['ospeli_budgets_correct', { entryId: 'be-00001', reason: 'Other' }],
  ]) await assert.rejects(run(name, input, bot), code('forbidden'), `${name} is people only`);
  await assert.rejects(run('ospeli_budgets_actual_record', { ...entry, source: 'entered' }, bot), (e) => e.code === 'forbidden' && e.detail?.peopleOnly === true, 'typed-in spend is a person\'s record');
  const p = await run('ospeli_budgets_actual_record', entry, bot);
  assert.equal(p.status, 'proposed');
  assert.equal((await budgetEvents(core)).filter((e) => e.type === 'budget.actual-recorded').length, 0, 'nothing is saved until a person says yes');
  const yes = await run('ospeli_proposals_accept', { id: p.proposal.id }, FIN);
  assert.equal(yes.status, 'accepted');
  const saved = (await budgetEvents(core)).filter((e) => e.type === 'budget.actual-recorded');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].actorRole, FIN);
  assert.equal(saved[0].data.source, 'sheet');
  // A role that does not record spend cannot accept it either.
  const p2 = await run('ospeli_budgets_actual_record', { entries: [{ lineId: A1, month: 10, amount: 1 }], source: 'sheet' }, bot);
  await assert.rejects(run('ospeli_proposals_accept', { id: p2.proposal.id }, 'ward-nurse'), code('forbidden'));
});

test('ward filtering: an agent sees and proposes on the lines of its wards; places outside a ward need every ward', async () => {
  const { run } = await site();
  for (const cc of ['ward-a1', 'ward-a2', 'dept-medicine']) await run('ospeli_budgets_set', { costCentreId: cc, category: 'supplies', year: 2026, split: 'even', total: 12000 });
  const bot = await agentsOn(run, ['ward-a1']);
  const seen = await run('ospeli_budgets_list', {}, bot);
  assert.deepEqual(seen.lines.map((l) => l.lineId), [A1]);
  assert.equal(seen.omitted, 2);
  const narrowed = await run('ospeli_budgets_list', { category: 'supplies' }, bot);
  assert.equal(narrowed.omitted, undefined, 'with a filter, words only');
  assert.match(narrowed.note, /left out/);
  await assert.rejects(run('ospeli_budgets_list', { costCentreId: 'ward-a2' }, bot), code('forbidden'));
  await assert.rejects(run('ospeli_budgets_actual_record', { entries: [{ lineId: 'bl-2026-supplies-ward-a2', month: 11, amount: 5 }], source: 'sheet' }, bot), code('forbidden'));
  await assert.rejects(run('ospeli_budgets_actual_record', { entries: [{ lineId: A1, month: 11, amount: 5 }, { lineId: MED, month: 11, amount: 5 }], source: 'sheet' }, bot), code('agents-off'), 'a department is outside the wards');
  await assert.rejects(run('ospeli_budgets_kpis', {}, bot), code('forbidden'), 'site-wide numbers need every ward');
  const entries = await run('ospeli_budgets_entries', {}, bot);
  assert.equal(entries.total, 0);
  // Allowed on every ward: the department's line too.
  const all = await agentsOn(run, ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'], 'coo', 'all-wards-bot');
  assert.equal((await run('ospeli_budgets_list', {}, all)).total, 3);
  assert.equal((await run('ospeli_budgets_kpis', {}, all)).kpis.length, 4);
});

// Recompute every KPI by hand from the raw budget.* events, with no use of budgets.js.
function byHand(events, { year, month, overPct }) {
  const lines = new Map();
  const ent = new Map();
  const line = (d) => {
    const id = `bl-${d.year}-${d.category}-${d.costCentreId}`;
    if (!lines.has(id)) lines.set(id, { year: d.year, budget: Array(12).fill(0), actual: [], commit: [] });
    return lines.get(id);
  };
  for (const e of events) {
    const d = e.data;
    if (e.type === 'budget.set') line(d).budget = d.months;
    if (e.type === 'budget.actual-recorded') { ent.set(e.subject, { kind: 'a', line: line(d), month: d.month, amount: d.amount, live: true }); }
    if (e.type === 'budget.commitment-recorded') { ent.set(e.subject, { kind: 'c', line: line(d), month: d.month, amount: d.amount, live: true, released: 0 }); }
    if (e.type === 'budget.commitment-released') { ent.set(e.subject, { kind: 'r', of: ent.get(d.commitmentId), amount: d.amount, live: true }); }
    if (e.type === 'budget.entry-reversed') ent.get(d.reverses).live = false;
  }
  for (const x of ent.values()) {
    if (!x.live) continue;
    if (x.kind === 'a') x.line.actual.push([x.month, x.amount]);
    if (x.kind === 'c') x.line.commit.push(x.amount);
    if (x.kind === 'r') x.of.line.commit.push(-x.amount);
  }
  const mine = [...lines.values()].filter((l) => l.year === year);
  const tot = (from) => {
    let b = 0; let a = 0;
    for (const l of mine) { for (let m = from; m <= month; m++) b += l.budget[m - 1]; for (const [m, amt] of l.actual) if (m >= from && m <= month) a += amt; }
    return { budget: b, actual: a, variance: b - a };
  };
  const over = mine.filter((l) => {
    const b = l.budget.slice(0, month).reduce((s, x) => s + x, 0);
    const a = l.actual.filter(([m]) => m <= month).reduce((s, [, x]) => s + x, 0);
    return b === 0 ? a > 0 : a > b + (b * overPct) / 100;
  }).length;
  const committed = mine.reduce((s, l) => s + l.commit.reduce((t, x) => t + x, 0), 0);
  return { month: tot(month), ytd: tot(1), over, committed };
}

test('every KPI recomputed from the event log of the example hospital matches the command', async () => {
  const { core, run } = await site({ modules: true });
  const events = await budgetEvents(core);
  assert.ok(events.length > 50, 'the example hospital has budget history');
  assert.equal(B.deriveBudgets(events).problems, 0);
  assert.ok(events.some((e) => e.type === 'budget.entry-reversed') && events.some((e) => e.type === 'budget.commitment-released'));
  for (const [year, month, overPct] of [[2026, 11, 5], [2026, 6, 0], [2026, 11, 20], [2026, 1, 5]]) {
    const out = await run('ospeli_budgets_kpis', { year, month, overPct }, 'coo');
    const k = Object.fromEntries(out.kpis.map((x) => [x.id, x]));
    for (const x of out.kpis) {
      assert.ok(x.definition.length > 40, `${x.id} has a written definition`);
      assert.match(x.source, /local definition/i, `${x.id}: no standard is cited, so the source says local definition`);
    }
    const h = byHand(events, { year, month, overPct });
    for (const [id, want] of [['budget-variance-month', h.month], ['budget-variance-ytd', h.ytd]]) {
      assert.equal(k[id].value.budget, want.budget, `${id} budget ${year}-${month}`);
      assert.equal(k[id].value.actual, want.actual, `${id} actual ${year}-${month}`);
      assert.equal(k[id].value.variance, want.variance);
      assert.equal(k[id].value.variancePct, want.budget ? Math.sign(want.variance) * Math.round(Math.abs(want.variance) * 1000 / want.budget) / 10 : null);
    }
    assert.equal(k['budget-lines-over'].value.value, h.over, `lines over ${overPct}% at ${month}`);
    assert.equal(k['budget-committed-not-spent'].value.value, h.committed);
  }
  // Per line: the list's year-to-date numbers add up to the KPI.
  const list = await run('ospeli_budgets_list', { limit: 500 }, 'coo');
  const kpis = Object.fromEntries((await run('ospeli_budgets_kpis', {}, 'coo')).kpis.map((x) => [x.id, x.value]));
  assert.equal(list.lines.reduce((s, l) => s + l.ytd.variance, 0), kpis['budget-variance-ytd'].variance);
  assert.equal(list.lines.reduce((s, l) => s + l.thisMonth.variance, 0), kpis['budget-variance-month'].variance);
  assert.equal(list.lines.filter((l) => l.overBudget).length, kpis['budget-lines-over'].value);
  for (const l of list.lines) assert.equal(l.ytd.variancePct, B.pctOneDecimal(l.ytd.variance, l.ytd.budget));
  assert.ok(list.lines[0].ytd.variance <= list.lines.at(-1).ytd.variance, 'most overspent first');
  // The short list, the limit and the total.
  const short = await run('ospeli_budgets_list', { format: 'short', limit: 2 }, 'coo');
  assert.equal(short.lines.length, 2);
  assert.equal(short.truncated, true);
  assert.equal(short.total, list.total);
  assert.equal(short.lines[0].months, undefined);
  // The seed is repeatable and stays in its window.
  const a = generateHospital({ end: END }).events.filter((e) => e.type.startsWith('budget.'));
  assert.deepEqual(a, generateHospital({ end: END }).events.filter((e) => e.type.startsWith('budget.')));
  assert.ok(a.every((e) => e.at <= END));
});
