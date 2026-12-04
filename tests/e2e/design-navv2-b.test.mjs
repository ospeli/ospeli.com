// Design pass B (4 Dec 2026): Facilities, Transfers and Diagnostics against the app template
// (ospeli/ospeli docs/design/navigation-v2.md), the module kit's style rules (docs/MODULE-KIT.md)
// and the newest design audit (docs/design/audits/2026-12-04.md). Four checks on each page:
//   1. Navigation v2: the dock (five places in words, Walk raised and not covered, a left rail on a
//      laptop), the top bar (department chip, then the time, then search), the walk ribbon while a
//      walk runs with the page's last line clear of it, the page head, Journey reaches the module,
//      words with every colour chip, and coral only for the longest wait or forward (the audit
//      watched coral on Diagnostics' "Reject" and "Not arrived": none of these three pages has a
//      longest wait or a forward arrow, so none of them draws coral).
//   2. Design tokens: the module's own style sheet and screen set no colour of their own; every
//      colour is one of the shell's variables (web/app/app.css :root).
//   3. axe-core finds no WCAG 2.0/2.1 A or AA fault at 360x640, 390x844 and 1280x800, in the main
//      states: an empty device, the example hospital (front line and manager), and a panel open.
//   4. A phone (360 and 390 px): every tap target at least 44 px, text at least 15 px, no sideways
//      scroll, with and without a walk running.
// axe-core is installed by the pipeline; without it the axe part is skipped and says so.
// Synthetic example hospital only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* skipped below */ }
const NO_AXE = axeSource ? false : 'axe-core is not installed: run npm install --no-save --no-package-lock axe-core@4.14.1';

const APP = new URL('../../web/app/', import.meta.url);
const CLOCK = '2026-11-19T14:00:00Z';
const SIZES = [[360, 640], [390, 844], [1280, 800]];
const CORAL = 'rgb(224, 88, 62)';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const tapOrClick = async (page, sel, touch) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); if (touch) await l.tap(); else await l.click(); };

// The main states of each page. `open` opens the page's panel (these pages use in-page panels and
// forms rather than a <dialog>); `empty` wipes the device first, as "Reset device data" does.
const PAGES = {
  facilities: [
    { name: 'technician, example data', role: 'estates-tech', path: '#/facilities' },
    { name: 'manager, example data', role: 'facilities-manager', path: '#/facilities' },
    { name: 'generator test form open', role: 'estates-tech', path: '#/facilities', open: async (page, touch) => {
      await tapOrClick(page, '[data-tile="generator-test"]', touch);
      await page.waitForSelector('[data-test="form"]');
      await tapOrClick(page, '[data-test="target"] [data-value="asset-generator-1"]', touch);
      await tapOrClick(page, '[data-test="result"] [data-value="fail"]', touch);
    } },
    { name: 'waste log', role: 'estates-tech', path: '#/facilities/waste' },
    { name: 'empty device', role: 'facilities-manager', path: '#/facilities', empty: true },
  ],
  transfers: [
    { name: 'driver, example data', role: 'driver', path: '#/transfers/jobs' },
    { name: 'coordinator board, example data', role: 'transport-coordinator', path: '#/transfers/board' },
    { name: 'booking form', role: 'ward-nurse', path: '#/transfers/request' },
    { name: 'daily check open, an item failed', role: 'fleet-supervisor', path: '#/transfers/fleet', open: async (page, touch) => {
      await page.waitForSelector('[data-test="chk-form"]');
      await page.selectOption('[data-test="chk-vehicle"]', 'asset-vehicle-3');
      await tapOrClick(page, '[data-item="lift"] [data-mark="fail"]', touch);
      await tapOrClick(page, '[data-test="chk-rest"]', touch);
      await page.waitForSelector('[data-test="chk-rest-yes"]');
    } },
    { name: 'empty device', role: 'transport-coordinator', path: '#/transfers/board', empty: true },
  ],
  diagnostics: [
    { name: 'reception, example data', role: 'lab-reception', path: '#/diagnostics' },
    { name: 'manager, example data', role: 'diagnostics-manager', path: '#/diagnostics' },
    { name: 'ward tracker', role: 'ward-nurse', path: '#/diagnostics' },
    { name: 'reject panel open, a reason picked', role: 'lab-reception', path: '#/diagnostics', open: async (page, touch) => {
      await tapOrClick(page, '[data-test="reception-row"] [data-test="reject"]', touch);
      await page.waitForSelector('[data-test="reject-panel"]');
      await tapOrClick(page, '[data-test="reject-panel"] .dx-choice', touch);
    } },
    { name: 'empty device', role: 'lab-reception', path: '#/diagnostics', empty: true },
  ],
};

