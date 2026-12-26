// ospeli/ospeli#354 (main runs 47713921729 attempts 1 and 2, 6 Dec 2026): on the CI runner a bar's
// step numbers were left out on a layout that was not the final one (result-n7: numbers 3, 4 and 5 hidden
// though none touch). The row and the card were already their final size, so nothing placed them again.
// What else moves them: the numbers' own width, as when the page's font arrives after the first paint
// (a wider fallback font first). Now each number is watched too, and placed again when the fonts are in.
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
  test(`${width} px: a bar's numbers are placed again when the numbers change width and the row and card do not`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', width, height });
    await twoWalkMap(page);
    // A wide stand-in font for the first paint (as before Nunito has arrived).
    await page.evaluate(() => { const s = document.createElement('style'); s.id = 'wide-font'; s.textContent = '.rnum { letter-spacing: 40px; }'; document.head.append(s); });
    await page.goto(`${env.appUrl}#/process/map-001`);
    await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    await page.clock.runFor(100); await frames(page);
    const wide = await seen(page);
    assert.ok(wide.filter(Boolean).length < wide.length, `wide numbers: some are left out to start with: ${wide}`);
    const box = () => page.evaluate(() => { const r = document.querySelector('.rnums'); return [r.getBoundingClientRect().width, r.closest('.card').getBoundingClientRect().height]; });
    const before = await box();
    // The page's own font arrives: the numbers are their usual width again.
    await page.evaluate(() => document.getElementById('wide-font').remove());
    await page.clock.runFor(100); await frames(page);
    assert.deepEqual(await box(), before, 'the row and the card kept their size');
    const back = await seen(page);
    assert.ok(back.every(Boolean), `every number shows again: ${back}`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
