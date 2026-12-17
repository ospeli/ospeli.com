// ospeli/ospeli#419: on a phone linked to its site, with no signal, "Add a patient here now" keeps
// Walk-in and the booked times working, as Arrived does (#362): each add is kept on the phone with the
// time of the tap and sent when the signal is back. After the site's own setup (P23) the queue starts
// empty, so this panel is how every patient gets on.
// done_when (1) at 390x844: own setup at the server window, the receptionist's phone paired, then no
// signal; one walk-in and one booked patient (a time on the site's own list) added; no add-panel button
// disabled; the bar says "Waiting to send: 2".
// done_when (2): back online the site holds exactly 2 appointment.booked and 2 appointment.arrived,
// each timed within 10 s of its tap and marked offline "tapped"; the walk-in has no slot time.
// done_when (3): each patient gets one new code; two phones adding with no signal at the same time
// never get the same code (the site gives the code when the add arrives).
// The site names are made up ("Hilltop", "Lakeside"): synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TZ = 'UTC'; // the site server takes its offset from this computer; the phones are set to UTC too
const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { ROLES } = await import('../../web/app/core/model.js');
const { chromium } = createRequire(import.meta.url)('playwright');

const SHOTS = process.env.OSPELI_SHOTS || '';
const MIN = 60e3;
const START = Date.parse('2026-11-11T10:00:00.000Z'); // a Wednesday, 10:00 at the site: inside 08:00-16:00
const RECEPTION = ROLES.findIndex((r) => r.id === 'clinic-receptionist') + 1;
const dir = mkdtempSync(join(tmpdir(), 'ospeli-desk-add-offline-'));
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); rmSync(dir, { recursive: true, force: true }); });

