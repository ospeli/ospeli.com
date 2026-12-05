// Maternity and children's flow, slice 3 (#264): the children's side. The neonatal unit charge
// nurse on a 360 px touch phone records that a baby left the neonatal care spaces for another unit
// (where to and why, picks only), takes a slip back with Undo, saves offline, and is asked about a
// double tap; the transfers log and "Transfers out for capacity" follow the event log (recounted
// here without the module's code). The charge midwife at 390 px, the operations manager (no
// button), the patient flow coordinator at 1280 px. Phone rules (44 px, 15 px), no sideways scroll.
// Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T14:00:00Z';
const SHOTS = process.env.OSPELI_SHOTS || null; // a folder to save screenshots in, when asked
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.mat');
    if (location.hash === '#/maternity') return;
    if (x) x.dataset.stale = 'true';
    location.hash = '#/maternity';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.mat'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="transfers"]'); }, role);
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mat button, .mat a, .mat select, .mat summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mat *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const tap = async (page, sel) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); await l.tap(); };
const waitSaved = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-test="saved"]')?.textContent || ''), re.source);
const banner = (page) => page.locator('[data-test="closed-banner"]').count();
// The recount, made by the test itself from the stored transfer events (not with the module's code),
// over the last 30 days at the page's clock.
const recount = (page) => page.evaluate(async () => {
  const evs = await window.ospeli.core.events({ type: ['maternity.transfer-out', 'maternity.transfer-taken-back'] });
  const back = new Set(evs.filter((e) => e.type === 'maternity.transfer-taken-back').map((e) => e.data.seq));
  const now = Date.parse(await window.ospeli.core.now());
  const real = evs.filter((e) => e.type === 'maternity.transfer-out' && !back.has(e.seq) && Date.parse(e.at) >= now - 30 * 86400e3);
  return { total: real.length, capacity: real.filter((e) => e.data.reason === 'no-care-space').length, takenBack: back.size, all: evs.filter((e) => e.type === 'maternity.transfer-out').length };
});

