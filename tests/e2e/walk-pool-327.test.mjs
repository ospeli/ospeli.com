// ospeli/ospeli#327 (pilot pack P4), in the browser: the walks files of three phones are added on a
// fresh phone's Data page, one at a time. The map then reads each walk once, the page says in plain
// words what was new and what was already here, a bad file is refused and changes nothing, and the
// map's aim line says which times of day are still to walk. The three files are made by the same
// code on three synthetic phones with no screen; their walks are synthetic taps on clocks moved by hand.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkFileFrom, addWalkFile } from '../../web/app/core/walk-pool.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const human = { type: 'human', role: 'ops-manager' };
async function phone() {
  let t = 0;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  const walk = async (when, mapId = null) => {
    t = Date.parse(when);
    await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title: 'Clinic visit', guidanceSeen: true });
    const names = [['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor']];
    for (const [i, [wait, work]] of [[120, 180], [600, 240], [300, 120]].entries()) {
      t += wait * 1000; await tap('ospeli_walks_step_start'); t += work * 1000; await tap('ospeli_walks_step_done');
      if (!mapId) await tap('ospeli_walks_step_name', { name: names[i][0], role: names[i][1] });
    }
    return (await tap('ospeli_walks_finish')).mapId;
  };
  const visitId = async () => ((await core.getMeta('process-maps', null))?.maps || []).find((m) => m.title === 'Clinic visit').id;
  return { core, walk, visitId, save: async () => JSON.stringify((await walkFileFrom(core, human)).file), add: (text) => addWalkFile(core, text, human) };
}

// Phone A: two walks in the morning. Phone B: A's file, then a midday walk. Phone C: A's file, then an afternoon walk.
async function threeFiles(dir) {
  // UTC; the site's clock, which a walk's time of day is read on since 25 Dec 2026, is four hours behind.
  const A = await phone(); const m = await A.walk('2026-12-01T13:00:00.000Z'); await A.walk('2026-12-01T14:15:00.000Z', m);
  const fileA = await A.save();
  const B = await phone(); await B.add(fileA); await B.walk('2026-12-02T16:30:00.000Z', await B.visitId());
  const C = await phone(); await C.add(fileA); await C.walk('2026-12-03T19:00:00.000Z', await C.visitId());
  const out = {};
  for (const [k, text] of [['a', fileA], ['b', await B.save()], ['c', await C.save()]]) { out[k] = path.join(dir, `phone-${k}.json`); await writeFile(out[k], text); }
  out.bad = path.join(dir, 'bad.json'); await writeFile(out.bad, JSON.stringify({ ...JSON.parse(fileA), version: 99 }));
  out.junk = path.join(dir, 'junk.json'); await writeFile(out.junk, '{"maps": [');
  return out;
}

