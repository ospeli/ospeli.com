// Design gate, 7 Dec 2026 (ospeli/ospeli#181 point 3, the parts the 7 Dec audit still failed; #201 item 2).
// Synthetic laboratory walks on a phone, one thumb; the page's own clock is moved by the test.
//   - Words typed or a role chosen in an open naming sheet, not yet saved, are back in the same sheet after
//     a reload (a phone that locked), marked "not saved yet". Nothing is written to the walk until the person
//     saves, and no time on the walk changes.
//   - "Undo tap" is offered after a reload and stays until the next tap (25 Dec 2026, 30 reviews; it left after a minute).
//   - A step that is not on the list starts in one tap from the bar, with no scroll (Domain lead, 8 Dec).
//   - "Finish walk" while a step runs finishes nothing and says why (Adoption lead and marketer, 8 Dec).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, placesOf, inViewWhy } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const KEPT = 'We kept what you typed. It is not saved yet.';
const state = (page, s) => page.waitForSelector(`[data-test="walk"][data-state="${s}"]`);
const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const draft = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('ospeli-walk-draft') || 'null'));
const reload = async (page) => { await page.reload(); await page.waitForSelector('html[data-ready="true"]'); await page.waitForSelector('[data-test="walk"]'); };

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
// On the screen, whole, with nothing over it, 44 px or more, without scrolling.
const inSight = async (page, sel) => {
  const [p] = await placesOf(page.locator(sel)); if (!p) return 'not there';
  if (inViewWhy(p)) return `off the screen: ${inViewWhy(p)}`;
  return page.evaluate((s) => {
  const e = document.querySelector(s);
  const b = e.getBoundingClientRect();
  if (b.height < 44 || b.width < 44) return `small (${Math.round(b.width)}x${Math.round(b.height)})`;
  if (!e.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2))) return 'something lies over it';
  return null;
  }, sel);
};

test('360x640: an extra step starts in one tap with no scroll; its typed name and chosen role come back after a reload, not saved, with the same start time; Undo stays a minute (#181 point 3)', async () => {
  const { context, page, errors } = await begin(360, 640);
  await twoSteps(page);
  await page.clock.fastForward(45 * 1000);
  // One tap, no scroll: the bar's "+ Step".
  assert.equal(await inSight(page, '[data-test="walk-other"]'), null, '"+ Step" is in sight while waiting');
  await page.tap('[data-test="walk-other"]'); await state(page, 'step');
  await page.waitForSelector('[data-test="walk-extra"]');
  const startedAt = (await stored(page))[0].current.startedAt;
  await page.clock.fastForward(20 * 1000);
  await page.fill('#wk-xname', 'Phoned the ward');
  await page.locator('[data-test="walk-extra-roles"] [data-chip="xrole"]').first().tap();
  const role = await text(page, '[data-test="walk-extra-roles"] [data-chip="xrole"][aria-pressed="true"]');
  await page.clock.runFor(11000);
  // The phone locks; the page is loaded again.
  await reload(page); await state(page, 'step');
  await page.waitForSelector('[data-test="walk-extra"]');
  assert.equal(await page.inputValue('#wk-xname'), 'Phoned the ward', 'the typed name is back');
  assert.equal(await text(page, '[data-test="walk-extra-roles"] [data-chip="xrole"][aria-pressed="true"]'), role, 'the chosen role is back');
  assert.equal(await text(page, '[data-test="walk-extra"] [data-test="walk-sheet-hint"]'), KEPT);
  let [w] = await stored(page);
  assert.ok(!w.current.name, 'nothing is written to the walk before the person saves');
  assert.equal(w.current.startedAt, startedAt, 'the step still starts at its tap');
  // Undo: offered after the reload, and still there until the next tap.
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 1, 'Undo is offered after a reload');
  await page.clock.runFor(30000);
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 1, 'Undo is still offered 30 seconds after the reload');
  assert.equal(await page.inputValue('#wk-xname'), 'Phoned the ward', 'the words stay when Undo is redrawn');
  await page.clock.runFor(60000);
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 1, 'and after a minute and a half');
  // Saved by the person: now it is on the walk, and the draft is gone.
  await page.tap('[data-test="walk-extra-save"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-extra"]'));
  [w] = await stored(page);
  assert.deepEqual([w.current.name, w.current.role, w.current.startedAt], ['Phoned the ward', role, startedAt]);
  assert.equal(await draft(page), null, 'no draft is left on the phone once saved');
  assert.deepEqual(errors, []);
  await context.close();
});

