// Finance and budgets (module finance, area D1), slice 1: the budget holder's month in plain words
// over the shared budget line, lines over plan first; the four measures recomputed from a hand-built
// event log (hand-checked numbers); the guide's three rules; flags raised by a person or proposed by
// an agent (waiting for a person, refused with the guide off or when the figures do not show the
// reason); people-only commands refused for agents; attack tests; the budget holder's rights on the
// shared commands (spend and orders outside pay, never a budget); the synthetic history.
// Synthetic data only: every amount here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { generateHospital } from '../../web/app/core/generator.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { deriveBudgets, splitEven } from '../../web/app/core/budgets.js';
import * as pack from '../../web/app/modules/finance/commands.js';
import {
  monthFigures, monthWords, yearFigures, yearWords, lineOrder, totalsOf, ruleCheck, suggestions, deriveFlags, guideOn, money, wholeUnits,
  linesOverPlan, committedNotSpent, leftAfterCommitments, flagsChecked,
} from '../../web/app/modules/finance/logic.js';

const END = '2026-11-06T18:00:00.000Z'; // the example site is UTC-4: financial month 11 of 2026, day 6
const HOLDER = 'budget-holder';
const FIN = 'finance-officer';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

// ---- a hand-built budget history (financial year 2026, from January; month 3 is March) ----
// L1 ward-a1 supplies: 10,000 a month. Month 1 spent 25,000; month 3 spent 4,000 + 7,000 = 11,000. Over by 1,000 (10%).
// L2 dept-medicine medicines: 20,000 a month. Month 3 spent 5,000; ordered 18,000, 2,000 released: 16,000 committed.
//    5,000 + 16,000 = 21,000 > 20,000: at risk, 1,000 over if all is spent.
// L3 dept-imaging other: 30,000 a month. Month 3 spent 6,000, and 1,000 typed twice then reversed; ordered 3,000. 21,000 left.
// L4 ward-b1 utilities: no plan, nothing spent.
const C = 'XXX';
const ev = (type, subject, at, data, actorRole = FIN) => ({ type, subject, actorRole, at, data });
function handLog() {
  const E = [];
  const set = (cc, cat, monthly) => E.push(ev('budget.set', `bl-2026-${cat}-${cc}`, '2026-01-02T10:00:00.000Z', { costCentreId: cc, category: cat, year: 2026, months: Array(12).fill(monthly), currency: C }));
  set('ward-a1', 'supplies', 10000); set('dept-medicine', 'medicines', 20000); set('dept-imaging', 'other', 30000); set('ward-b1', 'utilities', 0);
  let n = 0;
  const id = () => `be-${String(++n).padStart(5, '0')}`;
  const line = (cc, cat) => ({ lineId: `bl-2026-${cat}-${cc}`, costCentreId: cc, category: cat, year: 2026 });
  const actual = (cc, cat, month, amount, at) => { const s = id(); E.push(ev('budget.actual-recorded', s, at, { ...line(cc, cat), month, amount, currency: C, source: 'entered', ref: null })); return s; };
  const commit = (cc, cat, month, amount, at) => { const s = id(); E.push(ev('budget.commitment-recorded', s, at, { ...line(cc, cat), month, amount, currency: C, ref: null })); return s; };
  actual('ward-a1', 'supplies', 1, 25000, '2026-01-20T10:00:00.000Z');
  actual('ward-a1', 'supplies', 3, 4000, '2026-03-03T10:00:00.000Z');
  actual('ward-a1', 'supplies', 3, 7000, '2026-03-09T10:00:00.000Z');
  actual('dept-medicine', 'medicines', 3, 5000, '2026-03-04T10:00:00.000Z');
  const order = commit('dept-medicine', 'medicines', 3, 18000, '2026-03-05T10:00:00.000Z');
  E.push(ev('budget.commitment-released', id(), '2026-03-08T10:00:00.000Z', { commitmentId: order, amount: 2000, currency: C, reason: 'Smaller than expected' }));
  actual('dept-imaging', 'other', 3, 6000, '2026-03-02T10:00:00.000Z');
  const twice = actual('dept-imaging', 'other', 3, 1000, '2026-03-02T10:01:00.000Z');
  E.push(ev('budget.entry-reversed', id(), '2026-03-02T10:05:00.000Z', { reverses: twice, amount: 1000, currency: C, reason: 'Recorded twice' }));
  commit('dept-imaging', 'other', 3, 3000, '2026-03-06T10:00:00.000Z');
  // Flags: two raised in March (one cleared), one in February.
  E.push(ev('finance.flag-raised', 'ff-00001', '2026-02-10T10:00:00.000Z', { lineId: 'bl-2026-supplies-ward-a1', reason: 'over-year-to-date', source: 'guide-rule' }, HOLDER));
  E.push(ev('finance.flag-raised', 'ff-00002', '2026-03-05T10:00:00.000Z', { lineId: 'bl-2026-supplies-ward-a1', reason: 'over-year-to-date', source: 'guide-rule' }, HOLDER));
  E.push(ev('finance.flag-raised', 'ff-00003', '2026-03-20T10:00:00.000Z', { lineId: 'bl-2026-medicines-dept-medicine', reason: 'commitments-tip-over', source: 'budget-lines' }, HOLDER));
  E.push(ev('finance.flag-cleared', 'ff-00002', '2026-03-21T10:00:00.000Z', { outcome: 'Order or spend held back' }, HOLDER));
  return E;
}
const lines = () => { const b = deriveBudgets(handLog()); assert.equal(b.problems, 0, 'the hand log fits the shared object'); return [...b.lines.values()]; };
const byId = (ls, cc) => ls.find((l) => l.costCentreId === cc);

