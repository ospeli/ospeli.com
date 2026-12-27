// ospeli/ospeli#219 on a repeat walk (#467 follow-on): when a list step ended, the line that says what it was saved
// as stayed up for the whole wait, and "Mark a moment" is never offered beside a sheet, so a repeat walk could not
// mark a moment at all after a list step. It is now offered as on a first walk, and tapping it opens the reasons
// with every one of them, the bar and the main button on the screen. Synthetic walks only; the page's clock is
// pinned and moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, placesOf, inViewWhy, pinnedOnScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const note = '[data-test="walk-wait-note"]';
const state = (page, s) => page.waitForSelector(`[data-test="walk"][data-state="${s}"]`);

async function nameIt(page, name, role) {
  await page.waitForSelector('[data-test="walk-sheet"]');
  await page.tap(`[data-chip="name"]:text-is("${name}")`); await page.tap(`[data-chip="role"]:text-is("${role}")`);
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
}

// Walk 1 (wards, no list): three steps named from the chips, then Finish. The map then has a saved list.
const FIRST = [['Checked in at reception', 'Reception', 120, 180], ['Seen by a nurse', 'Nurse', 600, 240], ['Seen by a doctor', 'Doctor', 1500, 540]];
async function firstWalk(page) {
  await page.waitForSelector('[data-test="walk-start"]');
  await page.tap('[data-test="walk-start"]'); await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  for (const [name, role, wait, work] of FIRST) {
    await page.clock.fastForward(wait * 1000);
    await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(work * 1000);
    await page.tap(main); await nameIt(page, name, role);
  }
  await page.tap('[data-test="walk-finish"]'); await page.tap('[data-test="walk-finish-yes"]');
  await page.waitForSelector('[data-test="walk-answer"]');
}

const look = (page) => page.evaluate(() => {
  const bar = document.querySelector('[data-test="walk-bar"]');
  const r = (e) => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; };
  return {
    main: r(bar.querySelector('[data-test="walk-main"]')), bar: { ...r(bar), cut: bar.scrollHeight - bar.clientHeight },
    parts: [...bar.children].map((e) => `${e.dataset.test || String(e.className).split(' ')[0]} ${Math.round(e.getBoundingClientRect().height)}`).join(', '),
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});

for (const [width, height] of [[360, 640], [360, 740], [390, 844]]) {
  test(`${width}x${height}, repeat walk: in the wait after a list step "Mark a moment" is offered, as on a first walk, and its reasons are all on the screen`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process', touch: true, department: 'wards', locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-05T09:00:00Z' });
    await firstWalk(page);
    // Walk 2 on the same map: the saved list's steps, nothing to name.
    await page.clock.setSystemTime(new Date('2026-12-07T14:30:00Z'));
    await page.locator('[data-test="walk-again"]').first().tap();
    await page.tap('[data-test="walk-before-ok"]'); await state(page, 'waiting');
    await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'waiting');
    await page.waitForSelector('[data-test="walk-saved"]');
    assert.match(await page.textContent('[data-test="walk-saved"]'), /^Step 1 saved as Checked in at reception/, 'what was saved is said, as before');
    // The wait after step 1: "Mark a moment" is offered beside the clock, as on a first walk.
    await page.clock.fastForward(40 * 1000);
    const was = await look(page);
    assert.equal(await page.locator(note).count(), 1, `"Mark a moment" is offered during the wait (${was.parts})`);
    await page.locator(note).tap();
    await page.waitForSelector('[data-test="walk-reason"][data-of="open"]', { timeout: 5000 }).catch(() => null);
    const l = await look(page);
    const said = `(bar ${JSON.stringify(l.bar)}; ${l.parts})`;
    assert.equal(await page.locator('[data-test="walk-reason"][data-of="open"]').count(), 1, `the reasons open ${said}`);
    assert.equal(await page.locator('[data-test="walk-reason"] [data-reason]').count(), 7, 'seven reasons');
    assert.equal(await page.locator('[data-test="walk-reason"] [data-test="walk-reason-skip"]').count(), 1, '"Not now" is among them');
    for (const c of await placesOf(page.locator('[data-test="walk-reason"] button'))) assert.equal(inViewWhy(c), '', `"${c.what}" is wholly on the screen ${said}`);
    assert.ok(l.bar.top >= 0 && l.bar.cut <= 1, `the bar is wholly on the screen ${said}`);
    assert.equal(await pinnedOnScreen(page.locator(main)), '', `the main button is pinned on the screen ${said}`);
    assert.equal(l.main.bottom, was.main.bottom, `the main button keeps its place ${said}`);
    assert.ok(l.sideways <= 0, 'no sideways scroll');
    assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting', 'the wait is still the wait');
    assert.match(await page.textContent('[data-test="walk-wait-noted"]'), /^1/, 'one moment marked, beside the clock');
    // "Not now": nothing is kept and the saved line of step 1 is back.
    await page.tap('[data-test="walk-reason-skip"]');
    await page.waitForSelector('[data-test="walk-saved"]');
    assert.equal(await page.locator('[data-test="walk-reason"]').count(), 0, 'the reasons close');
    assert.match(await page.textContent('[data-test="walk-saved"]'), /^Step 1 saved as Checked in at reception/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
