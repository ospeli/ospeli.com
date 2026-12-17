// Maternity and children's flow in the app (module maternity, slice 1): every role with no sideways
// scroll and no console error at 390 and 1280 px; phone rules for the charge midwife; the two
// first-five-minutes tests (ospeli/ospeli#112) on a 390 px touch phone: the charge midwife records
// an arrival, takes it back with Undo, moves a patient on and the measure changes; the patient flow
// coordinator sees the counts and the guide, updates a count with Undo, and switches the guide off
// and on. A role with no rights sees no action button. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T14:00:00Z';
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.mat');
    if (location.hash === '#/maternity') return;
    if (x) x.dataset.stale = 'true';
    location.hash = '#/maternity';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.mat'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="board"]'); }, role);
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mat button, .mat a, .mat select, .mat summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mat *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const count = async (page, col) => Number(await page.locator(`[data-test="count-${col}"]`).textContent());
const tap = async (page, sel) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); await l.tap(); };
const waitSaved = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-test="saved"]')?.textContent || ''), re.source);
const kpiText = (page, id) => page.locator(`[data-kpi="${id}"] .meta`).first().textContent();

const ROLES = ['midwife-in-charge', 'neonatal-nic', 'bed-manager', 'ops-manager', 'ward-nurse'];
for (const width of [390, 1280]) {
  test(`every role renders at ${width} px with no sideways scroll and no console error`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/maternity' });
    for (const role of ROLES) {
      await asRole(page, role);
      assert.ok(await noSideways(page) <= 0, `${role} scrolls sideways`);
      assert.equal(await page.locator('.mat [data-test="stay"]').count() > 0, true, `${role} sees patients on the board`);
      if (width < 500 && ['midwife-in-charge', 'neonatal-nic'].includes(role)) {
        assert.deepEqual(await phoneProblems(page), [], `${role}: phone rules`);
      }
      if (width >= 1280) {
        const tops = await page.locator('.mat-col').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
        assert.equal(new Set(tops).size, 1, 'the four places side by side at 1280 px');
      }
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('a role with no rights sees the board and no action button, with a line saying who can', async () => {
  const { context, page } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'ward-nurse');
  assert.equal(await page.locator('.mat [data-cmd]').count(), 0);
  await tap(page, '.mat [data-test="stay"] .mat-who');
  assert.equal(await page.locator('.mat .mat-move').count(), 0, 'opening a patient offers no move');
  assert.match(await page.locator('[data-test="who-can"]').textContent(), /Charge midwife/);
  assert.match(await page.locator('[data-test="who-can-count"]').textContent(), /Neonatal unit charge nurse/);
  await context.close();
});

test('first five minutes, front line: the charge midwife on a 390 px phone records an arrival, undoes it, moves a patient on, and the measure changes', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK });
  await setRole(page, 'midwife-in-charge');
  assert.equal(await page.evaluate(() => location.hash), '#/maternity', 'the charge midwife lands on the flow board');
  await page.waitForSelector('.mat [data-test="new-arrival"]');
  const box = await page.locator('[data-test="new-arrival"]').boundingBox();
  assertFitsFirstScreen(box, 900, 'the main button is on the first screen');
  const before = await count(page, 'assessment');
  await tap(page, '[data-test="new-arrival"]');
  assert.equal(await page.locator('[data-test="arrival-save"]').isDisabled(), true, 'nothing is chosen in advance');
  assert.match(await page.locator('[data-test="arrival-save"]').textContent(), /Pick how they arrived/);
  await tap(page, '[data-test="arrival-source"] [data-value="walk-in"]');
  await tap(page, '[data-test="arrival-save"]');
  await waitSaved(page, /Saved: new arrival/);
  await page.waitForFunction((n) => Number(document.querySelector('[data-test="count-assessment"]').textContent) === n, before + 1);
  // A slip: Undo takes it back.
  await tap(page, '[data-test="undo"]');
  await waitSaved(page, /taken back/);
  await page.waitForFunction((n) => Number(document.querySelector('[data-test="count-assessment"]').textContent) === n, before);
  // The real arrival, moved to a birthing room by mistake, undone, then to a postnatal bed: the wait measure counts one more.
  await tap(page, '[data-test="new-arrival"]');
  await tap(page, '[data-test="arrival-source"] [data-value="referral"]');
  await tap(page, '[data-test="arrival-save"]');
  await page.waitForFunction((n) => Number(document.querySelector('[data-test="count-assessment"]').textContent) === n, before + 1);
  const nBefore = Number((await kpiText(page, 'assessment-wait')).match(/^(\d+)/)[1]);
  const first = page.locator('.mat-col-assessment [data-test="stay"]').last();
  const code = await first.getAttribute('data-code');
  await first.locator('.mat-who').tap();
  await tap(page, `.mat [data-code="${code}"] [data-stage="birthing-room"]`);
  await waitSaved(page, /birthing room/);
  assert.equal(await page.locator(`.mat-col-birthing-room [data-code="${code}"]`).count(), 1);
  await tap(page, '[data-test="undo"]');
  await waitSaved(page, /back to waiting in assessment area/);
  assert.equal(await page.locator(`.mat-col-assessment [data-code="${code}"]`).count(), 1, 'back where they were');
  await page.locator(`.mat [data-code="${code}"] .mat-who`).tap();
  await tap(page, `.mat [data-code="${code}"] [data-stage="postnatal"]`);
  await waitSaved(page, /postnatal bed/);
  await page.waitForFunction((n) => Number(document.querySelector('[data-kpi="assessment-wait"] .meta').textContent.match(/^(\d+)/)[1]) === n, nBefore + 1);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(await phoneProblems(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('first five minutes, manager: the patient flow coordinator on a 390 px phone sees counts and the guide, updates a count with Undo, and switches the guide off and on', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'bed-manager');
  assert.equal(await page.locator('.mat').getAttribute('data-view'), 'manager');
  await page.waitForSelector('[data-test="counts"] [data-test="spaces-open"]');
  const inUse = Number(await page.locator('[data-test="spaces-in-use"] b').textContent());
  await tap(page, '[data-test="counts-open"]');
  assert.equal(await page.locator('[data-test="counts-save"]').isDisabled(), true, 'nothing changed yet');
  await tap(page, '[data-test="plus-spacesInUse"]');
  await tap(page, '[data-test="counts-save"]');
  await waitSaved(page, /Saved: counts/);
  await page.waitForFunction((n) => Number(document.querySelector('[data-test="spaces-in-use"] b').textContent) === n, inUse + 1);
  await tap(page, '[data-test="undo"]');
  await page.waitForFunction((n) => Number(document.querySelector('[data-test="spaces-in-use"] b').textContent) === n, inUse);
  // The guide switch: off hides the suggestions only; the board stays.
  const sw = '[data-test="guide-switch"]';
  if ((await page.locator(sw).getAttribute('aria-pressed')) === 'false') { await tap(page, sw); await waitSaved(page, /switched on/); }
  await tap(page, sw);
  await waitSaved(page, /guide switched off/);
  assert.equal(await page.locator('[data-test="suggestion"]').count(), 0);
  assert.match(await page.locator('[data-test="guide"]').textContent(), /The guide is off/);
  assert.ok(await page.locator('[data-test="stay"]').count() > 0, 'the board works the same');
  await tap(page, sw);
  await waitSaved(page, /guide switched on/);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic, 4 Dec (#264), blocker 1: two walk-ins close together are normal. The core refuses the same
// arrival within two minutes as a double tap; the screen asks "Is this another patient?" and saves
// it on "Yes", and a "No" writes nothing.
test('the charge midwife saves two arrivals in a row, and an arrival again after Undo, by saying it is another patient', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'midwife-in-charge');
  const before = await count(page, 'assessment');
  const arrive = async () => {
    await tap(page, '[data-test="new-arrival"]');
    await tap(page, '[data-test="arrival-source"] [data-value="walk-in"]');
    await tap(page, '[data-test="arrival-save"]');
  };
  const countIs = (n) => page.waitForFunction((x) => Number(document.querySelector('[data-test="count-assessment"]').textContent) === x, n);
  await arrive();
  await waitSaved(page, /Saved: new arrival/);
  await countIs(before + 1);
  // The next walk-in, a minute later.
  await arrive();
  await page.waitForSelector('[data-test="again"]');
  assert.match(await page.locator('[data-test="again"]').textContent(), /Is this another patient\?/);
  assert.doesNotMatch(await page.locator('.mat').textContent(), /again: true/, 'no command words on screen');
  assert.equal(await count(page, 'assessment'), before + 1, 'nothing saved until the person says yes');
  // "No" writes nothing and closes the question.
  await tap(page, '[data-test="again-no"]');
  await page.waitForSelector('[data-test="again"]', { state: 'detached' });
  assert.equal(await count(page, 'assessment'), before + 1);
  await arrive();
  await tap(page, '[data-test="again-yes"]');
  await waitSaved(page, /Saved: new arrival/);
  await countIs(before + 2);
  // A slip taken back with Undo, then recorded again with the same answer.
  await arrive();
  await tap(page, '[data-test="again-yes"]');
  await countIs(before + 3);
  await tap(page, '[data-test="undo"]');
  await waitSaved(page, /taken back/);
  await countIs(before + 2);
  await arrive();
  await tap(page, '[data-test="again-yes"]');
  await waitSaved(page, /Saved: new arrival/);
  await countIs(before + 3);
  assert.deepEqual(await phoneProblems(page), []);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Built item 6 (main task in under five minutes on a phone), as the Critic played it: one patient from
// arrival to "Went home", the counts updated with Undo, then the board offline after the first load.
test('the charge midwife\'s full task on a 390 px phone takes under five minutes and works offline after the first load', async () => {
  const started = Date.now();
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'midwife-in-charge');
  const homeBefore = Number((await page.locator('[data-test="today"]').textContent()).match(/(\d+) went home/)[1]);
  await tap(page, '[data-test="new-arrival"]');
  await tap(page, '[data-test="arrival-source"] [data-value="transfer-in"]');
  await tap(page, '[data-test="arrival-save"]');
  await waitSaved(page, /Saved: new arrival/);
  const code = await page.locator('.mat-col-assessment [data-test="stay"]').last().getAttribute('data-code');
  for (const [stage, col] of [['birthing-room', 'birthing-room'], ['postnatal', 'postnatal'], ['ready-home', 'ready-home']]) {
    await page.locator(`.mat [data-code="${code}"] .mat-who`).tap();
    await tap(page, `.mat [data-code="${code}"] [data-stage="${stage}"]`);
    await page.waitForSelector(`.mat-col-${col} [data-code="${code}"]`);
  }
  await page.locator(`.mat [data-code="${code}"] .mat-who`).tap();
  await tap(page, `.mat [data-code="${code}"] [data-test="leave"]`);
  assert.equal(await page.locator('[data-test="leave-save"]').isDisabled(), true, 'a reason is picked before it saves');
  await tap(page, '[data-test="leave-panel"] [data-value="Went home"]');
  await tap(page, '[data-test="leave-save"]');
  await waitSaved(page, /left the unit \(went home\)/);
  assert.equal(await page.locator(`.mat [data-code="${code}"]`).count(), 0, 'off the board');
  await page.waitForFunction((n) => new RegExp(`${n} went home`).test(document.querySelector('[data-test="today"]').textContent), homeBefore + 1);
  // Counts, with Undo.
  const rooms = Number(await page.locator('[data-test="rooms-open"] b').textContent());
  await tap(page, '[data-test="counts-open"]');
  await tap(page, '[data-test="minus-roomsOpen"]');
  await tap(page, '[data-test="counts-save"]');
  await page.waitForFunction((n) => Number(document.querySelector('[data-test="rooms-open"] b').textContent) === n, rooms - 1);
  await tap(page, '[data-test="undo"]');
  await page.waitForFunction((n) => Number(document.querySelector('[data-test="rooms-open"] b').textContent) === n, rooms);
  // Offline after the first load: the board opens and an arrival still saves on the device.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('.mat [data-test="new-arrival"]');
  const n = await count(page, 'assessment');
  await tap(page, '[data-test="new-arrival"]');
  await tap(page, '[data-test="arrival-source"] [data-value="referral"]');
  await tap(page, '[data-test="arrival-save"]');
  await page.waitForFunction((x) => Number(document.querySelector('[data-test="count-assessment"]').textContent) === x, n + 1);
  await context.setOffline(false);
  assert.ok(Date.now() - started < 5 * 60e3, 'under five minutes');
  assert.deepEqual(await phoneProblems(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic, 4 Dec (#264), minor: the read-only line names the roles that may move a maternity stay, not
// every role that may move any kind of code; the occupancy line shows whole hours.
test('the read-only line names only the maternity stay\'s roles, and the occupancy line shows whole hours', async () => {
  const { context, page } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'ops-manager');
  const who = await page.locator('[data-test="who-can"]').textContent();
  assert.match(who, /Charge midwife/);
  assert.match(who, /Patient flow coordinator/);
  assert.doesNotMatch(who, /Appointments scheduler|Outpatient manager/);
  const occ = await kpiText(page, 'care-space-occupancy');
  assert.match(occ, /^\d+ of \d+ care-space-hours/);
  assert.doesNotMatch(occ, /\d\.\d/, 'no raw decimals');
  await context.close();
});

test('the page says what is coming later and what it is not for', async () => {
  const { context, page } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'ops-manager');
  // 3, not 4: the closures log is built in slice 2 (#264), so it left "Coming later".
  assert.match(await page.locator('[data-test="page-coming-later"] summary').textContent(), /^Coming later \(3\)$/);
  assert.match(await page.locator('[data-test="not-for"]').textContent(), /does not assess labour/);
  assert.equal(await page.locator('[data-test="measures"] [data-kpi]').count(), 3);
  assert.match(await page.locator('[data-test="measures"]').textContent(), /local definition/);
  await context.close();
});