test('the neonatal unit charge nurse on a 360 px touch phone records a baby transferred out in taps, undoes a slip, saves offline, is asked about a double tap, and the log and measure follow the record', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'neonatal-nic');
  const start = await recount(page);
  assert.ok(start.total >= 1, 'the example hospital has transfers out');
  const order = await page.locator('.mat > section, .mat > .card').evaluateAll((els) => els.map((e) => e.dataset.test).filter(Boolean));
  assert.ok(order.indexOf('transfers') === order.indexOf('counts') + 1, `right after the counts (${order.join(', ')})`);
  // Nothing chosen in advance: Save says what is missing.
  await tap(page, '[data-test="transfer-open"]');
  assert.equal(await page.locator('[data-test="transfer-save"]').isDisabled(), true);
  assert.match(await page.locator('[data-test="transfer-save"]').textContent(), /Pick where to/);
  await tap(page, '[data-test="transfer-to"] [data-value="network"]');
  assert.match(await page.locator('[data-test="transfer-save"]').textContent(), /Pick why/);
  await tap(page, '[data-test="transfer-why"] [data-value="no-care-space"]');
  assert.deepEqual(await phoneProblems(page), [], 'phone rules with the form open');
  assert.ok(await noSideways(page) <= 0);
  assert.equal(await page.locator('[data-test="transfer-form"] input, [data-test="transfer-form"] textarea').count(), 0, 'no typed text');
  await tap(page, '[data-test="transfer-save"]');
  await waitSaved(page, /Saved: a baby transferred out \(no neonatal care space free\)/);
  let rc = await recount(page);
  assert.deepEqual([rc.total, rc.capacity], [start.total + 1, start.capacity + 1]);
  // A slip: Undo takes it back (a new event; nothing erased).
  await tap(page, '[data-test="undo"]');
  await waitSaved(page, /transfer out taken back/);
  rc = await recount(page);
  assert.deepEqual([rc.total, rc.takenBack, rc.all], [start.total, start.takenBack + 1, start.all + 1]);
  // Offline: a real one saves; the same again is asked about, and "Yes, another baby" saves it.
  await context.setOffline(true);
  for (let i = 0; i < 2; i++) {
    await tap(page, '[data-test="transfer-open"]');
    await tap(page, '[data-test="transfer-to"] [data-value="specialist"]');
    await tap(page, '[data-test="transfer-why"] [data-value="care-not-here"]');
    await tap(page, '[data-test="transfer-save"]');
    if (i === 0) await waitSaved(page, /Saved: a baby transferred out \(care not offered here/);
  }
  await page.waitForSelector('[data-test="transfer-again"]');
  assert.match(await page.locator('[data-test="transfer-again"]').textContent(), /Is this another baby\?/);
  assert.deepEqual(await phoneProblems(page), [], 'phone rules with the question');
  assert.equal((await recount(page)).total, start.total + 1, 'the double tap wrote nothing');
  await tap(page, '[data-test="transfer-again-yes"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="transfer-again"]'));
  await waitUntil(page, async (n) => (await window.ospeli.core.events({ type: ['maternity.transfer-out'] })).length === n, start.all + 3);
  rc = await recount(page);
  assert.deepEqual([rc.total, rc.capacity], [start.total + 2, start.capacity]);
  await page.waitForFunction((t) => (document.querySelector('[data-kpi="transfers-out-capacity"] .meta')?.textContent || '').startsWith(t), `${rc.capacity} of ${rc.total} `);
  // The log (newest first, up to 3) and the measure line agree with the recount.
  const first = await page.locator('[data-test="transfers-log"] [data-test="transfer"]').first().textContent();
  assert.match(first, /A specialist centre.*Care not offered here \(the clinical team's decision\)\. Recorded by: Neonatal unit charge nurse\./);
  const pctNow = Math.round((rc.capacity / rc.total) * 100);
  assert.equal((await page.locator('[data-kpi="transfers-out-capacity"] .mat-kpi-val').textContent()).trim(), `${pctNow}%`);
  assert.match(await page.locator('[data-kpi="transfers-out-capacity"] .meta').first().textContent(), new RegExp(`^${rc.capacity} of ${rc.total} transfers out were for want of a care space`));
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.locator('[data-test="transfers"]').screenshot({ path: `${SHOTS}/maternity-transfers-360-neonatal.png` }); }
  await context.setOffline(false);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(await phoneProblems(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the charge midwife at 390 px can record a transfer out; the operations manager sees the log and who can record it, with no button', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'midwife-in-charge');
  assert.equal(await page.locator('[data-test="transfer-open"]').count(), 1);
  assert.deepEqual(await phoneProblems(page), []);
  assert.ok(await noSideways(page) <= 0);
  await asRole(page, 'ops-manager');
  assert.equal(await page.locator('[data-test="transfer-open"], [data-cmd^="ospeli_maternity_transfer"]').count(), 0);
  assert.match(await page.locator('[data-test="who-can-transfer"]').textContent(), /Neonatal unit charge nurse, Charge midwife, Patient flow coordinator/);
  assert.deepEqual(await phoneProblems(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the patient flow coordinator at 1280 px: transfers out with the measure, its definition and the log, before the board', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'bed-manager');
  const order = await page.locator('.mat > section, .mat > .card').evaluateAll((els) => els.map((e) => e.dataset.test).filter(Boolean));
  assert.ok(order.indexOf('transfers') > -1 && order.indexOf('transfers') < order.indexOf('board'), order.join(', '));
  const rc = await recount(page);
  assert.equal(await page.locator('[data-test="transfers-log"] [data-test="transfer"]').count(), Math.min(10, rc.total));
  await page.locator('[data-kpi="transfers-out-capacity"] summary').click();
  assert.match(await page.locator('[data-kpi="transfers-out-capacity"] details').textContent(), /Source: local definition/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/maternity-transfers-1280.png`, fullPage: false });
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});
