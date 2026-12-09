// ospeli/ospeli#374: for the outpatient manager at Example Polyclinic, "Both sites now" (pilot pack
// P14) was about 1,300 px down Now, under the strip, the needs list, the walks, the pages and the key
// numbers. done_when: at 390x844 the card starts within the first 844 px of Now, without pushing the
// role's first job (the flow strip and "Needs you") off the first screen. Fixed clock;
// synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-24T15:00:00Z'; // a Tuesday, 11:00 at the example site (UTC-4)
const SHOTS = process.env.OSPELI_SHOTS || null;

for (const [width, height] of [[390, 844], [360, 800], [1280, 800]]) {
  test(`done_when at ${width}x${height}: "Both sites now" starts on the outpatient manager's first screen of Now`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(page, 'outpatient-manager');
    await page.evaluate(() => { location.hash = '#/home'; });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
    await page.waitForSelector('#main [data-test="sites-now"] [data-site]', { timeout: 20000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const top = await page.$eval('#main [data-test="sites-now"]', (x) => x.getBoundingClientRect().top + window.scrollY);
    assert.ok(top < height, `"Both sites now" starts at ${Math.round(top)} px; it must start within the first ${height} px`);
    // It does not push the role's first job off the first screen: the manager's first job is "Now: the
    // clinic flow and what needs you" (departments.js POLYCLINIC_MANAGER), so the flow strip and the
    // "Needs you" list both come before it and both are in full view above the bottom bar.
    const strip = await page.$eval('#main [data-test="now-flow"]', (x) => x.getBoundingClientRect().top + window.scrollY);
    assert.ok(strip < top, 'the flow strip comes before "Both sites now"');
    const needs = await page.$eval('#main [data-test="now-needs"]', (x) => { const r = x.getBoundingClientRect(); return { top: r.top + window.scrollY, bottom: r.bottom + window.scrollY }; });
    assert.ok(needs.top < top, `"Needs you" (${Math.round(needs.top)} px) comes before "Both sites now" (${Math.round(top)} px)`);
    const navTop = await page.evaluate(() => { const n = document.querySelector('.dock'); const r = n && getComputedStyle(n).position === 'fixed' ? n.getBoundingClientRect() : null; return r && r.width ? r.top : window.innerHeight; });
    assert.ok(needs.bottom <= navTop, `"Needs you" ends at ${Math.round(needs.bottom)} px; it must be in full view above ${Math.round(navTop)} px`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/374-${width}.png` });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
