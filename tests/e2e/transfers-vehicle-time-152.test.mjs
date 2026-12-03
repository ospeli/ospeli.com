// Issue #152 (Expert panel, 20 Nov), transfers points 4 and 5, on screen: the coordinator's measures
// show "Time on the vehicle" (median and 90th percentile, how it is counted, no target) and one line
// that says the evidence for the module's shape is weak to moderate. Phone and desktop widths; 15 px
// text; no sideways scroll. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // 10:00 at the example site: the day shift
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const width of [360, 390, 1280]) {
  test(`#152: the coordinator sees time on the vehicle and the evidence line (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, clock: CLOCK, path: '#/transfers', touch: width < 500 });
    await setRole(page, 'transport-coordinator');
    await page.evaluate(() => { location.hash = '#/transfers/board'; });
    const tile = page.locator('[data-kpi="vehicle-time"]');
    await tile.waitFor();
    const text = await tile.textContent();
    assert.match(text, /Time on the vehicle/);
    assert.match(text, /Median of \d+ journeys; 90th percentile \d+ min/);
    assert.match(text, /departing from pickup to arriving at the destination/);
    assert.match(text, /Target: No target set: track the trend\./);
    assert.ok(Number(await tile.getAttribute('data-n')) > 10, 'thirty days of example journeys');
    const ev = page.locator('[data-test="trf-evidence"]');
    assert.match(await ev.textContent(), /^Evidence for the module's shape: weak to moderate\..*Hains 2011, PMID 21123188/);
    // The board redraws when its read comes back, so read the size from the line on the page now.
    const px = await (await page.waitForFunction(() => { const e = document.querySelector('[data-test="trf-evidence"]'); const v = e && e.isConnected ? parseFloat(getComputedStyle(e).fontSize) : NaN; return Number.isFinite(v) ? v : null; })).jsonValue();
    assert.ok(px >= 15, `evidence line is ${px}px`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
