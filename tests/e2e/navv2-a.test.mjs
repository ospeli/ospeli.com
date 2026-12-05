// Navigation-v2 conformance for three module pages: Patient feedback, Cleaning and transport, and
// Stores and supplies (ospeli/ospeli docs/design/navigation-v2.md; design swarm of 4 Dec 2026).
// Every screen each page has, as the role that uses it, is checked for:
//   1. the template: the shell (department chip, dock) and the page in order: head (eyebrow, h1),
//      then the row of screens (when there is one), then the screen's own content;
//   2. no hard-coded colour in the page's own CSS or JS: brand kit v3.1 colours come from the shell's tokens;
//   3. axe-core clean (WCAG 2.1 A and AA, any impact) at 360, 390 and 1280 px, with the phone set to
//      light and to dark (the app stays light, issue #159: dark must not break it either);
//   4. on a phone (360 and 390 px), every control is a 44 px target and all text is 15 px or more;
//   5. on the first screen (360x740, 390x844), the heading, the row of screens and the screen's main
//      thing sit clear of the floating dock and its raised Walk button, and nothing covers them.
// axe-core is installed with `npm ci` (package.json); without it the axe test skips and says so.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* skipped below */ }
const NO_AXE = axeSource ? false : 'axe-core is not installed: run npm ci';

const CLOCK = '2026-11-17T09:00:00Z';
const MODS = ['feedback', 'support', 'stores'];
// [role, route, the screen's main thing on its first screen]
const PAGES = [
  ['receptionist', '#/feedback/quick', '[data-test="hand-over"]'],
  ['patient-liaison', '#/feedback/queue', '.fb-row .fb-row-top'],
  ['patient-liaison', 'record', '.fb-record h2'], // the first record in the queue
  ['quality-lead', '#/feedback/themes', '[data-test="fb-month"]'],
  ['porter', '#/support/jobs', '[data-test="main-action"]'],
  ['ward-nurse', '#/support/ask', '[data-test="ask-send"]'],
  ['ward-nurse', '#/support/board', '.stat'],
  ['ward-nurse', '#/support/audit', 'h2'],
  ['ward-nurse', '#/support/linen', '[data-test="linen-area"]'],
  ['ward-nurse', '#/stores/count', '[data-test="count-ward"]'],
  ['ward-nurse', '#/stores/outs', 'h2'],
  ['storekeeper', '#/stores/requests', '[data-test="first-request"] [data-cmd="ospeli_stock_issue"]'],
  ['storekeeper', '#/stores/receive', '[data-test="receive-save"]'],
  ['storekeeper', '#/stores/orders', 'summary'],
  ['supply-manager', '#/stores/manage', '[data-test="stats"]'],
];

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

async function go(page, role, route) {
  await setRole(page, role);
  if (route === 'record') {
    await page.evaluate(() => { location.hash = '#/feedback/queue'; });
    await page.waitForSelector('#main a[data-record]');
    route = await page.getAttribute('#main a[data-record]', 'href');
  }
  await page.evaluate((h) => { location.hash = h; }, route);
  await page.waitForFunction((h) => document.documentElement.dataset.route === h, route);
  await page.waitForSelector('#main .page-head h1');
  await page.waitForTimeout(350); // a screen that draws its lists after its frame
  await page.evaluate(() => window.scrollTo(0, 0));
  return route;
}

