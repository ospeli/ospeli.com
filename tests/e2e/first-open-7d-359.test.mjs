// Pilot pack P22 (ospeli/ospeli#359): first open on a cheap phone under 5 s, the last 7 days first.
// Example Polyclinic as a new phone gets it (a month of synthetic events, from the generator), on a
// 390 x 844 phone with the processor 6 times slower (Chrome's own throttle):
//   - a first visit (cold) and an open of the same phone again (warm) draw the first screen (Clinics,
//     the 'ospeli:now-drawn' mark) in under 5 s, on one of three tries (a shared machine can be busy);
//   - on the warm open, the event log read out of storage before the first screen is drawn holds the
//     last 7 days only; the older weeks are read after it, while the page says so in plain words;
//   - once ready, the note is gone and the page reads the same drawn again with the whole log in.
// What was read is watched from outside the app: IndexedDB's own getAll and cursors on the events
// store, counted before and after the first screen is on the page. The times are taken with the real
// clock (a fixed clock also stops the page's performance marks); the reads and the second draw are
// checked on another phone with the clock fixed, so both draws read the same.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

const BUDGET_MS = 5000;
const CPU = 6;
const DAY = 86400000;
const FIXED = new Date('2026-12-02T15:20:00.000Z'); // a Wednesday, clinics open
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// Set before any page script runs: every whole read and every cursor step on the events store, with
// whether the first screen was already drawn, and whether the "older weeks" note was ever on the page.
function watchReads() {
  window.__OSPELI_TEST__ = true;
  window.__reads = [];
  window.__olderNote = false;
  // The first screen is on the page once the router has said which page it drew.
  const drawn = () => !!document.documentElement.dataset.route;
  const onEvents = (os) => { try { return os.name === 'events'; } catch { return false; } };
  const getAll = IDBObjectStore.prototype.getAll;
  IDBObjectStore.prototype.getAll = function (...args) {
    const r = getAll.apply(this, args);
    if (onEvents(this)) r.addEventListener('success', () => window.__reads.push({ kind: 'getAll', n: r.result.length, ats: r.result.map((e) => e.at), drawn: drawn() }));
    return r;
  };
  const openCursor = IDBObjectStore.prototype.openCursor;
  IDBObjectStore.prototype.openCursor = function (...args) {
    const r = openCursor.apply(this, args);
    if (onEvents(this)) r.addEventListener('success', () => { if (r.result) window.__reads.push({ kind: 'cursor', n: 1, ats: [r.result.value.at], drawn: drawn() }); });
    return r;
  };
  // What the first screen said about today's clinic, before the whole log was in.
  window.__firstClinic = null;
  new MutationObserver(() => {
    if (document.querySelector('[data-test="older-weeks"]')) window.__olderNote = true;
    const c = document.querySelector('#main [data-test="clinic"], #main [data-test="no-clinic"]');
    if (c && window.__firstClinic === null) window.__firstClinic = `${c.dataset.test}: ${c.textContent.replace(/\s+/g, ' ').trim().slice(0, 80)}`;
  })
    .observe(document, { childList: true, subtree: true });
}

const nowDrawn = (page) => page.evaluate(() => Math.round(performance.getEntriesByName('ospeli:now-drawn')[0]?.startTime ?? Infinity));
const mainText = (page) => page.evaluate(() => {
  const m = document.querySelector('#main').cloneNode(true);
  for (const n of m.querySelectorAll('dialog')) n.remove();
  return m.textContent.replace(/\s+/g, ' ').trim();
});

