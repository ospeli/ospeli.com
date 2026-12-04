// First open on a cheap phone (ospeli/ospeli swarm 4 Dec): how long until Now, the first useful
// screen, is drawn, with the processor 6 times slower (Chrome's own throttle), on a 390 x 844
// phone, with the standard synthetic example hospital. Measures only; never fails a build.
//   cold: a first visit (nothing stored, nothing cached): the example site is made and stored.
//   warm: the same phone opened again with no connection, from the offline cache, with a
//         department chosen (the flow strip and "Needs you" are drawn too).
// Time is read in the page, from the start of the navigation: to the 'ospeli:now-drawn' mark (Now
// on the screen; before that mark existed, Now was drawn at 'ospeli:ready'), and to 'ospeli:counted'
// (every count on it filled in from the whole event log; before, 'ospeli:ready'), printed beside it.
//   node scripts/first-open.mjs [--runs 5] [--json]
// Synthetic data only; a local static server; nothing leaves this machine.
import { createRequire } from 'node:module';
import { createServer } from './serve.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
export const PHONE = { width: 390, height: 844, cpu: 6 };
export const BUDGET_MS = 5000;

const marks = async (page) => {
  const m = await page.evaluate(() => Object.fromEntries(performance.getEntriesByType('mark')
    .filter((x) => x.name.startsWith('ospeli:')).map((x) => [x.name.slice(7), Math.round(x.startTime)])));
  return { ...m, now: m['now-drawn'] ?? m.ready, counted: m.counted ?? m.ready };
};

// One run: a fresh phone, a cold first open, then a warm one offline. Returns the times in ms.
export async function openOnce(browser, appUrl, { department = 'wards' } = {}) {
  const context = await browser.newContext({ viewport: { width: PHONE.width, height: PHONE.height }, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: PHONE.cpu });
    await page.goto(appUrl);
    await page.waitForSelector('html[data-ready="true"]', { timeout: 180000 });
    const cold = await marks(page);
    await page.waitForFunction(() => navigator.serviceWorker?.ready.then(() => true), null, { timeout: 180000 });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60000 }).catch(() => {});
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); // setup between the two opens is not timed
    if (department) {
      await page.locator('#dept-sheet[open]').waitFor({ timeout: 30000 }).catch(() => {});
      if (!(await page.locator('#dept-sheet[open]').count())) await page.locator('#dept-btn').press('Enter');
      await page.locator(`#dept-sheet [data-dept="${department}"]`).press('Enter');
      await page.waitForFunction((d) => document.documentElement.dataset.department === d, department);
    }
    await page.waitForTimeout(1500);
    await context.setOffline(true);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: PHONE.cpu });
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 180000 });
    const warm = await marks(page);
    const offlineServed = await page.evaluate(() => !!navigator.serviceWorker.controller);
    return { cold, warm, offlineServed, errors };
  } finally { await context.close(); }
}

export async function startServer() {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, appUrl: `http://127.0.0.1:${server.address().port}/app/`, close: () => new Promise((r) => server.close(r)) };
}

export const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2)) : null; };

if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf('--runs');
  const runs = at > 0 ? Number(process.argv[at + 1]) : 5;
  const srv = await startServer();
  const browser = await chromium.launch();
  const all = [];
  try {
    for (let i = 0; i < runs; i++) {
      const r = await openOnce(browser, srv.appUrl);
      all.push(r);
      console.error(`run ${i + 1}: cold Now ${r.cold.now} ms (counted ${r.cold.counted}), warm Now ${r.warm.now} ms (counted ${r.warm.counted}), offline ${r.offlineServed}${r.errors.length ? `, errors: ${r.errors.join(' | ')}` : ''}`);
    }
  } finally { await browser.close(); await srv.close(); }
  const pick = (k, m) => all.map((r) => r[k][m] ?? null);
  const out = { phone: PHONE, budgetMs: BUDGET_MS, runs,
    cold: { nowMs: median(pick('cold', 'now')), countedMs: median(pick('cold', 'counted')), each: pick('cold', 'now') },
    warm: { nowMs: median(pick('warm', 'now')), countedMs: median(pick('warm', 'counted')), each: pick('warm', 'now') } };
  if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 1));
  else {
    const s = (ms) => (ms == null ? '-' : `${(ms / 1000).toFixed(2)} s`);
    console.log(`Phone ${PHONE.width}x${PHONE.height}, processor ${PHONE.cpu}x slower. Median of ${runs} runs. Budget ${s(BUDGET_MS)} to Now drawn.`);
    console.log(`Cold (first visit):   Now drawn ${s(out.cold.nowMs)}  every count filled ${s(out.cold.countedMs)}  runs: ${out.cold.each.join(', ')}`);
    console.log(`Warm (offline cache): Now drawn ${s(out.warm.nowMs)}  every count filled ${s(out.warm.countedMs)}  runs: ${out.warm.each.join(', ')}`);
  }
}
