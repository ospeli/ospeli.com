// Issue ospeli/ospeli#113 point 1: issued is not arrived. For a category that confirms arrival
// (confirmArrival: true, as Stores' supplies do), an issue leaves the store at once but is on its
// way, on no shelf, until a person at the place that asked confirms it (ospeli_stock_arrived, a new
// event stock.arrived per issue). A count before that does not ask again for what is on its way;
// the request runs to "arrived"; the requests read gives the time of each part issue. An older log
// (issues with no awaitArrival) and a category that does not confirm read exactly as before.
// Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { ROLES } from '../../web/app/core/model.js';
import { stockCommands, STOCK_EVENT_TYPES } from '../../web/app/core/stock-commands.js';
import { STOCK_VERBS, REQUEST_STATES, stockCatalogue, deriveStock, requestWait, fillRate, inTransitOf } from '../../web/app/core/stock.js';

const END = '2026-11-06T18:00:00.000Z';
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const ROLE_IDS = ROLES.map((r) => r.id);
const all = (roles) => Object.fromEntries(STOCK_VERBS.map((v) => [v, roles[v] || roles.rest]));
const ROLE_SET = all({ rest: ['estates-tech'], count: ['ward-nurse', 'estates-tech'], request: ['ward-nurse'], use: ['ward-nurse'], release: ['ops-manager'], levels: ['ops-manager'], itemAdd: ['ops-manager'] });
const ITEMS = [
  { id: 'gloves-m', name: 'Examination gloves, medium', unit: 'box of 100', category: 'supplies', tracer: true },
  { id: 'syringe-5', name: 'Syringe 5 ml', unit: 'box of 100', category: 'supplies' },
];
const PACK = (confirmArrival) => ({ id: 'teststores', STOCK_CATEGORIES: { supplies: { name: 'Supplies', ...(confirmArrival == null ? {} : { confirmArrival }), roles: ROLE_SET } }, STOCK_ITEMS: ITEMS });

function setup(confirmArrival) {
  const pack = PACK(confirmArrival);
  const CMDS = Object.fromEntries(stockCommands([pack]).map((c) => [c.name, c]));
  const CAT = stockCatalogue([pack], ROLE_IDS);
  async function run(core, name, input, role) {
    const c = CMDS[`ospeli_stock_${name}`];
    assert.ok(c, `there is a command ospeli_stock_${name}`);
    const errs = validate(c.input, input);
    if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
    if (!c.roles.includes(role)) throw new CommandError('forbidden', `${role} cannot run ${name}`);
    return c.run(core, input, { actor: human(role), wards: null });
  }
  return { CMDS, CAT, run };
}
async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END, modules: false });
  core.skip = (ms) => { t += ms; };
  return core;
}
const WARD = 'ward-a1'; const STORE = 'store-main';

// A store with stock; the ward's gloves have a fill-to level of 12 and 4 on the shelf.
async function ready(run, core) {
  await run(core, 'receive', { placeId: STORE, lines: [{ itemId: 'gloves-m', qty: 50 }, { itemId: 'syringe-5', qty: 30 }], source: 'Purchase' }, 'estates-tech');
  await run(core, 'level_set', { placeId: WARD, itemId: 'gloves-m', level: 12 }, 'ops-manager');
  const lv = await run(core, 'levels', { placeId: WARD }, 'ward-nurse');
  const c = await run(core, 'count', { placeId: WARD, lines: [{ itemId: 'gloves-m', qty: 4 }], seenSeq: lv.asOfSeq }, 'ward-nurse');
  assert.ok(c.requestId, 'the count asks for what is short');
  assert.deepEqual(c.requested, [{ itemId: 'gloves-m', qty: 8 }]);
  return c.requestId;
}
const row = async (run, core, id) => (await run(core, 'requests', { state: 'all' }, 'estates-tech')).requests.find((q) => q.id === id);
const level = async (run, core, placeId, itemId) => (await run(core, 'levels', { placeId, itemId }, 'ward-nurse')).levels[0];

