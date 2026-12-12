// ospeli/ospeli#480: the public pages (overview, area pages, llms.txt) link straight to hospital
// pages of the app: app/#/beds, #/reporting, #/public-health and others. A new visit loads Example
// Polyclinic (#324), which has no wards or hospital measures, and on a first open by such a link the
// page was drawn before the example was marked: "No hospital is loaded on this device…" on the bed
// board and "Could not read the report. No site with that id. Sites here: site-central, …" on
// reporting. A first open by a link to a page the polyclinic does not use (registry.js
// NOT_AT_EXAMPLE) now loads Example General Hospital, so the page shows its own content.
// done_when (the issue's): a fresh profile at 390x844 opens app/#/beds and app/#/reporting and
// finds the page's own content on the first screen and no text matching "site-". Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const mainText = (page) => page.evaluate(() => document.querySelector('#main').innerText);
const settle = async (page, hash) => {
  await page.waitForFunction((x) => document.documentElement.dataset.route === x, hash);
  await page.waitForTimeout(500); // a page may read more after it is drawn
};

for (const [hash, own] of [
  ['#/beds', '#main [data-test="board-summary"], #main [data-test="ward-counts"], #main [data-test="bed-grid"]'],
  ['#/reporting', '#main [data-test="glance"], #main [data-test="flow-report"], #main [data-test="measure"]'],
]) {
  test(`390x844, fresh profile, first open by the public link app/${hash}: the page's own content, no "site-" id`, async () => {
    // example: null is the app's own choice, exactly as a visitor from the public pages gets it.
    const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, path: hash, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await settle(page, hash);
    const text = await mainText(page);
    assert.doesNotMatch(text, /No hospital is loaded/);
    assert.doesNotMatch(text, /Could not read|No site with that id|Something went wrong/);
    assert.doesNotMatch(text, /\bsite-[a-z]/, 'no internal site id on a page the public is sent to');
    assert.doesNotMatch(text, /does not use this page/, 'the page itself, not a dead end');
    assert.equal((await page.textContent('.hospital-name')).trim(), 'Example General Hospital');
    // Something of the page's own is on the first screen.
    const first = await page.locator(own).first();
    assert.ok(await first.count(), `the page's own content (${own})`);
    const box = await first.boundingBox();
    assert.ok(box && box.y < 844, `on the first screen (top ${box?.y})`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390x844, fresh profile, a plain first open still loads Example Polyclinic on the clinic queue (#324 unchanged)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics');
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic');
  assert.deepEqual(errors, []);
  await context.close();
});

test('390x844, fresh profile, a link to a page the polyclinic uses (app/#/engineering) keeps Example Polyclinic', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, path: '#/engineering', example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await settle(page, '#/engineering');
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic');
  assert.deepEqual(errors, []);
  await context.close();
});
