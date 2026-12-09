// Phones on their own (ospeli/ospeli#399): the only copy of a stand-alone phone's walks and taps is
// the browser's storage on that phone. done_when (1): the app asks the browser to keep its data
// (navigator.storage.persist) on first open, and the Data page says in plain words whether it agreed.
// done_when (2): the shift handover (and Now for the outpatient manager) shows "Last backup of this
// phone: N days ago", read from the same last-export entry the Data page uses, flagged (mango, not
// coral) after 1 clinic day with no export; with no export ever it says so. The test fails if the
// handover on a phone with no export in 2 days shows no backup line. Example Polyclinic; fixed clock;
// synthetic data only. AI helpers stay off throughout (the default).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T19:00:00Z'; // Friday 15:00 at the example sites (UTC-4)
const DAY = 864e5;
const SHOTS = process.env.OSPELI_SHOTS || null;
const MANGO = 'rgb(238, 155, 0)';

// The browser's answer to "keep this site's data", chosen by the test; every ask is counted.
async function stubPersist(context, answer) {
  await context.addInitScript((ok) => {
    window.__persistAsked = 0;
    const sm = window.StorageManager?.prototype;
    if (!sm) return;
    Object.defineProperty(sm, 'persist', { configurable: true, value: async function persist() { window.__persistAsked += 1; return ok; } });
    Object.defineProperty(sm, 'persisted', { configurable: true, value: async function persisted() { return ok; } });
  }, answer);
}
async function openWith(opts) {
  const { context, page, errors } = await openPage(env, { ...opts, path: '#/home' });
  return { context, page, errors };
}

for (const answer of [true, false]) {
  test(`first open asks the browser to keep this phone's data; the Data page says it ${answer ? 'agreed' : 'did not agree'}`, { timeout: 120000 }, async () => {
    const context = await env.browser.newContext({ ospeliExample: 'polyclinic', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
    await stubPersist(context, answer);
    const page = await context.newPage();
    await page.clock.install({ time: new Date(CLOCK) });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(env.appUrl);
    await page.waitForSelector('html[data-ready="true"]');
    assert.ok(await page.evaluate(() => window.__persistAsked) >= 1, 'the app asked the browser to keep its data on first open');
    await page.evaluate(() => { location.hash = '#/data'; });
    const kept = page.locator('#main [data-test="storage-kept"]');
    await kept.waitFor();
    await page.waitForFunction(() => document.querySelector('#main [data-test="storage-kept"]')?.dataset.kept !== 'asking');
    assert.equal(await kept.getAttribute('data-kept'), String(answer));
    const words = await kept.innerText();
    if (answer) assert.match(words, /agreed to keep/i);
    else assert.match(words, /has not agreed to keep .*export/i);
    assert.doesNotMatch(words, /persist/i, 'plain words, not the browser\'s term');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

const drawnCount = (page) => page.evaluate(() => Number(document.documentElement.dataset.handover || 0));
async function openHandover(page) {
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home' && document.querySelector('#main [data-test="now-handover-open"]'));
  const was = await drawnCount(page);
  await page.click('#main [data-test="now-handover-open"]');
  await page.waitForFunction((n) => document.documentElement.dataset.route === '#/home/handover' && Number(document.documentElement.dataset.handover || 0) > n, was, { timeout: 60000 });
}
async function backupLine(page, where = '#main [data-test="handover"]') {
  const el = page.locator(`${where} [data-test="backup-age"]`);
  assert.equal(await el.count(), 1, 'the screen shows a backup line');
  return { text: await el.innerText(), flag: await el.getAttribute('data-flag'), border: await el.evaluate((e) => getComputedStyle(e).borderLeftColor) };
}
async function exportNow(page) {
  await page.evaluate(() => { location.hash = '#/data'; });
  const btn = page.locator('#main button', { hasText: 'Export JSON' });
  await btn.waitFor();
  const dl = page.waitForEvent('download');
  await btn.click();
  await dl;
  await page.waitForFunction(() => /Last export/.test(document.querySelector('#main [data-test="last-export"]')?.textContent || ''));
}

test('handover on a front-desk phone: never backed up, backed up today, then 2 days with no export (flagged in mango)', { timeout: 180000 }, async () => {
  const { context, page, errors } = await openWith({ width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist');

  await openHandover(page);
  let b = await backupLine(page);
  assert.match(b.text, /Last backup of this phone: none yet/);
  assert.equal(b.flag, 'true', 'never backed up is flagged');
  assert.equal(b.border, MANGO, 'flagged in mango, not coral');

  await exportNow(page);
  await openHandover(page);
  b = await backupLine(page);
  assert.match(b.text, /Last backup of this phone: today/);
  assert.equal(b.flag, 'false');

  // Two days later with no export (Sunday 15:00; Saturday was a day the sites could open).
  await page.clock.setSystemTime(new Date(Date.parse(CLOCK) + 2 * DAY));
  await openHandover(page);
  b = await backupLine(page);
  assert.match(b.text, /Last backup of this phone: 2 days ago/);
  assert.equal(b.flag, 'true', 'flagged after a clinic day with no export');
  assert.equal(b.border, MANGO);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/p399-handover-390-first-screen.png` });
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('Now for the outpatient manager shows the backup line; flagged after 2 days with no export', { timeout: 180000 }, async () => {
  const { context, page, errors } = await openWith({ width: 1280, height: 900, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
  await setRole(page, 'outpatient-manager');
  await exportNow(page);
  await page.clock.setSystemTime(new Date(Date.parse(CLOCK) + 2 * DAY));
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForSelector('#main [data-test="now-handover"] [data-test="backup-age"]');
  const b = await backupLine(page, '#main [data-test="now-handover"]');
  assert.match(b.text, /Last backup of this phone: 2 days ago/);
  assert.equal(b.flag, 'true');
  assert.equal(b.border, MANGO);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [390, 844], [1280, 900]]) {
  test(`Example Polyclinic at ${width} px: the backup line fits, with 44 px targets and 15 px text`, { timeout: 180000 }, async () => {
    const phone = width < 1000;
    const { context, page, errors } = await openWith({ width, height, touch: phone, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
    await setRole(page, 'outpatient-manager');
    await page.evaluate(() => { location.hash = '#/home'; });
    await page.waitForSelector('#main [data-test="now-handover"] [data-test="backup-age"]');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/p399-now-${width}-first-screen.png` }); }
    await openHandover(page);
    const box = page.locator('#main [data-test="handover"] [data-test="backup-age"]');
    const small = await box.evaluate((root) => [...root.querySelectorAll('a, button')].map((e) => [e.textContent.trim(), Math.round(e.getBoundingClientRect().height), Math.round(e.getBoundingClientRect().width)]).filter(([, hh, ww]) => hh < 44 || ww < 44));
    assert.deepEqual(small, [], 'tap targets at least 44 px');
    const tiny = await box.evaluate((root) => { const out = []; const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.textContent.trim()) continue; const px = parseFloat(getComputedStyle(n.parentElement).fontSize); if (px < 15) out.push([n.textContent.trim().slice(0, 30), px]); } return out; });
    assert.deepEqual(tiny, [], 'no text under 15 px');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/p399-handover-${width}-first-screen.png` });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
