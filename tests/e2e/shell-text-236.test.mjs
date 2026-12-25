// ospeli/ospeli#236 (Critic re-test, 15 Dec): at 1280 px the top bar's site name was 14.72 px and
// the "Synthetic data" label 11.84 px. Both are now 15 px or more at every width, and the top bar
// still fits without sideways scroll. Checked at 360, 390 and 1280 px. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const [width, height] of [[360, 740], [390, 844], [1280, 860]]) {
  test(`${width}px: the site name and the synthetic-data label are at least 15 px (#236)`, async () => {
    const phone = width < 641;
    const { context, page, errors } = await openPage(env, { width, height, touch: phone, path: '#/beds', clock: '2026-11-10T14:00:00Z' });
    await page.waitForFunction(() => document.documentElement.dataset.route && /Made-up data/.test(document.querySelector('[data-test="synthetic-badge"]')?.textContent || ''));
    const sizes = await page.evaluate(() => Object.fromEntries(['.hospital-name', '[data-test="synthetic-badge"]'].map((s) => {
      const el = document.querySelector(s);
      return [s, el && getComputedStyle(el).display !== 'none' ? parseFloat(getComputedStyle(el).fontSize) : null];
    })));
    for (const [s, px] of Object.entries(sizes)) if (px !== null) assert.ok(px >= 15, `${s} is ${px} px at ${width}`);
    assert.ok(sizes['[data-test="synthetic-badge"]'] !== null, 'the label shows');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
