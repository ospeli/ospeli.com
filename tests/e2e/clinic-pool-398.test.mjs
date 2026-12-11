// ospeli/ospeli#398 and #404 (phones on their own), in the browser: the site lead's phone, set up the
// same way as the desk phones, adds their clinic taps files on the Data page. Before: every "Both sites"
// figure on it (P18 Clinic day, P19 monthly report, P24 owner's file, P14 Both sites now) says "this
// phone only" and names whose taps it holds. A junk file and a file from a phone set up differently are
// refused in plain words and change nothing. Then: two site phones, each with 3 arrivals and 3 call-ins
// at its own site, combine to 6 patients seen with no doubles; the same file again adds nothing; and a
// desk phone's Arrived with a nurse phone's Call in for the same visits make one measured wait each.
// The files are made by the same code on synthetic phones with no screen, on clocks moved by hand;
// patient codes only, made-up site names.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp, readFile } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicFileFrom } from '../../web/app/core/clinic-pool.js';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const CLOCK = `${DAY}T14:00:00Z`; // the lead's phone, later that day, set to UTC like the desk phones
const SHOTS = process.env.OSPELI_SHOTS || null;
// The screen as a person sees it, scrolled to the part being checked.
const shot = async (page, name, sel = null) => {
  if (!SHOTS) return;
  if (sel) await page.locator(sel).first().evaluate((x) => x.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

async function phone({ sites } = {}) {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, { ...ownDefaults(), ...(sites ? { sites } : {}) }, { run: as('outpatient-manager') });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  const book = async (k, n, service = 'general-medicine') => {
    const ses = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === service && c.placeId === `dept-own-${k}-consulting`).sessionId;
    const out = [];
    for (let i = 0; i < n; i++) {
      const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service, source: 'walk-in', ...(i ? { again: true } : {}) });
      out.push((await as('booking-clerk')('ospeli_slots_book', { sessionId: ses, slotTime: `08:${String(i * 15).padStart(2, '0')}`, code, slotType: 'new', bookedFrom: 'referral' })).appointmentId);
    }
    return out;
  };
  const step = (id, s, hhmm) => { at(hhmm); return as('clinic-receptionist')('ospeli_slots_step', { appointmentId: id, step: s }); };
  const save = async () => JSON.stringify((await clinicFileFrom(core, { type: 'human', role: 'outpatient-manager' })).file);
  return { core, at, book, step, save };
}

async function files(dir) {
  const out = {};
  const put = async (k, text) => { out[k] = path.join(dir, `${k}.json`); await writeFile(out[k], text); };
  // Two site phones: 3 arrivals and 3 call-ins each, at its own site.
  for (const k of [1, 2]) {
    const p = await phone(); p.at(`07:1${k}`);
    const ids = await p.book(k, 3);
    for (const [i, id] of ids.entries()) { await p.step(id, 'arrived', `08:${i}${k}`); await p.step(id, 'called', `09:${i}${k}`); }
    await put(`site${k}`, await p.save());
  }
  // Main site's diabetes clinic: the desk phone (Arrived) and the nurse phone (Call in) for the same 3 visits.
  const desk = await phone(); const nurse = await phone();
  const d = await desk.book(1, 3, 'diabetes'); const n = await nurse.book(1, 3, 'diabetes');
  for (const [i, id] of d.entries()) await desk.step(id, 'arrived', `10:0${i * 2}`);
  await nurse.core.appendEvents(n.map((id, i) => ({ type: 'appointment.called', subject: id, actorRole: 'clinic-nurse', at: T(['10:20', '10:32', '10:50'][i]), data: null })), 'clinic-nurse', 'call-ins');
  await put('nurse', await nurse.save()); await put('desk', await desk.save());
  // Refused: a phone set up with other sites, a walks file, and a file that is not JSON.
  const other = await phone({ sites: ['Hilltop', 'Lakeside'] }); await other.book(1, 1);
  await put('other', await other.save());
  await put('walks', JSON.stringify({ format: 'ospeli-walks', version: 1, maps: [] }));
  await put('junk', '{"events": [');
  return out;
}

