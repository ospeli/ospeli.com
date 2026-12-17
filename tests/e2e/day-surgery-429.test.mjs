// ospeli/ospeli#429 (design audit, 7 Dec 2026): day surgery and operating rooms.
//   1. A cold open offers the department; walk 1 of an 8-step day-case visit is tapped, never typed,
//      at about 2 taps a step, at 360 and 390 px.
//   2. Naming a step of one's own: the role is optional on Save (no refusal), a step with no role says
//      "Add role" and never shows "Not set" in a field, and a step left unnamed by the main button says
//      so in one line with a way to name it.
// Synthetic walks only; the clock is the page's own, moved forward by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, assertPinnedOnScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.OSPELI_SHOTS;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const main = '[data-test="walk-main"]';
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const STEPS = ['Arrived at reception', 'Admission checks', 'Waiting in the day-ward lounge', 'Walked to the operating room',
  'In the operating room', 'Recovery', 'Back on the day ward', 'Went home'];
const ROLES = ['Reception', 'Day-ward nurse', 'Transport assistant', 'Operating-room team', 'Recovery nurse', 'Patient'];
const MOMENT = { 'Arrived at reception': 'Patient arrived', 'Waiting in the day-ward lounge': 'Patient in the lounge', 'Went home': 'Patient went home' };

