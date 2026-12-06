// ospeli/ospeli#332 (item 6 of #323): on a phone the front page says the stage on its first screen.
// The page already does, in the tag beside the logo ("In development · pilots 2027"). This test pins
// it: at 360 by 780 and 390 by 844, nothing scrolled, the tag is shown, wholly on the first screen,
// 15 px or more, and says no more than the build supports (no date beyond "2027").
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const [width, height] of [[360, 780], [390, 844]]) {
  test(`phone ${width} by ${height}: the stage is said on the first screen (#332)`, async () => {
    const context = await env.browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    await page.goto(`${env.base}/`);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    const m = await page.evaluate(() => {
      const n = document.querySelector('header.top .tag');
      const r = n.getBoundingClientRect(); const st = getComputedStyle(n);
      return { shown: r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none', top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        size: parseFloat(st.fontSize), words: n.textContent.trim(), vh: innerHeight, vw: innerWidth, scrollY,
        pageScreens: document.documentElement.scrollHeight / innerHeight };
    });
    assert.equal(m.scrollY, 0);
    assert.ok(m.shown, 'the stage tag is shown');
    assert.match(m.words, /^In development\b/);
    assert.match(m.words, /\bpilots 2027$/, 'no date beyond "2027"');
    assert.ok(m.top >= 0 && m.bottom <= m.vh && m.left >= 0 && m.right <= m.vw, `the tag is wholly on the first screen (${Math.round(m.top)} to ${Math.round(m.bottom)} px of ${m.vh})`);
    assert.ok(m.size >= 14.95, `15 px or more (${m.size})`);
    assert.ok(m.pageScreens < 3, `the page is under 3 screens (${m.pageScreens.toFixed(2)})`);
    await context.close();
  });
}
