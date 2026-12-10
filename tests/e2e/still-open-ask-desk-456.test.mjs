// ospeli/ospeli#456 (lean and hospitality re-reviews r8-r10): two phones could close the same visit two
// different ways (the lead's "Seen, no times" on the combining phone, the desk's "Left before being seen" on
// its own phone), and the weekly combine kept one with no word, so measure 3 lost a walk-out. Route taken
// here (the issue's "ask the desk" alternative, the same as the pilot cards' rule "only the desk closes its
// own visits"): on the combining phone a visit added on another phone shows "Added on another phone: ask that
// desk to close it" and no close button, and Now asks this phone to close only its own. Nothing is closed for
// anyone. 390x844, made-up site names (the own setup's defaults), patient codes only.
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


test('#456 done_when (ask-the-desk route) at 390x844: a visit added on another phone has no close buttons on the combining phone, and Now asks that desk', { timeout: 240000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-456-'));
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
    // The lead's own phone adds its own walk-in on Monday (the same clinic) and leaves it open too.
    await reloadAt(page, at(MON, '09:00'));
    const mine = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const run = (n, i) => runCommand(window.ospeli.core, n, i, { type: 'human', role: 'outpatient-manager' });
      const sessionId = (await run('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
      return (await run('ospeli_clinics_add_here', { sessionId }));
    });
    assert.ok(mine, 'own walk-in added');

    // Friday 16:30: the desk's weekly file (one Arrived-only walk-in on Monday) is added.
    await reloadAt(page, at(FRI, '16:30'));
    await go(page, '#/data', '[data-test="week-pool"]');
    await page.evaluate(() => { document.querySelector('[data-test="week-status"]').textContent = ''; });
    await page.setInputFiles('[data-test="week-file"]', file);
    await page.waitForFunction(() => /new clinic tap/.test(document.querySelector('[data-test="week-status"]').textContent), null, { timeout: 30000 });

    // Now: 2 still open; this phone is asked to close only its own, and to ask the desk for the other.
    await go(page, '#/home', '[data-test="now-handover"]');
    await nowSettled(page);
    const now = page.locator('[data-test="now-still-open"]');
    await now.waitFor({ timeout: 30000 });
    let said = flat(await now.innerText());
    assert.match(said, /2 still open/);
    assert.match(said, /1 added on another phone: ask that desk to close them on its phone/);
    assert.match(said, /Close each one added on this phone/);
    assert.equal(await now.getAttribute('data-elsewhere'), '1');

    // Monday's close-out: the desk's row says "ask that desk" and has no close button; the lead's own row keeps its buttons.
    await page.waitForTimeout(TAP_GUARD_MS + 100);
    await page.click('[data-test="now-still-open-link"]');
    await page.waitForSelector('[data-test="close-out"]', { timeout: 30000 });
    const rows = page.locator('[data-test="close-out"] li[data-state="arrived"]');
    assert.equal(await rows.count(), 2, 'both open visits are listed; nothing vanishes');
    const away = page.locator('[data-test="close-out"] li:has([data-test="ask-desk"])');
    assert.equal(await away.count(), 1, 'one row is from the desk\'s phone');
    assert.match(flat(await away.innerText()), /Added on another phone: ask that desk to close it/);
    assert.equal(await away.locator('button').count(), 0, 'no close button of any kind on the other phone\'s visit');
    const here = page.locator('[data-test="close-out"] li[data-state="arrived"]:not(:has([data-test="ask-desk"]))');
    assert.equal(await here.locator('[data-test="seen-no-times"]').count(), 1, 'the lead\'s own visit can still be closed here');
    assert.match(flat(await page.locator('[data-test="close-out"] > p').first().innerText()), /close each one added on this phone/);

    // The lead closes its own visit: Now then tells this phone to close nothing.
    await here.locator('[data-test="seen-no-times"]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-test="close-out"] [data-test="closed-here"]').length === 1, null, { timeout: 30000 });
    await go(page, '#/home', '[data-test="now-handover"]');
    await nowSettled(page);
    await now.waitFor({ timeout: 30000 });
    said = flat(await now.innerText());
    assert.match(said, /1 never called in \(1 still open/);
    assert.match(said, /It was added on another phone: ask that desk/);
    assert.doesNotMatch(said, /Close (each one|the ones never called in)/);
    assert.match(await page.locator('[data-test="now-still-open-link"]').innerText(), /See them on Clinic day/);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
