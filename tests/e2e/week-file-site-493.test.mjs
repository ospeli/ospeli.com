// ospeli/ospeli#493 (SIM-1 layer 2 week 3): two desk phones, one per site, saved weekly files of one
// name (ospeli-week-<date>-clinic-receptionist.json), so one overwrote the other on a USB stick.
// done_when, 390x844 touch: own set-up (Main site, Second site); the front desk adds a walk-in at one
// site and taps Save weekly file on the Data page; the file name names that site. The Main site phone
// and the Second site phone save different names. Synthetic data only (the own set-up's default names).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2027-01-18T08:12:00Z'; // Mon 18 Jan 2027, 08:12 on a phone set to UTC: clinics open
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"] [data-test="clinic"]'), null, { timeout: 60000 });

async function deskFileName(site) {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);
  // Add a patient here now > General medicine at this site > Walk-in: arrived now.
  await read(page); await page.locator('#main [data-test="add-here"]').tap();
  await page.waitForSelector('#main [data-test="add-panel"]');
  const clinic = page.locator('#main [data-test="add-clinic"][data-service="general-medicine"]', { hasText: site.split(' ')[0] });
  assert.equal(await clinic.count(), 1, `one General medicine clinic at ${site}`);
  await read(page); await clinic.tap();
  await read(page); await page.locator('#main [data-test="add-walk-in"]').tap();
  await page.waitForFunction(() => document.querySelectorAll('#main [data-test="here-now"] .cl-row[data-state="arrived"]').length === 1, null, { timeout: 30000 });
  await page.evaluate(() => { location.hash = '#/data'; });
  const save = page.locator('#main [data-test="week-save"]');
  await save.waitFor();
  await save.scrollIntoViewIfNeeded();
  await read(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), save.tap()]);
  const name = dl.suggestedFilename();
  assert.deepEqual(errors, []);
  await context.close();
  return name;
}

test('done_when (#493) at 390x844: the Main site and Second site desk phones save weekly files of different names, each naming its site', async () => {
  const main = await deskFileName('Main site');
  const second = await deskFileName('Second site');
  assert.equal(main, 'ospeli-week-2027-01-18-main-site-clinic-receptionist.json');
  assert.equal(second, 'ospeli-week-2027-01-18-second-site-clinic-receptionist.json');
});
