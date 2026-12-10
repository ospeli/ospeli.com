// ospeli/ospeli#451 in the browser (military re-review r7, 9 Dec): on a phone with the clinic's own
// setup, visits left open at the end of a clinic day vanished overnight with no prompt, so Monday's
// "Left before being seen" read 0. People decide: Ospeli never closes a visit, it says how many are
// still open and links to that day's close-out on Clinic day.
// A Clinic receptionist adds 2 walk-ins on Monday and calls 1 in; nothing else is tapped.
// (1) 16:30 Monday: the Shift handover has "Still open: 2", whose link opens Clinic day for Monday.
// (2) 08:30 Tuesday: Now says "Yesterday: 2 still open".
// (3) One closed as Left before being seen and one as Seen, no times: both lines are gone and
//     Monday's Clinic measures say Left before being seen 1.
// 390x844, made-up site names (the own setup's defaults), patient codes only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const MON = '2026-11-09';
const TUE = '2026-11-10';
const at = (d, hhmm) => new Date(`${d}T${hhmm}:00.000Z`);

const go = async (page, hash, sel) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x && document.documentElement.dataset.ready === 'true', hash);
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};
const reloadAt = async (page, when) => {
  await page.clock.setSystemTime(when);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
};
// Now's late cards are filled after "ready"; data-drawn goes up once they are (#437).
const nowSettled = (page) => page.waitForFunction(() => !document.querySelector('[data-test="now-handover"][data-counting]') && !document.querySelector('[data-counting="walks"]'), null, { timeout: 30000 });

test('#451: open visits after a clinic ends are prompted on the handover and next morning on Now, until closed', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: at(MON, '07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    // The clinic's own setup (as Welcome's "Finish setup"), then the desk's Monday: 2 walk-ins, 1 called in.
    await page.evaluate(async () => {
      const core = window.ospeli.core;
      const { runCommand } = await import('/app/core/commands.js');
      const own = await import('/app/core/own-setup.js');
      await core.reset('outpatient-manager');
      await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
      await core.setMeta('role', 'clinic-receptionist');
      await core.setMeta('department', 'outpatients');
    });
    await reloadAt(page, at(MON, '09:00'));
    const desk = (name, input) => page.evaluate(async ([n, i]) => {
      const { runCommand } = await import('/app/core/commands.js');
      return runCommand(window.ospeli.core, n, i, { type: 'human', role: 'clinic-receptionist' });
    }, [name, input]);
    const sessionId = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
    const a = await desk('ospeli_clinics_add_here', { sessionId });
    await page.clock.setSystemTime(at(MON, '09:30'));
    const b = await desk('ospeli_clinics_add_here', { sessionId });
    await page.clock.setSystemTime(at(MON, '10:00'));
    await desk('ospeli_slots_step', { appointmentId: a.appointmentId, step: 'called' });

    // (1) 16:30 Monday, after the clinic's end (16:00): the Shift handover says so and links to Monday.
    await reloadAt(page, at(MON, '16:30'));
    await setRole(page, 'clinic-receptionist');
    await go(page, '#/home/handover', '[data-test="handover-first"]');
    const line = page.locator('[data-test="handover-still-open"]');
    await line.waitFor({ timeout: 30000 });
    assert.match((await line.innerText()).replace(/\s+/g, ' '), /Still open: 2/);
    assert.equal(await page.getAttribute('[data-test="handover-still-open-link"]', 'href'), `#/clinics/summary/${MON}`);
    await page.waitForTimeout(TAP_GUARD_MS + 100);
    await page.click('[data-test="handover-still-open-link"]');
    await page.waitForSelector('[data-test="close-out"]', { timeout: 30000 });
    assert.match(await page.textContent('#cl-days-h'), /9 Nov/);
    assert.match(await page.textContent('[data-test="close-out"]'), /Still open \(2\)/);

    // (2) 08:30 Tuesday: Now says what is still open yesterday, with the same link.
    await reloadAt(page, at(TUE, '08:30'));
    await go(page, '#/home', '[data-test="now-handover"]');
    await nowSettled(page);
    const now = page.locator('[data-test="now-still-open"]');
    await now.waitFor({ timeout: 30000 });
    assert.match((await now.innerText()).replace(/\s+/g, ' '), /Yesterday.*2 still open/);
    assert.equal(await page.getAttribute('[data-test="now-still-open-link"]', 'href'), `#/clinics/summary/${MON}`);

    // (3) Close both on Clinic day for Monday: one left before being seen, one seen with no times.
    await page.waitForTimeout(TAP_GUARD_MS + 100);
    await page.click('[data-test="now-still-open-link"]');
    await page.waitForSelector('[data-test="close-out"]', { timeout: 30000 });
    const row = (id) => page.locator(`[data-test="close-out"] li[data-appointment="${id}"]`);
    await row(b.appointmentId).getByRole('button', { name: 'Left before being seen' }).click();
    await page.waitForSelector(`[data-test="close-out"] li[data-appointment="${b.appointmentId}"][data-state="closed"]`, { timeout: 30000 });
    await page.waitForTimeout(TAP_GUARD_MS + 100);
    await row(a.appointmentId).locator('[data-test="seen-no-times"]').click();
    await page.waitForSelector(`[data-test="close-out"] li[data-appointment="${a.appointmentId}"][data-state="closed"]`, { timeout: 30000 });
    await page.waitForFunction(() => /All closed/.test(document.querySelector('[data-test="close-out"]')?.textContent || ''), null, { timeout: 30000 });
    const left = await page.locator('[data-test="site-measures"] [data-measure="left"] dd').first().innerText();
    assert.equal(left.trim(), '1', 'Monday\'s Clinic measures: Left before being seen 1');

    await go(page, '#/home', '[data-test="now-handover"]');
    await nowSettled(page);
    assert.equal(await page.locator('[data-test="now-still-open"]').count(), 0, 'Now: no "still open" line once both are closed');
    await reloadAt(page, at(MON, '16:30')); // the handover on Monday's own afternoon again
    await go(page, '#/home/handover', '[data-test="handover-first"]');
    await page.waitForSelector('[data-test="handover-waits"]');
    assert.equal(await page.locator('[data-test="handover-still-open"]').count(), 0, 'Handover: no "Still open" line once both are closed');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
