// Design pass E (4 Dec 2026): the three shell pages of navigation v2, Now, Journey and Me, against
// the navigation-v2 template (ospeli/ospeli docs/design/navigation-v2.md; template conformance in
// docs/design/audits/2026-12-04.md) and the module kit's style rules. Same four checks as passes A to D:
//   1. Template: the shell (dock with its five places in words, Walk in the centre, the department
//      chip, the time, search; a left rail from 900 px), the page head (eyebrow and one h1), the
//      page's main task on the first phone screen, the dock marking the page as current, one tap
//      from any module by the dock, the walk ribbon on the page while a walk runs with the main
//      task still clear of it, every control keyboard reachable, planned pages only under
//      "Coming later".
//   2. Design tokens: no colour written as a hex, rgb()/hsl() or colour name in the pages' own rules
//      in app.css, in their screen code, nor in an inline style or SVG paint on the page.
//   3. axe-core (WCAG 2.0/2.1 A and AA): no fault at 360x640, 390x844 and 1280x800, in each state:
//      with example data, with a dialog or search open, and empty (no hospital on the device).
//   4. Phone, at 360 and 390 px: every tap target at least 44 by 44 px, every piece of text at
//      least 15 px, no sideways scroll.
// Fixed clock, synthetic example hospital only. Walk-mode screens are not checked here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole, chooseDepartment } from './helpers.mjs';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CLOCK = '2026-11-16T15:00:00.000Z';
const SIZES = [[360, 640], [390, 844], [1280, 800]];
const phone = (w) => w < 900;

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// ---------------------------------------------------------------- the three pages
// Each state: [name, department, role, how to open it (returns the areas to check), the main task's selector].
const DIALOG = 'dialog.kpi-dialog[open]';
const PAGES = {
  home: {
    dock: 'home',
    states: [
      ['wards, example data', 'wards', 'ward-nurse', null, '[data-test="flow-strip"], [data-test="now-needs"]'],
      ['laboratory, a flow tile open', 'laboratory', 'lab-scientist', async (page, width) => {
        await tap(page, '[data-test="flow-strip"] button.flow-tile', width);
        await page.waitForSelector('[data-test="flow-pick"]:not([hidden])');
      }, '[data-test="flow-strip"]'],
      ['whole hospital, a key number\'s definition open', 'whole-hospital', 'coo', async (page, width) => {
        await page.waitForSelector('[data-test="now-keys"] .kpi');
        await tap(page, '[data-test="now-keys"] .kpi', width);
        await page.waitForSelector(DIALOG);
        return [DIALOG];
      }, '[data-test="now-needs"], [data-test="flow-strip"], [data-test="role-shortcuts"]'],
    ],
    // No hospital on this device: the strip still reads, with nought in each stage.
    empty: '[data-test="flow-strip"], [data-test="now-needs"]',
  },
  journey: {
    dock: 'journey',
    states: [
      ['example data', 'wards', 'ward-nurse', null, '[data-test="journey-search"], [data-test="journey-spine"]'],
      ['searching, a planned page found ("Coming later" opens)', 'wards', 'ward-nurse', async (page) => {
        await page.fill('[data-test="journey-search"]', 'incident');
        await page.waitForFunction(() => document.querySelector('[data-test="coming-later"]')?.open);
      }, '[data-test="journey-search"]'],
      ['"Coming later" opened by hand', 'imaging', 'radiographer', async (page, width) => {
        await tap(page, '[data-test="coming-later"] > summary', width);
        await page.waitForFunction(() => document.querySelector('[data-test="coming-later"]')?.open);
      }, '[data-test="journey-search"], [data-test="journey-spine"]'],
    ],
    empty: '[data-test="journey-spine"]',
  },
  me: {
    dock: 'me',
    states: [
      ['example data', 'wards', 'ward-nurse', null, '#role-select'],
      ['a manager', 'whole-hospital', 'coo', null, '#role-select'],
    ],
    empty: '#role-select',
  },
};

