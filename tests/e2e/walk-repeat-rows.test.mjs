// Repeat walk: the saved step list as rows (ospeli/ospeli#201 item 1, #181 point 3; Builder, 30 Nov 2026).
// Walk 2 of a three-step list at 360 by 640, one thumb, nothing typed:
//   - the saved list is on the screen as rows, under "Your saved steps";
//   - a list step marked "did not happen" says so on its row and can still be started;
//   - the saved line numbers a step by its place on the list (the audit saw "Step 4 saved as X-ray"
//     for list step 5 after a skipped step);
//   - a step done a second time: its row asks first, then both times are kept;
//   - a step that is not on the list is started from "+ Another step" while a list step is still next.
// Synthetic times only; the page's clock is moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const state = (page, s) => page.waitForSelector(`[data-test="walk"][data-state="${s}"]`);
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const row = (n) => `[data-test="walk-list-row"][data-n="${n}"]`;
const main = '[data-test="walk-main"]';
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);

const FIRST = [['Checked in at reception', 'Reception', 120, 180], ['Seen by a nurse', 'Nurse', 600, 240], ['Seen by a doctor', 'Doctor', 1500, 540]];
async function firstWalk(page) {
  await page.waitForSelector('[data-test="walk-start"]');
  await page.tap('[data-test="walk-start"]'); await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  for (const [name, role, wait, work] of FIRST) {
    await page.clock.fastForward(wait * 1000);
    await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(work * 1000);
    await page.tap(main); await page.waitForSelector('[data-test="walk-sheet"]');
    await page.tap(`[data-chip="name"]:text-is("${name}")`); await page.tap(`[data-chip="role"]:text-is("${role}")`);
    await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  }
  await page.tap('[data-test="walk-finish"]'); await page.tap('[data-test="walk-finish-yes"]');
  await page.waitForSelector('[data-test="walk-answer"]');
}

