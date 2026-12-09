// Issue ospeli/ospeli#365 (January pilot blocker): four screens gave four different waits. The clinic
// queue counted from the Arrived tap; Now's longest wait, Both sites now and the shift handover counted
// from the later of arrival and the booked time, so an early arrival read "2 h 01 min" on the queue and
// "under 1 min" or "No wait of 30 min or more" elsewhere. done_when: a synthetic patient at Example
// Polyclinic who tapped Arrived 1 h 50 min ago and is not yet called shows 1 h 50 min, in the same
// words ("… 1 h 50 min [to be seen] since arriving", the P18 definition: Arrived tap to now, core/clinic-measures.js),
// on the queue card, Now's longest wait, Both sites now and the handover's long waits. The handover
// lists that patient by the code the queue uses. None says "no wait of 30 min or more".
// Clock held (page.clock.setFixedTime, as the P14 test holds it). Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const T0 = '2026-12-08T11:40:00Z'; // Tuesday 07:40 at the example site (UTC-4): nobody has arrived yet
const NOW = new Date(Date.parse(T0) + 110 * 60e3); // 09:30 at the site: 1 h 50 min later
const SAME = /1 h 50 min (to be seen )?since arriving/;
const NONE = /no wait of 30 min or more/i;
const SHOTS = process.env.OSPELI_SHOTS || null;

const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const text = (page, sel) => page.locator(sel).innerText().then((t) => t.replace(/\s+/g, ' ').trim());
const go = async (page, hash, ready) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForSelector(ready, { timeout: 30000 });
};

for (const [width, height] of [[390, 844], [360, 640]]) {
  test(`done_when (#365) at ${width}x${height}: one patient waiting 1 h 50 min since arriving reads the same on all four screens`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: T0, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
    await page.clock.setFixedTime(new Date(T0));
    // The patient booked for 09:10 at Central tapped Arrived at 07:40, early (P18 counts from the tap).
    const q0 = await run(page, 'ospeli_clinics_queue', {}, 'clinic-receptionist');
    assert.equal(q0.patients.filter((p) => p.state !== 'booked').length, 0, 'setup: nobody has arrived yet at 07:40');
    const me = q0.patients.find((p) => p.state === 'booked' && p.slotTime === '09:10');
    assert.ok(me, `setup: a patient booked for 09:10 (${q0.patients.map((p) => p.slotTime)})`);
    assert.equal((await run(page, 'ospeli_slots_step', { appointmentId: me.appointmentId, step: 'arrived' }, 'clinic-receptionist')).status, 'done');
    await page.clock.setFixedTime(NOW);
    const seen = {};

    // 1. The queue card (front desk): the patient's row and the Waiting tile.
    await setRole(page, 'clinic-receptionist');
    await go(page, '#/clinics/queue', `li[data-appointment="${me.appointmentId}"] [data-test="wait"]`);
    seen.queueRow = await text(page, `li[data-appointment="${me.appointmentId}"] [data-test="wait"]`);
    seen.queueTile = await text(page, '[data-count="waiting"] [data-test="waiting-sub"]');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/one-wait-queue-${width}.png` }); }

    // 2. Now's longest wait, and 3. Both sites now (outpatient manager).
    await setRole(page, 'outpatient-manager');
    await go(page, '#/home', '#main [data-test="sites-now"] [data-site="site-central"]');
    await page.waitForSelector('#main [data-test="flow-strip"]');
    seen.now = await page.locator('#main [data-test="flow-wait"]').count() ? await text(page, '#main [data-test="flow-wait"]') : `(no longest wait line) ${await text(page, '#main [data-test="flow-strip"]')}`;
    seen.sites = await text(page, '#main [data-site="site-central"] [data-test="site-state"]');
    if (SHOTS) { await page.locator('#main [data-test="sites-now"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/one-wait-now-${width}.png` }); }

    // 4. The shift handover's long waits.
    await page.click('#main [data-test="now-handover-open"]');
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/home/handover' && Number(document.documentElement.dataset.handover || 0) > 0, null, { timeout: 60000 });
    seen.handover = await text(page, '#main [data-test="handover-waits"]');
    if (SHOTS) { await page.locator('#main [data-test="handover-waits"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/one-wait-handover-${width}.png` }); }

    const wrong = Object.entries(seen).filter(([, t]) => !SAME.test(t) || NONE.test(t));
    assert.deepEqual(wrong, [], `every screen says "1 h 50 min since arriving" and none says "no wait of 30 min or more":\n${JSON.stringify(seen, null, 1)}`);
    assert.match(seen.queueRow, /^Waiting 1 h 50 min since arriving · booked 09:10, arrived 07:40/);
    assert.ok(seen.handover.includes(me.label), `the handover lists ${me.label} by its code: ${seen.handover}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
