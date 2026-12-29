// Reliability of the pilot's own screens (reliability lane 1, 28 Dec): with no connection on an open from
// the phone's saved copy, every pilot screen (walk mode, the clinic queue, Clinic day, the Data page, own
// set-up, the monthly report) opens and a weekly file is saved; in a browser that blocks storage (a
// private window) the app runs and says nothing is kept; on a phone whose storage refuses to save (full),
// the weekly save, the export and the combine each say so in words; and a storage that cannot be read
// at start gives the "could not start" card, read out at once. Synthetic data only: Example Polyclinic,
// the own set-up's made-up site names, patient codes only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { startApp, openPage, setRole } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom } from '../../web/app/core/week-pool.js';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env; let dir;
before(async () => { env = await startApp(); dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-reliability-')); });
after(async () => { await env.close(); await rm(dir, { recursive: true, force: true }); });

const NET = /net::|ERR_INTERNET_DISCONNECTED|Failed to (load resource|fetch)/;
const PHONE = { width: 390, height: 844, touch: true, locale: 'en-GB', timezoneId: 'UTC' };
const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
// The pilot's own screens (registry.js PILOT_MODULES), each opened by its address.
const PILOT_SCREENS = ['#/process/walk', '#/clinics/queue', '#/clinics/summary', '#/data', '#/welcome/own', '#/month-report'];

// Open a page by its address and wait until the app has drawn it there; answers what is wrong with it.
async function opens(page, hash) {
  const n = await page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([want, was]) => Number(document.documentElement.dataset.drawn || 0) > was && document.documentElement.dataset.route === want, [hash.split('?')[0], n], { timeout: 30000 });
  await page.waitForTimeout(300); // a page may read more after it is drawn
  return page.evaluate(() => {
    const main = document.querySelector('#main');
    if (main.querySelector('[data-test="page-not-saved"]')) return 'not saved on this phone';
    if ([...main.querySelectorAll('h2')].some((h) => h.textContent.trim() === 'Something went wrong')) return 'Something went wrong';
    if (!main.innerText.trim()) return 'empty';
    return null;
  });
}
// The phone's own copy (the service worker) in charge, as on a phone that has opened the app before.
async function saved(page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i += 1) {
    await page.reload(); await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the app\'s own copy is in charge (test set-up)');
}
// Close the "where do you work" sheet a first open asks, as a person who keeps the department given.
// A browser that keeps nothing asks again on every open (data-asking="true"): the same answer.
async function notNow(page) {
  if (await page.locator('#dept-sheet[open][data-asking]').count()) {
    await page.locator('#dept-sheet [data-test="dept-close"]').press('Enter');
    await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
  }
}
// This phone's own set-up with the defaults (Main site and Second site), as the site lead runs it.
async function ownSetUp(page) {
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  for (const step of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
    await read(page); await page.locator('#main [data-test="own-next"]').tap();
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await read(page); await page.locator('#main [data-test="own-finish"]').tap();
  await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
}
// Another phone's weekly file, set up the same way: one arrival tapped at the desk, and one walk.
async function otherPhoneFile() {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const session = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in' });
  const apt = (await as('booking-clerk')('ospeli_slots_book', { sessionId: session, slotTime: '08:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
  t = Date.parse(T('08:10')); await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: apt, step: 'arrived' });
  t = Date.parse(T('09:00'));
  const tap = as('ops-manager');
  await tap('ospeli_walks_start', { title: 'Morning clinic visit', guidanceSeen: true, department: 'outpatients' });
  t += 30e3; await tap('ospeli_walks_step_start', { listStep: 1 });
  t += 90e3; await tap('ospeli_walks_step_start', { listStep: 2 }); t += 150e3; await tap('ospeli_walks_step_done');
  t += 30e3; await tap('ospeli_walks_step_start', { listStep: 8 });
  await tap('ospeli_walks_finish', {});
  const file = path.join(dir, 'week-other.json');
  await writeFile(file, JSON.stringify((await weekFileFrom(core, { type: 'human', role: 'outpatient-manager' })).file));
  return file;
}
const weekSaid = (page) => page.waitForFunction(() => (document.querySelector('[data-test="week-status"]')?.textContent || '').length > 0, null, { timeout: 15000 })
  .then(() => page.evaluate(() => { const s = document.querySelector('[data-test="week-status"]'); return { words: s.textContent, ok: s.dataset.ok }; }));
const clearSaid = (page) => page.evaluate(() => { const s = document.querySelector('[data-test="week-status"]'); s.textContent = ''; delete s.dataset.ok; });

test('390x844, opened from the phone\'s own copy with no connection: every pilot screen opens, and a weekly file is saved', { timeout: 240000 }, async () => {
  const { context, page } = await openPage(env, { ...PHONE, clock: '2026-11-11T14:00:00Z', example: 'polyclinic', department: null });
  await saved(page);
  await setRole(page, 'outpatient-manager');
  // The browser is closed and opened again later with no connection: a new tab at the app's address.
  await page.close();
  await context.setOffline(true);
  const again = await context.newPage();
  const errors = [];
  again.on('pageerror', (e) => errors.push(String(e)));
  again.on('console', (m) => { if (m.type() === 'error' && !NET.test(m.text())) errors.push(m.text()); });
  await again.goto(env.appUrl);
  await again.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  assert.equal(await again.evaluate(() => navigator.onLine), false, 'no connection');
  assert.equal(await again.evaluate(() => document.documentElement.dataset.role), 'outpatient-manager', 'the phone\'s own data, kept');
  const broken = [];
  for (const hash of PILOT_SCREENS) {
    const wrong = await opens(again, hash);
    if (wrong) broken.push(`${hash}: ${wrong}`);
  }
  assert.deepEqual(broken, [], 'pilot screens that did not open with no connection');
  // The weekly file is saved with no connection: the file is made on the phone.
  await opens(again, '#/data');
  await again.waitForSelector('[data-test="week-save"]');
  await read(again);
  const [dl] = await Promise.all([again.waitForEvent('download', { timeout: 15000 }), again.locator('[data-test="week-save"]').tap()]);
  assert.match(dl.suggestedFilename(), /^ospeli-week-\d{4}-\d\d-\d\d-.*outpatient-manager\.json$/);
  const s = await weekSaid(again);
  assert.equal(s.ok, 'true', s.words);
  assert.match(s.words, /^Saved /);
  assert.deepEqual(errors, [], 'no page errors with no connection');
  await context.close();
});

test('390x844, a browser that blocks storage (a private window): the app opens, the queue and the walk work, and every line says nothing is kept', { timeout: 180000 }, async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE, clock: '2026-11-11T14:00:00Z', example: 'polyclinic', department: null });
  // From the next load on, the browser refuses the app's storage, as a private window may.
  await context.addInitScript(() => {
    IDBFactory.prototype.open = function () { throw new DOMException('The user denied permission to access the database.', 'SecurityError'); };
  });
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await notNow(page);
  assert.equal(await page.evaluate(() => window.ospeli.core.db.kind), 'memory', 'kept in the page only');
  await setRole(page, 'outpatient-manager');
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('#main #storage-status');
  assert.equal(await page.textContent('#main #storage-status'), 'Not saved: this browser blocks storage');
  // The Data page says so, and no line on it says the browser keeps the data.
  assert.equal(await opens(page, '#/data'), null);
  assert.match(await page.innerText('main .page-head'), /This browser is blocking storage, so changes will be lost when you close the page\./);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#main [data-test="storage-kept"]').isVisible(), false, 'no line about the browser keeping the data');
  assert.doesNotMatch(await page.innerText('main'), /Kept on this device|has not agreed to keep/);
  // The pilot screens still open, and a tap at the desk is taken (for this page only).
  for (const hash of PILOT_SCREENS) assert.equal(await opens(page, hash), null, hash);
  await setRole(page, 'clinic-receptionist');
  await opens(page, '#/clinics/queue');
  await notNow(page);
  const btn = page.locator('.cl li[data-appointment] [data-step="arrived"]:not([disabled])').first();
  await btn.waitFor({ timeout: 20000 });
  const id = await btn.evaluate((b) => b.closest('li').dataset.appointment);
  await read(page); await btn.tap();
  await page.waitForFunction((x) => document.querySelector(`.cl li[data-appointment="${x}"]`)?.dataset.state === 'arrived', id, { timeout: 15000 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('390x844, a phone whose storage refuses to save (full): Save weekly file, Export and Add a phone\'s weekly file each say so; once it can save, all three work', { timeout: 240000 }, async () => {
  const file = await otherPhoneFile();
  const { context, page, errors } = await openPage(env, { ...PHONE, clock: T('08:20'), example: null, department: null });
  await ownSetUp(page);
  await setRole(page, 'outpatient-manager');
  assert.equal(await opens(page, '#/data'), null);
  await page.waitForSelector('[data-test="week-add"]');
  // From here the phone is full: the browser's quota for the app is set below what it already holds
  // (Chromium's own control, as DevTools' "Simulate custom storage quota"), so every write is refused
  // by the browser itself, with QuotaExceededError on its transaction.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: env.base, quotaSize: 1 });
  // The browser checks its quota against a figure it keeps for a few seconds, so a write is tried
  // until it is refused (up to a minute). Each try waits for its transaction to finish: a refused
  // write fails only when the transaction ends, not when the record is handed over.
  const probe = () => page.evaluate(() => new Promise((resolve) => {
    const tx = window.ospeli.core.db.db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ id: 'reliability-probe', value: Date.now() });
    tx.oncomplete = () => resolve('saved');
    tx.onabort = () => resolve(tx.error?.name || 'aborted');
  }));
  let refused = await probe();
  for (let i = 0; i < 60 && refused === 'saved'; i += 1) { await page.waitForTimeout(1000); refused = await probe(); }
  assert.equal(refused, 'QuotaExceededError', 'the browser refuses writes (test set-up)');
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  // Save weekly file: no file, and the words say why.
  await read(page); await page.locator('[data-test="week-save"]').tap();
  let s = await weekSaid(page);
  assert.equal(s.ok, 'false', s.words);
  // A full phone is said as full, never in the browser's own words (night list 2 item 3).
  assert.equal(s.words, 'No file was saved: this phone is full. Free up space, then try again.');
  // Export: no file, and the words say why.
  await read(page); await page.locator('#main button:text-is("Export JSON")').tap();
  await page.waitForFunction(() => /^The export was not saved\. This phone is full\./.test(document.querySelector('#toast')?.textContent || ''), null, { timeout: 10000 });
  // Add a phone's weekly file: not added, said in words.
  await clearSaid(page);
  await page.setInputFiles('[data-test="week-file"]', file);
  s = await weekSaid(page);
  assert.equal(s.ok, 'false', s.words);
  assert.match(s.words, /^Not added\. Nothing was changed\. Walks not added\. Nothing was changed\. This phone is full\./);
  assert.equal(downloads, 0, 'no file was handed over');
  // The phone has space again: each works, and the file's walk and tap are in once.
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: env.base });
  await clearSaid(page);
  await page.setInputFiles('[data-test="week-file"]', file);
  s = await weekSaid(page);
  assert.equal(s.ok, 'true', s.words);
  assert.match(s.words, /^Walks: 1 new walk/);
  await clearSaid(page);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), (async () => { await read(page); await page.locator('[data-test="week-save"]').tap(); })()]);
  assert.match(dl.suggestedFilename(), /^ospeli-week-/);
  assert.equal((await weekSaid(page)).ok, 'true');
  const [ex] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), (async () => { await read(page); await page.locator('#main button:text-is("Export JSON")').tap(); })()]);
  assert.match(ex.suggestedFilename(), /^ospeli-export-/);
  assert.deepEqual(await page.evaluate(() => window.ospeli.core.verifyAudit()), { ok: true });
  // Each refusal's whole error goes to the console, for whoever looks into it (night list 2 item 3); nothing else.
  assert.deepEqual(errors.filter((e) => !e.startsWith('Ospeli: this phone could not save.')), [], 'nothing went unsaid: no page errors');
  await context.close();
});

