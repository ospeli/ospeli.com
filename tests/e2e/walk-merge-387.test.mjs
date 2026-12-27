// ospeli/ospeli#387, in the browser: two fresh phones each walk "Morning clinic visit" from the
// outpatient list and never swapped files. The phone on screen walks its two, then adds the other
// phone's walks file on the Data page: it asks "Add these 2 walks to Morning clinic visit?" and adds
// nothing until the person taps. "Add to this map": one map with all 4 walks, never two maps with the
// same name and steps. And an action raised on phone A's Result shows on phone B's Result after B adds
// A's file. Example Polyclinic; synthetic taps on clocks moved by hand; no real site, person or timing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkFileFrom } from '../../web/app/core/walk-pool.js';
import { walkSourceId } from '../../web/app/core/walk-actions.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.SHOTS_DIR || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const TITLE = 'Morning clinic visit';
const ACTION = 'Call the next patient as the room frees';
const human = { type: 'human', role: 'ops-manager' };

// The same taps, on a phone with no screen (move) or on the page (the page's clock moved by hand).
async function walkVisit(tap, move, mapId = null) {
  await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title: TITLE, guidanceSeen: true, department: 'outpatients' });
  await move(30); await tap('ospeli_walks_step_start', { listStep: 1 });
  for (const n of [2, 3, 4]) { await move(90); await tap('ospeli_walks_step_start', { listStep: n }); await move(150); await tap('ospeli_walks_step_done'); }
  // "Left" is the list's 8 on every walk: walk 1's untapped list steps 5 to 7 stay on the map since #467 item 6 (#293), and do not happen on a repeat walk either.
  await move(30); await tap('ospeli_walks_step_start', { listStep: 8 });
  return (await tap('ospeli_walks_finish', mapId ? { leftover: 'did-not-happen' } : {})).mapId;
}
// A phone with no screen: two walks, and an action on its third step if asked; its walks file on disk.
async function otherPhone(dir, name, start, { action = false } = {}) {
  let t = Date.parse(start);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tap = (n, i = {}) => runCommand(core, n, i, human);
  const move = async (s) => { t += s * 1000; };
  const m = await walkVisit(tap, move); t += 3600e3; await walkVisit(tap, move, m);
  if (action) await tap('ospeli_actions_create', { title: ACTION, ownerRole: 'ops-manager', source: { kind: 'walk', id: walkSourceId(`${m}-s3`) } });
  const file = path.join(dir, `${name}.json`);
  await writeFile(file, JSON.stringify((await walkFileFrom(core, human)).file));
  return file;
}

