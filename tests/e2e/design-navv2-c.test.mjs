// Design pass C (4 Dec 2026): the Bed board, Engineering (faults and work orders) and the
// department sheet (the lists in modules/departments.js, drawn by the shell) against the
// navigation v2 template (ospeli/ospeli docs/design/navigation-v2.md). Four checks:
//   1. the template: dock in words, department chip then time then search, Walk one tap away,
//      a running walk shown above the dock, the left rail on a laptop, the sheet's seven departments;
//   2. design tokens: the pages' own CSS rules and JS use the shell's colour variables, no hex or rgb;
//   3. axe-core clean (every WCAG 2.1 A/AA rule, any impact) at 360x640, 390x844 and 1280x800,
//      with example data, with a dialog open and with the department sheet open;
//   4. phones (360 and 390 px): every target at least 44 px, every piece of text at least 15 px,
//      no sideways scroll.
// Fictional data only. The bed board is one module of an operations platform.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole, chooseDepartment } from './helpers.mjs';
import { DEPARTMENTS } from '../../web/app/modules/departments.js';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* skipped below */ }
const NO_AXE = axeSource ? false : 'axe-core is not installed: run npm install --no-save --no-package-lock axe-core@4.14.1';

const CLOCK = '2026-11-09T00:40:00Z';
const VIEWS = [[360, 640], [390, 844], [1280, 800]];
const PHONES = VIEWS.filter(([w]) => w < 900);
const isPhone = (w) => w < 900;

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const route = (page, h) => page.waitForFunction((x) => document.documentElement.dataset.route === x, h);
const go = async (page, h) => { await page.evaluate((x) => { location.hash = x; }, h); await route(page, h); };
const tap = async (page, sel, width) => { const l = page.locator(sel).first(); if (isPhone(width)) await l.tap(); else await l.click(); };
const settle = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});

// ---- the states: each opens one page in one state and returns the area to check ----
const STATES = {
  'beds, example data': async (page) => { await go(page, '#/beds'); await page.waitForSelector('[data-test="bed-grid"] .bed'); return ['#main']; },
  'beds, bed dialog open': async (page, width) => {
    await go(page, '#/beds'); await page.waitForSelector('[data-test="bed-grid"] .bed');
    await tap(page, '[data-test="bed-grid"] .bed', width); await page.waitForSelector('dialog.bed-dialog[open] [data-action]');
    return ['dialog.bed-dialog[open]'];
  },
  'beds, a filter and (phone) Change ward open': async (page, width) => {
    await go(page, '#/beds'); await page.waitForSelector('[data-test="bed-grid"] .bed');
    await tap(page, '[data-filter="occupied"]', width); await page.waitForSelector('[data-filter="occupied"][aria-pressed="true"]');
    if (await page.locator('[data-test="change-ward"] summary').count()) await tap(page, '[data-test="change-ward"] summary', width);
    return ['#main'];
  },
  'beds, Find a bed (patient flow coordinator)': async (page, width) => {
    await go(page, '#/beds'); await setRole(page, 'bed-manager'); await page.waitForSelector('[data-find]');
    await tap(page, '[data-find]', width); await page.waitForSelector('.banner');
    return ['#main'];
  },
  'engineering, report form first (ward nurse)': async (page) => { await go(page, '#/engineering'); await page.waitForSelector('[data-wo]'); return ['#main']; },
  'engineering, next job and queue (facilities technician)': async (page) => {
    await go(page, '#/engineering'); await setRole(page, 'estates-tech'); await page.waitForSelector('[data-test="next-card"] [data-k="main"]'); await page.waitForSelector('[data-wo]');
    return ['#main'];
  },
  'engineering, closing a job ("How did it end?")': async (page, width) => {
    await go(page, '#/engineering'); await setRole(page, 'estates-tech'); await page.waitForSelector('[data-test="next-card"][data-mode="suggest"] [data-k="main"]');
    await tap(page, '[data-test="next-card"] [data-k="main"]', width); await page.waitForSelector('[data-test="close-job"]');
    await tap(page, '[data-test="close-job"]', width); await page.waitForSelector('[data-test="outcomes"] [data-outcome]');
    return ['#main'];
  },
  'engineering, completed work orders': async (page, width) => {
    await go(page, '#/engineering'); await page.waitForSelector('[data-wo]');
    await tap(page, '[data-filter="completed"]', width); await page.waitForSelector('[data-filter="completed"][aria-pressed="true"]');
    return ['#main'];
  },
  'engineering, work-order dialog open': async (page, width) => {
    await go(page, '#/engineering'); await setRole(page, 'ops-manager'); await page.waitForSelector('[data-wo]');
    await tap(page, '[data-wo]', width); await page.waitForSelector('dialog.wo-dialog[open] .actions .btn');
    return ['dialog.wo-dialog[open]'];
  },
  'departments, the sheet open': async (page, width) => {
    await go(page, '#/home');
    await tap(page, '#dept-btn', width); await page.waitForSelector('#dept-sheet[open] [data-dept]');
    return ['#dept-sheet'];
  },
};