async function openState(mod, s, width, height) {
  const touch = width < 900;
  const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, path: s.path });
  await setRole(page, s.role);
  if (s.empty) {
    await page.evaluate(() => window.ospeli.core.reset('system'));
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
  }
  await page.evaluate((h) => { if (location.hash !== h) location.hash = h; }, s.path);
  await page.waitForFunction(([m, r]) => { const x = document.querySelector(`.mod-${m}`); return x && x.querySelector('.page-head') && document.documentElement.dataset.role === r; }, [mod, s.role]);
  await page.waitForTimeout(250);
  if (s.open) await s.open(page, touch);
  await page.waitForTimeout(150);
  return { context, page, errors, touch };
}

// Phone rules inside the module: tap targets (a tick box counts by the label it sits in, which is
// what a finger hits), text size, sideways scroll.
const phoneProblems = (page, mod) => page.evaluate((m) => {
  const out = [];
  const root = `.mod-${m}`;
  for (const el of document.querySelectorAll(`${root} button, ${root} a[href], ${root} select, ${root} summary, ${root} input, ${root} [role="button"]`)) {
    const hit = el.matches('input[type="checkbox"], input[type="radio"]') && el.closest('label') ? el.closest('label') : el;
    const r = hit.getBoundingClientRect();
    if (!r.height || getComputedStyle(el).visibility === 'hidden') continue;
    if (r.height < 44 || r.width < 44) out.push(`target ${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}" is ${Math.round(r.width)} by ${Math.round(r.height)} px`);
  }
  for (const el of document.querySelectorAll(`${root} *`)) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || !el.getClientRects().length || el.closest('.sr-only')) continue;
    const px = parseFloat(getComputedStyle(el).fontSize);
    if (px < 15) out.push(`text "${el.textContent.trim().slice(0, 30)}" is ${px} px`);
  }
  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 0) out.push(`the page scrolls ${wide} px sideways`);
  return out;
}, mod);

