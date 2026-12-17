// ospeli/ospeli#438 (polyclinic manager re-review r5 and r6, 8-9 Dec): under option B each person
// uses their own phone with the site's own set-up and no link to a site server. A patient exists only
// on the phone that added them, so the nurse's phone has no one to Call in: the front desk taps
// Arrived and Call in on its own phone (#393).
// done_when 1: two phones on their own, set up the same way, one Clinic receptionist and one Clinic
//   nurse. The desk adds a walk-in on screen. The nurse's queue then has one plain line: the front
//   desk taps Arrived and Call in, and this phone shows only its own taps. Not only "Nobody is
//   waiting or to come."
// Comment r6: the Data page card "Clinic taps from other phones" names only taps a phone can make
//   today (the desk phone's Arrived and Call in), never "the nurse phone's Call in".
// A phone linked to the site server (whose copy also carries the own set-up marker) and the example
// site keep today's queue words. 360 and 390 px wide. Made-up sites, patient codes only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, waitUntil, assertFitsFirstScreen } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { ROLES } = await import('../../web/app/core/model.js');
const { chromium } = createRequire(import.meta.url)('playwright');

let env;
let browser;
const dir = mkdtempSync(join(tmpdir(), 'ospeli-nurse-own-'));
const servers = [];
before(async () => { env = await startApp(); browser = await chromium.launch(); });
after(async () => {
  await env.close(); await browser.close();
  for (const s of servers) await s.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
});

const CLOCK = '2026-11-10T09:00:00Z'; // a Tuesday 09:00, inside the own set-up's default hours (offset 0)
const DESK_TAPS = /front desk taps Arrived and Call in/i;
const OWN_TAPS = /this phone shows only its own taps/i;

const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const flat = (s) => s.replace(/\s+/g, ' ').trim();

// A phone with the site's own set-up (as "Set up your own clinic" leaves it), in the given role.
async function ownPhone(role, width, height) {
  const p = await openPage(env, { width, height, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await p.page.evaluate(async (r) => {
    const core = window.ospeli.core;
    const { runCommand } = await import('/app/core/commands.js');
    const own = await import('/app/core/own-setup.js');
    await core.reset('outpatient-manager');
    await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
    await core.setMeta('role', r);
    await core.setMeta('department', 'outpatients');
  }, role);
  await p.page.reload();
  await p.page.waitForSelector('html[data-ready="true"]');
  return p;
}
async function queue(page) {
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!document.querySelector('#main .cl[data-screen="queue"] [data-test="clinic"]'), null, { timeout: 60000 });
}

for (const [width, height] of [[390, 844], [360, 800]]) {
  test(`#438 done_when 1 at ${width}x${height}: the desk adds a walk-in; the nurse's own phone says the front desk taps Arrived and Call in, and this phone shows only its own taps`, { timeout: 180000 }, async () => {
    // The desk phone adds a walk-in on screen: Add a patient here now, the clinic, Walk-in.
    {
      const { context, page, errors } = await ownPhone('clinic-receptionist', width, height);
      await queue(page);
      await read(page); await page.locator('#main [data-test="add-here"]').first().tap();
      await page.waitForSelector('#main [data-test="add-panel"]');
      await read(page); await page.locator('#main [data-test="add-clinic"][data-service="general-medicine"]').first().tap();
      await read(page); await page.locator('#main [data-test="add-walk-in"]').first().tap();
      await page.waitForSelector('#main [data-test="here-now"] .cl-row[data-state="arrived"]');
      assert.equal(await page.locator('#main [data-test="queue-alone"]').count(), 0, 'the desk taps both itself: no line for it');
      assert.deepEqual(errors, []);
      await context.close();
    }
    // The nurse's own phone, set up the same way: no patient, and a line that says why.
    {
      const { context, page, errors } = await ownPhone('clinic-nurse', width, height);
      await queue(page);
      const main = flat(await page.locator('#main .cl[data-screen="queue"]').innerText());
      const line = page.locator('#main [data-test="queue-alone"]');
      assert.equal(await line.count(), 1, `one line on the nurse's queue: ${main}`);
      const words = flat(await line.innerText());
      assert.match(words, DESK_TAPS, words);
      assert.match(words, OWN_TAPS, words);
      // Measured in one step on the line as it is on screen: the queue draws again by itself, and a
      // line counted in one step can be replaced before the next (LESSONS, 9 Dec).
      const at = await waitUntil(page, () => { const n = document.querySelector('#main [data-test="queue-alone"]'); if (!n || !n.isConnected) return null; const r = n.getBoundingClientRect(); return r.height ? { y: r.y, font: parseFloat(getComputedStyle(n).fontSize) } : null; });
      assertFitsFirstScreen(at.y + 20, height, 'on the first screen');
      assert.ok(at.font >= 15, 'text 15 px or more');
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      assert.deepEqual(errors, []);
      await context.close();
    }
  });
}

test('#438 comment r6 at 390x844: the Data page card "Clinic taps from other phones" names only taps a phone can make (the desk phone\'s Arrived and Call in)', { timeout: 120000 }, async () => {
  const { context, page, errors } = await ownPhone('outpatient-manager', 390, 844);
  await page.evaluate(() => { location.hash = '#/data'; });
  await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 }); await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; }); // #440: the one-kind cards sit in one closed group; open it, as a person taps it open
  await page.waitForSelector('#main [data-test="clinic-taps-pool"]', { timeout: 30000 });
  const card = flat(await page.locator('#main [data-test="clinic-taps-pool"]').innerText());
  assert.doesNotMatch(card, /nurse phone/i, card);
  assert.match(card, /the desk phone’s Arrived and Call in/, card);
  assert.deepEqual(errors, []);
  await context.close();
});

test('#438: the example site keeps today\'s nurse queue (no "front desk taps" line)', { timeout: 120000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2026-11-10T14:00:00Z', example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(async () => { await window.ospeli.core.setMeta('role', 'clinic-nurse'); });
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await queue(page);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-nurse');
  assert.equal(await page.locator('#main [data-test="queue-alone"]').count(), 0);
  assert.doesNotMatch(await page.locator('#main').innerText(), DESK_TAPS);
  assert.deepEqual(errors, []);
  await context.close();
});

// A phone linked to the site server, set up at the server window with the own set-up's answers: its
// copy has the same own set-up marker, but it is not on its own, so the nurse keeps today's queue.
const roleNo = (id) => ROLES.findIndex((r) => r.id === id) + 1;
test('#438: a nurse phone linked to the site server keeps today\'s queue (no "front desk taps" line)', { timeout: 240000 }, async () => {
  const site = await startServer({ file: join(dir, 'own.db'), port: 0, notify: () => {} });
  servers.push(site);
  for (const line of ['setup site', 'Hilltop, Lakeside', 'Mon-Sun 00:00-23:59', '1, diabetes', '60']) await site.consoleLine(line);
  assert.match(await site.consoleLine('yes'), /is set up/);
  await site.consoleLine('add device');
  await site.consoleLine('nurse phone');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine(String(roleNo('clinic-nurse'))))[1];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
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
  assert.ok(await page.evaluate(async () => !!(await window.ospeli.core.getMeta('own-site', null))), 'the linked copy carries the own set-up marker');
  await queue(page);
  assert.equal(await page.locator('#main [data-test="queue-alone"]').count(), 0);
  assert.doesNotMatch(await page.locator('#main').innerText(), DESK_TAPS);
  assert.deepEqual(errors, []);
  await context.close();
});