// ---- 1. the template ----
for (const [width, height] of VIEWS) {
  for (const [path, h1] of [['#/beds', 'Bed board'], ['#/engineering', 'Faults and work orders']]) {
    test(`template at ${width}x${height}: ${path} sits in the navigation v2 shell`, async () => {
      const { page, context, errors } = await openPage(env, { width, height, clock: CLOCK, touch: isPhone(width), path });
      await page.waitForSelector('#main h1');
      assert.equal(await page.textContent('#main h1'), h1);
      assert.ok((await page.locator('#main .eyebrow').count()) >= 1, 'the page names its module above the heading');
      assert.deepEqual((await page.locator('#dock a').allTextContents()).map((t) => t.trim()), ['Now', 'Journey', 'Walk', 'Maps', 'Me'], 'the dock, in words');
      assert.equal(await page.getAttribute('#dock [data-dock="journey"]', 'aria-current'), 'true', 'the dock says the page belongs to Journey');
      // Top bar: the department chip, then the date and time, then search, left to right.
      const xs = await page.evaluate(() => ['#dept-btn', '#top-time', '#top-search'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, h: r.height }; }));
      assert.ok(xs[0].x < xs[1].x && xs[1].x < xs[2].x, `chip, time, search in order (${xs.map((x) => Math.round(x.x))})`);
      assert.ok(xs.every((x) => Math.abs(x.y + x.h / 2 - (xs[0].y + xs[0].h / 2)) < 12), 'on one row');
      assert.match(await page.getAttribute('#dept-btn', 'aria-label'), /^Department: Wards/);
      const dock = await page.evaluate(() => { const d = document.querySelector('#dock').getBoundingClientRect(); const m = document.querySelector('#main').getBoundingClientRect(); return { d: { x: d.x, w: d.width, h: d.height, bottom: d.bottom }, mx: m.x }; });
      if (isPhone(width)) {
        assert.equal(Math.round(dock.d.h), 68, 'the floating dock is 68 px tall');
        assert.equal(Math.round(height - dock.d.bottom), 12, 'and 12 px from the foot');
      } else {
        assert.ok(dock.d.h > 300 && dock.d.x + dock.d.w <= dock.mx + 1, 'on a laptop the dock is a left rail beside the page');
      }
      // Walk is one tap away.
      await tap(page, '#dock .dock-walk', width);
      await route(page, '#/process/walk');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test(`template at ${width}x${height}: the department sheet lists the seven departments, marks the chosen one in words, and is keyboard reachable`, async () => {
    const { page, context, errors } = await openPage(env, { width, height, clock: CLOCK, touch: isPhone(width), department: null });
    assert.equal(await page.locator('#dept-sheet[open]').count(), 1, 'a first open shows the department sheet');
    assert.deepEqual(await page.locator('#dept-sheet .dept-opt-name').allTextContents(), DEPARTMENTS.map((d) => d.name));
    assert.deepEqual(await page.locator('#dept-sheet .dept-opt-name').allTextContents(),
      ['Imaging', 'Outpatients and clinics', 'Emergency department', 'Pharmacy', 'Laboratory', 'Wards', 'Whole hospital (managers)']);
    await chooseDepartment(page, 'laboratory');
    await page.locator('#dept-btn').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('#dept-sheet[open]');
    const on = page.locator('#dept-sheet .dept-opt.is-on');
    assert.equal(await on.count(), 1);
    assert.equal(await on.getAttribute('data-dept'), 'laboratory');
    assert.match(await on.textContent(), /Chosen/, 'the chosen department is said in words, not by colour alone');
    for (const n of await page.locator('#dept-sheet button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent).trim()))) assert.ok(n.length > 0, 'every button has a name');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('template at 390x844: a running walk shows on the bed board and Engineering, above the dock, clear of the page\'s last line', async () => {
  const { page, context, errors } = await openPage(env, { width: 390, height: 844, touch: true, department: 'imaging', clock: '2026-11-17T09:00:00Z' });
  await go(page, '#/process');
  await page.waitForSelector('[data-test="walk-start"]');
  await page.tap('[data-test="walk-start"]'); await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  await page.tap('[data-test="walk-main"]');
  await page.waitForSelector('[data-test="walk-flash"]');
  await page.tap('[data-test="walk-leave"]');
  for (const h of ['#/beds', '#/engineering']) {
    await go(page, h);
    await page.waitForFunction(() => { const r = document.querySelector('#walk-ribbon'); return r && !r.hidden && r.getBoundingClientRect().height > 0; });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const look = await page.evaluate(() => {
      const r = document.querySelector('#walk-ribbon').getBoundingClientRect();
      const dock = document.querySelector('#dock').getBoundingClientRect();
      const kids = [...document.querySelectorAll('#main *')].filter((e) => e.checkVisibility() && e.getClientRects().length && getComputedStyle(e).position !== 'fixed');
      return { top: r.top, bottom: r.bottom, dockTop: dock.top, last: Math.max(...kids.map((e) => e.getBoundingClientRect().bottom)) };
    });
    assert.ok(look.bottom <= look.dockTop, `${h}: the ribbon sits above the dock`);
    assert.ok(look.last <= look.top + 1, `${h}: the page's last line (${look.last}) ends above the ribbon (${look.top})`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

// ---- 2. design tokens ----
// The CSS rules that belong to these pages only: every selector in the rule names one of their classes.
const OWN = /\.(bed|bed-[\w-]+|board-summary|board-head|waiting-list|waiting-item|ward-[\w-]+|change-ward|banner|banner-[\w-]+|st-[\w-]+|report-form|prio|prio-opt|wo|wo-[\w-]+|sla|sla-over|pr-[\w-]+|repeat|label-link|next-[\w-]+|seg|seg-btn|late-[\w-]+|eng|eng-next|sheet|dept-(?!chip|caret)[\w-]+)(?![\w-])/;
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(white|black|grey|gray|red|green|blue|orange|yellow)\b/;
function ownRules(css) {
  const out = [];
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // Rules inside @media blocks are read too: strip the at-rule heads and keep the inner rules.
  const re = /([^{}@]+)\{([^{}]*)\}/g;
  for (let m; (m = re.exec(flat));) {
    const sels = m[1].trim().split(',').map((s) => s.trim()).filter(Boolean);
    if (sels.length && sels.every((s) => OWN.test(s))) out.push({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2] });
  }
  return out;
}
test('tokens: the pages\' own CSS rules use the shell\'s colour variables, never a hard-coded colour', () => {
  const css = readFileSync(new URL('../../web/app/app.css', import.meta.url), 'utf8');
  const rules = ownRules(css);
  assert.ok(rules.length > 60, `found the pages' rules (${rules.length})`);
  const bad = rules.filter((r) => r.body.split(';').some((d) => COLOUR.test(d.replace(/^[^:]*:/, '')))).map((r) => `${r.sel} { ${r.body.trim()} }`);
  assert.deepEqual(bad, []);
});
test('tokens: beds.js, engineering.js and departments.js set no colour in an inline style', () => {
  for (const f of ['beds.js', 'engineering.js', 'departments.js']) {
    const src = readFileSync(new URL(`../../web/app/modules/${f}`, import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    assert.equal(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(src), false, `${f} names a colour`);
    for (const m of src.matchAll(/style:\s*[`'"]([^`'"]*)/g)) assert.equal(/color|background|border|fill|stroke/.test(m[1]), false, `${f}: inline style "${m[1]}" sets a colour`);
  }
});

// ---- 3 and 4: axe, targets, text and sideways scroll, in every state ----
async function axeFaults(page, include) {
  await settle(page);
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async (inc) => {
    const res = await window.axe.run({ include: inc.map((s) => [s]) }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.flatMap((v) => v.nodes.map((n) => `${v.id} (${v.impact}) ${n.html.slice(0, 140)} | ${(n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 160)}`));
  }, include);
}
const phoneFaults = (page, include) => page.evaluate((inc) => {
  const roots = inc.map((s) => document.querySelector(s)).filter(Boolean);
  const seen = (n) => n.checkVisibility({ visibilityProperty: true }) && n.getClientRects().length && n.getBoundingClientRect().width > 1;
  const name = (n) => `${n.tagName.toLowerCase()}${n.className && typeof n.className === 'string' ? `.${n.className.trim().split(/\s+/).join('.')}` : ''} "${(n.getAttribute('aria-label') || n.textContent).trim().slice(0, 30)}"`;
  const out = [];
  for (const root of roots) {
    for (const n of root.querySelectorAll('a[href], button, select, input, textarea, summary, [role="button"], [tabindex]:not([tabindex="-1"])')) {
      if (!seen(n)) continue;
      // A link inside a sentence is exempt (WCAG 2.5.8 inline); a radio or tick box is measured by its label.
      if (n.matches('a') && n.closest('p, li') && !n.matches('.btn') && n.closest('p, li').textContent.trim() !== n.textContent.trim()) continue;
      const t = n.matches('input[type="radio"], input[type="checkbox"]') && n.closest('label') ? n.closest('label') : n;
      const r = t.getBoundingClientRect();
      if (r.height < 43.5 || r.width < 43.5) out.push(`target ${Math.round(r.width)}x${Math.round(r.height)} ${name(t)}`);
    }
    for (const n of [root, ...root.querySelectorAll('*')]) {
      if (!seen(n)) continue;
      if (![...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
      const px = parseFloat(getComputedStyle(n).fontSize);
      if (px < 14.95) out.push(`text ${px.toFixed(1)}px ${name(n)}`);
    }
  }
  if (document.documentElement.scrollWidth > innerWidth) out.push(`sideways scroll ${document.documentElement.scrollWidth - innerWidth}px`);
  return [...new Set(out)];
}, include);

for (const [width, height] of VIEWS) {
  for (const [state, open] of Object.entries(STATES)) {
    test(`axe at ${width}x${height}: ${state}`, { skip: NO_AXE }, async () => {
      const { page, context, errors } = await openPage(env, { width, height, clock: CLOCK, touch: isPhone(width) });
      const include = await open(page, width);
      const faults = await axeFaults(page, include);
      assert.deepEqual(errors, []);
      await context.close();
      assert.deepEqual(faults, []);
    });
  }
}
for (const [width, height] of PHONES) {
  for (const [state, open] of Object.entries(STATES)) {
    test(`phone at ${width}x${height}: ${state}: 44 px targets, 15 px text, no sideways scroll`, async () => {
      const { page, context, errors } = await openPage(env, { width, height, clock: CLOCK, touch: true });
      const include = await open(page, width);
      await settle(page);
      const faults = await phoneFaults(page, include);
      assert.deepEqual(errors, []);
      await context.close();
      assert.deepEqual(faults, []);
    });
  }
}
