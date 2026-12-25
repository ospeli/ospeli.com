// Issues #118 and #315: the public list follows the build. Every module in the app is on the Modules
// list, in the group that is its status, and its page opens it in the app; a preview never does. (The
// overview page that listed them until 25 Dec 2026 is a redirect. The statuses come from
// scripts/build_areas.py; scripts/public_status.py checks them against MODULE-STATUS.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });
const EARLY = ['support', 'transfers', 'maternity', 'critical-care', 'community', 'public-health', 'reporting'];
const IN_APP = ['process', 'clinics', 'diagnostics', 'pharmacy', 'engineering', 'stores', 'facilities', 'feedback', 'beds'];

for (const width of [360, 390, 1280]) {
  test(`${width} px: sixteen modules open in the app, fourteen open a preview, each says its status in words`, async () => {
    const phone = width < 641;
    const context = await env.browser.newContext({ viewport: { width, height: 800 }, hasTouch: phone, isMobile: phone });
    const page = await context.newPage();
    await page.goto(`${env.base}/areas/`);
    const groups = await page.$$eval('.group', (els) => els.map((g) => ({
      word: g.dataset.status, title: g.querySelector('h2').innerText,
      links: [...g.querySelectorAll('.mods a')].map((a) => ({ href: a.getAttribute('href'), h: a.getBoundingClientRect().height })),
    })));
    assert.deepEqual(groups.map((g) => g.title), ['In the app', 'In the app, early version', 'Preview, not built yet']);
    assert.ok(groups.every((g) => g.links.every((l) => l.h >= 44)));
    const opens = {};
    for (const g of groups) {
      opens[g.word] = [];
      for (const l of g.links) {
        await page.goto(`${env.base}/areas/${l.href}`, { waitUntil: 'domcontentloaded' });
        assert.equal(await page.locator('.mod-top .st').innerText(), g.word, l.href);
        opens[g.word].push(await page.locator('a.btn').getAttribute('href'));
      }
    }
    const app = (rs) => rs.map((r) => `../../app/#/${r}`).sort();
    assert.deepEqual([...opens['In the app']].sort(), app(IN_APP));
    assert.deepEqual([...opens['Early version']].sort(), app(EARLY));
    assert.equal(opens.Preview.length, 14);
    assert.ok(opens.Preview.every((h) => h.startsWith('../../demo/')));
    await context.close();
  });
}

test('issue #88: "Open it in the app" really opens the module', async () => {
  const context = await env.browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(`${env.base}/areas/beds-and-patient-flow/`);
  await page.locator('a.btn', { hasText: 'Open it in the app' }).tap();
  await page.waitForSelector('html[data-ready="true"]');
  assert.match(page.url(), /\/app\/#\/beds/);
  await page.waitForFunction(() => /Ward A1/.test(document.body.innerText));
  await context.close();
});
