// ospeli/ospeli#443 (hospitality re-review r5 and r6, 9 Dec): in the January pilot each phone has the
// site's own set-up and no link to a site server, and the weekly file carries walks and clinic taps
// only. A spill reported on the desk phone stays on the desk phone, so the screens must not promise
// that it reaches the cleaner.
// done_when, on a phone with its own set-up and no site link:
//   (a) after Report a spill the confirmation says it is on this phone only and to tell the cleaner
//       in person;
//   (b) the cleaner's empty board does not say new jobs "show here by themselves".
// A phone linked to the site server (whose copy also carries the own set-up marker) and the example
// site keep today's words. 360 and 390 px wide. Made-up sites ("Main site", "Hilltop"), no people.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage } from './helpers.mjs';
import { OWN_PILOT } from '../../web/app/core/own-setup.js';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { ROLES } = await import('../../web/app/core/model.js');
const { chromium } = createRequire(import.meta.url)('playwright');

let env;
let browser;
const dir = mkdtempSync(join(tmpdir(), 'ospeli-spill-own-'));
const servers = [];
before(async () => { env = await startApp(); browser = await chromium.launch(); });
after(async () => {
  await env.close(); await browser.close();
  for (const s of servers) await s.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
});

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, inside the own set-up's default hours
const ONLY_HERE = /this phone only/i;
const TELL = /tell the cleaner in person/i;
const BY_THEMSELVES = /show here by themselves/i;

const status = (page) => page.locator('[data-test="ask-status"]').textContent();
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const sizeOf = (loc) => loc.evaluate((n) => ({ font: parseFloat(getComputedStyle(n).fontSize), w: n.getBoundingClientRect().width }));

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
async function open(page, hash, sel) {
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForSelector(sel, { timeout: 30000 });
}
// Report a spill: Spill, the place, send; returns the confirmation line.
async function reportSpill(page, place) {
  await open(page, '#/support/ask', '[data-test="ask-form"] [data-detail="Spill"]');
  await page.tap('[data-detail="Spill"]');
  if (place) await page.selectOption('[data-test="ask-where"]', place);
  await page.tap('[data-test="ask-send"]');
  await page.waitForFunction(() => /^Asked: /.test(document.querySelector('[data-test="ask-status"]')?.textContent || ''), null, { timeout: 30000 });
  return status(page);
}

for (const [width, height] of [[390, 844], [360, 800]]) {
  test(`#443 done_when at ${width}x${height}: on a phone on its own the spill confirmation says this phone only and to tell the cleaner in person; the cleaner's empty board makes no promise`, { timeout: 180000, skip: OWN_PILOT && 'the pilot build (OWN_PILOT) has no cleaner role or cleaning pages' }, async () => {
    // (a) The desk phone reports a spill in the waiting area.
    {
      const { context, page, errors } = await ownPhone('clinic-receptionist', width, height);
      const words = await reportSpill(page, 'dept-own-1-waiting');
      assert.match(words, /^Asked: Room or area clean, Waiting area \(Main site\)\./, 'the job is still confirmed as asked');
      assert.match(words, ONLY_HERE, `the confirmation says it stays on this phone: ${words}`);
      assert.match(words, TELL, `the confirmation says to tell the cleaner in person: ${words}`);
      const s = await sizeOf(page.locator('[data-test="ask-status"]'));
      assert.ok(s.font >= 15, `text 15 px or more: ${JSON.stringify(s)}`);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      assert.deepEqual(errors, []);
      await context.close();
    }
    // (b) The cleaner's own phone: nothing reached it, and the board does not say it would.
    {
      const { context, page, errors } = await ownPhone('cleaner', width, height);
      await open(page, '#/support/jobs', '.mod-support[data-screen="jobs"] [data-test="next-job"][data-mode="empty"]');
      const card = await page.locator('[data-test="next-job"]').innerText();
      assert.doesNotMatch(card, BY_THEMSELVES, `no promise that jobs arrive by themselves: ${card}`);
      assert.match(card, ONLY_HERE, `the board says what this phone holds: ${card}`);
      for (const p of await page.locator('[data-test="next-job"] p').all()) {
        const s = await sizeOf(p);
        assert.ok(s.font >= 15, `text 15 px or more: ${JSON.stringify(s)}`);
      }
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      assert.deepEqual(errors, []);
      await context.close();
    }
  });
}

test('#443: the example site keeps today\'s confirmation (no "this phone only")', { timeout: 120000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  const words = await reportSpill(page, 'dept-central-waiting');
  assert.match(words, /^Asked: Room or area clean, Waiting area \(Central\)\. \w+ of \d+ waiting for Cleaning\.$/, words);
  assert.doesNotMatch(words, ONLY_HERE);
  assert.deepEqual(errors, []);
  await context.close();
});

// A phone linked to the site server: set up at the server window with the own set-up's answers, so
// its copy has the same own set-up marker; it is not on its own, so it keeps today's words.
const roleNo = (id) => ROLES.findIndex((r) => r.id === id) + 1;
async function pairedPhone(site, label, role) {
  await site.consoleLine('add device');
  await site.consoleLine(label);
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine(String(roleNo(role))))[1];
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
  return { context, page, errors };
}

test('#443: a phone linked to the site server keeps today\'s words: the cleaner\'s empty board says new jobs show by themselves, and the spill confirmation has no "this phone only"', { timeout: 240000, skip: OWN_PILOT && 'the pilot build (OWN_PILOT) has no cleaner role or cleaning pages' }, async () => {
  const site = await startServer({ file: join(dir, 'own.db'), port: 0, notify: () => {} });
  servers.push(site);
  for (const line of ['setup site', 'Hilltop, Lakeside', 'Mon-Sun 00:00-23:59', '1, diabetes', '60']) await site.consoleLine(line);
  assert.match(await site.consoleLine('yes'), /is set up/);
  {
    const { context, page, errors } = await pairedPhone(site, 'cleaner phone', 'cleaner');
    assert.ok(await page.evaluate(async () => !!(await window.ospeli.core.getMeta('own-site', null))), 'the linked copy carries the own set-up marker');
    await open(page, '#/support/jobs', '.mod-support[data-screen="jobs"] [data-test="next-job"][data-mode="empty"]');
    const card = await page.locator('[data-test="next-job"]').innerText();
    assert.match(card, BY_THEMSELVES, card);
    assert.doesNotMatch(card, ONLY_HERE, card);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { context, page, errors } = await pairedPhone(site, 'desk phone', 'clinic-receptionist');
    const words = await reportSpill(page, 'dept-own-1-waiting');
    assert.match(words, /^Asked: Room or area clean, Waiting area \(Hilltop\)\./, words);
    assert.doesNotMatch(words, ONLY_HERE, words);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
