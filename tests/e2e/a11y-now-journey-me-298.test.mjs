// ospeli/ospeli#298, accessibility part: Now, Journey and Me (with Me's Data and audit page, where the
// weekly files are) on a phone, at 360x640 and 390x844. Carried over from the 5 Dec design pass E test
// (design/navv2-e-main, never merged) and set on today's main, with the January pilot's own set-up:
// Example Polyclinic at Outpatients, as the Clinic receptionist and as the Outpatient manager, and the
// example hospital as a ward nurse. Each page is checked as it opens and again with every fold-out
// box on it open (Journey's "All pages" and "Coming later", Data's notes), and Now with a key
// number's definition open (the COO). On each:
//   - axe-core (WCAG 2.0/2.1 A and AA) finds nothing on the whole page;
//   - everything a finger can press is at least 44 by 44 px (a tick box with its label; a link inside
//     a sentence is left out), as tests/e2e/premerge.test.mjs counts it;
//   - every piece of text is at least 15 px;
//   - the page does not scroll sideways.
// Fixed clock; synthetic examples only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday morning at the example sites: clinics running
const SIZES = [[360, 640], [390, 844]];
const PAGES = ['#/home', '#/journey', '#/me', '#/data'];

const SETUPS = [
  { name: 'Example Polyclinic, Clinic receptionist', example: 'polyclinic', department: 'outpatients', role: 'clinic-receptionist' },
  { name: 'Example Polyclinic, Outpatient manager', example: 'polyclinic', department: 'outpatients', role: 'outpatient-manager' },
  { name: 'example hospital, ward nurse', example: 'hospital', department: 'wards', role: 'ward-nurse' },
];

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const settle = async (page) => {
  await page.waitForTimeout(300); // a page that fills its cards in after its first frame
  // A message fading in or out is part way between two colours; wait until nothing moves (at most 4 s).
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
};

// Open a page by its address and wait for it to be drawn afresh.
async function go(page, hash) {
  const was = await page.evaluate(() => ({ n: Number(document.documentElement.dataset.drawn || 0), hash: location.hash }));
  await page.evaluate((h) => { location.hash = h; }, hash);
  if (was.hash !== hash) await page.waitForFunction(([h, n]) => document.documentElement.dataset.route === h && Number(document.documentElement.dataset.drawn || 0) > n, [hash, was.n]);
  await page.waitForSelector('#main h1');
  await settle(page);
}

// Runs in the page: what is too small, or too wide, named by the kind of element and where it is.
function inspect() {
  const sig = (n) => {
    const cls = [...n.classList].sort().slice(0, 4).join('.');
    const type = n.getAttribute('type') || n.getAttribute('role');
    const words = (n.textContent || n.value || n.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    return `${n.tagName.toLowerCase()}${type ? `[${type}]` : ''}${cls ? `.${cls}` : n.id ? `#${n.id}` : ''} "${words}"`;
  };
  const shown = (n) => {
    const r = n.getBoundingClientRect(); const s = getComputedStyle(n);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.01;
  };
  const out = [];
  let targets = 0;
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (over > 0) out.push(`the page scrolls sideways by ${over}px`);
  for (const n of document.querySelectorAll('body *')) {
    if (!shown(n) || n.closest('.sr-only')) continue;
    if (![...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
    const px = parseFloat(getComputedStyle(n).fontSize);
    if (px < 14.95) out.push(`text ${sig(n)} is ${px}px`);
  }
  const pressable = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="link"], [role="switch"], [role="checkbox"], [role="radio"], [tabindex]:not([tabindex="-1"])';
  for (const n of document.querySelectorAll(pressable)) {
    if (!shown(n) || n.disabled || n.closest('[inert]')) continue;
    // A link inside a sentence is as tall as its line (the exception WCAG 2.5.8 makes).
    if (n.tagName === 'A' && getComputedStyle(n).display === 'inline' && [...n.parentElement.childNodes].some((c) => c !== n && c.nodeType === 3 && c.textContent.trim().length > 1)) continue;
    targets += 1;
    let r = n.getBoundingClientRect();
    if (n.tagName === 'INPUT' && /^(checkbox|radio)$/.test(n.type)) {
      const label = n.closest('label') || (n.id && document.querySelector(`label[for="${CSS.escape(n.id)}"]`));
      if (label) { const l = label.getBoundingClientRect(); if (l.width * l.height > r.width * r.height) r = l; }
    }
    if (r.width < 43.5 || r.height < 43.5) out.push(`target ${sig(n)} is ${Math.round(r.width)}x${Math.round(r.height)}px`);
  }
  // Nothing to press means nothing was checked: the page did not draw.
  if (targets < 5) out.push(`only ${targets} things to press on the page`);
  return out;
}

async function axeFaults(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.flatMap((v) => v.nodes.map((node) => `axe ${v.id} (${v.impact}) ${node.target.join(' ')} | ${node.html.slice(0, 100)} | ${(node.failureSummary || '').replace(/\s+/g, ' ').slice(0, 140)}`));
  });
}

