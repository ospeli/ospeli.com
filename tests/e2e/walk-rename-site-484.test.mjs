// SIM-1 layer 2 week 2 (ospeli/ospeli#484): the site lead finishes a walk on the own set-up at 390x844
// and then names it after the site ("Morning clinic visit, Main site"), as RUNBOOK 3 and TRAINING card 3
// ask (#444: two sites' maps of the same visit stay apart at the combine). Once the walk was finished
// there was no "Rename this walk" anywhere: the map kept the default name. Real taps only (no force,
// no scroll hack). Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const NAME = 'Morning clinic visit, Main site';

test('#484: after Finish walk, "Rename this walk" is tapped at 390x844 and the walk list shows the site name', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2027-01-12T13:00:00Z', example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  const read = () => page.waitForTimeout(TAP_GUARD_MS + 100);
  const tap = async (sel) => { await read(); await page.locator(sel).first().tap(); };
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) await tap(`#main [data-test="${s}"]`);
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!document.querySelector('#main .cl'), null, { timeout: 60000 });
  await setRole(page, 'outpatient-manager');
  await page.evaluate(() => { location.hash = '#/process'; });
  await tap('[data-test="walk-start"]');
  await tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  const state = (s) => page.waitForFunction((x) => document.querySelector('[data-test="walk"]')?.dataset.state === x, s);
  // Patient arrived (one tap), then one step timed from the list.
  await page.clock.fastForward(60 * 1000); await tap('[data-test="walk-main"]'); await state('waiting');
  await page.clock.fastForward(60 * 1000); await tap('[data-test="walk-main"]'); await state('step');
  await page.clock.fastForward(120 * 1000); await tap('[data-test="walk-main"]'); await state('waiting');
  await tap('[data-test="walk-finish"]');
  // A first walk with the list's names finishes on "Check the names".
  await tap('[data-test="walk-check-ok"], [data-test="walk-finish-yes"]');
  await page.waitForSelector('[data-test="map-title"]', { timeout: 15000 });
  assert.notEqual(await page.textContent('[data-test="map-title"]'), NAME, 'the map starts with the walk\'s default name');
  // The finished walk's map offers the rename, and a real tap reaches it at 390x844.
  await tap('[data-test="map-rename"]');
  await page.fill('#map-rename-in', NAME);
  await tap('[data-test="map-rename-save"]');
  if (await page.locator('[data-test="name-question"]').count()) await tap('[data-test="name-keep"]');
  await page.waitForFunction((n) => document.querySelector('[data-test="map-title"]')?.textContent === n, NAME);
  // The walk list (All maps) shows the new name.
  await page.evaluate(() => { location.hash = '#/process'; });
  await page.waitForSelector('[data-test="map-link"]');
  const links = await page.$$eval('[data-test="map-link"]', (els) => els.map((e) => e.textContent));
  assert.ok(links.some((t) => t.includes(NAME)), `the walk list shows "${NAME}" (${JSON.stringify(links)})`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});
