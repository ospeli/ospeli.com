// ospeli/ospeli#349 point 3: where the wait is shown as a measure (Clinic day, the monthly report), the
// screen says how many waits use a time recorded offline, and says nothing when none does. The mark is
// set as the site server sets it (core.eventMark). Phones first (390 and 360 px). Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning clinics running
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const [width, height] of [[390, 844], [360, 640]]) {
  test(`#349 at ${width} px: the row, Clinic day and the monthly report say which times were recorded offline`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(page, 'outpatient-manager');
    await page.evaluate(() => { location.hash = '#/month-report?month=2026-11'; });
    await page.waitForSelector('[data-test="month-report"] [data-test="mr-mistakes"]', { state: 'attached' });
    assert.equal(await page.locator('[data-test="mr-offline"]').count(), 0, 'no offline time in the month: no line');

    const id = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const core = window.ospeli.core;
      const desk = (name, input) => runCommand(core, name, input, { type: 'human', role: 'clinic-receptionist' });
      const q = await desk('ospeli_clinics_queue', {});
      core.eventMark = () => 'tapped';
      const { appointmentId } = await desk('ospeli_clinics_add_here', { sessionId: q.sessionId });
      core.eventMark = () => 'time-unsure';
      await desk('ospeli_slots_step', { appointmentId, step: 'called' });
      core.eventMark = null;
      return appointmentId;
    });
    await page.evaluate(() => { location.hash = '#/clinics/summary'; });
    await page.locator('[data-test="site-measures"] [data-measure="wait"]', { hasText: 'recorded offline' }).first().waitFor();
    assert.match(await page.textContent('[data-test="site-measures"]'), /1 of \d+ waits uses a time recorded offline; for 1 the time is unsure\./);
    assert.ok(await wide(page) <= 0);
    await page.evaluate(() => { location.hash = '#/month-report?month=2026-11'; });
    await page.waitForSelector('[data-test="mr-offline"]');
    assert.match(await page.textContent('[data-test="mr-offline"]'), /^1 of \d+ waits uses a time recorded offline; for 1 the time is unsure\.$/);
    assert.ok(await wide(page) <= 0);
    const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true, printBackground: true });
    assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length, 1, 'with the line, still one A4 page');

    await page.evaluate(() => { location.hash = '#/clinics'; });
    await setRole(page, 'clinic-receptionist');
    await page.evaluate(() => { location.hash = '#/clinics/queue'; });
    const said = page.locator(`.cl li[data-appointment="${id}"] [data-test="recorded-offline"]`);
    await said.waitFor({ state: 'attached' });
    assert.equal(await said.textContent(), 'Arrived: recorded offline. Call in: recorded offline, time unsure (this is when it reached the site).');
    assert.ok(await wide(page) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