async function ownSite(name) {
  const base = Date.now();
  const t = { jump: 0 };
  const site = await startServer({ file: join(dir, `${name}.db`), port: 0, clock: () => new Date(START + (Date.now() - base) + t.jump), consoleMode: 'none', notify: () => {} });
  for (const line of ['setup site', 'Hilltop, Lakeside', 'Mon-Fri 08:00-16:00', '1, 2', '60']) await site.consoleLine(line);
  assert.match(await site.consoleLine('yes'), /is set up/);
  return { site, t };
}
async function codeFor(site, label) {
  await site.consoleLine('add device');
  await site.consoleLine(label);
  return /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine(String(RECEPTION)))[1];
}
async function deskPhone(site, label, { width = 390, height = 844 } = {}) {
  const code = await codeFor(site, label);
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true, isMobile: width < 800, timezoneId: 'UTC', locale: 'en-GB' });
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(START) });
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
  // The page the phone opened on is this one too: wait for the one asked for, or it replaces the panel opened on the first.
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics/queue', null, { timeout: 60000 });
  await page.waitForSelector('.cl[data-screen="queue"] [data-test="add-here"]', { timeout: 60000 });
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
const disabledInPanel = (page) => page.$$eval('.cl [data-test="add-panel"] button[disabled]', (bs) => bs.map((b) => `${b.dataset.test || ''}: ${b.textContent.trim()}`));
// Open the panel and pick the first clinic, then wait for its free times.
async function openPanel(page) {
  if (!(await page.$('.cl [data-test="add-panel"]'))) await page.locator('.cl [data-test="add-here"]').tap();
  await page.waitForSelector('.cl [data-test="add-panel"]');
  await page.locator('.cl [data-test="add-clinic"]').first().tap();
  await page.waitForSelector('.cl [data-test="add-walk-in"]');
  await page.waitForFunction(() => document.querySelector('.cl [data-test="add-booked"], .cl [data-test="add-no-slots"]'), null, { timeout: 15000 });
}
async function addOffline(page, sel, n) {
  await openPanel(page);
  assert.deepEqual(await disabledInPanel(page), [], 'no add-panel button is greyed out with no signal');
  const btn = page.locator(`.cl ${sel}`).first();
  const slot = await btn.getAttribute('data-slot');
  const at = await page.evaluate(() => Date.now());
  await btn.tap();
  await page.waitForFunction((k) => document.querySelector('[data-test="site-status"]').dataset.waiting === String(k), n, { timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('.cl [data-test="add-panel"]'), null, { timeout: 15000 }); // done: the panel closes, as online
  return { at, slot };
}
const newEvents = async (site, type, before) => (await site.core.events({ type })).filter((e) => e.seq > before);
const lastSeq = async (site) => (await site.core.events()).reduce((m, e) => Math.max(m, e.seq), 0);

test('#419 done_when at 390x844: with no signal the desk adds a walk-in and a booked patient; both wait on the phone, then reach the site once each, timed at the tap', async () => {
  const { site, t } = await ownSite('one');
  try {
    const { context, page, errors } = await deskPhone(site, 'front desk phone');
    const from = await lastSeq(site);
    await goOffline(context, page);

    const walk = await addOffline(page, '[data-test="add-walk-in"]', 1);
    assert.doesNotMatch(await page.textContent('#toast'), /Not (added|saved)/, 'said as kept, not as a failure');
    await page.clock.fastForward(2 * MIN); t.jump += 2 * MIN; // the next patient two minutes later
    const booked = await addOffline(page, '[data-test="add-booked"]', 2);
    assert.match(booked.slot, /^\d\d:\d\d$/, 'a time from the site\'s own list');

    assert.match(await page.textContent('[data-test="site-status"]'), /Waiting to send: 2\./);
    // The panel stays usable offline: every button there, and a booked time already kept is not offered again.
    await openPanel(page);
    assert.deepEqual(await disabledInPanel(page), [], 'still none greyed out after the two adds');
    assert.equal(await page.locator(`.cl [data-test="add-booked"][data-slot="${booked.slot}"]`).count(), 0, 'the time just kept is not offered again');
    assert.match(await page.textContent('.cl [data-test="add-kept"]'), /2 waiting to send/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, 'add-offline-390.png'), fullPage: true }); }
    assert.equal((await newEvents(site, 'appointment.booked', from)).length, 0, 'nothing reached the site yet');

    // Five minutes with no signal, then it comes back.
    t.jump += 5 * MIN;
    await page.clock.setSystemTime(new Date(await page.evaluate(() => Date.now()) + 5 * MIN));
    await goOnline(context, page);
    await page.waitForTimeout(6000); // a few more syncs send nothing again
    const bookedEvs = await newEvents(site, 'appointment.booked', from);
    const arrivedEvs = await newEvents(site, 'appointment.arrived', from);
    assert.equal(bookedEvs.length, 2, 'exactly 2 appointment.booked');
    assert.equal(arrivedEvs.length, 2, 'exactly 2 appointment.arrived');
    const taps = [walk, booked];
    for (const [i, e] of bookedEvs.entries()) {
      const arr = arrivedEvs.find((x) => x.subject === e.subject);
      assert.ok(arr, `the booking ${e.subject} is marked arrived`);
      for (const x of [e, arr]) {
        assert.ok(Math.abs(Date.parse(x.at) - taps[i].at) < 10e3, `${x.type} ${i + 1} is timed at its tap (${x.at})`);
        assert.equal(x.offline, 'tapped');
      }
    }
    assert.equal(bookedEvs[0].data.slotTime ?? null, null, 'the walk-in has no slot time');
    assert.equal(bookedEvs[0].data.bookedFrom, 'walk-in');
    assert.equal(bookedEvs[1].data.slotTime, booked.slot, 'the booked patient keeps the time tapped');
    const opened = await newEvents(site, 'code.opened', from);
    assert.equal(opened.length, 2, 'one new code each');
    assert.deepEqual(bookedEvs.map((e) => e.data.code), opened.map((e) => e.subject), 'each booking holds its own new code');
    assert.notEqual(opened[0].subject, opened[1].subject);
    // On screen both are on the queue, here now.
    await page.waitForFunction(() => document.querySelectorAll('.cl [data-test="here-now"] .cl-row[data-state="arrived"]').length === 2, null, { timeout: 15000 });
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await site.close();
  }
});

test('#419 done_when (3): two desk phones adding with no signal at the same time get different codes, and no clash', async () => {
  const { site } = await ownSite('two');
  try {
    const a = await deskPhone(site, 'desk phone A');
    const b = await deskPhone(site, 'desk phone B');
    const from = await lastSeq(site);
    await goOffline(a.context, a.page);
    await goOffline(b.context, b.page);
    await addOffline(a.page, '[data-test="add-walk-in"]', 1);
    await addOffline(b.page, '[data-test="add-walk-in"]', 1);
    await goOnline(a.context, a.page);
    await goOnline(b.context, b.page);
    const opened = await newEvents(site, 'code.opened', from);
    const bookedEvs = await newEvents(site, 'appointment.booked', from);
    assert.equal(opened.length, 2);
    assert.equal(bookedEvs.length, 2);
    assert.equal(new Set(opened.map((e) => e.subject)).size, 2, 'two patients, two codes');
    assert.equal(new Set(bookedEvs.map((e) => e.data.code)).size, 2, 'never the same code on two patients');
    if (SHOTS) {
      for (const [width, height] of [[360, 780], [1280, 800]]) {
        const p = await deskPhone(site, `desk ${width}`, { width, height });
        await goOffline(p.context, p.page);
        await openPanel(p.page);
        await p.page.screenshot({ path: join(SHOTS, `add-offline-${width}.png`), fullPage: true });
        assert.deepEqual(await disabledInPanel(p.page), []);
        await p.context.close();
      }
    }
    assert.deepEqual([...a.errors, ...b.errors], []);
    await a.context.close();
    await b.context.close();
  } finally {
    await site.close();
  }
});
