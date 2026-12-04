// Critical care capacity in the app (module critical-care): every role on every screen with no
// sideways scroll and no console error at 360, 390 and 1280 px; phone rules (targets 44 px, text
// 15 px) for the charge nurse; a role with no rights sees no action button and one line saying who
// can; the guide switch. And the two first-five-minutes tests (ospeli/ospeli#112): the charge nurse
// on a 390 px touch phone (bed not staffed, ready to step down, left the unit to a ward, Undo; the
// measures change) and the critical care manager at 1280 px. Fixed clock; fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z'; // 14:00 at the example site
const SCREENS = ['unit', 'stepdown', 'board', 'planned'];
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function go(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => { const x = document.querySelector('.mod-critical-care'); if (x) x.dataset.stale = 'true'; location.hash = `#/critical-care/${s}`; }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.mod-critical-care'); return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0; }, [role, screen]);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-critical-care')?.dataset.drawn || 0));
// Tap, and wait for the page to be drawn again (a pick draws at once; a save reads again and draws).
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await l.tap(); else await l.click();
  await page.waitForFunction((was) => Number(document.querySelector('.mod-critical-care')?.dataset.drawn || 0) > was, n);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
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

test('every role and screen: no sideways scroll and no console error at 360, 390 and 1280 px; phone rules for the charge nurse', async () => {
  for (const width of [360, 390, 1280]) {
    const { context, page, errors } = await openPage(env, { width, clock: CLOCK, touch: width < 500 });
    for (const role of ['cc-nic', 'cc-manager', 'bed-manager', 'ops-manager']) {
      for (const s of SCREENS) {
        await go(page, role, s);
        assert.ok(await noSideways(page) <= 0, `${role} ${s} at ${width}: no sideways scroll`);
        if (width < 500 && role === 'cc-nic') assert.deepEqual(await phoneProblems(page), [], `${s}: targets 44 px and text 15 px`);
      }
    }
    assert.deepEqual(errors, [], `no console error at ${width}`);
    await context.close();
  }
});