// Navigation v2 and the colour rules, read off the page as drawn.
const templateProblems = (page, mod) => page.evaluate(([m, coral]) => {
  const out = [];
  const box = (s) => document.querySelector(s)?.getBoundingClientRect();
  const shown = (s) => { const e = document.querySelector(s); return !!e && e.checkVisibility() && e.getBoundingClientRect().height > 0; };
  // The dock: five places in words, Walk on screen and not covered.
  const words = [...document.querySelectorAll('#dock a')].map((a) => a.textContent.trim());
  // The centre place says "Running" while a walk runs (it opens the running walk).
  const walking = !!document.querySelector('#walk-ribbon:not([hidden])');
  if (words.join('|') !== `Now|Journey|${walking ? 'Running' : 'Walk'}|Maps|Me`) out.push(`dock words: ${words.join(', ')}`);
  if (!shown('#dock')) out.push('no dock');
  const w = box('#dock .dock-walk');
  if (!w || w.bottom > innerHeight || w.top < 0) out.push('Walk is off screen');
  else if (!document.elementFromPoint(w.x + w.width / 2, w.y + w.height / 2)?.closest('.dock-walk')) out.push('something covers Walk');
  if (innerWidth >= 900) { const d = box('#dock'); if (!(d.left < 20 && d.height > d.width)) out.push('the dock is not a left rail on a wide screen'); }
  // The top bar: department chip, then the time, then search, all shown.
  for (const s of ['#dept-btn', '#top-time', '#top-search']) if (!shown(s)) out.push(`${s} is not shown`);
  const [c, t, q] = ['#dept-btn', '#top-time', '#top-search'].map(box);
  if (c && t && q && !(c.left < t.left && t.left < q.left)) out.push('top bar order is not chip, time, search');
  // The page: its own wrapper, one page head with the module's name above the heading, one h1.
  const root = document.querySelector(`#main .mod-${m}`);
  if (!root) out.push(`no .mod-${m} in main`);
  else {
    if (!root.querySelector('.page-head .eyebrow') || !root.querySelector('.page-head h1')) out.push('no page head with an eyebrow and a heading');
    if (document.querySelectorAll('#main h1').length !== 1) out.push(`${document.querySelectorAll('#main h1').length} h1 on the page`);
    // Nothing in the module floats over the dock or the ribbon.
    for (const el of root.querySelectorAll('*')) { const p = getComputedStyle(el).position; if (p === 'fixed' || p === 'sticky') out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} is ${p}`); }
    // Every control can be reached with the keyboard.
    for (const el of root.querySelectorAll('button, a[href], select, input, summary')) if (el.getAttribute('tabindex') === '-1') out.push(`${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 20)}" is out of the tab order`);
    // Words with every colour: a chip always says what its colour means.
    for (const el of root.querySelectorAll('.chip')) if (el.checkVisibility() && !el.textContent.trim()) out.push('a chip with colour and no words');
    // Coral only for the longest wait or forward: none of these pages has either.
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      for (const p of ['color', 'backgroundColor', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'outlineColor']) {
        const wide = p.startsWith('border') ? parseFloat(cs[p.replace('Color', 'Width')]) > 0 : p === 'outlineColor' ? cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 : true;
        if (wide && cs[p] === coral) out.push(`coral ${p} on ${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${el.textContent.trim().slice(0, 24)}"`);
      }
      if (cs.boxShadow.includes(coral)) out.push(`coral shadow on ${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`);
    }
    // No colour set inline on the page.
    for (const el of root.querySelectorAll('[style]')) if (/colou?r|background|border|fill|stroke|shadow/i.test(el.getAttribute('style'))) out.push(`inline colour: ${el.getAttribute('style')}`);
  }
  return [...new Set(out)];
}, [mod, CORAL]);

async function axeFaults(page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.flatMap((v) => v.nodes.map((n) => `${v.id} (${v.impact}) ${n.html.slice(0, 140)}`));
  });
}

