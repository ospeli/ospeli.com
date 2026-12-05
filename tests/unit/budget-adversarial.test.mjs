// Adversarial tests for the shared budget line (core/budgets.js, core/budget-commands.js; branch
// core/budget-b, ospeli/ospeli#280): agents under every role, odd money, the currency moving under
// entries, writes after a line is closed, an edited or merged log, two writes at once, roles per
// budget holder and the KPI definitions. Synthetic data only: every amount and id is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, listCommands, commandByName, describeCommand, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as B from '../../web/app/core/budgets.js';
import { budgetCommands } from '../../web/app/core/budget-commands.js';

const END = '2026-11-06T18:00:00.000Z'; // financial month 11 of 2026 on the example site
const FIN = 'finance-officer';
const WARDS = ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'];
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const MED = 'bl-2026-supplies-dept-medicine';
const MEDS = 'bl-2026-medicines-dept-medicine';
const OLD = 'bl-2025-supplies-dept-medicine';

async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END, modules: false });
  const run = (name, input, who = FIN, opts) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who, opts);
  return { core, run };
}
const budgetEvents = async (core) => (await core.events()).filter((e) => e.type.startsWith('budget.'));
const writes = () => listCommands().filter((c) => c.name.startsWith('ospeli_budgets_') && c.kind === 'write').map((c) => commandByName(c.name));
const raw = (type, subject, data, seq, at = END) => ({ type, subject, actorRole: FIN, at, seq, data });
const ent = (lineId, extra) => { const [, y, rest] = /^bl-(\d{4})-(.+)$/.exec(lineId); const cat = B.CATEGORIES.find((c) => rest.startsWith(`${c.id}-`)).id;
  return { lineId, costCentreId: rest.slice(cat.length + 1), category: cat, year: Number(y), currency: 'XXX', ...extra }; };

// A site with a budget, a commitment, an actual and last year's line, for the inputs below.
async function seeded() {
  const s = await site();
  await s.run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 120000 });
  await s.run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2025, split: 'even', total: 12000 });
  s.commit = (await s.run('ospeli_budgets_commitment_record', { lineId: MED, month: 11, amount: 5000 })).entryId;
  s.actual = (await s.run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: 700 }], source: 'entered' })).entryIds[0];
  return s;
}
const inputs = (s) => ({
  ospeli_budgets_settings_set: { currency: 'XXX', yearStartMonth: 1 },
  ospeli_budgets_set: { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 240000, expectedRevision: 1 },
  ospeli_budgets_actual_record: { entries: [{ lineId: MED, month: 11, amount: 11 }], source: 'entered' },
  ospeli_budgets_commitment_record: { lineId: MED, month: 11, amount: 13 },
  ospeli_budgets_commitment_release: { commitmentId: s.commit, amount: 1, reason: 'Cancelled' },
  ospeli_budgets_correct: { entryId: s.actual, reason: 'Wrong amount' },
  ospeli_budgets_close: { lineId: OLD },
});

