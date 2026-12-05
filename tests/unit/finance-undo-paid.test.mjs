// Finance and budgets (module finance, area D1): lane C run 6's red on ospeli/ospeli#297, pinned at
// the command before the fix. Undo after "paid" dropped the order: the holder records an order, then
// spend for it, marks the order paid (a release, "Spent: the actual is recorded"), then taps Undo. The
// spend was reversed but the release was not, so the purchase left both committed and spent.
// Fix pinned here: Undo of spend that paid an order takes back the release with it (releaseIds), so
// every figure is as it was before the spend and the order is open again; without releaseIds the
// command refuses and names the release, and nothing is saved. Only a "paid" release of the same line,
// recorded as the same role after the spend and within the Undo window, can go with it.
// Synthetic data only: every amount here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { deriveBudgets } from '../../web/app/core/budgets.js';
import { UNDO_MINUTES } from '../../web/app/modules/finance/logic.js';

const END = '2026-11-06T18:00:00.000Z';
const HOLDER = 'budget-holder';
const FIN = 'finance-officer';
const UTIL = 'bl-2026-utilities-dept-estates';
const ESTATES = 'bl-2026-equipment-repairs-dept-estates';
const PAID = 'Spent: the actual is recorded';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const run = (name, input, who = HOLDER) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  const jump = (minutes) => { t += minutes * 60e3; };
  return { core, run, jump };
}
const lineOf = async (run, id) => (await run('ospeli_finance_my_lines', { costCentreId: 'dept-estates' })).lines.find((l) => l.lineId === id);
const spend = async (run, lineId, amount, who) => (await run('ospeli_budgets_actual_record', { entries: [{ lineId, month: 11, amount }], source: 'entered' }, who)).entryIds[0];
const order = async (run, lineId, amount) => (await run('ospeli_budgets_commitment_record', { lineId, month: 11, amount })).entryId;
const release = async (run, commitmentId, amount, reason = PAID, who) => (await run('ospeli_budgets_commitment_release', { commitmentId, amount, reason }, who)).entryId;

test('Undo after "paid": the spend and the release it made go back together; every figure is as before the spend and the order is open again', async () => {
  const { core, run } = await site();
  assert.ok(commandByName('ospeli_finance_undo').input.properties.releaseIds, 'Undo takes the release a spend made (releaseIds)');
  assert.ok(commandByName('ospeli_finance_undo').input.properties.releaseIds.maxItems > 0, 'a closed list');
  const o = await order(run, UTIL, 40000);
  const before = await lineOf(run, UTIL);
  const s = await spend(run, UTIL, 40000);
  const r = await release(run, o, 40000);
  const paid = await lineOf(run, UTIL);
  assert.equal(paid.month.committed, before.month.committed - 40000, 'paid: the order left committed');

  // Without the release, Undo would drop the order: refused, the release named, nothing saved.
  const n = (await core.events()).length;
  await assert.rejects(run('ospeli_finance_undo', { entryId: s }), (e) => code('conflict')(e) && /paid an order/.test(e.message) && e.detail?.releaseIds?.includes(r), 'refused and names the release');
  assert.equal((await core.events()).length, n, 'nothing saved by the refusal');

  const out = await run('ospeli_finance_undo', { entryId: s, releaseIds: [r] });
  assert.equal(out.status, 'done');
  assert.deepEqual(out.releasesUndone, [r]);
  const after = await lineOf(run, UTIL);
  assert.deepEqual(after.month, before.month, 'every month figure is as before the spend: the order is committed again');
  assert.deepEqual(after.ytd, before.ytd, 'and the year to date');
  assert.ok(after.openOrders.some((x) => x.entryId === o && x.open === 40000), 'the order is open again, in full');
  const evs = await core.events();
  const revs = evs.filter((e) => e.type === 'budget.entry-reversed' && [s, r].includes(e.data.reverses));
  assert.equal(revs.length, 2, 'one reversing entry each for the release and the spend');
  assert.ok(revs.every((e) => e.actorRole === HOLDER));
  assert.equal(deriveBudgets(evs).problems, deriveBudgets(evs.filter((e) => !revs.includes(e))).problems, 'the shared object reads both reversals as its own');
  await assert.rejects(run('ospeli_finance_undo', { entryId: s, releaseIds: [r] }), code('conflict'), 'once');
});

