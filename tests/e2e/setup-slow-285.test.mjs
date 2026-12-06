// Outside review 4 Dec (ospeli/ospeli#285, points 1 and 2): on a slow phone the first open makes
// the example hospital on the device. If that takes more than 15 seconds, the "Still loading"
// line (boot.js) took the place of "Setting up…" and said to check the connection, with Try again.
// Setting up needs no connection (the app's code is already in by then), and Try again reloads,
// which starts the setup again from the beginning. While the hospital is being set up, the line
// must say it is still setting up on this device, that it needs no connection, and offer no
// reload; the app then opens as usual. The 15-second wait is called at once here, mid-setup.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const width of [360, 1280]) {
  test(`${width} px: a first-open setup that takes over 15 seconds says it is still setting up, never to check the connection, and offers no reload (#285)`, async () => {
    const context = await env.browser.newContext({ viewport: { width, height: width < 900 ? 640 : 860 }, ...(width < 900 ? { hasTouch: true, isMobile: true } : {}) });
    await context.addInitScript(() => {
      window.__OSPELI_TEST__ = true;
      const orig = window.setTimeout;
      window.setTimeout = function (fn, ms, ...rest) {
        if (ms === 15000 && !window.__slow) { window.__slow = fn; return 0; }
        return orig.call(this, fn, ms, ...rest);
      };
      new MutationObserver(() => {
        const p = document.querySelector('#main .loading');
        if (!window.__fired && window.__slow && p && /^Setting up/.test(p.textContent)) {
          window.__fired = true;
          window.__slow();
          const q = document.querySelector('#main > p, #main > .card');
          window.__seen = q ? { text: q.textContent, buttons: q.querySelectorAll('button').length, role: q.getAttribute('role') } : null;
        }
      }).observe(document, { childList: true, subtree: true });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(env.appUrl);
    await page.waitForSelector('html[data-ready="true"]');
    const seen = await page.evaluate(() => window.__seen);
    assert.ok(seen, 'the 15-second line was called while setting up');
    assert.doesNotMatch(seen.text, /connection\. Check|check the connection|did not open/i, `said: "${seen.text}"`);
    assert.match(seen.text, /^Still setting up Example General Hospital \(synthetic data\) on this device\. This needs no connection\. Keep this page open\.$/);
    assert.equal(seen.buttons, 0, 'no Try again: a reload would start the setup again');
    assert.equal(seen.role, 'status');
    assert.equal(await page.locator('[data-test="load-failed"], [data-test="setup-slow"]').count(), 0, 'the app opened in its place');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