const said = (page) => page.textContent('[data-test="walks-status"]');
const maps = (page) => page.evaluate(async () => ((await window.ospeli.core.getMeta('process-maps', null))?.maps || []).map((m) => ({ id: m.id, title: m.title, steps: m.today.map((s) => s.name).join('>'), walks: (m.walks || []).length })));
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const twins = (ms) => ms.length !== new Set(ms.map((m) => `${m.title}|${m.steps}`)).size;
async function addFile(page, file) {
  await page.evaluate(() => { document.querySelector('[data-test="walks-status"]').textContent = ''; });
  await page.setInputFiles('[data-test="walks-file"]', file);
}

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`${width}x${height}: two phones that never swapped files: asked, then one Morning clinic visit with all 4 walks`, async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'walk-merge-'));
    const fileC = await otherPhone(dir, 'phone-c', '2026-12-01T12:00:00.000Z');
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: '2026-12-01T08:00:00Z', path: '#/data', locale: 'en-GB', timezoneId: 'UTC', example: 'polyclinic', department: 'outpatients' });
    await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 }); await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; }); // #440: the one-kind cards sit in one closed group; open it, as a person taps it open
    await page.waitForSelector('[data-test="walks-pool"]');
    // This phone walks the visit twice from the outpatient list.
    const tap = (n, i = {}) => page.evaluate(async ([a, b, me]) => { const { runCommand: run } = await import('./core/commands.js'); return run(window.ospeli.core, a, b, me); }, [n, i, human]);
    const move = (s) => page.clock.fastForward(s * 1000);
    const mine = await walkVisit(tap, move); await move(3600); await walkVisit(tap, move, mine);
    const before = await maps(page);
    assert.equal(before.filter((m) => m.title === TITLE).length, 1);

    // The other phone's file: a question, and nothing added yet.
    await addFile(page, fileC);
    await page.waitForSelector('[data-test="walks-ask-question"]');
    assert.equal((await page.textContent('[data-test="walks-ask-question"]')).trim(), 'Add these 2 walks to Morning clinic visit?');
    assert.deepEqual(await maps(page), before, 'asking changes nothing');
    for (const sel of ['[data-test="walks-ask-yes"]', '[data-test="walks-ask-no"]']) {
      const r = await page.locator(sel).boundingBox();
      assert.ok(r.height >= 44, `${sel} is ${r.height} px tall`);
    }
    const sizes = await page.$$eval('[data-test="walks-ask"] p', (ps) => ps.map((p) => parseFloat(getComputedStyle(p).fontSize)));
    assert.ok(sizes.length === 2 && sizes.every((px) => px >= 15), `text in the question is at least 15 px: ${sizes}`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll with the question open');
    await page.locator('[data-test="walks-ask"]').scrollIntoViewIfNeeded();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-${width}.png` });

    // The person says yes: one map, all 4 walks.
    await page.click('[data-test="walks-ask-yes"]');
    await page.waitForFunction(() => document.querySelector('[data-test="walks-status"]').textContent.length > 0);
    assert.equal(await said(page), '2 new walks, 0 already here.');
    assert.equal(await page.isHidden('[data-test="walks-ask"]'), true);
    const after = await maps(page);
    assert.equal(twins(after), false, 'no two maps with the same name and steps');
    const visit = after.filter((m) => m.title === TITLE);
    assert.equal(visit.length, 1);
    assert.equal(visit[0].walks, 4);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/joined-${width}.png` });

    // The same file again: no question, nothing added twice.
    await addFile(page, fileC);
    await page.waitForFunction(() => document.querySelector('[data-test="walks-status"]').textContent.length > 0);
    assert.equal(await said(page), '0 new walks, 2 already here. Nothing was changed.');
    assert.equal(await page.isHidden('[data-test="walks-ask"]'), true);

    // The map reads 4 walks.
    await page.goto(`${env.appUrl}#/process/${visit[0].id}`);
    await page.waitForSelector('[data-test="walk-badge"]');
    assert.equal((await page.textContent('[data-test="walk-badge"]')).trim().toLowerCase(), '4 walks');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390x844: "Not now" adds nothing', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'walk-merge-'));
  const fileC = await otherPhone(dir, 'phone-c', '2026-12-01T12:00:00.000Z');
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2026-12-01T08:00:00Z', path: '#/data', timezoneId: 'UTC', example: 'polyclinic', department: 'outpatients' });
  await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 }); await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; }); // #440: the one-kind cards sit in one closed group; open it, as a person taps it open
  await page.waitForSelector('[data-test="walks-pool"]');
  const tap = (n, i = {}) => page.evaluate(async ([a, b, me]) => { const { runCommand: run } = await import('./core/commands.js'); return run(window.ospeli.core, a, b, me); }, [n, i, human]);
  await walkVisit(tap, (s) => page.clock.fastForward(s * 1000));
  const before = await maps(page);
  await addFile(page, fileC);
  await page.waitForSelector('[data-test="walks-ask-question"]');
  await page.click('[data-test="walks-ask-no"]');
  await page.waitForFunction(() => document.querySelector('[data-test="walks-status"]').textContent.length > 0);
  assert.equal(await said(page), '0 new walks, 0 already here. 2 walks not added, as you chose. Nothing was changed.');
  assert.deepEqual(await maps(page), before);
  assert.deepEqual(errors, []);
  await context.close();
});

test('390x844: an action made on phone A shows on phone B\'s Result after B adds A\'s file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'walk-merge-'));
  const fileA = await otherPhone(dir, 'phone-a', '2026-12-01T09:00:00.000Z', { action: true });
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2026-12-02T08:00:00Z', path: '#/data', locale: 'en-GB', timezoneId: 'UTC', example: 'polyclinic', department: 'outpatients' });
  await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 }); await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; }); // #440: the one-kind cards sit in one closed group; open it, as a person taps it open
  await page.waitForSelector('[data-test="walks-pool"]');
  await addFile(page, fileA);
  await page.waitForFunction(() => document.querySelector('[data-test="walks-status"]').textContent.length > 0);
  assert.equal(await said(page), '2 new walks, 0 already here. 1 map added. 1 action added.');
  const [visit] = (await maps(page)).filter((m) => m.title === TITLE);
  await page.goto(`${env.appUrl}#/process/${visit.id}`);
  await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  const item = page.locator('[data-test="ra-item"]', { hasText: ACTION });
  await item.first().waitFor();
  assert.equal(await item.count(), 1, 'A\'s action, once');
  assert.match(await item.innerText(), /Owner: /);
  await item.scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/action-on-b-390.png` });
  assert.deepEqual(errors, []);
  await context.close();
});
