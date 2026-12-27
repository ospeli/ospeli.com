// ospeli/ospeli#293, design audit 10 Dec 2026 (imaging): a list step marked "did not happen" must not
// renumber the steps after it. One number per list step everywhere: the walk's list rows, the
// "saved as" line, the Result's bar numbers and table, Copy as text and the CSV "step order" column.
// A step that did not happen stays in its place, marked "did not happen"; a step not on the list is "+".
// Outpatient CT (Imaging list) at 390 by 844. Walk 1 is made through the commands and leaves out
// "Changed into gown", so the map's list has seven steps (the audit's "7. Left"). Walk 2 is walked on
// the screen: "Step 4 did not happen" (Cannula or prep) and "Step 6 did not happen" (Recovery).
// Synthetic times only; the page's clock is moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const ME = { type: 'human', role: 'ops-manager' };
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const main = '[data-test="walk-main"]';
const state = (page, s) => page.waitForSelector(`[data-test="walk"][data-state="${s}"]`);
const row = (n) => `[data-test="walk-list-row"][data-n="${n}"]`;
const savedText = (page) => page.evaluate(() => {
  const e = document.querySelector('[data-test="walk-saved"], [data-test="walk-flash"]');
  return e ? e.textContent.replace(/\s+/g, ' ').trim() : '';
});

// The map's list after walk 1: the Imaging list without "Changed into gown".
const LIST = ['Arrived', 'Registered', 'Safety questions', 'Cannula or prep', 'Scan', 'Recovery', 'Left'];

async function walkOne(page) {
  const tick = (s) => page.clock.fastForward(s * 1000);
  await run(page, 'ospeli_walks_start', { title: 'Outpatient CT', guidanceSeen: true, department: 'imaging' });
  await tick(30); await run(page, 'ospeli_walks_step_start', { listStep: 1 });
  for (const [n, wait, work] of [[2, 60, 90], [3, 45, 120], [5, 120, 150], [6, 200, 600], [7, 60, 300]]) {
    await tick(wait); await run(page, 'ospeli_walks_step_start', { listStep: n, picked: n === 5 }); await tick(work); await run(page, 'ospeli_walks_step_done');
  }
  await tick(40); await run(page, 'ospeli_walks_step_start', { listStep: 8 });
  const { mapId } = await run(page, 'ospeli_walks_finish', { namesConfirmed: true });
  // Since #467 item 6 a list step walk 1 never tapped stays on the map, not timed; a person
  // removes it in Edit map here, so the map's list has the seven steps this test walks.
  const map = await run(page, 'ospeli_maps_get', { mapId });
  await run(page, 'ospeli_maps_step_remove', { mapId, stepId: map.today.steps.find((s) => s.name === 'Changed into gown').id, expectedRevision: map.revision });
}

