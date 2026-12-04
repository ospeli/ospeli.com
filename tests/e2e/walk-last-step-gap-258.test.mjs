// ospeli/ospeli#258 (design audit 4 Dec 2026, problem 1): Laboratory, first walk, "Routine sample from a
// clinic". The person walks the list from its rows but leaves out "Prepared" (they tap "Analysed" on the
// list: any order is allowed) and ends on "Result released". After it the big button reads "Finish walk"
// and the walk says that was the last step, as a repeat walk does; it never offers "Step starts" for a
// step that does not exist, and one line says which list step was not tapped. Synthetic walk; the
// page's own clock is moved by the test. OSPELI_SHOTS=<dir> saves screenshots.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const row = (n) => `[data-test="walk-list-row"][data-n="${n}"]`;
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png` }); };
const stateOf = (page, n) => page.getAttribute(row(n), 'data-state');
const waitState = (page, n, states) => page.waitForFunction(([sel, s]) => s.includes(document.querySelector(sel)?.dataset.state), [row(n), states]);

// Tap a list row when its step starts; a timed step's row is tapped again when it ends.
async function rowStep(page, tap, n) {
  await page.clock.fastForward(30 * 1000);
  await tap(row(n));
  await waitState(page, n, ['running', 'timed']);
  if (await stateOf(page, n) === 'running') {
    await page.clock.fastForward(45 * 1000);
    await tap(row(n));
    await waitState(page, n, ['timed']);
  }
}

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  test(`${width}x${height}, laboratory, first walk: "Prepared" left out, after "Result released" the big button is "Finish walk", never "Step starts"`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'laboratory', clock: '2026-12-04T09:00:00' });
    await page.waitForSelector('[data-test="walk-before"]');
    await page.tap('[data-chip="title"]:has-text("Routine sample from a clinic")');
    await page.tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    const tap = async (sel) => { await page.locator(sel).scrollIntoViewIfNeeded(); await page.tap(sel); };
    const names = await page.locator('[data-test="walk-list-row"] .wl-what b').allTextContents();
    const prepared = names.indexOf('Prepared') + 1;
    assert.ok(prepared > 1 && prepared < names.length, 'set up: "Prepared" is a middle step');
    for (let n = 1; n <= names.length; n++) if (n !== prepared) await rowStep(page, tap, n);
    assert.equal(await stateOf(page, names.length), 'timed', 'set up: "Result released" was tapped');
    assert.notEqual(await stateOf(page, prepared), 'timed', 'set up: "Prepared" was not');
    await page.waitForSelector('[data-test="walk-all-done"]', { timeout: 3000 }).catch(() => {});
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `lab-after-last-${width}`);

    const big = await text(page, main);
    assert.doesNotMatch(big, /starts$/, `the big button never offers a step that does not exist (it read "${big}")`);
    assert.equal(big, 'Finish walk');
    assert.equal(await page.getAttribute(main, 'data-cmd'), 'ospeli_walks_finish');
    assert.match(await text(page, '[data-test="walk-all-done"]'), /^That was the last step\./);
    assert.match(await text(page, '[data-test="walk-not-tapped"]'), /“Prepared” was not tapped/, 'one line says which list step was left out');
    assert.equal(await page.locator('[data-test="walk-finish"]').count(), 0, 'no second Finish beside Pause');
    assert.equal(await page.locator('[data-test="walk-wait-note"]').count(), 0, 'nothing is waiting: no "Note the time"');
    const h = await page.locator(main).boundingBox();
    assert.ok(h.height >= 44, 'the big button is 44 px or more');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');

    // It did happen after all: its row still times it, and the walk is over again after it.
    await rowStep(page, tap, prepared);
    await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Finish walk');
    assert.equal(await page.locator('[data-test="walk-not-tapped"]').count(), 0, 'every list step is tapped: the line is gone');

    // Finish asks first, then makes the map.
    await tap(main);
    await page.waitForSelector('[data-test="walk-confirm"], [data-test="walk-check"]');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
