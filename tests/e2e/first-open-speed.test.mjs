// First open on a cheap phone (issue "First open under 5 s on a cheap phone"): from navigation to
// the Now screen showing the example hospital's numbers, and to the screen answering a tap, in
// under 5 seconds with the processor slowed six times (Chrome's CPU throttling, as DevTools does)
// on a 390 x 844 phone screen.
//   cold: nothing stored, the example hospital is made on this first open.
//   warm: a 90-day example hospital is stored and the app is saved on the device (service worker).
// Three runs each; the median must be under 5 s. The numbers are printed for the issue.
// A second test checks that the screen gives the same answers once the whole log is in, and that a
// change made while older records are still loading is kept exactly once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

const RUNS = 3;
const LIMIT_MS = 5000;
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

// In the page, from navigation start: when Now first shows its numbers (the "On this device"
// counts of wards and beds, above zero), and when the department sheet opens or closes (a tap
// answered). Recorded by the page itself, so the test's own polling does not count.
function watch() {
  window.__speed = { home: null, sheet: [] };
  const look = () => {
    const s = window.__speed;
    if (s.home == null && /^#\/?(home)?$/.test(location.hash || '#/')) {
      const nums = [...document.querySelectorAll('#main .stats .stat b')].map((b) => Number(b.textContent));
      if (nums.length >= 2 && nums[0] > 0 && nums[1] > 0) s.home = performance.now();
    }
    const sheet = document.getElementById('dept-sheet');
    const open = !!sheet?.open;
    if (s.sheet.length === 0 ? open : s.sheet[s.sheet.length - 1].open !== open) s.sheet.push({ open, at: performance.now() });
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
}

async function phoneContext() {
  const context = await env.browser.newContext(PHONE);
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  await context.addInitScript(watch);
  return context;
}
const slow = async (context, page) => (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 6 });

// After Now first shows its numbers: tap (a real touch). Cold: the department sheet is open on a
// first open, so tap "Wards" in it; answered when the sheet closes. Warm: tap the department chip;
// answered when the sheet opens.
async function measure(page, cold) {
  await page.waitForFunction(() => window.__speed?.home != null, null, { timeout: 120000 });
  const home = await page.evaluate(() => window.__speed.home);
  if (cold) {
    await page.waitForSelector('#dept-sheet[open] [data-dept="wards"]', { timeout: 120000 });
    await page.tap('#dept-sheet [data-dept="wards"]');
  } else {
    await page.tap('#dept-btn');
  }
  const want = !cold;
  await page.waitForFunction((w) => window.__speed.sheet.some((x, i) => i > 0 && x.open === w) || (w && window.__speed.sheet[0]?.open), want, { timeout: 120000 });
  const tap = await page.evaluate((w) => window.__speed.sheet.filter((x) => x.open === w).at(-1).at, want);
  return { home: Math.round(home), tap: Math.round(tap) };
}

test('first open is under 5 s at 6x CPU slowdown on a phone screen: cold and warm (90 days), median of 3', { timeout: 30 * 60000 }, async () => {
  const results = { cold: [], warm: [] };
  for (let i = 0; i < RUNS; i++) {
    const context = await phoneContext();
    const page = await context.newPage();
    await slow(context, page);
    await page.goto(env.appUrl, { waitUntil: 'commit' }); // the page's own clock is what is measured
    results.cold.push(await measure(page, true));
    await context.close();
  }

  // One device with a 90-day example hospital stored and the app saved by the service worker.
  const context = await phoneContext();
  const page = await context.newPage();
  await page.goto(env.appUrl);
  await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  await page.evaluate(async () => {
    const g = await import('./core/generator.js');
    const { core } = window.ospeli;
    await core.reset();
    await g.loadSyntheticHospital(core, { end: g.currentHour(), days: 90 });
    await core.setMeta('department', 'wards');
    await core.setMeta('role', 'ward-nurse');
    await navigator.serviceWorker.ready;
  });
  const events = await page.evaluate(() => window.ospeli.core.eventCount());
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'the app is saved on the device');
  await slow(context, page);
  for (let i = 0; i < RUNS; i++) {
    await page.reload({ waitUntil: 'commit' });
    results.warm.push(await measure(page, false));
    await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  }
  await context.close();

  const sum = Object.fromEntries(Object.entries(results).map(([k, list]) => [k, { home: median(list.map((r) => r.home)), tap: median(list.map((r) => r.tap)), runs: list }]));
  console.log(`first-open-speed (6x CPU, 390x844; warm log ${events} events): ${JSON.stringify(sum)}`);
  for (const k of ['cold', 'warm']) {
    assert.ok(sum[k].home <= LIMIT_MS, `${k}: Now shows its numbers in ${sum[k].home} ms (median), over ${LIMIT_MS} ms`);
    assert.ok(sum[k].tap <= LIMIT_MS, `${k}: a tap is answered at ${sum[k].tap} ms (median), over ${LIMIT_MS} ms`);
  }
});

