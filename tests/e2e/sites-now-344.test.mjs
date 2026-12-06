// Pilot pack P14 (ospeli/ospeli#344): "Both sites now" on Now. Example Polyclinic (two outpatient
// sites) on a phone: each site has a state line from Clinics and "last heard N min ago" from the
// newest event recorded for it. With the clock moved to 30 min after a site's newest event, that site
// shows "last heard 30 min ago" and is called quiet in plain words. Fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-24T15:00:00Z'; // a Tuesday, 11:00 at the example site (UTC-4)
const SHOTS = process.env.OSPELI_SHOTS || null;

async function openNow(page) {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
  await page.waitForSelector('#main [data-test="sites-now"] [data-site]', { timeout: 20000 });
}

for (const [width, height] of [[390, 844], [360, 800], [1280, 800]]) {
  test(`done_when at ${width}px: a site with no events for 30 min shows "last heard 30 min ago" and is called quiet`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
    await openNow(page);
    const rows = await page.$$eval('#main [data-test="sites-now"] [data-site]', (xs) => xs.map((x) => x.dataset.site));
    assert.deepEqual(rows, ['site-central', 'site-riverside'], 'both sites, in order');
    assert.equal((await page.textContent('#main [data-test="sites-now"] h2')).trim(), 'Both sites now');
    for (const id of rows) {
      const state = await page.textContent(`#main [data-site="${id}"] [data-test="site-state"]`);
      assert.match(state, /waiting to be seen|No one waiting|No clinic today/, state);
      assert.match(await page.textContent(`#main [data-site="${id}"] [data-test="site-heard"]`), /^last heard /);
    }
    // The newest event recorded for each site; the clock is then held 30 min after the newer one.
    const newest = await page.evaluate(async () => {
      const { lastHeardBySite } = await import('./modules/sites-now.js');
      const core = window.ospeli.core;
      const last = lastHeardBySite(await core.listEntities(), await core.events());
      return Object.fromEntries(last);
    });
    const [siteId, at] = Object.entries(newest).sort((a, b) => a[1].localeCompare(b[1])).at(-1);
    await page.clock.setFixedTime(new Date(Date.parse(at) + 30 * 60000));
    await openNow(page);
    const row = `#main [data-site="${siteId}"]`;
    assert.equal((await page.textContent(`${row} [data-test="site-heard"]`)).trim(), 'last heard 30 min ago');
    assert.equal((await page.textContent(`${row} [data-test="site-quiet"]`)).trim(), 'Quiet: nothing recorded here for 30 min or more.');
    assert.equal(await page.locator(`${row} [data-test="site-quiet"]`).isVisible(), true);
    // Not linked to a site server: no phones list.
    assert.equal(await page.locator('#main [data-test="phones-quiet"]').count(), 0);
    // Plain reading sizes; no sideways scroll.
    const small = await page.$$eval('#main [data-test="sites-now"] *', (xs) => xs.filter((x) => x.childNodes.length && [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(x).fontSize) < 15).map((x) => x.textContent.slice(0, 40)));
    assert.deepEqual(small, [], 'every word on the card is 15 px or more');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) {
      await page.locator('#main [data-test="sites-now"]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/p14-${width}.png` });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Phones gone quiet, on a phone linked to its site's own server: a device the server has not heard
// from for 30 min is listed by its label, with how long ago it was last heard.
test('linked to the site server: a device not heard from for 31 min is listed under "Phones gone quiet" by its label', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const emit = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
  const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ospeli-sites-now-e2e-'));
  const clock = { now: Date.parse('2026-11-24T14:00:00Z') };
  const site = await startServer({ file: join(dir, 'site.db'), port: 0, end: '2026-11-24T14:00:00.000Z', clock: () => new Date(clock.now) });
  t.after(async () => { await site.close(); rmSync(dir, { recursive: true, force: true }); });
  const codeFor = async (label) => { await site.consoleLine('add device'); await site.consoleLine(label); return /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('2'))[1]; };
  // The front desk tablet connects and syncs once, then goes quiet.
  const deskCode = await codeFor('front desk tablet');
  const paired = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code: deskCode }) });
  await fetch(`${site.url}/api/v1/sync`, { headers: { Cookie: paired.headers.get('set-cookie').split(';')[0] } }).then((r) => r.json());
  clock.now += 31 * 60000;
  const code = await codeFor('clinic room phone');
  const context = await env.browser.newContext({ ospeliExample: null, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, locale: 'en-GB', timezoneId: 'UTC' });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(clock.now) });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Before the code is typed the app asks who it is and is told 401: the browser logs that, as in the other site tests.
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${site.url}/app/`);
  await page.waitForSelector('html[data-ready="connect"]');
  await page.fill('[data-test="connect-code"]', code);
  await page.locator('[data-test="connect-btn"]').tap();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForSelector('#main [data-test="phones-quiet"]', { timeout: 30000 });
  const items = await page.$$eval('#main [data-test="phone-quiet"]', (xs) => xs.map((x) => x.textContent));
  assert.deepEqual(items, ['front desk tablet: last heard 31 min ago'], 'the quiet one by its label; the phone in use is not listed');
  assert.match(await page.textContent('#main [data-test="sites-now"] h2'), /^All 3 sites now$/);
  if (SHOTS) {
    await page.locator('#main [data-test="phones-quiet"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/p14-linked-390.png` });
  }
  assert.deepEqual(errors, []);
  await context.close();
});
