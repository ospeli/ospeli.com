// ospeli/ospeli#366: two sites share one picture with one laptop and no IT person, set up the way
// the onboarding guide says (docs/briefs/pilot-onboarding-guide.md, "Two sites", in ospeli/ospeli):
// one laptop runs Ospeli for both sites with its own certificate (#92); each phone trusts that
// certificate once and is linked with a one-time code; every phone is on the laptop's network.
// 1. done_when (2): one front desk phone at each site and the manager's phone. Each site's desk
//    marks a patient Arrived on its own phone; the manager's phone shows both sites' queues on Now
//    ("Both sites now"), each site's "last heard" moving when, and only when, that site's phone
//    taps. Nothing is typed on the manager's phone.
// 2. done_when (3): a linked phone in airplane mode (and the laptop out of reach), closed and
//    reopened, opens on the clinic queue from its own copy; Arrived works with no button greyed
//    out; the bar says "Waiting to send: 1."; when the signal is back the laptop holds that arrival
//    once.
// This is Chromium on Linux with the certificate put in its trust list by a test program, not a
// real phone: a drill on the site's own phones is still needed. Synthetic data only (the made-up
// Example Polyclinic, Central and Riverside sites). Keys and certificates are made at test time.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { ensureSiteCert } = await import('../../tools/ospeli-server/site-cert.mjs');
const { chromium } = createRequire(import.meta.url)('playwright');

const haveOpenssl = spawnSync('openssl', ['version']).status === 0;
const haveCertutil = spawnSync('certutil', ['-H']).error === undefined;
const skip = !haveOpenssl && !process.env.CI ? 'the openssl program is not on this computer'
  : !haveCertutil && !process.env.CI ? 'certutil (libnss3-tools) is not on this computer, so the browser\'s trust list cannot be set here' : false;

const SHOTS = process.env.OSPELI_SHOTS || '';
const MIN = 60e3;
const NAME = 'clinic-laptop.local'; // the made-up laptop's name on the clinic network
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/proxy/i.test(k)));
const ARGS = [`--host-resolver-rules=MAP ${NAME} 127.0.0.1`];
// Wednesday 10:00 at the example sites (UTC-4). The made-up history ends at 09:00, so before any
// phone taps both sites were last heard an hour ago.
const START = Date.parse('2026-11-11T14:00:00.000Z');
const HISTORY_END = new Date(START - 60 * MIN).toISOString();
const ROLE = { desk: 20, manager: 23 }; // clinic receptionist, outpatient manager (the server's list)

const dir = mkdtempSync(join(tmpdir(), 'ospeli-two-site-'));
const file = join(dir, 'site.db');
const base = Date.now();
const t = { jump: 0 };
const clock = () => new Date(START + (Date.now() - base) + t.jump);
let site; let own; let browser; let port; let trustPort;
const phones = {};

const startSite = () => startServer({ file, host: '0.0.0.0', port, trustPort, allowHosts: [NAME], end: HISTORY_END, example: 'polyclinic', tls: own, clock, consoleMode: 'none' });

before(async () => {
  if (skip) return;
  own = ensureSiteCert({ dataFile: file, host: NAME });
  port = 0; trustPort = 0;
  site = await startSite();
  port = site.port; trustPort = Number(new URL(site.trustUrl).port);
  // Step 2 of the set-up page, done for every phone at once: the site certificate goes into the
  // browser's trust list as an authority for web sites (Chromium on Linux keeps it in NSS).
  const home = join(dir, 'home'); const db = join(home, '.pki', 'nssdb');
  mkdirSync(db, { recursive: true });
  const crt = join(dir, 'ospeli-site.crt');
  writeFileSync(crt, own.ca);
  assert.equal(spawnSync('certutil', ['-d', `sql:${db}`, '-N', '--empty-password']).status, 0);
  assert.equal(spawnSync('certutil', ['-d', `sql:${db}`, '-A', '-t', 'C,,', '-n', own.name, '-i', crt]).status, 0);
  browser = await chromium.launch({ env: { ...ENV, HOME: home }, args: ARGS });
});
after(async () => {
  for (const p of Object.values(phones)) await p.context.close().catch(() => {});
  await browser?.close();
  await site?.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
});