test('#113: an issue is on its way, not on the ward shelf, until a person at the ward confirms it arrived; the request runs to "arrived"', async () => {
  const { run, CMDS } = setup(true);
  assert.ok(CMDS.ospeli_stock_arrived, 'confirming arrival is a command where a category waits for it');
  assert.equal(REQUEST_STATES.arrived, 'Arrived');
  assert.ok(STOCK_EVENT_TYPES.includes('stock.arrived'));
  const core = await site();
  const id = await ready(run, core);

  const out = await run(core, 'issue', { requestId: id }, 'estates-tech');
  assert.equal(out.onItsWay, true);
  assert.equal(out.state, 'issued');
  assert.equal((await level(run, core, STORE, 'gloves-m')).usable, 42, 'it left the store at once');
  const w = await level(run, core, WARD, 'gloves-m');
  assert.equal(w.usable, 4, 'it is not on the ward shelf yet');
  assert.equal(w.inTransit, 8, 'it shows as on its way');
  assert.ok(w.inTransitSince, 'with the time it was issued');
  let q = await row(run, core, id);
  assert.equal(q.state, 'issued'); assert.equal(q.onItsWay, true);
  assert.equal(q.issues.length, 1); assert.equal(q.issues[0].onItsWay, true); assert.ok(q.issues[0].at);

  // The store cannot confirm on the ward's behalf: only the ward's own roles (count or request).
  assert.ok(!CMDS.ospeli_stock_arrived.roles.includes('ops-manager'));
  const a = await run(core, 'arrived', { requestId: id }, 'ward-nurse');
  assert.deepEqual([a.state, a.issues], ['arrived', 1]);
  const w2 = await level(run, core, WARD, 'gloves-m');
  assert.deepEqual([w2.usable, w2.inTransit, w2.inTransitSince], [12, 0, null], 'on the shelf once confirmed');
  q = await row(run, core, id);
  assert.equal(q.state, 'arrived'); assert.equal(q.stateName, 'Arrived'); assert.ok(q.arrivedAt); assert.equal(q.onItsWay, false);
  // A second tap saves nothing and says it is already done.
  await assert.rejects(run(core, 'arrived', { requestId: id }, 'ward-nurse'), (e) => code('conflict')(e) && e.detail.already === true);
  // The "issued" filter keeps a request that arrived; "arrived" finds it on its own.
  assert.ok((await run(core, 'requests', { state: 'issued' }, 'ward-nurse')).requests.some((r) => r.id === id));
  assert.ok((await run(core, 'requests', { state: 'arrived' }, 'ward-nurse')).requests.some((r) => r.id === id));
  // Request wait still runs from raised to issued in full.
  const s = deriveStock(await core.events({ type: STOCK_EVENT_TYPES }), stockCatalogue([PACK(true)], ROLE_IDS));
  assert.equal(requestWait(s, { since: null, until: '2030-01-01T00:00:00Z' }).n, 1);
  assert.equal(fillRate(s, { since: null, until: '2030-01-01T00:00:00Z' }).numerator, 1);
});

test('#113: a ward counting low while stock is on its way is not asked for it again; only the rest is asked for', async () => {
  const { run } = setup(true);
  const core = await site();
  const id = await ready(run, core);
  await run(core, 'issue', { requestId: id }, 'estates-tech');
  // The shelf is counted before the delivery: 2 left. 8 are on the way, so 2 more are short.
  let lv = await run(core, 'levels', { placeId: WARD }, 'ward-nurse');
  let c = await run(core, 'count', { placeId: WARD, lines: [{ itemId: 'gloves-m', qty: 2 }], seenSeq: lv.asOfSeq }, 'ward-nurse');
  assert.deepEqual(c.underLevel, [{ itemId: 'gloves-m', level: 12, usable: 2, shortBy: 10, inTransit: 8 }]);
  assert.deepEqual(c.requested, [{ itemId: 'gloves-m', qty: 2 }], 'asks only for what is short beyond what is on its way');
  // Issue that; count 4 left: 4 + 8 + 2 on the way covers the level, so no new request.
  const second = c.requestId;
  await run(core, 'issue', { requestId: second }, 'estates-tech');
  lv = await run(core, 'levels', { placeId: WARD }, 'ward-nurse');
  assert.equal(lv.levels.find((r) => r.itemId === 'gloves-m').inTransit, 10);
  c = await run(core, 'count', { placeId: WARD, lines: [{ itemId: 'gloves-m', qty: 2 }], seenSeq: lv.asOfSeq }, 'ward-nurse');
  assert.equal(c.requestId, null, 'nothing asked again for stock already issued');
  assert.equal(c.requestNote, 'No new request: what is short is already on its way from the store.');
  // Confirming arrival puts it on the shelf on top of what was counted.
  await run(core, 'arrived', { requestId: id }, 'ward-nurse');
  await run(core, 'arrived', { requestId: second }, 'ward-nurse');
  const w = await level(run, core, WARD, 'gloves-m');
  assert.deepEqual([w.usable, w.inTransit], [12, 0]);
});