test('agents under every role: precheck and run refuse every people-only write; only sheet spend is ever proposed', async () => {
  const s = await seeded();
  const { core, run } = s;
  const all = inputs(s);
  assert.deepEqual(Object.keys(all).sort(), writes().map((c) => c.name).sort(), 'every budget write is covered here');
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(WARDS.map((w) => [w, true])) }, 'coo');
  const before = (await budgetEvents(core)).length;
  let n = 0;
  for (const cmd of writes()) {
    for (const role of cmd.roles) {
      const name = `adv-agent-${n++}`;
      await run('ospeli_agents_add', { name, role, wards: WARDS, days: 30 }, 'coo');
      const bot = { type: 'agent', role, agent: name };
      const input = all[cmd.name];
      const what = `${cmd.name} as ${role}`;
      // precheck and run, called straight (as a proposal check or another caller would).
      await assert.rejects(cmd.precheck(core, input, { actor: bot, wards: new Set(WARDS) }), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true, `${what}: precheck`);
      await assert.rejects(cmd.run(core, input, { actor: bot, wards: new Set(WARDS) }), code('forbidden'), `${what}: run`);
      // Through the command layer, also as a dry run: refused, nothing queued.
      const pending = (await core.proposals()).length;
      for (const opts of [{}, { dryRun: true }]) await assert.rejects(run(cmd.name, input, bot, opts), code('forbidden'), `${what} ${JSON.stringify(opts)}`);
      assert.equal((await core.proposals()).length, pending, `${what}: nothing queued`);
      // Sheet spend is the one write an agent may propose: never run straight.
      if (cmd.name === 'ospeli_budgets_actual_record') {
        const sheet = { ...input, source: 'sheet' };
        await cmd.precheck(core, sheet, { actor: bot, wards: new Set(WARDS) });
        await assert.rejects(cmd.run(core, sheet, { actor: bot, wards: new Set(WARDS) }), code('forbidden'), `${what}: a sheet entry is never run by an agent`);
        assert.equal((await run(cmd.name, sheet, bot)).status, 'proposed', what);
      }
    }
  }
  assert.equal((await budgetEvents(core)).length, before, 'no agent saved anything');
  // The registry says so to an agent reading commands.json.
  assert.match(describeCommand('ospeli_budgets_actual_record').witnessSteps.note, /people only: a person who was there records this/);
  assert.equal(describeCommand('ospeli_budgets_commitment_record').agentsMayCall, false);
});

test('money: fractional, negative, huge, string, NaN, Infinity and -0 are refused by every amount field, and nothing is saved', async () => {
  const s = await seeded();
  const { core, run } = s;
  const before = (await budgetEvents(core)).length;
  const odd = [0.5, 99.99, -0, -1, -500, B.MAX_AMOUNT + 1, Number.MAX_SAFE_INTEGER, 2 ** 53 + 2, 1e300, '12', '1e3', NaN, Infinity, -Infinity, null, true, [5], { n: 5 }];
  const at = {
    actual: (a) => run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: a }], source: 'entered' }),
    commit: (a) => run('ospeli_budgets_commitment_record', { lineId: MED, month: 11, amount: a }),
    release: (a) => run('ospeli_budgets_commitment_release', { commitmentId: s.commit, amount: a, reason: 'Cancelled' }),
    correct: (a) => run('ospeli_budgets_correct', { entryId: s.actual, reason: 'Wrong amount', amount: a }),
    total: (a) => run('ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2026, split: 'even', total: a }),
    month: (a) => run('ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2026, split: 'given', months: [a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }),
  };
  for (const [field, send] of Object.entries(at)) {
    for (const a of odd) {
      if (field === 'total' && a === B.MAX_AMOUNT + 1) continue; // a year total may be up to 12 months' worth
      if (Object.is(a, -0) && (field === 'total' || field === 'month')) continue; // 0 is a budget
      await assert.rejects(send(a), code('invalid-input'), `${field} ${String(a)}`);
    }
  }
  assert.equal((await budgetEvents(core)).length, before, 'nothing was saved');
  // -0 is 0, never a negative zero stored.
  const z = await run('ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2026, split: 'even', total: -0 });
  assert.ok(z.months.every((m) => Object.is(m, 0)), 'no -0 in the months');
  // The schema answers the same for a value an import or another device sends straight to the reader.
  for (const a of [NaN, Infinity, 1.5, '3', -1]) {
    const d = B.deriveBudgets([raw('budget.actual-recorded', 'be-00001', ent(MED, { month: 1, amount: a, source: 'entered' }), 1)]);
    assert.deepEqual([d.problems, d.entries.size, d.lines.size], [1, 0, 0], `reader: ${String(a)}`);
  }
});