test('each line\'s month and year to date, in plain words, with hand-checked numbers', () => {
  const ls = lines();
  assert.deepEqual(monthFigures(byId(ls, 'ward-a1'), 3), { plan: 10000, spent: 11000, committed: 0, left: -1000, state: 'over' });
  assert.deepEqual(monthFigures(byId(ls, 'dept-medicine'), 3), { plan: 20000, spent: 5000, committed: 16000, left: -1000, state: 'at-risk' });
  assert.deepEqual(monthFigures(byId(ls, 'dept-imaging'), 3), { plan: 30000, spent: 6000, committed: 3000, left: 21000, state: 'on' });
  assert.deepEqual(monthFigures(byId(ls, 'ward-b1'), 3), { plan: 0, spent: 0, committed: 0, left: 0, state: 'none' });
  assert.equal(monthWords(monthFigures(byId(ls, 'ward-a1'), 3), C), 'Over plan by 10 units (10%)');
  assert.equal(monthWords(monthFigures(byId(ls, 'dept-medicine'), 3), C), 'On plan so far, but the 160 units committed would take it 10 units over');
  assert.equal(monthWords(monthFigures(byId(ls, 'dept-imaging'), 3), C), 'On plan: 210 units left to spend after commitments');
  assert.equal(monthWords(monthFigures(byId(ls, 'ward-b1'), 3), C), 'Nothing planned, spent or committed this month');
  // Year to date for ward A1: plan 30,000, spent 36,000: 6,000 over (20%), more than the 5% example setting.
  const y = yearFigures(byId(ls, 'ward-a1'), 3);
  assert.deepEqual([y.plan, y.spent, y.variance, y.state], [30000, 36000, -6000, 'over']);
  assert.equal(yearWords(y, C), 'Year to date: over plan by 60 units (20%)');
  assert.equal(yearWords(yearFigures(byId(ls, 'dept-imaging'), 3), C), 'Year to date: 840 units under plan');
  // Over plan first, then at risk, then on plan, then nothing.
  const rows = ls.map((l) => ({ lineId: l.id, month: monthFigures(l, 3) })).sort(lineOrder);
  assert.deepEqual(rows.map((r) => r.month.state), ['over', 'at-risk', 'on', 'none']);
  // The month added up: plan 60,000, spent 22,000, committed 19,000: 19,000 left.
  const t = totalsOf(ls, 3, C);
  assert.deepEqual([t.plan, t.spent, t.committed, t.left, t.state], [60000, 22000, 19000, 19000, 'on']);
  assert.equal(t.words, 'On plan this month: 190 units left to spend after commitments');
  // Money in whole units: rounded half away from zero, commas, the site's code or "units".
  assert.deepEqual([wholeUnits(149), wholeUnits(150), wholeUnits(-150), wholeUnits(0)], [1, 2, -2, 0]);
  assert.equal(money(123456789, C), '1,234,568 units');
  assert.equal(money(30, C), 'under 1 unit');
  assert.equal(money(250000, 'ABC'), '2,500 ABC');
});

