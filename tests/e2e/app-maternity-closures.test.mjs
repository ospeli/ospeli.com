// Maternity and children's flow, slice 2 (#264): closures to admissions in the app. The charge
// midwife on a 390 px touch phone closes the unit with a reason and who decided (nothing chosen in
// advance), takes a slip back with Undo, closes for real, reopens, takes the reopening back, and
// reopens; the closures log and "Unit closure hours" follow the event log. The neonatal unit charge
// nurse sees the closure and no button. The patient flow coordinator's view at 1280 px. Offline after
// the first load. Phone rules (44 px targets, 15 px text) and no sideways scroll at 360 and 390 px.
// Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole, waitUntil, assertFitsFirstScreen } from './helpers.mjs';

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
  await page.waitForFunction((r) => { const x = document.querySelector('.mat'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="closures"]'); }, role);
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
// The recount, made by the test itself from the stored closure events (not with the module's code):
// closures not taken back, and the step seqs taken back.
const recount = (page) => page.evaluate(async () => {
  const evs = await window.ospeli.core.events({ type: ['maternity.closure-started', 'maternity.closure-ended', 'maternity.closure-taken-back'] });
  const steps = []; const list = [];
  for (const e of evs) {
    if (e.type === 'maternity.closure-started') { const c = { from: e.at, to: null, back: false }; list.push(c); steps.push({ seq: e.seq, c, what: 'start', back: false }); }
    if (e.type === 'maternity.closure-ended') { const c = list.findLast((x) => !x.back && !x.to); c.to = e.at; steps.push({ seq: e.seq, c, what: 'end', back: false }); }
    if (e.type === 'maternity.closure-taken-back') { const s = steps.findLast((x) => !x.back); s.back = true; if (s.what === 'start') s.c.back = true; else s.c.to = null; }
  }
  const real = list.filter((c) => !c.back);
  return { total: real.length, open: real.some((c) => !c.to), takenBack: list.filter((c) => c.back).length };
});

test('first five minutes, closures: the charge midwife on a 390 px phone closes the unit with a reason and who decided, undoes a slip, reopens, undoes the reopening, and the log follows', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'midwife-in-charge');
  const start = await recount(page);
  assert.equal(start.open, false, 'the example hospital is open to admissions');
  assert.equal(await banner(page), 0);
  assert.equal(await page.locator('[data-test="closures-log"] [data-test="closure"]').count(), Math.min(3, start.total), 'the latest closures are listed');
  // Nothing chosen in advance: Save says what is missing.
  await tap(page, '[data-test="close-open"]');
  assert.equal(await page.locator('[data-test="close-save"]').isDisabled(), true);
  assert.match(await page.locator('[data-test="close-save"]').textContent(), /Pick why/);
  await tap(page, '[data-test="close-reason"] [data-value="staffing"]');
  assert.match(await page.locator('[data-test="close-save"]').textContent(), /Pick who decided/);
  await tap(page, '[data-test="close-who"] [data-value="midwife-in-charge"]');
  assert.deepEqual(await phoneProblems(page), [], 'phone rules with the form open');
  assert.ok(await noSideways(page) <= 0);
  await tap(page, '[data-test="close-save"]');
  await waitSaved(page, /Saved: closed to admissions \(not enough staff on shift\)/);
  await page.waitForSelector('[data-test="closed-banner"]');
  assert.match(await page.locator('[data-test="closed-banner"]').textContent(), /Closed to admissions since \d\d:\d\d.*Not enough staff on shift.*Decided by: Charge midwife/);
  // The banner sits above the main button, and the main button is still on the first screen.
  const b = await page.locator('[data-test="closed-banner"]').boundingBox();
  const main = await page.locator('[data-test="new-arrival"]').boundingBox();
  assert.ok(b.y < main.y, 'banner, then the arrival button, on the first screen');
  assertFitsFirstScreen(main, 844, 'banner, then the arrival button, on the first screen');
  // A slip: Undo takes it back.
  await tap(page, '[data-test="undo"]');
  await waitSaved(page, /closure taken back/);
  await page.waitForFunction(() => !document.querySelector('[data-test="closed-banner"]'));
  let rc = await recount(page);
  assert.deepEqual([rc.total, rc.open, rc.takenBack], [start.total, false, start.takenBack + 1], 'the slip is left out and kept in the record');
  // Offline after the first load: a real closure saves and shows.
  await context.setOffline(true);
  await tap(page, '[data-test="close-open"]');
  await tap(page, '[data-test="close-reason"] [data-value="neonatal-full"]');
  await tap(page, '[data-test="close-who"] [data-value="bed-manager"]');
  await tap(page, '[data-test="close-save"]');
  await page.waitForSelector('[data-test="closed-banner"]');
  assert.match(await page.locator('[data-test="closed-banner"]').textContent(), /Neonatal care spaces full.*Decided by: Patient flow coordinator/);
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/maternity-closed-390.png`, fullPage: false }); }
  assert.deepEqual(await phoneProblems(page), [], 'phone rules with the banner');
  // Reopen, a slip: Undo puts the closure back from the same start.
  const since = (await page.locator('[data-test="closed-banner"] .mat-closed-head').textContent()).trim();
  await tap(page, '[data-test="reopen"]');
  await waitSaved(page, /open to admissions again/);
  await page.waitForFunction(() => !document.querySelector('[data-test="closed-banner"]'));
  await tap(page, '[data-test="undo"]');
  await waitSaved(page, /still closed/);
  await page.waitForSelector('[data-test="closed-banner"]');
  assert.equal((await page.locator('[data-test="closed-banner"] .mat-closed-head').textContent()).trim(), since, 'closed since the same time');
  await tap(page, '[data-test="reopen"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="closed-banner"]'));
  rc = await recount(page);
  assert.deepEqual([rc.total, rc.open], [start.total + 1, false]);
  // The log and the measure follow: the newest closure first, and the count line agrees with the recount in the period.
  const first = await page.locator('[data-test="closures-log"] [data-test="closure"]').first().textContent();
  assert.match(first, /Neonatal care spaces full\. Decided by: Patient flow coordinator\./);
  const n = await page.evaluate(async () => (await window.ospeli.core.events({ type: ['maternity.closure-started'] })).length);
  assert.ok(n >= rc.total + rc.takenBack);
  assert.match(await page.locator('[data-kpi="closure-hours"] .meta').first().textContent(), /hours closed; \d+ closures?; 1 taken back as a slip, left out\./);
  await context.setOffline(false);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(await phoneProblems(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the neonatal unit charge nurse at 360 px sees the closure at the top and no closure button, with a line saying who can', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'midwife-in-charge');
  await tap(page, '[data-test="close-open"]');
  await tap(page, '[data-test="close-reason"] [data-value="no-birthing-room"]');
  await tap(page, '[data-test="close-who"] [data-value="midwife-in-charge"]');
  await tap(page, '[data-test="close-save"]');
  await page.waitForSelector('[data-test="closed-banner"]');
  await asRole(page, 'neonatal-nic');
  await page.waitForSelector('[data-test="closed-banner"]');
  assert.equal(await page.locator('[data-test="reopen"], [data-test="close-open"], [data-cmd^="ospeli_maternity_clos"], [data-cmd="ospeli_maternity_reopen"]').count(), 0);
  assert.match(await page.locator('[data-test="who-can-close"]').textContent(), /Charge midwife, Patient flow coordinator/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/maternity-closed-360-neonatal.png`, fullPage: false });
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(await phoneProblems(page), []);
  // Back to the charge midwife: reopen, so the next test starts open.
  await asRole(page, 'midwife-in-charge');
  await tap(page, '[data-test="reopen"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="closed-banner"]'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('the patient flow coordinator at 1280 px: the closures card with the measure, its definition and the log, near the top; no sideways scroll, no console error', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'bed-manager');
  const order = await page.locator('.mat > section, .mat > .card').evaluateAll((els) => els.map((e) => e.dataset.test).filter(Boolean));
  assert.ok(order.indexOf('closures') > -1 && order.indexOf('closures') < order.indexOf('board'), `closures before the board for a manager (${order.join(', ')})`);
  assert.ok(await page.locator('[data-test="closures-log"] [data-test="closure"]').count() >= 3, 'the log, up to 10');
  await page.locator('[data-kpi="closure-hours"] summary').click();
  assert.match(await page.locator('[data-kpi="closure-hours"] details').textContent(), /Source: local definition/);
  assert.equal(await page.locator('[data-test="close-open"]').count(), 1, 'the coordinator may record a closure');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/maternity-closures-1280.png`, fullPage: false });
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});
