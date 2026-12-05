// Finance and budgets (module finance, area D1): the Expert panel's blockers of 4 Dec 2026
// (ospeli/ospeli#297, lane B run 5), pinned before the fix.
//   1. An order and its invoice: the budget holder releases the order the invoice pays, so one purchase
//      is counted once (committed back, spent up), and each line lists its open orders.
//   2. Percentages and money words true at both ends: 249 of 250 is 99.6%, 1 of 250 is 0.4%, any
//      amount over plan is never "0%", 1 unit is singular, and a negative amount under 1 unit keeps
//      its sign.
//   3. Undo: the budget holder takes back their own entry with a reversing entry, people only, soon
//      after saving it; every figure returns to what it was; the entry stays in the record.
//   7. The headline: the total says how many lines are at risk this month and over for the year.
// Synthetic data only: every amount here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { deriveBudgets } from '../../web/app/core/budgets.js';
import { money, monthWords, pctText, kpiText, totalsOf, riskOf, UNDO_MINUTES } from '../../web/app/modules/finance/logic.js';

const END = '2026-11-06T18:00:00.000Z';
const HOLDER = 'budget-holder';
const FIN = 'finance-officer';
const ESTATES = 'bl-2026-equipment-repairs-dept-estates';
const UTIL = 'bl-2026-utilities-dept-estates';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
async function site() {
  let t = Date.parse(END);
  const clock = { step: 1000 };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += clock.step) });
  await loadHospital(core, { end: END });
  const run = (name, input, who = HOLDER) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  const jump = (minutes) => { t += minutes * 60e3; };
  return { core, run, jump };
}
const lineOf = async (run, cc, id) => (await run('ospeli_finance_my_lines', { costCentreId: cc })).lines.find((l) => l.lineId === id);

// ---------------------------------------------------------------- blocker 2
test('blocker 2: money words and percentages are true at both ends', () => {
  assert.equal(money(100, 'XXX'), '1 unit', 'one unit is singular');
  assert.equal(money(149, 'XXX'), '1 unit');
  assert.equal(money(150, 'XXX'), '2 units');
  assert.equal(money(-40, 'XXX'), 'minus under 1 unit', 'a negative amount under 1 unit keeps its sign');
  assert.equal(money(40, 'XXX'), 'under 1 unit');
  assert.equal(money(-250, 'XXX'), 'minus 3 units');
  assert.equal(money(100, 'EUR'), '1 EUR');
  assert.equal(pctText(249, 250), '99.6%');
  assert.equal(pctText(1, 250), '0.4%');
  assert.equal(pctText(1, 1), '100%');
  assert.equal(pctText(0, 5), '0%');
  assert.equal(pctText(1, 100000000), 'under 0.1%', 'something over is never 0%');
  assert.equal(pctText(-1, 100000000), 'under 0.1%');
  assert.equal(pctText(1, 0), null);
  // A line 1 unit over a plan of 1,000,000 units.
  const f = { plan: 100000000, spent: 100000100, committed: 0, left: -100, state: 'over' };
  assert.equal(monthWords(f, 'XXX'), 'Over plan by 1 unit (under 0.1%)');
  // The flags measure.
  const k = { unit: '%', value: 249 / 250, numerator: 249, denominator: 250 };
  assert.equal(kpiText(k, 'XXX'), '99.6% (249 of 250)');
  assert.equal(kpiText({ ...k, value: 1 / 250, numerator: 1 }, 'XXX'), '0.4% (1 of 250)');
  assert.equal(kpiText({ ...k, value: 1, numerator: 1, denominator: 1 }, 'XXX'), '100% (1 of 1)');
  assert.equal(kpiText({ unit: '%', value: null, numerator: 0, denominator: 0 }, 'XXX'), 'None yet');
  assert.equal(kpiText({ unit: 'money', value: -40, numerator: -40, denominator: null }, 'XXX'), 'minus under 1 unit');
});

