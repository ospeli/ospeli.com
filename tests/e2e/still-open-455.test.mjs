// ospeli/ospeli#455 in the browser (lane B re-reviews r8 and r9, 9-10 Dec): on own phones the desk calls
// patients in but Finished stays with the nurse, so every patient seen normally stayed "still open" and
// the still-open line said 3 (or 24) where the monthly report said "Never closed: 1". A patient called in
// has been seen and their wait counts; only one never called in can be a walk-out. People decide:
// nothing is closed for anyone.
// A Clinic receptionist adds 3 walk-ins on Monday and calls 2 in; nothing else is tapped.
// (1) 16:30 Monday: the Shift handover's still-open line says "1 never called in" apart from the 2 called in.
// (2) 08:30 Tuesday: the Clinic queue line's never-called number equals the monthly report's "Never
//     closed" for Monday (1), and the line leads with it: its first number is the never-called count (r10).
//     It does not ask to close the called-in rows "so the day's figures are right" (r10 ask 3).
// (1b) r10 ask 1: the handover's still-open line is not cut off: its "close them on Clinic day" link is
//     visible, inside the line's box and the screen, and the line does not overflow, at 390x844 and 320x568.
// (3) Clinic day for Monday, once the walk-out is closed: the hint beside the Called rows does not say
//     the wait is left out, and closing one Called row as Seen, no times leaves the median wait and the
//     number of patients seen unchanged.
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
const MONTH = '2026-11';
const PLACE = 'dept-own-1-consulting';
const at = (d, hhmm) => new Date(`${d}T${hhmm}:00.000Z`);
const flat = (s) => s.replace(/\s+/g, ' ').trim();

const go = async (page, hash, sel) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  // The route mark leaves out a query (#/month-report?month=… is drawn as #/month-report).
  await page.waitForFunction((x) => document.documentElement.dataset.route === x.replace(/\?.*$/, '') && document.documentElement.dataset.ready === 'true', hash);
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};
const reloadAt = async (page, when) => {
  await page.clock.setSystemTime(when);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
};