test('the four measures, recomputed from the hand-built log, with hand-checked numbers', () => {
  const ls = lines();
  assert.deepEqual(linesOverPlan(ls, 3), { value: 1, numerator: 1, denominator: 3 }, 'ward A1 of the three lines used in March (ward B1 had nothing)');
  assert.deepEqual(committedNotSpent(ls, 3), { value: 19000, numerator: 19000, denominator: null }, '16,000 + 3,000');
  assert.deepEqual(leftAfterCommitments(ls, 3), { value: 19000, numerator: 19000, denominator: null }, '-1,000 - 1,000 + 21,000 + 0');
  assert.deepEqual(linesOverPlan(ls, 2), { value: 0, numerator: 0, denominator: 3 }, 'February: three lines planned, none over');
  const flags = deriveFlags(handLog());
  const all = ls.map((l) => l.id);
  assert.deepEqual(flagsChecked(flags, { lineIds: all, year: 2026, month: 3 }), { value: 0.5, numerator: 1, denominator: 2 }, 'March: two raised, one cleared');
  assert.deepEqual(flagsChecked(flags, { lineIds: all, year: 2026, month: 2 }), { value: 0, numerator: 0, denominator: 1 });
  assert.deepEqual(flagsChecked(flags, { lineIds: ['bl-2026-medicines-dept-medicine'], year: 2026, month: 3 }), { value: 0, numerator: 0, denominator: 1 });
  for (const k of pack.KPIS) assert.match(k.source, /local definition/, `${k.id}: says it is a local definition`);
});

test('the guide: three fixed rules, each with its numbers and basis; on until a person switches it off', () => {
  const ls = lines();
  const at = { month: 3, day: 10, days: 31, isNow: true };
  assert.equal(ruleCheck('commitments-tip-over', byId(ls, 'dept-medicine'), at, C).holds, true);
  assert.equal(ruleCheck('commitments-tip-over', byId(ls, 'ward-a1'), at, C).holds, false, 'already over: the words say so, the rule does not');
  assert.equal(ruleCheck('over-year-to-date', byId(ls, 'ward-a1'), at, C).holds, true);
  assert.equal(ruleCheck('over-year-to-date', byId(ls, 'dept-imaging'), at, C).holds, false);
  // Pace: 31,000 plan, 15,000 spent by day 10 of 31: 15,000 x 31 x 100 > 31,000 x 10 x 125. Pace 46,500: 15,500 over.
  const pace = { id: 'bl-2026-supplies-ward-c1', costCentreId: 'ward-c1', category: 'supplies', year: 2026, months: Array(12).fill(31000), actual: [15000, ...Array(11).fill(0)], committed: Array(12).fill(0) };
  const r = ruleCheck('spending-ahead', pace, { month: 1, day: 10, days: 31, isNow: true }, C);
  assert.equal(r.holds, true);
  assert.match(r.why, /ends near 465 units, about 155 units over/);
  assert.equal(ruleCheck('spending-ahead', pace, { month: 1, day: 6, days: 31, isNow: true }, C).holds, false, 'not before day 7 (example setting)');
  assert.equal(ruleCheck('spending-ahead', pace, { month: 1, day: 31, days: 31, isNow: false }, C).holds, false, 'the month now only');
  assert.equal(ruleCheck('spending-ahead', { ...pace, actual: [12000, ...Array(11).fill(0)] }, { month: 1, day: 10, days: 31, isNow: true }, C).holds, false, '12,000 x 31 x 100 is under 31,000 x 10 x 125');
  const s = suggestions(ls, at, C);
  assert.deepEqual(s.map((x) => `${x.rule} ${x.costCentreId}`).sort(), ['commitments-tip-over dept-medicine', 'over-year-to-date ward-a1']);
  for (const x of s) { assert.ok(x.why && x.basis && x.source, 'each suggestion has its numbers, basis and source'); assert.match(x.source, /not AI/); }
  assert.equal(guideOn([]), true);
  assert.equal(guideOn([{ type: 'finance.guide-set', data: { on: false } }]), false);
});

