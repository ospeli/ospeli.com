// ospeli/ospeli#381 (pilot pack P13 follow-on) and #377 on screen: practice mode ends by itself and
// has something to practise.
// done_when #381:
// - after 15 min with no tap in practice, the phone asks "Still practising?" and leaves practice
//   (throwing the practice taps away) after 2 more minutes with no answer. Fails if practice is still
//   on after 20 idle minutes.
// - starting practice as the clinic receptionist shows a short list (mark an arrival, undo it, check
//   in with a long wait, log a concern sorted on the spot); each item ticks when done in practice; the
//   event log is unchanged afterwards (the #343 test still passes beside this one).
// done_when #377: in practice every toast starts with "Practice:" and never says "recorded".
// Also (people decide): practice never reaches the real day's measures or the exports: the owner's
// CSV is refused while practising, and the clinic measures and the stored log are the same after.
// Practice gives three practice patients on the queue (codes like P901, never names), so a new person
// has someone to mark. Synthetic data only (Example Polyclinic).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

const SHOTS = process.env.OSPELI_SHOTS || '';
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const TUE = '2026-11-10T13:00:00Z'; // Tuesday 09:00 at the example sites: a clinic running
const STORES = ['entities', 'events', 'audit', 'meta'];
const raw = (page) => page.evaluate((ss) => new Promise((resolve, reject) => {
  const r = indexedDB.open('ospeli');
  r.onerror = () => reject(r.error);
  r.onsuccess = () => {
    const db = r.result; const out = {};
    const tx = db.transaction(ss, 'readonly');
    for (const s of ss) tx.objectStore(s).getAll().onsuccess = (e) => { out[s] = JSON.stringify(e.target.result); };
    tx.oncomplete = () => { db.close(); resolve(out); };
  };
}), STORES);
const count = (page) => page.evaluate(() => window.ospeli.core.eventCount());
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
// The real day's figures: this month's clinic measures (the one calculation the owner's CSV and the
// monthly report read, over a fixed calendar month, so the clock moving on changes nothing) and
// today's clinics as the outpatient manager reads them.
const measures = (page) => page.evaluate(async () => {
  const { runCommand } = await import('/app/core/commands.js');
  const { monthMeasures } = await import('/app/core/owner-export.js');
  const core = window.ospeli.core;
  const entities = await core.listEntities();
  const offsetMinutes = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const month = monthMeasures(await core.events(), { month: '2026-11', entities, offsetMinutes });
  const out = await runCommand(core, 'ospeli_clinics_day_summary', { format: 'short' }, { type: 'human', role: 'outpatient-manager' });
  return JSON.stringify({ month, clinics: out.clinics.map((c) => ({ id: c.sessionId, start: c.start, toCome: c.counts.toCome, waiting: c.counts.waiting, finished: c.counts.finished, missed: c.counts.missed })) });
});
// Every toast shown from now on, in order.
const watchToasts = (page) => page.evaluate(() => {
  window.__toasts = [];
  const t = document.querySelector('#toast');
  new MutationObserver(() => { if (t.textContent) window.__toasts.push(t.textContent); }).observe(t, { childList: true, characterData: true, subtree: true });
});
const items = (page) => page.$$eval('[data-test="practice-item"]', (els) => els.map((e) => ({ id: e.dataset.item, done: e.dataset.done === 'true', text: e.textContent.trim() })));
const ticked = (page, id) => page.waitForFunction((i) => document.querySelector(`[data-test="practice-item"][data-item="${i}"]`)?.dataset.done === 'true', id);
const rowOf = (page, code) => page.locator(`.cl-row[data-code="${code}"]`);
const queueReady = (page) => page.waitForFunction(() => document.documentElement.dataset.route?.startsWith('#/clinics') && document.querySelector('.cl-queue .cl-row') && !document.querySelector('.cl')?.dataset.stale);

