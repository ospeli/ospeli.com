// ospeli/ospeli#331 (pilot pack P8): split hands-on time into "moves the visit on" and "forms,
// searching or similar" (words about the step, folded under "Add a detail (optional)"). On the walk screen, once a step with hands-on time ends, one row asks what that
// time was for: two plain answers, one tap each, 44 px, nothing chosen until a person taps. The Result
// shows both totals under each walk's bar; a walk saved before the split reads "not recorded" for
// both, never zero. Synthetic imaging visits at no real site; the page's clock is pinned and moved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, inViewWhy } from './helpers.mjs';
import { walkIt, WALK1, twoWalkMap } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// Screenshots go to OSPELI_SHOTS when set, else the system's temp folder: never a fixed path (it is not there on the CI runner).
const SHOTS = join(process.env.OSPELI_SHOTS || join(tmpdir(), 'ospeli-shots'), 'hands-on-split');
mkdirSync(SHOTS, { recursive: true });
const ME = { type: 'human', role: 'ops-manager' };
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const stored = async (page) => (await page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []))[0];
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
// Each part of the row: whole on the screen, 44 px, and what a tap at its centre lands on.
const look = (page) => page.evaluate(() => {
  const row = document.querySelector('[data-test="walk-hands-on"]');
  if (!row) return null;
  return [...row.querySelectorAll('button')].map((b) => {
    const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { text: b.textContent, pressed: b.getAttribute('aria-pressed'), h: Math.round(r.height), w: Math.round(r.width),
      top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight, hit: !!hit && (hit === b || b.contains(hit)) };
  });
});
// The list follows each tap with a scroll: wait until the page stands still before measuring.
const settle = (page) => page.waitForFunction(() => new Promise((ok) => { const y = window.scrollY; requestAnimationFrame(() => requestAnimationFrame(() => ok(window.scrollY === y))); }));
// The optional row starts folded (one 44 px line, whole on the screen) and opens with one tap.
async function openDetail(page, press) {
  await page.waitForSelector('[data-test="walk-detail"]');
  assert.equal(await page.locator('[data-test="walk-hands-on"]').isVisible(), false, 'folded until it is wanted');
  assert.equal(await page.textContent('[data-test="walk-detail"] summary'), 'Add a detail (optional)');
  await settle(page);
  assert.ok(await page.locator('[data-test="walk-detail"] summary').evaluate((e) => { const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.height >= 44 && (hit === e || e.contains(hit)); }), 'the summary is 44 px and tappable');
  await press('[data-test="walk-detail"] summary');
  await page.waitForSelector('[data-test="walk-hands-on"]');
}
const bad = (rows) => rows.filter((r) => inViewWhy(r) || !r.hit || r.h < 44 || r.w < 44);

