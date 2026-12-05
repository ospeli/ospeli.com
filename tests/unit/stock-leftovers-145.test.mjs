// #145, the shared stock item's leftovers from B3 slice 2 (linen and meals):
// 1. a category may add its own stock-out causes (linen: "Laundry did not deliver");
// 2. each command's example uses an item of a category where someone may do that command, so a
//    pack need not name a role for every verb just to keep another category's examples working;
// 3. seeded request and stock-out ids follow those a module seeded before (no more req-100001).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { generateHospital } from '../../web/app/core/generator.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import { stockCatalogue, deriveStock, STOCK_OUT_CAUSES } from '../../web/app/core/stock.js';
import { stockCommands } from '../../web/app/core/stock-commands.js';
import { ALL_ROLES } from '../../web/app/core/kit.js';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const VERBS = ['count', 'request', 'issue', 'receive', 'transfer', 'use', 'writeOff', 'hold', 'release', 'levels', 'itemAdd'];
const roles = (spec) => Object.fromEntries(VERBS.map((v) => [v, spec[v] ?? []]));

test('a category adds its own stock-out causes: listed with it, accepted for its items only, kept when the log is read', async () => {
  const cat = stockCatalogue([{ id: 'a', STOCK_CATEGORIES: { cloth: { name: 'Cloth', roles: roles({ count: ['ward-nurse'] }), stockOutCauses: ['Laundry did not deliver'] },
    kit: { name: 'Kit', roles: roles({ count: ['ward-nurse'] }) } },
  STOCK_ITEMS: [{ id: 'sheet', name: 'Sheet', unit: 'each', category: 'cloth' }, { id: 'glove', name: 'Glove', unit: 'box', category: 'kit' }] }], ALL_ROLES);
  const ev = (subject, itemId, cause) => ({ seq: 1, type: 'stock.stock-out-started', subject, actorRole: 'ward-nurse', at: '2026-11-01T08:00:00.000Z', data: { itemId, placeId: 'ward-a1', cause } });
  const s = deriveStock([ev('so-00001', 'sheet', 'Laundry did not deliver'), ev('so-00002', 'glove', 'Laundry did not deliver')], cat);
  assert.equal(s.stockOuts.get('so-00001').cause, 'Laundry did not deliver', 'the category\'s own cause is kept');
  assert.equal(s.stockOuts.get('so-00002').cause, 'Other', 'another category\'s cause is read as Other, as any unknown cause is');
  assert.throws(() => stockCatalogue([{ id: 'b', STOCK_CATEGORIES: { xx: { name: 'X', roles: roles({}), stockOutCauses: ['Not delivered'] } } }], ALL_ROLES), /already on the list/);

  // On the example hospital: linen lists its own causes, and only a linen item may give them.
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const run = (name, input, role) => runCommand(core, name, input, human(role));
  const linen = await run('ospeli_stock_items', { category: 'linen' }, 'ward-nurse');
  assert.ok(linen.picks.stockOutCauses.includes('Laundry did not deliver'), 'the linen screen\'s pick list has linen\'s own causes');
  assert.equal(linen.picks.stockOutCauses.at(-1), 'Other', '"Other" stays last');
  const supplies = await run('ospeli_stock_items', { category: 'supplies' }, 'ward-nurse');
  assert.deepEqual(supplies.picks.stockOutCauses, STOCK_OUT_CAUSES, 'supplies keep the general list');
  await assert.rejects(run('ospeli_stock_out_start', { itemId: 'gloves-m', placeId: 'ward-a2', cause: 'Laundry did not deliver' }, 'ward-nurse'), code('invalid-input'));
  const open = (await run('ospeli_stock_outs', { itemId: 'towel', placeId: 'ward-a2', state: 'open' }, 'ward-nurse')).stockOuts;
  for (const o of open) await run('ospeli_stock_out_end', { stockOutId: o.id, careAffected: false }, 'ward-nurse');
  const { stockOutId } = await run('ospeli_stock_out_start', { itemId: 'towel', placeId: 'ward-a2', cause: 'Laundry did not deliver' }, 'ward-nurse');
  const back = (await run('ospeli_stock_outs', { itemId: 'towel', state: 'all', limit: 200 }, 'ward-nurse')).stockOuts.find((x) => x.id === stockOutId);
  assert.equal(back.cause, 'Laundry did not deliver');
});

test('each stock command\'s example uses an item its first role may act on, even when the first category names nobody for that verb', () => {
  const packs = [
    { id: 'a', STOCK_CATEGORIES: { cloth: { name: 'Cloth', roles: roles({ count: ['cleaner'], request: ['cleaner'], issue: ['storekeeper'], receive: ['storekeeper'], levels: ['support-supervisor'] }) } },
      STOCK_ITEMS: [{ id: 'sheet', name: 'Sheet', unit: 'each', category: 'cloth' }] },
    { id: 'b', STOCK_CATEGORIES: { kit: { name: 'Kit', roles: roles({ count: ['ward-nurse'], use: ['ward-nurse'], writeOff: ['supply-manager'], hold: ['supply-manager'], release: ['supply-manager'], transfer: ['supply-manager'], itemAdd: ['supply-manager'] }) } },
      STOCK_ITEMS: [{ id: 'glove', name: 'Glove', unit: 'box', category: 'kit' }] },
  ];
  const cat = stockCatalogue(packs, ALL_ROLES).categories;
  const VERB = { ospeli_stock_count: 'count', ospeli_stock_request: 'request', ospeli_stock_receive: 'receive', ospeli_stock_use: 'use', ospeli_stock_write_off: 'writeOff', ospeli_stock_hold: 'hold',
    ospeli_stock_release: 'release', ospeli_stock_transfer: 'transfer', ospeli_stock_level_set: 'levels', ospeli_stock_item_add: 'itemAdd' };
  const cmds = stockCommands(packs);
  for (const [name, verb] of Object.entries(VERB)) {
    const c = cmds.find((x) => x.name === name);
    const itemId = c.example.input.lines?.[0]?.itemId ?? c.example.input.itemId;
    const category = c.example.input.category ?? (itemId === 'sheet' ? 'cloth' : 'kit');
    assert.ok(cat[category].roles[verb].includes(c.roles[0]), `${name}: its example (${itemId ?? category}) is run as ${c.roles[0]}, who may ${verb} ${category}`);
  }
});

test('seeded request and stock-out ids follow those a module seeded before: linen no longer jumps to 100001, and no id is used twice', () => {
  const { events } = generateHospital({ end: END });
  const ids = (type) => events.filter((e) => e.type === type).map((e) => e.subject);
  for (const [type, prefix] of [['stock.requested', 'req'], ['stock.stock-out-started', 'so']]) {
    const list = ids(type);
    assert.ok(list.length > 0, `${type}: the example hospital has some`);
    assert.equal(new Set(list).size, list.length, `${type}: every id once`);
    assert.ok(list.every((id) => new RegExp(`^${prefix}-\\d{5}$`).test(id)), `${type}: five-digit ids, none from 100001 (${list.filter((id) => id.length > prefix.length + 6).slice(0, 3)})`);
  }
});