test('storage that cannot be read at start: "Ospeli could not start" is read out at once (role alert) and says to reload', { timeout: 120000 }, async () => {
  const { context, page } = await openPage(env, { ...PHONE, clock: '2026-11-11T14:00:00Z', example: 'polyclinic', department: null });
  await context.addInitScript(() => {
    IDBObjectStore.prototype.get = function () { throw new DOMException('Internal error opening backing store for indexedDB.open.', 'UnknownError'); };
  });
  await page.reload();
  const card = page.locator('#main [data-test="boot-failed"]');
  await card.waitFor({ timeout: 30000 });
  assert.equal(await card.getAttribute('role'), 'alert');
  assert.equal((await card.locator('h2').innerText()).trim(), 'Ospeli could not start');
  assert.match(await card.innerText(), /Reload the page\./);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no sideways scroll');
  await context.close();
});

test('390x844, a write that fails at commit on the clinic queue: the step says "Not saved. This phone could not save (UnknownError).", the add "Not added." the same, never the browser\'s words (night list 3 item 1)', { timeout: 180000 }, async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE, clock: T('09:00'), example: null, department: null });
  await ownSetUp(page);
  await setRole(page, 'clinic-receptionist');
  assert.equal(await opens(page, '#/home'), null); // set-up ends on the queue: away and back, so the queue is drawn anew
  assert.equal(await opens(page, '#/clinics/queue'), null);
  await notNow(page);
  for (const sel of ['#main [data-test="add-here"]', '#main [data-test="add-clinic"][data-service="general-medicine"]', '#main [data-test="add-walk-in"]']) { await read(page); await page.locator(sel).first().tap(); }
  const called = page.locator('.cl li[data-appointment] [data-step="called"]:not([disabled])').first();
  await called.waitFor({ timeout: 20000 });
  // From here a stand-in store: each write is taken, then fails at commit with the browser's own error,
  // as IndexedDB's transaction does when it aborts (IDBAdapter answers with the transaction's error).
  await page.evaluate(() => {
    window.ospeli.core.db._write = () => new Promise((resolve, reject) => setTimeout(() => reject(new DOMException('The write did not commit (stand-in).', 'UnknownError')), 0));
  });
  const toast = (re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#toast')?.textContent || ''), re.source, { timeout: 10000 })
    .then(() => page.evaluate(() => document.querySelector('#toast').textContent));
  await read(page); await called.tap();
  assert.equal(await toast(/^Not saved\./), 'Not saved. This phone could not save (UnknownError).');
  await page.evaluate(() => { document.querySelector('#toast').textContent = ''; });
  for (const sel of ['#main [data-test="add-here"]', '#main [data-test="add-clinic"][data-service="general-medicine"]', '#main [data-test="add-walk-in"]']) {
    if (sel.endsWith('add-here"]') && await page.locator('#main [data-test="add-panel"]').count()) continue; // the panel stays open
    await read(page); await page.locator(sel).first().tap();
  }
  const said = await toast(/^Not added/);
  assert.match(said, /This phone could not save \(UnknownError\)\.$/, said);
  assert.doesNotMatch(said, /stand-in/);
  // The whole error goes to the console, for whoever looks into it; nothing else.
  assert.deepEqual(errors.filter((e) => !e.startsWith('Ospeli: this phone could not save.')), []);
  await context.close();
});
