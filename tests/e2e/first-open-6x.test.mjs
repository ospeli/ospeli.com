// First open on a cheap phone (swarm 4 Dec): Now, the first useful screen, is drawn in under 5 s
// with the processor 6 times slower (Chrome's own throttle) on a 390 x 844 phone, with the
// standard synthetic example hospital: on a first visit (cold) and opened again offline from the
// cache (warm). The time is read in the page (navigation start to the 'ospeli:now-drawn' mark),
// with scripts/first-open.mjs, which prints the same numbers for a person.
// Counts that need the event log say "Still counting" until it is in, then fill in; the numbers
// they fill in with are checked against a whole-log count in tests/unit/first-open-parts.test.mjs.
// A shared test machine can be busy: the budget must be met on one of three tries (one slow try
// on a busy machine is not enough to fail), and every try is printed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { openOnce, startServer, BUDGET_MS, PHONE } from '../../scripts/first-open.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

test(`Now is drawn in under ${BUDGET_MS / 1000} s at ${PHONE.cpu}x slower processor, cold and warm`, { timeout: 30 * 60e3 }, async () => {
  const srv = await startServer();
  const browser = await chromium.launch();
  try {
    const tries = [];
    for (let i = 0; i < 3; i++) {
      const r = await openOnce(browser, srv.appUrl);
      tries.push(r);
      console.log(`try ${i + 1}: cold Now ${r.cold.now} ms (counted ${r.cold.counted} ms), warm Now ${r.warm.now} ms (counted ${r.warm.counted} ms)`);
      assert.deepEqual(r.errors, [], 'no page errors');
      assert.equal(r.offlineServed, true, 'the warm open came from the offline cache');
      if (r.cold.now < BUDGET_MS && r.warm.now < BUDGET_MS) break;
    }
    const best = (k) => Math.min(...tries.map((r) => r[k].now));
    assert.ok(best('cold') < BUDGET_MS, `cold: Now drawn in ${best('cold')} ms at best, budget ${BUDGET_MS} ms`);
    assert.ok(best('warm') < BUDGET_MS, `warm: Now drawn in ${best('warm')} ms at best, budget ${BUDGET_MS} ms`);
  } finally { await browser.close(); await srv.close(); }
});

test('Now first says its counts are still counting, then fills every one in from the whole log', { timeout: 5 * 60e3 }, async () => {
  const srv = await startServer();
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: PHONE.width, height: PHONE.height }, hasTouch: true, isMobile: true });
    await context.addInitScript(() => {
      window.__OSPELI_TEST__ = true;
      // This test is about the example hospital's Now and its key number tiles (header). Since #324 a
      // new phone loads Example Polyclinic and opens on Clinics, so the hospital is chosen here, as
      // tests/e2e/helpers.mjs does for the older tests.
      window.__OSPELI_FIRST_EXAMPLE__ = 'hospital';
      // What Now showed when it was first drawn, kept by a watcher set before any page script runs.
      window.__seen = { counting: false, kpiCounting: 0, eventsCounting: false };
      new MutationObserver(() => {
        const n = document.querySelectorAll('[data-test="kpi-counting"]').length;
        if (n) { window.__seen.counting = true; window.__seen.kpiCounting = Math.max(window.__seen.kpiCounting, n); }
        if (document.querySelector('[data-counting="events"]')) window.__seen.eventsCounting = true;
      }).observe(document, { childList: true, subtree: true });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(srv.appUrl);
    await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
    const seen = await page.evaluate(() => window.__seen);
    assert.equal(seen.counting, true, 'the key numbers said "Still counting" before the log was in');
    assert.ok(seen.kpiCounting >= 6, 'every key number tile said so');
    assert.equal(seen.eventsCounting, true, 'the events logged count said so');
    assert.equal(await page.locator('[data-counting]').count(), 0, 'nothing is still counting once ready');
    assert.equal(await page.locator('[data-test="kpi-counting"]').count(), 0);
    // Each tile now shows the KPI worked out from the whole log, as a one-go count does.
    const check = await page.evaluate(async () => {
      const { kpiContext } = await import('./modules/kpi-tiles.js');
      const { KPIS, computeKpi, formatKpi } = await import('./core/kpi.js');
      const kctx = await kpiContext(window.ospeli.core);
      const want = Object.fromEntries(KPIS.filter((k) => !k.diagnostic).map((k) => [k.id, formatKpi(k, computeKpi(k.id, kctx.events, kctx.opts).value)]));
      const got = Object.fromEntries([...document.querySelectorAll('#main [data-kpi]')].map((b) => [b.dataset.kpi, b.querySelector('.kpi-value').textContent]));
      return { want, got, events: kctx.events.length, shown: document.querySelector('#main [data-test="events-logged"]').textContent };
    });
    assert.deepEqual(check.got, check.want);
    assert.equal(check.shown, String(check.events), 'events logged is the whole log');
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); await srv.close(); }
});
