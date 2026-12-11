// ospeli/ospeli#431 (design audit 7 Dec 2026): the first open drifted with Example Polyclinic.
//  1. A fresh phone (no role, no walks, nothing chosen) opening /app/ is asked where it works, once,
//     by the department sheet; no "Role set to" message sits over the page heading. Pilot pack P1
//     still holds: once the sheet is answered or closed with "Not now", the first screen is the live
//     clinic queue (polyclinic-first-open-324.test.mjs). Walk stays 1 tap from the cold open.
//  2. "Not now" is remembered: the sheet does not open by itself on a reload or a return; the
//     department chip still opens it.
//  3. Journey offers no page the example site does not use as an ordinary chip: those are in one
//     closed group, "Not used at Example Polyclinic (n)". On the "does not use this page" card the
//     way to Data and audit is a 44 px target. Every page the site uses is at most 2 taps from Journey.
// Checked on a touch phone at 360 and 390 px. Fresh browser profiles, clock pinned. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { JOURNEY, KEEPS_RUNNING, SEE_AND_IMPROVE } from '../../web/app/modules/departments.js';
import { moduleById, NOT_AT_EXAMPLE } from '../../web/app/modules/registry.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning clinics running
const SIZES = [[360, 740], [390, 844]];
const ALL = [...new Set([...JOURNEY.flatMap((s) => s.modules), ...KEEPS_RUNNING, ...SEE_AND_IMPROVE])].filter((id) => moduleById(id)?.load);
const AWAY = ALL.filter((id) => NOT_AT_EXAMPLE.polyclinic[id]);
const USED = ALL.filter((id) => !NOT_AT_EXAMPLE.polyclinic[id]);
const route = (page, h) => page.waitForFunction((x) => document.documentElement.dataset.route === x, h);
const drawn = (page) => page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
async function go(page, hash) {
  const n = await drawn(page);
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([x, was]) => document.documentElement.dataset.route === x && Number(document.documentElement.dataset.drawn || 0) > was, [hash, n]);
}
const sheetOpen = (page) => page.locator('#dept-sheet[open]').count();
const roleToast = (page) => page.evaluate(() => { const t = document.querySelector('#toast.show'); return t && /Role set to/.test(t.textContent) ? t.textContent : null; });
// A new phone exactly as a person gets it: the app's own example, nothing chosen, the sheet left as it opens.
const newPhone = (width, height, path = '') => openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, ask: true, path, locale: 'en-GB', timezoneId: 'UTC' });
async function reopen(page, url) {
  await page.goto(url);
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForTimeout(300); // anything that would open by itself has had its turn
}