const appUrl = () => `https://${NAME}:${port}/app/`;
const pageNow = () => clock().getTime();
async function codeFor(label, role) {
  await site.consoleLine('add device');
  await site.consoleLine(label);
  return /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine(String(role)))[1];
}
function watch(page, errors) {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED|ERR_CONNECTION_REFUSED/.test(m.text())) errors.push(m.text()); });
}
// A phone set up as the guide says: the certificate is trusted (above), the app is opened at the
// address the server window shows, and the one-time code is typed.
async function linkPhone(key, label, role) {
  const code = await codeFor(label, role);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, timezoneId: 'Etc/GMT+4' });
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(pageNow()) });
  const errors = [];
  watch(page, errors);
  await page.goto(appUrl());
  await page.waitForSelector('html[data-ready="connect"]');
  await page.fill('[data-test="connect-code"]', code);
  await page.locator('[data-test="connect-btn"]').tap();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => setTimeout(r, 1500))));
  phones[key] = { context, page, errors };
  return phones[key];
}
// Every phone's clock and the laptop's move on together.
async function later(minutes) {
  t.jump += minutes * MIN;
  for (const p of Object.values(phones)) if (!p.page.isClosed()) await p.page.clock.setSystemTime(new Date(pageNow()));
}
// The desk phone's queue, on its own site's morning clinic (the chip names the site, #271).
async function openQueue(page, siteWord) {
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await page.waitForSelector('.cl [data-test="clinic"]', { timeout: 30000 });
  const chip = page.locator('.cl-pick button', { hasText: `, ${siteWord}` }).first();
  if (await chip.count()) {
    await chip.tap();
    await page.waitForFunction((w) => document.querySelector('.cl-pick button[aria-pressed="true"]')?.textContent.includes(w), `, ${siteWord}`, { timeout: 15000 });
  }
  await page.waitForSelector('.cl [data-step="arrived"]:not([disabled])', { timeout: 15000 });
}
async function tapArrived(page) {
  const btn = page.locator('.cl [data-step="arrived"]:not([disabled])').first();
  const id = await btn.evaluate((b) => b.closest('li').dataset.appointment);
  await btn.tap();
  return id;
}
const arrivalsOf = async (id) => (await site.core.events({ type: 'appointment.arrived' })).filter((e) => e.subject === id);
async function untilAtSite(id) {
  for (let i = 0; i < 100 && !(await arrivalsOf(id)).length; i += 1) await new Promise((r) => setTimeout(r, 100));
  return arrivalsOf(id);
}
// What the manager's phone shows for one site in "Both sites now".
const siteCard = (page, siteId) => page.$eval(`[data-test="sites-now"] li[data-site="${siteId}"]`, (li) => ({
  state: li.querySelector('[data-test="site-state"]').textContent,
  heard: li.querySelector('[data-test="site-heard"]').textContent,
  quiet: li.dataset.quiet === 'true',
}));
const waitingIn = (state) => Number((/^(\d+) waiting to be seen/.exec(state) || [0, 0])[1]);
async function untilCard(page, siteId, ok, what) {
  let last;
  for (let i = 0; i < 300; i += 1) {
    last = await siteCard(page, siteId).catch(() => null);
    if (last && ok(last)) return last;
    await page.waitForTimeout(100);
  }
  assert.fail(`${siteId} on the manager's phone: ${what}; last seen ${JSON.stringify(last)}`);
}

