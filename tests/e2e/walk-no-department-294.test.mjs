// ospeli/ospeli#294 (walk retest 4 Dec 2026): a walk with no department, or "Whole hospital", has no step
// list. Before you walk said "The clock starts when you tap", but the clock was already running at
// "Done. Start the walk": anyone who tapped Done before the patient arrived saved a first wait that never
// happened. The issue's "done when" allows either fix; this one makes the words say what happens (the
// clock starts at Done) and leaves the clock rule as it is: moving it changes about 30 tests' figures and
// every such walk's start to finish (docs/patches/2026-12-04-294-clock-at-first-tap.patch, for the Builder).
// And the department sheet has a visible way out ("Not now"), which does what a tap outside it does.
// The clock is the page's own, moved forward by the test. Synthetic walks only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
// The stored taps, read back through the core's own walk functions.
const walkNow = (page) => page.evaluate(async () => {
  const m = await import(new URL('core/walk.js', location.href).href);
  const w = (await window.ospeli.core.getMeta('process-walks')).walks.at(-1);
  return { steps: m.walkSteps(w), clockFrom: m.visitStartAt(w), startedAt: w.startedAt };
});

async function coldOpen() {
  const o = await openPage(env, { width: 390, height: 844, touch: true, department: null, clock: '2026-12-04T09:00:00' });
  await o.page.waitForSelector('#dept-sheet[open]');
  return o;
}

// The issue's own "done when": cold open, the sheet closed by a tap outside it, dock Walk, Done, 4 minutes
// before the first tap. The words under Done say the clock starts at Done, and that is what the clock does.
test('390x844 touch: no department, sheet closed by a tap outside, dock Walk: Before you walk says the clock starts at Done, and it does', async () => {
  const { context, page, errors } = await coldOpen();
  // A tap on the dimmed page above the sheet.
  const box = await page.locator('#dept-sheet').boundingBox();
  assert.ok(box.y > 30, `there is dimmed page above the sheet (${box.y})`);
  await page.touchscreen.tap(195, Math.floor(box.y / 2));
  await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
  assert.equal(await page.evaluate(() => document.documentElement.dataset.department || null), null, 'no department was chosen');
  await page.locator('[data-dock="walk"]').tap();
  await page.waitForSelector('[data-test="walk-before"]');
  await page.locator('[data-chip="title"]', { hasText: 'Clinic visit' }).tap();
  const foot = await text(page, '[data-test="walk-before-clock"]');
  assert.match(foot, /starts when you tap Start the walk/);
  assert.doesNotMatch(foot, /first tap on the next screen/);
  // The line is in sight with Done, without scrolling, at 390 by 844.
  const r = await page.locator('[data-test="walk-before-clock"]').boundingBox();
  assertFitsFirstScreen(r, 844, `the clock line is on the screen (${Math.round(r.y + r.height)})`);
  await page.locator('[data-test="walk-before-ok"]').tap();
  await page.waitForSelector('[data-test="walk"]');
  // True to the words: 4 minutes after Done the clock reads 4 minutes of waiting, and that is the first step's wait.
  await page.clock.fastForward(4 * 60 * 1000);
  assert.equal(await text(page, '[data-test="walk-state"]'), 'Waiting');
  assert.match(await text(page, '[data-test="walk-timer"]'), /^4:0\d$/);
  await page.tap(main); await drawnAs(page, 'Step done');
  await page.clock.fastForward(60 * 1000);
  await page.tap(main);
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  const w = await walkNow(page);
  assert.ok(w.steps[0].waitSec >= 240 && w.steps[0].waitSec < 250, `the first wait is the time from Done (${w.steps[0].waitSec} s)`);
  assert.equal(w.clockFrom, w.startedAt, 'the clock started at Done, as the words said');
  assert.deepEqual(errors, []);
  await context.close();
});

// The same through "Walk a visit now" beside "Whole hospital (managers)" (the other reviewer's way in);
// a department with a list keeps its own line, which was already true.
test('390x844 touch: "Whole hospital" says the clock starts at Done; Outpatients still says the first tap', async () => {
  const { context, page, errors } = await coldOpen();
  await page.locator('#dept-sheet [data-dept-walk="whole-hospital"]').tap();
  await page.waitForSelector('[data-test="walk-before"]');
  assert.match(await text(page, '[data-test="walk-before-clock"]'), /^The clock starts when you tap Start the walk/);
  const { context: c2, page: p2, errors: e2 } = await coldOpen();
  await p2.locator('#dept-sheet [data-dept-walk="outpatients"]').tap();
  await p2.waitForSelector('[data-test="walk-before"]');
  assert.match(await text(p2, '[data-test="walk-before-clock"]'), /^The clock starts with your first tap on the next screen\./);
  assert.deepEqual([...errors, ...e2], []);
  await context.close(); await c2.close();
});

// The sheet's own way out: a plain "Not now", 44 px or more, in sight without scrolling, doing what a tap outside does.
test('390x844 touch: the department sheet has a visible "Not now" that closes it, as a tap outside does', async () => {
  const { context, page, errors } = await coldOpen();
  const close = page.locator('#dept-sheet [data-test="dept-close"]');
  assert.equal(await close.count(), 1, 'the sheet has a close');
  assert.equal((await close.textContent()).trim(), 'Not now');
  const b = await close.boundingBox();
  assert.ok(b.height >= 44 && b.width >= 44, `a ${b.width}x${b.height} px target`);
  assert.ok(b.y >= 0, 'in sight without scrolling');
  assertFitsFirstScreen(b, 844, 'in sight without scrolling');
  assert.ok(parseFloat(await close.evaluate((e) => getComputedStyle(e).fontSize)) >= 15, 'words 15 px or more');
  await close.tap();
  await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
  assert.equal(await page.evaluate(() => document.documentElement.dataset.department || null), null, 'no department was chosen');
  // Later, from the chip at the top, the same way out.
  await page.locator('#dept-btn').tap();
  await page.waitForSelector('#dept-sheet[open]');
  await page.locator('#dept-sheet [data-test="dept-close"]').tap();
  await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
  assert.deepEqual(errors, []);
  await context.close();
});
