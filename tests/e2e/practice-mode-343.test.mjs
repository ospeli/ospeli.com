// ospeli/ospeli#343 (pilot pack P13) on screen: practice mode. Switched on under Me; a mango line in
// the top bar says "Practice: nothing is saved." on every page; 10 real taps on Clinics leave the
// event log stored in the browser unchanged, byte for byte; leaving practice from the line throws
// the taps away. On a device connected to its site, practice taps are never sent and never enter
// the outbox, with or without a connection. 44 px targets, 15 px text, 4.5:1 contrast, no sideways
// scroll at 360, 390 and 1280 px. Synthetic data only (Example General Hospital; the connected device's site).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, waitUntil, setRole } from './helpers.mjs';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');

const SHOTS = process.env.OSPELI_SHOTS || '';
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const TUE = '2026-11-10T13:00:00Z'; // Tuesday 09:00 at the example sites: a clinic running
const STORES = ['entities', 'events', 'audit', 'meta'];
// What the browser's storage holds, read straight from IndexedDB (not through the app), store by store.
const raw = (page, name, stores = STORES) => page.evaluate(([n, ss]) => new Promise((resolve, reject) => {
  const r = indexedDB.open(n);
  r.onerror = () => reject(r.error);
  r.onsuccess = () => {
    const db = r.result; const out = {};
    const tx = db.transaction(ss, 'readonly');
    for (const s of ss) tx.objectStore(s).getAll().onsuccess = (e) => { out[s] = JSON.stringify(e.target.result); };
    tx.oncomplete = () => { db.close(); resolve(out); };
  };
}), [name, stores]);
const count = (page) => page.evaluate(() => window.ospeli.core.eventCount());
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
// Text and background of an element as WCAG contrast.
const contrast = (page, sel) => page.$eval(sel, (el) => {
  const rgb = (c) => c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  let bg = el; while (bg && getComputedStyle(bg).backgroundColor === 'rgba(0, 0, 0, 0)') bg = bg.parentElement;
  const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(rgb(getComputedStyle(bg).backgroundColor))].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
});
async function checkBar(page) {
  const bar = page.locator('[data-test="practice-bar"]');
  assert.equal(await bar.isVisible(), true, 'the practice line shows');
  assert.equal((await bar.locator('[role="status"]').textContent()).trim(), 'Practice: nothing is saved.');
  assert.ok(parseFloat(await bar.evaluate((e) => getComputedStyle(e).fontSize)) >= 15, '15 px text');
  assert.ok((await page.locator('[data-test="practice-leave"]').boundingBox()).height >= 44, '44 px target');
  assert.ok(await contrast(page, '[data-test="practice-bar"] [role="status"]') >= 4.5, 'line contrast 4.5:1');
  assert.ok(await contrast(page, '[data-test="practice-leave"]') >= 4.5, 'button contrast 4.5:1');
  assert.ok(await sideways(page) <= 0, 'no sideways scroll');
}
async function startPractice(page) {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('[data-test="me-practice-start"]');
  const btn = page.locator('[data-test="me-practice-start"]');
  assert.ok((await btn.boundingBox()).height >= 44);
  await btn.tap();
  await page.waitForSelector('[data-test="me-practice-leave"]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.practice), 'on');
}
// One real tap on the clinic queue's next action, then wait until the (practice) log has it.
async function tapNext(page, n) {
  await page.waitForFunction(() => !document.querySelector('.cl')?.dataset.stale && document.querySelector('.cl [data-test="main-action"]:not([disabled])'));
  await page.locator('.cl [data-test="main-action"]:not([disabled])').first().tap();
  await waitUntil(page, async (want) => (await window.ospeli.core.eventCount()) >= want, n);
}

for (const [width, height] of [[390, 844], [360, 800], [1280, 800]]) {
  test(`done_when at ${width} px: 10 practice taps on Clinics leave the stored event log unchanged; leaving throws them away`, async () => {
    // Example General Hospital's outpatients: its clinic running at 09:00 has patients queued from the
    // start, so the nurse has ten taps or more. Since P21 (#358) Example Polyclinic's last two weeks
    // tell the after-the-change story (patients come near their own time), so its clinic at 09:00 has
    // one patient waiting and three taps of work: too few for ten, and rightly so.
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: TUE, example: 'hospital', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
    await page.evaluate(() => { location.hash = '#/clinics'; });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics' && document.querySelector('.cl'));
    // The clinic nurse calls patients in and finishes them: a clinic running has ten such taps or more.
    await setRole(page, 'clinic-nurse');
    await page.waitForFunction(() => document.querySelector('.cl')?.dataset.role === 'clinic-nurse');
    assert.equal(await page.locator('[data-test="practice-bar"]').count(), 0, 'no practice line until practice is on');
    const stored = await raw(page, 'ospeli');
    const n0 = await count(page);

    await startPractice(page);
    await checkBar(page);
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `p13-me-${width}.png`) }); }
    await page.evaluate(() => { location.hash = '#/clinics'; });
    for (let i = 1; i <= 10; i += 1) await tapNext(page, n0 + i);
    assert.equal(await count(page), n0 + 10, 'the 10 practice taps show while practising');
    await checkBar(page);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `p13-clinics-${width}.png`) });
    assert.deepEqual(await raw(page, 'ospeli'), stored, 'storage unchanged after 10 practice taps: events, trail, places, settings');

    // Leave from the line in the top bar.
    await page.locator('[data-test="practice-leave"]').tap();
    await page.waitForFunction(() => !document.documentElement.dataset.practice && document.querySelector('[data-test="practice-bar"]')?.hidden);
    assert.equal(await count(page), n0, 'the practice taps are gone');
    assert.deepEqual(await raw(page, 'ospeli'), stored, 'storage unchanged after leaving practice');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-nurse');

    if (width === 390) {
      // Practice off: a real tap is stored, as before.
      await tapNext(page, n0 + 1);
      const after = await raw(page, 'ospeli', ['events']);
      assert.equal(JSON.parse(after.events).length, JSON.parse(stored.events).length + 1, 'a real tap is stored');
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('done_when on a connected device: 10 practice taps, 5 with no connection, send nothing and leave the outbox empty', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ospeli-practice-e2e-'));
  const site = await startServer({ file: join(dir, 'site.db'), port: 0, end: '2026-11-11T14:00:00.000Z' }); // Wednesday 10:00: eight patients waiting for the nurse
  try {
    await site.consoleLine('add device'); await site.consoleLine('practice phone');
    const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('21'))[1]; // clinic nurse
    const context = await env.browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
    const page = await context.newPage();
    await page.clock.install({ time: new Date('2026-11-11T14:00:00Z') });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
    await page.goto(`${site.url}/app/`);
    await page.waitForSelector('html[data-ready="connect"]');
    await page.fill('[data-test="connect-code"]', code);
    await page.locator('[data-test="connect-btn"]').tap();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => setTimeout(r, 1500))));
    const siteEvents = await site.core.eventCount();
    const siteAudit = await site.core.db.count('audit');
    const LOGS = ['entities', 'events', 'audit'];
    const stored = await raw(page, 'ospeli-site', LOGS);
    const n0 = await count(page);

    await startPractice(page);
    await checkBar(page);
    await page.evaluate(() => { location.hash = '#/clinics'; });
    for (let i = 1; i <= 10; i += 1) {
      if (i === 6) {
        await context.setOffline(true);
        await page.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 15000 });
      }
      await tapNext(page, n0 + i);
    }
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'p13-site-offline-390.png') });
    const outbox = async () => JSON.parse((await raw(page, 'ospeli-site', ['meta'])).meta).find((r) => r.id === 'site-outbox')?.value || [];
    assert.deepEqual(await outbox(), [], 'the outbox is empty');
    assert.equal(await page.$eval('[data-test="site-status"]', (b) => b.dataset.waiting), '0', 'nothing waiting to send');
    await context.setOffline(false);
    await page.waitForFunction(() => document.documentElement.dataset.site === 'connected', null, { timeout: 20000 });
    await page.waitForTimeout(5000); // a sync or two while practising
    assert.deepEqual(await outbox(), []);
    assert.equal(await site.core.eventCount(), siteEvents, 'nothing reached the site');
    assert.equal(await site.core.db.count('audit'), siteAudit, 'nor its trail');
    assert.deepEqual(await raw(page, 'ospeli-site', LOGS), stored, 'the device\'s copy is unchanged');

    await page.locator('[data-test="practice-leave"]').tap();
    await page.waitForFunction(() => !document.documentElement.dataset.practice);
    assert.equal(await count(page), n0, 'the practice taps are gone');
    assert.equal(await site.core.eventCount(), siteEvents);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
