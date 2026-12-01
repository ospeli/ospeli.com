// ospeli/ospeli#216 point 3: the facilities manager on the 1st of a month (05:40 on 1 Dec) sees the
// last full month beside the month so far: one line under the waste card and one under the outage
// time, counted the same way as the month's own figures. At 360, 390 and 1280 px, with no sideways
// scroll and no console error. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-01T09:40:00Z'; // 05:40 at the example site (UTC-4)

for (const width of [360, 390, 1280]) {
  test(`#216 point 3: on the 1st, the manager sees last month beside the month so far at ${width} px`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/facilities' });
    await setRole(page, 'facilities-manager');
    await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'facilities-manager');
    await page.evaluate(() => { if (location.hash !== '#/facilities') location.hash = '#/facilities'; });
    await page.waitForFunction(() => document.querySelector('.fac')?.dataset.role === 'facilities-manager' && document.querySelector('[data-test="waste-card"]'));
    const lm = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      return (await runCommand(window.ospeli.core, 'ospeli_facilities_overview', {}, { type: 'human', role: 'facilities-manager' })).lastMonth;
    });
    assert.equal(lm.month, 'Nov 2026');
    const waste = await page.locator('[data-test="waste-card"] [data-test="waste-last-month"]').textContent();
    assert.match(waste, /^Last month \(Nov 2026[^)]*\): /);
    assert.ok(waste.includes(`${lm.waste.containers} containers collected; ${lm.waste.missed} of ${lm.waste.recorded} collections recorded were missed.`), waste);
    const out = await page.locator('[data-kpi="utility-outage-hours"] [data-test="outage-last-month"]').textContent();
    assert.match(out, /^Last month \(Nov 2026[^)]*\): /);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