const shot = async (page, name) => { const dir = process.env.OSPELI_SHOTS; if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: false }); };
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const said = (page) => page.textContent('[data-test="walks-status"]');
async function add(page, file) {
  await page.evaluate(() => { document.querySelector('[data-test="walks-status"]').textContent = ''; });
  await page.setInputFiles('[data-test="walks-file"]', file);
  await page.waitForFunction(() => document.querySelector('[data-test="walks-status"]').textContent.length > 0);
  return said(page);
}

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`${width}x${height}: walks from 3 phone exports combine into one map, with no duplicates`, async () => {
    const files = await threeFiles(await mkdtemp(path.join(os.tmpdir(), 'walk-pool-')));
    const { context, page, errors } = await openPage(env, { path: '#/data', width, height, touch: width < 1000, timezoneId: 'UTC', locale: 'en-GB' });
    await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 }); await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; }); // #440: the one-kind cards sit in one closed group; open it, as a person taps it open
    await page.waitForSelector('[data-test="walks-pool"]');
    const card = page.locator('[data-test="walks-pool"]');
    assert.match(await card.innerText(), /Walks from other phones/);
    // Buttons are big enough to tap, and nothing runs off the side.
    for (const b of await card.locator('button').all()) { const r = await b.boundingBox(); assert.ok(r.height >= 44, `button ${await b.textContent()} is ${r.height} px tall`); }
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');

    // A bad file first: refused in plain words, nothing added.
    assert.equal(await add(page, files.junk), 'Walks not added. Nothing was changed. This is not an Ospeli walk file.');
    assert.equal(await add(page, files.bad), 'Walks not added. Nothing was changed. This walk file is from a newer Ospeli. Update this phone, then try again.');
    assert.equal(await page.evaluate(async () => ((await window.ospeli.core.getMeta('process-maps', null))?.maps || []).length), 0);

    assert.equal(await add(page, files.b), '3 new walks, 0 already here. 1 map added.');
    assert.equal(await add(page, files.c), '1 new walk, 2 already here.');
    await card.scrollIntoViewIfNeeded();
    await shot(page, `data-walks-${width}`);
    assert.equal(await add(page, files.a), '0 new walks, 2 already here. Nothing was changed.');
    assert.equal(await add(page, files.b), '0 new walks, 3 already here. Nothing was changed.', 'the same file again adds nothing');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll after the messages');

    // One map, four walks, each once.
    const maps = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps', null)).maps);
    assert.equal(maps.length, 1);
    const ids = maps[0].walks.map((r) => r.id);
    assert.equal(ids.length, 4); assert.equal(new Set(ids).size, 4);
    // The audit trail says it in words.
    assert.match(await page.locator('table').innerText(), /Walks file added: 3 new, 0 already here/);

    // The map reads the four walks, with the aim and the times of day still to walk.
    await page.goto(`${env.appUrl}#/process/${maps[0].id}`);
    await page.waitForSelector('[data-test="walk-again-note"]');
    assert.equal((await page.textContent('[data-test="walk-badge"]')).trim().toLowerCase(), '4 walks');
    const note = (await page.textContent('[data-test="walk-again-note"]')).replace(/\s+/g, ' ');
    // The note under "Walk the next patient" stays short (the Result tab's height on a phone); the times still to walk are in "How to read this" and on the before-you-walk screen.
    assert.equal(note, 'Walk 5 of 8 to 10 on the same steps. They show how the time varies. Saved on this device only.');
    assert.match((await page.textContent('[data-test="walk-count"]')).replace(/\s+/g, ' '), /^4 of 8 to 10 walks: shortest to longest\..*Still to walk: evening\.$/);
    await page.locator('[data-test="walk-again-note"]').scrollIntoViewIfNeeded();
    await shot(page, `aim-line-${width}`);
    // Walk the next patient: the before-you-walk screen says which walk this is and the times of day still to walk.
    await page.click('[data-test="walk-again"]');
    await page.waitForSelector('[data-test="walk-before-again"]');
    assert.match((await page.textContent('[data-test="walk-before-again"]')).replace(/\s+/g, ' '), /^Clinic visit · Walk 5 of 8 to 10 · same step list\. Still to walk: evening\.$/);
    await shot(page, `aim-before-walk-${width}`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll before the walk');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the map');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('save walks file on the phone: the file it saves is added back as already here', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/data', width: 390, height: 844, timezoneId: 'UTC' });
  await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 }); await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; }); // #440: the one-kind cards sit in one closed group; open it, as a person taps it open
  await page.waitForSelector('[data-test="walks-pool"]');
  await page.click('[data-test="walks-save"]');
  await page.waitForFunction(() => document.querySelector('[data-test="walks-status"]').textContent.length > 0);
  assert.equal(await said(page), 'No walks on this phone yet. Walk a visit first.');
  const files = await threeFiles(await mkdtemp(path.join(os.tmpdir(), 'walk-pool-')));
  await add(page, files.c);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-test="walks-save"]')]);
  assert.match(download.suggestedFilename(), /^ospeli-walks-\d{4}-\d\d-\d\d\.json$/);
  await page.waitForFunction(() => /^Saved/.test(document.querySelector('[data-test="walks-status"]').textContent));
  assert.equal(await said(page), 'Saved 3 walks on 1 map. Send the file to the phone that combines the walks.');
  const saved = path.join(await mkdtemp(path.join(os.tmpdir(), 'walk-pool-')), 'saved.json');
  await download.saveAs(saved);
  assert.equal(await add(page, saved), '0 new walks, 3 already here. Nothing was changed.');
  assert.deepEqual(errors, []);
  await context.close();
});