const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const go = async (page, hash, sel) => {
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x.split('?')[0] && document.documentElement.dataset.ready === 'true', hash);
  if (hash.startsWith('#/data')) { await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 }); await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; }); } // #440: the one-kind cards sit in one closed group; open it, as a person taps it open
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};
async function add(page, file) {
  await page.evaluate(() => { document.querySelector('[data-test="clinic-taps-status"]').textContent = ''; });
  await page.setInputFiles('[data-test="clinic-taps-file"]', file);
  await page.waitForFunction(() => document.querySelector('[data-test="clinic-taps-status"]').textContent.length > 0);
  return page.textContent('[data-test="clinic-taps-status"]');
}
const eventCount = (page) => page.evaluate(async () => (await window.ospeli.core.events()).length);
const bothColumn = async (page) => {
  await go(page, '#/clinics/summary', '#main [data-test="site-measures"] [data-site="both"]');
  return { name: (await page.innerText('#main [data-test="site-measures"] [data-site="both"] h3')).trim(), scope: (await page.innerText('#main [data-test="sm-scope"]')).trim(),
    sub: await page.locator('#main [data-test="site-measures"] [data-site="both"] [data-test="sm-sub"]').allInnerTexts() };
};
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('390x844: the lead\'s phone says "this phone only" until the other phones\' clinic taps are added on the Data page; then Both sites counts 6 seen with no doubles, and the desk and nurse phones make one wait each', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-clinic-pool-'));
  const f = await files(dir);
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  // The lead sets the phone up the same way: the own setup's defaults (Main site and Second site).
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  for (const step of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
    await read(page); await page.locator('#main [data-test="own-next"]').tap();
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await read(page); await page.locator('#main [data-test="own-finish"]').tap();
  await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });

  // Before: P18's all-sites column says this phone only, and names whose taps it holds.
  let col = await bothColumn(page);
  assert.equal(col.name, 'Both sites (this phone only)');
  assert.equal(col.scope, 'This phone only: it holds no clinic taps yet. To count both sites, add the other phones’ clinic taps on the Data page.');
  // P19, the monthly report: parts 3 and 4 and the words under its title.
  await go(page, '#/month-report?month=2026-11', '#main [data-test="mr-scope"]');
  assert.match(await page.innerText('#main [data-test="mr-scope"]'), /^This phone only: it holds no clinic taps yet\./);
  assert.deepEqual(await page.locator('#main .mr-sites [data-site="both"] dt').allInnerTexts(), ['Both sites (this phone only)', 'Both sites (this phone only)']);
  // P14, Both sites now on Now.
  await go(page, '#/home', '#main [data-test="sites-now"] [data-site]');
  assert.equal((await page.innerText('#main [data-test="sites-now"] h2')).trim(), 'Both sites now: this phone only');
  assert.match(await page.innerText('#main [data-test="sites-scope"]'), /^This phone only: it holds no clinic taps yet\./);
  await shot(page, 'clinic-pool-now-390', '#main [data-test="sites-now"]');

  // The Data page: refusals change nothing.
  await go(page, '#/data', '[data-test="clinic-taps-pool"]');
  assert.match(await page.innerText('[data-test="clinic-taps-pool"]'), /Clinic taps from other phones/);
  const before = await eventCount(page);
  assert.equal(await add(page, f.junk), 'Clinic taps not added. Nothing was changed. This is not an Ospeli clinic taps file.');
  assert.equal(await add(page, f.walks), 'Clinic taps not added. Nothing was changed. This is a walks file. Add it under Walks from other phones.');
  assert.equal(await add(page, f.other), 'Clinic taps not added. Nothing was changed. This file is from a phone set up differently: its sites are Hilltop and Lakeside; this phone\'s are Main site and Second site. Set up both phones the same way, then try again.');
  assert.equal(await eventCount(page), before, 'a refused file changes nothing');
  // P24 before: the owner's file says this phone only, in its row name and in its head.
  const csv = async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-test="month-csv"]').tap()]);
    return readFile(await dl.path(), 'utf8');
  };
  let text = await csv();
  assert.match(text, /\r\nBoth sites (\(this phone only\)),0,/);
  assert.match(text, /\r\nBoth sites,"This phone only: it holds no clinic taps yet\./);

  // Add the two site phones' files: 6 patients seen, 3 at each site.
  const s1 = await add(page, f.site1);
  assert.match(s1, /^\d+ new clinic taps, 0 already here\.$/);
  await shot(page, 'clinic-pool-data-390', '[data-test="clinic-taps-pool"]');
  const s2 = await add(page, f.site2);
  assert.match(s2, /^\d+ new clinic taps, \d+ already here\.$/);
  const n = await eventCount(page);
  assert.match(await add(page, f.site2), /^0 new clinic taps, \d+ already here\. Nothing was changed\.$/, 'the same file again adds nothing');
  assert.equal(await eventCount(page), n);
  await page.waitForFunction(() => /Clinic taps file added: 0 new, \d+ already here/.test(document.querySelector('table').innerText), null, { timeout: 10000 }); // the audit trail says it, by role
  col = await bothColumn(page);
  assert.equal(col.name, 'Both sites (this phone and files added)');
  assert.deepEqual(col.sub, ['Median of 6 patients called in.'], 'Both sites: 6 seen, no doubles');
  assert.equal(col.scope, 'This phone and the clinic taps added from other phones: taps from Main site and Second site. A phone whose file was not added is not counted.');
  for (const id of ['site-own-1', 'site-own-2']) assert.deepEqual(await page.locator(`#main [data-test="site-measures"] [data-site="${id}"] [data-test="sm-sub"]`).allInnerTexts(), ['Median of 3 patients called in.']);
  await shot(page, 'clinic-pool-p18-390', '#main [data-test="site-measures"]');

  // #404: the nurse phone's Call in first, then the desk phone's Arrived, for the same 3 visits at Second site.
  await go(page, '#/data', '[data-test="clinic-taps-pool"]');
  assert.match(await add(page, f.nurse), /^\d+ new clinic taps/);
  assert.match(await add(page, f.desk), /^\d+ new clinic taps/);
  col = await bothColumn(page);
  assert.deepEqual(col.sub, ['Median of 9 patients called in.'], '3 more visits, each one wait');
  assert.deepEqual(await page.locator('#main [data-test="site-measures"] [data-site="site-own-1"] [data-test="sm-sub"]').allInnerTexts(), ['Median of 6 patients called in.']);
  // P19 parts 3 and 4 and the P24 file count each visit once.
  await go(page, '#/month-report?month=2026-11', '#main [data-test="mr-scope"]');
  assert.deepEqual(await page.locator('#main [data-part="seen"] dd').allInnerTexts(), ['6', '3', '9']);
  assert.match(await page.innerText('#main [data-test="mr-scope"]'), /^This phone and the clinic taps added from other phones/);
  await shot(page, 'clinic-pool-p19-390', '#main [data-test="month-report"]');
  await go(page, '#/data', '[data-test="month-csv"]');
  text = await csv();
  assert.match(text, /\r\nMain site,6,/); assert.match(text, /\r\nSecond site,3,/);
  assert.match(text, /\r\nBoth sites \(this phone and files added\),9,/);
  assert.equal(await noSideways(page), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Screenshots of the Data page card and the P18 column at the three widths, on a lone phone and combined.
for (const [width, height] of [[360, 800], [1280, 800]]) {
  test(`${width}x${height}: the clinic taps card and "this phone only" fit the screen`, async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-clinic-pool-'));
    const f = await files(dir);
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await page.evaluate(() => { location.hash = '#/welcome/own'; });
    for (const step of ['sites', 'hours', 'clinics']) {
      await page.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
      await read(page); await page.locator('#main [data-test="own-next"]').click();
    }
    await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
    await read(page); await page.locator('#main [data-test="own-finish"]').click();
    await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
    const col = await bothColumn(page);
    assert.equal(col.name, 'Both sites (this phone only)');
    await shot(page, `clinic-pool-p18-alone-${width}`, '#main [data-test="site-measures"]');
    await go(page, '#/data', '[data-test="clinic-taps-pool"]');
    assert.match(await add(page, f.site1), /new clinic taps/);
    await shot(page, `clinic-pool-data-${width}`, '[data-test="clinic-taps-pool"]');
    // Every control on the card is a 44 px target, and its words are 15 px or more.
    const faults = await page.evaluate(() => {
      const out = []; const card = document.querySelector('[data-test="clinic-taps-pool"]');
      for (const b of card.querySelectorAll('button')) { const r = b.getBoundingClientRect(); if (r.height < 43.5) out.push(`${b.textContent}: ${r.height}`); }
      for (const p of card.querySelectorAll('p, h2')) if (parseFloat(getComputedStyle(p).fontSize) < 14.95) out.push(`small: ${p.textContent.slice(0, 20)}`);
      return out;
    });
    assert.deepEqual(faults, []);
    await go(page, '#/home', '#main [data-test="sites-now"] [data-site]');
    await shot(page, `clinic-pool-now-${width}`, '#main [data-test="sites-now"]');
    assert.equal(await noSideways(page), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
