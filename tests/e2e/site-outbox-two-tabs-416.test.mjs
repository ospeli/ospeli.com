// ospeli/ospeli#416 (from the 7 Dec audit, on #325): two tabs of Ospeli open on one phone linked to its
// site, no signal, a change made in each at the same moment. Both screens say "Waiting to send", and
// when the signal is back both changes reach the site, once each. Before the fix the two tabs read and
// wrote the one stored outbox over each other, and one change was lost. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { chromium } = createRequire(import.meta.url)('playwright');

const START = Date.parse('2026-11-11T12:20:00.000Z'); // Wednesday 08:20 at the example sites, before the clinic starts
const dir = mkdtempSync(join(tmpdir(), 'ospeli-outbox-tabs-'));
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); rmSync(dir, { recursive: true, force: true }); });

test('two tabs offline on one phone each keep a change at the same moment: both reach the site, once each', async () => {
  const base = Date.now();
  const site = await startServer({ file: join(dir, 'tabs.db'), port: 0, end: new Date(START).toISOString(), clock: () => new Date(START + (Date.now() - base)), consoleMode: 'none' });
  try {
    await site.consoleLine('add device');
    await site.consoleLine('front desk phone');
    const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('20'))[1]; // clinic receptionist
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, timezoneId: 'Etc/GMT+4' });
    const errors = [];
    const watch = (page) => {
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
    };
    await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
    const tabA = await context.newPage(); watch(tabA);
    await tabA.clock.install({ time: new Date(START + (Date.now() - base)) }); // the site's day, as the phone's
    await tabA.goto(`${site.url}/app/`);
    await tabA.waitForSelector('html[data-ready="connect"]');
    await tabA.fill('[data-test="connect-code"]', code);
    await tabA.locator('[data-test="connect-btn"]').tap();
    await tabA.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    await tabA.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => setTimeout(r, 1500))));
    const tabB = await context.newPage(); watch(tabB); // the same phone: the same storage and cookie
    await tabB.clock.install({ time: new Date(START + (Date.now() - base)) });
    await tabB.goto(`${site.url}/app/`);
    await tabB.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    for (const p of [tabA, tabB]) { await p.evaluate(() => { location.hash = '#/clinics/queue'; }); await p.waitForSelector('.cl [data-step="arrived"]'); }
    const before = (await site.core.events({ type: 'appointment.arrived' })).length;
    const ids = await tabA.$$eval('.cl [data-step="arrived"]:not([disabled])', (bs) => bs.slice(0, 6).map((b) => b.closest('li').dataset.appointment));
    assert.equal(ids.length, 6, 'six patients to mark arrived');

    await context.setOffline(true);
    for (const p of [tabA, tabB]) await p.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 15000 });
    // The same moment: one tap in each tab, sent together; three times, two new patients each time
    // (one round alone does not always land the two writes on top of each other).
    const tapIn = (p, id) => p.evaluate((a) => document.querySelector(`.cl li[data-appointment="${a}"] [data-step="arrived"]`).click(), id);
    for (let i = 0; i < 6; i += 2) {
      await Promise.all([tapIn(tabA, ids[i]), tapIn(tabB, ids[i + 1])]);
      // Each row says its change waits (the screen reads that from the outbox, #362).
      for (const [p, id] of [[tabA, ids[i]], [tabB, ids[i + 1]]]) {
        await p.waitForFunction((a) => document.querySelector(`.cl li[data-appointment="${a}"] [data-test="queued"]`), id, { timeout: 15000 })
          .catch(() => assert.fail(`the row for ${id} does not say "waiting to send": its change is not in the outbox`));
      }
    }
    // What the phone keeps, read from its storage: every change.
    const kept = await tabA.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('ospeli-site');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        try {
          const r = open.result.transaction('meta').objectStore('meta').get('site-outbox');
          r.onsuccess = () => { resolve((r.result?.value || []).map((c) => JSON.stringify(c.input))); open.result.close(); };
          r.onerror = () => reject(r.error);
        } catch (err) { reject(err); }
      };
    }));
    assert.equal(kept.length, 6, `all six changes are kept on the phone (kept: ${kept.length})`);
    for (const id of ids) assert.equal(kept.filter((k) => k.includes(`"${id}"`)).length, 1, `the change for ${id} is kept once`);
    assert.equal((await site.core.events({ type: 'appointment.arrived' })).length, before, 'nothing reached the site yet');

    await context.setOffline(false);
    await tabA.waitForFunction(() => document.documentElement.dataset.site === 'connected', null, { timeout: 30000 });
    await tabA.waitForFunction(() => document.querySelector('[data-test="site-status"]').dataset.waiting === '0', null, { timeout: 30000 });
    await tabB.waitForFunction(() => document.documentElement.dataset.site === 'connected', null, { timeout: 30000 });
    await tabA.waitForTimeout(9000); // a few more syncs in both tabs send nothing again
    const got = (await site.core.events({ type: 'appointment.arrived' })).slice(before).map((e) => e.subject);
    assert.deepEqual([...got].sort(), [...ids].sort(), 'each change reached the site once');
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await site.close();
  }
});
