// ospeli/ospeli#161, A5 Diagnostics (Domain lead): slice 1 holds one specimen per request, while a
// real request often carries several tubes. The request form says so once, where the request is
// made, and that several tubes on one request are planned. 390 px touch phone. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-19T14:00:00Z';

test('#161: the request form says once that a request holds one specimen for now, and that several tubes are planned', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/diagnostics' });
  await setRole(page, 'unit-clerk');
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'unit-clerk');
  await page.evaluate(() => { location.hash = '#/diagnostics'; });
  await page.waitForFunction(() => document.querySelector('.dx')?.dataset.role === 'unit-clerk' && document.querySelector('[data-test="ward"]'), null, { timeout: 20000 });
  await page.selectOption('[data-test="ward"]', 'ward-a2');
  await page.waitForSelector('[data-test="new-request"]');
  await page.locator('[data-test="new-request"]').tap();
  await page.waitForSelector('[data-test="request-form"]');
  const lines = await page.locator('[data-test="request-form"] [data-test="one-specimen"]').allTextContents();
  assert.deepEqual(lines, ['One specimen per request for now. Several tubes on one request are planned.']);
  // Said once: not on the tracker rows as well.
  assert.equal(await page.locator('.dx [data-test="one-specimen"]').count(), 1);
  const size = await page.locator('[data-test="one-specimen"]').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  assert.ok(size >= 15, `phone text is 15 px or more (${size} px)`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});
