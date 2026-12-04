// Navigation-v2 conformance for three pages: the bed board (#/beds), Engineering (#/engineering)
// and Departments (the department sheet opened from the top bar's chip). Swarm 4 Dec 2026, branch
// design/navv2-c, ospeli/ospeli#288; the template is ospeli/ospeli docs/design/navigation-v2.md, the latest check of it
// docs/design/audits/2026-12-04.md. Four checks, each of which can fail:
//   1. Tokens only: the page's own rules in app.css, and the page's own module file, name no colour
//      by its value (no #hex, rgb() or hsl()); colours come from the :root design tokens.
//   2. axe-core: no WCAG 2.1 A/AA fault of any impact at 360, 390 and 1280 px, with the phone set to
//      light and to dark (the app is "only light" until the dark theme, #160, so dark must change
//      nothing a checker sees).
//   3. Phones (360 and 390 px): every control on the page is at least 44 by 44 px (a link inside a
//      sentence is exempt, as WCAG 2.5.8 exempts it), and every piece of text is at least 15 px.
//   4. The first screen: with nothing scrolled, no control sits under the floating dock (the raised
//      Walk button included). A control that starts above the dock's top ends above it too; only a
//      tile taller than a button (a bed in the grid that scrolls) may run on under the dock, and then
//      at least 44 px of it shows. A tap at the centre of what shows lands on the control. A control
//      that starts below the dock's top is off the first screen and is reached by scrolling.
// Each page is checked in the states a person meets first: the ward nurse and the patient flow
// coordinator on the bed board, the ward nurse (fault report) and the facilities technician (the
// queue) on Engineering, a first open and a later open from the chip for Departments.
// Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* skipped below */ }
const NO_AXE = axeSource ? false : 'axe-core is not installed: run npm ci';

const ROOT = new URL('../../web/app/', import.meta.url);
const CLOCK = '2026-11-10T10:00:00Z';
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/;

// What each page owns: its module file and the classes its own rules in app.css are written for.
// A rule counts as the page's own when its selector names one of these classes. Shared rules (the
// button, the card, the plain chip, the sheet's backdrop) are not here: they belong to every page.
const PAGES = {
  beds: { file: 'modules/beds.js', classes: /\.(?:board-[\w-]+|waiting-[\w-]+|ward-[\w-]+|change-ward|banner(?:-[\w-]+)?|bed(?:-[\w-]+)?|st-[\w-]+)\b/ },
  engineering: { file: 'modules/engineering.js', classes: /\.(?:report-form|prio(?:-[\w-]+)?|wo(?:-[\w-]+)?|sla(?:-[\w-]+)?|pr-[\w-]+|repeat|label-link|next-[\w-]+|seg(?:-[\w-]+)?|late-[\w-]+)\b/ },
  departments: { file: 'modules/departments.js', classes: /\.dept-[\w-]+\b/ },
};

// app.css as rules: selector and declarations, nested @media rules included, :root left out (the tokens).
function cssRules(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(src))) {
    const sel = m[1].replace(/@media[^{]*\{/g, '').trim().replace(/^.*\{/, '').trim();
    if (!sel || /^:root\b/.test(sel) || sel.startsWith('@')) continue;
    out.push({ sel, body: m[2].trim() });
  }
  return out;
}
const CSS = cssRules(readFileSync(new URL('app.css', ROOT), 'utf8'));
const code = (file) => readFileSync(new URL(file, ROOT), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

for (const [name, own] of Object.entries(PAGES)) {
  test(`${name}: tokens only, no colour named by its value in the page's own rules or module file`, () => {
    const rules = CSS.filter((r) => own.classes.test(r.sel));
    assert.ok(rules.length > 3, `the page's own rules were found in app.css (${rules.length})`);
    const bad = rules.filter((r) => r.body.split(';').some((d) => !/^\s*--/.test(d) && COLOUR.test(d))).map((r) => `${r.sel} { ${r.body} }`);
    assert.deepEqual(bad, [], 'the page\'s own rules use var(--token) for every colour');
    const lines = code(own.file).split('\n').filter((l) => COLOUR.test(l)).map((l) => l.trim());
    assert.deepEqual(lines, [], `${own.file} names no colour by its value`);
  });
}

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const phone = (w) => w < 900;
const HEIGHT = { 360: 740, 390: 844, 1280: 860 };

// Open one state of one page. Returns the page and the CSS selector of the part that is the page's own.
const STATES = [
  { page: 'beds', state: 'ward nurse', async open(page) { await go(page, '#/beds'); await page.waitForSelector('[data-test="bed-grid"] .bed'); return '#main'; } },
  { page: 'beds', state: 'patient flow coordinator', async open(page) { await setRole(page, 'bed-manager'); await go(page, '#/beds'); await page.waitForSelector('[data-test="bed-grid"] .bed'); return '#main'; } },
  { page: 'engineering', state: 'ward nurse (fault report)', async open(page) { await go(page, '#/engineering'); await page.waitForSelector('#main .report-form'); return '#main'; } },
  { page: 'engineering', state: 'facilities technician (queue)', async open(page) { await setRole(page, 'estates-tech'); await go(page, '#/engineering'); await page.waitForSelector('#main [data-test="wo-queue"]'); return '#main'; } },
  { page: 'departments', state: 'first open', department: null, async open(page) { await page.waitForSelector('#dept-sheet[open] [data-dept]'); return '#dept-sheet'; } },
  { page: 'departments', state: 'from the chip', async open(page) { await page.locator('#dept-btn').click(); await page.waitForSelector('#dept-sheet[open] [data-dept]'); return '#dept-sheet'; } },
];

async function go(page, hash) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForFunction((h) => document.documentElement.dataset.route === h, hash);
}

async function settle(page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(150);
}

async function axeFaults(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.flatMap((v) => v.nodes.map((n) => `${v.id} (${v.impact}): ${n.html.slice(0, 140)} | ${(n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 160)}`));
  });
}

