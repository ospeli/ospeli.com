// ospeli/ospeli#160 (panel night list 28 Dec, item 10): Text size under Me, Normal or Large, kept on
// this device only and put on the page before it is drawn (boot.js). On a phone, at 360x640 and
// 390x844, in both sizes, every pilot screen (Me, Data, the clinic queue, Clinic day, a walk's Result
// and the walk itself, before it starts, while a step runs and while waiting) passes the checks of
// tests/e2e/a11y-now-journey-me-298.test.mjs:
//   - axe-core (WCAG 2.0/2.1 A and AA) finds nothing on the whole page;
//   - everything a finger can press is at least 44 by 44 px (a link inside a sentence left out);
//   - every piece of text is at least 15 px;
//   - the page does not scroll sideways.
// Example Polyclinic at Outpatients, as the Clinic receptionist (the January pilot's set-up). Fixed
// clock; synthetic examples only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday morning at the example sites: clinics running
const SIZES = [[360, 640], [390, 844]];
const KEY = 'ospeli-appearance';
// A made-up clinic visit, walked through the commands, for the walk's Result.
const VISIT = [['Arrived', 'Patient', 0, 60], ['Checked in at front desk', 'Receptionist', 60, 120], ['Waited in waiting area', 'Patient', 60, 600], ['Seen by clinician', 'Doctor', 300, 600], ['Left', 'Patient', 360, 60]];

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const settle = async (page) => {
  await page.waitForTimeout(300); // a page that fills its cards in after its first frame
  // A message fading in is part way between two colours; wait until nothing moves (at most 4 s).
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
};

async function go(page, hash, ready = '#main h1') {
  const was = await page.evaluate(() => ({ n: Number(document.documentElement.dataset.drawn || 0), hash: location.hash }));
  await page.evaluate((h) => { location.hash = h; }, hash);
  if (was.hash !== hash) await page.waitForFunction(([h, n]) => document.documentElement.dataset.route === h.replace(/\/$/, '') && Number(document.documentElement.dataset.drawn || 0) > n, [hash, was.n]);
  await page.waitForSelector(ready);
  await settle(page);
}

// Runs in the page: what is too small, or too wide (as in a11y-now-journey-me-298).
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
    if (n.tagName === 'A' && getComputedStyle(n).display === 'inline' && [...n.parentElement.childNodes].some((c) => c !== n && c.nodeType === 3 && c.textContent.trim().length > 1)) continue;
    targets += 1;
    let r = n.getBoundingClientRect();
    if (n.tagName === 'INPUT' && /^(checkbox|radio)$/.test(n.type)) {
      const label = n.closest('label') || (n.id && document.querySelector(`label[for="${CSS.escape(n.id)}"]`));
      if (label) { const l = label.getBoundingClientRect(); if (l.width * l.height > r.width * r.height) r = l; }
    }
    if (r.width < 43.5 || r.height < 43.5) out.push(`target ${sig(n)} is ${Math.round(r.width)}x${Math.round(r.height)}px`);
  }
  if (targets < 3) out.push(`only ${targets} things to press on the page`);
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
const textSize = (page) => page.evaluate(() => ({ attr: document.documentElement.getAttribute('data-text'), root: getComputedStyle(document.documentElement).fontSize, body: getComputedStyle(document.body).fontSize }));
const pressed = (page) => page.locator('[data-test="text-size"] .seg-btn').evaluateAll((bs) => bs.map((b) => `${b.textContent} ${b.getAttribute('aria-pressed')}`));

// Choose the size on Me with a tap, as a person does.
async function choose(page, size) {
  await go(page, '#/me', '[data-test="text-size"]');
  await page.locator(`[data-test="text-size-${size}"]`).tap();
  await page.waitForFunction((s) => (document.documentElement.getAttribute('data-text') || 'normal') === s, size);
  // The tap shows a message that fades in over 0.2 s; read the page once it has finished, not half-clear
  // (run 52471507409: axe met the message part way in).
  await settle(page);
}