async function openReceptionist(width, height) {
  const opened = await openPage(env, { width, height, touch: true, clock: TUE, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
  await setRole(opened.page, 'clinic-receptionist');
  return opened;
}
async function startPractice(page) {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('[data-test="me-practice-start"]');
  await page.locator('[data-test="me-practice-start"]').tap();
  await page.waitForSelector('[data-test="me-practice-leave"]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.practice), 'on');
}
// The practice patients' codes: the last three bookings in the practice log.
const practiceCodes = (page) => page.evaluate(async () => (await window.ospeli.core.events({ type: 'appointment.booked' })).slice(-3).map((e) => e.data.code));

test('done_when #381/#377 at 390 px: the receptionist\'s list ticks as each thing is tried, toasts say Practice, nothing reaches the record, and 17 idle minutes end practice', async () => {
  const { context, page, errors } = await openReceptionist(390, 844);
  const stored = await raw(page);
  const n0 = await count(page);
  const m0 = await measures(page);
  const realCodes = await page.evaluate(async () => new Set((await window.ospeli.core.events({ type: 'appointment.booked' })).map((e) => e.data.code)).size);

  await startPractice(page);
  // The list shows at once, nothing ticked.
  await page.waitForSelector('[data-test="practice-list"][open]');
  const list0 = await items(page);
  assert.deepEqual(list0.map((i) => i.id), ['arrive', 'undo', 'check-in', 'concern']);
  assert.ok(list0.every((i) => !i.done), 'nothing ticked yet');
  assert.match(await page.locator('[data-test="practice-list"] summary').textContent(), /0 of 4/);
  for (const a of await page.locator('[data-test="practice-item"] a').all()) assert.ok((await a.boundingBox()).height >= 44, '44 px item link');
  assert.ok(parseFloat(await page.locator('[data-test="practice-item"]').first().evaluate((e) => getComputedStyle(e).fontSize)) >= 15, '15 px text');
  assert.ok(await sideways(page) <= 0, 'no sideways scroll');
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, 'p381-list-390.png') }); }

  // Three practice patients are on the queue, by code only.
  const codes = await practiceCodes(page);
  assert.equal(codes.length, 3);
  for (const c of codes) assert.match(c, /^pc-0*9+0[1-3]$/, 'a practice code (P901 style)');
  const [waiting, first, second] = codes;
  await watchToasts(page);
  await page.locator('[data-test="practice-item"][data-item="arrive"] a').tap();
  await queueReady(page);
  assert.equal(await page.locator('[data-test="practice-list"]').evaluate((d) => d.open), false, 'the list folds away once an item is opened');
  for (const c of codes) assert.equal(await rowOf(page, c).count(), 1, `${c} is on the queue`);
  assert.equal(await rowOf(page, waiting).getAttribute('data-state'), 'arrived');
  assert.equal(await rowOf(page, first).getAttribute('data-state'), 'booked');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'p381-queue-390.png') });

  // 1. Mark an arrival.
  await rowOf(page, first).locator('[data-test="main-action"]').tap();
  await ticked(page, 'arrive');
  await page.waitForFunction((c) => document.querySelector(`.cl-row[data-code="${c}"]`)?.dataset.state === 'arrived', first);
  // 2. Undo it.
  await rowOf(page, first).locator('[data-test="left"] summary').tap();
  await rowOf(page, first).locator('[data-test="undo-arrived"]').tap();
  await ticked(page, 'undo');
  await page.waitForFunction((c) => document.querySelector(`.cl-row[data-code="${c}"]`)?.dataset.state === 'booked', first);
  // 3. Check in with the patient who has waited long.
  await rowOf(page, waiting).locator('[data-test="check-in"]').tap();
  await ticked(page, 'check-in');
  // 4. Log a concern sorted out on the spot.
  await page.locator('[data-test="practice-list"] summary').tap();
  await page.locator('[data-test="practice-item"][data-item="concern"] a').tap();
  await page.waitForSelector('[data-test="log-form"]');
  await page.locator('[data-test="fb-kind-concern"]').check({ force: true });
  await page.locator('input[name="fb-theme"]').first().check({ force: true });
  await page.locator('[data-test="fb-resolved"]').check({ force: true });
  // #382: what was done and "Did they leave satisfied?" are picks, not typed.
  await page.locator('input[name="fb-spot"]').first().check({ force: true });
  await page.locator('[data-test="fb-satisfied-yes"]').check({ force: true });
  await page.locator('[data-test="log-form"] button[type="submit"]').tap();
  await ticked(page, 'concern');
  await page.waitForFunction(() => document.querySelector('[data-test="log-status"]')?.textContent);
  assert.match(await page.locator('[data-test="log-status"]').textContent(), /^Practice: not saved/);
  assert.match(await page.locator('[data-test="practice-list"] summary').textContent(), /4 of 4/);
  void second;

  // #377: every toast in practice starts "Practice:" and none says "recorded".
  const toasts = await page.evaluate(() => window.__toasts);
  assert.ok(toasts.length >= 4, `toasts seen: ${JSON.stringify(toasts)}`);
  for (const t of toasts) {
    assert.match(t, /^Practice:/, `toast "${t}"`);
    assert.doesNotMatch(t, /recorded/i, `toast "${t}"`);
  }

  // The check below can see practice: while it is on, the practice patients are in today's counts.
  assert.notEqual(await measures(page), m0, 'practice shows while practising');

  // People decide: no export while practising.
  await page.evaluate(() => { location.hash = '#/data'; });
  await page.waitForSelector('[data-test="month-csv"]');
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  await page.locator('[data-test="month-csv"]').tap();
  await page.waitForFunction(() => /Practice is on/.test(document.querySelector('#toast')?.textContent || ''));
  await page.waitForTimeout(500);
  assert.equal(downloaded, false, 'the owner\'s CSV is refused in practice');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await queueReady(page);

  // Idle: 15 minutes with no tap asks; 2 more with no answer ends practice.
  await page.clock.fastForward('14:00');
  assert.equal(await page.locator('[data-test="practice-idle"]').evaluate((d) => d.open).catch(() => false), false, 'not asked before 15 minutes');
  await page.clock.fastForward('01:30');
  await page.waitForSelector('[data-test="practice-idle"][open]');
  assert.match(await page.locator('[data-test="practice-idle"]').textContent(), /Still practising\?/);
  for (const b of await page.locator('[data-test="practice-idle"] button').all()) assert.ok((await b.boundingBox()).height >= 44, '44 px answer');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'p381-idle-390.png') });
  // Ending practice draws the page again (app.js setPractice -> route): the queue checked below must be
  // that drawing, not the practice one still on screen while it reads.
  const drawnBefore = Number(await page.evaluate(() => document.documentElement.dataset.drawn || 0));
  await page.clock.fastForward('02:30');
  await page.waitForFunction(() => !document.documentElement.dataset.practice, null, { timeout: 5000 }).catch(() => {});
  assert.notEqual(await page.evaluate(() => document.documentElement.dataset.practice), 'on', 'practice is off after 18 idle minutes (fails if still on at 20)');
  await page.waitForFunction(() => /Nothing from practice was kept/.test(document.querySelector('#toast')?.textContent || ''));
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'p381-ended-390.png') });

  // Nothing from practice is kept: the log, the stored record and the real day's measures are as before.
  assert.equal(await count(page), n0, 'the practice taps and patients are gone');
  assert.deepEqual(await raw(page), stored, 'storage unchanged, byte for byte');
  assert.equal(await measures(page), m0, 'the clinic measures are unchanged');
  assert.equal(await page.evaluate(async () => new Set((await window.ospeli.core.events({ type: 'appointment.booked' })).map((e) => e.data.code)).size), realCodes);
  await page.waitForFunction((n) => Number(document.documentElement.dataset.drawn || 0) > n, drawnBefore);
  await queueReady(page);
  for (const c of codes) if (!(await page.evaluate(async (x) => (await window.ospeli.core.events({ type: 'appointment.booked' })).some((e) => e.data.code === x), c))) assert.equal(await rowOf(page, c).count(), 0, `${c} is gone from the queue`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('done_when #381: "Keep practising" keeps it on; the next 17 idle minutes end it', async () => {
  const { context, page, errors } = await openReceptionist(390, 844);
  await startPractice(page);
  await page.clock.fastForward('15:30');
  await page.waitForSelector('[data-test="practice-idle"][open]');
  await page.locator('[data-test="practice-keep"]').tap();
  await page.waitForFunction(() => !document.querySelector('[data-test="practice-idle"]')?.open);
  await page.clock.fastForward('05:00');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.practice), 'on', 'still practising after the answer');
  // (Playwright's fastForward fires a timer set during the jump only on a later call: two steps.)
  await page.clock.fastForward('10:30');
  await page.waitForSelector('[data-test="practice-idle"][open]');
  await page.clock.fastForward('04:30'); // 20 minutes since the answer
  await page.waitForFunction(() => !document.documentElement.dataset.practice, null, { timeout: 5000 }).catch(() => {});
  assert.notEqual(await page.evaluate(() => document.documentElement.dataset.practice), 'on', 'practice is off after 20 idle minutes');
  // A tap keeps practice going: the timer starts again from the tap.
  await startPractice(page);
  await page.clock.fastForward('10:00');
  await page.locator('[data-test="me-practice-leave"]').hover();
  await page.mouse.click(5, 400);
  await page.clock.fastForward('10:00');
  assert.equal(await page.locator('[data-test="practice-idle"][open]').count(), 0, 'a tap 10 minutes in starts the 15 minutes again');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.practice), 'on');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [1280, 800]]) {
  test(`practice list at ${width} px: shown at start, 44 px targets, no sideways scroll`, async () => {
    const { context, page, errors } = await openReceptionist(width, height);
    await startPractice(page);
    await page.waitForSelector('[data-test="practice-list"][open]');
    assert.equal((await items(page)).length, 4);
    for (const a of await page.locator('[data-test="practice-item"] a').all()) assert.ok((await a.boundingBox()).height >= 44, '44 px item link');
    assert.ok((await page.locator('[data-test="practice-list"] summary').boundingBox()).height >= 44, '44 px summary');
    assert.ok(await sideways(page) <= 0, 'no sideways scroll');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `p381-list-${width}.png`) }); }
    await page.locator('[data-test="practice-item"][data-item="arrive"] a').tap();
    await queueReady(page);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `p381-queue-${width}.png`) });
    await page.clock.fastForward('15:30');
    await page.waitForSelector('[data-test="practice-idle"][open]');
    assert.ok(await sideways(page) <= 0);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `p381-idle-${width}.png`) });
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('#394 at 390 px: with the long-wait prompt Off, the receptionist\'s practice list does not ask for a long-wait check-in', async () => {
  const { context, page, errors } = await openReceptionist(390, 844);
  const set = await page.evaluate(async () => {
    const { runCommand } = await import('/app/core/commands.js');
    try { return await runCommand(window.ospeli.core, 'ospeli_clinics_wait_limit_set', { off: true }, { type: 'human', role: 'outpatient-manager' }); } catch (err) { return { error: err.code, message: err.message }; }
  });
  assert.ok(!set?.error, `the prompt switched Off: ${set?.message || ''}`);
  await startPractice(page);
  await page.waitForSelector('[data-test="practice-list"][open]');
  const list = await items(page);
  assert.deepEqual(list.map((i) => i.id), ['arrive', 'undo', 'concern']);
  assert.ok(list.every((i) => !/waited long/i.test(i.text)), 'no long-wait item');
  assert.match(await page.locator('[data-test="practice-list"] summary').textContent(), /0 of 3/);
  assert.ok(await sideways(page) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#381 (B37) at 390 px: practice gives a patient who did not come, so "Did not come?" can be tried at once', async () => {
  const { context, page, errors } = await openReceptionist(390, 844);
  await startPractice(page);
  await page.waitForSelector('[data-test="practice-list"][open]');
  const codes = await practiceCodes(page);
  await page.locator('[data-test="practice-item"][data-item="arrive"] a').tap();
  await queueReady(page);
  // Within a minute of starting practice, one practice patient's row offers "Did not come?".
  const shown = await page.waitForFunction((cs) => cs.some((c) => document.querySelector(`.cl-row[data-code="${c}"] [data-test="missed"]`)), codes, { timeout: 60000 }).then(() => true).catch(() => false);
  assert.ok(shown, `a practice patient (${codes.join(', ')}) offers "Did not come?"`);
  assert.ok(await sideways(page) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});
