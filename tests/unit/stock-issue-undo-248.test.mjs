// Issue ospeli/ospeli#248 item 3: "Issue all 12 items as picked" had no Undo. An issue tapped by
// mistake can now be undone for a few minutes by a person (ospeli_stock_issue_undo): the stock goes
// back to the store, the request waits again, and both the issue and the undo stay in the log (a
// new event, stock.issue-undone; nothing is edited or removed). Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { ROLES } from '../../web/app/core/model.js';
import { stockCommands, STOCK_EVENT_TYPES } from '../../web/app/core/stock-commands.js';
import { STOCK_VERBS, stockCatalogue, deriveStock, fillRate, requestWait, ISSUE_UNDO_MINUTES } from '../../web/app/core/stock.js';

const END = '2026-11-06T18:00:00.000Z';
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const ROLE_IDS = ROLES.map((r) => r.id);
const all = (roles) => Object.fromEntries(STOCK_VERBS.map((v) => [v, roles[v] || roles.rest]));
const PACK = {
  id: 'teststores',
  STOCK_CATEGORIES: {
    supplies: { name: 'Supplies', roles: all({ rest: ['estates-tech'], count: ['ward-nurse', 'estates-tech'], request: ['ward-nurse'], use: ['ward-nurse'], transfer: ['estates-tech', 'ward-nurse'], release: ['ops-manager'], levels: ['ops-manager'], itemAdd: ['ops-manager'] }) },
  },
  STOCK_ITEMS: [
    { id: 'gloves-m', name: 'Examination gloves, medium', unit: 'box of 100', category: 'supplies', tracer: true },
    { id: 'syringe-5', name: 'Syringe 5 ml', unit: 'box of 100', category: 'supplies' },
    { id: 'saline-500', name: 'Saline 500 ml', unit: 'bag', category: 'supplies', batched: true },
  ],
};
const CAT = stockCatalogue([PACK], ROLE_IDS);
const CMDS = Object.fromEntries(stockCommands([PACK]).map((c) => [c.name, c]));
async function run(core, name, input, role) {
  const c = CMDS[`ospeli_stock_${name}`];
  assert.ok(c, `there is a command ospeli_stock_${name}`);
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
  if (!c.roles.includes(role)) throw new CommandError('forbidden', `${role} cannot run ${name}`);
  return c.run(core, input, { actor: human(role), wards: null });
}
async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END, modules: false });
  core.skip = (ms) => { t += ms; };
  return core;
}
const WARD = 'ward-a1'; const STORE = 'store-main';
const usableAt = async (core, itemId, placeId) => (await run(core, 'levels', { placeId, itemId }, 'ward-nurse')).levels[0]?.usable ?? 0;
const request = async (core, id) => (await run(core, 'requests', { state: 'all' }, 'estates-tech')).requests.find((q) => q.id === id);

// A store with gloves, syringes and one batch of saline; a ward request for all three.
async function asked(core) {
  await run(core, 'receive', { placeId: STORE, lines: [{ itemId: 'gloves-m', qty: 50 }, { itemId: 'syringe-5', qty: 30 }, { itemId: 'saline-500', qty: 20, batch: 'LOT7', expiresOn: '2027-06-30' }], source: 'Purchase' }, 'estates-tech');
  const r = await run(core, 'request', { placeId: WARD, lines: [{ itemId: 'gloves-m', qty: 8 }, { itemId: 'syringe-5', qty: 4 }, { itemId: 'saline-500', qty: 5 }] }, 'ward-nurse');
  return r.requestId;
}

test('the undo command exists, is for people only, and is run by the roles that issue', () => {
  const c = CMDS.ospeli_stock_issue_undo;
  assert.ok(c, 'ospeli_stock_issue_undo exists');
  assert.equal(c.kind, 'write');
  assert.equal(c.agents, false, 'people only: an agent cannot undo an issue, nor propose one');
  assert.deepEqual(c.roles, CMDS.ospeli_stock_issue.roles);
  assert.equal(c.input.additionalProperties, false);
  assert.deepEqual(c.input.required, ['requestId', 'reason']);
  assert.equal(ISSUE_UNDO_MINUTES, 5);
  assert.ok(STOCK_EVENT_TYPES.includes('stock.issue-undone'));
});

