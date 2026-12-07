// Shared by the first-open tests of pilot pack P22 (ospeli/ospeli#359): a new phone as the first
// open is defined in tests/e2e/first-open-5s.test.mjs (fresh profile, 390 x 844 touch, Chrome's CPU
// throttle, the clock pinned to a Saturday at 10:00 site time), and how long it takes.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const { chromium } = require('playwright');

export const BUDGET_MS = 5000;
export const CPU = 6;
export const BIG_DAYS = 84;
export const SATURDAY = '2026-11-21T14:00:00Z'; // Saturday 10:00 at the example site (UTC-4)

// Set before any page script: the test hook, the history length asked for, and a watcher that
// marks the moment the live clinic queue is on the screen.
// The pinned clock (page.clock) puts a stand-in for the page's performance object, whose marks go
// nowhere; the real one is kept here, before it does, and put back after (realTimeline), so the
// app's own marks and this watcher's are on the browser's own timeline. The app reads the time of
// day from Date only, which stays pinned.
function watchQueue({ days }) {
  const perf = window.performance;
  window.__realPerf = perf;
  window.__OSPELI_TEST__ = true;
  if (days) window.__OSPELI_SEED_DAYS__ = days;
  const seen = () => {
    if (window.__queueSeen) return;
    const q = document.querySelector('.cl [data-test="clinic"]');
    if (q && q.querySelector('[data-test="counts"]') && document.querySelector('.cl [data-test="queue"] li, .cl [data-test="here-now"] li')) {
      window.__queueSeen = true;
      window.__realPerf.mark('test:queue-visible');
    }
  };
  new MutationObserver(seen).observe(document, { childList: true, subtree: true });
}

function realTimeline() { Object.defineProperty(window, 'performance', { value: window.__realPerf, configurable: true, writable: true }); }

// A new phone, not yet opened: its page, the CPU throttle set, page errors collected.
export async function newPhone(browser, { days = null, cpu = CPU, width = 390, height = 844 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000, locale: 'en-GB', timezoneId: 'UTC' });
  await context.addInitScript(watchQueue, { days });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(SATURDAY) });
  await page.addInitScript(realTimeline);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  return { context, page, errors, cdp };
}

// The browser's own marks, in ms from the start of the navigation.
export const marks = (page) => page.evaluate(() => Object.fromEntries(performance.getEntriesByType('mark')
  .filter((x) => x.name.startsWith('ospeli:') || x.name.startsWith('test:')).map((x) => [x.name, Math.round(x.startTime)])));

// One first open, timed.
export async function firstOpen(browser, appUrl, { days = null, cpu = CPU } = {}) {
  const { context, page, errors } = await newPhone(browser, { days, cpu });
  try {
    await page.goto(appUrl);
    await page.waitForSelector('html[data-ready="true"]', { timeout: 180000 });
    const m = await marks(page);
    const route = await page.evaluate(() => document.documentElement.dataset.route);
    const events = await page.evaluate(() => window.ospeli.core.eventCount());
    const queue = m['test:queue-visible'];
    const usable = m['ospeli:usable'] ?? m['ospeli:ready'];
    return { ms: queue == null || usable == null ? null : Math.max(queue, usable), queue, usable, ready: m['ospeli:ready'], route, events, errors };
  } finally { await context.close(); }
}