const check = async (page, where) => [...(await axeFaults(page)), ...(await page.evaluate(inspect))].map((p) => `${where}: ${p}`);

// Every fold-out box on the page opened, as a person would to read it all.
const openFolds = (page) => page.evaluate(() => { for (const d of document.querySelectorAll('#main details:not([open])')) d.open = true; });

for (const [width, height] of SIZES) {
  for (const s of SETUPS) {
    test(`#298 ${s.name} at ${width}x${height}: Now, Journey, Me and Data pass axe, 44 px targets, 15 px text, no sideways scroll`, { timeout: 180000 }, async () => {
      const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, locale: 'en-GB', timezoneId: 'UTC', example: s.example, department: s.department });
      await setRole(page, s.role);
      const problems = [];
      const site = (await page.textContent('.hospital-name')).trim();
      if (s.example === 'polyclinic' && site !== 'Example Polyclinic') problems.push(`the top bar names "${site}", not Example Polyclinic`);
      for (const route of PAGES) {
        await go(page, route);
        problems.push(...await check(page, route));
        // Me's Data and audit page holds the weekly files (#426).
        if (route === '#/data' && !(await page.locator('[data-test="week-pool"]').count())) problems.push('#/data: no weekly files card');
        if (await page.locator('#main details:not([open])').count()) {
          await openFolds(page);
          await settle(page);
          problems.push(...await check(page, `${route} (every fold-out open)`));
        }
      }
      await context.close();
      assert.deepEqual([...new Set(problems)], []);
      assert.deepEqual(errors, []);
    });
  }

  test(`#298 Now as the COO at ${width}x${height}, a key number's definition open: axe, 44 px targets, 15 px text, no sideways scroll`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, locale: 'en-GB', timezoneId: 'UTC', department: 'whole-hospital' });
    await setRole(page, 'coo');
    await go(page, '#/home');
    const tile = page.locator('[data-test="now-keys"] .kpi').first();
    await tile.scrollIntoViewIfNeeded();
    await tile.tap();
    await page.waitForSelector('dialog.kpi-dialog[open]');
    await settle(page);
    const problems = await check(page, '#/home (key number open)');
    await context.close();
    assert.deepEqual([...new Set(problems)], []);
    assert.deepEqual(errors, []);
  });
}

// The checks themselves: a too-small button, too-small words, a box without a name and a too-wide
// strip put on Me are each found, so a green run above means the pages were looked at.
test('#298 the checks find a planted fault of each kind', async () => {
  const { context, page } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/me' });
  await page.waitForSelector('#main #role-select');
  await page.evaluate(() => document.querySelector('#main').insertAdjacentHTML('beforeend', '<div data-test="bad"><button class="tiny" style="width:30px;height:30px;padding:0">x</button><p class="fine" style="font-size:12px">small words</p><div style="width:900px;height:4px"></div><input class="nolabel" type="text"></div>'));
  const got = (await check(page, '#/me')).join('\n');
  await context.close();
  assert.match(got, /target button\.tiny "x" is 30x30px/);
  assert.match(got, /text p\.fine "small words" is 12px/);
  assert.match(got, /scrolls sideways/);
  assert.match(got, /axe label .*nolabel/);
});
