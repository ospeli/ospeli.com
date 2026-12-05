// ospeli/ospeli#185 point 6 (Expert panel, 25 Nov 2026): a step ended with the walk ribbon's button on
// another page is marked so in the record (endedFrom "ribbon"); a step ended on the walk screen is not.
// Checked at 360, 390 and 1280 px. Synthetic hospital; the page's clock is moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const route = (page, h) => page.waitForFunction((x) => document.documentElement.dataset.route === x, h);
const go = async (page, h) => { await page.evaluate((x) => { location.hash = x; }, h); await route(page, h); };
const storedSteps = (page) => page.evaluate(async () => ((await window.ospeli.core.getMeta('process-walks'))?.walks || [])[0].steps);

for (const [width, height, touch] of [[360, 640, true], [390, 844, true], [1280, 800, false]]) {
  test(`${width}px: a step ended from the ribbon is recorded as ended from the ribbon; one ended on the walk screen is not`, async () => {
    const { page, context, errors } = await openPage(env, { width, height, touch, department: 'imaging', clock: '2026-11-17T09:00:00Z' });
    const press = (sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
    await go(page, '#/process');
    await page.waitForSelector('[data-test="walk-start"]');
    await press('[data-test="walk-start"]'); await press('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    await page.clock.fastForward(60000);
    await press('[data-test="walk-main"]'); // Arrived, a one-tap moment, on the walk screen
    await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Registered starts');
    await press('[data-test="walk-leave"]');
    await route(page, '#/home');
    await page.waitForFunction(() => { const r = document.querySelector('#walk-ribbon'); return r && !r.hidden; });
    await page.clock.fastForward(30000);
    await press('[data-test="ribbon-act"]'); // Registered starts
    await page.waitForFunction(() => document.querySelector('[data-test="ribbon-words"]')?.textContent === 'Hands-on: Registered');
    await page.clock.fastForward(45000);
    assert.equal((await page.textContent('[data-test="ribbon-act"]')).trim(), 'Registered done');
    await press('[data-test="ribbon-act"]');
    await page.waitForFunction(() => document.querySelector('[data-test="ribbon-words"]')?.textContent === 'Waiting');
    let steps = await storedSteps(page);
    assert.deepEqual(steps.map((s) => [s.name, s.endedFrom ?? null]), [['Arrived', null], ['Registered', 'ribbon']]);
    // The next step, started and ended on the walk screen, has no mark.
    await press('[data-test="ribbon-open"]');
    await route(page, '#/process/walk');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    await page.clock.fastForward(20000);
    await press('[data-test="walk-main"]');
    await page.waitForSelector('[data-test="walk"][data-state="step"]');
    await page.clock.fastForward(20000);
    await press('[data-test="walk-main"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    steps = await storedSteps(page);
    assert.equal(steps.length, 3);
    assert.equal(steps[2].endedFrom, undefined, 'ended on the walk screen');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