test('390x844: steps after a step that did not happen keep their list numbers on the walk, the Result, Copy as text and the CSV', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-08T09:00:00Z', department: 'imaging' });
  await walkOne(page);
  const maps = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps')).maps);
  assert.deepEqual(maps[0].today.map((s) => s.name), LIST, 'walk 1 made a seven-step list');

  // Walk 2 on the screen.
  await page.clock.fastForward(26 * 3600 * 1000);
  await page.goto(`${env.appUrl}#/process/map-001`);
  await page.waitForSelector('html[data-route]');
  await page.locator('[data-test="walk-again"]').first().tap();
  await page.waitForSelector('[data-test="walk-before"]');
  await page.tap('[data-test="walk-before-ok"]');
  await state(page, 'waiting');
  assert.deepEqual(await page.locator('[data-test="walk-list-row"] .wl-what b').allTextContents(), LIST);
  // The clock stands still between the test's own moves, so a busy machine adds no second to a step (as walk-repeat-rows).
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  const said = {};
  // 1 Arrived (a moment), 2 Registered, 3 Safety questions with the main button.
  await page.clock.fastForward(20 * 1000); await page.tap(main);
  await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="1"]')?.dataset.state === 'timed');
  for (const n of [2, 3]) {
    await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(90 * 1000); await page.tap(main); await state(page, 'waiting');
    said[n] = await savedText(page);
  }
  // "Step 4 did not happen": Cannula or prep.
  assert.equal(flat(await page.textContent('[data-test="walk-skip"]')), 'Step 4 did not happen');
  await page.tap('[data-test="walk-skip"]');
  await page.waitForSelector(`${row(4)}[data-state="did-not-happen"]`);
  // 5 Scan.
  await page.clock.fastForward(97 * 1000); await page.tap(main); await state(page, 'step');
  await page.clock.fastForward(500 * 1000); await page.tap(main); await state(page, 'waiting');
  said[5] = await savedText(page);
  // "Step 6 did not happen": Recovery.
  assert.equal(flat(await page.textContent('[data-test="walk-skip"]')), 'Step 6 did not happen');
  await page.tap('[data-test="walk-skip"]');
  await page.waitForSelector(`${row(6)}[data-state="did-not-happen"]`);
  // 7 Left, a moment.
  await page.clock.fastForward(30 * 1000); await page.tap(main);
  await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="7"]')?.dataset.state === 'timed');
  said[7] = await savedText(page);

  // The walk's list rows: the same numbers, the skipped steps in place and marked.
  const rows = await page.evaluate(() => [...document.querySelectorAll('[data-test="walk-list-row"]')].map((e) => [e.dataset.n, e.querySelector('.wl-what b').textContent, e.dataset.state]));
  assert.deepEqual(rows.map((r) => r.slice(0, 2)), LIST.map((x, i) => [String(i + 1), x]));
  assert.equal(rows[3][2], 'did-not-happen'); assert.equal(rows[5][2], 'did-not-happen');
  // The saved line gives each step its list number.
  assert.match(said[2], /^Step 2 saved as Registered/);
  assert.match(said[3], /^Step 3 saved as Safety questions/);
  assert.match(said[5], /^Step 5 saved as Scan/, `saved line for Scan: ${said[5]}`);
  assert.match(said[7], /^Step 7 saved as Left/, `saved line for Left: ${said[7]}`);

  await page.clock.resume();
  await page.tap(main); // Finish walk
  await page.tap('[data-test="walk-finish-yes"]');
  await page.waitForSelector('[data-test="walk-answer"]');
  await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  await page.waitForSelector('html[data-route]');

  // The Result's bar for walk 2: Scan is 5 and Left is 7.
  const ids = Object.fromEntries(maps[0].today.map((s) => [s.name, s.id]));
  const nums = await page.evaluate(() => [...document.querySelectorAll('.result-bars .bar-row')].map((b) => [...b.querySelectorAll('[data-test="bar-num"]')].map((e) => [e.dataset.step, e.textContent])));
  assert.equal(nums.length, 2);
  const w2 = Object.fromEntries(nums[1]);
  assert.equal(w2[ids.Scan], '5', `walk 2 bar numbers: ${JSON.stringify(nums[1])}`);
  assert.equal(w2[ids.Left], '7');
  assert.ok(!(ids['Cannula or prep'] in w2) && !(ids.Recovery in w2), 'a step that did not happen has no part on the bar');
  // The table: a row per list step, in list order, numbered by the list, the skipped steps in place.
  const table = await page.evaluate(() => [...document.querySelectorAll('[data-test="result-table"] tbody tr')].map((tr) => ({ head: tr.querySelector('th').textContent.replace(/\s+/g, ' ').trim(), cells: [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()) })));
  const at = (name) => table.find((r) => r.head.includes(name));
  assert.match(at('Scan').head, /^5\. Scan/);
  assert.match(at('Left').head, /^7\. Left/);
  assert.match(at('Cannula or prep').head, /^4\. Cannula or prep/);
  assert.match(at('Cannula or prep').cells[1], /did not happen/);
  assert.match(at('Recovery').head, /^6\. Recovery/);
  assert.match(at('Recovery').cells[1], /did not happen/);
  assert.deepEqual(table.map((r) => r.head.match(/^(\d+)\./)?.[1]).filter(Boolean), ['1', '2', '3', '4', '5', '6', '7']);

  // Copy as text.
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.tap('[data-test="result-copy"]');
  const copied = await page.waitForFunction(() => window.__copied).then((h) => h.jsonValue());
  assert.match(copied, /\n5\. Scan \(Imaging staff\): [^\n]*\| wait 1 min 37 s · 8 min 20 s\n/);
  assert.match(copied, /\n7\. Left \(Patient[^\n]*\| wait 30 s · a moment\n/);
  assert.match(copied, /\n4\. Cannula or prep \(Radiology nurse\): [^\n]*\| did not happen\n/);
  assert.match(copied, /\n6\. Recovery \(Radiology nurse\): [^\n]*\| did not happen\n/);

  // The CSV: walk 2's "step order" is the list number; the skipped steps are in place, marked.
  const [dl] = await Promise.all([page.waitForEvent('download'), page.tap('[data-test="result-csv"]')]);
  const csv = (await readFile(await dl.path(), 'utf8')).replace(/^﻿/, '');
  const lines = csv.trimEnd().split('\r\n').map((l) => l.match(/"(?:[^"]|"")*"/g).map((f) => f.slice(1, -1)));
  const head = lines[0]; const col = (n) => head.indexOf(n);
  const walk2 = lines.slice(1).filter((l) => l[col('walk number')] === '2');
  assert.deepEqual(walk2.map((l) => [l[col('step order')], l[col('step')], l[col('status')]]), [
    ['1', 'Arrived', 'timed'], ['2', 'Registered', 'timed'], ['3', 'Safety questions', 'timed'], ['4', 'Cannula or prep', 'did not happen'],
    ['5', 'Scan', 'timed'], ['6', 'Recovery', 'did not happen'], ['7', 'Left', 'timed']]);
  assert.deepEqual(errors, []);
  await context.close();
});
