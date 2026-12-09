// One clock on screen at the pilot (ospeli/ospeli#370). Every time on the pilot screens is the
// site's own time (the site's utcOffsetMinutes, from the example seed or the clinic's own setup),
// never the phone's time zone. Before, the top bar, Now's "As of" and the handover used the phone's
// zone while the clinic queue used the site's: on a UTC-5 phone an Arrived tapped at 09:45 by the
// top bar read "arrived 10:45".
// done_when: with the phone in a zone other than the site's, and with one on summer time (daylight
// saving), the top bar, Now's "As of", the handover's "As of" and a patient just marked Arrived show
// the same hh:mm. Example Polyclinic (UTC-4 site), 390 x 844 phone. Fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
// The site's own hh:mm for an instant, worked out here from the site's stored offset (not the app's code).
const siteHHMM = (ms, offsetMinutes) => new Date(ms + offsetMinutes * 60e3).toISOString().slice(11, 16);
const phoneHHMM = (page, ms) => page.evaluate((t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), ms);

// Both clocks fall on a Tuesday, 09:45 at the example site, with clinics running.
const CASES = [
  { zone: 'America/New_York', clock: '2026-12-08T13:45:00Z', what: 'a phone on UTC-5 (winter), the issue\'s own case' },
  { zone: 'Asia/Kolkata', clock: '2026-12-08T13:45:00Z', what: 'a phone on UTC+5:30, half an hour off the hour' },
  { zone: 'Europe/London', clock: '2026-07-14T13:45:00Z', what: 'a phone on summer time (UTC+1, daylight saving)' },
];

for (const c of CASES) {
  test(`done_when (#370): ${c.what}: top bar, Now's "As of", the handover and a just-Arrived patient show the same site hh:mm`, { timeout: 180000 }, async () => {
    const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: c.clock, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: c.zone });
    // Hold the clock half a minute on, so every screen reads the same minute.
    const at = Date.parse(c.clock) + 30e3;
    await page.clock.setFixedTime(new Date(at));
    const offset = await page.evaluate(async () => (await window.ospeli.core.listEntities('site')).find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes);
    assert.equal(offset, -240, 'the example site keeps its own clock, UTC-4');
    const want = siteHHMM(at, offset);
    assert.equal(want, '09:45');
    assert.notEqual(await phoneHHMM(page, at), want, `the phone's own clock differs from the site's (${c.zone})`);

    // A patient just marked Arrived, on the clinic queue.
    await setRole(page, 'clinic-receptionist');
    await page.evaluate(() => { location.hash = '#/clinics/queue'; });
    await page.waitForSelector('[data-test="queue"]');
    const q = await run(page, 'ospeli_clinics_queue', {}, 'clinic-receptionist');
    const first = q.patients.find((p) => p.state === 'booked');
    assert.ok(first, 'a booked patient in a clinic running now');
    assert.equal((await run(page, 'ospeli_slots_step', { appointmentId: first.appointmentId, step: 'arrived' }, 'clinic-receptionist')).status, 'done');
    const row = page.locator(`li[data-appointment="${first.appointmentId}"] [data-test="wait"]`);
    await page.evaluate(() => { location.hash = '#/home'; });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
    await page.evaluate(() => { location.hash = '#/clinics/queue'; });
    await row.waitFor();
    const arrived = (await row.textContent()).match(/arrived (\d\d:\d\d)/)?.[1];

    // The top bar (it ticks every 20 s; the page was opened before the clock was held, so wait for a tick).
    await page.clock.runFor(21e3);
    const top = (await page.textContent('#top-time .top-clock')).trim();

    // Now's strip: "As of hh:mm".
    await page.evaluate(() => { location.hash = '#/home'; });
    await page.waitForSelector('#main [data-test="flow-asof"]');
    const asOf = (await page.textContent('#main [data-test="flow-asof"]')).match(/As of (\d\d:\d\d)/)?.[1];

    // The shift handover: "As of hh:mm".
    await page.click('#main [data-test="now-handover-open"]');
    await page.waitForSelector('#main [data-test="handover-asof"]', { timeout: 60000 });
    const handover = (await page.textContent('#main [data-test="handover-asof"]')).match(/As of (\d\d:\d\d)/)?.[1];

    assert.deepEqual({ top, asOf, handover, arrived }, { top: want, asOf: want, handover: want, arrived: want },
      `one clock, the site's (${want}), on a phone in ${c.zone}`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
