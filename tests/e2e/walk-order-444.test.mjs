// ospeli/ospeli#444 in the browser: on the phone that combines walks, a map's walks read in date
// order and the change mark keeps its moment. Phone A walks on 4 and 8 Jan, phone B on 5 and 12 Jan;
// the combining phone adds A's file then B's. The Result lists the walks as 4, 5, 8, 12 Jan and the
// mark picker shows each walk's date. After a mark "after 8 Jan", a file with a 6 Jan walk counts it
// as before the change, and the page says in plain words that a walk from before the mark was added.
// The files are made by the same code on synthetic phones with no screen; made-up steps and times.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkFileFrom } from '../../web/app/core/walk-pool.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const human = { type: 'human', role: 'ops-manager' };
const at = (d) => `2027-01-${String(d).padStart(2, '0')}T13:00:00.000Z`;
async function phoneFile(days, dir, name) {
  let t = 0;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tap = (cmd, input = {}) => runCommand(core, cmd, input, human);
  let mapId = null;
  for (const d of days) {
    t = Date.parse(at(d));
    await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title: 'Clinic visit', guidanceSeen: true });
    const names = [['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor']];
    for (const [i, [wait, work]] of [[120, 180], [600, 240], [300, 120]].entries()) {
      t += wait * 1000; await tap('ospeli_walks_step_start'); t += work * 1000; await tap('ospeli_walks_step_done');
      if (!mapId) await tap('ospeli_walks_step_name', { name: names[i][0], role: names[i][1] });
    }
    mapId = (await tap('ospeli_walks_finish')).mapId;
  }
  const file = path.join(dir, `${name}.json`);
  await writeFile(file, JSON.stringify((await walkFileFrom(core, human)).file));
  return file;
}

const flat = (s) => s.replace(/\s+/g, ' ').trim();
const said = (page) => page.textContent('[data-test="walks-status"]');
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function add(page, file) {
  await page.evaluate(() => { document.querySelector('[data-test="walks-status"]').textContent = ''; });
  await page.setInputFiles('[data-test="walks-file"]', file);
  await page.waitForFunction(() => document.querySelector('[data-test="walks-status"]').textContent.length > 0 || !document.querySelector('[data-test="walks-ask"]').hidden);
  if (await page.locator('[data-test="walks-ask"]:not([hidden])').count()) {
    // The same visit walked on another phone (#387): the person says yes.
    await page.tap('[data-test="walks-ask-yes"]');
    await page.waitForFunction(() => document.querySelector('[data-test="walks-status"]').textContent.length > 0);
  }
  return flat(await said(page));
}
const toData = async (page) => {
  await page.goto(`${env.appUrl}#/data`);
  await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 }); await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; }); // #440: the one-kind cards sit in one closed group; open it, as a person taps it open
  await page.waitForSelector('[data-test="walks-pool"]');
};
const toMap = async (page, id) => {
  await page.goto(`${env.appUrl}#/process/${id}`);
  await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
};
// Each bar's head in the Result's own order: "Walk N · <day>" (the time of day and length left off).
const barHeads = (page) => page.evaluate(() => [...document.querySelectorAll('[data-test="walk-bars"] .bar-label')].map((b) => b.textContent.split(',')[0].trim()));
// Each bar's words for a screen reader: "Walk N, before the change: …".
const barSides = (page) => page.evaluate(() => [...document.querySelectorAll('[data-test="walk-bars"] [data-test="bar-walk"]')].map((b) => b.getAttribute('aria-label')));

for (const [width, height] of [[360, 800], [390, 844]]) {
test(`${width}x${height} (#444): walks from two phones read in date order; the picker shows dates; a later 6 Jan walk counts before a mark after 8 Jan, and the page says so`, { timeout: 240000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'walk-order-'));
  const fa = await phoneFile([4, 8], dir, 'a'); const fb = await phoneFile([5, 12], dir, 'b'); const fc = await phoneFile([6], dir, 'c');
  const { context, page, errors } = await openPage(env, { path: '#/data', width, height, touch: true, timezoneId: 'UTC', locale: 'en-GB', clock: '2027-01-13T09:00:00Z' });
  await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 }); await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; }); // #440: the one-kind cards sit in one closed group; open it, as a person taps it open
  await page.waitForSelector('[data-test="walks-pool"]');
  assert.equal(await add(page, fa), '2 new walks, 0 already here. 1 map added.');
  assert.equal(await add(page, fb), '2 new walks, 0 already here.');
  const id = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps', null)).maps.find((m) => m.title === 'Clinic visit').id);

  await toMap(page, id);
  // Walk 1 to 4 are 4, 5, 8 and 12 Jan: in date order, not in the order the files were added.
  assert.deepEqual(await barHeads(page), ['Walk 1 · Mon 4 Jan', 'Walk 2 · Tue 5 Jan', 'Walk 3 · Fri 8 Jan', 'Walk 4 · Tue 12 Jan']);
  // The picker names each walk with its date.
  await page.tap('[data-test="change-open"]');
  assert.deepEqual(await page.locator('[data-test="change-after"] option').allTextContents(), ['walk 1, Mon 4 Jan', 'walk 2, Tue 5 Jan', 'walk 3, Fri 8 Jan', 'walk 4, Tue 12 Jan']);
  const pick = await page.locator('[data-test="change-after"]').boundingBox();
  assert.ok(pick.height >= 44, `the picker is ${pick.height} px tall`);
  assert.ok(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-test="change-after"]')).fontSize)) >= 15, 'the picker\'s words are 15 px or more');
  assert.ok(await noSideways(page) <= 0, 'no sideways scroll with the dates in the picker');
  // "We changed something after walk 3, Fri 8 Jan".
  await page.selectOption('[data-test="change-after"]', '3');
  await page.tap('[data-test="change-save"]');
  await page.waitForSelector('[data-test="change-remove"]');
  assert.equal(flat(await page.textContent('[data-test="change-line"]')), 'Change marked after walk 3: walks 1 to 3 are before it, walk 4 after.');

  // C's file: one walk on 6 Jan, from before the mark.
  await toData(page);
  assert.equal(await add(page, fc), '1 new walk, 0 already here. 1 walk is from before the change you marked: it counts as before the change.');
  assert.ok(await noSideways(page) <= 0, 'no sideways scroll after the message');

  await toMap(page, id);
  // 4, 5, 6 and 8 Jan before; 12 Jan after.
  assert.equal(flat(await page.textContent('[data-test="change-line"]')), 'Change marked after walk 4: walks 1 to 4 are before it, walk 5 after.');
  assert.deepEqual(await barHeads(page), ['Walk 1 · Mon 4 Jan', 'Walk 2 · Tue 5 Jan', 'Walk 3 · Wed 6 Jan', 'Walk 4 · Fri 8 Jan', 'Walk 5 · Tue 12 Jan']);
  const after = await barSides(page);
  assert.equal(after.length, 5, after.join(' / '));
  for (const [i, l] of after.entries()) assert.match(l, i < 4 ? /, before the change:/ : /, after the change:/, l);
  assert.deepEqual(errors, []);
  await context.close();
});
}