test('#455: the still-open line counts patients never called in apart from those called in, the same as the report\'s Never closed', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: at(MON, '07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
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
    const run = (role, name, input) => page.evaluate(async ([r, n, i]) => {
      const { runCommand } = await import('/app/core/commands.js');
      return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
    }, [role, name, input]);
    const desk = (name, input) => run('clinic-receptionist', name, input);
    const sessionId = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === PLACE).sessionId;
    const p1 = await desk('ospeli_clinics_add_here', { sessionId });
    await page.clock.setSystemTime(at(MON, '09:10'));
    const p2 = await desk('ospeli_clinics_add_here', { sessionId });
    await page.clock.setSystemTime(at(MON, '09:15'));
    const p3 = await desk('ospeli_clinics_add_here', { sessionId });
    await page.clock.setSystemTime(at(MON, '09:40'));
    await desk('ospeli_slots_step', { appointmentId: p1.appointmentId, step: 'called' });
    await page.clock.setSystemTime(at(MON, '09:50'));
    await desk('ospeli_slots_step', { appointmentId: p2.appointmentId, step: 'called' });
    const site = await page.evaluate(async (pid) => {
      const ents = await window.ospeli.core.listEntities();
      const byId = new Map(ents.map((e) => [e.id, e]));
      let e = byId.get(pid);
      while (e && e.type !== 'site') e = byId.get(e.parentId);
      return { id: e.id, name: e.name };
    }, PLACE);

    // (1) 16:30 Monday, after the clinic's end: the handover says 1 never called in, apart from the 2 called in.
    await reloadAt(page, at(MON, '16:30'));
    await setRole(page, 'clinic-receptionist');
    await go(page, '#/home/handover', '[data-test="handover-first"]');
    const line = page.locator('[data-test="handover-still-open"]');
    await line.waitFor({ timeout: 30000 });
    const said = flat(await line.innerText());
    assert.match(said, /1 never called in, 2 called in and not finished/, `handover: ${said}`);
    assert.equal(await page.getAttribute('[data-test="handover-never-called"]', 'data-never'), '1');
    for (const [width, height] of [[390, 844], [320, 568]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(100);
      const fit = await page.evaluate(() => {
        const p = document.querySelector('[data-test="handover-still-open"]');
        const a = document.querySelector('[data-test="handover-still-open-link"]');
        const pr = p.getBoundingClientRect();
        const ar = a.getBoundingClientRect();
        return { sw: p.scrollWidth, cw: p.clientWidth, a: [ar.left, ar.right, ar.top, ar.bottom, ar.width, ar.height], p: [pr.left, pr.right, pr.top, pr.bottom], vw: document.documentElement.clientWidth, docW: document.documentElement.scrollWidth };
      });
      const at = `${width}x${height}: ${JSON.stringify(fit)}`;
      assert.ok(await page.locator('[data-test="handover-still-open-link"]').isVisible(), `the link is visible at ${at}`);
      assert.ok(fit.sw <= fit.cw, `the line does not overflow its box at ${at}`);
      const [al, ar, atop, abot, aw, ah] = fit.a;
      const [pl, pr, ptop, pbot] = fit.p;
      assert.ok(aw > 0 && ah > 0, `the link has a size at ${at}`);
      assert.ok(al >= pl - 0.5 && ar <= pr + 0.5 && atop >= ptop - 0.5 && abot <= pbot + 0.5, `the link is inside the line's box at ${at}`);
      assert.ok(al >= 0 && ar <= fit.vw, `the link is inside the screen at ${at}`);
      assert.ok(fit.docW <= fit.vw, `no sideways scroll at ${at}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });

    // (2) 08:30 Tuesday: the Clinic queue's line leads with 1 never called in, and the report says Never closed: 1.
    await reloadAt(page, at(TUE, '08:30'));
    await go(page, '#/clinics', '[data-test="queue-still-open"]');
    const q = page.locator('[data-test="queue-still-open"]');
    const qSaid = flat(await q.innerText());
    assert.match(qSaid, /^Yesterday: 1 never called in, 2 called in and not finished \(3 still open\)\./, `queue: ${qSaid}`);
    const qNever = await q.getAttribute('data-never');
    assert.equal(qSaid.match(/\d+/)?.[0], qNever, `the first number on the line is the never-called count, not the total: ${qSaid}`);
    assert.doesNotMatch(qSaid, /Close each one/, `called-in rows are not asked to be closed to put the figures right: ${qSaid}`);
    assert.match(qSaid, /those called in already count/, `queue: ${qSaid}`);
    await setRole(page, 'outpatient-manager');
    await go(page, `#/month-report?month=${MONTH}`, '[data-test="mr-never-closed"]');
    const report = flat(await page.innerText(`[data-test="mr-never-closed"] [data-site="${site.id}"]`));
    const reportNever = report.match(/Never closed: (\d+)/)?.[1];
    assert.equal(reportNever, '1', `report: ${report}`);
    assert.equal(qNever, reportNever, 'the queue line\'s never-called number is the report\'s Never closed');

    // (3) Clinic day for Monday: the walk-out is closed; the hint for the Called rows keeps their wait.
    await go(page, '#/home'); // setRole returns to the page it was on, and the report's route mark has no query
    await setRole(page, 'clinic-receptionist');
    await go(page, `#/clinics/summary/${MON}`, '[data-test="close-out"]');
    const day = flat(await page.innerText('[data-test="waiting-now"]'));
    assert.match(day, /Still open at the end of the day: 3: 1 never called in, 2 called in and not finished\./, `Clinic day: ${day}`);
    const row = (id) => page.locator(`[data-test="close-out"] li[data-appointment="${id}"]`);
    await page.waitForTimeout(TAP_GUARD_MS + 100);
    await row(p3.appointmentId).getByRole('button', { name: 'Left before being seen' }).click();
    await page.waitForSelector(`[data-test="close-out"] li[data-appointment="${p3.appointmentId}"][data-state="closed"]`, { timeout: 30000 });
    await go(page, `#/clinics/summary/${MON}`, '[data-test="close-out"] [data-test="not-tapped"]');
    const hint = flat(await page.innerText('[data-test="close-out"] [data-test="not-tapped"]'));
    assert.doesNotMatch(hint, /leave it out/, `hint beside Called rows: ${hint}`);
    assert.match(hint, /wait to be seen still counts/, `hint beside Called rows: ${hint}`);

    const measures = async () => (await desk('ospeli_clinics_day_summary', { date: MON, days: 1, format: 'detailed' })).siteMeasures.sites.find((s) => s.id === site.id);
    const before = await measures();
    assert.equal(before.seen, 2, 'two patients called in');
    await page.waitForTimeout(TAP_GUARD_MS + 100);
    await row(p1.appointmentId).locator('[data-test="seen-no-times"]').click();
    await page.waitForSelector(`[data-test="close-out"] li[data-appointment="${p1.appointmentId}"][data-state="closed"]`, { timeout: 30000 });
    const after = await measures();
    assert.equal(after.waitToBeSeenMedianSec, before.waitToBeSeenMedianSec, 'Seen, no times on a Called row leaves the median wait unchanged');
    assert.equal(after.seen + (after.noTimes || 0), before.seen + (before.noTimes || 0), 'patients seen unchanged');
    assert.equal(after.waitToBeSeenMedianSec != null, true, 'the median is still given');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