async function tryOnce({ fixed = false } = {}) {
  // ospeliExample: null: the app's own first open, Example Polyclinic on Clinics (#324).
  const context = await env.browser.newContext({ ospeliExample: null, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript(watchReads);
  const page = await context.newPage();
  if (fixed) await page.clock.setFixedTime(FIXED);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = await context.newCDPSession(page);
  try {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await page.goto(env.appUrl);
    await page.waitForSelector('html[data-ready="true"]', { timeout: 180000 });
    const cold = await nowDrawn(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    // The stored log: a month of the polyclinic's events, all stored before the second open.
    const log = await page.evaluate(async () => {
      const all = await window.ospeli.core.db.getAll('events');
      return { n: all.length, first: all[0].at, last: all[all.length - 1].at, route: document.documentElement.dataset.route };
    });
    await page.waitForTimeout(500);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 180000 });
    const warm = await nowDrawn(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const seen = await page.evaluate(() => ({ reads: window.__reads, olderNote: window.__olderNote, firstClinic: window.__firstClinic, route: document.documentElement.dataset.route }));
    return { context, page, errors, cold, warm, log, seen };
  } catch (err) { await context.close(); throw err; }
}

test(`Example Polyclinic with a month of events: the first screen is drawn in under ${BUDGET_MS / 1000} s at ${CPU}x slower, cold and warm`, { timeout: 30 * 60e3 }, async () => {
  const tries = [];
  let last = null;
  for (let i = 0; i < 3; i++) {
    if (last) await last.context.close();
    last = await tryOnce();
    tries.push({ cold: last.cold, warm: last.warm });
    console.log(`try ${i + 1}: cold ${last.cold} ms, warm ${last.warm} ms (${last.log.n} events stored)`);
    if (last.cold < BUDGET_MS && last.warm < BUDGET_MS) break;
  }
  await last.context.close();
  const span = (Date.parse(last.log.last) - Date.parse(last.log.first)) / DAY;
  assert.ok(span >= 28 && last.log.n > 3000, `timed with a month of events: ${last.log.n} over ${span.toFixed(1)} days`);
  assert.equal(last.log.route, '#/clinics');
  // Fast enough on one of the tries.
  const best = (k) => Math.min(...tries.map((t) => t[k]));
  assert.ok(best('cold') < BUDGET_MS, `first visit: Clinics drawn in ${best('cold')} ms at best, budget ${BUDGET_MS} ms`);
  assert.ok(best('warm') < BUDGET_MS, `opened again: Clinics drawn in ${best('warm')} ms at best, budget ${BUDGET_MS} ms`);
});

test('opened again: the last 7 days are read before the first screen, the older weeks after, said in plain words; then the page is whole', { timeout: 10 * 60e3 }, async () => {
  const { context, page, errors, log, seen } = await tryOnce({ fixed: true });
  try {
    // A month of history, as the pilot seed brings (P21).
    const span = (Date.parse(log.last) - Date.parse(log.first)) / DAY;
    assert.ok(span >= 28, `the stored log covers 4 weeks or more: ${span.toFixed(1)} days`);
    assert.ok(log.n > 3000, `a month of the polyclinic's events: ${log.n}`);
    assert.equal(log.route, '#/clinics', 'a new phone opens on Clinics');
    assert.equal(seen.route, '#/clinics', 'and opens there again');

    // Opened again: before the first screen, only the last 7 days of the log came out of storage.
    const from = Date.parse(log.last) - 7 * DAY;
    const early = seen.reads.filter((r) => !r.drawn);
    const earlyWhole = early.filter((r) => r.kind === 'getAll');
    const earlyRecords = earlyWhole.reduce((s, r) => s + r.n, 0);
    const older = earlyWhole.flatMap((r) => r.ats).filter((at) => Date.parse(at) < from);
    assert.ok(earlyWhole.length >= 1, 'the first screen read the recent part of the log');
    assert.equal(older.length, 0, `read before the first screen: ${earlyRecords} events, ${older.length} of them older than 7 days (from ${new Date(from).toISOString()})`);
    assert.ok(earlyRecords < log.n / 2, `read before the first screen: ${earlyRecords} of ${log.n} events`);
    const steps = early.filter((r) => r.kind === 'cursor').length;
    assert.ok(steps <= 40, `at most a few single records looked at to find where the 7 days start: ${steps}`);
    // The older weeks are read after it.
    const lateMax = Math.max(0, ...seen.reads.filter((r) => r.drawn && r.kind === 'getAll').map((r) => r.n));
    assert.equal(lateMax, log.n, 'after the first screen the whole log is read');

    // Said on the page while the older weeks were coming in; gone once they are in.
    assert.equal(seen.olderNote, true, 'the page said the older weeks were still loading');
    assert.equal(await page.locator('[data-test="older-weeks"]').count(), 0, 'no note once ready');

    // Once ready, the page reads as it does drawn again with the whole log in.
    const first = await mainText(page);
    // And the first screen, drawn from the last 7 days, already said what the whole log says about
    // today's clinic: a receptionist acts on it at once. (Clinics planned weeks ahead are in the older weeks.)
    const whole = await page.evaluate(() => { const c = document.querySelector('#main [data-test="clinic"], #main [data-test="no-clinic"]'); return `${c.dataset.test}: ${c.textContent.replace(/\s+/g, ' ').trim().slice(0, 80)}`; });
    assert.equal(seen.firstClinic, whole, 'the first screen shows the same clinic today as the whole log');
    await page.evaluate(() => { location.hash = '#/me'; });
    await page.waitForSelector('#main #role-select');
    await page.evaluate(() => { location.hash = '#/clinics'; });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics' && document.querySelector('.cl [data-test="clinic"]'));
    assert.equal(await mainText(page), first, 'Clinics reads the same drawn again with the whole log in');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