for (const width of [360, 390]) {
  test(`${width}x740: a cold open offers day surgery, and walk 1 of a day-case visit is 8 steps in 17 taps, nothing typed`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 740, touch: true, department: null, clock: '2026-12-07T08:00:00' });
    let taps = 0; let typed = 0;
    const tap = async (sel) => { await page.tap(sel); taps += 1; };
    await page.evaluate(() => document.addEventListener('input', () => { window.__typed = (window.__typed || 0) + 1; }, true));
    assert.equal(await page.locator('#dept-sheet[open]').count(), 1);
    const opt = page.locator('#dept-sheet [data-dept="day-surgery"]');
    assert.equal(await text(page, '#dept-sheet [data-dept="day-surgery"] .dept-opt-name'), 'Day surgery and operating rooms');
    assert.equal(await text(page, '#dept-sheet [data-dept="day-surgery"] .dept-opt-hint'), 'Day-case visits, from arrival to home');
    await opt.scrollIntoViewIfNeeded();
    const b = await opt.boundingBox();
    assert.ok(b.height >= 44 && b.x >= 0 && b.x + b.width <= width, `a whole ${Math.round(b.width)}x${Math.round(b.height)} px target`);
    assert.ok(parseFloat(await opt.locator('.dept-opt-name').evaluate((e) => getComputedStyle(e).fontSize)) >= 15);
    assert.ok(await noSideways(page) <= 0);
    if (width === 360) await shot(page, '429-department-sheet-360');
    await tap('#dept-sheet [data-dept-walk="day-surgery"]');
    await page.waitForSelector('[data-test="walk-before"]');
    await page.waitForFunction(() => document.documentElement.dataset.department === 'day-surgery');
    await tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    assert.deepEqual(await page.locator('[data-test="walk-list-row"] .wl-what b').allTextContents(), STEPS);
    assert.equal(await text(page, '[data-test="walk-ready-line"]'), 'Tap when the patient arrives.');
    for (const [i, name] of STEPS.entries()) {
      await page.clock.fastForward(90 * 1000);
      if (MOMENT[name]) {
        assert.equal(await text(page, main), MOMENT[name]);
        await tap(main);
        await drawnAs(page, i === STEPS.length - 1 ? 'Finish walk' : `${STEPS[i + 1]} starts`);
      } else {
        assert.equal(await text(page, main), `${name} starts`);
        await tap(main); await drawnAs(page, `${name} done`);
        await page.clock.fastForward(240 * 1000);
        await tap(main); await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
      }
      assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 0, `${name}: no naming sheet`);
      const m = await page.locator(main).boundingBox();
      assert.ok(m.height >= 44, `${name}: the main button is on the screen`);
      await assertPinnedOnScreen(page.locator(main), `${name}: the main button, pinned in the walk bar`);
      assert.ok(await page.locator(main).evaluate((e) => e.scrollWidth <= Math.ceil(e.getBoundingClientRect().width)), `${name}: its words fit`);
      assert.ok(await noSideways(page) <= 0);
    }
    assert.equal(taps, 2 + 13, 'two to start, then 3 moments of one tap and 5 steps of two');
    await tap(main);
    await page.waitForSelector('[data-test="walk-check"]');
    await tap('[data-test="walk-check-ok"]');
    await page.waitForFunction(() => /^#\/process\/map-/.test(location.hash));
    typed = await page.evaluate(() => window.__typed || 0);
    assert.equal(taps, 17, 'cold open to the Result of walk 1: 17 taps');
    assert.equal(typed, 0, 'nothing typed');
    const [w] = await stored(page);
    assert.deepEqual(w.steps.map((s) => s.name), STEPS);
    assert.deepEqual(w.steps.filter((s) => !s.moment).map((s) => s.role), ['Day-ward nurse', 'Transport assistant', 'Operating-room team', 'Recovery nurse', 'Day-ward nurse']);
    await page.waitForFunction(() => /Longest wait|start to finish/i.test(document.querySelector('main')?.textContent || ''));
    const result = await text(page, 'main');
    assert.doesNotMatch(result, /Not set/);
    for (const n of STEPS) assert.ok(result.includes(n), `the Result names ${n}`);
    if (width === 360) { await page.evaluate(() => window.scrollTo(0, 0)); await shot(page, '429-result-360'); }
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360x740, day surgery: a step of one\'s own is saved with a name and no role, says "Add role", never "Not set"; the main button leaves no silent unnamed step', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 740, touch: true, department: 'day-surgery', path: '#/process/walk', clock: '2026-12-07T08:00:00' });
  await page.waitForSelector('[data-test="walk-before"]');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  await page.tap(main); await drawnAs(page, 'Admission checks starts');
  // A step not on the list: "+ Another step", then "Step done". The naming sheet offers the department's roles.
  const own = async () => {
    await page.clock.fastForward(60000);
    await page.tap('[data-test="walk-other"]'); await page.waitForSelector('[data-test="walk"][data-state="step"]');
    if (await page.locator('[data-test="walk-extra-later"]').count()) await page.tap('[data-test="walk-extra-later"]');
    await page.clock.fastForward(60000);
    await page.tap(main); await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    await page.waitForSelector('[data-test="walk-sheet"]');
  };
  await own();
  assert.deepEqual(await page.locator('[data-test="walk-row-role"] [data-chip="role"]').allTextContents(), ROLES);
  await shot(page, '429-naming-sheet-360');
  // 2 taps and 1 typed word: "+ Add your own", the word, Save. No role, and no refusal.
  await page.tap('[data-test="walk-own"]');
  await page.locator('#wk-name').pressSequentially('Gowned');
  assert.equal(await page.inputValue('#wk-role'), '');
  assert.equal(await page.getAttribute('#wk-role', 'placeholder'), 'Optional: say which role');
  await page.tap('[data-test="walk-save"]');
  await page.waitForSelector('[data-test="walk-flash"]');
  assert.equal(await page.locator('[data-test="walk-error"]').count(), 0, 'Save is not refused for want of a role');
  let st = (await stored(page))[0].steps.at(-1);
  assert.deepEqual([st.name, st.role ?? null, st.typed], ['Gowned', null, true]);
  assert.equal(await text(page, '[data-test="walk-flash"]'), 'Step 2 saved as GownedAdd role');
  assert.doesNotMatch(await text(page, '[data-test="walk"]'), /Not set|Not s…/);
  // "Add role" opens the sheet: the name kept, the role field empty with its plain placeholder; one role tap saves.
  await page.tap('[data-test="walk-flash-change"]');
  await page.waitForSelector('[data-test="walk-sheet"]');
  await page.tap('[data-test="walk-more"]');
  assert.equal(await page.inputValue('#wk-role'), '', 'never "Not set" in the field');
  await page.tap('[data-chip="role"]:text-is("Day-ward nurse")');
  await page.waitForSelector('[data-test="walk-flash"]');
  st = (await stored(page))[0].steps.at(-1);
  assert.deepEqual([st.name, st.role], ['Gowned', 'Day-ward nurse']);
  // Another step of one's own; the sheet is left open and the main button is tapped: the step is not
  // silently unnamed. One line says it has no name yet, with "Name it" (the "Name it later" pattern).
  await own();
  await page.clock.fastForward(30000);
  await page.tap(main); await page.waitForSelector('[data-test="walk"][data-state="step"]');
  assert.equal(await text(page, '[data-test="walk-flash"]'), 'Step 3 saved as no name yetName it');
  await page.tap('[data-test="walk-flash-change"]');
  await page.waitForSelector('[data-test="walk-sheet"]');
  await page.tap('[data-test="walk-own"]');
  await page.locator('#wk-name').pressSequentially('Changed bay');
  await page.tap('[data-test="walk-save"]');
  await page.waitForSelector('[data-test="walk-flash"]');
  st = (await stored(page))[0].steps[2];
  assert.deepEqual([st.name, st.role ?? null], ['Changed bay', null]);
  assert.doesNotMatch(await text(page, '[data-test="walk"]'), /Not set/);
  assert.deepEqual(errors, []);
  await context.close();
});
