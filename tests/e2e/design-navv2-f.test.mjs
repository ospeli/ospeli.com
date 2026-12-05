// Design pass F (4 Dec 2026): Maternity and children's flow (A7), Critical care capacity (A8) and
// Community care (E2), built after design passes A to E, against the navigation-v2 template
// (ospeli/ospeli docs/design/navigation-v2.md), the 4 Dec design audit's template checks
// (docs/design/audits/2026-12-04.md) and the module kit's style rules (docs/MODULE-KIT.md).
// The same four checks as passes A to E (design-navv2-d.test.mjs), on each page:
//   1. Template: the shell (dock with its five places in words, Walk in the centre, the department
//      chip, the time, search; a left rail from 900 px), the page head (eyebrow and one h1), the area
//      tabs (named, one current), the main task on the first phone screen, the walk ribbon while a
//      walk runs with the main task clear of it, the page one tap from Journey with the dock's
//      Journey place marked and Now one tap back, every control keyboard reachable, every status
//      chip in words, and "planned" parts only inside the closed "Coming later" box.
//   2. Design tokens: no colour written as a hex, rgb()/hsl() or colour name in the page's own style
//      sheet or screen code, nor in an inline style or SVG paint on the page.
//   3. axe-core (WCAG 2.0/2.1 A and AA): no fault at 360x640, 390x844 and 1280x800, with example
//      data, empty, and with its form open.
//   4. Phone, at 360 and 390 px: every tap target at least 44 by 44 px, every piece of text at least
//      15 px, no sideways scroll, and the foot of the page scrolls clear of the dock (nothing is
//      left under it).
// Fixed clock, synthetic example hospital only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CLOCK = '2026-11-16T15:00:00.000Z';
const SIZES = [[360, 640], [390, 844], [1280, 800]];
const phone = (w) => w < 900;

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// ---------------------------------------------------------------- the three pages
// views: [role, screen, the main task's selector]. Maternity is one page (screen '').
const PAGES = {
  maternity: {
    root: '.mod-maternity.mat[data-role]', prefixes: ['maternity.'], tabs: null, css: 'web/app/modules/maternity/style.css', js: ['web/app/modules/maternity/view.js'],
    views: [
      ['midwife-in-charge', '', '[data-test="new-arrival"]'],
      ['neonatal-nic', '', '[data-test="counts"]'],
      ['bed-manager', '', '[data-test="guide"], [data-test="closures"]'],
    ],
    // The charge midwife's "New arrival" form, open.
    async dialog(page, width) {
      await go(page, 'maternity', 'midwife-in-charge', '', this);
      await tap(page, '[data-test="new-arrival"]', width);
      await page.waitForSelector('[data-test="arrival-form"]');
      return '[data-test="arrival-form"]';
    },
    empty: '', emptyRole: 'midwife-in-charge', emptyMark: '[data-test="board"], [data-test="no-unit"]',
  },
  'critical-care': {
    root: '.mod-critical-care.cc[data-role]', prefixes: ['critcare.', 'cc.'], tabs: '.cc-tabs', css: 'web/app/modules/critical-care/style.css', js: ['web/app/modules/critical-care/view.js'],
    views: [
      ['cc-nic', 'unit', '[data-test="new-referral-open"], [data-test="counts-line"]'],
      ['bed-manager', 'stepdown', '[data-test="stepdown"]'],
      ['cc-manager', 'board', '.cc-stats, [data-test="counts-line"]'],
    ],
    // The charge nurse's "New referral" form, open.
    async dialog(page, width) {
      await go(page, 'critical-care', 'cc-nic', 'unit', this);
      await tap(page, '[data-test="new-referral-open"]', width);
      await page.waitForSelector('[data-test="new-referral"]');
      return '[data-test="new-referral"]';
    },
    empty: 'unit', emptyRole: 'cc-nic', emptyMark: '[data-test="referrals"]',
  },
  community: {
    root: '.mod-community.cm[data-role]', prefixes: ['community.'], tabs: '.cm-tabs', css: 'web/app/modules/community/style.css', js: ['web/app/modules/community/view.js'],
    views: [
      ['community-nurse', 'round', '.cm-main, [data-test="no-round"]'],
      ['clinic-coordinator', 'missed', '[data-test="missed-item"], [data-test="no-missed"]'],
      ['community-manager', 'summary', '[data-test="today"]'],
    ],
    // The coordinator's first missed visit with a next step picked, its Save button live.
    async dialog(page, width) {
      await go(page, 'community', 'clinic-coordinator', 'missed', this);
      await tap(page, '[data-test="missed-item"] [data-pick]', width);
      await page.waitForSelector('[data-test="missed-item"] [data-test="next-step-confirm"]:not([disabled])');
      return '[data-test="missed-item"]:has([data-test="next-step-confirm"]:not([disabled]))';
    },
    empty: 'missed', emptyRole: 'clinic-coordinator', emptyMark: '[data-test="missed-item"], [data-test="no-missed"]',
  },
};

