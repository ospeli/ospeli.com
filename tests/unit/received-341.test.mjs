// Pilot pack P11, ospeli/ospeli#341: "Received". A stores issue and a transfer close only when the
// receiving person taps "Received"; an issue or a journey with no Received after the site's set
// time is flagged. Stores: a category that confirms arrival (#113) sets receiveWithinMinutes in its
// pack; an issue still on its way after that is "notReceived" on the requests read. Transfers: a
// journey at its destination with no "Received" (the handed-over step) after RECEIVE_WITHIN_MINUTES
// is "notReceived" on the board. Nothing new is saved: the flag comes from the time asked, so an
// older log replays unchanged. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { CommandError, runCommand } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { ROLES } from '../../web/app/core/model.js';
import { stockCommands } from '../../web/app/core/stock-commands.js';
import { STOCK_VERBS, stockCatalogue, RECEIVE_WITHIN_MINUTES } from '../../web/app/core/stock.js';
import { STOCK_CATEGORIES } from '../../web/app/modules/stores/logic.js';
import { RECEIVE_WITHIN_MINUTES as TRF_RECEIVE_WITHIN } from '../../web/app/modules/transfers/logic.js';

const END = '2026-11-06T18:00:00.000Z';
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const ROLE_IDS = ROLES.map((r) => r.id);
const all = (roles) => Object.fromEntries(STOCK_VERBS.map((v) => [v, roles[v] || roles.rest]));
const ROLE_SET = all({ rest: ['estates-tech'], count: ['ward-nurse', 'estates-tech'], request: ['ward-nurse'], use: ['ward-nurse'], release: ['ops-manager'], levels: ['ops-manager'], itemAdd: ['ops-manager'] });
const ITEMS = [{ id: 'gloves-m', name: 'Examination gloves, medium', unit: 'box of 100', category: 'supplies', tracer: true }];
const PACK = (extra) => ({ id: 'teststores', STOCK_CATEGORIES: { supplies: { name: 'Supplies', confirmArrival: true, ...extra, roles: ROLE_SET } }, STOCK_ITEMS: ITEMS });
const WARD = 'ward-a1'; const STORE = 'store-main';

function setup(extra = {}) {
  const pack = PACK(extra);
  const CMDS = Object.fromEntries(stockCommands([pack]).map((c) => [c.name, c]));
  async function run(core, name, input, role) {
    const c = CMDS[`ospeli_stock_${name}`];
    const errs = validate(c.input, input);
    if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
    const out = await c.run(core, input, { actor: human(role), wards: null });
    if (c.kind === 'read') assert.deepEqual(validate(c.output, out), [], `${name}: the answer matches its schema`);
    return out;
  }
  return { run };
}
async function stockSite() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END, modules: false });
  core.skip = (ms) => { t += ms; };
  return core;
}
async function issued(run, core) {
  await run(core, 'receive', { placeId: STORE, lines: [{ itemId: 'gloves-m', qty: 50 }], source: 'Purchase' }, 'estates-tech');
  await run(core, 'level_set', { placeId: WARD, itemId: 'gloves-m', level: 12 }, 'ops-manager');
  const lv = await run(core, 'levels', { placeId: WARD }, 'ward-nurse');
  const c = await run(core, 'count', { placeId: WARD, lines: [{ itemId: 'gloves-m', qty: 4 }], seenSeq: lv.asOfSeq }, 'ward-nurse');
  await run(core, 'issue', { requestId: c.requestId }, 'estates-tech');
  return c.requestId;
}
const row = async (run, core, id) => (await run(core, 'requests', { state: 'all' }, 'ward-nurse')).requests.find((q) => q.id === id);

