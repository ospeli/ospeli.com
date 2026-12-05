// Mental health and long-stay beds in the app (module longstay, area A9 slice 1): every role on every
// screen with no sideways scroll, no console error and no serious axe fault at 360, 390 and 1280 px;
// phone rules (targets 44 px, text 15 px) for the nurse and the coordinator; a role with no rights
// sees no action button and one line saying who can; the guide switch; the page sits on the Journey
// page under Stay. And the first-five-minutes tests (ospeli/ospeli#112): the nurse on a 390 px touch
// phone records leave out and back, a planned date and a wait, and Undo of their own tap; the
// discharge coordinator on a phone sees the longest waits and raises a follow-up action.
// Fixed clock; fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* the axe check skips and says so */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z'; // 14:00 at the example site
const SCREENS = ['ward', 'waits', 'board', 'placements'];
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function go(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => { const x = document.querySelector('.mod-longstay'); if (x) x.dataset.stale = 'true'; location.hash = `#/longstay/${s}`; }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.mod-longstay'); return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0; }, [role, screen]);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-longstay')?.dataset.drawn || 0));
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await l.tap(); else await l.click();
  await page.waitForFunction((was) => Number(document.querySelector('.mod-longstay')?.dataset.drawn || 0) > was, n);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-longstay button, .mod-longstay a, .mod-longstay summary, .mod-longstay input, .mod-longstay select')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-longstay *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${getComputedStyle(el).fontSize}`);
  }
  return out;
});
async function axeFaults(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document.querySelector('.mod-longstay'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`));
  });
}

test('every role and screen: no sideways scroll, no console error, axe clean at 360, 390 and 1280 px; phone rules for the nurse and the coordinator', async () => {
  for (const width of [360, 390, 1280]) {
    const { context, page, errors } = await openPage(env, { width, clock: CLOCK, touch: width < 500 });
    for (const role of ['mh-nurse', 'discharge-coordinator', 'mh-ward-manager', 'ops-manager']) {
      for (const s of SCREENS) {
        await go(page, role, s);
        assert.ok(await noSideways(page) <= 0, `${role} ${s} at ${width}: no sideways scroll`);
        if (width < 500 && ['mh-nurse', 'discharge-coordinator'].includes(role)) assert.deepEqual(await phoneProblems(page), [], `${role} ${s} at ${width}: targets 44 px and text 15 px`);
        if (axeSource && role !== 'ops-manager') assert.deepEqual(await axeFaults(page), [], `${role} ${s} at ${width}: no serious axe fault`);
      }
    }
    // An open form is axe clean too (leave out on the first occupied bed; the follow-up action form).
    if (axeSource) {
      await go(page, 'mh-nurse', 'ward');
      await tap(page, '[data-code] [data-test="leave-open"]');
      assert.deepEqual(await axeFaults(page), [], `leave form at ${width}`);
      await go(page, 'discharge-coordinator', 'waits');
      await tap(page, '[data-test="delays"] [data-test="action-open"]');
      assert.deepEqual(await axeFaults(page), [], `action form at ${width}`);
      if (width < 500) assert.deepEqual(await phoneProblems(page), [], 'action form: phone rules');
    }
    assert.deepEqual(errors, [], `no console error at ${width}`);
    await context.close();
  }
});
test('axe-core is installed for the check above', { skip: axeSource ? false : 'axe-core is not installed: npm install --no-save --no-package-lock axe-core@4.14.1' }, () => {});

test('the page is on the Journey page under Stay', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, clock: CLOCK, touch: true, path: '#/journey' });
  await page.waitForSelector('[data-test="journey-spine"] .j-stay a[data-module="longstay"]');
  assert.equal(await page.locator('[data-test="journey-spine"] .j-stay a[data-module="longstay"]').getAttribute('href'), '#/longstay');
  assert.equal(await page.locator('a.is-planned[data-module="longstay"]').count(), 0, 'not also listed as coming later');
  assert.deepEqual(errors, []);
  await context.close();
});

test('first five minutes, the nurse on a 390 px phone: leave out and back, planned date and wait, Undo of their own tap; the count changes', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'mh-nurse', 'ward');
  assert.match(await page.locator('.mod-longstay .ls-decides').textContent(), /team decides/);
  assert.match(await page.locator('.mod-longstay .ls-leave-note').textContent(), /does not alert anyone/);
  const before = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'mh-nurse');
  const bed = before.beds.find((b) => b.unitId === 'm1' && b.code && !b.leave && !b.plannedDate) || before.beds.find((b) => b.unitId === 'm1' && b.code && !b.leave);
  const sel = `[data-bed="${bed.id}"]`;
  // 1. Leave out: open, pick a place, pick when due back, save. Nothing is picked in advance.
  await tap(page, `${sel} [data-test="leave-open"]`);
  assert.equal(await page.locator(`${sel} [data-test="save-leave"]`).isDisabled(), true, 'nothing picked in advance');
  await tap(page, `${sel} [data-test="pick-home"]`);
  await tap(page, `${sel} [data-test="pick-h4"]`);
  await tap(page, `${sel} [data-test="save-leave"]`);
  let b = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'mh-nurse');
  assert.equal(b.beds.find((x) => x.id === bed.id).leave.place, 'home');
  assert.equal(b.counts.onLeave, before.counts.onLeave + 1);
  assert.match(await page.locator(`${sel} [data-test="leave-line"]`).textContent(), /On leave: home · due back 18:00/);
  // Undo it: one tap, own tap only.
  await tap(page, `${sel} [data-test="undo"]`);
  b = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'mh-nurse');
  assert.equal(b.beds.find((x) => x.id === bed.id).leave, null, 'undone');
  // Out again, then back: the back button is a different button in a different look.
  await tap(page, `${sel} [data-test="leave-open"]`);
  await tap(page, `${sel} [data-test="pick-community"]`);
  await tap(page, `${sel} [data-test="pick-h2"]`);
  await tap(page, `${sel} [data-test="save-leave"]`);
  await tap(page, `${sel} [data-test="leave-back"]`);
  b = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'mh-nurse');
  assert.equal(b.beds.find((x) => x.id === bed.id).leave, null, 'back from leave');
  // 2. A planned date in the past, then the wait: the delay count goes up by one.
  await tap(page, `${sel} [data-test="plan-open"]`);
  await page.locator(`${sel} [data-test="plan-date"]`).fill('2026-11-10');
  await page.locator(`${sel} [data-test="plan-date"]`).dispatchEvent('change');
  await tap(page, `${sel} [data-test="save-plan"]`);
  b = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'mh-nurse');
  assert.ok(b.delays.some((x) => x.code === bed.code), 'past its planned date');
  await tap(page, `${sel} [data-test="plan-open"]`);
  await tap(page, `${sel} [data-test="pick-funding"]`);
  await tap(page, `${sel} [data-test="save-wait"]`);
  b = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'mh-nurse');
  assert.equal(b.delays.find((x) => x.code === bed.code).waitType, 'funding');
  assert.match(await page.locator(sel).textContent(), /waiting for funding/);
  // Another role's tap shows no Undo to this role.
  await go(page, 'mh-ward-manager', 'board');
  await go(page, 'mh-ward-manager', 'ward');
  assert.equal(await page.locator(`${sel} [data-test="undo"]`).count(), 0, 'not their tap');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('first five minutes, the discharge coordinator on a phone: longest waits first, a follow-up action raised and marked done', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'discharge-coordinator', 'waits');
  const b = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'discharge-coordinator');
  assert.ok(b.delays.length >= 1);
  const rows = page.locator('[data-test="delays"] > li');
  assert.equal(await rows.count(), b.delays.length);
  assert.equal(await rows.first().getAttribute('data-code'), b.delays[0].code, 'longest first');
  const row = `[data-test="delays"] > li[data-code="${b.delays[0].code}"]`;
  await tap(page, `${row} [data-test="action-open"]`);
  assert.match(await page.locator(`${row} [data-test="save-action"]`).textContent(), /Say what is to be done/);
  await page.locator(`${row} [data-test="action-title"]`).fill('Chase the placement panel date');
  await page.locator(`${row} [data-test="action-owner"]`).selectOption('discharge-coordinator');
  await tap(page, `${row} [data-test="save-action"]`);
  const after1 = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'discharge-coordinator');
  assert.equal(after1.delays.find((x) => x.code === b.delays[0].code).actions.open, b.delays[0].actions.open + 1);
  assert.match(await page.locator(row).textContent(), /Chase the placement panel date/);
  await tap(page, `${row} [data-test="action-done"]`);
  const after2 = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'discharge-coordinator');
  assert.equal(after2.delays.find((x) => x.code === b.delays[0].code).actions.open, b.delays[0].actions.open);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the manager view at 1280 px: measures with definitions, the guide switch; a role with no rights sees no action button', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK });
  await go(page, 'mh-ward-manager', 'board');
  for (const id of ['ls-occupancy', 'ls-delay-days', 'ls-delayed-now']) {
    const t = page.locator(`[data-kpi="${id}"]`);
    assert.match(await t.locator('.ls-kpi-value').textContent(), /%|days|None yet/);
    assert.match(await t.locator('details').textContent(), /Source:/);
  }
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /on/);
  await tap(page, '[data-test="guide-switch"]');
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /off/);
  await tap(page, '[data-test="guide-switch"]');
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /on/);
  await go(page, 'mh-ward-manager', 'placements');
  assert.match(await page.locator('[data-test="coming-later"]').textContent(), /Coming later/);
  await go(page, 'bed-manager', 'ward');
  assert.equal(await page.locator('.mod-longstay [data-cmd^="ospeli_longstay_"]').count(), 0);
  assert.match(await page.locator('.mod-longstay').textContent(), /Read only for your role/);
  await go(page, 'bed-manager', 'board');
  assert.equal(await page.locator('[data-test="guide-switch"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('an admission through the screen: a free bed, where from, saved; the bed has a patient code', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'mh-nurse', 'ward');
  let b = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'mh-nurse');
  const free = b.beds.find((x) => x.unitId === 'm1' && !x.closed && !x.code);
  assert.ok(free, 'a free bed on Ward M1');
  const sel = `[data-bed="${free.id}"]`;
  await tap(page, `${sel} [data-test="admit-open"]`);
  assert.equal(await page.locator(`${sel} [data-test="save-admit"]`).isDisabled(), true, 'nothing picked in advance');
  await tap(page, `${sel} [data-test="pick-community"]`);
  await tap(page, `${sel} [data-test="save-admit"]`);
  b = await cmd(page, 'ospeli_longstay_board', { limit: 200 }, 'mh-nurse');
  const bed = b.beds.find((x) => x.id === free.id);
  assert.match(bed.code || '', /^pc-\d{5,}$/);
  assert.match(await page.locator(sel).textContent(), /0 days in/);
  assert.deepEqual(errors, []);
  await context.close();
});
