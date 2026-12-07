// Pilot pack P20 (ospeli/ospeli#357): outpatient dispensing. The time from a prescription handed in
// at the pharmacy counter to the medicines handed over, as a median and a 90th percentile, and a
// short list of what is out of stock (item and site). Operations timing only: a prescription here is
// a site and two times. It holds no patient, no medicine name, no dose and nothing about what was
// prescribed, and Ospeli checks nothing of it.
//
// Percentile method (stated on screen too): the median is the middle value, or the mean of the two
// middle values when the count is even; the 90th percentile is the nearest-rank value: sort the
// times, take the one at rank ceil(0.9 x n). Fictional data only; the demo is Example Polyclinic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';
import { medianOf, percentileNearestRank, deriveOutpatient, outpatientTimes, openStockOuts, OUTPATIENT_ITEMS } from '../../web/app/modules/pharmacy/logic.js';

const human = (role) => ({ type: 'human', role });
const END = '2026-11-10T14:00:00.000Z'; // a Tuesday, 10:00 at the example site

test('median and 90th percentile (nearest rank) on known numbers', () => {
  assert.equal(medianOf([]), null);
  assert.equal(percentileNearestRank([], 90), null);
  assert.equal(medianOf([7]), 7);
  assert.equal(percentileNearestRank([7], 90), 7);
  // 1..10: median (5 + 6) / 2 = 5.5; 90th: rank ceil(9) = 9, the value 9.
  const ten = [10, 3, 1, 7, 5, 9, 2, 8, 6, 4];
  assert.equal(medianOf(ten), 5.5);
  assert.equal(percentileNearestRank(ten, 90), 9);
  // 1..11: median 6; 90th: rank ceil(9.9) = 10, the value 10.
  assert.equal(medianOf([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), 6);
  assert.equal(percentileNearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 90), 10);
  // 1..20: rank 18. 100th: the largest; 50th by nearest rank: rank 10.
  const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.equal(percentileNearestRank(twenty, 90), 18);
  assert.equal(percentileNearestRank(twenty, 100), 20);
  assert.equal(percentileNearestRank(twenty, 50), 10);
  // The input is not reordered.
  assert.deepEqual(ten, [10, 3, 1, 7, 5, 9, 2, 8, 6, 4]);
});

// Ten prescriptions, handed in and handed over at known times. Minutes from handed in to handed over:
//   4, 6, 7, 8, 10, 12, 15, 18, 25, 40  -> median (10 + 12) / 2 = 11; 90th: rank 9 = 25.
const MINUTES = [12, 4, 25, 7, 40, 10, 6, 18, 8, 15];
const SITES = ['site-central', 'site-riverside'];

test('pure: ten prescriptions from the log give median 11 and 90th percentile 25; a stock-out lists item and site', () => {
  const at = (m) => new Date(Date.parse('2026-11-10T13:00:00.000Z') + m * 60e3).toISOString();
  const log = [];
  MINUTES.forEach((m, i) => {
    const id = `op-${String(i + 1).padStart(5, '0')}`;
    log.push({ type: 'pharmacy.outpatient-handed-in', subject: id, at: at(i), actorRole: 'pharmacy-technician', data: { siteId: SITES[i % 2] } });
    log.push({ type: 'pharmacy.outpatient-handed-over', subject: id, at: at(i + m), actorRole: 'pharmacy-technician', data: {} });
  });
  log.push({ type: 'pharmacy.item-out', subject: 'pso-site-riverside-syrup-d', at: at(5), actorRole: 'pharmacist', data: { itemId: 'syrup-d', siteId: 'site-riverside' } });
  const all = deriveOutpatient(log);
  assert.equal(all.size, 10);
  const t = outpatientTimes(all, { since: at(-60), until: at(120) });
  assert.equal(t.n, 10);
  assert.equal(t.median, 11);
  assert.equal(t.p90, 25);
  const outs = openStockOuts(log);
  assert.deepEqual(outs.map((x) => [x.itemId, x.siteId]), [['syrup-d', 'site-riverside']]);
  assert.ok(OUTPATIENT_ITEMS['syrup-d'], 'a generic synthetic item name');
});

