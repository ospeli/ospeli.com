// Issue #92 (option B): setting up a device to trust the site's own certificate, as a person
// with a phone meets it.
// 1. First-time user at 360 px: the set-up page's main task (get the certificate, check it, find
//    the steps for my phone, open Ospeli) in 3 taps, with nothing to read first; fits 360, 390 and 1280 px.
// 2. A device that was set up opens the app over https by a network name (not 127.0.0.1, which
//    browsers treat as safe whatever the link): the browser keeps its full features, so the app
//    is kept for use with no connection and the audit self-check runs on the device.
// 3. A device that was not set up gets the browser's own refusal, never the app.
// Keys and certificates are made at test time and thrown away.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertFitsFirstScreen } from './helpers.mjs';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { ensureSiteCert } = await import('../../tools/ospeli-server/site-cert.mjs');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
let axeSource;
try { axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); } catch { axeSource = null; }

const haveOpenssl = spawnSync('openssl', ['version']).status === 0;
// certutil (NSS tools) is how a test puts a certificate into Chromium's own trust list on Linux,
// which is what a person does by hand in step 2 of the set-up page.
const haveCertutil = spawnSync('certutil', ['-H']).error === undefined;
const needsOpenssl = { skip: haveOpenssl || process.env.CI ? false : 'the openssl program is not on this computer' };

const SHOTS = process.env.OSPELI_SHOTS || null; // a folder to save screenshots in, when asked
const NAME = 'front-desk.local'; // the made-up clinic computer's name on its network
// A browser that reaches that name on this computer, directly: the name is mapped to 127.0.0.1
// and no proxy set for the test machine is used for it.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/proxy/i.test(k)));
const ARGS = [`--host-resolver-rules=MAP ${NAME} 127.0.0.1`];
const dir = mkdtempSync(join(tmpdir(), 'ospeli-cert-e2e-'));
let site; let own; let browser; let port; let trustPort;
before(async () => {
  if (!haveOpenssl) return;
  const file = join(dir, 'site.db');
  own = ensureSiteCert({ dataFile: file, host: NAME });
  site = await startServer({ file, host: '0.0.0.0', port: 0, trustPort: 0, allowHosts: [NAME], end: '2026-11-08T12:00:00.000Z', tls: own });
  port = site.port; trustPort = Number(new URL(site.trustUrl).port);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await site?.close(); rmSync(dir, { recursive: true, force: true }); });

const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
// Every link and summary a finger meets, and every piece of text, measured as shown.
const measure = (page) => page.evaluate(() => {
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const taps = [...document.querySelectorAll('a, summary, button')].filter(shown).map((el) => { const r = el.getBoundingClientRect(); return { what: (el.id || el.textContent.trim()).slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }; });
  const small = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim() || !shown(node.parentElement)) continue;
    const px = parseFloat(getComputedStyle(node.parentElement).fontSize);
    if (px < 15) small.push(`${px}px: ${node.textContent.trim().slice(0, 30)}`);
  }
  return { taps, small };
});

test('first-time user at 360 px: get the certificate, find the steps for an Android phone and open Ospeli in 3 taps; nothing to read first', needsOpenssl, async () => {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${trustPort}/`);
  assert.equal(await page.locator('h1').textContent(), 'Set up this device for Ospeli');
  // Step 1's button is on the first screen: the person can start without scrolling or reading on.
  const first = await page.locator('#get-certificate').boundingBox();
  assertFitsFirstScreen(first, 640, `step 1's button ends at ${Math.round(first.y + first.height)} px of 640`);
  assert.equal(await sideways(page), 0, 'no sideways scroll at 360 px');
  let taps = 0;
  // Tap 1: the certificate arrives as a file, and it is the site's certificate.
  const [download] = await Promise.all([page.waitForEvent('download'), (taps += 1, page.locator('#get-certificate').tap())]);
  assert.equal(readFileSync(await download.path(), 'utf8'), own.ca);
  // Tap 2: the steps for this kind of phone, and only those, open.
  assert.equal(await page.locator('#android ol').isVisible(), false);
  taps += 1; await page.locator('#android summary').tap();
  assert.equal(await page.locator('#android ol').isVisible(), true);
  assert.equal(await page.locator('#iphone ol').isVisible(), false);
  assert.equal(await page.locator('#android li').count(), 3, 'three short steps');
  assert.equal(await sideways(page), 0);
  // Tap 3: Open Ospeli leads to the app over https, at the address the server window printed.
  assert.equal(await page.locator('#open-ospeli').getAttribute('href'), site.appUrl);
  assert.match(site.appUrl, /^https:\/\//);
  taps += 1;
  assert.equal(taps, 3);
  // Big enough to tap and to read, with every device's steps open (the longest the page gets).
  for (const id of ['iphone', 'windows', 'mac']) await page.locator(`#${id} summary`).tap();
  const got = await measure(page);
  for (const t of got.taps) assert.ok(t.h >= 44 && t.w >= 44, `tap target ${t.what}: ${t.w} by ${t.h} px`);
  assert.deepEqual(got.small, [], 'no text under 15 px');
  assert.equal(await sideways(page), 0, 'no sideways scroll with every section open');
  // Step 2, the check, sits before the step that gives trust, and says where the fingerprint to
  // compare with is: the Ospeli window, which shows it whole (the page itself never does).
  const order = await page.evaluate(() => ['step-1', 'step-2', 'step-3', 'step-4'].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().top)));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(await page.locator('#step-2').innerText(), /type the word certificate in the Ospeli window and press Enter/);
  assert.ok(!(await page.locator('main').innerText()).includes(own.fingerprint.slice(0, 11).replace(/:/g, ' ')));
  assert.ok((await site.consoleLine('certificate')).replace(/\s+/g, ' ').includes(own.fingerprint.replace(/:/g, ' ')));
  // The app will ask for a code: the page says who gives it, so step 4 is not a dead end.
  assert.match(await page.locator('#step-4').innerText(), /Ospeli asks for a code\./);
  if (axeSource) {
    await page.evaluate(axeSource);
    const faults = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] })).violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 80)}`));
    assert.deepEqual(faults, [], 'axe (WCAG 2.1 A and AA)');
  }
  assert.deepEqual(errors, [], 'no console errors');
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/site-certificate-92-360-open.png`, fullPage: true });
    await page.reload();
    await page.screenshot({ path: `${SHOTS}/site-certificate-92-360-first-screen.png` });
  }
  await context.close();
});

