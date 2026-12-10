// ospeli/ospeli#457 in the browser (hospitality re-review r8, 10 Dec; follow-up to #454): after the
// Friday combine, the lead's Now had the "still open" line at about y 1,179 px, under the flow tiles and
// Both sites now, so the first screen gave no hint of it. People decide: Ospeli never closes a visit; it
// says how many are still open and links to that day's close-out.
// done_when: at 390x844 the lead's phone (own setup, Outpatient manager) adds a desk weekly file with
// one Monday visit never called in. At Fri 16:30 on Now, [data-test="now-still-open"] has its top
// inside the first 844 px. Made-up site names (the own setup's defaults), patient codes only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom } from '../../web/app/core/week-pool.js';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const MON = '2026-11-09';
const WED = '2026-11-11';
const FRI = '2026-11-13';
const at = (d, hhmm) => new Date(`${d}T${hhmm}:00.000Z`);
const lead = { type: 'human', role: 'outpatient-manager' };

const go = async (page, hash, sel) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x && document.documentElement.dataset.ready === 'true', hash);
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};
const reloadAt = async (page, when) => {
  await page.clock.setSystemTime(when);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
};
const nowSettled = (page) => page.waitForFunction(() => !document.querySelector('[data-test="now-handover"][data-counting]') && !document.querySelector('[data-counting="walks"]'), null, { timeout: 30000 });
const flat = (s) => s.replace(/\s+/g, ' ');

// The desk's weekly file, made by the same code on a synthetic phone with no screen.
async function deskFile(dir) {
  let t = Date.parse(at(MON, '07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (n, input = {}) => runCommand(core, n, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const sessionId = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  t = Date.parse(at(MON, '10:00'));
  await as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId });
  t = Date.parse(at(MON, '18:00'));
  const file = path.join(dir, 'week-desk.json');
  await writeFile(file, JSON.stringify((await weekFileFrom(core, lead)).file));
  return file;
}

test('#457 done_when at 390x844: after the Friday combine the lead\'s Now shows the still-open line on its first screen', { timeout: 180000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-457-'));
  const file = await deskFile(dir);
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: at(MON, '07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await page.evaluate(async () => {
      const core = window.ospeli.core;
      const { runCommand } = await import('/app/core/commands.js');
      const own = await import('/app/core/own-setup.js');
      await core.reset('outpatient-manager');
      await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
      await core.setMeta('role', 'outpatient-manager');
      await core.setMeta('department', 'outpatients');
    });
    await reloadAt(page, at(FRI, '16:30'));
    await go(page, '#/data', '[data-test="week-pool"]');
    await page.evaluate(() => { document.querySelector('[data-test="week-status"]').textContent = ''; });
    await page.setInputFiles('[data-test="week-file"]', file);
    await page.waitForFunction(() => /new clinic taps/.test(document.querySelector('[data-test="week-status"]').textContent), null, { timeout: 30000 });
    await go(page, '#/home', '[data-test="now-handover"]');
    await nowSettled(page);
    const now = page.locator('[data-test="now-still-open"]');
    await now.waitFor({ timeout: 30000 });
    assert.equal(await now.count(), 1, 'one still-open line on Now');
    assert.match(flat(await now.innerText()), /1 still open/);
    assert.equal(await page.getAttribute('[data-test="now-still-open-link"]', 'href'), `#/clinics/summary/${MON}`);
    await page.evaluate(() => window.scrollTo(0, 0));
    const box = await now.boundingBox();
    assert.ok(box && box.y >= 0 && box.y < 844, `the line's top is on the first screen (top at ${box && Math.round(box.y)} px)`);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