test('Undo after "paid" for part of an order: the 200 released goes back and the order is open for its full 500 again', async () => {
  const { run } = await site();
  const o = await order(run, UTIL, 50000);
  const before = await lineOf(run, UTIL);
  const s = await spend(run, UTIL, 20000);
  const r = await release(run, o, 20000);
  assert.equal((await lineOf(run, UTIL)).openOrders.find((x) => x.entryId === o).open, 30000);
  await run('ospeli_finance_undo', { entryId: s, releaseIds: [r] });
  const after = await lineOf(run, UTIL);
  assert.deepEqual(after.month, before.month);
  assert.equal(after.openOrders.find((x) => x.entryId === o).open, 50000);
});

test('Undo with releaseIds refuses a release that the spend did not make, and saves nothing', async () => {
  const { core, run, jump } = await site();
  const count = async () => (await core.events()).length;
  // A release recorded before the spend.
  const o1 = await order(run, UTIL, 10000);
  const early = await release(run, o1, 10000);
  const s1 = await spend(run, UTIL, 10000);
  let n = await count();
  await assert.rejects(run('ospeli_finance_undo', { entryId: s1, releaseIds: [early] }), code('conflict'), 'a release from before the spend');
  // A cancelled order is not a payment.
  const o2 = await order(run, UTIL, 11000);
  const s2 = await spend(run, UTIL, 11000);
  const cancelled = await release(run, o2, 11000, 'Cancelled');
  await assert.rejects(run('ospeli_finance_undo', { entryId: s2, releaseIds: [cancelled] }), code('conflict'), 'a cancelled order');
  assert.equal((await run('ospeli_finance_undo', { entryId: s2 })).status, 'done', 'a cancel after the spend does not block a plain Undo');
  // Another line's order.
  const o3 = await order(run, ESTATES, 12000);
  const s3 = await spend(run, UTIL, 12000);
  const other = await release(run, o3, 12000);
  n = await count();
  await assert.rejects(run('ospeli_finance_undo', { entryId: s3, releaseIds: [other] }), code('conflict'), 'a release on another line');
  assert.equal((await run('ospeli_finance_undo', { entryId: s3 })).status, 'done', 'another line\'s payment does not block a plain Undo');
  // The finance officer's release.
  const o4 = await order(run, UTIL, 13000);
  const s4 = await spend(run, UTIL, 13000);
  const theirs = await release(run, o4, 13000, PAID, FIN);
  n = await count();
  await assert.rejects(run('ospeli_finance_undo', { entryId: s4, releaseIds: [theirs] }), code('forbidden'), 'only a release recorded as your own role');
  assert.equal(await count(), n, 'nothing saved');
  // Not a release, made-up, repeated, on an order.
  await assert.rejects(run('ospeli_finance_undo', { entryId: s4, releaseIds: [s4] }), code('conflict'), 'the spend itself is not a release');
  await assert.rejects(run('ospeli_finance_undo', { entryId: s4, releaseIds: ['be-99999'] }), (e) => code('not-found')(e) && !/be-99999/.test(e.message), 'made-up, not echoed');
  const o5 = await order(run, UTIL, 14000);
  const s5 = await spend(run, UTIL, 14000);
  const r5 = await release(run, o5, 14000);
  n = await count();
  await assert.rejects(run('ospeli_finance_undo', { entryId: s5, releaseIds: [r5, r5] }), code('invalid-input'), 'each release once');
  await assert.rejects(run('ospeli_finance_undo', { entryId: o5, releaseIds: [r5] }), code('conflict'), 'releaseIds go with spend, not with an order');
  // Too late: the release is past the window as well.
  jump(UNDO_MINUTES + 1);
  await assert.rejects(run('ospeli_finance_undo', { entryId: s5, releaseIds: [r5] }), (e) => code('conflict')(e) && /finance officer/.test(e.message));
  assert.equal(await count(), n, 'nothing saved by these refusals');
});