// ---- the commands, on the example hospital ----
async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const run = (name, input, who = HOLDER) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run };
}
async function agentsOn(run, wards, role = HOLDER, name = 'budget-bot') {
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'].map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name, role, wards, days: 30 }, 'coo');
  return { type: 'agent', agent: name, role };
}
const ESTATES = 'bl-2026-equipment-repairs-dept-estates'; // the example hospital's line with an order bigger than its month

test('the budget holder\'s month: one cost centre, over-plan lines first, totals, measures and the guide, matching the schema', async () => {
  const { run } = await site();
  const r = await run('ospeli_finance_my_lines', { costCentreId: 'dept-estates' });
  out('ospeli_finance_my_lines', r);
  assert.deepEqual([r.period.year, r.period.month, r.period.isNow], [2026, 11, true]);
  assert.equal(r.unitWord, 'units', 'no currency set: "units"');
  assert.equal(r.lines.length, 2);
  assert.equal(r.lines[0].lineId, ESTATES, 'the line its commitments would take over comes first');
  assert.equal(r.lines[0].month.state, 'at-risk');
  assert.match(r.lines[0].month.words, /committed would take it .* over/);
  assert.equal(r.totals.committed, r.lines.reduce((s, l) => s + l.month.committed, 0));
  assert.ok(r.guide.on, 'the guide is on in the example hospital');
  assert.ok(r.guide.suggestions.some((s) => s.rule === 'commitments-tip-over' && s.lineId === ESTATES));
  assert.deepEqual(r.kpis.map((k) => k.id), ['lines-over-plan', 'committed-not-spent', 'left-after-commitments', 'flags-checked']);
  assert.ok(r.kpis.every((k) => k.definition && k.source), 'definitions with the detailed answer');
  const all = await run('ospeli_finance_my_lines', { format: 'short' }, FIN);
  out('ospeli_finance_my_lines', all);
  assert.ok(all.costCentres.length >= 5 && all.lines.length === all.total);
  const order = all.lines.map((l) => ({ over: 0, 'at-risk': 1, on: 2, none: 3 }[l.month.state]));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'over plan first across the site');
  await assert.rejects(run('ospeli_finance_my_lines', {}, 'ward-nurse'), code('forbidden'), 'a role not on the list');
  await assert.rejects(run('ospeli_finance_my_lines', { costCentreId: 'ward-zz9' }), code('not-found'), 'a made-up cost centre');
  await assert.rejects(run('ospeli_finance_my_lines', { payee: 'x' }), code('invalid-input'), 'a field the command does not know');
});