// ---------------------------------------------------------------- blocker 7
test('blocker 7: the total says how many lines are at risk this month and over for the year, and names the year-over lines', async () => {
  const { run } = await site();
  const all = await run('ospeli_finance_my_lines', {}, FIN);
  assert.equal(validate(commandByName('ospeli_finance_my_lines').output, all).length, 0);
  const atRisk = all.lines.filter((l) => l.month.state === 'at-risk').length;
  const yearOver = all.lines.filter((l) => l.ytd.state === 'over');
  assert.ok(atRisk + yearOver.length > 0, 'the example site has lines to warn about');
  assert.deepEqual([all.totals.risk.atRisk, all.totals.risk.overForYear], [atRisk, yearOver.length]);
  assert.equal(all.totals.risk.words, `${atRisk} at risk this month, ${yearOver.length} over for the year`);
  assert.deepEqual(all.totals.risk.overForYearLines.map((l) => l.lineId).sort(), yearOver.map((l) => l.lineId).sort());
  // Pure: hand-built lines.
  const line = (id, months, actual, committed) => ({ id, months, actual, committed });
  const z = Array(12).fill(0);
  const ls = [
    line('a', Array(12).fill(1000), [2000, ...z.slice(1)], z),            // month 1 over; year over
    line('b', Array(12).fill(1000), [500, ...z.slice(1)], [600, ...z.slice(1)]), // at risk; year on
    line('c', Array(12).fill(1000), [900, ...z.slice(1)], z),             // on
  ];
  const r = riskOf(ls, 1);
  assert.deepEqual([r.atRisk, r.overForYear, r.words], [1, 1, '1 at risk this month, 1 over for the year']);
  assert.equal(totalsOf(ls, 1, 'XXX').state, 'over');
});

// ---------------------------------------------------------------- blocker 1
test('blocker 1: an order of 400 and its invoice of 400 are counted once when the holder releases the order; the line lists its open orders', async () => {
  const { run } = await site();
  const start = (await lineOf(run, 'dept-estates', ESTATES)).month;
  const order = (await run('ospeli_budgets_commitment_record', { lineId: ESTATES, month: 11, amount: 40000 })).entryId;
  const withOrder = await lineOf(run, 'dept-estates', ESTATES);
  assert.equal(withOrder.openOrders[0].entryId, order, 'the newest open order first');
  assert.equal(withOrder.openOrders[0].open, 40000);
  await run('ospeli_budgets_actual_record', { entries: [{ lineId: ESTATES, month: 11, amount: 40000 }], source: 'entered' });
  const twice = (await lineOf(run, 'dept-estates', ESTATES)).month;
  assert.equal(twice.committed, start.committed + 40000, 'before the release the order is still open');
  await run('ospeli_budgets_commitment_release', { commitmentId: order, amount: 40000, reason: 'Spent: the actual is recorded' });
  const once = await lineOf(run, 'dept-estates', ESTATES);
  assert.deepEqual([once.month.committed, once.month.spent], [start.committed, start.spent + 40000], 'counted once');
  assert.ok(!once.openOrders.some((o) => o.entryId === order), 'the paid order is no longer open');
});