// ---------------------------------------------------------------- moving about
async function tap(page, sel, width) { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); if (phone(width)) await l.tap(); else await l.click(); }
const settle = async (page) => {
  await page.waitForTimeout(150);
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
};
// Open one shell page, for a department and a role, and wait for a fresh drawing of it.
async function go(page, mod, dept, role) {
  await chooseDepartment(page, dept);
  await setRole(page, role);
  await page.evaluate((m) => { document.querySelector('#main')?.setAttribute('data-stale', 'true'); location.hash = `#/${m}`; }, mod);
  await page.waitForFunction(([m, r]) => document.documentElement.dataset.route === `#/${m}` && document.documentElement.dataset.role === r
    && !!document.querySelector('#main .page-head h1'), [mod, role]);
  await settle(page);
}
const startWalk = (page) => page.evaluate(async () => {
  const { runCommand } = await import('/app/core/commands.js');
  await runCommand(window.ospeli.core, 'ospeli_walks_start', { guidanceSeen: true }, { type: 'human', role: document.documentElement.dataset.role });
});
// A device with no hospital on it: every event taken out.
const emptyDevice = (page) => page.evaluate(async () => {
  const core = window.ospeli.core;
  const data = await core.exportData();
  data.events = [];
  await core.importData(data, 'coo');
});

