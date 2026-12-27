// ospeli/ospeli#225 (from #124 item 7): phone resilience. Walkers in a pilot time visits on their own
// phones, so a walk must survive what a phone does to a page in the middle of a visit. At 360x640 a
// first walk of six steps is timed with the screen's own taps; during step six (the scan) the phone
//   (a) reloads the page,
//   (b) closes it in the background and opens the app again in the same browser,
//   (c) loses its connection and reloads the page with none,
//   (d) locks its screen (visibilitychange and pagehide, the page frozen, then shown again),
//   (e) restarts (the browser's whole state saved, closed and opened again from what it kept).
// Each time the walk comes back with every step kept as it was, step six's clock neither lost nor
// counted twice (the time the phone was away is part of the step, as it is in the room), Finish
// works, and the Result shows the times that were tapped.
// Already covered elsewhere, not repeated here: a reload during step 1 (walk.test.mjs), a reload in a
// repeat walk keeps the place on the list (walk-repeat.test.mjs), a walk with no connection without
// a reload (walk.test.mjs), a reload on the finish question (walk-finish-reload-181.test.mjs) and
// typed words kept over a reload (walk-draft-reload-181.test.mjs).
// Synthetic only: the imaging department's own made-up step list at no real site; the page's clock
// is pinned and moved forward by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const PHONE = { width: 360, height: 640, touch: true, department: 'imaging', clock: '2026-12-02T09:00:00Z', timezoneId: 'UTC', locale: 'en-GB' };
// The imaging list's first six steps; "Arrived" is a one-tap moment that starts the visit's clock.
const LIST = ['Arrived', 'Registered', 'Safety questions', 'Changed into gown', 'Cannula or prep', 'Scan'];
// Minutes: the wait before each step and the hands-on of steps 2 to 5. All 10 minutes or more, so
// the Result says them in whole minutes and the test's own run time (seconds) never changes a word.
const WAIT_MIN = [null, 10, 11, 12, 13, 14];
const WORK_MIN = [null, 15, 16, 17, 18];
// Step six: hands-on before the phone goes away, while it is away, and after it is back.
const BEFORE_MIN = 7; const AWAY_MIN = 3; const AFTER_MIN = 5;
const SCAN_MIN = BEFORE_MIN + AWAY_MIN + AFTER_MIN;
// The test's own run time between taps (real seconds the page's clock also runs for); never a minute.
const SLACK_SEC = 30;
const ms = (min) => min * 60 * 1000;

const state = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk"]')?.dataset.state === w, want);
const rowIs = (page, n, want) => page.waitForFunction(([k, w]) => document.querySelector(`[data-test="walk-list-row"][data-n="${k}"]`)?.dataset.state === w, [n, want]);
const tapMain = (page) => page.locator('[data-test="walk-main"]').tap();
const walks = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const walking = async (page) => (await walks(page)).find((w) => w.status === 'walking');
// What a walk in progress holds: its start, the steps saved, the step running and any pause.
const kept = (w) => ({ id: w.id, startedAt: w.startedAt, steps: w.steps, current: w.current, pauses: w.pauses, status: w.status });
const asSec = (text) => text.trim().split(':').reduce((n, x) => n * 60 + Number(x), 0);
// The big clock, after one tick of the page's own timer.
async function timerSec(page) {
  await page.clock.runFor(1000);
  return asSec(await page.textContent('[data-test="walk-timer"]'));
}

// Opens the walk from the dock, as the walker does, and times "Arrived", steps 2 to 5, and step six
// for BEFORE_MIN minutes. Returns the walk as the phone holds it and the page's time.
async function walkToStepSix(page) {
  await page.locator('.dock [data-dock="walk"]').tap();
  await page.waitForSelector('[data-test="walk-before"]');
  await page.locator('[data-test="walk-before-ok"]').tap();
  await state(page, 'waiting');
  await page.clock.fastForward(60 * 1000);
  await tapMain(page); await rowIs(page, 1, 'timed');
  for (let i = 1; i < 5; i += 1) {
    await page.clock.fastForward(ms(WAIT_MIN[i])); await tapMain(page); await state(page, 'step');
    await page.clock.fastForward(ms(WORK_MIN[i])); await tapMain(page); await state(page, 'waiting');
    await rowIs(page, i + 1, 'timed');
  }
  await page.clock.fastForward(ms(WAIT_MIN[5])); await tapMain(page); await state(page, 'step');
  await rowIs(page, 6, 'running');
  await page.clock.fastForward(ms(BEFORE_MIN));
  const sec = await timerSec(page);
  assert.ok(sec >= BEFORE_MIN * 60 && sec < BEFORE_MIN * 60 + SLACK_SEC, `step six runs before the break (${sec} s)`);
  const w = await walking(page);
  assert.equal(w.steps.length, 5, 'five steps saved before step six');
  assert.ok(w.current?.startAt, 'step six is running');
  return { walk: kept(w), at: await page.evaluate(() => Date.now()) };
}

