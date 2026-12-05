// ospeli/ospeli#325 (pilot pack P2) on screen: a phone connected to its site loses signal, a change
// made then is kept on the phone, the status line says "Waiting to send: 1." (also after the page
// is reopened with no signal), and the change reaches the site once when the signal is back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { runCommand } = await import('../../web/app/core/commands.js');
const { chromium } = createRequire(import.meta.url)('playwright');

const SHOTS = process.env.OSPELI_SHOTS || '';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-outbox-e2e-'));
let site; let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); rmSync(dir, { recursive: true, force: true }); });

async function codeFor(label, role) {
  await site.consoleLine('add device');
  await site.consoleLine(label);
  return /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine(String(role)))[1];
}
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`at ${width} px: a change with no signal waits on the phone, is counted, and reaches the site once`, async (t) => {
    // A site of its own: the technician has one job open at a time.
    site = await startServer({ file: join(dir, `site-${width}.db`), port: 0, end: '2026-11-08T12:00:00.000Z' });
    t.after(() => site.close());
    await runCommand(site.core, 'ospeli_workorders_report_fault', { assetId: 'asset-a1-sink-1', fault: 'Tap leaking', priority: 'urgent' }, { type: 'human', role: 'ward-nurse', via: 'console' });
    const code = await codeFor(`outbox ${width}`, 3);
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true, isMobile: width < 800 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
    await page.goto(`${site.url}/app/`);
    await page.waitForSelector('html[data-ready="connect"]');
    await page.fill('[data-test="connect-code"]', code);
    await page.locator('[data-test="connect-btn"]').tap();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => setTimeout(r, 1500))));
    await page.waitForSelector('[data-cmd="ospeli_workorders_start"]');
    const before = await site.core.eventCount();

    await context.setOffline(true);
    await page.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 15000 });
    await page.locator('[data-cmd="ospeli_workorders_start"]').first().tap();
    const bar = page.locator('[data-test="site-status"]');
    await page.waitForFunction(() => document.querySelector('[data-test="site-status"]').dataset.waiting === '1', null, { timeout: 15000 });
    assert.match(await bar.textContent(), / Waiting to send: 1\.$/);
    assert.ok(parseFloat(await bar.evaluate((e) => getComputedStyle(e).fontSize)) >= 15);
    assert.equal(await site.core.eventCount(), before, 'nothing reached the site');
    assert.ok(await sideways(page) <= 0);
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `outbox-waiting-${width}.png`) }); await page.waitForTimeout(6000); await page.screenshot({ path: join(SHOTS, `outbox-line-${width}.png`) }); }

    if (width === 360) {
      // Reopened with no signal: the change is still on the phone, still counted.
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]');
      await page.waitForFunction(() => document.querySelector('[data-test="site-status"]').dataset.waiting === '1', null, { timeout: 15000 });
      assert.match(await bar.textContent(), /Waiting to send: 1\./);
    }

    await context.setOffline(false);
    await page.waitForFunction(() => document.documentElement.dataset.site === 'connected' && document.querySelector('[data-test="site-status"]').dataset.waiting === '0', null, { timeout: 20000 });
    assert.equal(await bar.isHidden(), true, 'nothing waiting: the line goes');
    assert.equal(await site.core.eventCount(), before + 1, 'the change reached the site once');
    assert.equal((await site.core.events({ type: 'workorder.started' })).at(-1).actorRole, 'estates-tech');
    // A few more syncs send nothing again.
    await page.waitForTimeout(9000);
    assert.equal(await site.core.eventCount(), before + 1);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// A change kept on the phone that the site turns down when the phone reopens online (the job was
// started meanwhile at the site): it leaves the outbox and the person is told, never silently.
test('reopened with signal: a kept change the site turns down is said on screen, not dropped unseen', async (t) => {
  site = await startServer({ file: join(dir, 'site-refused.db'), port: 0, end: '2026-11-08T12:00:00.000Z' });
  t.after(() => site.close());
  await runCommand(site.core, 'ospeli_workorders_report_fault', { assetId: 'asset-a1-sink-1', fault: 'Tap leaking', priority: 'urgent' }, { type: 'human', role: 'ward-nurse', via: 'console' });
  const code = await codeFor('outbox refused', 3);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  let page = await context.newPage();
  await page.goto(`${site.url}/app/`);
  await page.waitForSelector('html[data-ready="connect"]');
  await page.fill('[data-test="connect-code"]', code);
  await page.locator('[data-test="connect-btn"]').tap();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => setTimeout(r, 1500))));
  await page.waitForSelector('[data-cmd="ospeli_workorders_start"]');
  await context.setOffline(true);
  await page.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 15000 });
  await page.locator('[data-cmd="ospeli_workorders_start"]').first().tap();
  await page.waitForFunction(() => document.querySelector('[data-test="site-status"]').dataset.waiting === '1', null, { timeout: 15000 });
  await page.close();
  // Meanwhile every open job is started at the site, so the kept start is turned down when it arrives.
  const open = (await runCommand(site.core, 'ospeli_workorders_list', { limit: 500 }, { type: 'human', role: 'ops-manager', via: 'console' })).workOrders.filter((w) => w.state !== 'started');
  const started = await site.core.events({ type: 'workorder.started' });
  for (const w of open) {
    try { await runCommand(site.core, 'ospeli_workorders_start', { workOrderId: w.id }, { type: 'human', role: 'ops-manager', via: 'console' }); } catch { /* not open */ }
  }
  const before = (await site.core.events({ type: 'workorder.started' })).length;
  assert.ok(before > started.length, 'jobs were started at the site');
  await context.setOffline(false);
  page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${site.url}/app/`);
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.waitForFunction(() => /A change made with no connection was not saved/.test(document.querySelector('#toast')?.textContent || ''), null, { timeout: 15000 });
  assert.equal(await page.locator('[data-test="site-status"]').getAttribute('data-waiting'), '0', 'out of the outbox');
  assert.equal((await site.core.events({ type: 'workorder.started' })).length, before, 'not made');
  assert.deepEqual(errors, []);
  await context.close();
});
