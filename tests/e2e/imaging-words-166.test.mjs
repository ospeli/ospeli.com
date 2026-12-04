// #166 (Navigation v2: Now and Me still speak ward and laboratory words to an imaging department).
// A person whose department is Imaging sees the department's own words on Now and Me: the
// Diagnostics card says what the page does for imaging (scanners down and back; the imaging list
// is planned), and "On this device" counts the department's scanners, not wards and beds. The
// words come from the department's entry in modules/departments.js, not from the page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T10:00:00Z';
const OTHER_WORDS = /laborator|\blab\b|\bwards?\b|\bbeds?\b/i;
// The page's own words: the role list under Me names every role (Laboratory reception, Ward nurse),
// which is the list, not the page speaking, so it is left out.
const pageWords = (page) => page.locator('#main').evaluate((m) => {
  const c = m.cloneNode(true);
  c.querySelectorAll('select').forEach((s) => s.remove());
  document.body.appendChild(c);
  const t = c.innerText;
  c.remove();
  return t;
});
const go = async (page, hash, sel) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForFunction((h) => document.documentElement.dataset.route === h, hash); await page.waitForSelector(sel); };

for (const [width, height, touch] of [[390, 844, true], [1280, 860, false]]) {
  for (const role of ['radiographer', 'diagnostics-manager']) {
    test(`${width} px, Imaging as ${role}: Now and Me use imaging words, not ward or laboratory words`, async () => {
      const { page, context, errors } = await openPage(env, { width, height, touch, department: 'imaging', clock: CLOCK });
      await setRole(page, role);
      await go(page, '#/home', '[data-test="role-shortcuts"]');
      await page.waitForSelector('#dev-h');
      const now = await pageWords(page);
      assert.doesNotMatch(now, OTHER_WORDS, `Now speaks another department's words:\n${now}`);
      const dx = page.locator('[data-test="role-shortcuts"] a[href="#/diagnostics"] .meta');
      assert.match(await dx.textContent(), /scanner/i, 'the Diagnostics card says what it does for imaging');
      assert.match(await dx.textContent(), /imaging list .*planned/i, 'and that the imaging list is planned');
      const stats = await page.locator('#dev-h + .stats .stat').evaluateAll((els) => els.map((e) => [e.querySelector('span').textContent, e.querySelector('b').textContent]));
      assert.deepEqual(stats.map(([l]) => l), ['Scanners', 'Events logged', 'Audit entries']);
      assert.equal(stats[0][1], '1', 'the example hospital has one X-ray room in Imaging');

      await go(page, '#/me', '#role-select');
      const me = await pageWords(page);
      assert.match(me, /Department: Imaging/);
      assert.doesNotMatch(me, OTHER_WORDS, `Me speaks another department's words:\n${me}`);
      const groups = await page.locator('#role-select optgroup').evaluateAll((els) => els.map((e) => e.label));
      assert.equal(groups[0], 'Imaging', 'the imaging roles are listed first');

      const sideways = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.equal(sideways, false, 'no sideways scroll');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}

test('1280 px: the wards and laboratory keep their own words on Now', async () => {
  for (const [dept, card] of [['wards', null], ['laboratory', /laboratory request/]]) {
    const { page, context, errors } = await openPage(env, { width: 1280, department: dept, clock: CLOCK });
    await go(page, '#/home', '[data-test="role-shortcuts"]');
    await page.waitForSelector('#dev-h');
    const stats = await page.locator('#dev-h + .stats .stat span').allTextContents();
    assert.deepEqual(stats, ['Wards', 'Beds', 'Events logged', 'Audit entries'], dept);
    if (card) assert.match(await page.locator('[data-test="role-shortcuts"] a[href="#/diagnostics"] .meta').textContent(), card);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