// ---------------------------------------------------------------- 2. no hard-coded colours
test('2. the three pages\' own CSS and JS hold no hard-coded colour (brand kit v3.1 tokens only)', () => {
  const found = [];
  for (const m of MODS) {
    const dir = new URL(`../../web/app/modules/${m}/`, import.meta.url);
    for (const f of readdirSync(dir).filter((x) => /\.(css|js)$/.test(x))) {
      const src = readFileSync(new URL(f, dir), 'utf8');
      const code = f.endsWith('.css') ? src.replace(/\/\*[\s\S]*?\*\//g, '') : src.replace(/(^|\s)\/\/\s.*$/gm, '$1').replace(/\/\*[\s\S]*?\*\//g, '');
      code.split('\n').forEach((line, i) => {
        const hits = [
          ...(line.match(/#[0-9a-f]{3}(?:[0-9a-f]{3})?(?:[0-9a-f]{2})?(?![\w-])/gi) || []),
          ...(line.match(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/gi) || []),
          ...(f.endsWith('.css') ? line.match(/:\s*[^;{}]*\b(?:white|black|gr[ae]y|red|green|blue|silver)\b/gi) || [] : []),
        ];
        for (const hit of hits) found.push(`${m}/${f}:${i + 1} ${hit.trim()}`);
      });
    }
  }
  assert.deepEqual(found, [], `${found.length} hard-coded colour(s)`);
});

// ---------------------------------------------------------------- 1 and 3. template and axe
for (const width of [360, 390, 1280]) {
  test(`1 and 3. ${width} px: each screen follows the navigation-v2 template and axe finds nothing, light and dark`, { skip: NO_AXE, timeout: 300000 }, async () => {
    const phone = width < 900;
    const { page, context, errors } = await openPage(env, { width, height: phone ? 780 : 860, touch: phone, clock: CLOCK });
    const faults = [];
    for (const [role, route] of PAGES) {
      const r = await go(page, role, route);
      const shape = await page.evaluate(() => {
        const head = document.querySelector('#main .page-head');
        const wrap = head?.parentElement;
        const kids = wrap ? [...wrap.children].filter((n) => n.checkVisibility()) : [];
        const tabs = wrap?.querySelector(':scope > nav[class*="tabs"]');
        const dock = document.querySelector('#dock');
        return {
          chip: !!document.querySelector('#dept-btn')?.checkVisibility(), dock: !!dock?.checkVisibility(),
          dockWords: [...(dock?.querySelectorAll('a') || [])].map((a) => a.textContent.trim()),
          eyebrow: !!head?.querySelector('.eyebrow'), h1s: document.querySelectorAll('#main h1').length,
          headFirst: kids[0] === head, tabsNext: !tabs || kids[1] === tabs,
        };
      });
      if (!shape.chip) faults.push(`${r}: no department chip`);
      if (!shape.dock || shape.dockWords.join(' ') !== 'Now Journey Walk Maps Me') faults.push(`${r}: dock is ${shape.dockWords.join(' ')}`);
      if (!shape.eyebrow || shape.h1s !== 1) faults.push(`${r}: head needs an eyebrow and one h1 (${shape.h1s})`);
      if (!shape.headFirst) faults.push(`${r}: the page head is not first`);
      if (!shape.tabsNext) faults.push(`${r}: the row of screens does not come straight after the head`);
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
        if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
        const v = await page.evaluate(async () => {
          const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
          return res.violations.flatMap((x) => x.nodes.map((n) => `${x.id} (${x.impact}) ${n.html.slice(0, 120)}`));
        });
        for (const x of v) faults.push(`${r} ${scheme}: ${x}`);
      }
      await page.emulateMedia({ colorScheme: 'light' });
    }
    assert.deepEqual(faults, []);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- 4 and 5. phone targets, text, first screen
for (const [width, height] of [[360, 740], [390, 844]]) {
  test(`4 and 5. ${width}x${height}: 44 px targets, 15 px text, and the first screen clear of the dock`, { timeout: 300000 }, async () => {
    const { page, context, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK });
    const faults = [];
    for (const [role, route, main] of PAGES) {
      const r = await go(page, role, route);
      const out = await page.evaluate((mainSel) => {
        const bad = [];
        const shown = (n) => n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && n.getBoundingClientRect().width > 1 && n.getBoundingClientRect().height > 1;
        const name = (n) => `${n.tagName.toLowerCase()}${n.dataset.test ? `[${n.dataset.test}]` : ''}.${[...n.classList].slice(0, 2).join('.')} "${(n.textContent || n.getAttribute('aria-label') || '').trim().slice(0, 28)}"`;
        // 4. targets: a control inside its label is pressed by the label.
        const pressable = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"]';
        for (const el of document.querySelectorAll(`#main :is(${pressable})`)) {
          if (!shown(el) || el.closest('dialog:not([open])')) continue;
          const t = el.closest('label') || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.contains(el) ? el.labels[0] : el);
          const b = t.getBoundingClientRect();
          if (b.height < 44 || b.width < 44) bad.push(`target ${name(el)} is ${Math.round(b.width)}x${Math.round(b.height)} px`);
        }
        // 4. text
        for (const n of document.querySelectorAll('#main *')) {
          if (!shown(n) || ![...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
          const px = parseFloat(getComputedStyle(n).fontSize);
          if (px < 14.95) bad.push(`text ${name(n)} is ${px} px`);
        }
        // 5. the first screen: nothing of these under the dock, its raised Walk button or a running walk's ribbon.
        window.scrollTo(0, 0);
        const zone = Math.min(...['#dock', '#dock .dock-walk', '#walk-ribbon'].map((s) => document.querySelector(s)).filter((e) => e && shown(e)).map((e) => e.getBoundingClientRect().top));
        const first = [['heading', document.querySelector('#main .page-head h1')], ['screens', document.querySelector('#main nav[class*="tabs"]')],
          ['main', [...document.querySelectorAll(`#main ${mainSel}`)].find(shown)]];
        for (const [what, el] of first) {
          if (what === 'screens' && !el) continue;
          if (!el) { bad.push(`first screen: no ${what} (${mainSel})`); continue; }
          const b = el.getBoundingClientRect();
          if (b.bottom > zone + 0.5) { bad.push(`first screen: the ${what} ${name(el)} ends at ${Math.round(b.bottom)} px, under the dock (from ${Math.round(zone)} px)`); continue; }
          const hit = document.elementFromPoint(Math.min(b.left + b.width / 2, innerWidth - 2), b.top + Math.min(b.height / 2, 20));
          if (!hit || !(el.contains(hit) || hit.contains(el))) bad.push(`first screen: the ${what} ${name(el)} is covered by ${hit ? name(hit) : 'nothing'}`);
        }
        return bad;
      }, main);
      for (const b of out) faults.push(`${r} (${role}): ${b}`);
    }
    assert.deepEqual([...new Set(faults)], []);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