for (const [width, height] of SIZES) {
  test(`${width}x${height}: a new phone is asked where it works, once; "Not now" lands on the live clinic queue and is remembered`, async () => {
    const { context, page, errors } = await newPhone(width, height);
    await page.waitForSelector('#dept-sheet[open]');
    assert.equal(await sheetOpen(page), 1, 'the department sheet asks on a first open');
    assert.equal(await roleToast(page), null, 'no "Role set to" message over the page');
    // The first-open sheet: Walk is one tap away beside each department, and the setup line is offered.
    assert.ok(await page.locator('#dept-sheet [data-dept-walk]').count() >= 1, 'Walk a visit now is offered');
    assert.equal(await page.locator('[data-test="dept-setup"]').isVisible(), true, 'the setup line is offered');
    const notNow = await page.locator('#dept-sheet [data-test="dept-close"]').boundingBox();
    assert.ok(notNow.height >= 44 && notNow.width >= 44, `Not now is a 44 px target (${notNow.width}x${notNow.height})`);
    await page.locator('#dept-sheet [data-test="dept-close"]').tap();
    await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
    // "Not now" is kept (the sheet's close handler has run and saved it) before any reload below, as in the
    // homepage test: the close event comes a task after the sheet shuts (main red on the runner, 11 Dec, 360x740).
    await page.waitForFunction(() => document.documentElement.dataset.deptNotNow === 'kept');
    // P1: the first screen is then the live clinic queue, at the front desk.
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics' && document.querySelector('.cl [data-test="clinic"]'));
    assert.equal(await page.evaluate(() => document.documentElement.dataset.department), 'outpatients');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist');
    assert.equal(await roleToast(page), null, 'no "Role set to" message after Not now either');
    // Asked once: reloads and a return from the icon do not ask again.
    for (let i = 0; i < 2; i += 1) {
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]');
      await page.waitForTimeout(300);
      assert.equal(await sheetOpen(page), 0, `reload ${i + 1}: the sheet stays closed`);
    }
    await reopen(page, env.appUrl);
    assert.equal(await sheetOpen(page), 0, 'a return from the icon: the sheet stays closed');
    await route(page, '#/clinics');
    // The chip still opens it, on demand.
    await page.locator('#dept-btn').tap();
    await page.waitForSelector('#dept-sheet[open]');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${width}x${height}: a new phone answers the sheet: Walk is 1 tap from the cold open; Outpatients lands on the clinic queue`, async () => {
    const a = await newPhone(width, height);
    await a.page.waitForSelector('#dept-sheet[open]');
    await a.page.locator('#dept-sheet [data-dept-walk="outpatients"]').tap();
    await a.page.waitForSelector('[data-test="walk-before"]');
    assert.equal(await a.page.evaluate(() => location.hash), '#/process/walk');
    assert.equal(await sheetOpen(a.page), 0);
    assert.deepEqual(a.errors, []);
    await a.context.close();

    const b = await newPhone(width, height);
    await b.page.waitForSelector('#dept-sheet[open]');
    await b.page.locator('#dept-sheet [data-dept="outpatients"]').tap();
    await b.page.waitForFunction(() => !document.querySelector('#dept-sheet[open]') && document.documentElement.dataset.route === '#/clinics' && document.querySelector('.cl [data-test="clinic"]'));
    assert.equal(await b.page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist');
    await reopen(b.page, b.page.url());
    assert.equal(await sheetOpen(b.page), 0, 'answered: not asked again');
    assert.deepEqual(b.errors, []);
    await b.context.close();
  });

  test(`${width}x${height}: from the homepage's "Try a walk" the sheet opens; "Not now" is remembered over two reloads and a return`, async () => {
    const { context, page, errors } = await newPhone(width, height, '#/process/walk');
    await page.waitForSelector('#dept-sheet[open]');
    await page.locator('#dept-sheet [data-test="dept-close"]').tap();
    await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
    // The answer is kept on the device before the reload (the save is not instant on a slow phone).
    await page.waitForFunction(() => document.documentElement.dataset.deptNotNow === 'kept');
    for (let i = 0; i < 2; i += 1) {
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]');
      await page.waitForTimeout(300);
      assert.equal(await sheetOpen(page), 0, `reload ${i + 1}: the sheet stays closed`);
    }
    await reopen(page, `${env.appUrl}#/process/walk`);
    assert.equal(await sheetOpen(page), 0, 'a return to the walk: the sheet stays closed');
    await page.waitForSelector('[data-test="walk-before"]');
    await page.locator('#dept-btn').tap();
    await page.waitForSelector('#dept-sheet[open]');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${width}x${height}: Journey at Example Polyclinic: pages it does not use are in one closed group; every page it uses is 2 taps or fewer`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await route(page, '#/clinics');
    await go(page, '#/journey');
    const group = page.locator('#main [data-test="not-used"]');
    assert.equal(await group.count(), 1, 'one group');
    assert.equal(await group.evaluate((d) => d.open), false, 'closed');
    assert.equal((await page.textContent('#main [data-test="not-used"] > summary')).trim(), `Not used at Example Polyclinic (${AWAY.length})`);
    // No chip outside the group opens a "does not use this page" card.
    const outside = await page.locator('#main .journey .j-chip').evaluateAll((as) => as.filter((a) => !a.closest('[data-test="not-used"]') && !a.dataset.planned).map((a) => a.dataset.module));
    assert.deepEqual(outside.filter((id) => AWAY.includes(id)), [], `chips outside the group: ${outside}`);
    assert.deepEqual(new Set(await group.locator('.j-chip').evaluateAll((as) => as.map((a) => a.dataset.module))), new Set(AWAY));
    // Every page the site uses: on Your pages (1 tap) or under All pages (2 taps), never only in the group.
    for (const id of USED) assert.ok(outside.includes(id), `${id} is offered outside the group`);
    await page.locator('#main [data-test="all-pages"] > summary').tap();
    // The group sits inside All pages when the job has a role home: measure it once it is on screen
    // (a box read inside a closed <details> is the last layout, not what a person sees; #431 runner red).
    const groupSummary = page.locator('#main [data-test="not-used"] > summary');
    assert.ok(await groupSummary.isVisible(), 'the group is on screen once All pages is open');
    assert.ok((await groupSummary.boundingBox()).height >= 44, 'the group is a 44 px target');
    for (const id of USED) assert.ok(await page.locator(`#main .journey a[data-module="${id}"]:visible`).count() >= 1, `${id}: 2 taps from Journey`);
    // Opened, the group shows its pages, each saying it is not used here.
    await page.locator('#main [data-test="not-used"] > summary').tap();
    assert.equal(await group.evaluate((d) => d.open), true);
    for (const t of await group.locator('.j-chip').allTextContents()) assert.match(t, /Not used/);
    // Each ordinary chip (outside the group, not planned) opens a page the site uses: no dead ends.
    if (width === 360) {
      for (const id of outside) {
        await go(page, `#/${id}`);
        assert.equal(await page.locator('#main [data-test="not-at-site"]').count(), 0, `${id} is not a dead end`);
      }
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${width}x${height}: the "does not use this page" card: the way to Data and audit is a 44 px target with 15 px words`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await route(page, '#/clinics');
    await go(page, '#/beds');
    await page.waitForSelector('#main [data-test="not-at-site"]');
    const link = page.locator('#main [data-test="not-at-site-data"]');
    assert.equal(await link.count(), 1);
    assert.match(await link.textContent(), /Data and audit/);
    const box = await link.boundingBox();
    assert.ok(box.height >= 44 && box.width >= 44, `a ${box.width}x${box.height} px target`);
    assert.ok(await link.evaluate((a) => parseFloat(getComputedStyle(a).fontSize)) >= 15);
    // Every link and button in the card is 44 px or more.
    for (const h of await page.locator('#main [data-test="not-at-site"] a, #main [data-test="not-at-site"] button').evaluateAll((xs) => xs.map((x) => x.getBoundingClientRect().height))) assert.ok(h >= 44, `a ${h} px target`);
    await link.tap();
    await route(page, '#/data');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