// ---------------------------------------------------------------- moving about
async function tap(page, sel, width) { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); if (phone(width)) await l.tap(); else await l.click(); }
// Choose a role, open one screen by its address, and wait for a fresh drawing of it.
async function go(page, mod, role, screen, cfg = PAGES[mod]) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(([target, root]) => {
    for (const x of document.querySelectorAll(`#main ${root}`)) x.dataset.stale = 'true';
    if (location.hash === target) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = target;
  }, [`#/${mod}${screen ? `/${screen}` : ''}`, cfg.drawn || cfg.root]);
  await page.waitForFunction(([root, r, s, mark]) => {
    const x = [...document.querySelectorAll(`#main ${root}`)].find((n) => !n.dataset.stale);
    if (!x) return false;
    if (!s) return document.documentElement.dataset.role === r && (x.matches(mark) || !!x.querySelector(mark));
    return x.dataset.role === r && x.dataset.screen === s && x.childElementCount >= 2 && x.lastElementChild.childElementCount > 0;
  }, [cfg.drawn || cfg.root, role, screen, cfg.emptyMark]);
  await settle(page);
}
const settle = async (page) => {
  await page.waitForTimeout(150);
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
};
// An older example hospital with none of this module's history (as the module's own tests make it).
const emptyDevice = (page, prefixes) => page.evaluate(async (pre) => {
  const core = window.ospeli.core;
  const data = await core.exportData();
  data.events = data.events.filter((e) => !pre.some((p) => e.type.startsWith(p))).map((e, i) => ({ ...e, seq: i + 1 }));
  await core.importData(data, 'coo');
}, prefixes);
const startWalk = (page) => page.evaluate(async () => {
  const { runCommand } = await import('/app/core/commands.js');
  await runCommand(window.ospeli.core, 'ospeli_walks_start', { guidanceSeen: true }, { type: 'human', role: document.documentElement.dataset.role });
});

