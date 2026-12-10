// ospeli/ospeli#363 and #397 (done_when (a)): a phone paired to the site server opens on the clinic
// queue (1) when the server was started as the Example Polyclinic, and (2) when the server was set up
// with the four answers of a phone's own setup (`setup site` at the server window): then it shows the
// site's own site names, no example bookings, and "Example" nowhere in the top bar.
// The names typed here are made up ("Hilltop", "Lakeside"): synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { ROLES } = await import('../../web/app/core/model.js');
const { chromium } = createRequire(import.meta.url)('playwright');

const SHOTS = process.env.OSPELI_SHOTS || ''; // a folder outside the repo, for a person to look at
const dir = mkdtempSync(join(tmpdir(), 'ospeli-own-e2e-'));
let browser;
const servers = [];
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); for (const s of servers) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

const RECEPTION = ROLES.findIndex((r) => r.id === 'clinic-receptionist') + 1;
async function codeFor(site, label) {
  await site.consoleLine('add device');
  await site.consoleLine(label);
  return /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine(String(RECEPTION)))[1];
}
async function pairedPhone(site, label, { width = 390, height = 844 } = {}) {
  const code = await codeFor(site, label);
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: width < 800, deviceScaleFactor: 1 });
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${site.url}/app/`);
  await page.waitForSelector('html[data-ready="connect"]');
  await page.fill('[data-test="connect-code"]', code);
  await page.locator('[data-test="connect-btn"]').tap();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  return { context, page, errors };
}
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '')
  && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });
const topBar = (page) => page.evaluate(() => ({ text: document.querySelector('.topbar').innerText, name: document.querySelector('.hospital-name')?.textContent }));
const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, name) }); } };

test('#363 done_when: started with --example polyclinic, a paired phone opens on Example Polyclinic\'s clinic queue, never the hospital', async () => {
  const site = await startServer({ file: join(dir, 'poly.db'), port: 0, example: 'polyclinic', notify: () => {} });
  servers.push(site);
  const { context, page, errors } = await pairedPhone(site, 'front desk phone');
  await onQueue(page);
  const top = await topBar(page);
  assert.equal(top.name, 'Example Polyclinic');
  assert.doesNotMatch(top.text, /Example General Hospital/);
  assert.doesNotMatch(await page.locator('#main').innerText(), /Example General Hospital/);
  await shot(page, 'poly-390.png');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#397 done_when (a): set up at the server window with the four answers, a paired phone opens on the clinic queue with the site\'s own names, no example bookings, no "Example" in the top bar', async () => {
  const site = await startServer({ file: join(dir, 'own.db'), port: 0, notify: () => {} });
  servers.push(site);
  for (const line of ['setup site', 'Hilltop, Lakeside', 'Mon-Sun 00:00-23:59', '1, diabetes', '60']) await site.consoleLine(line);
  assert.match(await site.consoleLine('yes'), /is set up/);
  for (const [width, height] of [[360, 780], [390, 844], [1280, 800]]) {
    const { context, page, errors } = await pairedPhone(site, `desk ${width}`, { width, height });
    await onQueue(page);
    const top = await topBar(page);
    assert.equal(top.name, 'Hilltop and Lakeside', 'the site\'s own names in the top bar');
    assert.doesNotMatch(top.text, /Example/, `no "Example" in the top bar at ${width} px`);
    const mirror = await page.evaluate(async () => {
      const c = window.ospeli.core;
      return { sites: (await c.listEntities('site')).map((s) => s.name), generator: await c.getMeta('generator', null),
        bookings: (await c.events()).filter((e) => /^appointment\./.test(e.type)).length, own: (await c.getMeta('own-site', null))?.name };
    });
    assert.deepEqual(mirror, { sites: ['Hilltop', 'Lakeside'], generator: null, bookings: 0, own: 'Hilltop and Lakeside' });
    assert.doesNotMatch(await page.locator('#main').innerText(), /Example/, 'nothing from the example on the queue');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, `no sideways scroll at ${width} px`);
    await shot(page, `own-${width}.png`);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
