// ospeli/ospeli#419 (with #362, #349, #400/#402): on a phone linked to its site server, with no
// signal, "Add a patient here now" keeps Walk-in and the booked times. Each add is kept on the phone
// with its tap time (the P2 outbox) and sent when the signal is back, as Arrived on a booked row is.
// The site's server gives each patient its new number when the add arrives, so two phones adding at
// the same time never get the same number. Site names are made up ("Hilltop", "Lakeside"): synthetic
// data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { runCommand } = await import('../../web/app/core/commands.js');
const { ROLES } = await import('../../web/app/core/model.js');
const { chromium } = createRequire(import.meta.url)('playwright');

const SHOTS = process.env.OSPELI_SHOTS || '';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-desk-add-offline-'));
let browser;
const servers = [];
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); for (const s of servers) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

const RECEPTION = ROLES.findIndex((r) => r.id === 'clinic-receptionist') + 1;
// The site's own set-up at the server window (P23, #397): two sites, open all week all day, two clinics.
async function ownSite(name) {
  const site = await startServer({ file: join(dir, `${name}.db`), port: 0, notify: () => {} });
  servers.push(site);
  for (const line of ['setup site', 'Hilltop, Lakeside', 'Mon-Sun 00:00-23:59', '1, diabetes', '60']) await site.consoleLine(line);
  assert.match(await site.consoleLine('yes'), /is set up/);
  return site;
}
async function pairedPhone(site, label, { width = 390, height = 844 } = {}) {
  await site.consoleLine('add device');
  await site.consoleLine(label);
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine(String(RECEPTION)))[1];
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: width < 800, deviceScaleFactor: 1 });
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${site.url}/app/`);
  await page.waitForSelector('html[data-ready="connect"]');
  await page.fill('[data-test="connect-code"]', code);
  await page.locator('[data-test="connect-btn"]').tap();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => setTimeout(r, 1500))));
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await page.waitForSelector('#main .cl [data-test="add-here"]', { timeout: 60000 });
  return { context, page, errors };
}
const goOffline = async (context, page) => {
  await context.setOffline(true);
  await page.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 15000 });
};
const goOnline = async (context, page) => {
  await context.setOffline(false);
  await page.waitForFunction(() => document.documentElement.dataset.site === 'connected' && document.querySelector('[data-test="site-status"]').dataset.waiting === '0', null, { timeout: 30000 });
};
const waitingIs = (page, n) => page.waitForFunction((k) => document.querySelector('[data-test="site-status"]')?.dataset.waiting === String(k), n, { timeout: 15000 });
const panelDisabled = (page) => page.$$eval('#main [data-test="add-panel"] button[disabled]', (bs) => bs.map((b) => `${b.dataset.test}: ${b.textContent.trim()}`));
// Open the panel and pick the first clinic; the walk-in button and the site's free times show.
async function openPanel(page) {
  if (!(await page.locator('#main [data-test="add-panel"]').count())) await page.locator('#main [data-test="add-here"]').tap();
  await page.waitForSelector('#main [data-test="add-panel"]');
  const chip = page.locator('#main [data-test="add-clinic"]').first();
  if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.tap();
  await page.waitForSelector('#main [data-test="add-walk-in"]');
  await page.waitForFunction(() => document.querySelector('#main [data-test="add-booked"]') || document.querySelector('#main [data-test="add-no-slots"]'), null, { timeout: 15000 });
  return chip.getAttribute('data-session');
}
const siteEvents = async (site, type) => site.core.events({ type });

test('done_when at 390x844: own set-up, receptionist phone offline, a walk-in and a booked patient added; "Waiting to send: 2"; back online each reaches the site once, timed at its tap', async () => {
  const site = await ownSite('one');
  const { context, page, errors } = await pairedPhone(site, 'front desk phone');
  assert.equal((await siteEvents(site, 'appointment.booked')).length, 0, 'own set-up: the queue starts empty');
  await goOffline(context, page);
  const sessionId = await openPanel(page);
  assert.match(await page.textContent('#main [data-test="add-panel"]'), /taps are kept on this phone/i);
  assert.deepEqual(await panelDisabled(page), [], 'no add-panel button is greyed out while offline');
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, 'desk-add-offline-panel-390.png'), fullPage: true }); }

  const taps = [];
  taps.push({ kind: 'walk-in', at: await page.evaluate(() => Date.now()) });
  await page.locator('#main [data-test="add-walk-in"]').tap();
  await waitingIs(page, 1);
  await page.waitForTimeout(1500);
  await openPanel(page);
  assert.deepEqual(await panelDisabled(page), [], 'still none greyed out after the first add');
  const slot = page.locator('#main [data-test="add-booked"]').first();
  const slotTime = await slot.getAttribute('data-slot');
  taps.push({ kind: 'booked', slotTime, at: await page.evaluate(() => Date.now()) });
  await slot.tap();
  await waitingIs(page, 2);
  assert.match(await page.textContent('[data-test="site-status"]'), /Waiting to send: 2\./);
  // The kept adds show on the queue in words, and the booked time is not offered again.
  await page.waitForFunction(() => document.querySelectorAll('#main [data-test="add-queued"]').length === 2, null, { timeout: 15000 });
  const kept = await page.$$eval('#main [data-test="add-queued"]', (ls) => ls.map((l) => l.textContent));
  assert.ok(kept.some((t) => /walk-in/i.test(t) && /waiting to send/i.test(t)), kept.join(' | '));
  assert.ok(kept.some((t) => t.includes(slotTime) && /waiting to send/i.test(t)), kept.join(' | '));
  await openPanel(page);
  assert.equal(await page.locator(`#main [data-test="add-booked"][data-slot="${slotTime}"]`).count(), 0, 'a time kept for a patient is not offered again');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'desk-add-offline-kept-390.png'), fullPage: true });
  assert.equal((await siteEvents(site, 'appointment.booked')).length, 0, 'nothing reached the site while offline');

  await page.waitForTimeout(11000); // the signal comes back a while later
  await goOnline(context, page);
  await page.waitForTimeout(5000); // more syncs send nothing again
  const booked = await siteEvents(site, 'appointment.booked');
  const arrived = await siteEvents(site, 'appointment.arrived');
  assert.equal(booked.length, 2, 'exactly 2 appointment.booked');
  assert.equal(arrived.length, 2, 'exactly 2 appointment.arrived');
  for (const [i, e] of booked.entries()) {
    assert.ok(Math.abs(Date.parse(e.at) - taps[i].at) < 10e3, `booking ${i + 1} timed at its tap (${e.at})`);
    assert.ok(Date.parse(e.recordedAt) - Date.parse(e.at) >= 10e3, 'and recorded when it reached the site');
    assert.equal(e.offline, 'tapped');
    assert.equal(e.data.sessionId, sessionId);
  }
  for (const [i, e] of arrived.entries()) {
    assert.ok(Math.abs(Date.parse(e.at) - taps[i].at) < 10e3, `arrival ${i + 1} timed at its tap (${e.at})`);
    assert.equal(e.offline, 'tapped');
    assert.equal(e.subject, booked[i].subject);
  }
  const asDesk = { type: 'human', role: 'clinic-receptionist', via: 'console' };
  const { appointments } = await runCommand(site.core, 'ospeli_slots_appointments', { sessionId, limit: 50 }, asDesk);
  const walkIn = appointments.find((a) => a.id === booked[0].subject);
  const withTime = appointments.find((a) => a.id === booked[1].subject);
  assert.equal(walkIn.slotTime ?? null, null, 'a walk-in has slotTime null');
  assert.equal(withTime.slotTime, slotTime);
  const opened = await siteEvents(site, 'code.opened');
  assert.equal(opened.length, 2, 'one new code for each patient');
  assert.deepEqual(booked.map((e) => e.data.code).sort(), opened.map((e) => e.subject).sort());
  assert.equal(new Set(booked.map((e) => e.data.code)).size, 2, 'two codes, not one');
  // On the phone: both patients on the queue with their numbers, nothing left waiting.
  await page.waitForFunction(() => document.querySelectorAll('#main [data-test="add-queued"]').length === 0, null, { timeout: 15000 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('two phones adding offline at the same time: each patient gets their own number when sent, and a booked time given twice is said in plain words', async () => {
  const site = await ownSite('two');
  const a = await pairedPhone(site, 'desk phone 1');
  const b = await pairedPhone(site, 'desk phone 2');
  // Every message the phone shows, kept for the test (a message shows for a few seconds).
  for (const p of [a, b]) await p.page.evaluate(() => { window.__toasts = []; new MutationObserver(() => window.__toasts.push(document.querySelector('#toast').textContent)).observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true }); });
  await goOffline(a.context, a.page);
  await goOffline(b.context, b.page);
  const times = [];
  for (const p of [a, b]) {
    await openPanel(p.page);
    assert.deepEqual(await panelDisabled(p.page), []);
    await p.page.locator('#main [data-test="add-walk-in"]').tap();
    await waitingIs(p.page, 1);
    await p.page.waitForTimeout(1000);
    await openPanel(p.page);
    const slot = p.page.locator('#main [data-test="add-booked"]').first();
    times.push(await slot.getAttribute('data-slot'));
    await slot.tap();
    await waitingIs(p.page, 2);
  }
  assert.equal(times[0], times[1], 'both phones took the same booked time while offline');
  await goOnline(a.context, a.page);
  await goOnline(b.context, b.page);
  await a.page.waitForTimeout(3000);
  const opened = await siteEvents(site, 'code.opened');
  const booked = await siteEvents(site, 'appointment.booked');
  assert.equal(booked.length, 3, 'two walk-ins and the first booking of that time');
  assert.equal(opened.length, 3, 'no code made for the add that could not be booked');
  assert.equal(new Set(booked.map((e) => e.data.code)).size, 3, 'every patient their own number');
  assert.equal(booked.filter((e) => e.data.slotTime === times[0]).length, 1, 'the time is given once');
  for (const e of booked) assert.equal(e.offline, 'tapped');
  const said = await b.page.evaluate(() => window.__toasts.join(' | '));
  assert.match(said, new RegExp(`not saved: The ${times[0]} time in this clinic was given to Patient P\\d+ meanwhile\\. Add the patient as a walk-in`), said);
  assert.deepEqual([...a.errors, ...b.errors], []);
  await a.context.close();
  await b.context.close();
});
