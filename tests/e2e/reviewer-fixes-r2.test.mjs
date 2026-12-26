// Independent review, Dec 2026: small things that marked the app down on a phone, one test each.
// Made-up example data only. The quick try's own words: tests/unit/walk-tie-rounding-430-one-wait.test.mjs
// and tests/e2e/result-share-218.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const flat = (s) => s.replace(/\s+/g, ' ').trim();
const EVENING = '2026-12-09T02:20:00Z'; // Tuesday 8 Dec 22:20 at the example site (UTC-4)
const phone = { width: 390, height: 844, touch: true, locale: 'en-GB', timezoneId: 'UTC' };
const polyclinic = { ...phone, clock: EVENING, example: null, department: null };
const go = async (page, hash) => { await page.evaluate((x) => { location.hash = x; }, hash); await page.waitForFunction((x) => document.documentElement.dataset.route === x, hash); };

test('Riverside\'s map opens Demand beside the map on a Riverside clinic, Central\'s on a Central one', async () => {
  const { context, page, errors } = await openPage(env, polyclinic);
  for (const [map, site] of [['map-002', 'Riverside'], ['map-001', 'Central']]) {
    await go(page, `#/process/${map}`);
    await page.waitForSelector('[data-test="pace-clinic-name"]', { state: 'attached' });
    assert.match(flat(await page.textContent('[data-test="pace-clinic-name"]')), new RegExp(`\\(${site}\\)\\.$`));
    assert.match(await page.locator('#pace-clinic option:checked').textContent(), new RegExp(`\\(${site}\\)$`));
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('the clinic queue opened in the evening says the clinic has ended, with a link to its day; in the morning it does not', async () => {
  for (const [clock, over] of [[EVENING, true], ['2026-12-08T14:20:00Z', false]]) {
    const { context, page, errors } = await openPage(env, { ...polyclinic, clock });
    await go(page, '#/clinics/queue');
    await page.waitForSelector('[data-count="waiting"]');
    const line = page.locator('[data-test="clinic-over"]');
    assert.equal(await line.count(), over ? 1 : 0);
    if (over) {
      assert.match(flat(await line.textContent()), /^This clinic ended at \d\d:\d\d\. See how the day went$/);
      assert.equal(await page.textContent('[data-test="waiting-sub"]'), 'nobody');
      await line.locator('a').tap();
      await page.waitForSelector('.cl-summary');
      assert.match(await page.evaluate(() => location.hash), /^#\/clinics\/summary/);
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('the task board shows the open jobs before the guide, in reading order', async () => {
  const { context, page, errors } = await openPage(env, { ...phone, clock: '2026-11-10T14:00:00Z' });
  await setRole(page, 'support-supervisor');
  await go(page, '#/support/board');
  await page.waitForSelector('[data-test="guide"]');
  const jobsFirst = await page.evaluate(() => !!(document.querySelector('#sup-open-h').compareDocumentPosition(document.querySelector('[data-test="guide"]')) & Node.DOCUMENT_POSITION_FOLLOWING));
  assert.ok(jobsFirst);
  assert.ok((await page.locator('#sup-open-h').boundingBox()).y < 844, 'the open jobs start on the first screen');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Hands-on is said as "with staff" on the walk and in the Result\'s legend; the bar keeps its height on a small phone', async () => {
  const { context, page, errors } = await openPage(env, { ...phone, width: 360, height: 640, path: '#/process/walk', clock: '2026-12-08T14:20:00Z', department: 'outpatients' });
  await page.waitForSelector('[data-test="walk-before-ok"]'); await page.tap('[data-test="walk-before-ok"]');
  const main = '[data-test="walk-main"]';
  await page.waitForSelector(main); await page.tap(main);
  await page.waitForFunction(() => document.querySelector('[data-test="walk-state"]')?.textContent === 'Waiting');
  await page.clock.fastForward(3000); // past the pause that takes a double tap as one
  await page.tap(main);
  await page.waitForSelector('[data-test="walk-with-staff"]');
  assert.equal(await page.textContent('[data-test="walk-state"]'), 'Hands-on');
  assert.equal(await page.textContent('[data-test="walk-with-staff"]'), 'with staff');
  const grew = await page.evaluate(() => { const bar = document.querySelector('[data-test="walk-bar"]'); const a = bar.offsetHeight; document.querySelector('[data-test="walk-with-staff"]').style.display = 'none'; return a - bar.offsetHeight; });
  assert.ok(grew <= 2, `the bar grew ${grew} px`);
  assert.deepEqual(errors, []);
  await context.close();
  const two = await openPage(env, polyclinic);
  await go(two.page, '#/process/map-002');
  await two.page.waitForSelector('[data-test="bar-legend"]', { state: 'attached' });
  assert.match(flat(await two.page.textContent('[data-test="bar-legend"]')), /Hands-on: with staff/);
  await two.context.close();
});

test('Me has one line back to the public site, and both pages are there', async () => {
  const { context, page, errors } = await openPage(env, { ...phone, path: '#/me' });
  await page.waitForSelector('[data-test="me-about"]');
  assert.equal(flat(await page.textContent('[data-test="me-about"]')), 'About Ospeli: ospeli.com home, data and privacy');
  const links = await page.$$eval('[data-test="me-about"] a', (as) => as.map((a) => [a.getAttribute('href'), a.href, a.getBoundingClientRect().height]));
  assert.deepEqual(links.map((l) => l[0]), ['../', '../privacy/']);
  for (const [, url, tall] of links) { assert.equal((await context.request.get(url)).status(), 200, url); assert.ok(tall >= 44, `${url} ${tall} px`); }
  assert.deepEqual(errors, []);
  await context.close();
});
