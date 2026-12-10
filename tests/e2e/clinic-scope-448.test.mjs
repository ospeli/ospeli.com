// ospeli/ospeli#448 in the browser (pilot, minor). Tue: two desk phones set up the same way each tap one
// walk-in, one at each site. Fri 16:00: the lead adds both weekly files and opens Clinic day. Clinic
// measures counts Friday, which has no taps; its scope line must name the day and say the week's taps are
// here (never a bare "no clinic taps yet", which reads as "the combine failed"). "No clinic taps yet" stays
// only while the phone holds no clinic taps for any day. After the combine, the Data page points to where
// the week's figures are read. The files are made by the same code on synthetic phones with no screen, on
// clocks moved by hand; patient codes only, made-up site names (the own setup's defaults).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp } from 'node:fs/promises';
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

const TUE = '2026-11-10';
const FRI = '2026-11-13';
const at = (day, hhmm) => `${day}T${hhmm}:00.000Z`;
const lead = { type: 'human', role: 'outpatient-manager' };

// A desk phone at site k (1 or 2) that adds one walk-in on Tuesday and calls it in.
async function deskFile(dir, k, arrive, call) {
  let t = Date.parse(at(TUE, '07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (n, input = {}) => runCommand(core, n, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const sessionId = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === `dept-own-${k}-consulting`).sessionId;
  t = Date.parse(at(TUE, arrive));
  const w = await as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId });
  t = Date.parse(at(TUE, call));
  await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: w.appointmentId, step: 'called' });
  const file = path.join(dir, `week-${k}.json`);
  await writeFile(file, JSON.stringify((await weekFileFrom(core, lead)).file));
  return file;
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

test('#448 done_when at 390x844: after Friday\'s combine, Clinic measures names Friday and says the week\'s taps are here; "no clinic taps yet" only on a phone with none; the Data page points to the week\'s figures', { timeout: 180000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-448-'));
  const a = await deskFile(dir, 1, '09:00', '09:30');
  const b = await deskFile(dir, 2, '10:00', '10:15');
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: at(FRI, '08:20'), example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await setUp(page);
  await page.clock.setFixedTime(new Date(at(FRI, '16:00')));
  await setRole(page, 'outpatient-manager');

  // (2) Before any file: the phone holds no clinic taps at all, so "no clinic taps yet" is right.
  await go(page, '#/clinics/summary', '#main [data-test="sm-scope"]');
  assert.match(await text(page, '#main [data-test="sm-scope"]'), /no clinic taps yet/);

  // (3) The combine, and where to read the week.
  await go(page, '#/data', '[data-test="week-pool"]');
  assert.equal(await page.locator('[data-test="week-where"]').isVisible(), false, 'nothing to point at before a file is added');
  assert.match(await add(page, a), /Clinic taps: \d+ new clinic taps, 0 already here\.$/);
  assert.match(await add(page, b), /Clinic taps: \d+ new clinic taps, 0 already here\.$/);
  assert.equal(await page.locator('[data-test="week-where"]').isVisible(), true, 'after the combine the card points to the week\'s figures');
  const where = await text(page, '[data-test="week-where"]');
  assert.match(where, /Clinic day/); assert.match(where, /Monthly report/);
  assert.deepEqual(await page.locator('[data-test="week-where"] a').evaluateAll((as) => as.map((x) => x.getAttribute('href'))), ['#/clinics/summary', '#/month-report?month=2026-11']);

  // (1) Clinic day on Friday: names the day, says the other days' taps are here; never a bare "no clinic taps yet".
  await go(page, '#/clinics/summary', '#main [data-test="sm-scope"]');
  const scope = await text(page, '#main [data-test="sm-scope"]');
  assert.doesNotMatch(scope, /no clinic taps yet/, `bare "no clinic taps yet" after the combine: ${scope}`);
  assert.match(scope, /No clinic taps for Fri 13 Nov\. Taps from Main site and Second site are here for other days: see A month or the Monthly report\./, scope);
  assert.deepEqual(errors, []);
  await context.close();
});
