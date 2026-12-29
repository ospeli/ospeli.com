// The app's saved release and a new one (reliability lane 1, 28 Dec): a new release published while the
// phone has no connection, and a new release whose files do not all arrive. The phone keeps opening the
// release it saved, whole, on every pilot screen; once the connection is back (and every file of the new
// release arrives) it moves to the new release, whole. Each test serves web/ from its own small server,
// as tests/e2e/offline-cache.test.mjs does. Synthetic data only (the example site).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const NET = /net::|ERR_INTERNET_DISCONNECTED|Failed to (load resource|fetch)|Failed to update a ServiceWorker|An unknown error occurred when fetching the script|status code \(503\)|503 \(Service Unavailable\)/;
const PILOT_SCREENS = ['#/process/walk', '#/clinics/queue', '#/clinics/summary', '#/data', '#/welcome/own', '#/month-report'];

let browser;
const open = [];
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); for (const s of open) { s.closeAllConnections(); s.close(); } });

// A static server over web/. `swap` holds the files of a newer release; `down` drops every request (no
// connection reaches the host, whatever the browser's own offline switch does for a service worker);
// a path in `fail` is answered 503 (one file of a release that does not arrive).
async function host() {
  const swap = new Map(); const fail = new Set(); const state = { down: false };
  const server = http.createServer(async (req, res) => {
    if (state.down) { req.socket.destroy(); return; }
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    if (fail.has(p)) { res.writeHead(503, { 'Content-Type': 'text/plain' }).end('Unavailable'); return; }
    try {
      const body = swap.has(p) ? swap.get(p) : await readFile(path.join(WEB, p));
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(body);
    } catch { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  open.push(server);
  return { swap, fail, state, appUrl: `http://127.0.0.1:${server.address().port}/app/` };
}
const src = (rel) => readFile(path.join(WEB, rel), 'utf8');
const NEW = 'ospeli-app-reliability2';
// A newer release: a new cache name, and the Data page needs something new from the shared ui.js.
async function release(site) {
  site.swap.set('/app/modules/ui.js', `${await src('app/modules/ui.js')}\nexport const addedInNewRelease = 1;\n`);
  site.swap.set('/app/modules/data.js', `import { addedInNewRelease } from './ui.js';\n${await src('app/modules/data.js')}`);
  site.swap.set('/app/sw.js', (await src('app/sw.js')).replace(/const VERSION = 'ospeli-app-[^']+'/, `const VERSION = '${NEW}'`));
}
async function openSaved(site) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true });
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; window.__OSPELI_FIRST_EXAMPLE__ = 'polyclinic'; });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !NET.test(m.text())) errors.push(m.text()); });
  await page.goto(`${site.appUrl}#/home`);
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  // The site lead's job, which has every pilot screen; the "where do you work" question answered Not now.
  await page.evaluate(async () => { await window.ospeli.core.setMeta('role', 'outpatient-manager'); });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  if (await page.locator('#dept-sheet[open]').count()) {
    await page.locator('#dept-sheet [data-test="dept-close"]').press('Enter');
    await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
  }
  for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i += 1) {
    await page.reload(); await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the app\'s own copy is in charge (test set-up)');
  const saved = await caches(page);
  assert.equal(saved.length, 1, `one release saved: ${saved}`);
  return { context, page, errors, first: saved[0] };
}
const caches = (page) => page.evaluate(async () => (await globalThis.caches.keys()).filter((k) => k.startsWith('ospeli-app-')));
// Ask for an update and wait until the worker has settled: answers the saved releases and which is in charge.
const settle = (page) => page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  try { await reg.update(); } catch { /* no connection, or the new release did not arrive */ }
  // A new worker that has taken over clears the old release while it is still activating: wait for that too.
  for (let i = 0; i < 150 && (reg.installing || reg.waiting || reg.active?.state === 'activating'); i += 1) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 300));
  return { keys: (await caches.keys()).filter((k) => k.startsWith('ospeli-app-')), active: reg.active?.state || null, waiting: !!reg.waiting, installing: !!reg.installing };
});
async function opens(page, hash) {
  const n = await page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([want, was]) => Number(document.documentElement.dataset.drawn || 0) > was && document.documentElement.dataset.route === want, [hash, n], { timeout: 30000 });
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const main = document.querySelector('#main');
    if (main.querySelector('[data-test="page-not-saved"]')) return 'not saved on this phone';
    if ([...main.querySelectorAll('h2')].some((h) => h.textContent.trim() === 'Something went wrong')) return 'Something went wrong';
    return main.innerText.trim() ? null : 'empty';
  });
}
async function everyScreen(page) {
  const broken = [];
  for (const hash of PILOT_SCREENS) { const wrong = await opens(page, hash); if (wrong) broken.push(`${hash}: ${wrong}`); }
  return broken;
}
const dataPageHasNew = (page, key) => page.evaluate(async (k) => (await (await (await caches.open(k)).match('modules/data.js'))?.text() || '').includes('addedInNewRelease'), key);

test('a new release published while the phone has no connection: the saved release opens on every pilot screen; back online, the phone moves to the new release whole', { timeout: 240000 }, async () => {
  const site = await host();
  const { context, page, errors, first } = await openSaved(site);
  await context.setOffline(true); site.state.down = true;
  await release(site);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  let s = await settle(page);
  assert.deepEqual(s.keys, [first], 'with no connection the saved release stays, alone');
  assert.deepEqual(await everyScreen(page), [], 'pilot screens with no connection, the new release published');
  // The connection is back.
  await context.setOffline(false); site.state.down = false;
  s = await settle(page);
  assert.deepEqual(s.keys, [NEW], `the new release took over, whole: ${JSON.stringify(s)}`);
  assert.equal(await dataPageHasNew(page, NEW), true, 'the new release holds its own Data page');
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  assert.deepEqual(await everyScreen(page), [], 'pilot screens on the new release');
  // And with no connection again, from the new release.
  await context.setOffline(true); site.state.down = true;
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  assert.deepEqual(await everyScreen(page), [], 'pilot screens with no connection, on the new release');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a new release whose files do not all arrive is never half taken: the saved release stays and opens offline; the next try with every file takes the new one', { timeout: 240000 }, async () => {
  const site = await host();
  const { context, page, errors, first } = await openSaved(site);
  await release(site);
  site.fail.add('/app/modules/walk.js'); // one file of the new release does not arrive
  let s = await settle(page);
  assert.ok(s.keys.includes(first), `the saved release is kept: ${JSON.stringify(s)}`);
  assert.equal(s.waiting, false, 'no new release waiting');
  // Nothing of the new release is kept (a cache is filled whole or not at all), and the phone still
  // answers from the saved release.
  assert.equal(await page.evaluate(async (k) => ((await caches.has(k)) ? (await (await caches.open(k)).keys()).length : 0), NEW), 0, 'no file of the release that did not arrive is kept');
  assert.equal(await page.evaluate(async () => (await (await fetch('modules/data.js')).text()).includes('addedInNewRelease')), false, 'the phone answers from the saved release');
  // No connection: the saved release, whole, on every pilot screen (walk mode included).
  await context.setOffline(true); site.state.down = true;
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  assert.deepEqual(await everyScreen(page), [], 'pilot screens with no connection after a release that did not arrive');
  // Back online with every file there: the new release is taken, whole.
  site.fail.clear();
  await context.setOffline(false); site.state.down = false;
  s = await settle(page);
  assert.deepEqual(s.keys, [NEW], `the new release took over: ${JSON.stringify(s)}`);
  assert.equal(await dataPageHasNew(page, NEW), true);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  assert.deepEqual(await everyScreen(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});
