// Navigation-v2 conformance for three module pages: Facilities, Transfers (patient transport and
// vehicles) and Diagnostics (ospeli/ospeli docs/design/navigation-v2.md; swarm 4 Dec 2026, lane B,
// branch design/navv2-b). Each page is opened as every role that works on it, and checked for:
//   2. colours come from the design tokens only: the page's own CSS and JS name no colour;
//   3. axe-core finds no serious or critical WCAG 2.1 A/AA fault at 360, 390 and 1280 px, with the
//      phone set to a light and to a dark colour scheme (the app stays light, issue #159; it must
//      stay clean either way);
//   4. on a phone (360 and 390 px) every control is at least 44 by 44 px and every word at least
//      15 px (the rules of navigation v2; the same measure as tests/e2e/premerge.test.mjs);
//   5. nothing on the first screen (nothing scrolled) that the person came to press sits under the
//      floating dock: the page's main action is wholly clear of the dock and the raised Walk
//      button, or wholly below the first screen. (A long list's later rows run on under a floating
//      dock by design and are reached by scrolling; the page's bottom padding clears the last one.)
// tests/e2e/design-navv2-b.test.mjs (the same branch) checks the shell, coral and the panel-open and
// walking states; this file adds every role, the dark colour scheme and the first-screen dock rule.
// axe-core: npm ci (or npm install --no-save --no-package-lock axe-core@4.14.1). Without it the
// axe part fails and says so. Example data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

