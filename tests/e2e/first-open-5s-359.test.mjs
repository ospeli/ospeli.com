// Pilot pack P22 (ospeli/ospeli#359): first open on a cheap phone under 5 s, on the polyclinic seed.
// Example Polyclinic as a new phone gets it, on a 390 x 844 phone with the processor 6 times slower
// (Chrome's own throttle), timed from the start of the navigation to the moment the first screen,
// Clinics, is on the page with real content: today's clinic and its queue counts.
//   - fresh install (cold): nothing stored, nothing cached; the example site is made and stored;
//   - warm reopen: the same phone opened again with no connection, from the offline cache, reading
//     the stored log (a month of the polyclinic's events) out of storage.
// Budget 5 s, best of 3 tries (a shared test machine can be busy); every try is printed.
// The log is a month: the polyclinic seed is 30 days of generated events (about 6,000). A second
// test times a warm reopen with the same generator's polyclinic over 60 days stored instead (about
// twice the events), so the budget still holds when the pilot's month seed (P21) adds walks,
// actions and complaints to the month.
// The speed must never cost a wrong answer (lead decision on #359: no date cut for state screens):
// what the first screen says about today's clinic is what it says once the whole log is in.
// Taken as it is from pilot/first-open-5s 692dd662 (lane A, 6 Dec) onto main without that branch's
// core.js storing change (held for a core read): main meets the budget on its own (lane A SLIM, 10 Dec).
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { startApp, waitUntil } from './helpers.mjs';

const BUDGET_MS = 5000;
const CPU = 6;
const DAY = 86400000;
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const load = () => { try { return execSync('uptime', { encoding: 'utf8' }).trim().replace(/^.*load/, 'load'); } catch { return 'load unknown'; } };

// Set before any page script runs: when Clinics is first on the page with real content (today's
// clinic, or the plain "no clinic today", and the queue counts), in ms from the navigation start,
// and what it said about today's clinic then.
function watchFirstScreen() {
  window.__OSPELI_TEST__ = true;
  window.__clinicsAt = null;
  window.__firstClinic = null;
  window.__firstClinicWall = null;
  const look = () => {
    if (window.__clinicsAt !== null) return;
    const c = document.querySelector('#main [data-test="clinic"], #main [data-test="no-clinic"]');
    const counts = document.querySelector('#main [data-test="counts"]');
    if (c && (counts || c.dataset.test === 'no-clinic')) {
      window.__clinicsAt = Math.round(performance.now());
      window.__firstClinic = `${c.dataset.test}: ${c.textContent.replace(/\s+/g, ' ').trim()}`;
      window.__firstClinicWall = Date.now();
    }
  };
  new MutationObserver(look).observe(document, { childList: true, subtree: true });
}

const clinicNow = (page) => page.evaluate(() => {
  const c = document.querySelector('#main [data-test="clinic"], #main [data-test="no-clinic"]');
  return { text: c ? `${c.dataset.test}: ${c.textContent.replace(/\s+/g, ' ').trim()}` : null, wall: Date.now() };
});
const seen = (page) => page.evaluate(() => ({
  at: window.__clinicsAt, clinic: window.__firstClinic, wall: window.__firstClinicWall, route: document.documentElement.dataset.route,
  nowDrawn: Math.round(performance.getEntriesByName('ospeli:now-drawn')[0]?.startTime ?? -1),
}));

// A heavier log (headroom for the pilot's month seed, P21): the same phone's example made again by
// the app's own generator over 60 days instead of 30 (about twice the events), stored while the
// phone is not timed. The phone keeps its role and department, so it opens on Clinics again.
async function heavierLog(page) {
  return page.evaluate(async () => {
    const { loadSyntheticHospital } = await import('/app/core/generator.js');
    const core = window.ospeli.core;
    const keep = await Promise.all(['role', 'department', 'firstRunDone'].map(async (k) => [k, await core.getMeta(k)]));
    const end = (await core.getMeta('generator')).end;
    await core.reset();
    await loadSyntheticHospital(core, { example: 'polyclinic', days: 60, end });
    for (const [k, v] of keep) await core.setMeta(k, v);
    await core.setMeta('history-replaced', null); // a test's own swap, not a person's reset
    return (await core.db.getAll('events')).length;
  });
}

async function tryOnce({ heavier = false } = {}) {
  // ospeliExample: null: the app's own first open, Example Polyclinic on Clinics (#324).
  const context = await env.browser.newContext({ ospeliExample: null, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript(watchFirstScreen);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = await context.newCDPSession(page);
  try {
    const coldLoad = load();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await page.goto(env.appUrl);
    await page.waitForSelector('html[data-ready="true"]', { timeout: 180000 });
    const cold = await seen(page);
    const coldReady = await clinicNow(page);
    // Setup between the two opens is not timed.
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await waitUntil(page, async () => { await navigator.serviceWorker?.ready; return true; }, null, { timeout: 180000 });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60000 }).catch(() => {});
    if (heavier) await heavierLog(page);
    const log = await page.evaluate(async () => {
      const all = await window.ospeli.core.db.getAll('events');
      return { n: all.length, first: all[0].at, last: all[all.length - 1].at };
    });
    await page.waitForTimeout(500);
    await context.setOffline(true);
    const warmLoad = load();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 180000 });
    const warm = await seen(page);
    const warmReady = await clinicNow(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const offlineServed = await page.evaluate(() => !!navigator.serviceWorker.controller);
    return { context, page, errors, cold, warm, coldReady, warmReady, log, offlineServed, coldLoad, warmLoad };
  } catch (err) { await context.close(); throw err; }
}