// ---------------------------------------------------------------- blocker 3
test('blocker 3: the budget holder undoes their own entry with one reversing entry; figures return exactly; people only, own role, soon after, once', async () => {
  const { core, run, jump } = await site();
  const cmd = commandByName('ospeli_finance_undo');
  assert.ok(cmd, 'the Undo command exists');
  assert.deepEqual(cmd.roles, [HOLDER]);
  assert.equal(cmd.agents, false, 'people only');
  assert.ok(UNDO_MINUTES > 0 && UNDO_MINUTES <= 60);
  const before = await lineOf(run, 'dept-estates', UTIL);
  const slip = (await run('ospeli_budgets_actual_record', { entries: [{ lineId: UTIL, month: 11, amount: 750000 }], source: 'entered' })).entryIds[0];
  assert.notDeepEqual((await lineOf(run, 'dept-estates', UTIL)).month, before.month);
  const r = await run('ospeli_finance_undo', { entryId: slip });
  assert.equal(r.status, 'done');
  const after = await lineOf(run, 'dept-estates', UTIL);
  assert.deepEqual(after.month, before.month, 'every month figure is back');
  assert.deepEqual(after.ytd, before.ytd, 'and the year to date');
  const evs = await core.events();
  assert.ok(evs.some((e) => e.subject === slip), 'the entry stays in the record');
  const rev = evs.find((e) => e.type === 'budget.entry-reversed' && e.data.reverses === slip);
  assert.equal(rev.actorRole, HOLDER);
  assert.equal(rev.data.amount, 750000);
  assert.equal(deriveBudgets(evs).problems, deriveBudgets(evs.filter((e) => e !== rev)).problems, 'the shared object reads the reversal as its own');
  await assert.rejects(run('ospeli_finance_undo', { entryId: slip }), code('conflict'), 'undone once');
  await assert.rejects(run('ospeli_finance_undo', { entryId: rev.subject }), code('conflict'), 'a reversal is not undone');
  // An order: undone the same way; an order with a release is not.
  const o = (await run('ospeli_budgets_commitment_record', { lineId: UTIL, month: 11, amount: 1200 })).entryId;
  await run('ospeli_budgets_commitment_release', { commitmentId: o, amount: 200, reason: 'Smaller than expected' });
  await assert.rejects(run('ospeli_finance_undo', { entryId: o }), code('conflict'), 'an order with a release is put right by the finance officer');
  const o2 = (await run('ospeli_budgets_commitment_record', { lineId: UTIL, month: 11, amount: 1300 })).entryId;
  assert.equal((await run('ospeli_finance_undo', { entryId: o2 })).status, 'done');
  // Someone else's entry: the finance officer's.
  const fin = (await run('ospeli_budgets_actual_record', { entries: [{ lineId: UTIL, month: 11, amount: 900 }], source: 'entered' }, FIN)).entryIds[0];
  await assert.rejects(run('ospeli_finance_undo', { entryId: fin }), code('forbidden'), 'only an entry recorded as the budget holder');
  // Too late.
  const late = (await run('ospeli_budgets_actual_record', { entries: [{ lineId: UTIL, month: 11, amount: 901 }], source: 'entered' })).entryIds[0];
  jump(UNDO_MINUTES + 1);
  await assert.rejects(run('ospeli_finance_undo', { entryId: late }), (e) => code('conflict')(e) && /finance officer/.test(e.message), 'after the window, the finance officer puts it right');
  // Wrong role, agent, made-up id, unknown field.
  const fresh = (await run('ospeli_budgets_actual_record', { entries: [{ lineId: UTIL, month: 11, amount: 902 }], source: 'entered' })).entryIds[0];
  await assert.rejects(run('ospeli_finance_undo', { entryId: fresh }, FIN), code('forbidden'));
  await assert.rejects(run('ospeli_finance_undo', { entryId: fresh }, 'ward-nurse'), code('forbidden'));
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'].map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'undo-bot', role: HOLDER, wards: ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'], days: 30 }, 'coo');
  const n = (await core.events()).length; const p = (await core.proposals()).length;
  await assert.rejects(run('ospeli_finance_undo', { entryId: fresh }, { type: 'agent', agent: 'undo-bot', role: HOLDER }), code('forbidden'), 'people only');
  assert.equal((await core.proposals()).length, p, 'nothing queued');
  await assert.rejects(run('ospeli_finance_undo', { entryId: 'be-99999' }), (e) => code('not-found')(e) && !/be-99999/.test(e.message), 'a made-up id, not echoed');
  await assert.rejects(run('ospeli_finance_undo', { entryId: fresh, reason: 'x' }), code('invalid-input'), 'a field it does not know');
  await assert.rejects(run('ospeli_finance_undo', { entryId: 'Jane Doe 555-0101' }), code('invalid-input'), 'not an entry id');
  assert.equal((await core.events()).length, n, 'nothing was saved by the refusals');
  assert.equal((await run('ospeli_finance_undo', { entryId: fresh })).status, 'done', 'the holder still can');
});