// ---------------------------------------------------------------- check 1: the template
const templateProblems = (page, { mod, role, screen, mainSel, tabsSel, width, walking }) => page.evaluate(({ mod, role, screen, mainSel, tabsSel, width, walking }) => {
  const out = [];
  const where = `${mod}/${screen} as ${role} at ${width}px${walking ? ' (walking)' : ''}`;
  const seen = (n) => !!n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';
  // The shell: dock with five places in words, Walk in the centre; chip, time, search.
  const dock = document.querySelector('#dock');
  const words = dock ? [...dock.querySelectorAll('a')].map((a) => a.textContent.trim()) : [];
  // While a walk runs the centre place reads "Running" (navigation v2, walk ribbon).
  if (!seen(dock) || !/^Now\|Journey\|(Walk|Running)\|Maps\|Me$/.test(words.join('|'))) out.push(`${where}: dock reads "${words.join('|')}", not Now|Journey|Walk|Maps|Me`);
  if (dock && !dock.querySelectorAll('a')[2]?.classList.contains('dock-walk')) out.push(`${where}: Walk is not the centre of the dock`);
  for (const [sel, what] of [['#dept-btn', 'department chip'], ['#top-time', 'date and time'], ['#top-search', 'search']]) if (!seen(document.querySelector(sel))) out.push(`${where}: no ${what} in the top bar`);
  if (dock && width >= 900) { const r = dock.getBoundingClientRect(); if (!(r.left < 120 && r.height > r.width)) out.push(`${where}: the dock is not a left rail at ${width}px`); }
  // The page head: eyebrow, then one h1.
  const main = document.querySelector('#main');
  const h1s = [...main.querySelectorAll('h1')].filter(seen);
  if (h1s.length !== 1) out.push(`${where}: ${h1s.length} h1 on the page, want 1`);
  const head = main.querySelector('.page-head');
  if (!head?.querySelector('.eyebrow')?.textContent.trim()) out.push(`${where}: no eyebrow in the page head`);
  const firstH = [...main.querySelectorAll('h1, h2, h3')].find(seen);
  if (firstH && firstH.tagName !== 'H1') out.push(`${where}: the first heading is ${firstH.tagName} "${firstH.textContent.trim().slice(0, 30)}", not the h1`);
  // The area tabs: named; exactly one current.
  const tabs = tabsSel ? main.querySelector(tabsSel) : null;
  if (tabs) {
    if (!tabs.getAttribute('aria-label')) out.push(`${where}: the area tabs have no name`);
    const cur = tabs.querySelectorAll('[aria-current="page"]');
    if (cur.length !== 1) out.push(`${where}: ${cur.length} tabs marked current, want 1`);
    if (tabs.compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING) out.push(`${where}: the tabs come before the page head`);
  }
  // The main task starts on the first phone screen (390 px), clear of the dock and the ribbon.
  // The topmost on screen of the main task's parts (a phone layout may reorder them).
  const mainTask = [...main.querySelectorAll(mainSel)].filter(seen).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
  if (!mainTask) out.push(`${where}: main task (${mainSel}) not on the page`);
  else if (width >= 375 && width < 900) { // the module kit's rule: "at 390 px the main task is on the first screen"
    const ribbon = document.querySelector('#walk-ribbon');
    const foot = Math.min(dock.getBoundingClientRect().top, seen(ribbon) && !ribbon.hidden ? ribbon.getBoundingClientRect().top : Infinity);
    const top = mainTask.getBoundingClientRect().top + window.scrollY;
    if (top + 44 > foot) out.push(`${where}: the main task starts at ${Math.round(top)}px, below the first screen (foot ${Math.round(foot)}px)`);
  }
  // A running walk shows on the page.
  if (walking) { const r = document.querySelector('#walk-ribbon'); if (!seen(r) || r.hidden) out.push(`${where}: no walk ribbon while a walk runs`); }
  // Keyboard: every control can take focus; every status chip is in words.
  for (const n of main.querySelectorAll('button:not([disabled]), a[href], select:not([disabled]), input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), summary')) {
    if (seen(n) && n.tabIndex < 0) out.push(`${where}: ${n.tagName} "${n.textContent.trim().slice(0, 30)}" cannot take focus`);
  }
  for (const c of main.querySelectorAll('.chip')) if (seen(c) && !c.textContent.trim()) out.push(`${where}: a status chip with no words`);
  // Planned parts sit only inside the closed "Coming later" box (navigation v2, Journey; the 4 Dec audit).
  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const el = t.parentElement;
    if (!/\bplanned\b[^.]*\bnot built\b|\bnot built yet\b|:\s*planned\b/i.test(t.textContent) || el.closest('.later-box') || !seen(el)) continue;
    out.push(`${where}: "${t.textContent.trim().slice(0, 60)}" is outside Coming later`);
  }
  return out;
}, { mod, role, screen, mainSel, tabsSel, width, walking });

