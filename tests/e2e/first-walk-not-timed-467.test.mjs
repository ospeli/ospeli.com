// ospeli/ospeli#467 item 6 (#293 on a first walk; panel decision 27 Dec 2026, choice 2) at 360x740:
// on a FIRST walk of the Imaging list, a list step never tapped ("Changed into gown", 4) stays on the
// map in its place with no time, "not timed" (never "did not happen", never "0 s"), so "Cannula or
// prep" is 5 on the map as on the walk: on the Result table, in Copy as text and in the CSV. Edit map
// says "not timed on walk 1", not "added by hand", and the badge stays "Measured on one walk". Walk
// 2's list offers it as step 4. Walk 1 is made through the commands; synthetic times only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { ME } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const LIST = ['Arrived', 'Registered', 'Safety questions', 'Changed into gown', 'Cannula or prep', 'Scan', 'Recovery', 'Left'];

async function walkOne(page) {
  const tick = (s) => page.clock.fastForward(s * 1000);
  await run(page, 'ospeli_walks_start', { title: 'Outpatient CT', guidanceSeen: true, department: 'imaging' });
  await tick(30); await run(page, 'ospeli_walks_step_start', { listStep: 1 });
  for (const [n, wait, work] of [[2, 60, 90], [3, 45, 120], [5, 120, 150], [6, 200, 600], [7, 60, 300]]) {
    await tick(wait); await run(page, 'ospeli_walks_step_start', { listStep: n, picked: n === 5 }); await tick(work); await run(page, 'ospeli_walks_step_done');
  }
  await tick(40); await run(page, 'ospeli_walks_step_start', { listStep: 8 });
  return (await run(page, 'ospeli_walks_finish', { namesConfirmed: true })).mapId;
}

test('360x740: a first walk\'s list step never tapped keeps its place and number, "not timed", on the Result, Copy as text, the CSV and Edit map; walk 2\'s list offers it', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 740, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-08T09:00:00Z', department: 'imaging' });
  const mapId = await walkOne(page);
  const maps = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps')).maps);
  assert.deepEqual(maps[0].today.map((s) => s.name), LIST, 'the map keeps the eight list steps');
  const ids = Object.fromEntries(maps[0].today.map((s) => [s.name, s.id]));
  await page.goto(`${env.appUrl}#/process/${mapId}`);
  await page.waitForSelector('[data-test="result-table"]');
  // The table: a row per list step, numbered by the list; the step never tapped in place, "not timed".
  const table = await page.evaluate(() => [...document.querySelectorAll('[data-test="result-table"] tbody tr')].map((tr) => ({ head: tr.querySelector('th').textContent.replace(/\s+/g, ' ').trim(), cells: [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()) })));
  const at = (name) => table.find((r) => r.head.includes(name));
  assert.match(at('Changed into gown').head, /^4\. Changed into gown/);
  assert.equal(at('Changed into gown').cells[0], 'not timed');
  assert.match(at('Cannula or prep').head, /^5\. Cannula or prep/);
  assert.deepEqual(table.map((r) => r.head.match(/^(\d+)\./)?.[1]).filter(Boolean), ['1', '2', '3', '4', '5', '6', '7', '8']);
  // The bars' numbers: Cannula or prep is 5; the step not timed has no part on the bar.
  const nums = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.result-bars [data-test="bar-num"]')].map((e) => [e.dataset.step, e.textContent])));
  assert.equal(nums[ids['Cannula or prep']], '5');
  assert.ok(!(ids['Changed into gown'] in nums), 'no part on the bar');
  // Copy as text: walk 1's column says "not timed", never "0 s".
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.tap('[data-test="result-copy"]');
  const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
  assert.match(copied, /walk 1:\n/);
  assert.match(copied, /\n4\. Changed into gown \(Patient\): not timed\n/);
  assert.match(copied, /\n5\. Cannula or prep \(Radiology nurse\): /);
  // The CSV.
  const [dl] = await Promise.all([page.waitForEvent('download'), page.tap('[data-test="result-csv"]')]);
  const csv = (await readFile(await dl.path(), 'utf8')).replace(/^﻿/, '');
  const lines = csv.trimEnd().split('\r\n').map((l) => l.match(/"(?:[^"]|"")*"/g).map((f) => f.slice(1, -1)));
  const col = (n) => lines[0].indexOf(n);
  // The last row is the file's closing line (#124 item 5), not a step.
  assert.deepEqual(lines.at(-1), ['Each time is the moment the observer tapped.']);
  assert.deepEqual(lines.slice(1, -1).map((l) => [l[col('step order')], l[col('step')], l[col('status')], l[col('wait seconds')]]), [
    ['1', 'Arrived', 'timed', '0'], ['2', 'Registered', 'timed', '60'], ['3', 'Safety questions', 'timed', '45'], ['4', 'Changed into gown', 'not timed', ''],
    ['5', 'Cannula or prep', 'timed', '120'], ['6', 'Scan', 'timed', '200'], ['7', 'Recovery', 'timed', '60'], ['8', 'Left', 'timed', '40']]);
  // Edit map: in its place, 4, "not timed on walk 1", never "added by hand" or "0 s".
  await page.goto(`${env.appUrl}#/process/${mapId}/edit`);
  await page.waitForSelector('[data-test="step-list"]');
  const gown = flat(await page.textContent(`[data-test="step-list"] li[data-step="${ids['Changed into gown']}"]`));
  assert.match(gown, /^4\s*Changed into gown\s*✎ Change\s*Patient · not timed on walk 1/);
  assert.doesNotMatch(gown, /added by hand|hands-on|0 s/);
  assert.doesNotMatch(flat(await page.textContent('main')), /added by hand/);
  assert.equal(flat(await page.textContent('[data-test="walk-badge"]')), 'Measured on one walk', 'not "changed by hand"');
  // Walk 2 on the screen: its list offers the step as 4.
  await page.clock.fastForward(26 * 3600 * 1000);
  await page.goto(`${env.appUrl}#/process`);
  await page.goto(`${env.appUrl}#/process/${mapId}`);
  await page.waitForSelector('[data-test="result-table"]');
  await page.locator('[data-test="walk-again"]').first().tap();
  await page.waitForSelector('[data-test="walk-before"]');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  const rows = await page.evaluate(() => [...document.querySelectorAll('[data-test="walk-list-row"]')].map((e) => [e.dataset.n, e.querySelector('.wl-what b').textContent]));
  assert.deepEqual(rows, LIST.map((x, i) => [String(i + 1), x]));
  assert.deepEqual(errors, []);
  await context.close();
});
