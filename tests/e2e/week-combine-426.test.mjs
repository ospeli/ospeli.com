// ospeli/ospeli#426 in the browser (founder decision 7 Dec: each person their own phone, combined
// weekly, clinic waits from the Arrived tap everywhere). The lead's phone, set up the same way as the
// others, adds each phone's weekly file with one tap on the Data page: walks and clinic taps together.
// The same file twice adds nothing; a visit walked on two phones is asked about first (#387).
// Note (#438): on phones on their own no screen can make this visit on two phones. A patient is only
// on the phone that added or booked them, so the front desk taps Arrived and Call in on its own phone
// (#393), and a nurse phone has no desk patient to Call in. Here the same visit is built in code on
// both phones (`phone()` books it on each), to prove the combine joins the taps; that case comes only
// from a phone linked to the site server. The desk phone (A) tapped Arrived at 08:10, phone B Call in
// at 08:40 for the same visit. While
// waiting, the queue, Now and Both sites say the same wait from A's Arrived tap; combined, the queue,
// the monthly report and the owner's file say 30 min, from that Arrived tap. The files are made by the
// same code on synthetic phones with no screen, on clocks moved by hand; patient codes only, made-up
// site names (the own setup's defaults).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp, readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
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
const TITLE = 'Morning clinic visit';
const SHOTS = process.env.OSPELI_SHOTS || process.env.SHOTS_DIR || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const lead = { type: 'human', role: 'outpatient-manager' };

async function phone() {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const session = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in' });
  const apt = (await as('booking-clerk')('ospeli_slots_book', { sessionId: session, slotTime: '08:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
  const walk = async (hhmm, mapId = null) => {
    t = Date.parse(T(hhmm));
    const tap = as('ops-manager');
    await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title: TITLE, guidanceSeen: true, department: 'outpatients' });
    t += 30e3; await tap('ospeli_walks_step_start', { listStep: 1 });
    for (const n of [2, 3, 4]) { t += 90e3; await tap('ospeli_walks_step_start', { listStep: n }); t += 150e3; await tap('ospeli_walks_step_done'); }
    // "Left" is the list's 8 on every walk: walk 1's untapped list steps 5 to 7 stay on the map since #467 item 6 (#293), and do not happen on a repeat walk either.
    t += 30e3; await tap('ospeli_walks_step_start', { listStep: 8 });
    return (await tap('ospeli_walks_finish', mapId ? { leftover: 'did-not-happen' } : {})).mapId;
  };
  return { core, as, apt, walk, at: (hhmm) => { t = Date.parse(T(hhmm)); } };
}
async function files(dir) {
  const A = await phone(); const B = await phone();
  A.at('08:10'); await A.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: A.apt, step: 'arrived' });
  await B.core.appendEvents([{ type: 'appointment.called', subject: B.apt, actorRole: 'clinic-nurse', at: T('08:40'), data: null }], 'clinic-nurse', 'call-in');
  const mA = await A.walk('09:00'); await A.walk('10:00', mA);
  const mB = await B.walk('11:00'); await B.walk('12:00', mB);
  const out = {};
  for (const [k, p] of [['a', A], ['b', B]]) { out[k] = path.join(dir, `week-${k}.json`); await writeFile(out[k], JSON.stringify((await weekFileFrom(p.core, lead)).file)); }
  return out;
}