test('first-time user at 360 by 640: a second walk with a step that did not happen, a step done twice and a step not on the list, in 17 taps and nothing typed', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z' });
  await firstWalk(page);
  await page.clock.setSystemTime(new Date('2026-11-19T14:30:00Z'));
  let taps = 0;
  const tap = async (sel) => { await page.locator(sel).first().tap(); taps += 1; };
  await tap('[data-test="walk-again"]');
  await page.waitForSelector('[data-test="walk-before"]');
  await tap('[data-test="walk-before-ok"]');
  await state(page, 'waiting');

  // The saved list is on the screen as rows; the first is offered next; one more row is for a step not on the list.
  assert.equal(await text(page, '#wk-list-h'), 'Your saved steps');
  assert.deepEqual(await page.locator('[data-test="walk-list-row"] .wl-what b').allTextContents(), FIRST.map((x) => x[0]));
  assert.equal(await page.getAttribute(row(1), 'data-state'), 'next');
  assert.match(await text(page, '[data-test="walk-list-other"]'), /Another step/);
  const fit = async (when) => {
    const l = await page.evaluate(() => {
      const walk = document.querySelector('[data-test="walk"]');
      const px = (e) => parseFloat(getComputedStyle(e).fontSize);
      const m = document.querySelector('[data-test="walk-main"]').getBoundingClientRect();
      return { targets: [...walk.querySelectorAll('button:not([disabled]), a')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height)),
        smallest: Math.min(...[...walk.querySelectorAll('h1, h2, p, span, b, button')].filter((e) => e.textContent.trim() && e.offsetParent).map(px)),
        mainOn: m.top >= 0 && m.bottom <= window.innerHeight, bar: Math.round(document.querySelector('[data-test="walk-bar"]').getBoundingClientRect().height),
        inputs: [...walk.querySelectorAll('input, select, textarea')].filter((e) => e.offsetParent).length };
    });
    assert.ok(l.targets.every((x) => x >= 44), `${when}: every control is 44 px high or more (${l.targets})`);
    assert.ok(l.smallest >= 15, `${when}: smallest text ${l.smallest}px`);
    assert.ok(l.mainOn, `${when}: the main button is on the screen`);
    assert.ok(l.bar <= 300, `${when}: the bar is ${l.bar}px high (limit 300)`);
    assert.equal(l.inputs, 0, `${when}: nothing to type`);
    assert.ok(await noSideways(page) <= 0, `${when}: no sideways scroll`);
  };
  await fit('start');

  // Step 1 with the main button: two taps. Its row then says what the taps gave.
  await page.clock.fastForward(60 * 1000); await tap(main); await state(page, 'step');
  assert.equal(await page.getAttribute(row(1), 'data-state'), 'running');
  assert.equal(await page.locator(row(2)).isDisabled(), true, 'while a step runs, no other row can start a second one');
  await page.clock.fastForward(240 * 1000); await tap(main); await state(page, 'waiting');
  assert.match(await text(page, '[data-test="walk-saved"]'), /^Step 1 saved as Checked in at reception · 4 min/);
  assert.match(await text(page, row(1)), /Reception · waited 1 min · 4 min hands-on/);
  assert.match(await text(page, '[data-test="walk-saved"]'), /· 4 min/, 'the row and the saved line give the same time');
  await fit('step 1 saved');

  // Step 2 did not happen on this visit: one tap, and its row says so in words.
  await page.clock.fastForward(30 * 1000); await tap('[data-test="walk-skip"]');
  await page.waitForSelector(`${row(2)}[data-state="did-not-happen"]`);
  assert.match(await text(page, row(2)), /Seen by a nurse.*Did not happen/);
  assert.equal(await page.getAttribute(row(3), 'data-state'), 'next');

  // Step 3: the saved line carries the list's number, 3, although it is the second step timed.
  await page.clock.fastForward(600 * 1000); await tap(main); await state(page, 'step');
  await page.clock.fastForward(300 * 1000); await tap(main); await state(page, 'waiting');
  assert.match(await text(page, '[data-test="walk-saved"]'), /^Step 3 saved as Seen by a doctor · 5 min/);
  await fit('step 3 saved');

  // The reception desk is visited a second time: its row asks first, then both times are kept.
  await page.clock.fastForward(120 * 1000); await tap(row(1));
  assert.match(await text(page, '[data-test="walk-again-ask"]'), /Time “Checked in at reception” again\? It is already timed\. Both times are kept\./);
  await tap('[data-test="walk-again-yes"]'); await state(page, 'step');
  await page.clock.fastForward(60 * 1000); await tap(main); await state(page, 'waiting');
  assert.match(await text(page, '[data-test="walk-saved"]'), /^Step 1 saved as Checked in at reception · done again · 1 min/);
  assert.match(await text(page, row(1)), /done 2 times/);

  // The step that did not happen is started after all from its row: the mark goes.
  await page.clock.fastForward(60 * 1000); await tap(row(2)); await state(page, 'step');
  assert.equal(await page.getAttribute(row(2), 'data-state'), 'running');
  await page.clock.fastForward(120 * 1000); await tap(main); await state(page, 'waiting');
  assert.equal(await page.getAttribute(row(2), 'data-state'), 'timed');
  assert.match(await text(page, '[data-test="walk-saved"]'), /^Step 2 saved as Seen by a nurse · 2 min/);

  // Something that is not on the list: "+ Another step". It is named after, or later on the map.
  // Its time is checked to the second (2 min 30 s), so the page's clock stands still from here to
  // the tap that ends it: real time spent between the two taps (a busy machine) is not added to the
  // step (#133: it read "2 min 31 s" with the unit suite running beside it). Taps and redraws do not
  // need the clock to run; only fastForward moves it.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await page.clock.fastForward(90 * 1000); await tap('[data-test="walk-list-other"]'); await state(page, 'step');
  assert.equal(await text(page, '[data-test="walk-other-now"]'), 'Timing now');
  assert.match(await text(page, '[data-test="walk-next"]'), /A step not on the list/);
  await page.clock.fastForward(150 * 1000); await tap(main);
  await page.waitForSelector('[data-test="walk-sheet"]');
  await page.clock.resume();
  await tap('[data-test="walk-later"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  assert.equal(await page.locator('[data-test="walk-list-own"]').count(), 1, 'the step of one\'s own is in the list, so nothing tapped seems lost');
  assert.match(await text(page, '[data-test="walk-list-own"]'), /Step 5, no name yet.*Your own step · 2 min 30 s/);

  // The list is used up, so the main button is "Finish walk" (2 Dec 2026, #199: also when the last list step was a timed step).
  assert.equal((await page.textContent('[data-test="walk-main"]')).trim(), 'Finish walk');
  await tap('[data-test="walk-main"]'); await tap('[data-test="walk-finish-yes"]');
  await page.waitForSelector('[data-test="walk-answer"]');
  assert.equal(taps, 17, 'walk 2 with its three exceptions took 17 taps');

  // What was stored: five steps, by list place 1, 3, 1 (again), 2, and one not on the list; nothing marked "did not happen".
  const walks = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
  const w2 = walks[walks.length - 1];
  assert.deepEqual(w2.steps.map((s) => s.planIndex ?? null), [0, 2, 0, 1, null]);
  assert.equal(w2.steps[2].again, true);
  assert.deepEqual(w2.skipped, []);
  assert.deepEqual(errors, []);
  await context.close();
});
