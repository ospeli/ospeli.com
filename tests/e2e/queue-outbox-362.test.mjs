// ospeli/ospeli#362 (with #349): on a phone linked to its site, with no signal, the clinic queue and
// Stores keep their buttons and use the P2 outbox, as the top bar says, instead of greying out and
// saying "note it on paper". Three Arrived taps offline show "Waiting to send: 3", reach the site
// exactly once each when the signal is back, each timed at its tap (not at the time it arrived), and
// no clinic or Stores button is disabled while offline. A decision on a proposal stays refused
// offline (#325), and practice mode still saves nothing (#343). Synthetic data only.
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
const MIN = 60e3;
const START = Date.parse('2026-11-11T12:20:00.000Z'); // Wednesday 08:20 at the example sites, before the clinic starts
const dir = mkdtempSync(join(tmpdir(), 'ospeli-queue-outbox-'));
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); rmSync(dir, { recursive: true, force: true }); });

// A site whose clock starts at START and runs, and can jump ahead (a long cut).
async function siteAt(name) {
  const base = Date.now();
  const t = { jump: 0 };
  const site = await startServer({ file: join(dir, `${name}.db`), port: 0, end: new Date(START).toISOString(), clock: () => new Date(START + (Date.now() - base) + t.jump), consoleMode: 'none' });
  return { site, t };
}
async function codeFor(site, label, role) {
  await site.consoleLine('add device');
  await site.consoleLine(label);
  return /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine(String(role)))[1];
}
async function linkedPhone(site, code, { width = 390, height = 844, at = START, zone = 'Etc/GMT+4' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true, isMobile: width < 800, timezoneId: zone }); // the example sites' own time (UTC-4)
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(at) });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${site.url}/app/`);
  await page.waitForSelector('html[data-ready="connect"]');
  await page.fill('[data-test="connect-code"]', code);
  await page.locator('[data-test="connect-btn"]').tap();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => setTimeout(r, 1500))));
  return { context, page, errors };
}
// The phone opens on a page like this one: wait for the one asked for, so no tap lands on the page being replaced.
const openQueue = async (page) => {
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics/queue', null, { timeout: 15000 });
};
// Every request is asked and never answered. Returns a wait for the first change to be on its way, so
// moving the clock on moves that change's own wait.
async function swallow(page) {
  let changes = 0;
  await page.route('**/api/v1/**', (r) => { if (r.request().method() === 'POST') changes += 1; });
  return async () => { for (let i = 0; i < 100 && !changes; i += 1) await new Promise((r) => { setTimeout(r, 50); }); assert.equal(changes, 1, 'the change is on its way'); };
}
const goOffline = async (context, page) => {
  await context.setOffline(true);
  await page.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 15000 });
};
// Every button on the module's screen that is disabled, other than a proposal's Accept and Decline
// (never kept for later, #325) and a button waiting out its short double-tap lock.
const disabledButtons = (page, sel) => page.$$eval(`${sel} button[disabled]`, (bs) => bs
  .filter((b) => !/^ospeli_proposals_/.test(b.dataset.cmd || '') && !/\(wait \d+ s\)/.test(b.textContent))
  .map((b) => `${b.dataset.test || b.dataset.cmd || ''}: ${b.textContent.trim()}`));
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const waiting = (page) => page.$eval('[data-test="site-status"]', (b) => Number(b.dataset.waiting));

test('done_when at 390x844: three Arrived taps offline wait on the phone, then reach the site exactly once each with their tap times', async () => {
  const { site, t } = await siteAt('queue');
  try {
    const code = await codeFor(site, 'front desk phone', 20); // clinic receptionist
    const { context, page, errors } = await linkedPhone(site, code);
    await openQueue(page);
    await page.waitForSelector('.cl [data-step="arrived"]');
    const before = await site.core.events({ type: 'appointment.arrived' });

    await goOffline(context, page);
    await page.waitForFunction(() => document.querySelector('.cl [data-test="offline"]'));
    const note = await page.textContent('.cl [data-test="offline"]');
    assert.doesNotMatch(note, /paper/i, 'no "note it on paper" while the phone keeps the taps');
    assert.match(note, /kept on this phone/i);
    assert.deepEqual(await disabledButtons(page, '.cl'), [], 'no clinic button is greyed out while offline');

    const taps = [];
    for (let i = 1; i <= 3; i += 1) {
      const btn = page.locator('.cl [data-step="arrived"]:not([disabled])').first();
      const id = await btn.evaluate((b) => b.closest('li').dataset.appointment);
      taps.push({ id, at: await page.evaluate(() => Date.now()) });
      await btn.tap();
      await page.waitForFunction((n) => document.querySelector('[data-test="site-status"]').dataset.waiting === String(n), i, { timeout: 15000 });
      // The row says it is kept, and offers no second Arrived for the same patient.
      await page.waitForFunction((a) => document.querySelector(`.cl li[data-appointment="${a}"] [data-test="queued"]`), id, { timeout: 15000 });
      assert.equal(await page.locator(`.cl li[data-appointment="${id}"] [data-step="arrived"]`).count(), 0);
      await page.clock.fastForward(2 * MIN); // the next patient comes two minutes later
      t.jump += 2 * MIN;
    }
    const bar = page.locator('[data-test="site-status"]');
    assert.match(await bar.textContent(), /Waiting to send: 3\./);
    assert.match(await page.textContent(`.cl li[data-appointment="${taps[0].id}"] [data-test="queued"]`), /Arrived \d\d:\d\d, waiting to send/);
    assert.deepEqual(await disabledButtons(page, '.cl'), [], 'still none greyed out after the taps');
    assert.ok(await sideways(page) <= 0, 'no sideways scroll');
    assert.equal((await site.core.events({ type: 'appointment.arrived' })).length, before.length, 'nothing reached the site');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, 'queue-outbox-390.png') }); }

    // Forty minutes with no signal, then it comes back.
    t.jump += 40 * MIN;
    await page.clock.setSystemTime(new Date(await page.evaluate(() => Date.now()) + 40 * MIN));
    await context.setOffline(false);
    await page.waitForFunction(() => document.documentElement.dataset.site === 'connected' && document.querySelector('[data-test="site-status"]').dataset.waiting === '0', null, { timeout: 30000 });
    await page.waitForTimeout(6000); // a few more syncs send nothing again
    const got = (await site.core.events({ type: 'appointment.arrived' })).slice(before.length);
    assert.equal(got.length, 3, 'exactly 3 arrivals in the site\'s log');
    assert.deepEqual(got.map((e) => e.subject), taps.map((x) => x.id), 'one for each patient tapped, in order');
    for (const [i, e] of got.entries()) {
      assert.ok(Math.abs(Date.parse(e.at) - taps[i].at) < 10e3, `arrival ${i + 1} is timed at its tap (${e.at})`);
      assert.ok(Date.parse(e.recordedAt) - Date.parse(e.at) >= 39 * MIN, 'and recorded when it reached the site');
      assert.equal(e.offline, 'tapped');
    }
    // On screen: the first patient's wait runs from the tap, not from the reconnect.
    await page.waitForFunction((a) => document.querySelector(`.cl li[data-appointment="${a}"]`)?.dataset.state === 'arrived', taps[0].id, { timeout: 15000 });
    assert.match(await page.textContent(`.cl li[data-appointment="${taps[0].id}"] [data-test="wait"]`), /Waiting (4\d|5\d) min/);
    // #349 point 3: the row says in words that its time came from an offline tap; a patient tapped with no cut does not.
    const said = page.locator(`.cl li[data-appointment="${taps[0].id}"] [data-test="recorded-offline"]`);
    assert.equal(await said.textContent(), 'Arrived: recorded offline.');
    assert.ok(parseFloat(await said.evaluate((el) => getComputedStyle(el).fontSize)) >= 15);
    assert.equal(await page.locator('.cl [data-test="recorded-offline"]').count(), 3, 'only the three tapped offline');
    assert.ok(await sideways(page) <= 0, 'no sideways scroll');
    if (SHOTS) { await said.scrollIntoViewIfNeeded(); await page.screenshot({ path: join(SHOTS, 'recorded-offline-390.png') }); }
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await site.close();
  }
});

test('Stores on a linked phone with no signal: no button greyed out, and Received is kept to send', async () => {
  const { site } = await siteAt('stores');
  try {
    // Something issued from the store and on its way to a ward, for the ward nurse to receive.
    const asKeeper = { type: 'human', role: 'storekeeper', via: 'console' };
    let way = (await runCommand(site.core, 'ospeli_stock_requests', { state: 'issued', limit: 200 }, asKeeper)).requests.find((q) => q.onItsWay);
    if (!way) {
      const open = (await runCommand(site.core, 'ospeli_stock_requests', { limit: 200 }, asKeeper)).requests;
      for (const q of open) {
        try { await runCommand(site.core, 'ospeli_stock_issue', { requestId: q.id }, asKeeper); } catch { continue; }
        way = (await runCommand(site.core, 'ospeli_stock_requests', { state: 'issued', limit: 200 }, asKeeper)).requests.find((x) => x.onItsWay);
        if (way) break;
      }
    }
    assert.ok(way, 'a request on its way to a ward');
    const before = (await site.core.events({ type: 'stock.arrived' })).length;
    const { context, page, errors } = await linkedPhone(site, await codeFor(site, 'ward phone', 1)); // ward nurse
    await page.evaluate((w) => { localStorage.setItem('ospeli-stores-ward', w); location.hash = '#/stores/count'; }, way.placeId);
    await page.waitForSelector(`.sto [data-request="${way.id}"] [data-test="arrived"]`);
    await goOffline(context, page);
    await page.waitForFunction(() => document.querySelector('.sto [data-test="offline"]'));
    assert.doesNotMatch(await page.textContent('.sto [data-test="offline"]'), /cannot be saved/);
    assert.deepEqual(await disabledButtons(page, '.sto'), [], 'no Stores button greyed out while offline');
    await page.locator(`.sto [data-request="${way.id}"] [data-test="arrived"]`).tap();
    await page.waitForFunction(() => document.querySelector('[data-test="site-status"]').dataset.waiting === '1', null, { timeout: 15000 });
    await page.waitForFunction((id) => document.querySelector(`.sto [data-request="${id}"] [data-test="queued"]`), way.id, { timeout: 15000 });
    assert.equal(await page.locator(`.sto [data-request="${way.id}"] [data-test="arrived"]`).count(), 0, 'no second Received for the same delivery');
    assert.doesNotMatch(await page.textContent('#toast'), /Not saved/);
    assert.ok(await sideways(page) <= 0);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'stores-outbox-390.png') });
    await context.setOffline(false);
    await page.waitForFunction(() => document.documentElement.dataset.site === 'connected' && document.querySelector('[data-test="site-status"]').dataset.waiting === '0', null, { timeout: 30000 });
    assert.equal((await site.core.events({ type: 'stock.arrived' })).length - before >= 1, true, 'the receipt reached the site');
    assert.equal(await waiting(page), 0);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await site.close();
  }
});

test('#370 at 390x844: a phone set to another zone shows an offline tap in the site\'s clock, as the top bar does', async () => {
  const { site } = await siteAt('zone');
  try {
    const code = await codeFor(site, 'front desk phone', 20); // clinic receptionist
    const { context, page, errors } = await linkedPhone(site, code, { zone: 'Asia/Tokyo' }); // 13 hours ahead of the site
    await openQueue(page);
    await page.waitForSelector('.cl [data-step="arrived"]');
    await goOffline(context, page);
    const btn = page.locator('.cl [data-step="arrived"]:not([disabled])').first();
    const id = await btn.evaluate((b) => b.closest('li').dataset.appointment);
    const at = await page.evaluate(() => Date.now());
    await btn.tap();
    await page.waitForFunction((a) => document.querySelector(`.cl li[data-appointment="${a}"] [data-test="queued"]`), id, { timeout: 15000 });
    const shown = await page.textContent(`.cl li[data-appointment="${id}"] [data-test="queued"]`);
    const siteHHMM = (ms) => new Date(ms - 4 * 60 * MIN).toISOString().slice(11, 16); // the example sites are UTC-4
    const said = /Arrived (\d\d:\d\d), waiting to send/.exec(shown)?.[1];
    assert.ok(said, `the row says when it was tapped: ${shown}`);
    assert.ok([siteHHMM(at), siteHHMM(at + MIN)].includes(said), `site clock ${siteHHMM(at)}, not the phone's (${said})`);
    assert.ok(await sideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await site.close();
  }
});