// ---------------------------------------------------------------- check 1: the template
const templateProblems = (page, { mod, dock: dockId, state, mainSel, width, walking }) => page.evaluate(({ mod, dockId, state, mainSel, width, walking }) => {
  const out = [];
  const where = `${mod} (${state}) at ${width}px${walking ? ' (walking)' : ''}`;
  const seen = (n) => !!n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';
  const dock = document.querySelector('#dock');
  const words = dock ? [...dock.querySelectorAll('a')].map((a) => a.textContent.trim()) : [];
  if (!seen(dock) || !/^Now\|Journey\|(Walk|Running)\|Maps\|Me$/.test(words.join('|'))) out.push(`${where}: dock reads "${words.join('|')}", not Now|Journey|Walk|Maps|Me`);
  if (dock && !dock.querySelectorAll('a')[2]?.classList.contains('dock-walk')) out.push(`${where}: Walk is not the centre of the dock`);
  const cur = dock ? [...dock.querySelectorAll('a[aria-current]')].filter((a) => a.getAttribute('aria-current') !== 'false').map((a) => a.dataset.dock) : [];
  if (cur.join() !== dockId) out.push(`${where}: the dock marks "${cur.join()}" as current, want "${dockId}"`);
  for (const [sel, what] of [['#dept-btn', 'department chip'], ['#top-time', 'date and time'], ['#top-search', 'search']]) if (!seen(document.querySelector(sel))) out.push(`${where}: no ${what} in the top bar`);
  if (dock && width >= 900) { const r = dock.getBoundingClientRect(); if (!(r.left < 120 && r.height > r.width)) out.push(`${where}: the dock is not a left rail at ${width}px`); }
  const main = document.querySelector('#main');
  const h1s = [...main.querySelectorAll('h1')].filter(seen);
  if (h1s.length !== 1) out.push(`${where}: ${h1s.length} h1 on the page, want 1`);
  const head = main.querySelector('.page-head');
  if (!head?.querySelector('.eyebrow')?.textContent.trim()) out.push(`${where}: no eyebrow in the page head`);
  const firstH = [...main.querySelectorAll('h1, h2, h3')].find(seen);
  if (firstH && firstH.tagName !== 'H1') out.push(`${where}: the first heading is ${firstH.tagName} "${firstH.textContent.trim().slice(0, 30)}", not the h1`);
  // The main task starts on the first phone screen, clear of the dock and the ribbon.
  const mainTask = [...main.querySelectorAll(mainSel)].filter(seen).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
  if (!mainTask) out.push(`${where}: main task (${mainSel}) not on the page`);
  else if (width >= 375 && width < 900) {
    const ribbon = document.querySelector('#walk-ribbon');
    const foot = Math.min(dock.getBoundingClientRect().top, seen(ribbon) && !ribbon.hidden ? ribbon.getBoundingClientRect().top : Infinity);
    const top = mainTask.getBoundingClientRect().top + window.scrollY;
    if (top + 44 > foot) out.push(`${where}: the main task starts at ${Math.round(top)}px, below the first screen (foot ${Math.round(foot)}px)`);
  }
  if (walking) { const r = document.querySelector('#walk-ribbon'); if (!seen(r) || r.hidden) out.push(`${where}: no walk ribbon while a walk runs`); }
  // Keyboard: every control can take focus; every status chip is in words.
  for (const n of main.querySelectorAll('button:not([disabled]), a[href], select:not([disabled]), input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), summary')) {
    if (seen(n) && n.tabIndex < 0) out.push(`${where}: ${n.tagName} "${n.textContent.trim().slice(0, 30)}" cannot take focus`);
  }
  for (const c of main.querySelectorAll('.chip, .chip-word, .pill')) if (seen(c) && !c.textContent.trim()) out.push(`${where}: a status chip with no words`);
  // A planned page is named only inside a closed-by-default "Coming later" (the audit's rule).
  for (const n of main.querySelectorAll('*')) {
    if (n.closest('[data-test="coming-later"], .j-later, .me-row[href="#/journey"]')) continue;
    const own = [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('');
    if (seen(n) && /planned, not built yet|is planned\b|:\s*planned\b/i.test(own)) out.push(`${where}: a planned feature outside "Coming later": "${own.trim().slice(0, 60)}"`);
  }
  return out;
}, { mod, dockId, state, mainSel, width, walking });

// ---------------------------------------------------------------- check 2: colours
const COLOUR_NAMES = 'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(' ');
const LITERAL = new RegExp(`#[0-9a-f]{3,8}\\b|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\\(|\\b(?:${COLOUR_NAMES.join('|')})\\b`, 'i');
const bare = (v) => v.replace(/var\(--[\w-]+\)/g, '').replace(/--[\w-]+/g, '');
// The pages' own rules in app.css: every selector of the rule names one of their classes (Now's flow
// strip, needs, decisions, key numbers and device counts; Journey's j-*; Me's me-*).
const OWN = /\.(journey|j-[\w-]+|me-[\w-]+|now-[\w-]+|flow|flow-(?!bar)[\w-]+|needs|needs-[\w-]+|decisions|decision-[\w-]+|chip-word|kpis|kpi|kpi-[\w-]+|stats|stat|pill|pill-[\w-]+)(?![\w-])/;
function ownRuleLiterals() {
  const css = readFileSync(new URL('../../web/app/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let n = 0;
  for (const m of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const sels = m[1].trim().split(',').map((s) => s.trim()).filter(Boolean);
    if (!sels.length || !sels.every((s) => OWN.test(s))) continue;
    n += 1;
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i < 0) continue;
      const prop = d.slice(0, i).trim();
      if (/^(content|font-family|grid-template-areas|transition|animation)/.test(prop)) continue;
      const hit = bare(d.slice(i + 1)).match(LITERAL);
      if (hit) out.push(`${m[1].trim().replace(/\s+/g, ' ')} { ${prop}: ${d.slice(i + 1).trim()} } (${hit[0]})`);
    }
  }
  return { n, out };
}
function jsColourLiterals(file) {
  const js = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').split('\n');
  const out = [];
  js.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    for (const m of code.matchAll(/(['"`])((?:(?!\1).)*)\1/g)) {
      const s = bare(m[2]);
      if (/^#[0-9a-f]{3,8}$/i.test(s) || /\b(?:rgba?|hsla?)\(/i.test(s) || /(?:color|background|fill|stroke|border)[\w-]*\s*:\s*[^;]*\b(?:white|black|red|green|blue|gr[ae]y|orange|yellow)\b/i.test(s)) out.push(`${file}:${i + 1}: ${m[0]}`);
    }
  });
  return out;
}
const domColourLiterals = (page, roots) => page.evaluate(([roots, src]) => {
  const re = new RegExp(src, 'i');
  const bare = (v) => v.replace(/var\(--[\w-]+\)/g, '').replace(/--[\w-]+/g, '');
  const out = [];
  for (const r of roots.flatMap((s) => [...document.querySelectorAll(s)])) {
    for (const n of [r, ...r.querySelectorAll('*')]) {
      const st = n.getAttribute('style');
      if (st && re.test(bare(st))) out.push(`${n.tagName} style="${st.slice(0, 60)}"`);
      for (const a of ['fill', 'stroke', 'stop-color', 'color']) { const v = n.getAttribute(a); if (v && re.test(bare(v))) out.push(`${n.tagName} ${a}="${v}"`); }
    }
  }
  return out;
}, [roots, LITERAL.source]);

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
const phoneProblems = (page, roots) => page.evaluate((roots) => {
  const out = [];
  const seen = (n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden' && n.getBoundingClientRect().width > 1 && n.getBoundingClientRect().height > 1;
  const inSentence = (a) => a.tagName === 'A' && [...a.parentElement.childNodes].some((c) => c !== a && c.nodeType === 3 && c.textContent.trim());
  const wide = document.documentElement.scrollWidth - window.innerWidth;
  if (wide > 0) out.push(`the page scrolls sideways by ${wide}px`);
  for (const r of roots.flatMap((s) => [...document.querySelectorAll(s)])) {
    for (const n of r.querySelectorAll('button, a[href], select, textarea, summary, input:not([type="hidden"]), [role="button"]')) {
      if (!seen(n) || inSentence(n)) continue;
      const b = n.getBoundingClientRect();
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

// ---------------------------------------------------------------- the tests
test('no colour written outside the shell\'s variables in the three pages\' own rules in app.css', () => {
  const { n, out } = ownRuleLiterals();
  assert.ok(n > 60, `found the pages' own rules (${n})`);
  assert.deepEqual(out, []);
});
test('no colour written in the three pages\' screen code (home.js, journey.js, me.js, kpi-tiles.js)', () => {
  const found = ['home', 'journey', 'me', 'kpi-tiles'].flatMap((f) => jsColourLiterals(`web/app/modules/${f}.js`));
  assert.deepEqual(found, []);
});

for (const mod of Object.keys(PAGES)) {
  const cfg = PAGES[mod];
  const fresh = (width, height) => openPage(env, { width, height, touch: phone(width), clock: CLOCK });
  async function finish({ context, errors }, problems) {
    await context.close();
    assert.deepEqual([...new Set(problems)], []);
    assert.deepEqual(errors, []);
  }
  for (const [width, height] of SIZES) {
    for (const [state, dept, role, open, mainSel] of cfg.states) {
      test(`${mod} (${state}) as ${role} at ${width}x${height}: template, colours on the page, axe, phone rules`, async () => {
        const o = await fresh(width, height);
        await go(o.page, mod, dept, role);
        const roots = (open && await open(o.page, width)) || ['#main'];
        await settle(o.page);
        const problems = [
          ...(roots[0] === '#main' ? await templateProblems(o.page, { mod, dock: cfg.dock, state, mainSel, width, walking: false }) : []),
          ...(await domColourLiterals(o.page, roots)).map((p) => `colour: ${p}`),
          ...(await axeFaults(o.page, roots)).map((p) => `axe: ${p}`),
          ...(phone(width) ? await phoneProblems(o.page, roots) : []),
        ];
        await finish(o, problems);
      });
    }

    test(`${mod} at ${width}x${height}, empty (no hospital on this device): template, axe, phone rules`, async () => {
      const o = await fresh(width, height);
      await emptyDevice(o.page);
      await go(o.page, mod, 'wards', 'ward-nurse');
      const problems = [
        ...await templateProblems(o.page, { mod, dock: cfg.dock, state: 'empty', mainSel: cfg.empty, width, walking: false }),
        ...(await axeFaults(o.page, ['#main'])).map((p) => `axe: ${p}`),
        ...(phone(width) ? await phoneProblems(o.page, ['#main']) : []),
      ];
      await finish(o, problems);
    });

    test(`${mod} at ${width}x${height}: one tap by the dock from a module page${phone(width) ? '; with a walk running, the ribbon shows and the main task is still clear of it' : ''}`, async () => {
      const o = await fresh(width, height);
      const problems = [];
      await o.page.evaluate(() => { location.hash = '#/stores'; });
      await o.page.waitForFunction(() => document.documentElement.dataset.route?.startsWith('#/stores'));
      await tap(o.page, `#dock [data-dock="${cfg.dock}"]`, width);
      await o.page.waitForFunction((m) => document.documentElement.dataset.route === `#/${m}`, mod).catch(() => problems.push(`${mod}: the dock's "${cfg.dock}" did not open it`));
      if (phone(width)) {
        await startWalk(o.page);
        await o.page.waitForFunction(() => { const r = document.querySelector('#walk-ribbon'); return r && !r.hidden; });
        const [state, dept, role, , mainSel] = cfg.states[0];
        await go(o.page, mod, dept, role);
        problems.push(...await templateProblems(o.page, { mod, dock: cfg.dock, state, mainSel, width, walking: true }));
      }
      await finish(o, problems);
    });
  }
}
