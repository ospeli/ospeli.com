// First open on a cheap phone (swarm 4 Dec, "First open on a cheap phone under 5 s"). A device that
// has used Ospeli for about 90 days (synthetic events across every module) opens the app cold: no
// saved files (no service worker yet, an empty browser cache), the processor 6 times slower, a slow
// 4G connection (150 ms, 1.6 Mbit/s down) and a 390 x 844 phone screen. The time is from asking for
// the page to the first useful screen of Now: the department's flow strip and its key numbers drawn.
// It prints the time and fails above 5000 ms. Files are compressed, as a static host sends them.
//   FIRST_OPEN_RUNS=3 node --test tests/e2e/first-open-speed.test.mjs   (worst of 3; default 1)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from '../../scripts/serve.mjs';
import { compressing } from '../../scripts/speed-report.mjs';
import { seedDevice, HISTORY_DAYS } from './seed-device.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

export const FIRST_OPEN_BUDGET_MS = 5000;
export const PHONE = { width: 390, height: 844, cpu: 6, latencyMs: 150, downKbps: 1600, upKbps: 750 };
const RUNS = Math.max(1, Number(process.env.FIRST_OPEN_RUNS || 1));

let browser; let inner; let server; let base;
before(async () => {
  inner = createServer();
  await new Promise((r) => inner.listen(0, '127.0.0.1', r));
  server = compressing(inner);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  for (const s of [server, inner]) { s?.closeAllConnections?.(); await new Promise((r) => s.close(r)); }
});

// The first useful screen of Now for Wards: the page is ready, the flow strip and the key numbers are drawn.
export const FIRST_USEFUL = 'html[data-ready="true"] [data-test="flow-strip"]';
const KEYS_DRAWN = '[data-test="now-keys"] [data-kpi]';

async function coldOpen({ opened }) {
  const context = await browser.newContext({ viewport: { width: PHONE.width, height: PHONE.height }, hasTouch: true, isMobile: true });
  const events = await seedDevice(context, base, { opened });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.clearBrowserCache');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: PHONE.latencyMs, downloadThroughput: (PHONE.downKbps * 1000) / 8, uploadThroughput: (PHONE.upKbps * 1000) / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: PHONE.cpu });
  const t0 = Date.now();
  await page.goto(`${base}/app/#/home`, { waitUntil: 'commit' });
  await page.waitForSelector(FIRST_USEFUL, { timeout: 120000 });
  await page.waitForSelector(KEYS_DRAWN, { timeout: 120000 });
  const ms = Date.now() - t0;
  const marks = await page.evaluate(() => Object.fromEntries(performance.getEntriesByType('mark').filter((m) => m.name.startsWith('ospeli:')).map((m) => [m.name.slice(7), Math.round(m.startTime)])));
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await context.close();
  return { ms, events, marks, errors };
}

async function report(opened) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await coldOpen({ opened }));
  const worst = runs.reduce((a, b) => (b.ms > a.ms ? b : a));
  console.log(`# first open${opened ? '' : ', storage from an older build'}: ${runs.map((r) => r.ms).join(' ms, ')} ms (worst ${worst.ms} ms; budget ${FIRST_OPEN_BUDGET_MS} ms; ${worst.events} events over ${HISTORY_DAYS} days; ${PHONE.width}x${PHONE.height}, CPU ${PHONE.cpu}x, ${PHONE.latencyMs} ms, ${PHONE.downKbps / 1000} Mbit/s)`);
  console.log(`# marks (ms from navigation): ${JSON.stringify(worst.marks)}`);
  assert.deepEqual(worst.errors, [], 'no error in the console on first open');
  return worst;
}

// The device has opened Ospeli before (this build), as any device holding 90 days of records has.
// The phone's browser cache and service worker are empty, as on a first open.
test(`first open of Now on a cheap phone with ${HISTORY_DAYS} days of history is under ${FIRST_OPEN_BUDGET_MS} ms`, { timeout: 600000 }, async () => {
  const worst = await report(true);
  assert.ok(worst.ms <= FIRST_OPEN_BUDGET_MS, `first open took ${worst.ms} ms, over the ${FIRST_OPEN_BUDGET_MS} ms budget`);
});

// The first open after an update from a build that did not keep the recent part as one piece of
// text: reported, not failed (it is slower once, then the next open is the case above).
test('first open after an update, with the same history, is reported', { timeout: 600000 }, async () => {
  await report(false);
});