test('P11 done_when: a stores issue with no Received after the set time shows as flagged', async () => {
  const { run } = setup({ receiveWithinMinutes: 60 });
  const core = await stockSite();
  const id = await issued(run, core);
  let q = await row(run, core, id);
  assert.equal(q.receiveWithinMinutes, 60, 'the read says the site\'s set time');
  assert.equal(q.notReceived, false, 'just issued: on its way, not flagged');
  assert.equal(q.issues[0].notReceived, false);
  core.skip(59 * MIN);
  assert.equal((await row(run, core, id)).notReceived, false, 'inside the set time: not flagged');
  core.skip(2 * MIN);
  q = await row(run, core, id);
  assert.equal(q.notReceived, true, 'no Received after the set time: flagged');
  assert.equal(q.issues[0].notReceived, true);
  assert.equal(q.state, 'issued', 'still open: not closed until Received');
  // The receiving person taps Received: closed, and no longer flagged.
  await run(core, 'arrived', { requestId: id }, 'ward-nurse');
  q = await row(run, core, id);
  assert.deepEqual([q.state, q.notReceived, q.onItsWay], ['arrived', false, false]);
});

test('P11: the set time is the site\'s, in the pack; an example default when a category leaves it out; checked', () => {
  assert.equal(typeof STOCK_CATEGORIES.supplies.receiveWithinMinutes, 'number', 'Stores sets its own time');
  assert.equal(stockCatalogue([PACK({})], ROLE_IDS).categories.supplies.receiveWithinMinutes, RECEIVE_WITHIN_MINUTES);
  assert.equal(stockCatalogue([PACK({ receiveWithinMinutes: 30 })], ROLE_IDS).categories.supplies.receiveWithinMinutes, 30);
  for (const bad of [0, 2.5, '60', 20000]) assert.throws(() => stockCatalogue([PACK({ receiveWithinMinutes: bad })], ROLE_IDS), /receiveWithinMinutes/);
});

test('P11: a stores issue that never waited for Received (an older log, a category that does not confirm) is never flagged', async () => {
  const { run } = setup({ confirmArrival: false });
  const core = await stockSite();
  const id = await issued(run, core);
  core.skip(24 * 60 * MIN);
  const q = await row(run, core, id);
  assert.deepEqual([q.state, q.onItsWay, q.notReceived], ['issued', false, false]);
});

// ---- transfers (B5) ----
async function trfSite() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const run = (name, input, who) => runCommand(core, name, input, human(who));
  return { core, run, advance: (m) => { t += m * MIN; } };
}
const ASK = { type: 'discharge', fromPlace: 'ward-b1', toOutside: 'home', needed: 'asap', mobility: 'walks', escort: 'none', equipment: ['none'], again: true };

test('P11: a transfer at its destination with no Received after the set time shows as flagged on the board; Received closes it', async () => {
  const { run, advance } = await trfSite();
  const { transferId: id } = await run('ospeli_transfers_request', ASK, 'ward-nurse');
  await run('ospeli_transfers_assign', { transferId: id, vehicleId: 'asset-vehicle-1' }, 'transport-coordinator');
  for (const step of ['arrived-pickup', 'departed', 'arrived-destination']) { advance(3); await run('ospeli_transfers_step', { transferId: id, step }, 'driver'); }
  const open = async () => (await run('ospeli_transfers_board', {}, 'transport-coordinator')).open.find((t) => t.id === id);
  let t = await open();
  assert.equal(t.nextStep.id, 'handed-over');
  assert.equal(t.nextStep.tap, 'Received', 'the closing tap says Received');
  assert.equal(t.notReceived, false, 'just arrived: not flagged');
  advance(TRF_RECEIVE_WITHIN + 1);
  t = await open();
  assert.equal(t.notReceived, true, 'no Received after the set time: flagged');
  assert.equal(t.receiveWithinMinutes, TRF_RECEIVE_WITHIN);
  const b = await run('ospeli_transfers_board', {}, 'transport-coordinator');
  assert.ok(b.counts.notReceived >= 1, 'the board counts it');
  await run('ospeli_transfers_step', { transferId: id, step: 'handed-over' }, 'driver');
  assert.equal(await open(), undefined, 'Received: the journey is closed');
});
