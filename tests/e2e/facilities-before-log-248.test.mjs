// ospeli/ospeli#248 item 2 (Critic, 4 Dec): on the Critic's clock the on-load measure read 3 of 4
// with the one miss a 4-week block that began 23 days before the first check in the log. Now that
// block is left out, the card says so in one line, and every block the log covers is done.
// The facilities manager's Measures at 360, 390 and 1280 px. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T09:40:00Z';

for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  test(`#248 at ${width} px: the on-load card leaves out the block that began before the log and says so`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 900, clock: CLOCK, path: '#/facilities' });
    await setRole(page, 'facilities-manager');
    await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'facilities-manager');
    await page.evaluate(() => { const x = document.querySelector('.fac'); if (x) x.dataset.stale = 'true'; location.hash = '#/today'; setTimeout(() => { location.hash = '#/facilities'; }, 0); });
    await page.waitForFunction(() => { const x = document.querySelector('.fac'); return x && !x.dataset.stale && x.dataset.role === 'facilities-manager' && x.querySelector('[data-kpi="generator-load-test-compliance"]'); });
    const card = page.locator('[data-kpi="generator-load-test-compliance"]');
    const [num, den] = (await card.getAttribute('data-n')).split('/').map(Number);
    assert.equal(num, den, `every on-load block the log covers was done (${num} of ${den})`);
    assert.doesNotMatch(await card.innerText(), /Missed:/, 'no miss from before the log');
    const line = card.locator('[data-test="before-log"]');
    assert.match(await line.textContent(), /^Not counted: 1 4-week period with no test that began before this device's log, so only part of it was watched\.$/);
    const look = await line.evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), over: document.documentElement.scrollWidth - innerWidth }));
    assert.ok(look.size >= 15, `15 px text (${look.size})`);
    assert.ok(look.over <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
