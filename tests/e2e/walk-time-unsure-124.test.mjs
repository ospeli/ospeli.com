// ospeli/ospeli#124 items 4 and 5, #223 item 1 (panel night list, 28 Dec 2026, items 7 to 9), on a
// phone. A done step's Change sheet offers "Time unsure": one 44 px toggle, its words beside it, saved
// at the tap and taken back by a second tap or by Undo. On a repeat walk that is the "Which step was it?"
// sheet; on a first walk it is the naming sheet's More options. The Result's table says "time unsure"
// on that walk's row and when each note was made in its wait; the Edit map step list says on how many
// walks a time was unsure; the CSV ends with "Each time is the moment the observer tapped." At 360 x 640
// and 390 x 844: axe clean (serious and critical), 44 px targets, text 15 px or more, no sideways scroll.
// Synthetic visit at no real site, made through the commands and the screen; the clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { startApp, openPage, assertShownInView } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* the axe check says so below */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const ME = { type: 'human', role: 'ops-manager' };
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const tick = (page, s) => page.clock.fastForward(s * 1000);
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const stored = async (page) => (await page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || [])).find((w) => w.status === 'walking');
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// Serious and critical WCAG 2.1 A/AA faults on the page as it stands (as tests/e2e/axe-states-143.test.mjs).
async function seriousFaults(page) {
  if (!axeSource) return ['axe-core is not installed: run npm install --no-save --no-package-lock axe-core@4.14.1'];
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { timeout: 4000 }).catch(() => {});
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 140)}`));
  });
}
// The toggle and its words: 44 px, a tap at its centre lands on it, text 15 px or more (whole on the screen: assertShownInView).
const lookAt = (page, sel) => page.evaluate((s) => {
  const b = document.querySelector(s); if (!b) return null;
  // As a person does: scrolled clear of the sheet's foot, which stays pinned at its bottom.
  b.scrollIntoView({ block: 'center' });
  const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const row = b.closest('[data-test="walk-unsure-row"]');
  const px = [...row.querySelectorAll('button, span')].map((e) => parseFloat(getComputedStyle(e).fontSize));
  return { h: Math.round(r.height), w: Math.round(r.width), hit: !!hit && (hit === b || b.contains(hit)),
    smallest: Math.min(...px), pressed: b.getAttribute('aria-pressed'), hint: document.getElementById(b.getAttribute('aria-describedby'))?.textContent || '' };
}, sel);

// A first walk of three steps on the wards' general words, made through the commands: its map is walked again.
async function firstWalkMap(page) {
  await run(page, 'ospeli_walks_start', { guidanceSeen: true, title: 'Day case visit' });
  for (const [name, role, wait, work] of [['Checked in', 'Reception', 60, 120], ['Seen by a nurse', 'Nurse', 300, 240], ['Seen by a doctor', 'Doctor', 200, 300]]) {
    await tick(page, wait); await run(page, 'ospeli_walks_step_start'); await tick(page, work); await run(page, 'ospeli_walks_step_done');
    await run(page, 'ospeli_walks_step_name', { name, role });
  }
  return (await run(page, 'ospeli_walks_finish')).mapId;
}

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}: "Time unsure" on a repeat walk's Change sheet, taken back by Undo; the Result, the map and the CSV say it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-28T13:00:00Z' });
    const mapId = await firstWalkMap(page);
    await page.clock.setSystemTime(new Date('2026-12-29T14:00:00Z'));
    await page.goto(`${env.appUrl}#/process/walk/${mapId}`);
    await page.waitForSelector('[data-test="walk-before-ok"]');
    await page.locator('[data-test="walk-before-ok"]').tap();
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    const main = async (state) => { await page.locator('[data-test="walk-main"]').tap(); await page.waitForSelector(`[data-test="walk"][data-state="${state}"]`); };
    // Step 1, then step 2 with a note in its wait at 1 min 10 s.
    await tick(page, 60); await main('step'); await tick(page, 120); await main('waiting');
    // "Mark a moment" through its command: its own screen is tested in walk-wait-note-219.
    await tick(page, 70); await run(page, 'ospeli_walks_wait_note');
    await tick(page, 400); await main('step'); await tick(page, 240); await main('waiting');
    await page.waitForSelector('[data-test="walk-saved"]');

    // The Change sheet: the list steps, then "Time unsure" with its words, then Back.
    await page.locator('[data-test="walk-change"]').tap();
    await page.waitForSelector('[data-test="walk-pick"]');
    let t = await lookAt(page, '[data-test="walk-unsure"]');
    assert.ok(t, 'the toggle is on the sheet');
    assert.equal(t.pressed, 'false', 'nothing is marked until a person says so');
    assert.equal(t.hint, 'A tap came late or early. Times stay as tapped.');
    await assertShownInView(page.locator('[data-test="walk-unsure"]'), 'the Time unsure toggle');
    assert.ok(t.hit && t.h >= 44 && t.w >= 44, `44 px, tappable (${JSON.stringify(t)})`);
    assert.ok(t.smallest >= 15, `text ${t.smallest} px`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(await seriousFaults(page), [], 'axe: the sheet open');
    await page.locator('[data-test="walk-unsure"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="walk-unsure"]')?.getAttribute('aria-pressed') === 'true');
    assert.equal((await stored(page)).steps[1].unsure, true, 'one tap saved it');
    assert.deepEqual(await seriousFaults(page), [], 'axe: marked');
    // Undo takes back the mark, not the step.
    await page.locator('[data-test="walk-pick"] .form-actions button').tap();
    await page.waitForSelector('[data-test="walk-saved"]');
    assert.match(flat(await page.textContent('[data-test="walk-saved"]')), /time unsure/);
    await page.locator('[data-test="walk-undo"]').tap();
    await page.waitForFunction(() => /Undone\. Time unsure taken off\./.test(document.querySelector('[data-test="walk-status"]')?.textContent || ''));
    const back = await stored(page);
    assert.equal(back.steps.length, 2, 'the step is still done');
    assert.equal(back.steps[1].unsure, undefined);
    // Marked again (through the command: Undo closed the saved line), then step 3, then Finish through
    // the command (as the person's Finish tap does).
    await run(page, 'ospeli_walks_step_unsure', { unsure: true });
    await tick(page, 100); await main('step'); await tick(page, 300); await main('waiting');
    await run(page, 'ospeli_walks_finish');

    // The Result: walk 2's row for the nurse says when the note was made and that its time is unsure.
    await page.goto(`${env.appUrl}#/process/${mapId}`);
    await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    const row = await page.evaluate(() => [...document.querySelectorAll('[data-test="result-table"] tbody tr')].filter((tr) => tr.querySelector('th b')?.textContent.includes('Seen by a nurse'))
      .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()))[0]);
    assert.doesNotMatch(row[0], /unsure|noted/, 'walk 1 says neither');
    assert.match(row[1], / · noted 1 min into this wait · time unsure$/);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the Result');
    assert.deepEqual(await seriousFaults(page), [], 'axe: the Result');
    // The CSV: the new columns after the old ones, and the closing row.
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-test="result-csv"]').tap()]);
    const lines = (await readFile(await dl.path(), 'utf8')).replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    assert.equal(lines.at(-1), '"Each time is the moment the observer tapped."');
    const head = lines[0].slice(1, -1).split('","');
    assert.deepEqual(head.slice(-5), ['step start (seconds from walk start)', 'step end (seconds from walk start)', 'time unsure', 'noted at (seconds into the wait)', 'clock moved']);
    const nurse2 = lines.map((l) => l.slice(1, -1).split('","')).find((c) => c[2] === '2' && c[5] === 'Seen by a nurse');
    assert.deepEqual(nurse2.slice(-3), ['yes', '70', 'no']);
    // Edit map: the step list says on how many walks its time was unsure.
    await page.locator('[data-test="tab-edit"]').tap();
    await page.waitForSelector('[data-test="step-list"]');
    assert.match(flat(await page.locator('[data-test="step-list"]').innerText()), /Nurse · hands-on [^·]+ · time unsure on 1 walk/);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on Edit map');
    assert.deepEqual(await seriousFaults(page), [], 'axe: Edit map');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${width}x${height}: "Time unsure" in a first walk's naming sheet (More options), one tap and a second to take it back`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process/walk', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-28T13:00:00Z' });
    await page.waitForSelector('[data-test="walk-before-ok"]');
    await page.locator('[data-test="walk-before-ok"]').tap();
    await page.waitForSelector('[data-test="walk"]');
    await tick(page, 40); await page.locator('[data-test="walk-main"]').tap(); await page.waitForSelector('[data-test="walk"][data-state="step"]');
    await tick(page, 90); await page.locator('[data-test="walk-main"]').tap();
    await page.waitForSelector('[data-test="walk-sheet"]');
    await page.locator('[data-test="walk-more"]').tap();
    await page.waitForSelector('[data-test="walk-unsure"]');
    const t = await lookAt(page, '[data-test="walk-unsure"]');
    assert.equal(t.pressed, 'false');
    await assertShownInView(page.locator('[data-test="walk-unsure"]'), 'the Time unsure toggle');
    assert.ok(t.hit && t.h >= 44 && t.w >= 44, `44 px, tappable (${JSON.stringify(t)})`);
    assert.ok(t.smallest >= 15, `text ${t.smallest} px`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(await seriousFaults(page), [], 'axe: the naming sheet with More options');
    await page.locator('[data-test="walk-unsure"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="walk-unsure"]')?.getAttribute('aria-pressed') === 'true');
    assert.equal((await stored(page)).steps[0].unsure, true);
    assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 1, 'the sheet stays open to name the step');
    await page.locator('[data-test="walk-unsure"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="walk-unsure"]')?.getAttribute('aria-pressed') === 'false');
    assert.equal((await stored(page)).steps[0].unsure, undefined, 'a second tap takes it back');
    // Security read, 29 Dec: Undo of that second tap puts the mark back, and the words say so.
    await page.locator('[data-test="walk-undo"]').tap();
    await page.waitForFunction(() => /Undone\. Time unsure marked again\./.test(document.querySelector('[data-test="walk-status"]')?.textContent || ''));
    assert.equal((await stored(page)).steps[0].unsure, true, 'the mark is back');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(await seriousFaults(page), [], 'axe: after Undo');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