test('done_when (2): one phone per site and the manager\'s phone, linked to one laptop: both queues on the manager\'s phone, each "last heard" from that site\'s own phone', { skip }, async () => {
  const central = await linkPhone('central', 'Central front desk phone', ROLE.desk);
  const river = await linkPhone('river', 'Riverside front desk phone', ROLE.desk);
  const boss = await linkPhone('boss', 'Manager phone', ROLE.manager);
  // The manager's phone, on Now, holds both sites: the laptop sent it everything.
  await boss.page.evaluate(() => { location.hash = '#/'; });
  await boss.page.waitForSelector('[data-test="sites-now"] li[data-site="site-riverside"]', { timeout: 30000 });
  assert.equal(await boss.page.textContent('#sites-now-h'), 'Both sites now');
  const start = {
    central: await untilCard(boss.page, 'site-central', (c) => /^last heard 1 h/.test(c.heard), 'last heard an hour ago before any tap'),
    river: await untilCard(boss.page, 'site-riverside', (c) => /^last heard 1 h/.test(c.heard), 'last heard an hour ago before any tap'),
  };
  assert.equal(start.central.quiet, true);
  assert.equal(start.river.quiet, true);

  // Riverside's desk marks a patient Arrived on its own phone.
  await openQueue(river.page, 'Riverside');
  const riverId = await tapArrived(river.page);
  assert.equal((await untilAtSite(riverId)).length, 1, 'the laptop holds the Riverside arrival');
  const r1 = await untilCard(boss.page, 'site-riverside', (c) => c.heard === 'last heard just now' && waitingIn(c.state) === waitingIn(start.river.state) + 1, 'Riverside heard just now, one more waiting');
  assert.equal(r1.quiet, false);
  const c1 = await siteCard(boss.page, 'site-central');
  assert.match(c1.heard, /^last heard 1 h/, 'Central did not move: nothing came from its phone');
  assert.equal(c1.quiet, true);

  // Five minutes later Central's desk marks a patient Arrived on its own phone.
  await later(5);
  await openQueue(central.page, 'Central');
  const centralId = await tapArrived(central.page);
  assert.equal((await untilAtSite(centralId)).length, 1, 'the laptop holds the Central arrival');
  const c2 = await untilCard(boss.page, 'site-central', (c) => c.heard === 'last heard just now' && waitingIn(c.state) === waitingIn(start.central.state) + 1, 'Central heard just now, one more waiting');
  assert.equal(c2.quiet, false);
  const r2 = await untilCard(boss.page, 'site-riverside', (c) => c.heard === 'last heard 5 min ago', 'Riverside last heard 5 min ago (its own phone\'s tap)');
  assert.equal(waitingIn(r2.state), waitingIn(start.river.state) + 1);
  // Each site's last word came from that site's own phone (the trail names the device by label).
  const trail = await site.core.auditLog();
  const by = (id) => trail.filter((a) => a.target === id || a.detail?.appointmentId === id || JSON.stringify(a.detail || {}).includes(id)).map((a) => a.device).filter(Boolean);
  assert.ok(by(riverId).includes('Riverside front desk phone'), `the Riverside arrival came from the Riverside phone (${by(riverId)})`);
  assert.ok(by(centralId).includes('Central front desk phone'), `the Central arrival came from the Central phone (${by(centralId)})`);
  // The manager typed and tapped nothing to see this, and every phone was free of errors.
  for (const [k, p] of Object.entries(phones)) assert.deepEqual(p.errors, [], `${k}: no page errors`);
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await boss.page.locator('[data-test="sites-now"]').screenshot({ path: join(SHOTS, 'two-site-manager-390.png') }); }
});

test('done_when (3): a linked phone in airplane mode, closed and reopened, shows the clinic queue; Arrived waits on the phone and reaches the laptop once', { skip }, async () => {
  const river = phones.river || await linkPhone('river', 'Riverside front desk phone', ROLE.desk);
  await openQueue(river.page, 'Riverside');
  // Airplane mode: the phone has no network, and the laptop is out of reach too.
  await river.context.setOffline(true);
  await site.close();
  await river.page.close();
  // Reopened from the home screen with no signal: the app comes from the phone's own copy.
  const page = await river.context.newPage();
  await page.clock.install({ time: new Date(pageNow()) });
  const errors = [];
  watch(page, errors);
  river.page = page; river.errors = errors;
  await page.goto(appUrl());
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 15000 });
  // A clinic receptionist's phone opens on the clinic queue (the role's own first screen, P15).
  await page.waitForSelector('.cl [data-test="clinic"]', { timeout: 30000 });
  // (#/clinics: the receptionist's first clinic screen is the queue, modules/clinics/screens.js.)
  assert.match(page.url(), /#\/clinics(\/queue)?$/, 'opened on the clinic queue');
  assert.ok(await page.locator('.cl [data-test="counts"]').isVisible(), 'the queue\'s counts are on screen');
  await openQueue(page, 'Riverside');
  const disabled = await page.$$eval('.cl button[disabled]', (bs) => bs.filter((b) => !/\(wait \d+ s\)/.test(b.textContent)).map((b) => b.textContent.trim()));
  assert.deepEqual(disabled, [], 'no clinic button is greyed out');
  const id = await tapArrived(page);
  await page.waitForFunction(() => document.querySelector('[data-test="site-status"]')?.dataset.waiting === '1', null, { timeout: 15000 });
  assert.match(await page.textContent('[data-test="site-status"]'), /Waiting to send: 1\./);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'two-site-airplane-390.png') });

  // The signal is back, and the laptop with it.
  await later(10);
  site = await startSite();
  assert.equal(site.port, port);
  await river.context.setOffline(false);
  await page.waitForFunction(() => document.documentElement.dataset.site === 'connected' && document.querySelector('[data-test="site-status"]').dataset.waiting === '0', null, { timeout: 45000 });
  await page.waitForTimeout(6000); // a few more syncs send nothing again
  const got = await arrivalsOf(id);
  assert.equal(got.length, 1, 'the laptop holds that arrival once');
  assert.equal(got[0].offline, 'tapped');
  assert.deepEqual(errors, []);
});
