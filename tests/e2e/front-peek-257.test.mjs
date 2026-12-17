// ospeli/ospeli#257 (item 7 of #216): on a phone the front page's first screen must hint that there
// is more. At 360 by 780 and 390 by 844, nothing scrolled: the headline, the one filled button and
// the line under it are wholly on the first screen, and the top of the next part (the "Longest wait"
// chip or the visit bar) shows inside it; no sideways scroll. The words and their order stay as the
// founder approved them (28 Nov). Desktop keeps its first screen as it is (home-v2.test.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const [width, height] of [[360, 780], [390, 844]]) {
  test(`phone ${width} by ${height}: the first screen ends with the top of the visit bar's chip, not empty space (#257)`, async () => {
    const context = await env.browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${env.base}/`);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    const m = await page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      return {
        h1: box('h1'), btn: box('.act .btn'), note: box('.act .note'), chip: box('.visit .chip'), bar: box('.visit .bar'),
        vh: innerHeight, scrollY, wide: document.documentElement.scrollWidth > innerWidth,
        words: document.querySelector('.slide').innerText.replace(/\s+/g, ' ').trim(),
      };
    });
    assert.equal(m.scrollY, 0);
    for (const k of ['h1', 'btn', 'note']) { assert.ok(m[k].top >= 0, `${k} (${Math.round(m[k].top)} to ${Math.round(m[k].bottom)} px) is wholly on the first screen (${m.vh} px)`); assertFitsFirstScreen(m[k].bottom, m.vh, `${k} (${Math.round(m[k].top)} to ${Math.round(m[k].bottom)} px) is wholly on the first screen (${m.vh} px)`); }
    const next = Math.min(m.chip.top, m.bar.top);
    assert.ok(next < m.vh - 8, `the chip or the bar starts inside the first screen (at ${Math.round(next)} px of ${m.vh})`);
    assert.equal(m.wide, false, 'no sideways scroll');
    assert.match(m.words, /^Walk one patient visit with a phone, and see where the waiting is\. Try a walk → No sign-up\. Works offline\. Example data\. /);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