test('done_when (#357): at Example Polyclinic, 10 prescriptions tapped Handed in and Handed over give a median and a 90th percentile; stock-outs list item and site', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadHospital(core, { end: END, example: 'polyclinic' });
  const tech = human('pharmacy-technician');
  // Only the ten made here count: the read below is asked for its own window.
  t = Date.parse('2026-11-12T13:00:00.000Z');
  const start = new Date(t).toISOString();
  const ids = [];
  for (let i = 0; i < 10; i++) {
    const out = await runCommand(core, 'ospeli_pharmacy_outpatient_step', { step: 'handed-in', siteId: SITES[i % 2] }, tech);
    assert.equal(out.status, 'done');
    assert.match(out.prescriptionId, /^op-\d{5}$/);
    ids.push({ id: out.prescriptionId, inAt: t });
    t += 60e3;
  }
  // Handed over in order of time, each MINUTES[i] after its own handed in.
  const plan = ids.map((x, i) => ({ ...x, overAt: x.inAt + MINUTES[i] * 60e3 })).sort((a, b) => a.overAt - b.overAt);
  for (const x of plan) {
    t = x.overAt;
    const out = await runCommand(core, 'ospeli_pharmacy_outpatient_step', { step: 'handed-over', prescriptionId: x.id }, tech);
    assert.equal(out.state, 'handed-over');
  }
  // A second Handed over on the same prescription saves nothing.
  await assert.rejects(runCommand(core, 'ospeli_pharmacy_outpatient_step', { step: 'handed-over', prescriptionId: plan[0].id }, tech),
    (e) => e instanceof CommandError && e.code === 'conflict');

  // Out of stock: an item at a site, by a pick; then the list says the item and the site.
  t += 60e3;
  await runCommand(core, 'ospeli_pharmacy_stock_out', { itemId: 'syrup-d', siteId: 'site-riverside', out: true }, human('pharmacist'));
  await runCommand(core, 'ospeli_pharmacy_stock_out', { itemId: 'tablets-a', siteId: 'site-central', out: true }, tech);
  await assert.rejects(runCommand(core, 'ospeli_pharmacy_stock_out', { itemId: 'syrup-d', siteId: 'site-riverside', out: true }, tech),
    (e) => e instanceof CommandError && e.code === 'conflict', 'already out: nothing new saved');
  await assert.rejects(runCommand(core, 'ospeli_pharmacy_stock_out', { itemId: 'syrup-d', siteId: 'ward-a1', out: true }, tech),
    (e) => e instanceof CommandError && e.code === 'not-found', 'a site of this example only');

  t += 60e3;
  const view = await runCommand(core, 'ospeli_pharmacy_outpatient', { since: start }, human('pharmacy-manager'));
  assert.equal(view.times.n, 10);
  assert.equal(view.times.median, 11);
  assert.equal(view.times.p90, 25);
  assert.match(view.times.method, /nearest rank/);
  assert.ok(!view.waiting.some((w) => ids.some((x) => x.id === w.id)), 'each of the ten handed over (the seeded example may have some still waiting)');
  // The seeded example may hold stock-outs of its own; the two made here are on the list in words.
  const outs = view.stockOuts.map((s) => `${s.itemName} at ${s.siteName}`);
  for (const w of ['Syrup D at Riverside site', 'Tablets A at Central site']) assert.ok(outs.includes(w), `${w} in ${outs}`);
  assert.deepEqual(view.sites.map((s) => s.id).sort(), SITES);
  assert.equal(view.hasWards, false, 'an outpatient-only example');
  // By site: Central has prescriptions 1,3,5,7,9 (12, 25, 40, 6, 8 min), Riverside 2,4,6,8,10 (4, 7, 10, 18, 15).
  const central = view.times.bySite.find((s) => s.siteId === 'site-central');
  const river = view.times.bySite.find((s) => s.siteId === 'site-riverside');
  assert.deepEqual([central.n, central.median, central.p90], [5, 12, 40]);
  assert.deepEqual([river.n, river.median, river.p90], [5, 10, 18]);

  // Back in stock: off the list.
  await runCommand(core, 'ospeli_pharmacy_stock_out', { itemId: 'syrup-d', siteId: 'site-riverside', out: false }, tech);
  const after = await runCommand(core, 'ospeli_pharmacy_outpatient', { since: start }, tech);
  const left = after.stockOuts.map((s) => `${s.itemId}@${s.siteId}`);
  assert.ok(!left.includes('syrup-d@site-riverside') && left.includes('tablets-a@site-central'), String(left));
  // Nothing clinical in what was stored: a site, an item pick and times.
  const evs = (await core.events()).filter((e) => /^pharmacy\.(outpatient|item)-/.test(e.type));
  for (const e of evs) for (const k of Object.keys(e.data || {})) assert.ok(['siteId', 'itemId', 'step'].includes(k), `${e.type} holds ${k}`);
});

test('people only, pharmacy roles only; a prescription still waiting is listed oldest first', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadHospital(core, { end: END, example: 'polyclinic' });
  await assert.rejects(runCommand(core, 'ospeli_pharmacy_outpatient_step', { step: 'handed-in', siteId: 'site-central' }, human('clinic-receptionist')),
    (e) => e instanceof CommandError && e.code === 'forbidden');
  t += 60e3;
  const a = await runCommand(core, 'ospeli_pharmacy_outpatient_step', { step: 'handed-in', siteId: 'site-central' }, human('pharmacist'));
  t += 60e3;
  const b = await runCommand(core, 'ospeli_pharmacy_outpatient_step', { step: 'handed-in', siteId: 'site-riverside' }, human('pharmacist'));
  t += 5 * 60e3;
  const v = await runCommand(core, 'ospeli_pharmacy_outpatient', {}, human('pharmacist'));
  const mine = v.waiting.filter((w) => [a.prescriptionId, b.prescriptionId].includes(w.id));
  assert.deepEqual(mine.map((w) => w.id), [a.prescriptionId, b.prescriptionId]);
  assert.deepEqual(mine.map((w) => w.waitMinutes), [6, 5]);
  // Undo a Handed in tapped by mistake: gone from the waiting list, both events kept.
  await runCommand(core, 'ospeli_pharmacy_outpatient_step', { step: 'undo', prescriptionId: b.prescriptionId }, human('pharmacist'));
  const v2 = await runCommand(core, 'ospeli_pharmacy_outpatient', {}, human('pharmacist'));
  assert.ok(!v2.waiting.some((w) => w.id === b.prescriptionId));
});
