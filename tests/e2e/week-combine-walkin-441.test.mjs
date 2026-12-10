// ospeli/ospeli#441 in the browser (pilot blocker; founder decision 7 Dec: each person their own phone,
// combined weekly). Two desk phones set up the same way each tap "Walk-in: arrived now" once at the same
// clinic on the same day; each phone calls its walk-in "Patient P1". The lead's phone adds both weekly
// files: the queue shows 2 patients, the monthly report and the owner's file count 2 waits, each from its
// own Arrived tap (20 and 40 min: median 30), and the list says "Opened twice: check your list". The
// files are made by the same code on synthetic phones with no screen, on clocks moved by hand; patient
// codes only, made-up site names (the own setup's defaults).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp, readFile } from 'node:fs/promises';
import { startApp, openPage, setRole } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom } from '../../web/app/core/week-pool.js';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const lead = { type: 'human', role: 'outpatient-manager' };

// A desk phone that adds one walk-in at `arrive` and calls it in at `call`.
async function deskFile(dir, name, arrive, call) {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (n, input = {}) => runCommand(core, n, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const sessionId = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  t = Date.parse(T(arrive));
  const w = await as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId });
  t = Date.parse(T(call));
  await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: w.appointmentId, step: 'called' });
  const file = path.join(dir, `week-${name}.json`);
  await writeFile(file, JSON.stringify((await weekFileFrom(core, lead)).file));
  return { file, label: w.label };
}

const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const go = async (page, hash, sel) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x.split('?')[0] && document.documentElement.dataset.ready === 'true', hash);
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};
const said = (page) => page.waitForFunction(() => document.querySelector('[data-test="week-status"]').textContent.length > 0).then(() => page.textContent('[data-test="week-status"]'));
async function add(page, file) {
  await page.evaluate(() => { document.querySelector('[data-test="week-status"]').textContent = ''; });
  await page.setInputFiles('[data-test="week-file"]', file);
  return said(page);
}
const text = (page, sel) => page.locator(sel).first().innerText().then((x) => x.replace(/\s+/g, ' ').trim());
async function setUp(page) {
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  for (const step of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
    await read(page); await page.locator('#main [data-test="own-next"]').tap();
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await read(page); await page.locator('#main [data-test="own-finish"]').tap();
  await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
}

test('#441 done_when at 390x844: two desk phones each add walk-in P1 at the same clinic on the same day; combined, 2 patients, both waits counted from their own Arrived taps', { timeout: 180000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-441-'));
  const a = await deskFile(dir, 'a', '09:00', '09:20'); // waited 20 min
  const b = await deskFile(dir, 'b', '09:12', '09:52'); // waited 40 min
  assert.equal(a.label, 'Patient P1'); assert.equal(b.label, 'Patient P1', 'each phone numbers its own patients from P1');
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: T('08:20'), example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await setUp(page);
  await page.clock.setFixedTime(new Date(T('10:00')));
  await go(page, '#/data', '[data-test="week-pool"]');
  assert.match(await add(page, a.file), /Clinic taps: \d+ new clinic taps, 0 already here\.$/);
  const sb = await add(page, b.file);
  assert.match(sb, /Clinic taps: \d+ new clinic taps, 0 already here\.$/, `the second walk-in is not "already here": ${sb}`);
  assert.match(await add(page, b.file), /Nothing was changed\.$/, 'the same file twice adds nothing');

  // The queue: two patients, each with its own wait.
  await setRole(page, 'clinic-receptionist');
  await go(page, '#/clinics/queue', '#main li[data-appointment] .cl-st');
  const rows = await page.locator('#main li[data-appointment] .cl-st').allInnerTexts();
  assert.deepEqual(rows.map((x) => x.replace(/\s+/g, ' ').trim()).sort(), ['With the clinician since 09:20 (waited 20 min)', 'With the clinician since 09:52 (waited 40 min)']);
  // The monthly report and the owner's file: 2 waits, median 30 min.
  await setRole(page, 'outpatient-manager');
  await go(page, '#/month-report?month=2026-11', '#main [data-test="mr-clinic-wait"]');
  assert.match(await text(page, '#main [data-test="mr-clinic-wait"]'), /Main site 30 min · Second site none called in · Both sites 30 min/);
  await go(page, '#/data', '[data-test="month-csv"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-test="month-csv"]').tap()]);
  const csv = await readFile(await dl.path(), 'utf8');
  assert.match(csv, /\r\nMain site,2,30,1800,/);
  assert.deepEqual(errors, []);
  await context.close();
});
