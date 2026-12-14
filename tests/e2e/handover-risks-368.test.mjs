// Shift handover risk lines (ospeli/ospeli#368, major; round 4 done_when added 7 Dec).
// done_when, at 390x844:
// - the handover shows "Waiting to send: N" when this phone has kept changes (N > 0), the phones gone
//   quiet for 30 min (the same source as Now's "Phones gone quiet") and the issues not received after
//   the set time, each on a short line of its own;
// - long waits name the site;
// - the Outpatient manager's handover lists open complaints and concerns with a count;
// - a handover recorded on phone A shows as "last handover" on phone B linked to the same site server;
// - the page is no taller than #380's handover (pilot/handover-short d33b9b5a) for the same seed.
// Example Polyclinic, fixed clocks; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: clinics running (#380's seed)
const SHOTS = process.env.OSPELI_SHOTS || null;
// The page height on this seed at 390x844, as the Outpatient manager, measured with this file's own
// steps on #380's handover once merged with the stack this branch starts from (pilot/handover-short
// d33b9b5a on stack-crew22 and stores-flag, before #368): 1,692 px. The #368 lines may not grow it.
// (#380's branch alone: 1,547 px, with complaints still hidden from this role and no not-received group.)
const SHORT_HEIGHT = 1692;
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const drawnCount = (page) => page.evaluate(() => Number(document.documentElement.dataset.handover || 0));
async function openHandover(page) {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  const was = await drawnCount(page);
  await page.evaluate(() => { location.hash = '#/home/handover'; });
  await page.waitForFunction((n) => document.documentElement.dataset.route === '#/home/handover' && Number(document.documentElement.dataset.handover || 0) > n, was, { timeout: 60000 });
  await page.evaluate(() => window.scrollTo(0, 0));
}
const text = (page, sel) => page.locator(sel).innerText().then((t) => t.replace(/\s+/g, ' ').trim());
// A line is one line: no taller than one line of text, or one 44 px tap target beside it.
const oneLine = (page, sel) => page.$eval(sel, (e) => Math.round(e.getBoundingClientRect().height));

// #380's Tuesday: two patients waiting the same 35 min at Riverside's general medicine clinic.
async function tuesday(page) {
  await page.clock.fastForward(40 * 60e3);
  const q = await run(page, 'ospeli_clinics_queue', { sessionId: 'ses-50930' }, 'clinic-receptionist');
  // #378's live day moved the early arrivals; take the first two still booked, both due by 10:50.
  const late = q.patients.filter((p) => p.state === 'booked').sort((a, b) => a.slotTime.localeCompare(b.slotTime)).slice(0, 2);
  assert.ok(late.every((p) => p.slotTime <= '10:50'), `two booked patients due by 10:50: ${JSON.stringify(late.map((p) => p.slotTime))}`);
  assert.equal(late.length, 2, 'two booked patients at Riverside');
  for (const p of late) assert.equal((await run(page, 'ospeli_slots_step', { appointmentId: p.appointmentId, step: 'arrived' }, 'clinic-receptionist')).status, 'done');
  const hazard = await run(page, 'ospeli_tasks_request', { kind: 'room-clean', locationId: 'dept-central-waiting', detail: 'Safety hazard, such as broken glass' }, 'clinic-receptionist');
  assert.equal(hazard.status, 'done', JSON.stringify(hazard));
  await page.clock.fastForward(35 * 60e3);
}