test('360x640: a name typed for a step that has ended comes back after a reload and is saved only by "Save step"; "Name it later" drops it (#181 point 3)', async () => {
  const { context, page, errors } = await begin(360, 640);
  await twoSteps(page);
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-other"]'); await state(page, 'step');
  await page.waitForSelector('[data-test="walk-extra"]');
  await page.tap('[data-test="walk-extra-later"]');
  await page.clock.fastForward(40 * 1000);
  await page.tap(main); await state(page, 'waiting');
  await page.waitForSelector('[data-test="walk-sheet"]');
  await page.tap('[data-test="walk-own"]');
  await page.fill('#wk-name', 'Looked for the request form');
  const before = (await stored(page))[0];
  await reload(page); await state(page, 'waiting');
  await page.waitForSelector('[data-test="walk-sheet"]');
  assert.equal(await page.inputValue('#wk-name'), 'Looked for the request form', 'the typed name is back');
  assert.equal(await text(page, '[data-test="walk-sheet"] [data-test="walk-sheet-hint"]'), KEPT);
  let [w] = await stored(page);
  assert.ok(!w.steps.at(-1).named, 'the step is not named until the person saves');
  assert.deepEqual(w.steps.map((s) => [s.startedAt, s.endedAt]), before.steps.map((s) => [s.startedAt, s.endedAt]), 'no time on the walk changed');
  // A second reload keeps it too (the draft is not used up by being shown).
  await reload(page); await page.waitForSelector('[data-test="walk-sheet"]');
  assert.equal(await page.inputValue('#wk-name'), 'Looked for the request form');
  await page.tap('[data-test="walk-save"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  [w] = await stored(page);
  assert.equal(w.steps.at(-1).name, 'Looked for the request form');
  assert.equal(await draft(page), null, 'no draft is left once saved');
  // "Name it later" drops a draft: nothing comes back.
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-other"]'); await state(page, 'step');
  await page.waitForSelector('[data-test="walk-extra"]');
  await page.fill('#wk-xname', 'Not this');
  assert.equal((await draft(page))?.xname, 'Not this');
  await page.tap('[data-test="walk-extra-later"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-extra"]'));
  assert.equal(await draft(page), null, '"Name it later" drops the draft');
  await reload(page); await state(page, 'step');
  assert.equal(await page.locator('[data-test="walk-extra"]').count(), 0, 'nothing comes back after "Name it later"');
  assert.deepEqual(errors, []);
  await context.close();
});

test('360x640: "Finish walk" while a step runs finishes nothing and says why; a repeat walk has "+ Step" in one tap too (#201 item 2)', async () => {
  const { context, page, errors } = await begin(360, 640);
  await twoSteps(page);
  await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'step');
  assert.equal(await page.getAttribute('[data-test="walk-finish"]', 'aria-disabled'), 'true');
  await page.locator('[data-test="walk-finish"]').tap({ force: true });
  await page.waitForFunction(() => /End the step first\./.test(document.querySelector('#toast')?.textContent || ''));
  assert.equal(await page.locator('[data-test="walk-confirm"], [data-test="walk-check"]').count(), 0, 'no finish question');
  let [w] = await stored(page);
  assert.deepEqual([w.status, !!w.current], ['walking', true], 'the walk and its step carry on');
  await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'waiting');
  // Finish, then walk 2 of the same map: "+ Step" starts a step that is not on the saved list, in one tap.
  await page.tap('[data-test="walk-finish"]');
  await page.waitForSelector('[data-test="walk-check"]'); await page.tap('[data-test="walk-check-ok"]');
  await page.waitForSelector('[data-test="walk-again"]'); await page.tap('[data-test="walk-again"]');
  await page.waitForSelector('[data-test="walk-before"]'); await page.tap('[data-test="walk-before-ok"]');
  await state(page, 'waiting');
  await page.clock.fastForward(60 * 1000); await page.tap(main);
  await page.waitForFunction(() => document.querySelectorAll('[data-test="walk"] [data-test="walk-list-row"][data-state="timed"]').length === 1);
  await page.clock.fastForward(30 * 1000);
  assert.equal(await inSight(page, '[data-test="walk-other"]'), null, '"+ Step" is in sight on a repeat walk');
  await page.tap('[data-test="walk-other"]'); await state(page, 'step');
  w = (await stored(page)).find((x) => x.status === 'walking');
  assert.ok(w.current && w.current.listStep == null, 'a step that is not on the saved list is timing');
  assert.deepEqual(errors, []);
  await context.close();
});
