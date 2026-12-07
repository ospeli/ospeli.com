// ospeli/ospeli#399: on a phone on its own, the only copy of the pilot's data is this browser's
// storage. done_when: (a) the app asks the browser to keep its storage once per start, and the Data
// page says in plain words whether it is kept; (b) on a phone on its own with data a person entered
// and no export (or one older than 7 days), the first screen says when this phone was last backed up,
// with a 44 px link to Me, Data and audit, and the line goes once there is an export from the last
// 7 days; (c) the untouched example phone shows no such line. No sideways scroll, no console errors.
// People decide: nothing is exported for them. Example Polyclinic, fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T14:00:00Z'; // a Friday, clinic hours at the example sites
const DAY = 864e5;
const SHOTS = process.env.OSPELI_SHOTS || null;

// A phone on its own: Example Polyclinic opens on the front desk's first screen (the clinic queue).
// The browser's own persist() is replaced before any page script runs, so the test sees each call
// and chooses the browser's answer.
async function openPhone(width, { kept = true } = {}) {
  const phone = width < 641;
  const context = await env.browser.newContext({ ospeliExample: 'polyclinic', viewport: { width, height: phone ? 800 : 900 }, acceptDownloads: true, ...(phone ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  await context.addInitScript((answer) => {
    window.__persistCalls = 0;
    try {
      navigator.storage.persist = () => { window.__persistCalls += 1; return Promise.resolve(answer); };
      navigator.storage.persisted = () => Promise.resolve(answer);
    } catch { /* no storage manager here */ }
  }, kept);
  const page = await context.newPage();
  await page.clock.install({ time: new Date(CLOCK) });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(env.appUrl);
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics');
  return { context, page, errors };
}
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
async function go(page, hash) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForFunction((h) => document.documentElement.dataset.route === h, hash);
}
// The backup line is drawn just after the first screen; wait until the check behind it has run.
const checked = (page) => page.waitForFunction(() => document.documentElement.dataset.backupChecked === document.documentElement.dataset.drawn);
// Screenshots only: wait for the first open's message to go, so it does not cover what is shown.
const quiet = (page) => page.waitForFunction(() => !document.querySelector('#toast.show'), null, { timeout: 10000 });
const backupLine = (page) => page.locator('#main [data-test="backup-due"]');

for (const width of [360, 390]) {
  for (const kept of [true, false]) {
    test(`${width} px: the app asks the browser to keep this phone's storage once, and the Data page says it is ${kept ? 'kept' : 'not kept'} (#399 a)`, { timeout: 120000 }, async () => {
      const { context, page, errors } = await openPhone(width, { kept });
      assert.equal(await page.evaluate(() => window.__persistCalls), 1, 'persist() was asked once on start');
      await go(page, '#/data');
      const line = page.locator('#main [data-test="storage-kept"]');
      await line.waitFor();
      const words = await line.innerText();
      if (kept) assert.match(words, /The browser keeps this phone's data/);
      else {
        assert.match(words, /The browser may clear this phone's data/);
        assert.match(words, /Export a backup at least once a week/);
      }
      assert.equal(await page.evaluate(() => window.__persistCalls), 1, 'opening the Data page does not ask again');
      assert.ok(await noSideways(page), 'no sideways scroll');
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await quiet(page);
        await line.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${SHOTS}/data-storage-${kept ? 'kept' : 'not-kept'}-${width}.png` });
      }
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}

for (const width of [360, 390, 1280]) {
  test(`${width} px: a phone on its own with entered data and no recent export says so on its first screen, with a link to Data; the example phone does not (#399 b, c)`, { timeout: 180000 }, async () => {
    const { context, page, errors } = await openPhone(width);
    // (c) The untouched example phone: its data is the example's own, so there is nothing to back up.
    await checked(page);
    assert.equal(await backupLine(page).count(), 0, 'no backup line on the untouched example phone');
    await go(page, '#/home');
    await checked(page);
    assert.equal(await backupLine(page).count(), 0, 'no backup line on Now either');

    // (b) A person enters something on this phone; there has never been an export.
    await page.evaluate(() => window.ospeli.core.appendEvent({ type: 'note.added', subject: 'site-central', actorRole: 'clinic-receptionist', data: null }));
    await go(page, '#/clinics');
    await checked(page);
    const line = backupLine(page);
    assert.equal(await line.count(), 1, 'the first screen shows the backup line');
    assert.match(await line.innerText(), /^No backup of this phone yet\. Export under Me, Data and audit\.$/);
    const link = line.locator('a');
    assert.equal(await link.getAttribute('href'), '#/data');
    const box = await link.boundingBox();
    assert.ok(box.height >= 44, `the link is at least 44 px tall (${box.height})`);
    assert.ok(await noSideways(page), 'no sideways scroll with the line');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await quiet(page); await page.screenshot({ path: `${SHOTS}/backup-line-never-${width}.png` }); }
    await link.click();
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/data');
    await page.locator('#main [data-test="last-export"]').waitFor();

    // People decide: the person exports. The line goes.
    const download = page.waitForEvent('download');
    await page.click('#main button:has-text("Export JSON")');
    await download;
    await page.waitForFunction(() => /^Last export:/.test(document.querySelector('#main [data-test="last-export"]').textContent));
    await go(page, '#/clinics');
    await checked(page);
    assert.equal(await backupLine(page).count(), 0, 'no line right after an export');
    // The page's clock runs on from CLOCK, so days are counted from the export's own time.
    const exportedAt = Date.parse(await page.evaluate(async () => (await window.ospeli.core.auditLog()).filter((e) => e.action === 'data.exported').at(-1).at));

    // Two days later: still within the week, no line.
    await page.clock.setSystemTime(new Date(exportedAt + 2 * DAY));
    await go(page, '#/home');
    await checked(page);
    assert.equal(await backupLine(page).count(), 0, 'no line with the last export 2 days ago');

    // Nine days later: the line says how old the backup is.
    await page.clock.setSystemTime(new Date(exportedAt + 9 * DAY + 60e3));
    await go(page, '#/clinics');
    await checked(page);
    assert.equal(await backupLine(page).count(), 1, 'the line is back with the last export 9 days ago');
    assert.match(await backupLine(page).innerText(), /^Last backup 9 days ago\. Export under Me, Data and audit\.$/);
    assert.ok(await noSideways(page), 'no sideways scroll with the line');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/backup-line-9-days-${width}.png` });
    // Only the first screen carries it: another page does not.
    await go(page, '#/feedback');
    await checked(page);
    assert.equal(await backupLine(page).count(), 0, 'not on other pages');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
