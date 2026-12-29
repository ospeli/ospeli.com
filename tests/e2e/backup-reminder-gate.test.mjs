// Backup reminder on a phone with no site server (panel call 16 Dec 2026, pilot-1 gate,
// docs/decisions/2026-12-16-panel-pilot1-gate-calls.md item 1) at 390x844: once the site's own set-up
// finishes, the front desk's Now shows "Last backup of this phone" at once (before any walk or tap);
// when the clinic manager finishes a clinic, "Save today's backup" is offered and one tap saves the
// Data page's export file (a download); switching the reminder off on the Data page takes the line and
// the button away, and the switch is in the audit trail with the role. A reminder, never "automatic".
// AI helpers stay off throughout (the default). Own set-up, defaults; fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, 14:00 on a phone set to UTC: inside 08:00-16:00
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const ready = (page, route) => page.waitForFunction((r) => document.documentElement.dataset.route === r && document.documentElement.dataset.ready === 'true', route, { timeout: 60000 });
const nowDrawn = async (page) => {
  await page.evaluate(() => { location.hash = '#/data'; });
  await ready(page, '#/data');
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForSelector('#main [data-test="now-handover"]');
  await page.waitForFunction(() => !document.querySelector('#main [data-test="now-handover"][data-counting]') && document.documentElement.dataset.ready === 'true', null, { timeout: 30000 });
  await page.waitForTimeout(500); // the own set-up check runs after the strip
};
const line = (page) => page.locator('#main [data-test="now-handover"] [data-test="backup-age"]');
const summary = async (page) => {
  await page.evaluate(() => { location.hash = '#/clinics/summary'; });
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!document.querySelector('#main .cl[data-screen="summary"] [data-test="clinics"]'), null, { timeout: 60000 });
};

test('pilot-1 gate at 390x844: the backup reminder is on from the end of own set-up, offers "Save today\'s backup" at clinic close, and its off switch on the Data page is logged', { timeout: 300000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });

  // 1. The line from the end of own set-up: the front desk, with no walk and no tap yet.
  await setRole(page, 'clinic-receptionist');
  await nowDrawn(page);
  await line(page).waitFor();
  assert.match(await line(page).innerText(), /^Last backup of this phone: none yet\./);

  // 2. The clinic manager finishes a clinic: "Save today's backup", one tap, the export file.
  await setRole(page, 'outpatient-manager');
  await summary(page);
  assert.equal(await page.locator('#main [data-test="save-backup"]').count(), 0, 'not before a clinic is finished');
  const finish = page.locator('#main [data-test="mark-held"]').first();
  await finish.waitFor();
  await read(page);
  await finish.tap();
  const save = page.locator('#main [data-test="save-backup"]');
  await save.waitFor({ timeout: 30000 });
  assert.equal((await save.innerText()).trim(), 'Save today\'s backup');
  const card = await page.locator('#main [data-test="clinic-close-backup"]').innerText();
  assert.match(card, /Last backup of this phone: none yet\./);
  assert.doesNotMatch(card, /automatic/i, 'a reminder, never automatic');
  await read(page);
  const dl = page.waitForEvent('download');
  await save.tap();
  const file = await dl;
  assert.match(file.suggestedFilename(), /^ospeli-export-2026-11-10\.json$/, 'the same file as the Data page export');
  await page.waitForFunction(() => /^Saved: ospeli-export-/.test(document.querySelector('#main [data-test="save-backup-status"]')?.textContent || ''));
  await page.waitForFunction(() => /Last backup of this phone: today\./.test(document.querySelector('#main [data-test="clinic-close-backup"]')?.textContent || ''));

  // 3. The off switch on the Data page: the reminder goes, and the switch is in the trail.
  await page.evaluate(() => { location.hash = '#/data'; });
  await ready(page, '#/data');
  const box = page.locator('#main [data-test="backup-reminder"]');
  await page.waitForSelector('#main [data-test="backup-reminder"][data-on="true"]');
  assert.doesNotMatch(await box.innerText(), /automatic/i);
  assert.doesNotMatch(await box.innerText(), /\bnull\b/, 'a reminder never switched shows no "null" (site faults, 28 Dec)');
  await read(page);
  await page.locator('#main [data-test="backup-reminder-switch"]').tap();
  await page.waitForSelector('#main [data-test="backup-reminder"][data-on="false"]');
  assert.match(await page.locator('#main [data-test="backup-reminder-changed"]').innerText(), /^Backup reminder turned off by Outpatient manager at \d\d:\d\d\.$/);
  await page.waitForFunction(() => document.querySelector('#main td[data-action="backup.reminder-set"]')?.textContent === 'Backup reminder turned off', null, { timeout: 30000 });
  const logged = await page.evaluate(async () => (await window.ospeli.core.auditLog()).filter((e) => e.action === 'backup.reminder-set').map((e) => [e.actorRole, e.detail.on, typeof e.at]));
  assert.deepEqual(logged, [['outpatient-manager', false, 'string']], 'logged with role and time');

  await summary(page);
  assert.equal(await page.locator('#main [data-test="save-backup"]').count(), 0, 'off: no "Save today\'s backup"');
  await setRole(page, 'clinic-receptionist');
  await nowDrawn(page);
  assert.equal(await line(page).count(), 0, 'off: no backup line on Now');
  assert.equal(await page.evaluate(async () => !!(await window.ospeli.core.getMeta('agents', null))?.allowed), false, 'AI helpers stayed off');
  assert.deepEqual(errors, []);
  await context.close();
});