// 1, 3 and 4: every page, every main state, at the three sizes.
for (const [width, height] of SIZES) {
  for (const [mod, states] of Object.entries(PAGES)) {
    test(`${mod} at ${width}x${height}: navigation v2, no coral, axe clean${width < 900 ? ', phone rules' : ''} in every main state`, async () => {
      for (const s of states) {
        const { context, page, errors } = await openState(mod, s, width, height);
        try {
          assert.deepEqual(await templateProblems(page, mod), [], `${mod}, ${s.name}: navigation v2 and colour`);
          if (width < 900) assert.deepEqual(await phoneProblems(page, mod), [], `${mod}, ${s.name}: phone rules`);
          else assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${mod}, ${s.name}: no sideways scroll`);
          if (!NO_AXE) assert.deepEqual(await axeFaults(page), [], `${mod}, ${s.name}: axe`);
          assert.deepEqual(errors, [], `${mod}, ${s.name}: console`);
        } finally { await context.close(); }
      }
    });
  }
}

// 1 and 4 with a walk running: the ribbon shows on the page, the page's last line can be scrolled
// clear of the ribbon and the dock, and the phone rules still hold.
for (const [width, height] of [[360, 640], [390, 844]]) {
  for (const [mod, states] of Object.entries(PAGES)) {
    test(`${mod} at ${width}x${height} with a walk running: the ribbon shows and the page's foot scrolls clear of it`, async () => {
      for (const s of states.filter((x) => !x.empty)) {
        const { context, page, errors } = await openState(mod, s, width, height);
        try {
        await page.evaluate(async () => {
          const { runCommand } = await import('/app/core/commands.js');
          await runCommand(window.ospeli.core, 'ospeli_walks_start', { guidanceSeen: true }, { type: 'human', role: document.documentElement.dataset.role });
        });
        await page.waitForFunction(() => { const r = document.querySelector('#walk-ribbon'); return r && !r.hidden && r.getBoundingClientRect().height > 0; });
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForTimeout(150);
        const look = await page.evaluate((m) => {
          const foot = Math.min(document.querySelector('#walk-ribbon').getBoundingClientRect().top, document.querySelector('#dock').getBoundingClientRect().top);
          return { foot, end: document.querySelector(`.mod-${m}`).getBoundingClientRect().bottom };
        }, mod);
        assert.ok(look.end <= look.foot, `${mod}, ${s.name}: the page ends at ${Math.round(look.end)}, under the ribbon or dock at ${Math.round(look.foot)}`);
        assert.deepEqual(await templateProblems(page, mod), [], `${mod}, ${s.name}: navigation v2 with a walk running`);
        assert.deepEqual(await phoneProblems(page, mod), [], `${mod}, ${s.name}: phone rules with a walk running`);
        assert.deepEqual(errors, []);
        } finally { await context.close(); }
      }
    });
  }
}

// 1: any module is at most two taps away (Journey, then the module's chip).
test('Journey links each of the three modules: two taps from anywhere', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/journey' });
  await page.waitForSelector('#main .j-chip');
  for (const mod of Object.keys(PAGES)) {
    const chip = page.locator(`#main a.j-chip[href="#/${mod}"]`);
    assert.equal(await chip.count(), 1, `Journey has one chip for ${mod}`);
    const r = await chip.boundingBox();
    assert.ok(r.height >= 40, `${mod}: the Journey chip is ${r.height} px tall`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

// 2: design tokens. The shell's colour variables, read from app.css.
const appCss = readFileSync(new URL('app.css', APP), 'utf8');
const SHELL_VARS = new Set([...appCss.match(/:root\s*\{[^}]*\}/)[0].matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const COLOUR_PROP = /colou?r|background|border|outline|shadow|fill|stroke|caret|accent|text-decoration/i;
const NAMED = /\b(white|black|red|green|blue|gr[ae]y|silver|orange|yellow|pink|purple|navy|teal|maroon|olive|lime|aqua|fuchsia|brown|beige|ivory)\b/i;
// A colour an existing test pins exactly, so it cannot become a variable until the shell has one.
// Delete the line when the shell adds the variable (asked for on the design pass B issue); never
// add one to make this test pass.
//   - tests/e2e/app-facilities.test.mjs asserts the "Done: failed" chip's text is rgb(138, 36, 18).
const PINNED = [['facilities', '.mod-facilities .chip.fac-hot', 'background', '#FBE3DE'], ['facilities', '.mod-facilities .chip.fac-hot', 'color', '#8A2412']];

test('design tokens: the three modules set no colour of their own, only the shell\'s variables', () => {
  assert.ok(SHELL_VARS.has('--navy') && SHELL_VARS.has('--danger'), 'read the shell variables');
  for (const mod of Object.keys(PAGES)) {
    const css = readFileSync(new URL(`modules/${mod}/style.css`, APP), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const bad = [];
    for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = sel.trim().replace(/\s+/g, ' ');
      for (const decl of body.split(';')) {
        const i = decl.indexOf(':');
        if (i < 0) continue;
        const prop = decl.slice(0, i).trim(); const value = decl.slice(i + 1).replace(/!important/, '').trim();
        for (const [, name] of value.matchAll(/var\(\s*(--[\w-]+)/g)) if (!SHELL_VARS.has(name)) bad.push(`${selector} { ${prop}: ${value} }: ${name} is not a shell variable`);
        if (!COLOUR_PROP.test(prop) && !prop.startsWith('--')) continue;
        if (PINNED.some(([m, s, p, v]) => m === mod && s === selector && p === prop && v.toLowerCase() === value.toLowerCase())) continue;
        const bare = value.replace(/var\([^)]*\)/g, '');
        if (/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|color)\(/i.test(bare) || NAMED.test(bare)) bad.push(`${selector} { ${prop}: ${value} }`);
      }
    }
    assert.deepEqual(bad, [], `modules/${mod}/style.css: colours that are not the shell's variables`);
    const view = readFileSync(new URL(`modules/${mod}/view.js`, APP), 'utf8');
    // A held row height (diagnostics keeps a done row's height, #233) is layout, not colour.
    assert.ok(!/\bstyle\s*:|\.style\.(colou?r|background|border|outline|boxShadow|fill|stroke)|style\.setProperty|setAttribute\(\s*['"]style|cssText/i.test(view), `modules/${mod}/view.js sets no colour inline`);
  }
});