// The phone has the walk back: everything as it was, step six's clock right, then step six is done,
// the walk finished and the Result read.
async function backAndFinish(page, was, label) {
  await page.waitForSelector('[data-test="walk"]');
  await state(page, 'step');
  // The test's own clock check: the page's time moved on by the time the phone was away.
  const now = await page.evaluate(() => Date.now());
  assert.ok(now >= was.at + ms(AWAY_MIN), `${label}: the page's clock moved on while the phone was away (test set-up)`);
  assert.deepEqual(kept(await walking(page)), was.walk, `${label}: the walk on the phone is exactly as it was before`);
  for (let n = 1; n <= 5; n += 1) assert.equal(await page.getAttribute(`[data-test="walk-list-row"][data-n="${n}"]`, 'data-state'), 'timed', `${label}: step ${n} is still timed`);
  assert.equal(await page.getAttribute('[data-test="walk-list-row"][data-n="6"]', 'data-state'), 'running', `${label}: step six is still running`);
  assert.equal(await page.textContent('[data-test="walk-main"]'), 'Scan done', `${label}: the main button carries step six on`);
  const want = (BEFORE_MIN + AWAY_MIN) * 60;
  const sec = await timerSec(page);
  assert.ok(sec >= want && sec < want + SLACK_SEC, `${label}: step six's clock reads ${sec} s, want ${want} s (not lost, not counted twice)`);
  // The whole walk, from the "Arrived" tap, where the screen shows it.
  if (await page.locator('[data-test="walk-total"]').count()) {
    const total = asSec((await page.textContent('[data-test="walk-total"]')).replace(/^\D+/, ''));
    const whole = (WAIT_MIN.slice(1).reduce((a, b) => a + b, 0) + WORK_MIN.slice(1).reduce((a, b) => a + b, 0) + BEFORE_MIN + AWAY_MIN) * 60;
    assert.ok(total >= whole && total < whole + 2 * SLACK_SEC, `${label}: the whole walk reads ${total} s, want ${whole} s`);
  }

  // Step six done, then Finish works.
  await page.clock.fastForward(ms(AFTER_MIN));
  await tapMain(page); await state(page, 'waiting');
  await rowIs(page, 6, 'timed');
  await page.locator('[data-test="walk-finish"]').tap();
  await page.waitForSelector('[data-test="walk-check"]');
  await page.locator('[data-test="walk-check-later"]').tap();
  await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });

  // The finished walk keeps the five steps exactly and step six from its first tap.
  const w = (await walks(page)).find((x) => x.id === was.walk.id);
  assert.equal(w.status, 'finished', `${label}: the walk is finished`);
  assert.equal(w.steps.length, 6, `${label}: six steps, none lost and none added`);
  const taps = (s) => ({ name: s.name, role: s.role, startAt: s.startAt, endAt: s.endAt });
  assert.deepEqual(w.steps.slice(0, 5).map(taps), was.walk.steps.map(taps), `${label}: steps 1 to 5 are as they were tapped`);
  assert.equal(w.steps[5].startAt, was.walk.current.startAt, `${label}: step six starts at its own tap`);
  assert.deepEqual(w.steps.map((s) => s.name), LIST, `${label}: the steps in order`);
  const sec2 = (a, b) => (Date.parse(b) - Date.parse(a)) / 1000;
  for (let i = 1; i < 6; i += 1) {
    const wait = sec2(w.steps[i - 1].endAt, w.steps[i].startAt); const work = sec2(w.steps[i].startAt, w.steps[i].endAt);
    const wantWork = i === 5 ? SCAN_MIN : WORK_MIN[i];
    assert.ok(wait >= WAIT_MIN[i] * 60 && wait < WAIT_MIN[i] * 60 + SLACK_SEC, `${label}: the wait before ${LIST[i]} is ${wait} s`);
    assert.ok(work >= wantWork * 60 && work < wantWork * 60 + SLACK_SEC, `${label}: ${LIST[i]} hands-on is ${work} s`);
  }
  // The Result says the same times, step six with the time the phone was away counted once.
  const rows = await page.$$eval('[data-test="result-table"] tbody tr', (trs) => trs.map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()));
  for (let i = 1; i < 6; i += 1) {
    const row = rows.find((r) => r.includes(LIST[i]));
    const words = `wait ${WAIT_MIN[i]} min · ${i === 5 ? SCAN_MIN : WORK_MIN[i]} min`;
    assert.ok(row && row.includes(words), `${label}: the Result row for ${LIST[i]} says "${words}": ${JSON.stringify(row ?? rows)}`);
  }
}

