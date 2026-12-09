// Pilot pack P20 (ospeli/ospeli#357): outpatient dispensing on Example Polyclinic. The pharmacy page
// at a site with no wards is the counter: Handed in, Handed over, the time between (median and 90th
// percentile, today and 7 days) and a short stock-out list with the item and the site. Both sites.
// The figures on screen are recomputed here from the stored log with the pure functions. Fixed
// clock; synthetic data only. OSPELI_SHOTS=<dir> saves screenshots at 360, 390 and 1280 px.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';
import { deriveScripts, scriptTurnaround } from '../../web/app/modules/pharmacy/logic.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-24T19:00:00Z'; // a Tuesday, 15:00 at the example site (UTC-4)
const SHOTS = process.env.OSPELI_SHOTS || null;
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);

async function openCounter(page) {
  await setRole(page, 'pharmacy-technician');
  await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'pharmacy-technician');
  await page.evaluate(() => { location.hash = '#/pharmacy'; });
  await page.waitForSelector('#main .mod-pharmacy[data-screen="counter"] [data-test="times"]');
}
const text = async (page, sel) => (await page.textContent(sel)).trim();

for (const [width, height] of [[390, 844], [360, 800], [1280, 800]]) {
  test(`done_when at ${width}px: the counter shows the median, the 90th percentile and the stock-out list (item + site), at both sites`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
    // A stock-out declared at the Riverside site, the way Stores and supplies declares one.
    const so = await cmd(page, 'ospeli_stock_out_start', { itemId: 'gauze-swabs', placeId: 'dept-riverside-physio', cause: 'Not delivered' }, 'storekeeper');
    await openCounter(page);
    const events = await page.evaluate(() => window.ospeli.core.events());
    const all = deriveScripts(events);
    const now = Date.parse(CLOCK);
    for (const [siteId, name] of [['site-central', 'Central site'], ['site-riverside', 'Riverside site']]) {
      await page.locator(`[data-test="site-pick"] [data-site="${siteId}"]`).click();
      await page.waitForFunction((n) => document.querySelector('#ph-in-h')?.textContent.includes(n), name);
      const want = scriptTurnaround(all, { siteId, since: new Date(now - 7 * 864e5).toISOString(), until: new Date(now + 1).toISOString() });
      assert.ok(want.n >= 10, `${siteId}: ${want.n} handed over in 7 days`);
      assert.equal(await text(page, '[data-test="n-week"]'), String(want.n), siteId);
      assert.equal(await text(page, '[data-test="median-week"]'), want.medianText, siteId);
      assert.equal(await text(page, '[data-test="p90-week"]'), want.p90Text, siteId);
      assert.match(want.p90Text, /^\d+ min$|^1 h/);
      assert.deepEqual(await page.$$eval('[data-test="times"] thead th', (xs) => xs.map((x) => x.textContent)), ['', 'Handed over', 'Median', '90th percentile']);
    }
    // The stock-out list: the item and the site.
    const row = page.locator(`[data-test="stock-outs"] [data-stock-out="${so.stockOutId}"]`);
    assert.equal(await row.locator('[data-test="item"]').innerText(), 'Gauze swabs');
    assert.equal(await row.locator('[data-test="site"]').innerText(), 'Riverside site');
    // The two taps at the Riverside counter.
    const before = await page.locator('[data-test="waiting"] li').count();
    await page.locator('[data-test="hand-in"]').click();
    await page.waitForFunction((b) => document.querySelectorAll('[data-test="waiting"] li').length === b + 1, before);
    const id = await page.evaluate(() => [...document.querySelectorAll('[data-test="waiting"] li')].at(-1).dataset.script);
    await page.locator(`[data-script="${id}"] [data-test="hand-over"]`).click();
    await page.waitForFunction((x) => !document.querySelector(`[data-script="${x}"]`), id);
    const saved = deriveScripts(await page.evaluate(() => window.ospeli.core.events())).get(id);
    assert.equal(saved.siteId, 'site-riverside');
    assert.ok(saved.handedOverAt);
    // Phone rules and no sideways scroll.
    if (width < 1000) {
      // Measured inside the page in one step: the counter redraws its whole box after a tap
      // (and again when the tap lock lifts), so a locator's box can come back null mid-redraw
      // under load (merger's whole-suite run on a9040c68). Same 44 px rule, and the button must exist.
      for (const sel of ['[data-test="hand-in"]', '[data-test="site-pick"] button']) {
        const hgt = await page.evaluate((s) => { const x = document.querySelector(s); return x && x.getClientRects().length ? x.getBoundingClientRect().height : null; }, sel);
        assert.ok(hgt != null, `${sel} is on the page`);
        assert.ok(hgt >= 44, `${sel} is ${hgt} px tall`);
      }
    }
    const small = await page.$$eval('.mod-pharmacy .ph-counter *', (xs) => xs.filter((x) => [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && x.getClientRects().length && parseFloat(getComputedStyle(x).fontSize) < 15).map((x) => x.textContent.slice(0, 40)));
    assert.deepEqual(small, [], 'every word is 15 px or more');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/dispensing-${width}.png`, fullPage: true });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