test('done_when (#368) at 390x844, Example Polyclinic: the Outpatient manager\'s handover lists complaints, issues not received, long waits by site, and is no taller than #380\'s', { timeout: 240000 }, async (t) => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
  await setRole(page, 'outpatient-manager');
  await tuesday(page);
  const away = await run(page, 'ospeli_stock_requests', { state: 'on-its-way', limit: 200 }, 'outpatient-manager');
  assert.ok(!away.error, `the Outpatient manager may read the issues on their way: ${JSON.stringify(away)}`);
  const late = away.requests.filter((q) => q.notReceived);
  assert.ok(late.length >= 1, 'the seed has an issue not received after the set time');
  await openHandover(page);
  const main = '#main [data-test="handover"]';
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/368-handover-outpatient-manager-390.png`, fullPage: true }); }

  // Complaints, with a count, for the Outpatient manager (on stack-p2 "Not shown for your role").
  const complaints = await text(page, `${main} [data-test="handover-complaints"]`);
  assert.match(complaints, /^Complaints: \d+ open, \d+ overdue/, complaints);
  assert.doesNotMatch(complaints, /Not shown for your role/);
  assert.doesNotMatch(await text(page, `${main} [data-kind="feedback"]`), /Not shown for your role/);
  assert.match(await text(page, `${main} [data-kind="feedback"]`), /Complaints and concerns \(\d+\)/);

  // Issues not received after the set time: a line of their own in the first part, with the count.
  const nr = `${main} [data-test="handover-first"] [data-test="handover-not-received"]`;
  assert.equal(await page.locator(nr).count(), 1, 'a line for the issues not received');
  assert.match(await text(page, nr), new RegExp(`^Not received after 2 h: ${late.length}\\b`));
  assert.ok(await oneLine(page, nr) <= 48, `one short line (${await oneLine(page, nr)} px)`);

  // Long waits name the clinic's site.
  const waits = await page.$$eval(`${main} [data-test="handover-waits"] li`, (els) => els.map((e) => e.textContent));
  assert.ok(waits.length >= 1, 'the Tuesday has long waits');
  // #378's live day adds pharmacy counter waits, which name their site as "Central site".
  assert.deepEqual(waits.filter((w) => !/\((Central|Riverside)\)|, (Central|Riverside) site\b/.test(w)), [], `every wait names its site: ${JSON.stringify(waits)}`);

  // Not linked to a site server: no outbox and no other phones, so neither line shows.
  assert.equal(await page.locator(`${main} [data-test="handover-waiting-send"]`).count(), 0);
  assert.equal(await page.locator(`${main} [data-test="handover-quiet"]`).count(), 0);

  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  t.diagnostic(`page height at 390x844: ${height} px (#380's handover on this stack before #368: ${SHORT_HEIGHT} px)`);
  assert.ok(height <= SHORT_HEIGHT, `no taller than #380's handover for the same seed before #368 (${height} > ${SHORT_HEIGHT})`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});

// Two phones linked to one site server (Example Polyclinic), and a third device that synced once and
// then went quiet. The manager's phone hands over; the reception phone, offline with one tap kept,
// shows that handover as the last one, "Waiting to send: 1" and the quiet device by its label.
test('done_when (#368) at 390x844, linked phones: a handover on phone A is the last handover on phone B; phone B shows Waiting to send: N and the phones gone quiet', { timeout: 300000 }, async (t) => {
  const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ospeli-handover-risks-'));
  const clock = { now: Date.parse('2026-11-10T13:30:00Z') }; // Tuesday 09:30 at the example sites
  const site = await startServer({ file: join(dir, 'site.db'), port: 0, end: new Date(clock.now).toISOString(), clock: () => new Date(clock.now), consoleMode: 'none', example: 'polyclinic' });
  t.after(async () => { await site.close(); rmSync(dir, { recursive: true, force: true }); });
  const codeFor = async (label, role) => { await site.consoleLine('add device'); await site.consoleLine(label); return /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine(String(role)))[1]; };
  // The front desk tablet connects, syncs once and goes quiet.
  const paired = await fetch(`${site.url}/api/v1/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site.url }, body: JSON.stringify({ code: await codeFor('front desk tablet', 20) }) });
  await fetch(`${site.url}/api/v1/sync`, { headers: { Cookie: paired.headers.get('set-cookie').split(';')[0] } }).then((r) => r.json());
  clock.now += 31 * 60e3; // 10:01
  const phone = async (label, role) => {
    const code = await codeFor(label, role);
    const context = await env.browser.newContext({ ospeliExample: null, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, locale: 'en-GB', timezoneId: 'Etc/GMT+4' });
    await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
    const page = await context.newPage();
    await page.clock.install({ time: new Date(clock.now) });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
    await page.goto(`${site.url}/app/`);
    await page.waitForSelector('html[data-ready="connect"]');
    await page.fill('[data-test="connect-code"]', code);
    await page.locator('[data-test="connect-btn"]').tap();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    return { context, page, errors };
  };
  const a = await phone('manager phone', 23); // Outpatient manager
  const b = await phone('reception phone', 20); // Clinic receptionist

  // Phone A hands over.
  await openHandover(a.page);
  assert.equal(await a.page.locator('#main [data-test="handover-none"]').count(), 1, 'no handover yet');
  const was = await drawnCount(a.page);
  await a.page.locator('#main [data-test="handover-give"]').tap();
  await a.page.waitForFunction((n) => Number(document.documentElement.dataset.handover || 0) > n && document.querySelector('#main [data-test="handover-last"]'), was, { timeout: 30000 });
  assert.match(await text(a.page, '#main [data-test="handover-last"]'), /by the outpatient manager/);
  const given = await site.core.events({ type: 'handover.given' });
  assert.equal(given.length, 1, 'the handover is one event in the site\'s shared log');

  // Phone B sees it as the last handover, once it has synced.
  await waitUntil(b.page, async () => (await window.ospeli.core.events({ type: 'handover.given' })).length === 1, null, { timeout: 30000 });
  await openHandover(b.page);
  assert.match(await text(b.page, '#main [data-test="handover-last"]'), /^Last handover .* by the outpatient manager\./, 'phone B shows phone A\'s handover');
  assert.equal(await b.page.locator('#main [data-test="handover-none"]').count(), 0);

  // The quiet device, by its label, as on Now's "Phones gone quiet"; the phones in use are not listed.
  const quiet = '#main [data-test="handover-first"] [data-test="handover-quiet"]';
  assert.equal(await b.page.locator(quiet).count(), 1, 'a line for the phones gone quiet');
  const q = await text(b.page, quiet);
  assert.match(q, /^Phones quiet 30 min: 1\b.*front desk tablet/, q);
  assert.doesNotMatch(q, /manager phone|reception phone/);
  assert.ok(await oneLine(b.page, quiet) <= 48, `one short line (${await oneLine(b.page, quiet)} px)`);
  assert.equal(await b.page.locator('#main [data-test="handover-waiting-send"]').count(), 0, 'nothing waiting to send yet');

  // Phone B loses the connection and taps Arrived once: kept on the phone. The handover says so.
  await b.context.setOffline(true);
  await b.page.waitForFunction(() => document.documentElement.dataset.site === 'offline', null, { timeout: 15000 });
  await b.page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await b.page.waitForSelector('.cl [data-step="arrived"]', { timeout: 30000 });
  await b.page.locator('.cl [data-step="arrived"]').first().tap();
  await b.page.waitForFunction(() => document.querySelector('[data-test="site-status"]')?.dataset.waiting === '1', null, { timeout: 15000 });
  await openHandover(b.page);
  const send = '#main [data-test="handover-first"] [data-test="handover-waiting-send"]';
  assert.equal(await b.page.locator(send).count(), 1, 'a line for what waits to send');
  assert.match(await text(b.page, send), /^Waiting to send: 1\b/);
  assert.ok(await oneLine(b.page, send) <= 48, `one short line (${await oneLine(b.page, send)} px)`);
  assert.match(await text(b.page, '#main [data-test="handover-last"]'), /by the outpatient manager/, 'still the last handover offline');
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await b.page.screenshot({ path: `${SHOTS}/368-handover-linked-offline-390.png`, fullPage: true }); }
  assert.ok(await b.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  assert.deepEqual(a.errors, []);
  assert.deepEqual(b.errors, []);
  await a.context.close();
  await b.context.close();
});
