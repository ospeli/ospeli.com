// Pilot pack P1 (ospeli/ospeli#324, after #271): Example Polyclinic is the default. A new phone, on a
// Saturday, at 390x844, opens on Example Polyclinic's Clinics with a live clinic queue on the first
// screen once the department sheet (#431) is answered "Not now": no sheet over it, the clinic receptionist's queue, people waiting or in with the
// clinician, the counts above the fold. Example General Hospital stays one tap away on the Data page.
// Fresh browser profile, clock pinned. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, assertFitsFirstScreen } from './helpers.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null; // a folder to save screenshots in, when asked (#324: never a fixed path)

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SATURDAY = '2026-11-21T14:00:00Z'; // Saturday 10:00 at the example site (UTC-4)

for (const [width, height] of [[390, 844], [360, 800], [1280, 800]]) {
  test(`a new phone on a Saturday at ${width}x${height}: the first screen is Example Polyclinic's live clinic queue`, async () => {
    // example: null and department: null: the app's own first open, exactly as a new phone sees it.
    // ask: true leaves the first-open sheet as a person sees it. Since #431 the new phone is asked
    // where it works, once, over the queue; "Not now" keeps Outpatients, and the queue is the first screen.
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: SATURDAY, example: null, department: null, ask: true, locale: 'en-GB', timezoneId: 'UTC' });
    assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic', 'the polyclinic is loaded');
    assert.equal(await page.locator('#dept-sheet[open]').count(), 1, 'asked where it works, once (#431)');
    await page.locator('#dept-sheet [data-test="dept-close"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics' && document.querySelector('.cl [data-test="clinic"]'), null, { timeout: 15000 });
    assert.equal(await page.locator('#dept-sheet[open]').count(), 0, 'no sheet over the queue');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.department), 'outpatients');
    assert.equal(await page.locator('[data-test="no-clinic"]').count(), 0, 'a clinic runs today, a Saturday');
    const clinic = await page.innerText('[data-test="clinic"]');
    assert.match(clinic, /Sat 21 Nov/, clinic);
    const n = (k) => page.$eval(`[data-count="${k}"] b`, (b) => Number(b.textContent));
    const waiting = await n('waiting');
    const inNow = Number((await page.innerText('[data-count="done"]')).match(/(\d+) in now/)[1]);
    assert.ok(waiting + inNow >= 1, `live: ${waiting} waiting, ${inNow} in with the clinician`);
    const bottom = await page.$eval('[data-test="counts"]', (x) => x.getBoundingClientRect().bottom);
    assertFitsFirstScreen(bottom, height, `the counts are on the first screen (bottom ${bottom} of ${height})`);
    const firstRow = await page.$eval('[data-test="queue"] li, [data-test="here-now"] li', (x) => x.getBoundingClientRect().top).catch(() => null);
    if (width < 1000) assert.ok(firstRow !== null && firstRow < height, `a patient row starts on the first screen (${firstRow})`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/first-screen-saturday-${width}.png` }); }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Lane A run 4 (5 Dec): a new phone stores Example Polyclinic's places only. The merge of main's
// two-part first open (48c6813a) left a second, hospital start beside the polyclinic's, so a new
// phone also held the hospital's wards and beds.
test('a new phone stores only Example Polyclinic\'s places: two sites, no beds, no hospital site', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: SATURDAY, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics');
  const stored = await page.evaluate(async () => {
    const core = window.ospeli.core;
    return { sites: (await core.listEntities('site')).map((e) => e.id).sort(), beds: (await core.listEntities('bed')).length };
  });
  assert.deepEqual(stored.sites, ['site-central', 'site-riverside'], 'the polyclinic\'s two sites and nothing else');
  assert.equal(stored.beds, 0, 'no beds on a polyclinic phone');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Example General Hospital stays selectable on the Data page of a new phone', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: SATURDAY, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics');
  await page.evaluate(() => { location.hash = '#/data'; });
  await page.waitForSelector('[data-test="load-hospital"]');
  page.once('dialog', (d) => d.accept());
  await Promise.all([page.waitForEvent('load'), page.tap('[data-test="load-hospital"]')]);
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example General Hospital');
  assert.ok((await page.evaluate(async () => (await window.ospeli.core.listEntities('bed')).length)) > 0, 'the hospital has its beds');
  assert.deepEqual(errors, []);
  await context.close();
});