test('an issue in full undone within the time: stock back in the store, the request waits again, both events kept', async () => {
  const core = await site();
  const id = await asked(core);
  const lines = [{ itemId: 'gloves-m', qty: 8 }, { itemId: 'syringe-5', qty: 4 }, { itemId: 'saline-500', qty: 5, batch: 'LOT7' }];
  const out = await run(core, 'issue', { requestId: id, lines, expectedState: 'open' }, 'estates-tech');
  assert.equal(out.state, 'issued');
  assert.deepEqual([await usableAt(core, 'gloves-m', STORE), await usableAt(core, 'gloves-m', WARD)], [42, 8]);
  core.skip(2 * MIN);
  await assert.rejects(run(core, 'issue_undo', { requestId: id, reason: 'Tapped by mistake' }, 'ward-nurse'), code('forbidden'), 'a role that cannot issue cannot undo');
  const undone = await run(core, 'issue_undo', { requestId: id, reason: 'Tapped by mistake' }, 'estates-tech');
  assert.equal(undone.status, 'done');
  assert.equal(undone.state, 'open');
  assert.deepEqual([await usableAt(core, 'gloves-m', STORE), await usableAt(core, 'gloves-m', WARD)], [50, 0]);
  assert.deepEqual([await usableAt(core, 'syringe-5', STORE), await usableAt(core, 'saline-500', STORE), await usableAt(core, 'saline-500', WARD)], [30, 20, 0]);
  const q = await request(core, id);
  assert.deepEqual([q.state, q.issuedAt, q.lines.map((l) => l.issued)], ['open', null, [0, 0, 0]]);
  // Append-only: the issue is still in the log, followed by the undo.
  const evs = await core.events({ subject: id });
  assert.deepEqual(evs.map((e) => e.type), ['stock.requested', 'stock.issued', 'stock.issue-undone']);
  assert.equal(evs.at(-1).actorRole, 'estates-tech');
  assert.equal(evs.at(-1).data.issueSeq, evs[1].seq, 'the undo names the issue it undoes');
  assert.equal(deriveStock(await core.events({ type: STOCK_EVENT_TYPES }), CAT).problems, 0);
  const trail = (await core.auditLog()).filter((e) => e.action === 'stock.issue-undone');
  assert.equal(trail.length, 1);
  assert.deepEqual(await core.verifyAudit(), { ok: true });
  // Nothing left to undo; then it can be issued again as usual.
  await assert.rejects(run(core, 'issue_undo', { requestId: id, reason: 'Tapped by mistake' }, 'estates-tech'), code('conflict'), 'a second undo');
  const again = await run(core, 'issue', { requestId: id, lines, expectedState: 'open' }, 'estates-tech');
  assert.equal(again.state, 'issued');
  assert.deepEqual([await usableAt(core, 'gloves-m', STORE), await usableAt(core, 'gloves-m', WARD)], [42, 8]);
});