test('the budget holder records spend and an order outside pay on the shared commands, never pay and never a budget; the month changes', async () => {
  const { run } = await site();
  const A1 = 'bl-2026-supplies-ward-a1';
  const before = (await run('ospeli_finance_my_lines', { costCentreId: 'ward-a1' })).lines[0].month;
  await run('ospeli_budgets_actual_record', { entries: [{ lineId: A1, month: 11, amount: 12300 }], source: 'entered' });
  await run('ospeli_budgets_commitment_record', { lineId: A1, month: 11, amount: 4500 });
  const after = (await run('ospeli_finance_my_lines', { costCentreId: 'ward-a1' })).lines[0].month;
  assert.equal(after.spent - before.spent, 12300);
  assert.equal(after.committed - before.committed, 4500);
  assert.equal(after.left, before.left - 12300 - 4500);
  await assert.rejects(run('ospeli_budgets_actual_record', { entries: [{ lineId: 'bl-2026-extra-staff-cover-dept-medicine', month: 11, amount: 100 }], source: 'entered' }), code('forbidden'), 'pay is for the finance role');
  await assert.rejects(run('ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2026, split: 'even', total: 1, expectedRevision: 1 }), code('forbidden'), 'a budget holder never sets a budget');
});

test('flags: raised by a person only when the figures show the reason, one open per line, cleared with an outcome; the measure moves', async () => {
  const { run, core } = await site();
  await assert.rejects(run('ospeli_finance_flag_raise', { lineId: 'bl-2026-utilities-dept-estates', reason: 'commitments-tip-over', source: 'budget-lines' }), code('conflict'), 'the figures do not show it');
  const r = await run('ospeli_finance_flag_raise', { lineId: ESTATES, reason: 'commitments-tip-over', source: 'guide-rule' });
  out('ospeli_finance_flag_raise', r);
  assert.equal(r.flagId, 'ff-00001');
  await assert.rejects(run('ospeli_finance_flag_raise', { lineId: ESTATES, reason: 'commitments-tip-over', source: 'guide-rule' }, FIN), code('conflict'), 'one open flag per line');
  const seen = (await core.events({ type: 'finance.flag-raised' }))[0];
  assert.equal(seen.actorRole, HOLDER, 'the role, never a person');
  assert.deepEqual(Object.keys(seen.data).sort(), ['category', 'committed', 'costCentreId', 'lineId', 'month', 'plan', 'reason', 'source', 'spent', 'year']);
  let m = await run('ospeli_finance_my_lines', { costCentreId: 'dept-estates' });
  assert.equal(m.flags.length, 1);
  assert.ok(!m.guide.suggestions.some((s) => s.lineId === ESTATES), 'a flagged line is not suggested again');
  assert.deepEqual(m.kpis.find((k) => k.id === 'flags-checked').denominator, 1);
  await assert.rejects(run('ospeli_finance_flag_clear', { flagId: r.flagId, outcome: 'Done, honest' }), code('invalid-input'), 'outcome is a pick');
  await assert.rejects(run('ospeli_finance_flag_clear', { flagId: 'ff-99999', outcome: 'Checked: no action needed' }), code('not-found'));
  await assert.rejects(run('ospeli_finance_flag_clear', { flagId: r.flagId, outcome: 'Checked: no action needed' }, 'ops-manager'), code('forbidden'));
  out('ospeli_finance_flag_clear', await run('ospeli_finance_flag_clear', { flagId: r.flagId, outcome: 'Checked: no action needed' }));
  await assert.rejects(run('ospeli_finance_flag_clear', { flagId: r.flagId, outcome: 'Checked: no action needed' }), code('conflict'), 'cleared once');
  m = await run('ospeli_finance_my_lines', { costCentreId: 'dept-estates' });
  assert.deepEqual([m.flags.length, m.kpis.find((k) => k.id === 'flags-checked').value], [0, 1]);
  // Attack: made-up line, made-up reason, a note the command does not take.
  await assert.rejects(run('ospeli_finance_flag_raise', { lineId: 'bl-2026-supplies-ward-zz9', reason: 'over-year-to-date', source: 'guide-rule' }), code('not-found'));
  await assert.rejects(run('ospeli_finance_flag_raise', { lineId: ESTATES, reason: 'manager-overspends', source: 'guide-rule' }), code('invalid-input'));
  await assert.rejects(run('ospeli_finance_flag_raise', { lineId: ESTATES, reason: 'commitments-tip-over', source: 'guide-rule', note: 'Call Dr Jones on 555 0100' }), code('invalid-input'));
  await assert.rejects(run('ospeli_finance_flag_raise', { lineId: ESTATES, reason: 'commitments-tip-over', source: 'guide-rule' }, 'coo'), code('forbidden'));
});

test('an agent may only propose a flag: it waits for a person, is checked again at Accept, and is refused with the guide off', async () => {
  const { run, core } = await site();
  const bot = await agentsOn(run, ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1']);
  const p = await run('ospeli_finance_flag_raise', { lineId: ESTATES, reason: 'commitments-tip-over', source: 'budget-lines' }, bot);
  assert.equal(p.status, 'proposed');
  assert.equal((await core.events({ type: 'finance.flag-raised' })).length, 0, 'nothing written until a person accepts');
  await assert.rejects(run('ospeli_finance_flag_raise', { lineId: 'bl-2026-utilities-dept-estates', reason: 'commitments-tip-over', source: 'budget-lines' }, bot), code('conflict'), 'an agent cannot queue a reason the figures do not show');
  // The order is released before a person looks: Accept checks again and saves nothing.
  const open = (await run('ospeli_budgets_entries', { lineId: ESTATES, kind: 'commitment', openOnly: true }, FIN)).entries;
  for (const en of open) await run('ospeli_budgets_commitment_release', { commitmentId: en.id, reason: 'Cancelled' }, FIN);
  const acc = await run('ospeli_proposals_accept', { id: p.proposal.id }, HOLDER);
  assert.equal(acc.status, 'expired');
  assert.match(acc.message, /do not show/);
  assert.equal((await core.events({ type: 'finance.flag-raised' })).length, 0);
  // A ward-limited agent sees only its ward's lines, and cannot flag a department line.
  const wardBot = await agentsOn(run, ['ward-a1'], HOLDER, 'ward-bot');
  const seen = await run('ospeli_finance_my_lines', {}, wardBot);
  assert.ok(seen.lines.every((l) => l.costCentreId === 'ward-a1') && seen.omitted > 0);
  await assert.rejects(run('ospeli_finance_flag_raise', { lineId: 'bl-2026-medicines-store-main', reason: 'over-year-to-date', source: 'budget-lines' }, wardBot), (err) => err instanceof CommandError);
  // People-only commands are refused for an agent; the guide off stops every flag.
  await assert.rejects(run('ospeli_finance_guide_set', { on: false }, { ...bot, role: FIN }), (err) => err instanceof CommandError);
  await assert.rejects(run('ospeli_finance_flag_clear', { flagId: 'ff-00001', outcome: 'Checked: no action needed' }, bot), (err) => err instanceof CommandError);
  await assert.rejects(run('ospeli_finance_guide_set', { on: false }, HOLDER), code('forbidden'), 'the switch is the finance officer\'s');
  out('ospeli_finance_guide_set', await run('ospeli_finance_guide_set', { on: false }, FIN));
  await assert.rejects(run('ospeli_finance_guide_set', { on: false }, FIN), code('conflict'));
  const off = await run('ospeli_finance_my_lines', { costCentreId: 'dept-estates' });
  assert.deepEqual([off.guide.on, off.guide.suggestions.length], [false, 0]);
  assert.equal(off.lines.length, 2, 'with the guide off the page works the same');
  await assert.rejects(run('ospeli_finance_flag_raise', { lineId: 'bl-2026-medicines-store-main', reason: 'over-year-to-date', source: 'budget-lines' }, bot), code('conflict'));
  await assert.rejects(run('ospeli_finance_flag_raise', { lineId: 'bl-2026-medicines-store-main', reason: 'over-year-to-date', source: 'budget-lines' }), code('conflict'), 'a person too');
});

test('the pack: opts the budget holder in on every category, pay read-only; the synthetic history is the guide switched on', () => {
  for (const [cat, c] of Object.entries(pack.BUDGET_CATEGORIES)) {
    assert.deepEqual(c.roles.read, [HOLDER]);
    const pay = ['staff-pay', 'extra-staff-cover'].includes(cat);
    assert.deepEqual(c.roles.spend, pay ? [] : [HOLDER], `${cat}: spend`);
  }
  assert.deepEqual(commandByName('ospeli_budgets_set').roles, [FIN]);
  const names = pack.COMMANDS.map((c) => c.name);
  assert.deepEqual(names, ['ospeli_finance_my_lines', 'ospeli_finance_flag_raise', 'ospeli_finance_flag_clear', 'ospeli_finance_undo', 'ospeli_finance_guide_set']);
  assert.deepEqual(pack.COMMANDS.filter((c) => c.kind === 'write' && c.agents !== false).map((c) => c.name), ['ospeli_finance_flag_raise'], 'the only thing an agent may propose is a flag');
  const h = generateHospital({ end: END });
  const mine = h.events.filter((e) => e.type.startsWith('finance.'));
  assert.deepEqual(mine.map((e) => [e.type, e.data.on, e.actorRole]), [['finance.guide-set', true, FIN]]);
  assert.equal(splitEven(12).reduce((s, x) => s + x, 0), 12);
});

test('a person accepts an agent\'s flag: it is saved once, as that person\'s role, with the agent\'s reason and source', async () => {
  const { run, core } = await site();
  const bot = await agentsOn(run, ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1']);
  const p = await run('ospeli_finance_flag_raise', { lineId: ESTATES, reason: 'commitments-tip-over', source: 'spend-sheet' }, bot);
  const again = await run('ospeli_finance_flag_raise', { lineId: ESTATES, reason: 'commitments-tip-over', source: 'spend-sheet' }, bot);
  assert.equal(again.proposal.id, p.proposal.id, 'the same proposal is not queued twice');
  const acc = await run('ospeli_proposals_accept', { id: p.proposal.id }, HOLDER);
  assert.equal(acc.status, 'accepted');
  const evs = await core.events({ type: 'finance.flag-raised' });
  assert.equal(evs.length, 1);
  assert.deepEqual([evs[0].actorRole, evs[0].data.reason, evs[0].data.source], [HOLDER, 'commitments-tip-over', 'spend-sheet']);
});
