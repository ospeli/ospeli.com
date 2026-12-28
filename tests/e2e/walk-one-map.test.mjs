// walk-one-map (docs lane, 28 Dec 2026, main against the frozen pilot-1 build): walks of one visit belong on one map.
// On pilot-1 the bottom-bar Walk led with "Add to <map> (walk 2 of …)" (ospeli/ospeli#376); on main "Start the walk"
// became the main button and starts a new map, so a walker could split one visit across two maps. A walker with
// one map and one walk who taps the main button is offered walking that map again first, a new map only second.
// The made-up example's maps stay the quieter choice under the person's own walk (30 reviews, 25 Dec 2026).
// Synthetic only: a made-up outpatient visit, made-up steps and times; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, waitUntil } from './helpers.mjs';
import { ME } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const STEPS = [['Checked in at reception', 'Reception', 120, 180], ['Seen by a nurse', 'Nurse', 600, 240], ['Seen by a doctor', 'Doctor', 300, 120]];
async function stepsAndFinish(page, { first = false } = {}) {
  for (const [name, role, wait, work] of STEPS) {
    await page.clock.fastForward(wait * 1000); await run(page, 'ospeli_walks_step_start');
    await page.clock.fastForward(work * 1000); await run(page, 'ospeli_walks_step_done');
    if (first) await run(page, 'ospeli_walks_step_name', { name, role });
  }
  return run(page, 'ospeli_walks_finish');
}
const maps = (page) => page.evaluate(async () => ((await window.ospeli.core.getMeta('process-maps', null))?.maps || []).map((m) => ({ id: m.id, title: m.title, walks: (m.walks || []).length })));
async function dockWalk(page) {
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
  await page.locator('#dock .dock-walk').tap();
  await page.waitForSelector('[data-test="walk-before"]');
}
// The filled buttons of the before-you-walk screen, in the order they are on the page.
const filled = (page) => page.locator('#main [data-test="walk-before"] .btn:not(.btn-ghost)').evaluateAll((xs) => xs.map((x) => x.dataset.test));

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}: one map and one walk: the main button walks that map again; a new map is the second choice`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/home', width, height, touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-01T08:00:00Z', department: 'outpatients' });
    await run(page, 'ospeli_walks_start', { title: 'Outpatient visit', guidanceSeen: true, department: 'outpatients' });
    const first = await stepsAndFinish(page, { first: true });
    assert.deepEqual(await maps(page), [{ id: first.mapId, title: 'Outpatient visit', walks: 1 }]);
    await page.clock.fastForward(3 * 3600 * 1000);

    // The Maps screen: the map's own "Walk the next patient" comes before "Start a new map", which is the quieter button.
    await page.evaluate(() => { location.hash = '#/process'; });
    await page.waitForSelector('[data-test="walk-again"]');
    const order = await page.locator('#main [data-test="walk-again"], #main [data-test="walk-start"]').evaluateAll((xs) => xs.map((x) => x.dataset.test));
    assert.deepEqual(order, ['walk-again', 'walk-start']);
    assert.equal(flat(await page.textContent('[data-test="walk-start"]')), 'Start a new map');
    assert.ok(await page.locator('[data-test="walk-start"]').evaluate((x) => x.classList.contains('btn-ghost')));

    // The bottom-bar Walk: walking this map again is the first and filled button, on the first screen; a new map comes under it.
    await dockWalk(page);
    const add = page.locator('[data-test="walk-add"]');
    assert.equal(flat(await add.textContent()), 'Add another walk to Outpatient visit');
    assert.deepEqual(await filled(page), ['walk-add'], 'walking the same map again is the one filled button');
    assert.ok(await page.locator('[data-test="walk-before-ok"]').evaluate((x) => x.classList.contains('btn-ghost')), '"Start the walk" (a new map) is the second choice');
    const r = await add.boundingBox();
    assert.ok(r.y < (await page.locator('[data-test="walk-before-ok"]').boundingBox()).y, 'the same map is offered before a new one');
    assert.ok(r.y < (await page.locator('#wk-title').boundingBox()).y, 'before the title a new map would need');
    const room = await page.evaluate(() => { const d = document.querySelector('#dock'); const top = d && !d.hidden && d.getClientRects().length ? d.getBoundingClientRect().top : window.innerHeight; return Math.min(top, window.innerHeight); });
    assert.ok(r.y >= 0 && r.y + r.height <= room && r.height >= 44, `on the first screen, clear of the dock (${JSON.stringify(r)}, room ${room})`);
    assert.match(flat(await page.textContent('[data-test="walk-before-add"]')), /on the same map\. .*for a new map\.$/, 'the screen says which button makes a new map');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no sideways scroll');

    // The main button puts walk 2 on the same map.
    await add.tap();
    await page.waitForSelector('[data-test="walk-before-again"]');
    await page.tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"]');
    const out = await stepsAndFinish(page);
    assert.equal(out.mapId, first.mapId, 'walk 2 went onto the first map');
    assert.deepEqual(await maps(page), [{ id: first.mapId, title: 'Outpatient visit', walks: 2 }]);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// leftovers-50: the Maps screen's "Start a new map" opens the same screen, but the walker chose a new map there, so
// "Start the walk" (a new map) leads and "Add another walk to …" is the quieter second choice under it. The bottom-bar
// Walk keeps the order above.
for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}: one map and one walk: "Start a new map" leads with a new map; the same map is the second choice`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/home', width, height, touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-01T08:00:00Z', department: 'outpatients' });
    await run(page, 'ospeli_walks_start', { title: 'Outpatient visit', guidanceSeen: true, department: 'outpatients' });
    const first = await stepsAndFinish(page, { first: true });
    await page.clock.fastForward(3 * 3600 * 1000);

    await page.evaluate(() => { location.hash = '#/process'; });
    await page.waitForSelector('[data-test="walk-start"]');
    assert.equal(flat(await page.textContent('[data-test="walk-start"]')), 'Start a new map');
    await page.tap('[data-test="walk-start"]');
    await page.waitForSelector('[data-test="walk-before"]');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.route), '#/process/walk');
    assert.deepEqual(await filled(page), ['walk-before-ok'], '"Start the walk" (a new map) is the one filled button');
    const add = page.locator('[data-test="walk-add"]');
    assert.equal(flat(await add.textContent()), 'Add another walk to Outpatient visit', 'the same map is still offered');
    assert.ok(await add.evaluate((x) => x.classList.contains('btn-ghost')), 'as the quieter second choice');
    const ok = await page.locator('[data-test="walk-before-ok"]').boundingBox();
    assert.ok(ok.y < (await add.boundingBox()).y, 'a new map is offered before the same map');
    assert.ok((await page.locator('#wk-title').boundingBox()).y < ok.y, 'the title for the new map comes before its button');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no sideways scroll');

    // "Start the walk" makes the new map the walker chose.
    await page.fill('#wk-title', 'Outpatient blood test');
    await page.tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"]');
    const out = await stepsAndFinish(page, { first: true });
    assert.notEqual(out.mapId, first.mapId, 'a new map');
    assert.equal((await maps(page)).length, 2);

    // The bottom-bar Walk still leads with the walker's own map.
    await dockWalk(page);
    assert.deepEqual(await filled(page), ['walk-add'], 'from the bottom bar the same map leads');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390x844: a new phone with only the made-up example\'s maps: the person\'s own walk leads, the example\'s map is the quieter choice', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/home', width: 390, height: 844, touch: true, example: 'polyclinic', department: 'outpatients' });
  await waitUntil(page, async () => ((await window.ospeli.core.getMeta('process-maps', null))?.maps || []).some((m) => m.example === true && m.walk), undefined, { timeout: 30000 });
  await dockWalk(page);
  assert.deepEqual(await filled(page), ['walk-before-ok'], '"Start the walk" is the one filled button');
  const add = page.locator('[data-test="walk-add"]');
  assert.equal(await add.count(), 1, 'the example\'s map is still offered');
  assert.ok(await add.evaluate((x) => x.classList.contains('btn-ghost')));
  assert.ok((await page.locator('[data-test="walk-before-ok"]').boundingBox()).y < (await add.boundingBox()).y);
  assert.deepEqual(errors, []);
  await context.close();
});
