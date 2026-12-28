// The public pages outside the app and the previews: home, Modules, a module page of each status, Data
// and privacy, and the two addresses that moved. Phone rules first (issues #14, #15, #42, #55, #66,
// #77, #137): no sideways scroll, taps 44 px, text 15 px or more, one short header, a plain footer,
// filled buttons that meet the contrast bar. (Until 25 Dec 2026 these ran on /overview.html.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

async function open(width, path) {
  const mobile = width < 641;
  const context = await env.browser.newContext({ viewport: { width, height: mobile ? 780 : 860 }, isMobile: mobile, hasTouch: mobile });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${env.base}${path}`);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  return { context, page, errors };
}

test('an agent can discover Ospeli from the public site (backlog A1, issue #18)', async () => {
  const { context, page, errors } = await open(1280, '/');
  const files = await page.evaluate(async () => {
    const out = {};
    for (const p of ['llms.txt', 'agents.md', 'robots.txt', 'sitemap.xml', 'app/api/README.md', 'app/api/commands.json']) {
      const r = await fetch(p); out[p] = { status: r.status, text: await r.text() };
    }
    return out;
  });
  for (const [p, r] of Object.entries(files)) assert.equal(r.status, 200, p);
  assert.match(files['llms.txt'].text, /^# Ospeli\n\n> .*healthcare operations platform/);
  assert.match(files['llms.txt'].text, /agents\.md/);
  assert.match(files['llms.txt'].text, /app\/api\/commands\.json/);
  assert.match(files['agents.md'].text, /off by default/);
  assert.match(files['agents.md'].text, /No clinical decisions/);
  assert.match(files['robots.txt'].text, /Allow: \/\n/);
  assert.match(files['robots.txt'].text, /Sitemap: https:\/\/ospeli\.com\/sitemap\.xml/);
  const ld = await page.evaluate(() => JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent));
  assert.equal(ld['@type'], 'SoftwareApplication');
  assert.equal(ld.potentialAction.target, 'https://ospeli.com/app/');
  assert.deepEqual(errors, []);
  await context.close();
});

const PAGES = ['/', '/start/', '/start/sheets/', '/404.html', '/areas/', '/areas/process-mapping/', '/areas/support-services/', '/areas/emergency-department-flow/', '/privacy/'];

// 195 px is a 390 px phone with the browser's text at 200%.
for (const width of [195, 320, 360, 390, 820, 1280]) {
  test(`${width} px: every public page fits, with 44 px taps and text of 15 px or more, everything open`, async () => {
    for (const path of PAGES) {
      const { context, page, errors } = await open(width, path);
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
      const m = await page.evaluate(() => {
        const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
        const words = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && /\w/.test(n.textContent));
        // A link inside a sentence is as tall as its line; every other link is a tap target.
        const inline = (a) => [...a.parentElement.childNodes].some((n) => n.nodeType === 3 && /\w/.test(n.textContent));
        // A sheet's table scrolls inside its own named box (.wide-table); the box itself must fit.
        return {
          wide: document.documentElement.scrollWidth - innerWidth,
          out: [...document.querySelectorAll('main *, header *, footer *')].filter((e) => shown(e) && !e.closest('svg, .wide-table > *') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => `${e.tagName}.${e.className}`).slice(0, 4),
          short: [...document.querySelectorAll('a:not(.skip), summary, button')].filter((e) => shown(e) && !inline(e) && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent.trim().slice(0, 40)),
          small: [...document.querySelectorAll('body *')].filter((e) => shown(e) && !e.closest('svg') && words(e) && parseFloat(getComputedStyle(e).fontSize) < 15).map((e) => e.textContent.trim().slice(0, 40)),
          head: document.querySelector('.site-head').getBoundingClientRect().height,
        };
      });
      assert.ok(m.wide <= 0, `${path} scrolls sideways by ${m.wide} px`);
      assert.deepEqual(m.out, [], `${path}: runs off the side`);
      assert.deepEqual(m.short, [], `${path}: short tap targets`);
      assert.deepEqual(m.small, [], `${path}: text under 15 px`);
      if (width >= 360) assert.ok(m.head <= 80, `${path}: the header is one row (${m.head} px)`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  });
}

test('every filled button and every status word meets the contrast bar (issue #66)', async () => {
  for (const path of PAGES) {
    const { context, page } = await open(390, path);
    const bad = await page.evaluate(() => {
      const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map(Number).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      return [...document.querySelectorAll('.btn, .st')].map((e) => { const s = getComputedStyle(e); return [e.textContent.trim(), ratio(s.color, s.backgroundColor)]; }).filter(([, r]) => r < 4.5);
    });
    assert.deepEqual(bad, [], path);
    await context.close();
  }
});

test('keyboard: the skip link comes first, the focus ring is 3 px, and the closed sections open with Enter', async () => {
  const { context, page } = await open(1280, '/areas/process-mapping/');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineWidth), '3px');
  const sum = page.locator('details.more > summary').first();
  await sum.focus(); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.querySelector('details.more').open), true);
  await context.close();
});

test('old addresses land where their part moved', async () => {
  for (const [from, to] of [['/overview.html', '/'], ['/overview.html#governance', '/privacy/'], ['/overview.html#modules', '/areas/'], ['/overview.html#playbooks', '/areas/'], ['/overview.html#roadmap', '/areas/#next'], ['/overview.html#pilot', '/#pilot'], ['/demo/', '/areas/']]) {
    const context = await env.browser.newContext();
    const page = await context.newPage();
    await page.goto(`${env.base}${from}`).catch(() => {}); // the redirect may cut the first load short
    await page.waitForURL(`${env.base}${to}`, { timeout: 10000 });
    await context.close();
  }
  // Without scripts the old overview still sends a visitor home.
  const context = await env.browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${env.base}/overview.html`).catch(() => {});
  await page.waitForURL(`${env.base}/`, { timeout: 10000 });
  await context.close();
});

test('the site stores nothing on the visitor\'s device outside the app', async () => {
  const { context, page } = await open(390, '/');
  for (const path of ['/areas/', '/privacy/']) await page.goto(`${env.base}${path}`);
  assert.deepEqual(await context.cookies(), []);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  await context.close();
});
