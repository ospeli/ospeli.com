// ospeli/ospeli#203, the points from the Builder's 2 Dec list that the leads agreed and that need no
// founder decision (swarm, 4 Dec 2026):
//   (a) Pause shows only while a clock runs: not on "Ready" (before the first tap) and not after the
//       visit's last step, when the clock stands at the visit's end. It is back once a clock runs.
//   (b) After the last step of a first walk the one action is Finish: no "+ Another step" in the bar and
//       no "Change" on the saved line (its names are checked at "Check the names"; any name can still be
//       changed on the map). Undo stays, and taking the last step back brings both back. A repeat walk
//       keeps its saved line's "Change": it says which list step that was, so the step that seemed last
//       may not be (walk-repeat.test.mjs, "Change to a list step").
//   (c) On the Ready screen the role message never covers the hospital's name or the "Synthetic
//       data" badge (the Rule 1 signal), at 360, 390 and 1280 px.
// Synthetic walks only; the page's clock is moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const state = (page, s) => page.waitForSelector(`[data-test="walk"][data-state="${s}"]`);
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const count = (page, sel) => page.locator(sel).count();
// The bar's controls a person can tap, by their words (Undo comes and goes with its 10 seconds).
const barActions = (page) => page.evaluate(() => [...document.querySelectorAll('[data-test="walk-bar"] button, [data-test="walk-bar"] a')]
  .filter((e) => e.offsetParent && !e.disabled && e.dataset.test !== 'walk-undo').map((e) => e.textContent.trim()));
