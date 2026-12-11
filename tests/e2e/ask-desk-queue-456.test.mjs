// ospeli/ospeli#456 military re-review r11 (10 Dec), on lanea/ask-desk-456 cf5ff04f:
// Hole 1: today's Clinic queue on the combining phone still offered "Yes, left before being seen" (and Call
// in) on a visit added on another phone, so the lead could close the desk's visit after all. done_when 1:
// that row shows no Call in, no left-before-being-seen and no other close button; the phone's own row keeps
// its buttons. (The commands' refusal is in tests/unit/ask-desk-commands-456.test.mjs.)
// Hole 2: a lost desk phone's visits read "ask that desk" with no way to act. done_when 2 (b): the phone is
// told plainly to restore that desk's locked export instead (RUNBOOK 6.2 step 6 is lane B's).
// 390x844, made-up site names (the own set-up defaults), patient codes only.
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

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const MON = '2026-11-09';
const TUE = '2026-11-10';
const FRI = '2026-11-13';
const at = (d, hhmm) => new Date(`${d}T${hhmm}:00.000Z`);
const lead = { type: 'human', role: 'outpatient-manager' };
const flat = (s) => s.replace(/\s+/g, ' ');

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

// A desk phone with no screen: one walk-in on `day` at `hhmm`, never called; its weekly file at `saveAt`.
async function deskFile(dir, day, hhmm, saveAt) {
  let t = Date.parse(at(day, '07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (n, input = {}) => runCommand(core, n, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { offsetMinutes: 0, run: as('outpatient-manager') });
  const sessionId = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  t = Date.parse(at(day, hhmm));
  await as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId });
  t = Date.parse(saveAt);
  const file = path.join(dir, `week-desk-${day}.json`);
  await writeFile(file, JSON.stringify((await weekFileFrom(core, lead)).file));
  return file;
}
async function ownPhone(page, role) {
  await page.evaluate(async (r) => {
    const core = window.ospeli.core;
    const { runCommand } = await import('/app/core/commands.js');
    const own = await import('/app/core/own-setup.js');
    await core.reset(r);
    await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
    await core.setMeta('role', r);
    await core.setMeta('department', 'outpatients');
  }, role);
}
async function addFile(page, file) {
  await go(page, '#/data', '[data-test="week-pool"]');
  await page.evaluate(() => { document.querySelector('[data-test="week-status"]').textContent = ''; });
  await page.setInputFiles('[data-test="week-file"]', file);
  await page.waitForFunction(() => /new clinic tap/.test(document.querySelector('[data-test="week-status"]').textContent), null, { timeout: 30000 });
}

test('#456 r11 hole 1 at 390x844: on today\'s Clinic queue a visit from another phone\'s file has no Call in and no close button', { timeout: 240000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-456q-'));
  const file = await deskFile(dir, FRI, '15:30', at(FRI, '16:10'));
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: at(FRI, '07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await ownPhone(page, 'clinic-receptionist');
    await reloadAt(page, at(FRI, '16:00'));
    const ids = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const run = (n, i) => runCommand(window.ospeli.core, n, i, { type: 'human', role: 'clinic-receptionist' });
      const sessionId = (await run('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
      const r = await run('ospeli_clinics_add_here', { sessionId });
      return { sessionId, own: r.appointmentId };
    });
    assert.ok(ids.own, 'own walk-in added');
    await reloadAt(page, at(FRI, '16:20'));
    await addFile(page, file);

    await go(page, '#/clinics', 'li.cl-row');
    await page.waitForFunction(() => document.querySelectorAll('li.cl-row[data-state="arrived"]').length === 2, null, { timeout: 30000 });
    const away = page.locator('li.cl-row[data-state="arrived"]:has([data-test="ask-desk"])');
    assert.equal(await away.count(), 1, 'the desk\'s visit is marked as added on another phone');
    assert.match(flat(await away.innerText()), /Added on another phone: ask that desk to close it/);
    assert.equal(await away.locator('[data-cmd="ospeli_slots_step"], [data-cmd="ospeli_slots_cancel"], [data-cmd="ospeli_slots_step_correct"]').count(), 0, 'no Call in, no left-before-being-seen, no undo');
    assert.doesNotMatch(flat(await away.innerText()), /Yes, left before being seen|Call in/);
    const mine = page.locator(`li.cl-row[data-appointment="${ids.own}"]`);
    assert.equal(await mine.locator('[data-test="main-action"]').count(), 1, 'this phone\'s own visit keeps Call in');
    assert.equal(await mine.locator('[data-cmd="ospeli_slots_cancel"]:not([data-test="walkin-mistake-btn"])').count(), 1, 'and its left-before-being-seen');
    assert.equal(await mine.locator('[data-test="walkin-mistake-btn"]').count(), 1, 'and, as a walk-in, "Added by mistake" (#402)');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('#456 r11 hole 2 at 390x844: a replacement phone holding a lost desk\'s visit is told how to act (restore that desk\'s locked export)', { timeout: 240000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-456l-'));
  const file = await deskFile(dir, MON, '08:20', at(MON, '18:00'));
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: at(MON, '07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await ownPhone(page, 'clinic-receptionist');
    await reloadAt(page, at(MON, '19:00'));
    await addFile(page, file);
    await reloadAt(page, at(TUE, '08:30'));
    await go(page, '#/home', '[data-test="now-handover"]');
    await nowSettled(page);
    const now = page.locator('[data-test="now-still-open"]');
    await now.waitFor({ timeout: 30000 });
    const said = flat(await now.innerText());
    assert.match(said, /It was added on another phone: ask that desk/);
    assert.match(said, /If that phone is lost, restore its last locked export on a new phone \(Data page\)/);
    await page.click('[data-test="now-still-open-link"]');
    await page.waitForSelector('[data-test="close-out"] [data-test="ask-desk"]', { timeout: 30000 });
    assert.match(flat(await page.locator('[data-test="close-out"] [data-test="ask-desk"]').innerText()), /If that phone is lost, restore its last locked export/);
    assert.equal(await page.locator('[data-test="close-out"] [data-test="not-tapped"]').count(), 0, 'no "Seen but not tapped through?" hint above a row with no buttons');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
