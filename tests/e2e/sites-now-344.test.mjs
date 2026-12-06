// Pilot pack P14 (ospeli/ospeli#344): "Both sites now" on Now. Example Polyclinic (two outpatient
// sites) on a phone: each site has a state line from Clinics and "last heard N min ago" from the
// newest event recorded for it. With the clock moved to 30 min after a site's newest event, that site
// shows "last heard 30 min ago" and is called quiet in plain words. Fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-24T15:00:00Z'; // a Tuesday, 11:00 at the example site (UTC-4)
const SHOTS = process.env.OSPELI_SHOTS || null;

async function openNow(page) {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
  await page.waitForSelector('#main [data-test="sites-now"] [data-site]', { timeout: 20000 });
}

for (const [width, height] of [[390, 844], [360, 800], [1280, 800]]) {
  test(`done_when at ${width}px: a site with no events for 30 min shows "last heard 30 min ago" and is called quiet`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
    await openNow(page);
    const rows = await page.$$eval('#main [data-test="sites-now"] [data-site]', (xs) => xs.map((x) => x.dataset.site));
    assert.deepEqual(rows, ['site-central', 'site-riverside'], 'both sites, in order');
    assert.equal((await page.textContent('#main [data-test="sites-now"] h2')).trim(), 'Both sites now');
    for (const id of rows) {
      const state = await page.textContent(`#main [data-site="${id}"] [data-test="site-state"]`);
      assert.match(state, /waiting to be seen|No one waiting|No clinic today/, state);
      assert.match(await page.textContent(`#main [data-site="${id}"] [data-test="site-heard"]`), /^last heard /);
    }
    // The newest event recorded for each site; the clock is then held 30 min after the newer one.
    const newest = await page.evaluate(async () => {
      const { lastHeardBySite } = await import('./modules/sites-now.js');
      const core = window.ospeli.core;
      const last = lastHeardBySite(await core.listEntities(), await core.events());
      return Object.fromEntries(last);
    });
    const [siteId, at] = Object.entries(newest).sort((a, b) => a[1].localeCompare(b[1])).at(-1);
    await page.clock.setFixedTime(new Date(Date.parse(at) + 30 * 60000));
    await openNow(page);
    const row = `#main [data-site="${siteId}"]`;
    assert.equal((await page.textContent(`${row} [data-test="site-heard"]`)).trim(), 'last heard 30 min ago');
    assert.equal((await page.textContent(`${row} [data-test="site-quiet"]`)).trim(), 'Quiet: nothing recorded here for 30 min or more.');
    assert.equal(await page.locator(`${row} [data-test="site-quiet"]`).isVisible(), true);
    // Not linked to a site server: no phones list.
    assert.equal(await page.locator('#main [data-test="phones-quiet"]').count(), 0);
    // Plain reading sizes; no sideways scroll.
    const small = await page.$$eval('#main [data-test="sites-now"] *', (xs) => xs.filter((x) => x.childNodes.length && [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(x).fontSize) < 15).map((x) => x.textContent.slice(0, 40)));
    assert.deepEqual(small, [], 'every word on the card is 15 px or more');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) {
      await page.locator('#main [data-test="sites-now"]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/p14-${width}.png` });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
