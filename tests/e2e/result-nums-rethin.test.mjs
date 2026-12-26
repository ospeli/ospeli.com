// Main run 47665119752 (6 Dec 2026, pilot batch 3a): on the CI runner, walk 1's bar showed only the
// longest wait's number at 360 and 390 px ("1" to "4" and "6" left out), green on every local machine.
// That is what the numbers look like when they were placed while their row was still at its 3 px
// minimum width: all in one spot, so all but the longest one "touch". The numbers were only placed
// again when the whole card changed size, and a bar row can change width without the card changing.
// Now each row of numbers is placed again whenever its own width changes.
// Synthetic imaging visit (result-seed.mjs); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { twoWalkMap } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const seen = (page) => page.evaluate(() => [...document.querySelector('.rnums').children].map((n) => n.checkVisibility()));
const frames = (page) => page.evaluate(() => new Promise((r) => { let n = 0; const tick = () => (++n > 3 ? r() : setTimeout(tick, 16)); tick(); }));

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} px: a bar's numbers are placed again when their row changes width and the card does not`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', width, height });
    await twoWalkMap(page);
    await page.goto(`${env.appUrl}#/process/map-001`);
    await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    const at = await seen(page);
    assert.ok(at.every(Boolean), `walk 1 shows every number to start with: ${at}`);
    const card = await page.evaluate(() => document.querySelector('.rnums').closest('.card').getBoundingClientRect().height);
    // The row at its 3 px minimum (as a row whose width is not yet worked out): only the longest wait's number fits.
    await page.evaluate(() => { const r = document.querySelector('.rnums'); r.dataset.keep = r.style.width; r.style.width = '0%'; });
    await page.clock.runFor(100); await frames(page);
    const narrow = await seen(page);
    assert.equal(narrow.filter(Boolean).length, 1, `a 3 px row keeps one number: ${narrow}`);
    // Back to its width: every number shows again, though the card never changed size.
    await page.evaluate(() => { const r = document.querySelector('.rnums'); r.style.width = r.dataset.keep; });
    await page.clock.runFor(100); await frames(page);
    assert.equal(await page.evaluate(() => document.querySelector('.rnums').closest('.card').getBoundingClientRect().height), card, 'the card kept its size');
    const back = await seen(page);
    assert.ok(back.every(Boolean), `every number shows again: ${back}`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