test('#160 at 360x640: Large by tap and Normal by keyboard on Me; kept on this device through a reload and an offline reload, and set before the page is drawn', { timeout: 180000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, locale: 'en-GB', timezoneId: 'UTC', example: 'polyclinic', department: 'outpatients' });
  // Whether Large was on the page when its style sheet arrived, before anything was drawn.
  await context.addInitScript(() => {
    new MutationObserver((_, obs) => {
      if (!document.querySelector('link[href="app.css"]')) return;
      window.__textAtStyle = document.documentElement.getAttribute('data-text');
      obs.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await setRole(page, 'clinic-receptionist');
  await go(page, '#/me', '[data-test="text-size"]');
  assert.deepEqual(await pressed(page), ['Normal true', 'Large false'], 'a new device shows Normal');
  assert.deepEqual(await textSize(page), { attr: null, root: '16px', body: '16px' });
  assert.equal(await page.textContent('#me-text-h'), 'Text size');

  await page.locator('[data-test="text-size-large"]').tap();
  await page.waitForFunction(() => document.documentElement.getAttribute('data-text') === 'large');
  assert.deepEqual(await pressed(page), ['Normal false', 'Large true']);
  assert.deepEqual(await textSize(page), { attr: 'large', root: '18px', body: '18px' }, 'body text 18 px');
  await page.waitForFunction(() => /Text size: Large\. Kept on this device\./.test(document.querySelector('#toast')?.textContent || ''));
  // Kept on this device, and only the size.
  assert.deepEqual(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY), { text: 'large' });

  // Reload: Large is on the page before its style sheet is read, so the first frame is already Large.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal(await page.evaluate(() => window.__textAtStyle), 'large', 'Large set before the first page is drawn');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  // Offline: still Large.
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal(await page.evaluate(() => window.__textAtStyle), 'large', 'offline, Large set before the first page is drawn');
  await go(page, '#/me', '[data-test="text-size"]');
  assert.deepEqual(await pressed(page), ['Normal false', 'Large true']);

  // Normal is one press back, by keyboard too.
  await page.locator('[data-test="text-size-normal"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.documentElement.getAttribute('data-text') === null);
  assert.deepEqual(await textSize(page), { attr: null, root: '16px', body: '16px' });
  assert.deepEqual(await pressed(page), ['Normal true', 'Large false']);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal(await page.evaluate(() => window.__textAtStyle), null, 'Normal kept');
  await context.setOffline(false);
  assert.deepEqual(errors.filter((e) => !/net::ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(e)), []);
  await context.close();
});

test('#160 at 390x844: in practice, Large lasts for this visit only; another tab follows a change', { timeout: 120000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, locale: 'en-GB', timezoneId: 'UTC', example: 'polyclinic', department: 'outpatients' });
  await setRole(page, 'clinic-receptionist');
  // A second tab on the same device follows the choice without a reload.
  const other = await context.newPage();
  await other.goto(`${env.appUrl}#/home`);
  await other.waitForSelector('html[data-ready="true"]');
  await choose(page, 'large');
  await other.waitForFunction(() => document.documentElement.getAttribute('data-text') === 'large');
  await choose(page, 'normal');
  await other.waitForFunction(() => document.documentElement.getAttribute('data-text') === null);
  await other.close();

  await go(page, '#/me', '[data-test="me-practice-start"]');
  await page.locator('[data-test="me-practice-start"]').tap();
  await page.waitForFunction(() => document.documentElement.dataset.practice === 'on');
  await page.waitForSelector('#main [data-test="me-practice-leave"]'); // Me drawn again, in practice
  await page.locator('[data-test="text-size-large"]').tap();
  await page.waitForFunction(() => document.documentElement.getAttribute('data-text') === 'large');
  await page.waitForFunction(() => /Text size: Large for this visit\. Not saved\./.test(document.querySelector('#toast')?.textContent || ''));
  assert.equal(await page.evaluate((k) => localStorage.getItem(k), KEY), JSON.stringify({ text: 'normal' }), 'the kept size is still Normal');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of SIZES) {
  for (const size of ['normal', 'large']) {
    test(`#160 ${size} text at ${width}x${height}: Me, Data, clinic queue, Clinic day, Result and the walk pass axe, 44 px targets, 15 px text, no sideways scroll`, { timeout: 300000 }, async () => {
      const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, locale: 'en-GB', timezoneId: 'UTC', example: 'polyclinic', department: 'outpatients' });
      const walk = await walkIt(page, VISIT.map(([name, role, wait, work]) => ({ name, role, wait, work })), { title: 'Clinic visit', department: 'outpatients' });
      assert.ok(walk.mapId, 'the walk made a map');
      await setRole(page, 'clinic-receptionist');
      await choose(page, size);
      const problems = [];
      const want = size === 'large' ? '18px' : '16px';
      const look = async (where) => {
        const t = await textSize(page);
        if (t.body !== want) problems.push(`${where}: body text ${t.body}, not ${want}`);
        problems.push(...await check(page, where));
      };
      await look('#/me');
      for (const [route, ready] of [['#/data', '#main h1'], ['#/clinics/queue', '#main .cl[data-screen="queue"]'], ['#/clinics/summary', '#main [data-measure="wait"]'], [`#/process/${walk.mapId}`, '[data-test="walk-answer"]']]) {
        await go(page, route, ready);
        await look(route);
        if (await page.locator('#main details:not([open])').count()) {
          await page.evaluate(() => { for (const d of document.querySelectorAll('#main details:not([open])')) d.open = true; });
          await settle(page);
          problems.push(...await check(page, `${route} (every fold-out open)`));
        }
      }
      // The walk: before it starts, while a step runs, and while waiting.
      await page.locator('.dock [data-dock="walk"]').tap();
      await page.waitForSelector('[data-test="walk-before-ok"]');
      await settle(page);
      await look('walk, before it starts');
      await page.locator('[data-test="walk-before-ok"]').tap();
      await page.waitForSelector('[data-test="walk"]');
      const main = () => page.locator('[data-test="walk-main"]').tap();
      const state = (s) => page.waitForFunction((w) => document.querySelector('[data-test="walk"]')?.dataset.state === w, s);
      await main(); // Patient arrived: the clock starts
      await page.clock.fastForward(90 * 1000); await main(); await state('step');
      await settle(page);
      await look('walk, a step running');
      await page.clock.fastForward(60 * 1000); await main(); await state('waiting');
      await settle(page);
      await look('walk, waiting');
      await context.close();
      assert.deepEqual([...new Set(problems)], []);
      assert.deepEqual(errors, []);
    });
  }
}