for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  test(`${width}x${height}: one tap marks a step's hands-on time, nothing is chosen before it, and the Result shows both totals`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process/walk', touch: width < 1000, department: 'imaging', clock: '2026-12-05T09:00:00', locale: 'en-GB', timezoneId: 'UTC' });
    const press = (sel) => (width < 1000 ? page.locator(sel).tap() : page.locator(sel).click());
    await page.waitForSelector('[data-test="walk-before-ok"]');
    await press('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"]');
    await page.clock.fastForward(20 * 1000);
    await press('[data-test="walk-main"]'); // Patient arrived (a moment)
    await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="1"]')?.dataset.state === 'timed');
    assert.equal(await page.locator('[data-test="walk-hands-on"]').count(), 0, 'a moment has no hands-on time: no question');
    await page.clock.fastForward(60 * 1000);
    await press('[data-test="walk-main"]'); // Registered starts
    await page.waitForSelector('[data-test="walk"][data-state="step"]');
    assert.equal(await page.locator('[data-test="walk-hands-on"]').count(), 0, 'not while the step runs');
    await page.clock.fastForward(240 * 1000);
    await press('[data-test="walk-main"]'); // Registered done
    await openDetail(page, press);
    await settle(page);
    let rows = await look(page);
    assert.deepEqual(rows.map((r) => [r.text, r.pressed]), [['Moves the visit on', 'false'], ['Forms, searching or similar', 'false']], 'two plain answers, neither chosen');
    assert.deepEqual(bad(rows), [], `both answers whole on the screen, 44 px, tappable (${JSON.stringify(rows)})`);
    assert.match(await page.textContent('[data-test="walk-hands-on"]'), /What kind of step was “Registered”\? About the step, not the person\./);
    assert.equal((await stored(page)).steps[1].handsOn, undefined, 'nothing is guessed');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await page.screenshot({ path: `${SHOTS}/step-sheet-${width}.png` });
    await press('[data-test="walk-hands-on-helps"]');
    await page.waitForFunction(() => document.querySelector('[data-test="walk-hands-on-helps"]')?.getAttribute('aria-pressed') === 'true');
    assert.equal((await stored(page)).steps[1].handsOn, 'helps', 'one tap saved it');
    await page.screenshot({ path: `${SHOTS}/step-sheet-marked-${width}.png` });

    // The next step, interrupted: not asked while it stands interrupted (beside the question about the stop);
    // asked once it carries on and ends.
    await page.clock.fastForward(30 * 1000);
    await press('[data-test="walk-main"]'); // Safety questions starts
    await page.waitForSelector('[data-test="walk"][data-state="step"]');
    await page.clock.fastForward(60 * 1000);
    await press('[data-test="walk-stopped"]');
    await page.waitForSelector('[data-test="walk-reason"]');
    assert.equal(await page.locator('[data-test="walk-hands-on"]').count(), 0, 'not while the step stands interrupted');
    await page.clock.fastForward(45 * 1000);
    await press('[data-test="walk-main"]'); // Safety questions carries on
    await page.waitForSelector('[data-test="walk"][data-state="step"]');
    await page.clock.fastForward(30 * 1000);
    await press('[data-test="walk-main"]'); // Safety questions done
    await page.waitForSelector('[data-test="walk-hands-on"][data-step="3"]', { state: 'attached' });
    await openDetail(page, press);
    await settle(page);
    rows = await look(page);
    assert.deepEqual(rows.map((r) => r.pressed), ['false', 'false'], 'the next step\'s question starts unset too');
    assert.deepEqual(bad(rows), [], `both answers whole on the screen (${JSON.stringify(rows)})`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await page.screenshot({ path: `${SHOTS}/step-sheet-step3-${width}.png` });
    await press('[data-test="walk-hands-on-other"]');
    await page.waitForFunction(() => document.querySelector('[data-test="walk-hands-on-other"]')?.getAttribute('aria-pressed') === 'true');
    assert.equal((await stored(page)).steps[2].handsOn, 'other');

    // Finish (through the command, as the person's Finish tap does) and open the Result.
    const out = await run(page, 'ospeli_walks_finish');
    await page.goto(`${env.appUrl}#/process/${out.mapId}`);
    await page.waitForSelector('[data-test="bar-hands-on"]');
    const line = (await page.textContent('[data-test="bar-hands-on"]')).replace(/\s+/g, ' ').trim();
    // Both totals, in the Result's own minute words (result-data.js secWords); the seconds are in data-sec.
    assert.match(line, /^Hands-on: moves the visit on 4 min · forms, searching or similar \d+ min( \d+ s)?$/);
    // The page's clock runs on between the moves the test makes, so a slow machine adds a second or two to a tap.
    const [helps, other, unmarked] = (await page.getAttribute('[data-test="bar-hands-on"]', 'data-sec')).split(',').map(Number);
    assert.ok(helps >= 240 && helps < 250 && other >= 90 && other < 100 && unmarked === 0, `seconds: ${helps}, ${other}, ${unmarked}`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the Result');
    await page.locator('[data-test="bar-hands-on"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/result-${width}.png` });
    assert.deepEqual(errors, []);
    await context.close();
  });
}