test('at 390x844: a Wi-Fi that swallows the tap (no refusal, no answer): after 10 seconds the row says it is kept, and it reaches the site once, timed at the tap', async () => {
  const { site } = await siteAt('swallowed');
  try {
    const { context, page, errors } = await linkedPhone(site, await codeFor(site, 'front desk phone', 20)); // clinic receptionist
    await openQueue(page);
    await page.waitForSelector('.cl [data-step="arrived"]');
    const before = (await site.core.events({ type: 'appointment.arrived' })).length;
    const sent = await swallow(page);
    const btn = page.locator('.cl [data-step="arrived"]:not([disabled])').first();
    const id = await btn.evaluate((b) => b.closest('li').dataset.appointment);
    const at = await page.evaluate(() => Date.now());
    await btn.tap();
    await sent();
    await page.clock.fastForward(11e3);
    await page.locator(`.cl li[data-appointment="${id}"] [data-test="queued"]`).waitFor({ timeout: 10000 });
    assert.match(await page.textContent('[data-test="site-status"]'), /Waiting to send: 1\./);
    await page.unroute('**/api/v1/**');
    await page.waitForFunction(() => document.documentElement.dataset.site === 'connected' && document.querySelector('[data-test="site-status"]').dataset.waiting === '0', null, { timeout: 45000 });
    const got = (await site.core.events({ type: 'appointment.arrived' })).slice(before);
    assert.deepEqual(got.map((e) => e.subject), [id], 'exactly once');
    assert.ok(Math.abs(Date.parse(got[0].at) - at) < 5e3, `timed at the tap (${got[0].at})`);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await site.close();
  }
});