test('the set-up page fits 390 px and 1280 px with no sideways scroll', needsOpenssl, async () => {
  for (const [width, height] of [[390, 844], [1280, 800]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${trustPort}/`);
    for (const id of ['iphone', 'android', 'windows', 'mac']) await page.locator(`#${id} summary`).click();
    assert.equal(await sideways(page), 0, `${width} px`);
    const got = await measure(page);
    assert.deepEqual(got.small, [], `${width} px: no text under 15 px`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/site-certificate-92-${width}.png`, fullPage: true });
    await context.close();
  }
});

test('a device that was not set up gets the browser\'s own refusal, never the app', needsOpenssl, async () => {
  const fresh = await chromium.launch({ env: ENV, args: ARGS });
  try {
    const page = await (await fresh.newContext()).newPage();
    await assert.rejects(page.goto(`https://${NAME}:${port}/app/`), /ERR_CERT_AUTHORITY_INVALID/);
  } finally { await fresh.close(); }
});

test('a device that was set up opens the app over https by the computer\'s network name: full browser features, kept for use with no connection, audit self-check runs', { skip: !haveOpenssl && !process.env.CI ? 'the openssl program is not on this computer' : !haveCertutil ? 'certutil (libnss3-tools) is not on this computer, so the browser\'s trust list cannot be set here' : false }, async () => {
  // Step 2 of the set-up page, done the way Chromium on Linux keeps its list: the site
  // certificate goes into this (throwaway) user's trust list as an authority for web sites.
  const home = join(dir, 'home'); const db = join(home, '.pki', 'nssdb');
  mkdirSync(db, { recursive: true });
  const crt = join(dir, 'ospeli-site.crt');
  writeFileSync(crt, own.ca);
  assert.equal(spawnSync('certutil', ['-d', `sql:${db}`, '-N', '--empty-password']).status, 0);
  assert.equal(spawnSync('certutil', ['-d', `sql:${db}`, '-A', '-t', 'C,,', '-n', own.name, '-i', crt]).status, 0);
  const setUp = await chromium.launch({ env: { ...ENV, HOME: home }, args: ARGS });
  try {
    const context = await setUp.newContext({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    // No "ignore certificate errors" anywhere: the browser checks the chain, the name and the
    // site certificate's own limits, as a phone does.
    await page.goto(`https://${NAME}:${port}/app/`);
    await page.waitForSelector('html[data-ready="connect"]');
    const features = await page.evaluate(() => ({ secure: window.isSecureContext, subtle: !!globalThis.crypto?.subtle, sw: 'serviceWorker' in navigator, host: location.hostname, scheme: location.protocol }));
    assert.deepEqual(features, { secure: true, subtle: true, sw: true, host: NAME, scheme: 'https:' });
    // Connect with a one-time code, as on any device.
    for (const line of ['add device', 'front desk phone']) await site.consoleLine(line);
    const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('2'))[1];
    await page.fill('[data-test="connect-code"]', code);
    await page.locator('[data-test="connect-btn"]').tap();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    // The app is kept on the device for use with no connection (a service worker is in charge).
    const kept = await page.evaluate(async () => { const reg = await navigator.serviceWorker.ready; return !!reg.active; });
    assert.equal(kept, true, 'a service worker is active on the https link');
    // "Data and audit" opens and its self-check runs (over plain http by a network address it
    // stopped with "Something went wrong": the first finding of #92).
    await page.goto(`https://${NAME}:${port}/app/#/data`);
    await page.waitForSelector('[data-test="site-device-card"]', { timeout: 30000 });
    const text = await page.locator('main').innerText();
    assert.match(await page.locator('main h1').textContent(), /Your data stays on your site/);
    assert.ok(!/Something went wrong/i.test(text), 'the Data page opens');
    assert.deepEqual(errors, [], 'no page error (none from the audit self-check)');
    // The device's cookie cannot be read by a script, and is for https only.
    assert.equal(await page.evaluate(() => document.cookie), '');
    assert.equal((await context.cookies()).find((c) => c.name === 'ospeli_device')?.secure, true);
    await context.close();
  } finally { await setUp.close(); }
});
