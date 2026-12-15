// ospeli/ospeli#496 done_when, in the browser at 390x844 touch, on the own set-up (two sites, clinics
// only): (1) a walk-in marked "left before being seen" is not counted under "Still waiting" on Clinic
// day; (3) Now has no prescriptions tile, since no pharmacy counter is in use; (4) after the lead adds a
// desk's clinic taps file on the Data page, the lead's Clinic day shows no Finish clinic on that desk's
// clinic (RUNBOOK 4.3), while a clinic with no visits keeps it. The desk phone is built in code on a
// clock moved by hand; patient codes only, made-up site names. Items 1, 3 and 4 have unit tests too.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicFileFrom } from '../../web/app/core/clinic-pool.js';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const go = async (page, hash, sel) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x && document.documentElement.dataset.ready === 'true', hash, { timeout: 60000 });
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};

// The lead's phone, set up by taps with the own set-up's defaults (Main site and Second site, clinics only),
// finished as the clinic lead's own phone (Outpatient manager), who may finish clinics.
async function leadPhone(clock, { lead = true } = {}) {
  const opened = await openPage(env, { width: 390, height: 844, touch: true, clock, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  const { page } = opened;
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  for (const step of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
    await read(page); await page.locator('#main [data-test="own-next"]').tap();
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  // #420: the clinic lead's phone taps once on "Who uses this phone?" to finish as the Outpatient manager.
  const leadChip = page.locator('#main [data-test="own-phone-role"][data-role="outpatient-manager"]');
  if (lead && await leadChip.count()) { await read(page); await leadChip.tap(); }
  await read(page); await page.locator('#main [data-test="own-finish"]').tap();
  await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
  return opened;
}
const stillWaiting = async (page) => {
  await go(page, '#/clinics/summary', '#main [data-test="still-waiting"]');
  return page.locator('#main [data-test="still-waiting"]').allInnerTexts();
};
const clean = (errors) => errors.filter((e) => !/favicon/.test(e));

test('#496 items 1 and 3 at 390px: a walk-in who left before being seen is not "still waiting", and Now has no prescriptions tile', async () => {
  const { context, page, errors } = await leadPhone(T('14:00'));
  try {
    const before = await stillWaiting(page);
    const asked = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const core = window.ospeli.core;
      const desk = (name, input) => runCommand(core, name, input, { type: 'human', role: 'clinic-receptionist' });
      const q = await desk('ospeli_clinics_queue', {});
      const c = q.clinics.find((x) => x.service === 'general-medicine' && x.placeId === 'dept-own-1-consulting');
      const w = await desk('ospeli_clinics_add_here', { sessionId: c.sessionId });
      return { sessionId: c.sessionId, appointmentId: w.appointmentId };
    });
    const added = await stillWaiting(page);
    assert.notDeepEqual(added, before, 'the new walk-in is counted while waiting');
    await page.evaluate(async (id) => {
      const { runCommand } = await import('/app/core/commands.js');
      await runCommand(window.ospeli.core, 'ospeli_slots_cancel', { appointmentId: id, by: 'patient', reason: 'Left before being seen' }, { type: 'human', role: 'clinic-receptionist' });
    }, asked.appointmentId);
    assert.deepEqual(await stillWaiting(page), before, 'once they left unseen, the walk-in is not still waiting');

    await go(page, '#/home', '#main [data-test="now-flow"]');
    const tiles = await page.locator('#main [data-test="now-flow"] .flow-tile').allInnerTexts();
    assert.ok(tiles.length > 0, 'Now shows its flow tiles');
    assert.ok(!tiles.some((t) => /prescription/i.test(t)), `no prescriptions tile on a set-up with no pharmacy: ${JSON.stringify(tiles)}`);
    assert.deepEqual(clean(errors), []);
  } finally { await context.close(); }
});

test('#496 item 4 at 390px: after the lead adds a desk\'s clinic taps file, the lead\'s Clinic day has no Finish clinic on that desk\'s clinic', async () => {
  // The desk's phone, set up the same way: one walk-in seen and finished in the morning.
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  t = Date.parse(T('09:00'));
  const sessionId = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const a = await as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId });
  t = Date.parse(T('09:20')); await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: a.appointmentId, step: 'called' });
  t = Date.parse(T('09:40')); await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: a.appointmentId, step: 'finished' });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-496-'));
  const file = path.join(dir, 'desk.json');
  await writeFile(file, JSON.stringify((await clinicFileFrom(core, { type: 'human', role: 'outpatient-manager' })).file));

  const { context, page, errors } = await leadPhone(T('16:00'));
  try {
    const card = `#main li.cl-day[data-session="${sessionId}"]`;
    await go(page, '#/clinics/summary', card);
    const seen = await page.evaluate(async (sid) => {
      const { runCommand } = await import('/app/core/commands.js');
      const d = await runCommand(window.ospeli.core, 'ospeli_clinics_day_summary', {}, { type: 'human', role: 'outpatient-manager' });
      const c = d.clinics.find((x) => x.sessionId === sid);
      return { date: d.date, asOf: d.asOf, state: c?.state, start: c?.start, end: c?.end, used: c?.used, openCount: c?.openCount, mayMarkHeld: c?.mayMarkHeld };
    }, sessionId);
    assert.equal(await page.locator(`${card} [data-test="mark-held"]`).count(), 1, `before: a clinic with no visits may be finished here: ${JSON.stringify(seen)}`);

    await page.evaluate(() => { location.hash = '#/data'; });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/data' && document.documentElement.dataset.ready === 'true');
    await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 });
    await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; });
    await page.waitForSelector('[data-test="clinic-taps-file"]', { state: 'attached' });
    await page.setInputFiles('[data-test="clinic-taps-file"]', file);
    await page.waitForFunction(() => document.querySelector('[data-test="clinic-taps-status"]').textContent.length > 0);
    assert.match(await page.textContent('[data-test="clinic-taps-status"]'), /^\d+ new clinic taps/);
    assert.doesNotMatch(await page.textContent('[data-test="clinic-taps-status"]'), /not added/i);

    await go(page, '#/clinics/summary', card);
    assert.equal((await page.innerText(`${card} [data-test="day-figures"] [data-fig="used"] dd`)).trim(), '1', 'the desk\'s visit is counted here');
    assert.equal(await page.locator(`${card} [data-test="mark-held"]`).count(), 0, 'no Finish clinic on the desk\'s clinic (RUNBOOK 4.3)');
    assert.ok(await page.locator('#main li.cl-day [data-test="mark-held"]').count() > 0, 'clinics with no visits keep Finish clinic');
    assert.deepEqual(clean(errors), []);
  } finally { await context.close(); }
});