// ---------------------------------------------------------------- check 2: colours
const COLOUR_NAMES = 'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(' ');
const LITERAL = new RegExp(`#[0-9a-f]{3,8}\\b|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\\(|\\b(?:${COLOUR_NAMES.join('|')})\\b`, 'i');
// A CSS value with its variables taken out (var(--navy) is fine; "navy" written bare is not).
const bare = (v) => v.replace(/var\(--[\w-]+\)/g, '').replace(/--[\w-]+/g, '');
// A page's own rules in the shell's style sheet: those whose selector names one of its classes,
// outside the print-only block (a printed sheet is black ink on paper).
function ownRules(css, starts) {
  const at = css.indexOf('@media print');
  if (at >= 0) { let i = css.indexOf('{', at) + 1; for (let d = 1; d; i++) d += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0; css = css.slice(0, at) + css.slice(i); }
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel]) => starts.some((x) => sel.includes(x))).map(([, sel, body]) => `${sel.trim()} {${body}}`).join('\n');
}
function cssColourLiterals(file, starts) {
  let css = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  if (starts) css = ownRules(css, starts);
  const out = [];
  for (const m of css.matchAll(/([\w-]+)\s*:\s*([^;{}]+)[;}]/g)) {
    const [, prop, value] = m;
    if (/^(content|font-family|grid-template-areas|transition|animation)/.test(prop)) continue;
    const hit = bare(value).match(LITERAL);
    if (hit) out.push(`${file}: ${prop}: ${value.trim()} (${hit[0]})`);
  }
  return out;
}
function jsColourLiterals(file) {
  const js = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').split('\n');
  const out = [];
  js.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    // A colour in a string: a hex, a colour function, or a colour name given as paint or style.
    for (const m of code.matchAll(/(['"`])((?:(?!\1).)*)\1/g)) {
      const s = bare(m[2]);
      if (/^#[0-9a-f]{3,8}$/i.test(s) || /\b(?:rgba?|hsla?)\(/i.test(s) || /(?:color|background|fill|stroke|border)[\w-]*\s*:\s*[^;]*\b(?:white|black|red|green|blue|gr[ae]y|orange|yellow)\b/i.test(s)) out.push(`${file}:${i + 1}: ${m[0]}`);
    }
    if (/\b(?:fill|stroke|color)\s*:\s*['"](?:white|black|red|green|blue|gr[ae]y|orange|yellow)['"]/i.test(code)) out.push(`${file}:${i + 1}: ${code.trim().slice(0, 80)}`);
  });
  return out;
}
// On the page: inline styles and SVG paint inside the module (and its dialog).
const domColourLiterals = (page, root) => page.evaluate(([root, src]) => {
  const re = new RegExp(src, 'i');
  const bare = (v) => v.replace(/var\(--[\w-]+\)/g, '').replace(/--[\w-]+/g, '');
  const out = [];
  for (const r of document.querySelectorAll(root)) {
    for (const n of [r, ...r.querySelectorAll('*')]) {
      const st = n.getAttribute('style');
      if (st && re.test(bare(st))) out.push(`${n.tagName} style="${st.slice(0, 60)}"`);
      for (const a of ['fill', 'stroke', 'stop-color', 'color']) { const v = n.getAttribute(a); if (v && re.test(bare(v))) out.push(`${n.tagName} ${a}="${v}"`); }
    }
  }
  return out;
}, [root, LITERAL.source]);

// ---------------------------------------------------------------- check 3: axe
async function axeFaults(page, include) {
  await settle(page);
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async (inc) => {
    const ctx = { include: inc.filter((s) => document.querySelector(s)).map((s) => [s]) };
    const res = await window.axe.run(ctx, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.flatMap((v) => v.nodes.map((node) => `${v.id} (${v.impact}) ${node.target.join(' ')} | ${node.html.slice(0, 120)} | ${(node.failureSummary || '').replace(/\s+/g, ' ').slice(0, 160)}`));
  }, include);
}

// ---------------------------------------------------------------- check 4: the phone
// Every tap target at least 44 by 44 px (a link inside a sentence is exempt, as WCAG 2.5.5 says);
// every piece of text at least 15 px; no sideways scroll.
const phoneProblems = (page, roots) => page.evaluate((roots) => {
  const out = [];
  const seen = (n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden' && n.getBoundingClientRect().width > 1 && n.getBoundingClientRect().height > 1;
  const inSentence = (a) => a.tagName === 'A' && [...a.parentElement.childNodes].some((c) => c !== a && c.nodeType === 3 && c.textContent.trim());
  const wide = document.documentElement.scrollWidth - window.innerWidth;
  if (wide > 0) out.push(`the page scrolls sideways by ${wide}px`);
  for (const r of roots.flatMap((s) => [...document.querySelectorAll(s)])) {
    for (const n of r.querySelectorAll('button, a[href], select, textarea, summary, input:not([type="hidden"]), [role="button"]')) {
      if (!seen(n) || inSentence(n)) continue;
      let b = n.getBoundingClientRect();
      // A tick box or radio is tapped through its label.
      if (n.matches('input[type="checkbox"], input[type="radio"]')) { const l = n.closest('label') || (n.id && document.querySelector(`label[for="${n.id}"]`)); if (l) b = l.getBoundingClientRect(); }
      if (b.height < 43.5 || b.width < 43.5) out.push(`target ${n.tagName}${n.className ? `.${String(n.className).split(' ').join('.')}` : ''} "${(n.textContent || n.value || '').trim().slice(0, 30)}" is ${Math.round(b.width)}x${Math.round(b.height)}px`);
    }
    for (const n of [r, ...r.querySelectorAll('*')]) {
      if (!seen(n) || n.closest('.sr-only')) continue;
      if (![...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
      const px = parseFloat(getComputedStyle(n).fontSize);
      if (px < 14.95) out.push(`text ${n.tagName}${n.className ? `.${String(n.className).split(' ').join('.')}` : ''} "${n.textContent.trim().slice(0, 30)}" is ${px}px`);
    }
  }
  return [...new Set(out)];
}, roots);

// Nothing is left under the dock (or the walk ribbon): scrolled to the end, the page's own part ends
// above them, so its last control can be read and tapped.
const underDock = (page, root) => page.evaluate(async (root) => {
  window.scrollTo(0, document.documentElement.scrollHeight);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const seen = (n) => !!n && !n.hidden && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';
  const dock = document.querySelector('#dock'); const ribbon = document.querySelector('#walk-ribbon');
  const foot = Math.min(dock.getBoundingClientRect().top, seen(ribbon) ? ribbon.getBoundingClientRect().top : Infinity);
  const out = [];
  for (const r of document.querySelectorAll(root)) {
    // (the inside of a closed "How it is worked out" box is not drawn)
    const kids = [...r.querySelectorAll('*')].filter((n) => seen(n) && !n.closest('details:not([open]) > :not(summary)'));
    const last = kids.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
    const bottom = last ? last.getBoundingClientRect().bottom : r.getBoundingClientRect().bottom;
    if (bottom > foot + 0.5) out.push(`the page's foot (${last?.tagName} "${(last?.textContent || '').trim().slice(0, 30)}") ends at ${Math.round(bottom)}px, under the dock or ribbon at ${Math.round(foot)}px`);
  }
  window.scrollTo(0, 0);
  return out;
}, root);

// ---------------------------------------------------------------- the tests
for (const mod of Object.keys(PAGES)) {
  test(`${mod}: no colour written outside the shell's variables (its style sheet or rules, screen code, inline styles)`, () => {
    const [file, ...starts] = [].concat(PAGES[mod].css);
    const found = [...cssColourLiterals(file, starts.length ? starts : null), ...PAGES[mod].js.flatMap(jsColourLiterals)];
    assert.deepEqual(found, []);
  });

  // One fresh browser per state, so each is checked on its own (and a long run holds less memory).
  const cfg = PAGES[mod];
  const roots = [`#main ${cfg.root}`.trim()];
  async function fresh(width, height) {
    const o = await openPage(env, { width, height, touch: phone(width), clock: CLOCK, path: `#/${mod}` });
    return o;
  }
  async function finish({ context, errors }, problems) {
    await context.close();
    assert.deepEqual([...new Set(problems)], []);
    assert.deepEqual(errors, []);
  }
  for (const [width, height] of SIZES) {
    for (const [role, screen, mainSel] of cfg.views) {
      test(`${mod}${screen ? `/${screen}` : ''} as ${role} at ${width}x${height}, with example data: template, colours on the page, axe, phone rules`, async () => {
        const o = await fresh(width, height);
        await go(o.page, mod, role, screen);
        const problems = [
          ...await templateProblems(o.page, { mod, role, screen, mainSel, tabsSel: cfg.tabs, width, walking: false }),
          ...(await domColourLiterals(o.page, roots.join(', '))).map((p) => `colour: ${p}`),
          ...(await axeFaults(o.page, roots)).map((p) => `axe: ${p}`),
          ...(phone(width) ? await phoneProblems(o.page, roots) : []),
          ...(phone(width) ? await underDock(o.page, roots.join(', ')) : []),
        ];
        await finish(o, problems);
      });
    }

    test(`${mod} at ${width}x${height}, its dialog or confirm open: colours, axe, phone rules`, async () => {
      const o = await fresh(width, height);
      const dlg = await cfg.dialog(o.page, width);
      const problems = [
        ...(await axeFaults(o.page, [dlg])).map((p) => `axe: ${p}`),
        ...(await domColourLiterals(o.page, dlg)).map((p) => `colour: ${p}`),
        ...(phone(width) ? await phoneProblems(o.page, [dlg]) : []),
      ];
      await finish(o, problems);
    });

    test(`${mod} at ${width}x${height}, empty (an older example hospital with none of its history): axe, phone rules`, async () => {
      const o = await fresh(width, height);
      await emptyDevice(o.page, cfg.prefixes);
      await go(o.page, mod, cfg.emptyRole, cfg.empty);
      await o.page.waitForSelector(cfg.emptyMark);
      const problems = [
        ...await templateProblems(o.page, { mod, role: cfg.emptyRole, screen: cfg.empty, mainSel: cfg.views.find((v) => v[1] === cfg.empty)?.[2] || cfg.emptyMark, tabsSel: cfg.tabs, width, walking: false }),
        ...(await axeFaults(o.page, roots)).map((p) => `axe: ${p}`),
        ...(phone(width) ? await phoneProblems(o.page, roots) : []),
      ];
      await finish(o, problems);
    });

    test(`${mod} at ${width}x${height}: one tap from ${cfg.from === 'me' ? 'Me' : 'Journey'}${phone(width) ? '; with a walk running, the ribbon shows and the main task is still clear of it' : ''}`, async () => {
      const o = await fresh(width, height);
      const problems = [];
      const from = cfg.from || 'journey';
      await o.page.evaluate((f) => { location.hash = `#/${f}`; }, from);
      await o.page.waitForFunction((f) => document.documentElement.dataset.route === `#/${f}`, from);
      if (!(await o.page.locator(`#main a[href="#/${mod}"]`).count())) problems.push(`${mod}: no link to it on ${from}`);
      // From the page: the dock marks Journey as where it belongs, and Now is one tap back.
      const [role0, screen0] = cfg.views[0];
      await go(o.page, mod, role0, screen0);
      if ((await o.page.getAttribute('#dock [data-dock="journey"]', 'aria-current')) !== 'true') problems.push(`${mod}: the dock does not mark Journey on the page`);
      await tap(o.page, '#dock [data-dock="home"]', width);
      await o.page.waitForFunction(() => document.documentElement.dataset.route === '#/home', null, { timeout: 5000 }).catch(() => problems.push(`${mod}: Now is not one tap from the page`));
      if (phone(width)) {
        await startWalk(o.page);
        await o.page.waitForFunction(() => { const r = document.querySelector('#walk-ribbon'); return r && !r.hidden; });
        const [role, screen, mainSel] = cfg.views[0];
        await go(o.page, mod, role, screen);
        problems.push(...await templateProblems(o.page, { mod, role, screen, mainSel, tabsSel: cfg.tabs, width, walking: true }));
        problems.push(...await underDock(o.page, roots.join(', ')));
      }
      await finish(o, problems);
    });
  }
}
