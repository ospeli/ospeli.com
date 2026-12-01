// ospeli/ospeli#145 (save speed on a large log): saving a meal count on Linen and meals changes no
// linen, so the screen re-reads the meals and the overview only, not the five linen stock reads
// (each one replays the stock log). The saved count still shows at once. Synthetic site.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });
const CLOCK = '2026-11-10T14:00:00Z';

test('#145: saving a meal count does not re-read the linen stock', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/home' });
  await setRole(page, 'ward-nurse');
  await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'ward-nurse');
  await page.evaluate(() => { localStorage.setItem('ospeli-support-linen-area', 'ward-c1'); location.hash = '#/support/linen'; });
  await page.waitForSelector('[data-test="meal-save"]');
  if (await page.locator('[data-test="meal-ward"]').inputValue() === '') await page.selectOption('[data-test="meal-ward"]', 'ward-c1');
  await page.locator('[data-test="meal-pick-evening"]').tap();
  await page.locator('[data-test="meal-ordered"]').fill('17');
  await page.locator('[data-test="meal-delivered"]').fill('16');
  await page.locator('[data-test="meal-returned"]').fill('2');
  // From here on, count every read of the stock log (the linen screen's stock commands).
  await page.evaluate(() => {
    const core = window.ospeli.core;
    const events = core.events.bind(core);
    window.__stockReads = 0;
    core.events = (opts = {}) => {
      const t = opts?.type;
      if ((Array.isArray(t) ? t : [t]).some((x) => typeof x === 'string' && x.startsWith('stock.'))) window.__stockReads += 1;
      return events(opts);
    };
  });
  await page.locator('[data-test="meal-save"]').tap();
  await page.waitForFunction(() => /^(Saved|Corrected): .*2 of 16/.test(document.querySelector('[data-test="meal-result"]')?.textContent || ''));
  await page.waitForFunction(() => /^Saved already: 17 ordered, 16 delivered, 2 returned uneaten\./.test(document.querySelector('[data-test="meal-saved"]')?.textContent || ''));
  await page.waitForTimeout(500); // anything a change would set off has run by now
  assert.equal(await page.evaluate(() => window.__stockReads), 0, 'a meal save re-reads no linen stock');
  assert.ok(await page.locator('[data-test="meal-save"]').isEnabled(), 'the meal form is ready again');
  assert.deepEqual(errors, []);
  await context.close();
});