test('only the latest issue, and only for the few minutes: a part issue undone goes back to what was owed before', async () => {
  const core = await site();
  const id = await asked(core);
  await run(core, 'issue', { requestId: id, lines: [{ itemId: 'gloves-m', qty: 5 }] }, 'estates-tech');
  core.skip(10 * MIN);
  await run(core, 'issue', { requestId: id, lines: [{ itemId: 'syringe-5', qty: 4 }], expectedState: 'part' }, 'estates-tech');
  core.skip(MIN);
  const back = await run(core, 'issue_undo', { requestId: id, reason: 'Wrong number picked' }, 'estates-tech');
  assert.equal(back.state, 'part', 'the first part issue stands');
  let q = await request(core, id);
  assert.deepEqual(q.lines.map((l) => l.issued), [5, 0, 0]);
  assert.deepEqual([await usableAt(core, 'syringe-5', STORE), await usableAt(core, 'gloves-m', WARD)], [30, 5]);
  // The earlier issue is 11 minutes old: past the time, so it is not undone.
  await assert.rejects(run(core, 'issue_undo', { requestId: id, reason: 'Tapped by mistake' }, 'estates-tech'), code('conflict'));
  q = await request(core, id);
  assert.deepEqual(q.lines.map((l) => l.issued), [5, 0, 0]);
  // A fresh issue, left past the time, cannot be undone either.
  await run(core, 'issue', { requestId: id, lines: [{ itemId: 'syringe-5', qty: 1 }], expectedState: 'part' }, 'estates-tech');
  core.skip(ISSUE_UNDO_MINUTES * MIN);
  await assert.rejects(run(core, 'issue_undo', { requestId: id, reason: 'Tapped by mistake' }, 'estates-tech'), code('conflict'));
  // Nothing issued at all: nothing to undo; an unknown request is not found.
  const fresh = (await run(core, 'request', { placeId: 'ward-a2', lines: [{ itemId: 'gloves-m', qty: 2 }] }, 'ward-nurse')).requestId;
  await assert.rejects(run(core, 'issue_undo', { requestId: fresh, reason: 'Tapped by mistake' }, 'estates-tech'), code('conflict'));
  await assert.rejects(run(core, 'issue_undo', { requestId: 'req-09999', reason: 'Tapped by mistake' }, 'estates-tech'), code('not-found'));
  await assert.rejects(run(core, 'issue_undo', { requestId: fresh, reason: 'Because Dr Placeholder said so' }, 'estates-tech'), code('invalid-input'), 'the reason is a pick, never typed');
});

test('stock the ward has already used is not taken back by an undo: refused, and the ward keeps what it has', async () => {
  const core = await site();
  const id = await asked(core);
  await run(core, 'issue', { requestId: id, lines: [{ itemId: 'gloves-m', qty: 8 }] }, 'estates-tech');
  await run(core, 'use', { placeId: WARD, lines: [{ itemId: 'gloves-m', qty: 3 }] }, 'ward-nurse');
  await assert.rejects(run(core, 'issue_undo', { requestId: id, reason: 'Tapped by mistake' }, 'estates-tech'), code('conflict'));
  assert.deepEqual([await usableAt(core, 'gloves-m', STORE), await usableAt(core, 'gloves-m', WARD)], [42, 5]);
});

test('the measures: an undone issue in full is not counted as filled, nor as a request wait', () => {
  const D0 = Date.parse('2026-10-01T00:00:00.000Z');
  const at = (h) => new Date(D0 + h * 36e5).toISOString();
  const rows = [
    [0, 'received', STORE, { lines: [{ itemId: 'gloves-m', qty: 50 }], source: 'Purchase' }],
    [1, 'requested', 'req-00001', { placeId: WARD, fromPlaceId: STORE, lines: [{ itemId: 'gloves-m', qty: 8 }], raisedBy: 'request' }],
    [3, 'issued', 'req-00001', { fromPlaceId: STORE, lines: [{ itemId: 'gloves-m', qty: 8 }] }],
    [3.02, 'issue-undone', 'req-00001', { issueSeq: 3, reason: 'Tapped by mistake' }],
  ];
  const evs = rows.map(([h, type, subject, data], i) => ({ seq: i + 1, type: `stock.${type}`, subject, actorRole: 'estates-tech', at: at(h), data }));
  const stock = deriveStock(evs, CAT);
  assert.equal(stock.problems, 0);
  const q = stock.requests.get('req-00001');
  assert.deepEqual([q.state, q.issuedAt, q.lines[0].issued], ['open', null, 0]);
  const span = { since: at(0), until: at(24) };
  assert.equal(fillRate(stock, span).numerator, 0);
  assert.deepEqual([requestWait(stock, span).n, requestWait(stock, span).open], [0, 1]);
  // An undo that names some other issue, or comes with nothing issued, is a problem and changes nothing.
  const odd = deriveStock([...evs.slice(0, 3), { ...evs[3], data: { issueSeq: 2, reason: 'Tapped by mistake' } }], CAT);
  assert.equal(odd.problems, 1);
  assert.equal(odd.requests.get('req-00001').state, 'issued');
});
