// Design gate, 4 Dec 2026 (ospeli/ospeli#181 point 3). Synthetic laboratory walks on a phone; the page's
// own clock is moved by the test. A reload on "Check the names" (or on the finish question) after Finish
// brings that screen back, with the clock standing at the Finish tap, never the walk running again.
// Undo still works after leaving the walk and coming back, and after a reload.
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

test('360x640: a reload on "Check the names" after Finish brings it back, not the walk running; Keep walking goes on from there (#181 point 3)', async () => {
  const { context, page, errors } = await begin(360, 640);
  await twoSteps(page);
  await page.clock.fastForward(20 * 1000);
  await page.tap('[data-test="walk-finish"]');
  await page.waitForSelector('[data-test="walk-check"]');
  // The phone locks and the tab is reloaded a minute later.
  await page.clock.fastForward(60 * 1000);
  await page.reload(); await page.waitForSelector('html[data-ready="true"]');
  await page.waitForSelector('[data-test="walk-check"], [data-test="walk"]');
  assert.equal(await page.locator('[data-test="walk-check"]').count(), 1, '"Check the names" is back after the reload');
  assert.equal(await page.locator('[data-test="walk-timer"]').count(), 0, 'no clock running');
  // "Keep walking": the walk goes on, as it does without a reload.
  await page.tap('[data-test="walk-check-back"]'); await state(page, 'waiting');
  // Finished from here, the map is made as usual.
  await page.tap('[data-test="walk-finish"]'); await page.waitForSelector('[data-test="walk-check"]');
  await page.tap('[data-test="walk-check-ok"]');
  await page.waitForSelector('[data-test="walk-again"]');
  assert.equal((await stored(page))[0].status, 'finished');
  // The next walk does not open on a finish question.
  await page.tap('[data-test="walk-again"]');
  await page.waitForSelector('[data-test="walk-before"]'); await page.tap('[data-test="walk-before-ok"]');
  await state(page, 'waiting');
  assert.equal(await page.locator('[data-test="walk-confirm"], [data-test="walk-check"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('360x640: on a repeat walk, a reload on the finish question brings it back with the clock standing at the Finish tap (#181 point 3)', async () => {
  const { context, page, errors } = await begin(360, 640);
  await twoSteps(page);
  await page.tap('[data-test="walk-finish"]'); await page.waitForSelector('[data-test="walk-check"]');
  await page.tap('[data-test="walk-check-ok"]');
  await page.waitForSelector('[data-test="walk-again"]');
  await page.tap('[data-test="walk-again"]');
  await page.waitForSelector('[data-test="walk-before"]'); await page.tap('[data-test="walk-before-ok"]');
  await state(page, 'waiting');
  await page.clock.fastForward(60 * 1000); await page.tap(main);
  await page.waitForFunction(() => document.querySelectorAll('[data-test="walk-list-row"][data-state="timed"]').length === 1);
  await page.clock.fastForward(45 * 1000);
  await page.tap('[data-test="walk-finish"]'); await page.waitForSelector('[data-test="walk-confirm"]');
  const atTap = await text(page, '[data-test="walk-timer"]');
  assert.equal(atTap, '0:45');
  await page.clock.fastForward(60 * 1000);
  await page.reload(); await page.waitForSelector('html[data-ready="true"]');
  await page.waitForSelector('[data-test="walk"]');
  assert.equal(await page.locator('[data-test="walk-confirm"]').count(), 1, 'the finish question is back after the reload');
  assert.equal(await text(page, '[data-test="walk-timer"]'), atTap, 'the clock stands at the Finish tap');
  await page.clock.fastForward(30 * 1000);
  assert.equal(await text(page, '[data-test="walk-timer"]'), atTap, 'and does not run on');
  assert.deepEqual(errors, []);
  await context.close();
});

test('360x640: Undo still works after leaving the walk and coming back, and after a reload (#181 point 3)', async () => {
  const { context, page, errors } = await begin(360, 640);
  await twoSteps(page);
  // A step starts by mistake; the person goes to another page and comes back a minute later.
  await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'step');
  await page.evaluate(() => { location.hash = '#/journey'; }); await route(page, '#/journey');
  await page.clock.fastForward(60 * 1000);
  await page.evaluate(() => { location.hash = '#/process/walk'; }); await state(page, 'step');
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 1, 'Undo is offered on coming back');
  await page.tap('[data-test="walk-undo"]'); await state(page, 'waiting');
  assert.equal((await stored(page))[0].current, null, 'the mistaken start is taken back');
  // The same after a reload.
  await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'step');
  await page.clock.runFor(11000);
  await page.reload(); await page.waitForSelector('html[data-ready="true"]');
  await state(page, 'step');
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 1, 'Undo is offered after a reload');
  await page.tap('[data-test="walk-undo"]'); await state(page, 'waiting');
  assert.deepEqual(errors, []);
  await context.close();
});
