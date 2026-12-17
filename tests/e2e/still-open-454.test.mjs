// ospeli/ospeli#454 in the browser (hospitality re-review r7, 9 Dec; follow-up to #451): a visit left
// open on Monday was only prompted on Now, one day back, below the first screen and only on the desk
// phone. People decide: Ospeli never closes a visit; it says how many are still open and links there.
// A desk phone (own setup) adds one walk-in on Monday and closes nothing.
// (a) Desk phone, Wednesday 08:30: the Clinic queue's first screen (top 844 px) says "1 still open",
//     linking to Monday's close-out (#/clinics/summary/<Monday>).
// (b) The lead's phone adds that desk's weekly file on Friday 16:30: Now has the same line.
// (c) Monday's Clinic day seen on Wednesday does not read as a guest still waiting.
// 390x844, made-up site names (the own setup's defaults), patient codes only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { startApp, openPage, assertFitsFirstScreen } from './helpers.mjs';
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

test('#454 done_when at 390x844: a walk-in left open on Monday is said at the top of the queue on Wednesday, on the lead\'s Now after the combine, and Monday is not "waiting now"', { timeout: 240000 }, async () => {
  // (a) and (c): the desk's own phone.
  {
    const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: at(MON, '07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
    try {
      await page.evaluate(async () => {
        const core = window.ospeli.core;
        const { runCommand } = await import('/app/core/commands.js');
        const own = await import('/app/core/own-setup.js');
        await core.reset('outpatient-manager');
        await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
        await core.setMeta('role', 'clinic-receptionist');
        await core.setMeta('department', 'outpatients');
      });
      await reloadAt(page, at(MON, '09:00'));
      const desk = (name, input) => page.evaluate(async ([n, i]) => {
        const { runCommand } = await import('/app/core/commands.js');
        return runCommand(window.ospeli.core, n, i, { type: 'human', role: 'clinic-receptionist' });
      }, [name, input]);
      const sessionId = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
      await page.clock.setSystemTime(at(MON, '10:00'));
      await desk('ospeli_clinics_add_here', { sessionId });

      // (a) Wednesday 08:30, a day off between: the queue's first screen says it, with Monday's link.
      await reloadAt(page, at(WED, '08:30'));
      await go(page, '#/clinics', '[data-test="queue-still-open"]');
      const line = page.locator('[data-test="queue-still-open"]');
      assert.match(flat(await line.innerText()), /1 still open/);
      const box = await line.boundingBox();
      assert.ok(box, `the line is on the first screen (bottom at ${box && Math.round(box.y + box.height)} px)`);
      assertFitsFirstScreen(box, 844, `the line is on the first screen (bottom at ${box && Math.round(box.y + box.height)} px)`);
      assert.equal(await page.getAttribute('[data-test="queue-still-open-link"]', 'href'), `#/clinics/summary/${MON}`);

      // (c) Monday's Clinic day seen on Wednesday: what was left open, not a guest waiting 46 hours.
      await page.waitForTimeout(TAP_GUARD_MS + 100);
      await page.click('[data-test="queue-still-open-link"]');
      await page.waitForSelector('[data-test="close-out"]', { timeout: 30000 });
      assert.match(await page.textContent('#cl-days-h'), /9 Nov/);
      const said = flat(await page.locator('#main').innerText());
      assert.doesNotMatch(said, /Waiting now: 1, longest/);
      assert.match(said, /Still open at the end of the day: 1/);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }

  // (b) The lead's phone, Friday 16:30, after adding the desk's weekly file.
  {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-454-'));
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
      assert.match(flat(await now.innerText()), /1 still open/);
      assert.equal(await page.getAttribute('[data-test="now-still-open-link"]', 'href'), `#/clinics/summary/${MON}`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});