async function timed(label, opts) {
  const tries = [];
  for (let i = 0; i < 3; i++) {
    const r = await tryOnce(opts);
    await r.context.close();
    tries.push(r);
    console.log(`${label} try ${i + 1}: cold Clinics ${r.cold.at} ms (now-drawn ${r.cold.nowDrawn}; ${r.coldLoad}), warm Clinics ${r.warm.at} ms (now-drawn ${r.warm.nowDrawn}; ${r.warmLoad}); ${r.log.n} events over ${((Date.parse(r.log.last) - Date.parse(r.log.first)) / DAY).toFixed(1)} days`);
  }
  return tries;
}

// "longest N min since arriving" is read against the real clock, so between the first screen and
// the ready screen it moves on with the minutes that really passed (main red 11 Dec, run
// 48851813260: 50 then 51 min, the two reads straddling a minute). Every other word must match
// exactly; the wait may only go up, and by no more than the whole minutes begun between the reads.
const WAIT = /longest (\d+) min since arriving/;
function sameClinic(first, ready, msg) {
  const a = WAIT.exec(first.clinic ?? '');
  const b = WAIT.exec(ready.text ?? '');
  if (!a || !b || a[1] === b[1]) { assert.equal(first.clinic, ready.text, msg); return; }
  assert.equal(first.clinic.replace(WAIT, 'longest N min since arriving'), ready.text.replace(WAIT, 'longest N min since arriving'), msg);
  const moved = Number(b[1]) - Number(a[1]);
  const passed = Math.ceil((ready.wall - first.wall) / 60000);
  assert.ok(Number.isFinite(passed) && moved > 0 && moved <= passed,
    `${msg}: the longest wait moved from ${a[1]} to ${b[1]} min in ${ready.wall - first.wall} ms of real time`);
}

function checkTry(r) {
  assert.deepEqual(r.errors, [], 'no page errors');
  assert.equal(r.offlineServed, true, 'the warm open came from the offline cache');
  for (const k of ['cold', 'warm']) {
    assert.equal(r[k].route, '#/clinics', `${k}: a new phone opens on Clinics`);
    assert.ok(Number.isFinite(r[k].at) && r[k].at > 0, `${k}: Clinics was drawn with its content`);
  }
  // The first screen already says what the whole log says about today's clinic.
  sameClinic(r.cold, r.coldReady, 'cold: the first screen shows the same clinic today as once ready');
  sameClinic(r.warm, r.warmReady, 'warm: the first screen shows the same clinic today as once ready');
  assert.match(r.warm.clinic, /^clinic: /, 'a clinic runs today at the polyclinic (it opens every day)');
}

test(`Example Polyclinic, a month of events: Clinics drawn in under ${BUDGET_MS / 1000} s at ${CPU}x slower, fresh install and warm reopen (best of 3)`, { timeout: 30 * 60e3 }, async () => {
  const tries = await timed('month', {});
  for (const r of tries) checkTry(r);
  const { log } = tries[0];
  const span = (Date.parse(log.last) - Date.parse(log.first)) / DAY;
  assert.ok(span >= 28 && log.n > 3000, `timed with a month of events: ${log.n} over ${span.toFixed(1)} days`);
  const best = (k) => Math.min(...tries.map((t) => t[k].at));
  console.log(`month best: cold ${best('cold')} ms, warm ${best('warm')} ms`);
  assert.ok(best('cold') < BUDGET_MS, `fresh install: Clinics drawn in ${best('cold')} ms at best, budget ${BUDGET_MS} ms`);
  assert.ok(best('warm') < BUDGET_MS, `warm reopen: Clinics drawn in ${best('warm')} ms at best, budget ${BUDGET_MS} ms`);
});

test(`Example Polyclinic with about twice the month's events stored: warm reopen still under ${BUDGET_MS / 1000} s at ${CPU}x slower (best of 3)`, { timeout: 30 * 60e3 }, async () => {
  const tries = await timed('heavier', { heavier: true });
  for (const r of tries) checkTry(r);
  const { log } = tries[0];
  assert.ok(log.n > 10000, `the stored log is about twice the month: ${log.n} events`);
  const best = Math.min(...tries.map((t) => t.warm.at));
  console.log(`heavier best: warm ${best} ms`);
  assert.ok(best < BUDGET_MS, `warm reopen with ${log.n} events: Clinics drawn in ${best} ms at best, budget ${BUDGET_MS} ms`);
});
