// Issue #36 item 2: the footer privacy note is shown at phone and desktop widths, is at least 15px,
// and is true: loading the page asks no other site for anything.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const width of [360, 390, 1280]) {
  for (const path of ['/', '/overview.html', '/areas/', '/areas/process-mapping/']) {
    test(`#36: ${path} at ${width}px shows the privacy note and loads nothing from other sites`, async () => {
      const mobile = width < 641;
      const context = await env.browser.newContext({ viewport: { width, height: 800 }, isMobile: mobile, hasTouch: mobile });
      const offsite = [];
      context.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.hostname !== '127.0.0.1') offsite.push(r.url()); });
      const page = await context.newPage();
      await page.goto(`${env.base}${path}`);
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const note = await page.evaluate(() => {
        const el = document.querySelector('footer .privacy, .foot .privacy');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { text: el.innerText.trim(), size: parseFloat(getComputedStyle(el).fontSize), shown: r.width > 0 && r.height > 0, right: r.right };
      });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await context.close();
      assert.ok(note, 'privacy note found');
      assert.equal(note.text, 'Privacy: this page loads nothing from other sites, not even fonts.');
      assert.ok(note.shown, 'note is visible');
      assert.ok(note.size >= 15, `note text ${note.size}px`);
      assert.ok(note.right <= width, 'note fits the width');
      assert.ok(overflow <= 0, `no sideways scroll (${overflow}px)`);
      assert.deepEqual(offsite, []);
    });
  }
}