test('money: huge totals stay exact; a year of the site is capped, so the KPI sums never pass 2^53', async () => {
  // 10 lines at the line cap would add up past 2^53 (9.0e15). The reader leaves out what passes the year cap.
  const evs = []; let k = 0;
  for (const cc of ['dept-medicine', 'dept-surgery', 'dept-imaging', 'dept-estates', 'store-main', 'ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2']) {
    for (let i = 0; i < 1000; i++) evs.push(raw('budget.actual-recorded', `be-${String(++k).padStart(5, '0')}`, ent(`bl-2026-supplies-${cc}`, { month: 1, amount: B.MAX_AMOUNT, source: 'sheet' }), k));
  }
  const d = B.deriveBudgets(evs);
  const total = [...d.lines.values()].reduce((s, l) => s + l.actualTotal, 0);
  assert.ok(total <= B.MAX_YEAR_TOTAL, `a year holds at most ${B.MAX_YEAR_TOTAL}, not ${total}`);
  assert.ok(d.problems > 0, 'what passed the cap was left out and counted');
  const kp = B.budgetKpis(d, { year: 2026, month: 12 });
  for (const v of [kp['budget-variance-ytd'].actual, kp['budget-variance-ytd'].variance]) assert.ok(Number.isSafeInteger(v), String(v));
  // The command refuses what would pass the year cap, before saving.
  const { core, run } = await site();
  const big = (cc) => ({ entries: Array.from({ length: 100 }, (_, i) => ({ lineId: `bl-2026-supplies-${cc}`, month: (i % 12) + 1, amount: B.MAX_AMOUNT })), source: 'sheet', again: true });
  for (let i = 0; i < 10; i++) await run('ospeli_budgets_actual_record', big('dept-medicine'));
  await assert.rejects(run('ospeli_budgets_actual_record', big('dept-surgery')), (e) => code('invalid-input')(e) && /year 2026/.test(e.message));
  assert.equal(B.deriveBudgets(await budgetEvents(core)).problems, 0);
});

