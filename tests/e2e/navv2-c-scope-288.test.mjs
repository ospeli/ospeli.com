// Design pass C scope (ospeli/ospeli#288, lead read 4 Dec 18:30 ET): pass C gave the bed board's and
// Engineering's chips new colours from the shell's tokens. Those colours must stay on those two pages.
// Transfers and Clinics share the .chip rule, so this checks, at 390 px with the phone set to light
// and to dark:
//   1. every Transfers and Clinics chip has the colour and background it has on main (d7077df, before
//      pass C), from a fixed table read on main;
//   2. a chip with a bed board or Engineering class (.chip.pr-*, .chip.wo-*, .chip.repeat, .chip.st-<bed
//      state>, .sla-over) placed inside Transfers or Clinics looks like a plain chip there: the pass C
//      colours are scoped to the bed board and Engineering;
//   3. on the bed board and Engineering those classes still take their own colours;
//   4. every chip on Transfers and Clinics, and the white words on navy on these pages, read at 4.5:1
//      or better;
//   5. axe-core clean (WCAG 2.1 A/AA, any impact) on Transfers and Clinics at 360, 390 and 1280 px.
// Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* skipped below */ }
const NO_AXE = axeSource ? false : 'axe-core is not installed: run npm install --no-save --no-package-lock axe-core@4.14.1';

const CLOCK = '2026-11-10T14:00:00Z';
const SCHEMES = ['light', 'dark'];
const NAVY = 'rgb(11, 47, 78)';
const WHITE = 'rgb(255, 255, 255)';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const go = async (page, h) => {
  await page.evaluate((x) => { location.hash = x; }, h);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x, h);
};

// Main's colours for each chip on Transfers and Clinics (read on d7077df at 390 px, light and dark the same).
const MAIN = {
  'chip': [NAVY, 'rgb(238, 242, 245)'],
  'chip trf-when': [NAVY, 'rgb(238, 242, 245)'],
  'chip trf-when is-booked': ['rgb(92, 59, 0)', 'rgb(253, 240, 217)'],
  'chip trf-due': ['rgb(92, 59, 0)', 'rgb(253, 240, 217)'],
  'chip trf-ok': ['rgb(11, 74, 58)', 'rgb(221, 241, 234)'],
  'chip trf-st st-assigned': [NAVY, 'rgb(238, 242, 245)'],
  'chip trf-st st-on-the-way': [NAVY, 'rgb(220, 230, 239)'],
  'chip trf-vst st-free': ['rgb(11, 74, 58)', 'rgb(221, 241, 234)'],
  'chip trf-vst st-on-job': [NAVY, 'rgb(220, 230, 239)'],
  'chip cl-sst st-planned': [NAVY, 'rgb(238, 242, 245)'],
};

const PAGES = [
  ['transport-coordinator', ['#/transfers/board', '#/transfers/request', '#/transfers/fleet'], '.trf'],
  ['driver', ['#/transfers/jobs'], '.trf'],
  ['outpatient-manager', ['#/clinics/summary', '#/clinics/referrals', '#/clinics/queue'], '.cl'],
];

// The bed board's and Engineering's own chip classes that pass C coloured.
const SCOPED = ['chip pr-urgent', 'chip pr-high', 'chip pr-routine', 'chip wo-completed', 'chip wo-started', 'chip wo-team', 'chip repeat',
  ...['occupied', 'expected-discharge', 'vacated', 'cleaning', 'available', 'allocated', 'out-of-service'].map((s) => `chip st-${s}`)];

// In the page: the colours of an element, its contrast against its own (or nearest painted) background.
async function inPageTools(page) {
  await page.evaluate(() => {
    const rgb = (s) => {
      let m = s.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/);
      if (m) return [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]];
      m = s.match(/^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)$/);
      if (m) return [m[1] * 255, m[2] * 255, m[3] * 255, m[4] == null ? 1 : +m[4]];
      throw new Error(`colour not understood: ${s}`);
    };
    const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] > 0) return c; } return [255, 255, 255, 1]; };
    window.__c = {
      look: (el) => { const s = getComputedStyle(el); return { color: s.color, bg: s.backgroundColor, border: s.borderTopColor, shadow: s.boxShadow }; },
      ratio: (el) => { const a = lum(rgb(getComputedStyle(el).color)); const b = lum(bgOf(el)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); },
    };
  });
}