const PAGES = [
  { id: 'facilities', roles: ['facilities-assistant', 'facilities-manager'] },
  { id: 'transfers', roles: ['driver', 'transport-coordinator', 'fleet-supervisor'] },
  { id: 'diagnostics', roles: ['lab-reception', 'unit-clerk', 'lab-scientist', 'radiographer', 'diagnostics-manager'] },
];
const CLOCK = '2026-11-10T10:00:00Z';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* reported below */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// 2. Tokens only. A colour is a hex value, rgb()/hsl() or a CSS colour name used as a value. A
// comment is not code ("#155" is an issue number), so comments are taken out first.
const NAMED = /(?:^|[\s:,(])(white|black|red|green|blue|orange|yellow|gr[ae]y|silver|maroon|navy|teal|purple|pink|brown)\s*(?:[;,)}!]|$)/i;
for (const { id } of PAGES) {
  test(`${id}: the page's own CSS and JS name no colour (design tokens only)`, () => {
    const dir = new URL(`../../web/app/modules/${id}/`, import.meta.url);
    const found = [];
    for (const f of readdirSync(dir)) {
      if (!/\.(css|js)$/.test(f)) continue;
      const src = readFileSync(new URL(f, dir), 'utf8');
      const code = f.endsWith('.css') ? src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
        : src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
      code.split('\n').forEach((line, i) => {
        const css = f.endsWith('.css');
        const hex = css ? /#[0-9a-fA-F]{3,8}\b/ : /['"`]#[0-9a-fA-F]{3,8}['"`]|(?:color|background|border|fill|stroke)[^;\n]*#[0-9a-fA-F]{3,8}\b/;
        if (hex.test(line) || /\b(rgba?|hsla?)\(/.test(line) || (css && /:[^;{]*$|:[^;{]*;/.test(line) && NAMED.test(line.split(':').slice(1).join(':')))) found.push(`${f}:${i + 1}: ${line.trim()}`);
      });
    }
    assert.deepEqual(found, [], `colours named outside the tokens:\n${found.join('\n')}`);
  });
}

async function open(width, role, scheme) {
  const phone = width < 900;
  const { page, context, errors } = await openPage(env, { width, height: phone ? (width === 360 ? 740 : 844) : 860, clock: CLOCK, touch: phone });
  if (scheme) await page.emulateMedia({ colorScheme: scheme });
  await setRole(page, role);
  return { page, context, errors };
}
async function go(page, id) {
  const was = await page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
  const here = await page.evaluate(() => location.hash);
  await page.evaluate((h) => { location.hash = h; }, `#/${id}`);
  if (here !== `#/${id}`) await page.waitForFunction((n) => Number(document.documentElement.dataset.drawn || 0) > n, was, { timeout: 15000 }).catch(() => {});
  await page.waitForFunction((h) => document.documentElement.dataset.route === h && !document.querySelector('main [aria-busy="true"]'), `#/${id}`, { timeout: 15000 });
  await page.waitForTimeout(400); // numbers drawn after the frame
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
  await page.evaluate(() => window.scrollTo(0, 0));
}

// 3. axe-core: serious and critical faults, each with its node and summary so a red run says what to fix.
async function axeFaults(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 140)} | ${(n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 160)}`));
  });
}

// 4 and 5, run in the page. Same rules as tests/e2e/premerge.test.mjs for what counts as shown,
// as words and as a control; a link inside a sentence is left out of the tap rule (WCAG 2.5.8).
function measure() {
  const sig = (n) => {
    const t = (n.getAttribute('aria-label') || n.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const p = n.closest('[data-test]');
    return `${n.tagName.toLowerCase()}${n.className && typeof n.className === 'string' ? '.' + n.className.trim().split(/\s+/).join('.') : ''}${p ? ` in [data-test=${p.dataset.test}]` : ''} "${t}"`;
  };
  const shown = (n) => {
    const r = n.getBoundingClientRect(); const s = getComputedStyle(n);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.01;
  };
  const main = document.querySelector('#main');
  const out = { taps: [], text: [], dock: [], sideways: document.documentElement.scrollWidth > innerWidth };
  for (const n of main.querySelectorAll('*')) {
    if (!shown(n)) continue;
    if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.text.push(`${sig(n)} ${getComputedStyle(n).fontSize}`);
  }
  const pressable = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="link"], [role="switch"], [role="checkbox"], [role="radio"], [tabindex]:not([tabindex="-1"])';
  const dock = document.querySelector('#dock');
  const dr = dock && shown(dock) ? dock.getBoundingClientRect() : null;
  const walk = document.querySelector('#dock .dock-walk')?.getBoundingClientRect();
  const hit = (r, b) => b && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
  // 5. The page's main action on the first screen: the first big button (or the driver's main
  // journey button) in reading order. It is wholly clear of the dock and the raised Walk button,
  // or wholly below the first screen (then the person scrolls to it, and the page's bottom
  // padding brings it clear). A long list's later rows run on under the floating dock by design.
  const mainAction = [...main.querySelectorAll('.btn-big, .trf-main')].find((n) => shown(n));
  if (dr && mainAction) {
    const r = mainAction.getBoundingClientRect();
    if (r.top < innerHeight - 0.5 && (hit(r, dr) || hit(r, walk))) out.dock.push(`${sig(mainAction)} top ${Math.round(r.top)}, bottom ${Math.round(r.bottom)}, dock top ${Math.round(dr.top)}, Walk top ${Math.round(walk?.top ?? dr.top)}`);
  }
  for (const n of main.querySelectorAll(pressable)) {
    if (!shown(n) || n.disabled || n.closest('[inert]')) continue;
    let r = n.getBoundingClientRect();
    const inline = n.tagName === 'A' && getComputedStyle(n).display === 'inline' && [...n.parentElement.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim().length > 1);
    if (n.tagName === 'INPUT' && /^(checkbox|radio)$/.test(n.type)) {
      const label = n.closest('label') || (n.id && document.querySelector(`label[for="${CSS.escape(n.id)}"]`));
      if (label) { const l = label.getBoundingClientRect(); if (l.width * l.height > r.width * r.height) r = l; }
    }
    if (!inline && (r.width < 43.5 || r.height < 43.5)) out.taps.push(`${sig(n)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  for (const k of ['taps', 'text', 'dock']) out[k] = [...new Set(out[k])];
  return out;
}

for (const { id, roles } of PAGES) {
  for (const width of [360, 390]) {
    test(`${id} at ${width} px: 44 px targets, 15 px words, nothing under the dock on the first screen, for ${roles.join(', ')}`, { timeout: 180000 }, async () => {
      const bad = [];
      for (const role of roles) {
        const { page, context, errors } = await open(width, role);
        await go(page, id);
        const got = await page.evaluate(measure);
        if (got.sideways) bad.push(`${role}: the page is wider than the phone`);
        for (const k of ['taps', 'text', 'dock']) for (const f of got[k]) bad.push(`${role} ${k}: ${f}`);
        for (const e of errors) bad.push(`${role} console: ${e}`);
        await context.close();
      }
      assert.deepEqual(bad, []);
    });
  }
  test(`${id}: axe-core clean at 360, 390 and 1280 px, light and dark, for ${roles.join(', ')}`, { timeout: 600000 }, async () => {
    assert.ok(axeSource, 'axe-core is not installed: run npm ci');
    const bad = [];
    for (const width of [360, 390, 1280]) {
      for (const scheme of ['light', 'dark']) {
        for (const role of roles) {
          const { page, context } = await open(width, role, scheme);
          await go(page, id);
          for (const f of new Set(await axeFaults(page))) bad.push(`${width} px ${scheme} ${role}: ${f}`);
          await context.close();
        }
      }
    }
    assert.deepEqual(bad, []);
  });
}

// 6. Planned parts sit only inside the page's closed "Coming later" box (navigation v2, Journey; the
// 4 Dec audit; the same rule and wording test as design-navv2-d.test.mjs). Shown text only: text in
// a closed box (a guide rule's "Why this rule", a measure's definition) is not on the screen. Run 7 of lane B found the
// fleet page's "Servicing plan: planned, not built yet." as a loose note.
test('planned parts sit only inside the closed "Coming later" box, for every role on the three pages', { timeout: 300000 }, async () => {
  const bad = [];
  const where = (id, role) => (id === 'transfers' && role === 'fleet-supervisor' ? 'transfers/fleet' : id);
  for (const { id, roles } of PAGES) {
    for (const role of roles) {
      const { page, context } = await open(390, role);
      await go(page, where(id, role));
      for (const f of await page.evaluate(() => {
        const out = [];
        // Inside a closed <details> (other than its summary) is not shown, though Chrome still gives it boxes.
        const folded = (n) => { for (let d = n.closest('details'); d; d = d.parentElement?.closest('details')) if (!d.open && !n.closest('summary')?.parentElement?.isSameNode(d)) return true; return false; };
        const seen = (n) => !!n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden' && !folded(n);
        const walker = document.createTreeWalker(document.querySelector('#main'), NodeFilter.SHOW_TEXT);
        for (let t = walker.nextNode(); t; t = walker.nextNode()) {
          const el = t.parentElement;
          if (!/\bplanned\b[^.]*\bnot built\b|\bnot built yet\b|:\s*planned\b/i.test(t.textContent) || el.closest('.later-box') || !seen(el)) continue;
          out.push(`"${t.textContent.trim().slice(0, 60)}" is outside Coming later`);
        }
        for (const b of document.querySelectorAll('#main .later-box')) if (b.open) out.push('a Coming later box is open on arrival');
        return out;
      })) bad.push(`${where(id, role)} as ${role}: ${f}`);
      await context.close();
    }
  }
  assert.deepEqual(bad, []);
});
