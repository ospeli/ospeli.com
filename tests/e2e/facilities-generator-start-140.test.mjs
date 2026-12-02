// ospeli/ospeli#140, part 1 (Critic, 1 Dec): on the example hospital at 05:40 on 1 Dec, "Generator
// tests carried out on time, last 30 days" reads 7 of 8 (88%), not 7 of 10, lists no week from
// before the log began as missed, and says it counts from the first check in this device's log.
// At 360, 390 and 1280 px; 15 px text or more, no sideways scroll, no console error. Fictional data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-01T09:40:00Z';

for (const width of [360, 390, 1280]) {
  test(`#140: the generator measure starts at the first check in the log at ${width} px`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/facilities' });
    await setRole(page, 'facilities-manager');
    await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'facilities-manager');
    await page.evaluate(() => { if (location.hash !== '#/facilities') location.hash = '#/facilities'; });
    await page.waitForFunction(() => document.querySelector('.fac')?.dataset.role === 'facilities-manager' && document.querySelector('[data-kpi="generator-test-compliance"]'));
    const card = page.locator('[data-kpi="generator-test-compliance"]');
    assert.equal(await card.getAttribute('data-n'), '7/8');
    const text = await card.textContent();
    assert.ok(text.includes('7 of 8 tests done by their due date.'), text);
    assert.ok(!text.includes('Sun 1 Nov'), `no week to Sun 1 Nov is listed as missed: ${text}`);
    const line = card.locator('[data-test="gen-window"]');
    assert.equal(await line.textContent(), "Counted from Mon 2 Nov, the first check in this device's log.");
    assert.ok(parseFloat(await line.evaluate((e) => getComputedStyle(e).fontSize)) >= 15, 'text 15 px or more');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