test('first five minutes, the charge nurse on a 390 px phone: not staffed, ready to step down, left the unit to a ward, Undo; the measures change', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'cc-nic', 'unit');
  assert.match(await page.locator('.mod-critical-care .cc-decides').textContent(), /clinical team decides/);
  const before = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  // 1. A free bed marked not staffed: one tap. It stays open.
  const freeBed = before.beds.find((b) => !b.closed && !b.code && b.staffed) || before.beds.find((b) => !b.closed && b.staffed);
  await tap(page, `[data-bed="${freeBed.id}"] [data-test="staffed"]`);
  let b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  assert.deepEqual([b.counts.staffed, b.counts.open], [before.counts.staffed - 1, before.counts.open]);
  assert.equal(await page.locator(`[data-bed="${freeBed.id}"] [data-test="staffed"]`).textContent(), 'Staffed: No');
  // Undo it: one tap.
  await tap(page, `[data-bed="${freeBed.id}"] [data-test="undo"]`);
  b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.counts.staffed, before.counts.staffed, 'undone');
  // 2. An occupied bed not yet ready: ready to step down, one tap. No Close button on an occupied bed.
  const occ = b.beds.find((x) => x.code && !x.readyAt);
  assert.equal(await page.locator(`[data-bed="${occ.id}"] [data-test="close-open"]`).count(), 0, 'no Close on an occupied bed');
  await tap(page, `[data-bed="${occ.id}"] [data-test="ready"]`);
  b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  assert.ok(b.ready.some((x) => x.code === occ.code), 'on the step-down list');
  const m0 = await cmd(page, 'ospeli_critcare_measures', { days: 1 }, 'cc-manager');
  const n0 = m0.kpis.find((k) => k.id === 'cc-step-down-delay').n;
  // 3. Left the unit to a ward: open, pick ward, pick the ward, save.
  await tap(page, `[data-bed="${occ.id}"] [data-test="left-open"]`);
  await tap(page, `[data-bed="${occ.id}"] [data-test="pick-ward"]`);
  await tap(page, `[data-bed="${occ.id}"] [data-test="pick-ward-a1"]`);
  assert.match(await page.locator(`[data-bed="${occ.id}"] [data-test="save-left"]`).textContent(), /Save: left to Ward A1/);
  await tap(page, `[data-bed="${occ.id}"] [data-test="save-left"]`);
  b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.beds.find((x) => x.id === occ.id).code, null, 'the bed is free');
  assert.equal(b.counts.occupied, before.counts.occupied - 1);
  const m1 = await cmd(page, 'ospeli_critcare_measures', { days: 1 }, 'cc-manager');
  assert.equal(m1.kpis.find((k) => k.id === 'cc-step-down-delay').n, n0 + 1, 'the step-down delay counts the move');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('first five minutes, the critical care manager: measures with definitions at 1280 px, the guide switch, no buttons it cannot use', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK });
  await go(page, 'cc-manager', 'board');
  const tiles = page.locator('.mod-critical-care [data-test="kpis"] [data-kpi]');
  assert.equal(await tiles.count(), 5);
  for (const id of ['cc-occupancy', 'cc-step-down-delay', 'cc-out-of-hours', 'cc-turned-away', 'cc-bed-wait']) {
    const t = page.locator(`[data-kpi="${id}"]`);
    assert.match(await t.locator('.cc-kpi-value').textContent(), /%|h|None yet/);
    assert.match(await t.locator('details').textContent(), /Source:/);
  }
  assert.match(await page.locator('[data-kpi="cc-occupancy"]').textContent(), /Over staffed beds/);
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /on/);
  await tap(page, '[data-test="guide-switch"]');
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /off/);
  await tap(page, '[data-test="guide-switch"]');
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /on/);
  // The manager has no admit or ready button (charge nurse only).
  await go(page, 'cc-manager', 'unit');
  assert.equal(await page.locator('.mod-critical-care [data-cmd="ospeli_critcare_mark_ready"]').count(), 0);
  // Planned admissions: coming later, no numbers.
  await go(page, 'cc-manager', 'planned');
  assert.match(await page.locator('[data-test="coming-later"]').textContent(), /Coming later/);
  // A role with no rights: no action button, one line saying who can.
  await go(page, 'ops-manager', 'unit');
  assert.equal(await page.locator('.mod-critical-care [data-cmd^="ospeli_critcare_"]').count(), 0);
  assert.match(await page.locator('.mod-critical-care').textContent(), /Read only for your role/);
  await go(page, 'ops-manager', 'board');
  assert.equal(await page.locator('[data-test="guide-switch"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a referral through the screen: new referral, into a free bed, on the board', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'cc-nic', 'unit');
  let b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  // Make sure one bed is free.
  if (!b.beds.some((x) => !x.closed && !x.code)) { const full = b.beds.find((x) => x.code); await cmd(page, 'ospeli_critcare_record_left', { code: full.code, destination: 'other' }, 'cc-nic'); }
  const waiting = b.referrals.length;
  await tap(page, '[data-test="new-referral-open"]');
  assert.equal(await page.locator('[data-test="save-referral"]').isDisabled(), true, 'nothing picked in advance');
  await tap(page, '[data-test="new-referral"] [data-test="pick-theatres"]');
  await tap(page, '[data-test="save-referral"]');
  b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.referrals.length, waiting + 1);
  const r = b.referrals.find((x) => x.from === 'theatres' && x.waitMinutes < 5);
  const free = b.beds.find((x) => !x.closed && !x.code);
  await tap(page, `[data-code="${r.code}"] [data-test="referral-open"]`);
  await tap(page, `[data-code="${r.code}"] [data-test="pick-${free.id}"]`);
  await tap(page, `[data-code="${r.code}"] [data-test="save-admit"]`);
  b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.beds.find((x) => x.id === free.id).code, r.code);
  assert.deepEqual(errors, []);
  await context.close();
});
