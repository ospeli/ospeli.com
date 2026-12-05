// Issue ospeli/ospeli#160, in navigation v2 (the menu became Me): Appearance under Me.
// Light by default on every new device, even when the phone is set to dark. Text size: Normal or
// Large, two buttons side by side, so going back is the same one tap. The choice is kept on this
// device: a reload keeps it, and so does a reload with no connection. Keyboard and screen reader:
// the buttons say which one is chosen (aria-pressed). 44 px targets, 15 px text or more, axe clean.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* skipped below */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const openMe = async (page) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('[data-test="me-appearance"] [data-test="text-size-normal"]');
};
const state = (page) => page.evaluate(() => ({
  text: document.documentElement.dataset.text,
  theme: document.documentElement.dataset.theme,
  rootPx: parseFloat(getComputedStyle(document.documentElement).fontSize),
  bodyPx: parseFloat(getComputedStyle(document.body).fontSize),
  bg: getComputedStyle(document.body).backgroundColor,
  pressed: [...document.querySelectorAll('[data-test^="text-size-"]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.test),
}));
const reload = async (page) => { await page.reload(); await page.waitForSelector('html[data-ready="true"]'); await openMe(page); };

async function axe(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  });
}

for (const width of [360, 1280]) {
  test(`#160 at ${width} px: Appearance starts light and normal, Large is kept through a reload and offline, Normal is one tap back`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: width < 900 ? 740 : 860, touch: width < 900 });
    try {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openMe(page);
      const card = page.locator('[data-test="me-appearance"]');
      // A new device: light (the phone is set to dark) and normal text, said in words.
      let s = await state(page);
      assert.equal(s.theme, 'light');
      assert.equal(s.text, 'normal');
      assert.equal(s.bg, 'rgb(246, 241, 231)', 'the page stays sand (light) on a phone set to dark');
      assert.deepEqual(s.pressed, ['text-size-normal']);
      assert.match(await card.innerText(), /Light/);
      const group = card.locator('[role="group"]');
      assert.equal(await group.getAttribute('aria-labelledby') ? await page.locator(`#${await group.getAttribute('aria-labelledby')}`).innerText() : '', 'Text size');
      const normalPx = s.rootPx;

      // Targets and text size.
      for (const b of await card.locator('button').all()) {
        const box = await b.boundingBox();
        assert.ok(box.height >= 44 && box.width >= 44, `target ${await b.innerText()} is ${box.width}x${box.height}`);
        const px = await b.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        assert.ok(px >= 15, `button text ${px}px`);
      }

      // Choose Large, by keyboard on the laptop and by tap on the phone.
      const large = page.locator('[data-test="text-size-large"]');
      if (width < 900) await large.tap(); else { await large.focus(); await page.keyboard.press('Enter'); }
      await page.waitForFunction(() => document.documentElement.dataset.text === 'large');
      s = await state(page);
      assert.deepEqual(s.pressed, ['text-size-large']);
      assert.ok(s.rootPx > normalPx && s.bodyPx >= 18, `large text: root ${s.rootPx}px, body ${s.bodyPx}px`);
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.test), 'text-size-large', 'focus stays on the chosen button');
      assert.match(await page.locator('#toast').innerText(), /Text size: Large/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll with large text');

      // Reload: kept. (The app's offline copy is ready first, so the next reload is served by it.)
      await page.evaluate(() => navigator.serviceWorker.ready);
      await reload(page);
      s = await state(page);
      assert.equal(s.text, 'large');
      assert.deepEqual(s.pressed, ['text-size-large']);
      assert.equal(s.theme, 'light');

      // Offline reload: kept (the app is served from this device).
      await page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 15000 });
      await context.setOffline(true);
      await reload(page);
      s = await state(page);
      assert.equal(s.text, 'large');
      assert.deepEqual(s.pressed, ['text-size-large']);

      // Large text on Now: no sideways scroll.
      await page.evaluate(() => { location.hash = '#/home'; });
      await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Now: no sideways scroll with large text');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.text), 'large', 'kept on every page');

      // Back to Normal: one tap, and that is kept too (still offline).
      await openMe(page);
      if (axeSource) assert.deepEqual(await axe(page), [], 'axe, large text');
      const normal = page.locator('[data-test="text-size-normal"]');
      if (width < 900) await normal.tap(); else await normal.click();
      await page.waitForFunction(() => document.documentElement.dataset.text === 'normal');
      assert.equal((await state(page)).rootPx, normalPx);
      await reload(page);
      s = await state(page);
      assert.equal(s.text, 'normal');
      assert.deepEqual(s.pressed, ['text-size-normal']);
      if (axeSource) assert.deepEqual(await axe(page), [], 'axe, normal text');
      assert.deepEqual(errors.filter((e) => !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED/.test(e)), []);
    } finally { await context.close(); }
  });
}