// What storage holds, read directly in the page (never through the app's adapter).
const RAW = () => new Promise((resolve, reject) => {
  const r = indexedDB.open('ospeli');
  r.onerror = () => reject(r.error);
  r.onsuccess = () => { const q = r.result.transaction('events').objectStore('events').getAll(); q.onsuccess = () => { r.result.close(); resolve(q.result); }; };
});

test('a big log read in the background: the same answers once it is in, and a change made meanwhile is kept once', { timeout: 10 * 60000 }, async () => {
  const context = await phoneContext();
  const page = await context.newPage();
  await page.goto(env.appUrl);
  await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  await page.evaluate(async () => {
    const g = await import('./core/generator.js');
    const { core } = window.ospeli;
    await core.reset();
    await g.loadSyntheticHospital(core, { end: g.currentHour(), days: 30 });
    await core.setMeta('department', 'wards');
  });
  await page.reload();
  // As soon as the app has a core: add an event and run a checked append while the log may still be loading.
  await page.waitForFunction(() => !!window.ospeli?.core, null, { timeout: 120000 });
  const during = await page.evaluate(async () => {
    const { core } = window.ospeli;
    const loading = core.logLoading === true;
    const one = await core.appendEvent({ type: 'bed.cleaning-started', subject: 'bed-a1-01', actorRole: 'ward-nurse' });
    let seen = null;
    const [two] = await core.appendChecked(async (all) => { seen = { n: all.length, last: all.at(-1).seq }; return [{ type: 'bed.cleaning-started', subject: 'bed-a1-02', actorRole: 'ward-nurse' }]; });
    return { loading, one: one.seq, two: two.seq, seen };
  });
  await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  const check = await page.evaluate(async ([rawSrc, one]) => {
    const stored = await (0, eval)(rawSrc)();
    const { KPIS, computeKpi } = await import('./core/kpi.js');
    const { kpiContext } = await import('./modules/kpi-tiles.js');
    const k = await kpiContext(window.ospeli.core);
    const seqs = (l) => l.map((e) => e.seq).join(',');
    return {
      sameLog: seqs(await window.ospeli.core.events()) === seqs(stored) && JSON.stringify(k.events) === JSON.stringify(stored),
      once: stored.filter((e) => e.seq === one).length,
      sameKpis: KPIS.every((x) => JSON.stringify(computeKpi(x.id, k.events, k.opts)) === JSON.stringify(computeKpi(x.id, stored, k.opts))),
    };
  }, [`(${RAW})`, during.one]);
  assert.equal(during.seen.n, during.one, 'the checked append saw the whole log, the event just added included');
  assert.equal(during.two, during.one + 1);
  assert.ok(check.sameLog, 'the app reads exactly what storage holds, each event once');
  assert.equal(check.once, 1);
  assert.ok(check.sameKpis, 'every KPI is the same from the loaded log and from storage');
  // Now, drawn again once the log is in, shows its key numbers.
  await page.waitForSelector('#main [data-test="now-keys"]', { timeout: 120000 });
  await context.close();
});
