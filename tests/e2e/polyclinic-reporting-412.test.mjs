// ospeli/ospeli#412: on a fresh Example Polyclinic phone, the outpatient manager's Now listed
// "Performance reporting", and opening it said only "Could not read the report. No site with that
// id." Performance reporting is frozen (hospital measures only), so at the polyclinic it is taken off
// Now and the manager's own pages, and #/reporting says in words that the site does not use it.
// done_when: the test fails if "No site with that id" appears. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2027-01-12T14:00:00Z'; // Tuesday in pilot week 1, clinics running
const route = (page, h) => page.waitForFunction((x) => document.documentElement.dataset.route === x, h);
const drawn = (page) => page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
async function go(page, hash) {
  const n = await drawn(page);
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([x, was]) => document.documentElement.dataset.route === x && Number(document.documentElement.dataset.drawn || 0) > was, [hash, n]);
  await page.waitForTimeout(300); // a page may read more after it is drawn
}
const mainText = (page) => page.evaluate(() => document.querySelector('#main').innerText);

test('390x844, fresh Example Polyclinic phone, outpatient manager: Performance reporting is not on Now or Your pages, and #/reporting shows no "No site with that id"', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await route(page, '#/clinics');
  await go(page, '#/me');
  const n = await drawn(page);
  await page.selectOption('#role-select', 'outpatient-manager');
  await page.waitForFunction((was) => document.documentElement.dataset.role === 'outpatient-manager' && Number(document.documentElement.dataset.drawn || 0) > was, n);

  // Now: the manager's pages do not offer Performance reporting.
  await go(page, '#/home');
  await page.waitForSelector('#main [data-test="role-shortcuts"]');
  const nowPages = await page.locator('#main [data-test="role-shortcuts"] a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  assert.ok(nowPages.length >= 1, 'Now still offers the manager pages');
  assert.ok(!nowPages.includes('#/reporting'), `Now offers: ${nowPages}`);
  assert.doesNotMatch(await mainText(page), /Performance reporting/);

  // Journey: not among Your pages.
  await go(page, '#/journey');
  const mine = await page.locator('#main [data-test="journey-mine"] .j-chip').evaluateAll((as) => as.map((a) => a.dataset.module));
  assert.ok(mine.length >= 1);
  assert.ok(!mine.includes('reporting'), `Your pages: ${mine}`);

  // Opened anyway (an old link, All pages, Search): a plain notice, never the error.
  await go(page, '#/reporting');
  const text = await mainText(page);
  assert.doesNotMatch(text, /No site with that id/);
  assert.doesNotMatch(text, /Could not read the report|Something went wrong/);
  await page.waitForSelector('#main [data-test="not-at-site"]');
  assert.match(text, /Example Polyclinic does not use this page/);
  assert.deepEqual(errors, []);
  await context.close();
});