for (const scheme of SCHEMES) {
  test(`Transfers and Clinics (${scheme}, 390 px): every chip has main's colours, reads at 4.5:1, and bed board or Engineering chip colours do not reach it`, async () => {
    const { page, context, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
    try {
      await page.emulateMedia({ colorScheme: scheme });
      let checked = 0;
      for (const [role, hashes, root] of PAGES) {
        await setRole(page, role);
        for (const h of hashes) {
          await go(page, h);
          await page.waitForSelector(`#main ${root}[data-screen="${h.split('/').pop()}"]`);
          await inPageTools(page);
          // 1 and 4: the page's own chips.
          const rows = await page.evaluate((r) => [...document.querySelectorAll(`#main ${r} .chip, #main ${r} .chip-btn`)].map((el) => ({
            cls: [...el.classList].join(' '), text: el.textContent.trim().slice(0, 40), ...window.__c.look(el), ratio: window.__c.ratio(el) })), root);
          for (const x of rows) {
            assert.ok(x.ratio >= 4.5, `${h} "${x.text}" (${x.cls}): contrast ${x.ratio.toFixed(2)}:1 is under 4.5:1`);
            if (MAIN[x.cls]) { assert.deepEqual([x.color, x.bg], MAIN[x.cls], `${h} "${x.text}" (${x.cls}) has main's colours`); checked++; }
          }
          // 2: a bed board or Engineering chip class placed here looks like a plain chip.
          const probes = await page.evaluate(([r, classes]) => {
            const host = document.querySelector(`#main ${r}`);
            const box = document.createElement('div');
            const make = (cls, tag = 'span') => { const e = document.createElement(tag); e.className = cls; e.textContent = 'Probe'; box.append(e); return e; };
            const plain = make('chip'); const plainText = make('');
            const made = classes.map((c) => [c, make(c), plain]).concat([['sla-over', make('sla-over'), plainText]]);
            host.append(box);
            const res = made.map(([cls, el, base]) => ({ cls, ...window.__c.look(el), want: window.__c.look(base) }));
            box.remove();
            return res;
          }, [root, SCOPED]);
          for (const p of probes) {
            const { cls, want, ...got } = p;
            assert.deepEqual(got, want, `${h}: ".${cls.replace(/ /g, '.')}" inside ${root} takes bed board or Engineering colours (should look like a plain ${cls === 'sla-over' ? 'line' : 'chip'})`);
          }
        }
      }
      assert.ok(checked >= 20, `at least 20 chips checked against main's colours (checked ${checked})`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test(`bed board and Engineering (${scheme}, 390 px): their chips keep their own colours; white words on navy read at 4.5:1`, async () => {
    const { page, context, errors } = await openPage(env, { width: 390, height: 844, clock: '2026-11-09T00:40:00Z', touch: true });
    try {
      await page.emulateMedia({ colorScheme: scheme });
      const plainChip = async (sel) => page.evaluate((s) => {
        const host = document.querySelector(s); const e = document.createElement('span'); e.className = 'chip'; host.append(e);
        const bg = getComputedStyle(e).backgroundColor; e.remove(); return bg;
      }, sel);
      // Bed board: a bed's state chip.
      await go(page, '#/beds'); await page.waitForSelector('[data-test="bed-grid"] .bed .chip');
      await inPageTools(page);
      const plain = await plainChip('[data-test="bed-grid"]');
      const bedChips = await page.evaluate(() => [...document.querySelectorAll('[data-test="bed-grid"] .bed:not(.dim) .chip[class*="st-"]')].map((el) => ({ cls: el.className, bg: getComputedStyle(el).backgroundColor, ratio: window.__c.ratio(el) })));
      assert.ok(bedChips.length > 0, 'the bed grid has state chips');
      assert.ok(bedChips.some((c) => c.bg !== plain), 'bed state chips take the bed board\'s colours, not a plain chip\'s');
      for (const c of bedChips) assert.ok(c.ratio >= 4.5, `${c.cls}: contrast ${c.ratio.toFixed(2)}:1`);
      // Engineering: the work-order dialog's priority and state chips.
      await setRole(page, 'ops-manager');
      await go(page, '#/engineering'); await page.waitForSelector('[data-wo]');
      await page.locator('[data-wo]').first().tap(); await page.waitForSelector('dialog.wo-dialog[open] .chip');
      await inPageTools(page);
      const woPlain = await plainChip('dialog.wo-dialog[open]');
      const woChips = await page.evaluate(() => [...document.querySelectorAll('dialog.wo-dialog[open] .chip')].map((el) => ({ cls: el.className, bg: getComputedStyle(el).backgroundColor, ratio: window.__c.ratio(el) })));
      const pr = woChips.find((c) => /pr-/.test(c.cls));
      assert.ok(pr && pr.bg !== woPlain, 'the work order\'s priority chip takes Engineering\'s colours');
      for (const c of woChips) assert.ok(c.ratio >= 4.5, `${c.cls}: contrast ${c.ratio.toFixed(2)}:1`);
      await page.keyboard.press('Escape');
      // White words on navy: the technician's view switch and the department sheet's "Chosen".
      await setRole(page, 'estates-tech');
      await go(page, '#/engineering'); await page.waitForSelector('.seg-btn[aria-pressed="true"]');
      await page.locator('#dept-btn').press('Enter'); await page.waitForSelector('#dept-sheet[open] .dept-opt-on');
      await inPageTools(page);
      const onNavy = await page.evaluate(() => [...document.querySelectorAll('.seg-btn[aria-pressed="true"], #dept-sheet .dept-opt-on')].map((el) => ({ cls: el.className, color: getComputedStyle(el).color, bg: getComputedStyle(el).backgroundColor, ratio: window.__c.ratio(el) })));
      assert.ok(onNavy.length >= 2, 'the view switch and "Chosen" are on screen');
      for (const x of onNavy) {
        assert.deepEqual([x.color, x.bg], [WHITE, NAVY], `${x.cls}: white words on navy with the phone set to ${scheme}`);
        assert.ok(x.ratio >= 4.5, `${x.cls}: contrast ${x.ratio.toFixed(2)}:1`);
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

// 5. axe on Transfers and Clinics, the pages that share .chip with the bed board and Engineering.
for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  test(`axe at ${width}x${height}: Transfers and Clinics`, { skip: NO_AXE }, async () => {
    const { page, context, errors } = await openPage(env, { width, height, clock: CLOCK, touch: width < 900 });
    try {
      const faults = [];
      for (const [role, hashes, root] of PAGES) {
        await setRole(page, role);
        for (const h of hashes) {
          await go(page, h);
          await page.waitForSelector(`#main ${root}[data-screen="${h.split('/').pop()}"]`);
          await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
          if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
          const v = await page.evaluate(async () => {
            const res = await window.axe.run({ include: [['#main']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
            return res.violations.flatMap((x) => x.nodes.map((n) => `${x.id} (${x.impact}) ${n.html.slice(0, 140)}`));
          });
          faults.push(...v.map((f) => `${h}: ${f}`));
        }
      }
      assert.deepEqual(faults, [], 'axe finds nothing on Transfers and Clinics');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
