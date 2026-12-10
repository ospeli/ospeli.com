// Pilot pack P18 (ospeli/ospeli#355) on screen: A1 Clinic day shows the day's four clinic measures
// (wait to be seen, missed appointments, left before being seen, late clinic starts) for each of
// Example Polyclinic's two sites and for both, in a small plain card, with the figures the shared
// calculation gives (core/clinic-measures.js), the wait said by the one rounding rule. No sideways
// scroll at 360, 390 or 1280 px. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null; // a folder to save screenshots in, when asked

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T18:00:00Z'; // Tuesday 14:00 at the example site: morning clinics done

for (const [width, height] of [[390, 844], [360, 800], [1280, 860]]) {
  test(`done_when (#355) at ${width} px: Clinic day shows the four measures per site and for both sites`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(page, 'outpatient-manager');
    // #371: late starts are off by default at Example Polyclinic; this test checks the figure, so the manager switches it on first.
    await page.evaluate(async () => { const { runCommand } = await import('/app/core/commands.js'); await runCommand(window.ospeli.core, 'ospeli_clinics_late_starts_set', { on: true }, { type: 'human', role: 'outpatient-manager' }); });
    await page.evaluate(() => { location.hash = '#/clinics/summary'; });
    await page.waitForSelector('[data-test="site-measures"]');
    const want = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const { measureWords } = await import('/app/core/clinic-measures.js');
      const out = await runCommand(window.ospeli.core, 'ospeli_clinics_day_summary', {}, { type: 'human', role: 'outpatient-manager' });
      const m = out.siteMeasures;
      return [...m.sites, { id: 'both', ...m.both }].map((c) => ({ id: c.id, seen: c.seen, ...measureWords(c) }));
    });
    assert.deepEqual(want.map((c) => c.id), ['site-central', 'site-riverside', 'both']);
    for (const c of want) {
      const col = page.locator(`[data-test="site-measures"] [data-site="${c.id}"]`);
      const dd = async (k) => (await col.locator(`[data-measure="${k}"] dd`).innerText()).trim();
      assert.equal(await dd('wait'), c.wait, `${c.id}: wait to be seen`);
      if (c.seen) assert.equal((await col.locator('[data-measure="wait"] [data-test="sm-sub"]').innerText()).trim(), `Median of ${c.seen} ${c.seen === 1 ? 'patient' : 'patients'} called in.`);
      assert.equal(await dd('missed'), c.missed);
      assert.equal(await dd('left'), c.leftUnseen);
      assert.equal(await dd('late'), c.lateStarts);
    }
    assert.equal((await page.locator('[data-test="site-measures"] [data-site="both"] h3').innerText()).trim(), 'Both sites');
    assert.match(await page.innerText('[data-test="sm-how"]'), /from arriving to first being called in, the same as on a walk; not from the booked time/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.locator('[data-test="site-measures"]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/clinic-measures-${width}.png` });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
