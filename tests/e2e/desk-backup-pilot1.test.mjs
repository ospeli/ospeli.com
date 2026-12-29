// The backup reminder on the front desk phone (pilot-1 gate, docs/decisions/2026-12-16-panel-pilot1-gate-calls.md
// item 1; gap found by Lane B on 17 Dec 2026) at 390x844: a new phone (Example Polyclinic first, then the
// site's own set-up) used by the Clinic receptionist holds the day's taps, so at the end of its day (every
// clinic of today past its end time) its clinic queue shows the same reminder and the same
// "Save today's backup" button as the planner's Clinic day: one tap saves the Data page's export file, and
// the reminder then reads "Last backup of this phone: today.". Not offered during the day, nor when the
// reminder is switched off on the Data page; practice refuses the save (PRACTICE_REFUSED) and saves nothing.
// Works with no connection (the phone is on its own). AI helpers stay off. Fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, 14:00 on a phone set to UTC: inside 08:00-16:00
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"] [data-test="clinic"]'), null, { timeout: 60000 });
// Away and back, so the queue is read afresh.
const queue = async (page) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me' && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);
  await page.waitForTimeout(300);
};
const card = (page) => page.locator('#main [data-test="clinic-close-backup"]');
const save = (page) => page.locator('#main [data-test="save-backup"]');
const reminder = (page, on) => page.evaluate(async (v) => {
  const { setReminder } = await import(new URL('core/backup-age.js', location.href).href);
  await setReminder(window.ospeli.core, 'outpatient-manager', v);
}, on);

test('pilot-1 gate at 390x844: the front desk queue offers "Save today\'s backup" at the end of its day; off switch and practice respected', { timeout: 300000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
  await setRole(page, 'clinic-receptionist');

  // During the day: one walk-in tapped in at the desk; no backup card yet.
  await queue(page);
  for (const sel of ['#main [data-test="add-here"]', '#main [data-test="add-clinic"][data-service="general-medicine"]', '#main [data-test="add-walk-in"]']) { await read(page); await page.locator(sel).first().tap(); }
  await page.waitForSelector('#main [data-test="here-now"] .cl-row[data-state="arrived"]');
  await queue(page);
  assert.equal(await save(page).count(), 0, 'not offered while the day\'s clinics run');

  // The end of the desk's day: past 16:00 on the site's clock.
  await page.clock.setSystemTime(new Date('2026-11-10T16:10:00Z'));
  await queue(page);
  await save(page).waitFor({ timeout: 30000 });
  assert.equal((await save(page).innerText()).trim(), 'Save today\'s backup', 'the same words as the planner\'s button');
  assert.match(await card(page).locator('[data-test="backup-age"]').innerText(), /^Last backup of this phone: none yet\./);
  assert.doesNotMatch(await card(page).innerText(), /automatic/i, 'a reminder, never automatic');
  await context.setOffline(true); // a phone on its own: the save needs no connection
  await read(page);
  const dl = page.waitForEvent('download');
  await save(page).tap();
  const file = await dl;
  assert.match(file.suggestedFilename(), /^ospeli-export-2026-11-10\.json$/, 'the same file as the Data page export');
  await page.waitForFunction(() => /^Saved: ospeli-export-/.test(document.querySelector('#main [data-test="save-backup-status"]')?.textContent || ''));
  await page.waitForFunction(() => /^Last backup of this phone: today\./.test(document.querySelector('#main [data-test="clinic-close-backup"] [data-test="backup-age"]')?.textContent || ''));
  const saved = await page.evaluate(async () => (await window.ospeli.core.auditLog()).filter((e) => e.action === 'data.exported').map((e) => e.actorRole));
  assert.deepEqual(saved, ['clinic-receptionist'], 'the save is in the audit trail with the desk\'s role');
  await context.setOffline(false);

  // A full phone (night list 2 item 3, follow-up): the save is refused, said in the app's own words,
  // never the browser's. Chromium's own quota control sets the app's quota below what it holds; a write
  // is tried until the browser refuses it (its quota figure is kept for a few seconds).
  const cdp = await context.newCDPSession(page);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: env.base, quotaSize: 1 });
  const probe = () => page.evaluate(() => new Promise((resolve) => {
    const tx = window.ospeli.core.db.db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ id: 'desk-backup-probe', value: Date.now() });
    tx.oncomplete = () => resolve('saved');
    tx.onabort = () => resolve(tx.error?.name || 'aborted');
  }));
  let refused = await probe();
  for (let i = 0; i < 60 && refused === 'saved'; i += 1) { await page.waitForTimeout(1000); refused = await probe(); }
  assert.equal(refused, 'QuotaExceededError', 'the browser refuses writes (test set-up)');
  let fullDownloads = 0;
  const countFull = () => { fullDownloads += 1; };
  page.on('download', countFull);
  await queue(page);
  await save(page).waitFor({ timeout: 30000 });
  await read(page);
  await save(page).tap();
  await page.waitForFunction(() => /^The backup was not saved\./.test(document.querySelector('#main [data-test="save-backup-status"]')?.textContent || ''), null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => document.querySelector('#main [data-test="save-backup-status"]').textContent), 'The backup was not saved. This phone is full.');
  assert.equal(fullDownloads, 0, 'full: no file handed over');
  page.off('download', countFull);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: env.base });
  for (let i = 0; i < 60 && (await probe()) !== 'saved'; i += 1) await page.waitForTimeout(1000); // space again

  // The reminder switched off (Data page switch): no card, no button.
  await reminder(page, false);
  await queue(page);
  assert.equal(await card(page).count(), 0, 'off: no reminder on the desk queue');
  assert.equal(await save(page).count(), 0, 'off: no "Save today\'s backup"');

  // On again, in practice: the button is there but saves nothing.
  await reminder(page, true);
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('[data-test="me-practice-start"]');
  await read(page);
  await page.locator('[data-test="me-practice-start"]').tap();
  await page.waitForSelector('[data-test="me-practice-leave"]');
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  await queue(page);
  await save(page).waitFor({ timeout: 30000 });
  await read(page);
  await save(page).tap();
  await page.waitForFunction(() => /export, import and reset wait until you leave practice/.test(document.querySelector('#toast')?.textContent || ''), null, { timeout: 10000 });
  await page.waitForTimeout(1500);
  assert.equal(downloads, 0, 'practice: no file saved');
  assert.equal(await page.evaluate(() => document.querySelector('#main [data-test="save-backup-status"]')?.textContent || ''), '', 'practice: nothing said to be saved');

  assert.equal(await page.evaluate(async () => !!(await window.ospeli.core.getMeta('agents', null))?.allowed), false, 'AI helpers stayed off');
  // The full phone's whole error goes to the console, for whoever looks into it; nothing else.
  assert.deepEqual(errors.filter((e) => !e.startsWith('Ospeli: this phone could not save.')), []);
  await context.close();
});
