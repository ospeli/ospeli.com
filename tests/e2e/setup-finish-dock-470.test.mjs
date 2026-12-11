// ospeli/ospeli#470 (major, Critic 11 Dec 2026): on "Set up your own clinic" at 390 by 844, "Finish
// setup" sat under the dock's raised Walk button, so a tap at its centre opened "Before you walk" and
// the set-up was not saved. On a phone the set-up steps now hide the dock (as the full-screen walk
// does); Not now and Back stay. done_when: at 390x844 and 360x640, with the default names and with a
// 40-character site name, at each of the four steps the point at the centre of the step's main button
// (own-next, own-finish) belongs to that button whenever it is on screen, before and after scrolling to
// it; one tap there on "Finish setup" lands on the clinic queue with the site's own names.
// Made-up site names only. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, inside the default opening hours
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const LONG = 'Community outpatient centre, second site'; // 40 characters, made up

// Where the button's centre is, and whether that point belongs to it (null when off screen).
const centre = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2; const y = r.top + r.height / 2;
  if (y < 0 || y > innerHeight || x < 0 || x > innerWidth) return { on: false, top: r.top, bottom: r.bottom };
  const at = document.elementFromPoint(x, y);
  return { on: true, x, y, top: r.top, bottom: r.bottom, hit: !!at && (at === el || el.contains(at)), at: at ? `${at.tagName}.${at.className}` : null };
}, sel);

for (const [width, height] of [[390, 844], [360, 640]]) {
  for (const long of [false, true]) {
    test(`#470 at ${width}x${height}${long ? ' with a 40-character site name' : ''}: each step's main button is never under the dock; one tap on Finish setup lands on the queue`, { timeout: 120000 }, async () => {
      const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
      try {
        await page.evaluate(() => { location.hash = '#/welcome/own'; });
        for (const stepId of ['sites', 'hours', 'clinics', 'limit']) {
          await page.waitForSelector(`#main [data-test="own-step"][data-step="${stepId}"]`);
          if (stepId === 'sites' && long) await page.locator('#main [data-test="own-site-name"]').nth(1).fill(LONG);
          const sel = stepId === 'limit' ? '#main [data-test="own-finish"]' : '#main [data-test="own-next"]';
          await read(page);
          const first = await centre(page, sel);
          if (first.on) assert.ok(first.hit, `${stepId}: the centre of the main button belongs to it as the step opens (${JSON.stringify(first)})`);
          await page.locator(sel).scrollIntoViewIfNeeded();
          const c = await centre(page, sel);
          assert.ok(c.on && c.hit, `${stepId}: after scrolling to it, the centre belongs to the button (${JSON.stringify(c)})`);
          assert.equal(await page.isVisible('#dock'), false, `${stepId}: no dock while setting up`);
          assert.ok(await page.isVisible(`#main [data-test="${stepId === 'sites' ? 'own-not-now' : 'own-back'}"]`), `${stepId}: Not now or Back stays`);
          await page.touchscreen.tap(c.x, c.y);
          if (stepId !== 'limit') {
            await page.waitForFunction((was) => document.querySelector('#main [data-test="own-step"]')?.dataset.step !== was
              || !document.querySelector('#main [data-test="own-error"]')?.hidden, stepId);
            assert.equal(await page.isVisible('#main [data-test="own-error"]'), false, `${stepId}: ${await page.textContent('#main [data-test="own-error"]').catch(() => '')}`);
          }
        }
        await page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
        const sites = await page.evaluate(async () => (await window.ospeli.core.getMeta('own-site', null))?.sites);
        assert.deepEqual(sites, ['Main site', long ? LONG : 'Second site'], 'the set-up is saved with the site\'s own names');
        assert.equal(await page.isVisible('#dock'), true, 'the dock is back on the queue');
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  }
}