test('#113: part issues are listed with their own times and arrive one by one; undoing an issue still on its way puts it back in the store', async () => {
  const { run } = setup(true);
  const core = await site();
  const id = await ready(run, core);
  await run(core, 'issue', { requestId: id, lines: [{ itemId: 'gloves-m', qty: 3 }] }, 'estates-tech');
  core.skip(30 * MIN);
  await run(core, 'issue', { requestId: id, lines: [{ itemId: 'gloves-m', qty: 5 }] }, 'estates-tech');
  let q = await row(run, core, id);
  assert.equal(q.issues.length, 2);
  assert.ok(Date.parse(q.issues[1].at) - Date.parse(q.issues[0].at) >= 30 * MIN, 'each part issue has its own time');
  assert.deepEqual(q.issues.map((x) => x.lines[0].qty), [3, 5]);
  // The first part arrives on its own.
  const a = await run(core, 'arrived', { requestId: id, issueSeq: q.issues[0].seq }, 'ward-nurse');
  assert.equal(a.state, 'issued', 'issued in full, but part of it is still on its way');
  assert.deepEqual([(await level(run, core, WARD, 'gloves-m')).usable, (await level(run, core, WARD, 'gloves-m')).inTransit], [7, 5]);
  // The second, still on its way, is undone: back on the store's shelf, never on the ward's.
  await run(core, 'issue_undo', { requestId: id, reason: 'Tapped by mistake' }, 'estates-tech');
  q = await row(run, core, id);
  assert.equal(q.state, 'part');
  assert.equal(q.issues.length, 1);
  assert.equal((await level(run, core, STORE, 'gloves-m')).usable, 47);
  assert.deepEqual([(await level(run, core, WARD, 'gloves-m')).usable, (await level(run, core, WARD, 'gloves-m')).inTransit], [7, 0]);
  await assert.rejects(run(core, 'arrived', { requestId: id }, 'ward-nurse'), code('conflict'));
});

test('#113: a category that does not confirm arrival, and an older log, put an issue on the shelf at once as before', async () => {
  for (const flag of [undefined, false]) {
    const { run, CMDS } = setup(flag);
    assert.equal(CMDS.ospeli_stock_arrived, undefined, 'no arrival command where nothing waits for it');
    const core = await site();
    const id = await ready(run, core);
    const out = await run(core, 'issue', { requestId: id }, 'estates-tech');
    assert.equal(out.onItsWay, false);
    const w = await level(run, core, WARD, 'gloves-m');
    assert.deepEqual([w.usable, w.inTransit], [12, 0]);
    assert.equal((await row(run, core, id)).state, 'issued');
  }
  // An older log read by a category that now confirms arrival: its issue has no awaitArrival, so it stays on the shelf.
  const cat = stockCatalogue([PACK(true)], ROLE_IDS);
  const at = (m) => new Date(Date.parse(END) + m * MIN).toISOString();
  const evs = [
    { seq: 1, type: 'stock.received', subject: STORE, actorRole: 'estates-tech', at: at(1), data: { lines: [{ itemId: 'gloves-m', qty: 20 }], source: 'Purchase' } },
    { seq: 2, type: 'stock.requested', subject: 'req-00001', actorRole: 'ward-nurse', at: at(2), data: { placeId: WARD, fromPlaceId: STORE, lines: [{ itemId: 'gloves-m', qty: 5 }] } },
    { seq: 3, type: 'stock.issued', subject: 'req-00001', actorRole: 'estates-tech', at: at(3), data: { fromPlaceId: STORE, lines: [{ itemId: 'gloves-m', qty: 5 }] } },
  ];
  let s = deriveStock(evs, cat);
  assert.equal(s.holdings.get(`gloves-m|${WARD}`).batches.get('').qty, 5);
  assert.equal(s.requests.get('req-00001').state, 'issued');
  assert.equal(inTransitOf(s, 'gloves-m', WARD).qty, 0);
  // An arrival for an issue that never waited for one is a problem, and changes nothing.
  s = deriveStock([...evs, { seq: 4, type: 'stock.arrived', subject: 'req-00001', actorRole: 'ward-nurse', at: at(4), data: { issueSeq: 3 } }], cat);
  assert.equal(s.problems, 1);
  assert.equal(s.holdings.get(`gloves-m|${WARD}`).batches.get('').qty, 5);
});

test('#113: a category\'s confirmArrival is true or false', () => {
  assert.throws(() => stockCatalogue([PACK('yes')], ROLE_IDS), /confirmArrival is true or false/);
});
