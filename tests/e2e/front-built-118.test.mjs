// Issue #118: the front page lists what the app has. Six modules are in the app, so the front page
// shows six Built rows on a desktop, each opening the app; on a phone the three newer ones sit in
// the closed list with a "Built" tag and open the app; nothing in the app is tagged Preview.
// Website v2 (25 Nov 2026): the old front page, with these sections, moved whole to /overview.html;
// the homepage itself is checked in home-v2.test.mjs. The assertions below are unchanged.
// Count corrected 4 Dec 2026: thirteen Built rows on a desktop (was six in the title; eleven in ROUTES
// before maternity, cad6e7b, and critical care, a80af84, each added a Built row that day).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });
const ROUTES = ['app/#/beds', 'app/#/engineering', 'app/#/process', 'app/#/stores', 'app/#/support', 'app/#/feedback', 'app/#/facilities', 'app/#/transfers', 'app/#/clinics', 'app/#/diagnostics', 'app/#/pharmacy', 'app/#/maternity', 'app/#/critical-care', 'app/#/community', 'app/#/public-health', 'app/#/reporting', 'app/#/ed'];
// Issue #315 (4 Dec): a module in the app without a "built" verdict in MODULE-STATUS is tagged
// "In review", not "Built" (scripts/build_areas.py IN_REVIEW). The rest are tagged Built.
// Public health operations (ospeli/ospeli#270) joined on 5 Dec, in review.
// Performance reporting (ospeli/ospeli#262) joined on 5 Dec, in review.
// The emergency department board (A2, ospeli/ospeli#266) joined on 5 Dec, in review: seventeen rows.
const IN_REVIEW = ['app/#/support', 'app/#/feedback', 'app/#/facilities', 'app/#/transfers', 'app/#/maternity', 'app/#/critical-care', 'app/#/community', 'app/#/public-health', 'app/#/reporting', 'app/#/ed'];
const tagOf = (r) => (IN_REVIEW.includes(r) ? 'In review' : 'Built');

test('desktop 1280 px: seventeen rows in the app, each opening its module and tagged Built or In review as MODULE-STATUS says; none tagged Preview', async () => {
  const context = await env.browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  await page.goto(`${env.base}/overview.html`);
  const rows = await page.$$eval('#modules .mod', (els) => els.map((m) => ({ tag: m.querySelector('.st')?.textContent.trim(), href: m.querySelector('a')?.getAttribute('href'), visible: !!m.getClientRects().length })));
  const built = rows.filter((r) => r.tag === 'Built' || r.tag === 'In review');
  assert.deepEqual(built.map((r) => r.href).sort(), [...ROUTES].sort());
  for (const r of built) assert.equal(r.tag, tagOf(r.href), `${r.href} is tagged ${r.tag}`);
  assert.ok(built.every((r) => r.visible));
  assert.ok(rows.filter((r) => r.tag === 'Preview').every((r) => !r.href.startsWith('app/')));
  await context.close();
});

for (const width of [360, 390]) {
  test(`phone ${width} px: the closed list names the newer modules as Built or In review and opens the app`, async () => {
    const context = await env.browser.newContext({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.goto(`${env.base}/overview.html`);
    await page.locator('.pv-wrap > summary').tap();
    const links = await page.$$eval('.pv-list a', (els) => els.map((a) => ({ href: a.getAttribute('href'), tag: getComputedStyle(a, '::after').content, h: a.getBoundingClientRect().height })));
    for (const r of ['app/#/stores', 'app/#/support', 'app/#/feedback', 'app/#/facilities', 'app/#/transfers', 'app/#/clinics', 'app/#/diagnostics', 'app/#/pharmacy', 'app/#/maternity', 'app/#/critical-care', 'app/#/community', 'app/#/public-health', 'app/#/reporting', 'app/#/ed']) {
      const l = links.find((x) => x.href === r);
      assert.ok(l, `${r} is in the list`);
      assert.equal(l.tag, `"${tagOf(r)}"`);
      assert.ok(l.h >= 44, `${r} is ${l.h} px tall`);
    }
    assert.ok(links.filter((l) => l.tag === '"Preview"').every((l) => l.href.startsWith('demo/')));
    await context.close();
  });
}