test('at 390x844: the tap gets no answer and the desk looks at another page and comes back meanwhile: the queue still says the tap is kept, and offers no second Arrived', async () => {
  const { site } = await siteAt('swallowed-away');
  try {
    const { context, page, errors } = await linkedPhone(site, await codeFor(site, 'front desk phone', 20)); // clinic receptionist
    await openQueue(page);
    await page.waitForSelector('.cl [data-step="arrived"]');
    const sent = await swallow(page);
    const btn = page.locator('.cl [data-step="arrived"]:not([disabled])').first();
    const id = await btn.evaluate((b) => b.closest('li').dataset.appointment);
    await btn.tap();
    await sent();
    await page.evaluate(() => { location.hash = '#/journey'; });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/journey');
    await openQueue(page);
    await page.clock.fastForward(11e3);
    await page.locator(`.cl li[data-appointment="${id}"] [data-test="queued"]`).waitFor({ timeout: 10000 });
    assert.equal(await page.locator(`.cl li[data-appointment="${id}"] [data-step="arrived"]`).count(), 0, 'no second Arrived');
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await site.close();
  }
});

test('at 390x844: the network goes while a sync is on its way and hangs: the phone says "Not connected" within seconds, not when the sync gives up', async () => {
  const { site } = await siteAt('hung-sync');
  try {
    const { context, page, errors } = await linkedPhone(site, await codeFor(site, 'front desk phone', 20)); // clinic receptionist
    let asked = 0;
    await page.route('**/api/v1/sync**', (r) => { asked += 1; if (asked > 1) r.abort(); }); // the first is never answered; later ones are refused
    for (let i = 0; i < 100 && !asked; i += 1) await page.waitForTimeout(100);
    assert.equal(asked, 1, 'a sync is on its way');
    await context.setOffline(true);
    await page.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 5000 });
    assert.match(await page.textContent('[data-test="site-status"]'), /^Not connected\./);
    await page.unroute('**/api/v1/sync**');
    await context.setOffline(false);
    await page.waitForFunction(() => document.documentElement.dataset.site === 'connected', null, { timeout: 15000 });
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await site.close();
  }
});