test('#225 (a) 360x640: a reload during step six keeps every step and step six\'s clock; Finish and the Result give the tapped times', async () => {
  const { context, page, errors } = await openPage(env, PHONE);
  const was = await walkToStepSix(page);
  await page.clock.fastForward(ms(AWAY_MIN));
  await page.reload(); await page.waitForSelector('html[data-ready="true"]');
  await backAndFinish(page, was, 'reload');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#225 (b) 360x640: the app closed in the background during step six and opened again in the same browser keeps the walk running', async () => {
  const { context, page, errors } = await openPage(env, PHONE);
  const was = await walkToStepSix(page);
  // The walker switches away (the page is hidden) and the phone closes the app.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
  });
  await page.close();
  await context.clock.fastForward(ms(AWAY_MIN));
  // Opened again from the home screen (the app's start address), then Walk in the dock.
  const again = await context.newPage();
  again.on('pageerror', (e) => errors.push(String(e)));
  again.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await again.goto(env.appUrl); await again.waitForSelector('html[data-ready="true"]');
  await again.locator('.dock [data-dock="walk"]').tap();
  await backAndFinish(again, was, 'closed and opened again');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#225 (c) 360x640: with no connection, a reload during step six keeps the walk, and Finish and the Result work offline', async () => {
  const { context, page, errors } = await openPage(env, PHONE);
  // The app's own copy is in charge, as on a phone that has opened it before.
  await page.evaluate(() => navigator.serviceWorker.ready);
  for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i += 1) {
    await page.reload(); await page.waitForSelector('html[data-ready="true"]');
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the app\'s own copy is in charge (test set-up)');
  const was = await walkToStepSix(page);
  await context.setOffline(true);
  await page.clock.fastForward(ms(AWAY_MIN));
  await page.reload(); await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no connection');
  await backAndFinish(page, was, 'offline reload');
  await context.setOffline(false);
  // Only the browser's own word that the network was off is allowed; nothing from the app.
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|net::ERR_/.test(e)), []);
  await context.close();
});

test('#225 (d) 360x640: the screen locked during step six (hidden, frozen, shown again) keeps the walk and step six\'s clock', async () => {
  const { context, page, errors } = await openPage(env, PHONE);
  const was = await walkToStepSix(page);
  // The screen locks: the page is hidden, put away and frozen, as a phone does to a page it cannot see.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Page.enable');
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await page.clock.fastForward(ms(AWAY_MIN));
  // Unlocked: the same page is shown again, nothing reloaded.
  await page.evaluate(() => {
    delete document.visibilityState; delete document.hidden;
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.evaluate(() => document.visibilityState), 'visible');
  await backAndFinish(page, was, 'screen lock');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#225 (e) 360x640: the phone restarted during step six (the browser closed and opened from what it kept) keeps the walk running', async () => {
  const { context, page, errors } = await openPage(env, PHONE);
  const was = await walkToStepSix(page);
  // What the browser keeps on the phone: its storage, the walk's database among it. Then it is gone.
  const saved = await context.storageState({ indexedDB: true });
  await context.close();
  const phone = await env.browser.newContext({ storageState: saved, viewport: { width: PHONE.width, height: PHONE.height }, hasTouch: true, isMobile: true, locale: PHONE.locale, timezoneId: PHONE.timezoneId });
  await phone.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  const page2 = await phone.newPage();
  await page2.clock.install({ time: new Date(was.at + ms(AWAY_MIN)) });
  const errors2 = [];
  page2.on('pageerror', (e) => errors2.push(String(e)));
  page2.on('console', (m) => { if (m.type() === 'error') errors2.push(m.text()); });
  await page2.goto(env.appUrl); await page2.waitForSelector('html[data-ready="true"]');
  assert.equal(await page2.evaluate(() => document.documentElement.dataset.department), 'imaging', 'the phone kept its department');
  await page2.locator('.dock [data-dock="walk"]').tap();
  await backAndFinish(page2, was, 'restart');
  assert.deepEqual([...errors, ...errors2], []);
  await phone.close();
});