test('currency: it cannot change after entries, by the command or by an edited log; amounts in another currency are left out', async () => {
  const { core, run } = await seeded();
  for (const c of ['EUR', 'XTS']) await assert.rejects(run('ospeli_budgets_settings_set', { currency: c, yearStartMonth: 1 }), code('conflict'), c);
  for (const [name, input] of [
    ['ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: 1 }], source: 'entered', currency: 'EUR' }],
    ['ospeli_budgets_commitment_record', { lineId: MED, month: 11, amount: 1, currency: 'EUR' }],
    ['ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2026, split: 'even', total: 12, currency: 'EUR' }],
  ]) await assert.rejects(run(name, input), code('conflict'), name);
  // An edited log: a currency set after the entries, then an amount in it. Both are left out.
  const evs = await budgetEvents(core);
  const before = B.deriveBudgets(evs);
  const seq = Math.max(...evs.map((e) => e.seq)) + 1;
  const after = B.deriveBudgets([...evs,
    raw('budget.settings-set', B.SETTINGS_SUBJECT, { currency: 'EUR', yearStartMonth: 4 }, seq),
    raw('budget.actual-recorded', 'be-09001', { ...ent(MED, { month: 11, amount: 999, source: 'entered' }), currency: 'EUR' }, seq + 1),
  ]);
  assert.equal(after.settings.currency, 'XXX');
  assert.equal(after.settings.yearStartMonth, 1);
  assert.equal(after.problems, before.problems + 2);
  assert.equal(after.lines.get(MED).actualTotal, before.lines.get(MED).actualTotal);
});

test('writes after close: every write on a closed line is refused, and an entry slipped in after closing is left out', async () => {
  const { core, run } = await site();
  await run('ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2025, split: 'even', total: 1200 });
  const L = 'bl-2025-supplies-ward-a1';
  const c = (await run('ospeli_budgets_commitment_record', { lineId: L, month: 12, amount: 50 })).entryId;
  const a = (await run('ospeli_budgets_actual_record', { entries: [{ lineId: L, month: 12, amount: 70 }], source: 'entered' })).entryIds[0];
  await run('ospeli_budgets_close', { lineId: L });
  const n = (await budgetEvents(core)).length;
  for (const [name, input] of [
    ['ospeli_budgets_set', { costCentreId: 'ward-a1', category: 'supplies', year: 2025, split: 'even', total: 2400, expectedRevision: 1 }],
    ['ospeli_budgets_actual_record', { entries: [{ lineId: L, month: 1, amount: 1 }], source: 'sheet' }],
    ['ospeli_budgets_actual_record', { entries: [{ lineId: 'bl-2025-supplies-ward-a2', month: 1, amount: 1 }, { lineId: L, month: 1, amount: 1 }], source: 'entered' }],
    ['ospeli_budgets_commitment_record', { lineId: L, month: 2, amount: 1 }],
    ['ospeli_budgets_commitment_release', { commitmentId: c, reason: 'Cancelled' }],
    ['ospeli_budgets_correct', { entryId: a, reason: 'Wrong amount', amount: 1 }],
    ['ospeli_budgets_close', { lineId: L }],
  ]) {
    await assert.rejects(run(name, input), (e) => code('conflict')(e) && /closed/.test(e.message), name);
    await assert.rejects(commandByName(name).precheck(core, input, { actor: human(FIN) }), code('conflict'), `${name} precheck`);
  }
  assert.equal((await budgetEvents(core)).length, n, 'a batch with one closed line saves none of it');
  // An edited or merged log: entries after the close are left out, whatever their kind.
  const evs = await budgetEvents(core);
  let seq = Math.max(...evs.map((e) => e.seq));
  const late = [
    raw('budget.actual-recorded', 'be-09001', ent(L, { month: 12, amount: 5, source: 'entered' }), ++seq),
    raw('budget.commitment-recorded', 'be-09002', ent(L, { month: 12, amount: 5 }), ++seq),
    raw('budget.commitment-released', 'be-09003', { commitmentId: c, amount: 50, currency: 'XXX', reason: 'Cancelled' }, ++seq),
    raw('budget.entry-reversed', 'be-09004', { reverses: a, amount: 70, currency: 'XXX', reason: 'Other' }, ++seq),
    raw('budget.set', L, { costCentreId: 'ward-a1', category: 'supplies', year: 2025, months: Array(12).fill(1), currency: 'XXX' }, ++seq),
    raw('budget.line-closed', L, { costCentreId: 'ward-a1', category: 'supplies', year: 2025 }, ++seq),
  ];
  const d = B.deriveBudgets([...evs, ...late]);
  assert.equal(d.problems, late.length);
  const line = d.lines.get(L);
  assert.deepEqual([line.actualTotal, B.openCommitments(line), line.months[0]], [70, 50, 100]);
});

test('replay: an event duplicated by a merge counts once, and the revision does not move', async () => {
  const { core } = await seeded();
  const evs = await budgetEvents(core);
  const once = B.deriveBudgets(evs);
  const twice = B.deriveBudgets([...evs, ...evs.map((e) => ({ ...e, seq: e.seq + 10000 }))]);
  assert.equal(twice.problems, evs.length, 'every copy is left out and counted');
  assert.equal(twice.lines.get(MED).revision, once.lines.get(MED).revision, 'a copied budget is not a new revision');
  for (const id of [MED, OLD]) {
    const [a, b] = [once.lines.get(id), twice.lines.get(id)];
    assert.deepEqual([b.actualTotal, B.openCommitments(b), b.months], [a.actualTotal, B.openCommitments(a), a.months], id);
  }
  assert.equal(twice.entries.size, once.entries.size);
});

test('replay: events out of order are left out, never guessed; lines that do not touch each other read the same in any order', async () => {
  const c = raw('budget.commitment-recorded', 'be-00001', ent(MED, { month: 3, amount: 900 }), 1);
  const rel = raw('budget.commitment-released', 'be-00002', { commitmentId: 'be-00001', amount: 400, currency: 'XXX', reason: 'Cancelled' }, 2);
  const a = raw('budget.actual-recorded', 'be-00003', ent(MED, { month: 3, amount: 300, source: 'entered' }), 3);
  const rev = raw('budget.entry-reversed', 'be-00004', { reverses: 'be-00003', amount: 300, currency: 'XXX', reason: 'Recorded twice' }, 4);
  const inOrder = B.deriveBudgets([c, rel, a, rev]);
  assert.deepEqual([inOrder.problems, B.openCommitments(inOrder.lines.get(MED)), inOrder.lines.get(MED).actualTotal], [0, 500, 0]);
  // The release and the reversal before what they act on: left out, the entries count in full.
  const swapped = B.deriveBudgets([rel, rev, c, a]);
  assert.deepEqual([swapped.problems, B.openCommitments(swapped.lines.get(MED)), swapped.lines.get(MED).actualTotal], [2, 900, 300]);
  // A close before the line's entries: the entries are left out.
  const close = raw('budget.line-closed', OLD, { costCentreId: 'dept-medicine', category: 'supplies', year: 2025 }, 0);
  const early = B.deriveBudgets([close, raw('budget.actual-recorded', 'be-00010', ent(OLD, { month: 12, amount: 8, source: 'entered' }), 5)]);
  assert.deepEqual([early.problems, early.lines.get(OLD).actualTotal], [1, 0]);
  // Two lines' events interleaved either way give the same numbers.
  const x = [raw('budget.actual-recorded', 'be-00020', ent(MED, { month: 1, amount: 11, source: 'entered' }), 1), raw('budget.actual-recorded', 'be-00021', ent(MED, { month: 2, amount: 13, source: 'entered' }), 2)];
  const y = [raw('budget.actual-recorded', 'be-00022', ent(MEDS, { month: 1, amount: 17, source: 'entered' }), 3), raw('budget.commitment-recorded', 'be-00023', ent(MEDS, { month: 1, amount: 19 }), 4)];
  const k1 = B.budgetKpis(B.deriveBudgets([...x, ...y]), { year: 2026, month: 12 });
  const k2 = B.budgetKpis(B.deriveBudgets([y[0], x[1], y[1], x[0]]), { year: 2026, month: 12 });
  assert.deepEqual(k1, k2);
});

test('variance, available and over budget are never stored: no event carries them, and a forged one changes nothing', async () => {
  const { core, run } = await seeded();
  await run('ospeli_budgets_commitment_release', { commitmentId: (await run('ospeli_budgets_commitment_record', { lineId: MED, month: 10, amount: 77 })).entryId, reason: 'Cancelled' });
  const evs = await budgetEvents(core);
  const words = /variance|available|over|pct|percent|ytd|committedOpen|actualTotal|spentShare/i;
  for (const e of evs) assert.deepEqual(Object.keys(e.data || {}).filter((k) => words.test(k)), [], `${e.type} stores no derived number`);
  const audit = (await core.auditLog()).filter((x) => String(x.action).startsWith('budget.'));
  for (const x of audit) assert.deepEqual(Object.keys(x.detail || {}).filter((k) => /variance|available|over/i.test(k)), [], x.action);
  // A forged set carrying a variance or an available figure: the extra fields are not read.
  const forged = evs.map((e) => (e.type === 'budget.set' ? { ...e, data: { ...e.data, variance: 999999, available: -1, overBudget: true } } : e));
  const [a, b] = [B.deriveBudgets(evs), B.deriveBudgets(forged)];
  assert.deepEqual(B.budgetKpis(a, { year: 2026, month: 11 }), B.budgetKpis(b, { year: 2026, month: 11 }));
  const row = (await run('ospeli_budgets_list', { format: 'detailed' })).lines.find((l) => l.lineId === MED);
  assert.equal(row.available, 120000 - 700 - 5000, 'worked out when asked');
  assert.equal(row.ytd.variance, row.ytd.budget - row.ytd.actual);
});

test('two writes at once: different spend both saved with their own ids; a full release twice and a close against spend are one-way', async () => {
  const { core, run } = await seeded();
  const r = await Promise.allSettled([
    run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: 101 }], source: 'entered' }),
    run('ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: 202 }], source: 'entered' }),
    run('ospeli_budgets_commitment_record', { lineId: MED, month: 11, amount: 303 }),
  ]);
  assert.deepEqual(r.map((x) => x.status), ['fulfilled', 'fulfilled', 'fulfilled']);
  const ids = (await budgetEvents(core)).filter((e) => e.subject.startsWith('be-')).map((e) => e.subject);
  assert.equal(new Set(ids).size, ids.length, 'no id used twice');
  const c = (await run('ospeli_budgets_commitment_record', { lineId: MED, month: 9, amount: 400 })).entryId;
  const rel = await Promise.allSettled([1, 2].map(() => run('ospeli_budgets_commitment_release', { commitmentId: c, reason: 'Cancelled' })));
  assert.deepEqual(rel.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
  // A close and an entry on the same line at once: the entry is before the close or refused, never after it.
  const race = await Promise.allSettled([
    run('ospeli_budgets_close', { lineId: OLD }),
    run('ospeli_budgets_actual_record', { entries: [{ lineId: OLD, month: 12, amount: 9 }], source: 'entered' }),
  ]);
  assert.equal(race[0].status, 'fulfilled');
  const evs = await budgetEvents(core);
  const closedAt = evs.find((e) => e.type === 'budget.line-closed').seq;
  assert.ok(evs.every((e) => !(e.data?.lineId === OLD && e.seq > closedAt)), 'nothing on the line after its close');
  assert.equal(B.deriveBudgets(evs).problems, 0);
  const settings = await Promise.allSettled([1, 2].map(() => run('ospeli_budgets_settings_set', { currency: 'XXX', yearStartMonth: 1 })));
  assert.deepEqual(settings.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
});

test('roles per budget holder: a module\'s role records only on its categories; a batch with one line it may not touch saves nothing', async () => {
  const pack = { id: 'stores', BUDGET_CATEGORIES: { supplies: { roles: { read: ['storekeeper'], spend: ['supply-manager'], commit: ['supply-manager'] } } } };
  const CMDS = Object.fromEntries(budgetCommands([pack]).map((c) => [c.name, c]));
  // The way the command layer runs a person's call: schema, role list, run.
  const call = async (core, name, input, role) => {
    const c = CMDS[name];
    const errs = validate(c.input, input);
    if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
    if (!c.roles.includes(role)) throw new CommandError('forbidden', `${role} cannot run ${name}`);
    return c.run(core, input, { actor: human(role), wards: null });
  };
  const { core, run } = await site();
  await run('ospeli_budgets_set', { costCentreId: 'dept-medicine', category: 'supplies', year: 2026, split: 'even', total: 1200 });
  const n0 = (await budgetEvents(core)).length;
  await call(core, 'ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: 5 }], source: 'entered' }, 'supply-manager');
  await assert.rejects(call(core, 'ospeli_budgets_actual_record', { entries: [{ lineId: MEDS, month: 11, amount: 5 }], source: 'entered' }, 'supply-manager'), code('forbidden'), 'not on medicines');
  await assert.rejects(call(core, 'ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: 6 }, { lineId: MEDS, month: 11, amount: 6 }], source: 'entered' }, 'supply-manager'), code('forbidden'));
  await assert.rejects(call(core, 'ospeli_budgets_actual_record', { entries: [{ lineId: MED, month: 11, amount: 7 }], source: 'entered' }, 'storekeeper'), code('forbidden'), 'reading is not recording');
  const cm = (await call(core, 'ospeli_budgets_commitment_record', { lineId: MEDS, month: 11, amount: 9 }, FIN)).entryId;
  await assert.rejects(call(core, 'ospeli_budgets_commitment_release', { commitmentId: cm, reason: 'Cancelled' }, 'supply-manager'), code('forbidden'), 'a supplies holder does not release a medicines commitment');
  for (const name of ['ospeli_budgets_set', 'ospeli_budgets_correct', 'ospeli_budgets_close', 'ospeli_budgets_settings_set']) {
    assert.deepEqual(CMDS[name].roles, [FIN], `${name}: a module never gets it`);
  }
  assert.ok(CMDS.ospeli_budgets_list.roles.includes('storekeeper'));
  assert.ok(!CMDS.ospeli_budgets_list.roles.includes('ward-nurse'), 'a role with no budget reads none');
  assert.equal((await budgetEvents(core)).length, n0 + 2, 'only the allowed spend and the finance commitment were saved');
});

test('KPI definitions: every KPI the command answers has its written definition, unit and source, and every published one is answered', async () => {
  const { run } = await seeded();
  const out = await run('ospeli_budgets_kpis', {}, 'coo');
  assert.deepEqual(out.kpis.map((k) => k.id), B.BUDGET_KPIS.map((k) => k.id));
  for (const k of out.kpis) {
    for (const key of ['id', 'name', 'unit', 'definition', 'source']) assert.ok(typeof k[key] === 'string' && k[key].trim().length > 1, `${k.id}.${key}`);
    assert.ok(k.definition.length > 60, `${k.id}: a definition, not a label`);
    assert.match(k.source, /local definition/i);
    assert.ok(k.value && typeof k.value === 'object', `${k.id}: answered`);
  }
  assert.match(B.BUDGET_KPIS.find((k) => k.id === 'budget-lines-over').definition, /example setting/, 'the 5 per cent is said to be an example');
  // The registry's description of the KPI read names the KPIs.
  assert.match(describeCommand('ospeli_budgets_kpis').summary, /definition/);
});

// The command never saves what replay leaves out (lead's read of #280): for every sequence the
// command accepts, deriveBudgets reports 0 problems.
test('replay matches the command: a line id with a year outside 2000 to 2100 is refused, never saved', async () => {
  const { core, run } = await site();
  for (const y of [1999, 2101, 1000, 9999]) {
    const lineId = `bl-${y}-supplies-dept-medicine`;
    await assert.rejects(run('ospeli_budgets_actual_record', { entries: [{ lineId, month: 1, amount: 100 }], source: 'entered' }), code('not-found'), `actual ${y}`);
    await assert.rejects(run('ospeli_budgets_commitment_record', { lineId, month: 1, amount: 100 }), code('not-found'), `commitment ${y}`);
    await assert.rejects(run('ospeli_budgets_close', { lineId }), code('not-found'), `close ${y}`);
  }
  for (const y of [2000, 2100]) await run('ospeli_budgets_actual_record', { entries: [{ lineId: `bl-${y}-supplies-dept-medicine`, month: 1, amount: 100 }], source: 'entered' });
  const d = B.deriveBudgets(await budgetEvents(core));
  assert.equal(d.problems, 0);
  assert.equal(d.entries.size, 2);
});

test('replay matches the command: a correction with a new amount keeps the year cap (counted on gross amounts) and the line cap', async () => {
  const { core, run } = await site();
  const full = { entries: Array.from({ length: 100 }, (_, i) => ({ lineId: MED, month: (i % 12) + 1, amount: B.MAX_AMOUNT })), source: 'sheet', again: true };
  let ids = [];
  for (let i = 0; i < 10; i++) ids = (await run('ospeli_budgets_actual_record', full)).entryIds;
  // The year's spend is at the cap: the reversal does not give room back on replay, so a new amount is refused.
  await assert.rejects(run('ospeli_budgets_correct', { entryId: ids[0], reason: 'Wrong amount', amount: 1 }), (e) => code('invalid-input')(e) && /year 2026/.test(e.message));
  // Reversing alone is fine.
  await run('ospeli_budgets_correct', { entryId: ids[0], reason: 'Recorded twice' });
  assert.equal(B.deriveBudgets(await budgetEvents(core)).problems, 0);
  // Commitments: the same rule on the committed total.
  const s = await site();
  const c = [];
  for (let i = 0; i < 1000; i++) c.push((await s.run('ospeli_budgets_commitment_record', { lineId: MED, month: (i % 12) + 1, amount: B.MAX_AMOUNT, again: true })).entryId);
  await assert.rejects(s.run('ospeli_budgets_correct', { entryId: c[0], reason: 'Wrong amount', amount: 5 }), (e) => code('invalid-input')(e) && /year 2026/.test(e.message));
  assert.equal(B.deriveBudgets(await budgetEvents(s.core)).problems, 0);
  // Below the caps a correction with a new amount is saved, and replay agrees.
  const t = await seeded();
  await t.run('ospeli_budgets_correct', { entryId: t.actual, reason: 'Wrong amount', amount: 900, month: 10 });
  await t.run('ospeli_budgets_correct', { entryId: t.commit, reason: 'Wrong amount', amount: 4000 });
  assert.equal(B.deriveBudgets(await budgetEvents(t.core)).problems, 0);
});