// Every visible control in the page's own part: its box, its words, whether it is a link inside a
// sentence, and what a tap at its centre lands on. Also the dock's top (the raised Walk included).
const measure = (page, scope) => page.evaluate((scopeSel) => {
  const root = document.querySelector(scopeSel);
  const dock = document.querySelector('#dock');
  let dockTop = Infinity;
  if (dock && getComputedStyle(dock).position === 'fixed' && getComputedStyle(dock).display !== 'none' && !document.querySelector('dialog[open]')) {
    for (const x of [dock, ...dock.querySelectorAll('*')]) { const b = x.getBoundingClientRect(); if (b.height) dockTop = Math.min(dockTop, b.top); }
  }
  const shown = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[hidden], .sr-only, .visually-hidden')
    // Inside a closed <details> only its summary shows.
    && !(el.closest('details:not([open])') && !el.closest('details:not([open]) > summary')); };
  const label = (el) => (el.getAttribute('aria-label') || el.textContent || el.name || el.id || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
  // A tap at the centre of the part of the control that shows above the dock (or the screen's foot).
  const limit = Math.min(dockTop, innerHeight);
  const tapAt = (el, r) => {
    const top = Math.max(r.top, 0); const bottom = Math.min(r.bottom, limit);
    if (bottom - top < 1) return { onIt: null, hit: null };
    const hit = document.elementFromPoint(r.left + r.width / 2, (top + bottom) / 2);
    return { onIt: !!hit && (hit === el || el.contains(hit) || (el.labels ? [...el.labels].some((l) => l.contains(hit)) : false)), hit: hit ? `${hit.tagName.toLowerCase()}.${[...hit.classList].join('.')}` : null };
  };
  const inSentence = (el) => el.tagName === 'A' && getComputedStyle(el).display === 'inline'
    && [...el.parentElement.childNodes].some((n) => n !== el && n.nodeType === 3 && n.textContent.trim());
  const controls = [...root.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [tabindex]:not([tabindex="-1"])')]
    .filter(shown).filter((el) => !(el.tagName === 'INPUT' && ['radio', 'checkbox'].includes(el.type) && el.closest('label')))
    .map((el) => {
      // A radio or tick box inside its label is tapped through the label: the label is the target.
      const r = el.getBoundingClientRect();
      return { name: label(el), w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), inline: inSentence(el), ...tapAt(el, r) };
    });
  for (const l of root.querySelectorAll('label')) {
    if (!shown(l) || !l.querySelector('input[type="radio"], input[type="checkbox"]')) continue;
    const r = l.getBoundingClientRect();
    controls.push({ name: label(l), w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), inline: false, ...tapAt(l, r) });
  }
  const small = [...root.querySelectorAll('*')].filter((n) => shown(n) && [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95)
    .map((n) => `${n.tagName.toLowerCase()}.${[...n.classList].join('.')} "${n.textContent.trim().slice(0, 30)}" ${parseFloat(getComputedStyle(n).fontSize).toFixed(1)} px`);
  return { vh: innerHeight, scrollY, dockTop: Math.round(dockTop), controls, small, wide: document.documentElement.scrollWidth > innerWidth };
}, scope);

for (const width of [360, 390, 1280]) {
  for (const scheme of ['light', 'dark']) {
    for (const s of STATES) {
      test(`${width} px, phone set to ${scheme}: ${s.page}, ${s.state}`, async () => {
        const { context, page, errors } = await openPage(env, { width, height: HEIGHT[width], clock: CLOCK, touch: phone(width), department: s.department === null ? null : 'wards' });
        await page.emulateMedia({ colorScheme: scheme });
        const scope = await s.open(page);
        await settle(page);
        const m = await measure(page, scope);
        const problems = [];
        if (m.wide) problems.push('the page is wider than the screen');
        if (phone(width)) {
          for (const c of m.controls) if (!c.inline && (c.w < 44 || c.h < 44)) problems.push(`target "${c.name}" is ${c.w} by ${c.h} px (44 by 44 or more)`);
          for (const t of m.small) problems.push(`text under 15 px: ${t}`);
          assert.ok(scope === '#dept-sheet' || m.dockTop < m.vh, `the dock floats over the page on a phone (top ${m.dockTop}, screen ${m.vh})`);
        }
        assert.equal(m.scrollY, 0, 'nothing was scrolled');
        // The first screen ends at the dock's top on a phone (at the screen's foot where there is no
        // dock). A control that starts on it either ends above the dock, or (a tall tile in a grid
        // that scrolls) shows at least 44 px above it; and a tap at the centre of what shows lands on it.
        const limit = Math.min(m.dockTop, m.vh);
        for (const c of m.controls) {
          if (c.top >= limit || c.bottom <= 0) continue;
          if (c.bottom > m.dockTop && m.dockTop - Math.max(c.top, 0) < 44) problems.push(`"${c.name}" at ${c.top} to ${c.bottom} px sits under the dock (its top is ${m.dockTop}) on the first screen, ${m.dockTop - Math.max(c.top, 0)} px of it showing`);
          else if (!c.onIt) problems.push(`"${c.name}": a tap at the centre of what shows lands on ${c.hit}, not on it`);
        }
        if (!NO_AXE) for (const f of await axeFaults(page)) problems.push(`axe: ${f}`);
        assert.deepEqual(problems, []);
        assert.deepEqual(errors, []);
        await context.close();
      });
    }
  }
}
