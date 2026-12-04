// Design gate, 4 Dec 2026 (ospeli/ospeli#201 items 2 and 3). Synthetic laboratory walks on a phone, one
// thumb; the page's own clock is moved by the test. Layout: the Adoption lead's, on #201 (4 Dec).
//   Item 2: "Finish walk" is not in the row with Pause and Undo. It sits in the top row of the pinned
//     bar, 60 px or more from both, on the screen in every state (first walk and repeat walk).
//   Item 3: the way out of the walk is at the bottom of the screen (the same top row of the bar,
//     "‹ Other pages"): it opens Journey with the walk still timing, so any module is 2 taps away.
//     The top "Hide walk (keeps timing)" is gone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const state = (page, s) => page.waitForSelector(`[data-test="walk"][data-state="${s}"]`);
const route = (page, r) => page.waitForFunction((x) => document.documentElement.dataset.route === x, r);
const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();

async function begin(width, height) {
  const o = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'laboratory', clock: '2026-11-19T09:00:00' });
  await o.page.waitForSelector('[data-test="walk-before"]');
  await o.page.tap('[data-test="walk-before-ok"]');
  await o.page.waitForSelector('[data-test="walk"]');
  return o;
}
// "Sample taken" is a moment; "Labelled" is timed. The main button names each.
async function twoSteps(page) {
  await page.clock.fastForward(60 * 1000); await page.tap(main);
  await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Labelled starts');
  await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'step');
  await page.clock.fastForward(90 * 1000); await page.tap(main); await state(page, 'waiting');
  await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Sent starts');
}

// Where Finish, Pause, Undo and the way out are, and how tall the bar is.
const layout = (page) => page.evaluate(() => {
  const box = (e) => { if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, h: b.height, w: b.width }; };
  const bar = document.querySelector('[data-test="walk-bar"]');
  const fin = bar.querySelector('[data-test="walk-finish"]');
  return { vh: innerHeight, vw: innerWidth, bar: box(bar), finish: box(fin), finishDisabled: fin ? fin.disabled : null,
    finishes: document.querySelectorAll('[data-test="walk-finish"]').length, finishInSide: !!document.querySelector('.walk-side [data-test="walk-finish"]'),
    pause: box(bar.querySelector('[data-test="walk-pause"]')), undo: box(bar.querySelector('[data-test="walk-undo"]')),
    leave: box(bar.querySelector('[data-test="walk-leave"]')), leaveText: bar.querySelector('[data-test="walk-leave"]')?.textContent.trim() || null,
    hideTop: [...document.querySelectorAll('[data-test="walk"] a, [data-test="walk"] button')].some((e) => /Hide walk/.test(e.textContent)) };
});
const apart = (a, b) => (a.bottom <= b.top ? b.top - a.bottom : a.top >= b.bottom ? a.top - b.bottom : -1);
function checkBar(l, when, { finish = true } = {}) {
  assert.equal(l.hideTop, false, `${when}: no "Hide walk" at the top of the walk`);
  assert.ok(l.leave, `${when}: the way out is in the pinned bar`);
  assert.equal(l.leaveText, '‹ Other pages', `${when}: the way out says where it goes`);
  assert.ok(l.leave.h >= 44 && l.leave.top >= l.vh / 2 && l.leave.bottom <= l.vh, `${when}: the way out is a 44 px target in the bottom half of the screen (${Math.round(l.leave.top)} to ${Math.round(l.leave.bottom)}, ${Math.round(l.leave.h)} px)`);
  assert.equal(l.finishInSide, false, `${when}: Finish is not in the row with Pause and Undo`);
  if (finish) {
    assert.ok(l.finish, `${when}: Finish is in the pinned bar`);
    assert.equal(l.finishes, 1, `${when}: one Finish button`);
    assert.ok(l.finish.h >= 44 && l.finish.top >= 0 && l.finish.bottom <= l.vh, `${when}: Finish is a 44 px target on the screen`);
    for (const [k, b] of [['Pause', l.pause], ['Undo', l.undo]]) if (b) assert.ok(apart(l.finish, b) >= 60, `${when}: Finish is 60 px or more from ${k} (${Math.round(apart(l.finish, b))} px)`);
  }
  if (l.vh <= 640) assert.ok(l.bar.h <= 300, `${when}: the bar is ${Math.round(l.bar.h)} px high (limit 300)`);
}

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}: Finish walk sits above the clock, away from Pause and Undo, and "‹ Other pages" at the bottom leaves the walk timing, with a module 2 taps away (#201 items 2 and 3)`, async () => {
    const { context, page, errors } = await begin(width, height);
    checkBar(await layout(page), 'ready', { finish: false });
    await twoSteps(page);
    let l = await layout(page);
    checkBar(l, 'waiting, Undo offered');
    assert.ok(l.undo, 'Undo is offered after the tap');
    assert.equal(l.finishDisabled, false, 'Finish can be tapped while waiting');
    // A step running: Finish is still in its place, and says by being greyed that the step ends first.
    await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'step');
    l = await layout(page);
    checkBar(l, 'step running');
    assert.equal(l.finishDisabled, true, 'no Finish while a step runs');
    await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'waiting');
    await page.clock.runFor(11000);
    checkBar(await layout(page), 'waiting, Undo gone');
    // Out of the walk from the bottom: Journey, with the walk still timing; then a module.
    let taps = 0;
    await page.tap('[data-test="walk-leave"]'); taps += 1;
    await route(page, '#/journey');
    assert.match(await text(page, '#toast'), /Walk still timing\./);
    assert.equal((await stored(page))[0].status, 'walking', 'the walk keeps timing');
    await page.locator('#main .journey a[data-module="diagnostics"]').first().tap(); taps += 1;
    await route(page, '#/diagnostics');
    assert.equal(taps, 2, 'a module is 2 taps from the live walk');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360x640: on a repeat walk, Finish is in the bar on the first screen, 60 px from Pause and Undo (#201 item 2, Adoption lead 4 Dec)', async () => {
  const { context, page, errors } = await begin(360, 640);
  await twoSteps(page);
  await page.tap('[data-test="walk-finish"]');
  await page.waitForSelector('[data-test="walk-check"]');
  await page.tap('[data-test="walk-check-ok"]');
  await page.waitForSelector('[data-test="walk-again"]');
  await page.tap('[data-test="walk-again"]');
  await page.waitForSelector('[data-test="walk-before"]'); await page.tap('[data-test="walk-before-ok"]');
  await state(page, 'waiting');
  await page.clock.fastForward(60 * 1000); await page.tap(main);
  await page.waitForFunction(() => document.querySelectorAll('[data-test="walk"] [data-test="walk-list-row"][data-state="timed"]').length === 1);
  await page.evaluate(() => window.scrollTo(0, 0));
  checkBar(await layout(page), 'repeat walk, waiting');
  assert.deepEqual(errors, []);
  await context.close();
});

