// Critical care (ospeli/ospeli#265), found by playing the charge nurse's task on a 390 px touch
// phone, offline after the first load, guide off:
// 1. A referral waiting for a bed sat below all eight bed cards, about two and a half screens down,
//    so a patient waiting eight hours with two free staffed beds was out of sight. The waiting list
//    and "New referral" must be on the first screen, and the counts line must say how many wait.
// 2. A bed occupied since yesterday read "since 18:40" at 13:00, which reads as later today.
// 3. The module kit asks for the manager's first five minutes on a 390 px touch phone too.
// Fixed clock; fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
async function go(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => { const x = document.querySelector('.mod-critical-care'); if (x) x.dataset.stale = 'true'; location.hash = `#/critical-care/${s}`; }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.mod-critical-care'); return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0; }, [role, screen]);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-critical-care')?.dataset.drawn || 0));
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  await l.tap();
  await page.waitForFunction((was) => Number(document.querySelector('.mod-critical-care')?.dataset.drawn || 0) > was, n);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
// On the first screen: scrolled to the top, the element's middle is inside the window and nothing
// (the dock, say) sits on top of it.
const onFirstScreen = (page, sel) => page.evaluate((s) => {
  window.scrollTo(0, 0);
  const el = document.querySelector(s);
  if (!el) return `${s}: not found`;
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2; const y = r.top + Math.min(r.height / 2, 20);
  if (y > window.innerHeight) return `${s}: ${Math.round(r.top)} px down, the window is ${window.innerHeight} px`;
  const hit = document.elementFromPoint(x, y);
  return hit && (el === hit || el.contains(hit)) ? true : `${s}: covered by ${hit?.tagName}.${hit?.className}`;
}, sel);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-critical-care button, .mod-critical-care a, .mod-critical-care summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-critical-care *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${getComputedStyle(el).fontSize}`);
  }
  return out;
});

test('the charge nurse on a 390 px phone, offline after the first load: who is waiting for a bed is on the first screen', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await go(page, 'cc-nic', 'unit');
  const b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  assert.ok(b.referrals.length >= 1, 'the example has a referral waiting');
  assert.equal(await onFirstScreen(page, '.mod-critical-care [data-test="referrals"] h2'), true);
  assert.equal(await onFirstScreen(page, '.mod-critical-care [data-test="new-referral-open"]'), true);
  assert.equal(await onFirstScreen(page, `.mod-critical-care [data-code="${b.referrals[0].code}"] [data-test="referral-open"]`), true);
  assert.match(await page.locator('.mod-critical-care [data-test="counts-line"]').textContent(), new RegExp(`Waiting for a bed ${b.referrals.length}`));
  // The beds still follow, every one of them.
  assert.equal(await page.locator('.mod-critical-care [data-bed]').count(), b.beds.length);
  // Give the waiting patient a free bed, offline: it saves on the phone.
  const free = b.beds.find((x) => !x.closed && !x.code);
  const code = b.referrals[0].code;
  await tap(page, `[data-code="${code}"] [data-test="referral-open"]`);
  await tap(page, `[data-code="${code}"] [data-test="pick-${free.id}"]`);
  await tap(page, `[data-code="${code}"] [data-test="save-admit"]`);
  const after = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(after.beds.find((x) => x.id === free.id).code, code);
  assert.ok(!after.referrals.some((r) => r.code === code));
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e)), []);
  await context.close();
});

test('a bed occupied since yesterday says "since yesterday", not a time that reads as later today', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'cc-nic', 'unit');
  const b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  const day = (iso) => new Date(Date.parse(iso) + b.offsetMinutes * 60e3).toISOString().slice(0, 10);
  const older = b.beds.filter((x) => x.code && day(x.since) !== day(b.asOf));
  const today = b.beds.filter((x) => x.code && day(x.since) === day(b.asOf));
  assert.ok(older.length >= 1, 'the example has a patient in since yesterday');
  for (const x of older) assert.match(await page.locator(`[data-bed="${x.id}"] .cc-state`).textContent(), /since yesterday \d\d:\d\d|since \d+ \w+ \d\d:\d\d/, x.id);
  for (const x of today) assert.match(await page.locator(`[data-bed="${x.id}"] .cc-state`).textContent(), /since \d\d:\d\d$/, x.id);
  assert.deepEqual(errors, []);
  await context.close();
});

test('first five minutes, the critical care manager on a 390 px touch phone: counts, a measure explained, the guide off and on', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'cc-manager', 'board');
  assert.deepEqual(await phoneProblems(page), [], 'targets 44 px and text 15 px');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  assert.equal(await onFirstScreen(page, '.mod-critical-care [data-test="occupied-not-staffed"]'), true);
  // A measure explained: one tap opens how it is worked out.
  const sum = page.locator('[data-kpi="cc-step-down-delay"] summary');
  await sum.scrollIntoViewIfNeeded();
  await sum.tap();
  assert.match(await page.locator('[data-kpi="cc-step-down-delay"] details').textContent(), /Source:/);
  assert.equal(await page.locator('[data-kpi="cc-step-down-delay"] details').evaluate((d) => d.open), true);
  // The guide off: everything else is still there; then on again.
  await tap(page, '[data-test="guide-switch"]');
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /off/);
  assert.equal(await page.locator('.mod-critical-care [data-kpi]').count(), 5);
  await tap(page, '[data-test="guide-switch"]');
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /on/);
  assert.deepEqual(errors, []);
  await context.close();
});
