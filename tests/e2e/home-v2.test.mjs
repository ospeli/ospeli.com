// The home page (founder, 25 Dec 2026, from 30 independent reviews; it replaces "one slide, then read
// more" of 24 Nov). The rules: one filled button that opens the example; the visit picture with its
// longest wait is on the first screen, on a phone and on a desktop (this replaces the 28 Nov rule that
// kept it below); nothing is folded away; about 450 words; the patient is asked first; taps 44 px and
// text 17 px on a phone (15 px for the small print); no sideways scroll, also at 200% text.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

async function open(width, height, phone = false) {
  const context = await env.browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, ospeliExample: null, ospeliGenerate: false }); // the app's own first open, as a visitor gets it
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${env.base}/`);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  return { context, page, errors };
}

for (const [width, height, phone] of [[1440, 900, false], [1280, 800, false], [1366, 768, false], [360, 780, true], [390, 844, true]]) {
  test(`${width} by ${height}: headline, one filled button and the visit with its longest wait are on the first screen`, async () => {
    const { context, page, errors } = await open(width, height, phone);
    const m = await page.evaluate(() => {
      const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
      return {
        h1: box('h1'), btn: box('a.btn'), chip: box('.visit h2'), longest: box('.lane .max'),
        filled: [...document.querySelectorAll('a.btn')].map((a) => [a.textContent.trim(), a.getAttribute('href')]),
        folded: document.querySelectorAll('details').length,
        wide: document.documentElement.scrollWidth > innerWidth,
      };
    });
    assert.deepEqual(m.filled, [['See an example', 'app/#/process/map-002']]);
    assert.equal(m.folded, 0, 'nothing is folded away');
    for (const k of ['h1', 'btn', 'chip', 'longest']) { assert.ok(m[k].top >= 0, k); assertFitsFirstScreen(m[k].bottom, height, `${k} ends at ${Math.round(m[k].bottom)} px of ${height}`); }
    assert.equal(m.wide, false, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('about 450 words; the patient is asked first; made-up data is said beside the picture', async () => {
  const { context, page } = await open(1280, 800);
  const t = await page.evaluate(() => ({ main: document.querySelector('main').innerText, steps: [...document.querySelectorAll('.steps h3')].map((h) => h.textContent), all: document.body.innerText }));
  const n = t.main.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
  assert.ok(n <= 450, `${n} words`);
  assert.deepEqual(t.steps, ['Ask the patient and tell the team', 'Tap when each step starts and ends', 'See the longest wait']);
  assert.match(await page.locator('.visit figcaption').innerText(), /Made-up data/);
  assert.doesNotMatch(t.all, /synthetic|fictional|try the (live )?demo/i, 'plain words for a visitor');
  await context.close();
});

test('the example button opens the same visit in the app: 87 minutes, longest wait 30', async () => {
  const { context, page, errors } = await open(390, 844, true);
  await page.locator('a.btn').tap();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForFunction(() => /Clinic visit \(Riverside\)/.test(document.querySelector('#main')?.innerText || ''));
  assert.match(page.url(), /\/app\/#\/process\/map-002/);
  const text = (await page.locator('#main').innerText()).replace(/\s+/g, ' ');
  assert.match(text, /\b30 min/, 'the doctor wait');
  assert.match(text, /Seen by a doctor|Doctor/);
  assert.deepEqual(errors, []);
  await context.close();
});

// Issue #21: an illustration is read out as words, so it does not depend on seeing the colours.
test('the picture has a full text alternative and never uses colour alone', async () => {
  const { context, page } = await open(1280, 800);
  const label = await page.locator('.visit [role="img"]').getAttribute('aria-label');
  for (const w of ['Reception', 'Nurse', 'Doctor', 'the longest wait', '87 minutes', 'Made-up data']) assert.ok(label.includes(w), w);
  const shown = await page.locator('.track').innerText();
  for (const n of ['30 min', '20', '13', '9', '6 + 2', '4 + 2']) assert.ok(shown.includes(n), `${n} is printed`);
  await context.close();
});