for (const [width, height] of [[360, 640], [1280, 800]]) {
  test(`${width}x${height}: a walk saved before the split reads "not recorded" for both totals, never zero`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process', touch: width < 1000, department: 'imaging', clock: '2026-11-17T09:00:00Z', locale: 'en-GB', timezoneId: 'UTC' });
    await walkIt(page, WALK1);
    await page.goto(`${env.appUrl}#/process/map-001`);
    // Said once, in "How to read this" (one tap away), so a map of old walks is no taller (#331, lead review).
    await page.waitForSelector('[data-test="read-this"] [data-test="bar-hands-on"]', { state: 'attached' });
    assert.equal(await page.locator('.bar-row [data-test="bar-hands-on"]').count(), 0, 'nothing added under the bars');
    await page.locator('[data-test="read-this"] summary').click();
    const el = page.locator('[data-test="read-this"] [data-test="bar-hands-on"]');
    assert.ok(await el.isVisible(), 'seen once "How to read this" is open');
    const line = (await el.textContent()).replace(/\s+/g, ' ').trim();
    assert.equal(line, 'Moves the visit on · forms, searching or similar: not recorded on this walk.');
    assert.equal(await page.locator('[data-test="bar-hands-on"]').count(), 1);
    assert.equal(await el.getAttribute('data-recorded'), 'false');
    assert.doesNotMatch(line, /\b0 s\b|\b0 min\b/);
    await el.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/result-old-walk-${width}.png` });
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// A walk with no step list on the page (wards): the question is above the buttons, once the naming sheet has closed.
for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}, a walk with no list: the question is above the buttons, whole and tappable, once the step is named`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'wards', clock: '2026-12-05T09:00:00', locale: 'en-GB', timezoneId: 'UTC' });
    await page.waitForSelector('[data-test="walk-before-ok"]');
    await page.locator('[data-test="walk-before-ok"]').tap();
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    await page.clock.fastForward(30 * 1000);
    await page.locator('[data-test="walk-main"]').tap();
    await page.waitForSelector('[data-test="walk"][data-state="step"]');
    await page.clock.fastForward(180 * 1000);
    await page.locator('[data-test="walk-main"]').tap();
    await page.waitForSelector('[data-test="walk-sheet"]');
    assert.equal(await page.locator('[data-test="walk-hands-on"]').count(), 0, 'never beside the naming sheet');
    await page.locator('[data-test="walk-later"]').tap();
    await page.waitForSelector('[data-test="walk-bar"] [data-test="walk-detail"]');
    await openDetail(page, (sel) => page.locator(sel).tap());
    await settle(page);
    const rows = await look(page);
    assert.deepEqual(rows.map((r) => r.pressed), ['false', 'false'], 'nothing chosen');
    assert.deepEqual(bad(rows), [], `both answers whole on the screen, 44 px, tappable (${JSON.stringify(rows)})`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await page.screenshot({ path: `${SHOTS}/step-sheet-no-list-${width}.png` });
    await page.locator('[data-test="walk-hands-on-other"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="walk-hands-on-other"]')?.getAttribute('aria-pressed') === 'true');
    assert.equal((await stored(page)).steps[0].handsOn, 'other');
    await page.locator('[data-test="walk-hands-on-other"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="walk-hands-on-other"]')?.getAttribute('aria-pressed') === 'false');
    assert.equal((await stored(page)).steps[0].handsOn, undefined, 'a second tap on the chosen answer takes it away');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360x640: two walks saved before the split: "not recorded" is said once, in "How to read this", never zero', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, path: '#/process', touch: true, department: 'imaging', clock: '2026-11-17T09:00:00Z', locale: 'en-GB', timezoneId: 'UTC' });
  await twoWalkMap(page);
  await page.goto(`${env.appUrl}#/process/map-001`);
  await page.waitForSelector('[data-test="read-this"] [data-test="bar-hands-on"]', { state: 'attached' });
  const lines = await page.evaluate(() => [...document.querySelectorAll('[data-test="bar-hands-on"]')].map((e) => ({ text: e.textContent, all: e.dataset.walks, inRead: !!e.closest('[data-test="read-this"]') })));
  assert.deepEqual(lines, [{ text: 'Moves the visit on · forms, searching or similar: not recorded on these walks.', all: 'all', inRead: true }]);
  assert.deepEqual(errors, []);
  await context.close();
});