const WALK_IN = ['Booked in', 'Triage', 'Seen by a clinician', 'Test or scan', 'Results looked at', 'Treatment and advice'];

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}, emergency walk: Pause only while a clock runs; after the patient left, Finish is the one action`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'emergency', clock: '2026-11-19T09:00:00' });
    await page.waitForSelector('[data-test="walk-before"]');
    await page.tap('[data-test="walk-before-ok"]'); await state(page, 'waiting');
    // (a) Ready: nothing runs, so there is nothing to pause.
    assert.equal((await page.textContent('[data-test="walk-state"]')).trim(), 'Ready');
    assert.equal(await count(page, '[data-test="walk-pause"]'), 0, 'no Pause on Ready: no clock runs');
    // The first tap starts the clock: Pause is there, a full-size target.
    await page.tap(main); await drawnAs(page, 'Booked in starts');
    const p = await page.locator('[data-test="walk-pause"]').boundingBox();
    assert.ok(p && p.height >= 44, `Pause is back once the clock runs (${p && p.height} px)`);
    for (const name of WALK_IN) {
      await page.clock.fastForward(30 * 1000); await page.tap(main); await drawnAs(page, `${name} done`);
      assert.equal(await count(page, '[data-test="walk-pause"]'), 1, `Pause during "${name}"`);
      await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'waiting');
    }
    await page.clock.fastForward(60 * 1000);
    assert.equal((await page.textContent(main)).trim(), 'Patient left department');
    assert.equal(await count(page, '[data-test="walk-other"]'), 1, '"+ Another step" is in the bar while the visit goes on');
    await page.tap(main); await drawnAs(page, 'Finish walk');
    // (a) and (b): the clock stands at the visit's end; Finish is the one thing left to do.
    assert.equal(await count(page, '[data-test="walk-pause"]'), 0, 'no Pause after the last step');
    assert.equal(await count(page, '[data-test="walk-bar"] [data-test="walk-other"]'), 0, 'no "+ Another step" in the bar after the last step');
    assert.equal(await count(page, '[data-test="walk-flash-change"], [data-test="walk-change"]'), 0, 'no "Change" after the last step');
    assert.deepEqual(await barActions(page), ['Finish walk'], 'the one action in the bar is Finish');
    assert.equal(await count(page, '[data-test="walk-undo"]'), 1, 'Undo stays for its 10 seconds');
    const m = await page.locator(main).boundingBox();
    assert.ok(m.y >= 0 && m.y + m.height <= height, 'Finish is on the screen');
    // Taking the last tap back: the visit goes on, and Pause and "+ Another step" are back.
    await page.tap('[data-test="walk-undo"]'); await drawnAs(page, 'Patient left department');
    assert.equal(await count(page, '[data-test="walk-pause"]'), 1, 'Pause is back after Undo');
    assert.equal(await count(page, '[data-test="walk-other"]'), 1, '"+ Another step" is back after Undo');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360x640, repeat walk: after the list\'s last step the bar has no Pause; the saved line keeps "Change" beside Finish', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z' });
  const FIRST = [['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor']];
  await page.waitForSelector('[data-test="walk-start"]');
  await page.tap('[data-test="walk-start"]'); await page.tap('[data-test="walk-before-ok"]'); await page.waitForSelector('[data-test="walk"]');
  for (const [name, role] of FIRST) {
    await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(60 * 1000); await page.tap(main); await page.waitForSelector('[data-test="walk-sheet"]');
    await page.tap(`[data-chip="name"]:text-is("${name}")`); await page.tap(`[data-chip="role"]:text-is("${role}")`);
    await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  }
  await page.tap('[data-test="walk-finish"]'); await page.tap('[data-test="walk-finish-yes"]');
  await page.waitForSelector('[data-test="walk-answer"]');
  await page.clock.setSystemTime(new Date('2026-11-19T14:30:00Z'));
  await page.locator('[data-test="walk-again"]').first().tap();
  await page.waitForSelector('[data-test="walk-before"]'); await page.tap('[data-test="walk-before-ok"]'); await state(page, 'waiting');
  for (const [i, [name]] of FIRST.entries()) {
    await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'waiting');
    if (i < FIRST.length - 1) {
      // While the list goes on, the saved line keeps its "Change".
      await page.waitForSelector('[data-test="walk-saved"]');
      assert.equal(await count(page, '[data-test="walk-change"]'), 1, `"Change" on the saved line after "${name}"`);
    }
  }
  await drawnAs(page, 'Finish walk');
  assert.equal(await count(page, '[data-test="walk-pause"]'), 0, 'no Pause after the last step');
  assert.equal(await count(page, '[data-test="walk-change"]'), 1, '"Change" stays: the step may not have been the list\'s last');
  assert.deepEqual(await barActions(page), ['Change', 'Finish walk'], 'Finish and the saved line\'s "Change", nothing else');
  assert.deepEqual(errors, []);
  await context.close();
});

// (c) A first open: the department is chosen, which also sets the role, and one message says so.
// On the Ready screen it sits clear of the hospital's name and the badge.
const box = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; }, sel);
const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  test(`${width}x${height}, first open: on the Ready screen the role message covers neither the hospital's name nor the "Synthetic data" badge`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process/walk', touch: width < 1000, department: null, clock: '2026-11-19T09:00:00' });
    const tap = (sel) => (width < 1000 ? page.tap(sel) : page.click(sel));
    await page.waitForSelector('#dept-sheet[open]');
    await tap('#dept-sheet [data-dept="emergency"]');
    await page.waitForSelector('[data-test="walk-before"]');
    await tap('[data-test="walk-before-ok"]'); await state(page, 'waiting');
    assert.equal((await page.textContent('[data-test="walk-state"]')).trim(), 'Ready');
    assert.match(await page.textContent('#toast.show'), /Role set to/, 'the role message is still showing');
    const [toast, badge, name] = [await box(page, '#toast'), await box(page, '#synthetic-badge'), await box(page, '.hospital-name')];
    assert.ok(badge && name, 'the badge and the hospital name are on the screen');
    assert.ok(!meets(toast, badge), `the message ${JSON.stringify(toast)} covers the badge ${JSON.stringify(badge)}`);
    assert.ok(!meets(toast, name), `the message ${JSON.stringify(toast)} covers the hospital name ${JSON.stringify(name)}`);
    // What a finger or an eye meets at the badge's middle is the badge.
    const top = await page.evaluate(() => { const b = document.querySelector('#synthetic-badge').getBoundingClientRect(); return document.querySelector('#synthetic-badge').contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); });
    assert.ok(top, 'nothing lies over the badge');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