const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const go = async (page, hash, sel) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x.split('?')[0] && document.documentElement.dataset.ready === 'true', hash);
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};
const said = (page) => page.textContent('[data-test="week-status"]');
async function add(page, file) {
  await page.evaluate(() => { document.querySelector('[data-test="week-status"]').textContent = ''; });
  await page.setInputFiles('[data-test="week-file"]', file);
  await page.waitForFunction(() => document.querySelector('[data-test="week-status"]').textContent.length > 0 || !document.querySelector('[data-test="week-ask"]').hidden);
}
const statusSaid = (page) => page.waitForFunction(() => document.querySelector('[data-test="week-status"]').textContent.length > 0).then(() => said(page));
const eventCount = (page) => page.evaluate(async () => (await window.ospeli.core.events()).length);
const visitMaps = (page) => page.evaluate(async (t) => ((await window.ospeli.core.getMeta('process-maps', null))?.maps || []).filter((m) => m.title === t).map((m) => (m.walks || []).length), TITLE);
const text = (page, sel) => page.locator(sel).first().innerText().then((x) => x.replace(/\s+/g, ' ').trim());
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function setUp(page, tap) {
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  for (const step of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
    await read(page); await tap(page.locator('#main [data-test="own-next"]'));
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await read(page); await tap(page.locator('#main [data-test="own-finish"]'));
  await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
}
// The card's 44 px targets and 15 px words.
const cardFaults = (page) => page.evaluate(() => {
  const out = []; const card = document.querySelector('[data-test="week-pool"]');
  for (const b of card.querySelectorAll('button')) { if (b.offsetParent === null) continue; const r = b.getBoundingClientRect(); if (r.height < 43.5) out.push(`${b.textContent}: ${r.height}`); }
  for (const p of card.querySelectorAll('p, h2')) if (p.offsetParent !== null && parseFloat(getComputedStyle(p).fontSize) < 14.95) out.push(`small: ${p.textContent.slice(0, 20)}`);
  return out;
});

test('done_when 1 and 2 (#426) at 390x844: one tap per weekly file; the same file twice adds nothing; asked before joining; one wait from the Arrived tap on every screen', { timeout: 180000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-week-'));
  const f = await files(dir);
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: T('08:20'), example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await setUp(page, (l) => l.tap());
  await page.clock.setFixedTime(new Date(T('08:30')));

  // A's weekly file, one tap: walks and clinic taps.
  await go(page, '#/data', '[data-test="week-pool"]');
  await add(page, f.a);
  assert.match(await statusSaid(page), /^Walks: 2 new walks, 0 already here\. 1 map added\. Clinic taps: \d+ new clinic taps, 0 already here\.$/);
  const n = await eventCount(page);
  await add(page, f.a);
  assert.match(await statusSaid(page), /^Walks: 0 new walks, 2 already here\. Clinic taps: 0 new clinic taps, \d+ already here\. Nothing was changed\.$/);
  assert.equal(await eventCount(page), n, 'the same file twice adds nothing');
  assert.deepEqual(await visitMaps(page), [2]);
  assert.deepEqual(await cardFaults(page), []);
  if (SHOTS) { await page.locator('[data-test="week-pool"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/week-data-added-390.png` }); }

  // While waiting (08:30): the queue, Now and Both sites, 20 min from A's Arrived tap.
  const seen = {};
  await setRole(page, 'clinic-receptionist');
  await go(page, '#/clinics/queue', '#main li[data-appointment] [data-test="wait"]');
  seen.queue = await text(page, '#main li[data-appointment] [data-test="wait"]');
  await setRole(page, 'outpatient-manager');
  await go(page, '#/home', '#main [data-test="sites-now"] [data-site="site-own-1"]');
  seen.sites = await text(page, '#main [data-site="site-own-1"] [data-test="site-state"]');
  // #398 (r5): Second site, with no taps on this phone or in the file added, says so and is not flagged Quiet.
  assert.equal(await text(page, '#main [data-site="site-own-2"] [data-test="site-state"]'), 'No taps from this site on this phone or in the files added');
  assert.equal(await page.getAttribute('#main [data-site="site-own-2"]', 'data-quiet'), 'false');
  assert.equal(await page.locator('#main [data-site="site-own-2"] [data-test="site-quiet"]').count(), 0);
  await page.waitForSelector('#main [data-test="flow-wait"]', { timeout: 30000 });
  seen.now = await text(page, '#main [data-test="flow-wait"]');
  assert.deepEqual(Object.keys(seen), ['queue', 'sites', 'now'], 'no screen blank');
  for (const [k, v] of Object.entries(seen)) assert.match(v, /20 min (to be seen )?since arriving/, `${k}: ${v}`);
  assert.ok(seen.queue.startsWith('Waiting 20 min since arriving'), seen.queue);

  // B's weekly file at 09:00: asked first; nothing added until the person answers.
  await page.clock.setFixedTime(new Date(T('09:00')));
  await go(page, '#/data', '[data-test="week-pool"]');
  const before = await eventCount(page);
  await add(page, f.b);
  await page.waitForSelector('[data-test="week-ask-question"]');
  assert.equal((await page.textContent('[data-test="week-ask-question"]')).trim(), 'Add these 2 walks to Morning clinic visit?');
  assert.equal(await eventCount(page), before, 'asking adds no clinic tap');
  assert.deepEqual(await cardFaults(page), []);
  if (SHOTS) { await page.locator('[data-test="week-ask"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/week-ask-390.png` }); }
  await page.locator('[data-test="week-ask-yes"]').tap();
  assert.match(await statusSaid(page), /^Walks: 2 new walks, 0 already here\. Clinic taps: 1 new clinic tap, \d+ already here\.$/, "B adds its one tap: the Call in");
  assert.deepEqual(await visitMaps(page), [4], 'one map with all 4 walks');
  const m = await eventCount(page);
  await add(page, f.b);
  assert.match(await statusSaid(page), /Nothing was changed\.$/);
  assert.equal(await eventCount(page), m);

  // Combined: 30 min from A's Arrived tap to B's Call in, on the queue, the monthly report and the owner's file.
  await setRole(page, 'clinic-receptionist');
  await go(page, '#/clinics/queue', '#main li[data-appointment] .cl-st');
  const q = await text(page, '#main li[data-appointment] .cl-st');
  assert.equal(q, 'With the clinician since 08:40 (waited 30 min)');
  await setRole(page, 'outpatient-manager');
  await go(page, '#/month-report?month=2026-11', '#main [data-test="mr-clinic-wait"]');
  const mr = await text(page, '#main [data-test="mr-clinic-wait"]');
  assert.match(mr, /Main site 30 min · Second site none called in · Both sites 30 min/, mr);
  await go(page, '#/home', '#main [data-test="sites-now"] [data-site="site-own-1"]');
  assert.equal(await text(page, '#main [data-site="site-own-1"] [data-test="site-state"]'), 'No one waiting to be seen', 'Both sites now: no stale wait');
  await go(page, '#/data', '[data-test="month-csv"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-test="month-csv"]').tap()]);
  const csv = await readFile(await dl.path(), 'utf8');
  assert.match(csv, /\r\nMain site,1,30,1800,/);
  assert.match(csv, /\r\nBoth sites \(this phone and files added\),1,30,1800,/);
  assert.equal(await noSideways(page), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [1280, 800]]) {
  test(`${width}x${height}: the Combine the week card fits, 44 px targets, 15 px words`, { timeout: 120000 }, async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-week-'));
    const f = await files(dir);
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: T('14:00'), example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await setUp(page, (l) => (width < 1000 ? l.tap() : l.click()));
    await go(page, '#/data', '[data-test="week-pool"]');
    await add(page, f.a);
    assert.match(await statusSaid(page), /^Walks: 2 new walks/);
    assert.deepEqual(await cardFaults(page), []);
    assert.equal(await noSideways(page), 0);
    if (SHOTS) { await page.locator('[data-test="week-pool"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/week-data-added-${width}.png` }); }
    await add(page, f.b);
    await page.waitForSelector('[data-test="week-ask-question"]');
    assert.deepEqual(await cardFaults(page), []);
    if (SHOTS) { await page.locator('[data-test="week-ask"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/week-ask-${width}.png` }); }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
