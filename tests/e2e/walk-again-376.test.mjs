// ospeli/ospeli#376 (pilot re-review, polyclinic manager item 12; lean manufacturing r3): the Walk
// button in the bottom bar started a new map every time, so 7 walks of one visit became 7 maps.
// After one walk of "Morning clinic visit" the bottom-bar Walk now offers "Add to Morning clinic
// visit (walk 2 of 8 to 10)"; two walks started that way land on that one map; "Mark a change"
// then offers the latest walk first. A first walk started with no name never gives a map named
// "Walk <n>" (that name reached the report and the CSV's Map column).
// Synthetic only: a made-up outpatient visit, made-up steps and times; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { ME } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.OSPELI_SHOTS || null;
const shot = async (page, name) => { if (SHOTS) { await mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const STEPS = [['Checked in at reception', 'Reception', 120, 180], ['Seen by a nurse', 'Nurse', 600, 240], ['Seen by a doctor', 'Doctor', 300, 120]];
// The steps of a walk already started (on the screen or by command); a first walk names them.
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

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`${width}x${height}: the bottom-bar Walk adds the next walk to the open map; Mark a change offers the latest walk`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/home', width, height, touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-01T08:00:00Z', department: 'outpatients' });
    // Walk 1, by command: a first walk of "Morning clinic visit".
    await run(page, 'ospeli_walks_start', { title: 'Morning clinic visit', guidanceSeen: true, department: 'outpatients' });
    const first = await stepsAndFinish(page, { first: true });
    assert.deepEqual(await maps(page), [{ id: first.mapId, title: 'Morning clinic visit', walks: 1 }]);

    for (const no of [2, 3]) {
      await page.clock.fastForward(3 * 3600 * 1000);
      await dockWalk(page);
      const add = page.locator('[data-test="walk-add"]');
      assert.equal(flat(await add.textContent()), 'Add another walk to Morning clinic visit');
      const r = await add.boundingBox();
      assert.ok(r.height >= 44 && r.x >= 0 && r.x + r.width <= width, `the offer is a 44 px target on the screen (${JSON.stringify(r)})`);
      assert.ok(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-test="walk-add"]')).fontSize)) >= 15);
      // walk-one-map (28 Dec 2026): the person's own map leads, filled, above the title a new map needs; "Start the walk"
      // (a new map) is the quieter button under it. Only the made-up example's map is the quieter choice (30 reviews, 25 Dec).
      assert.ok(r.y < (await page.locator('#wk-title').boundingBox()).y);
      assert.ok((await page.locator('#wk-title').boundingBox()).y < (await page.locator('[data-test="walk-before-ok"]').boundingBox()).y);
      assert.ok(!(await add.evaluate((x) => x.classList.contains('btn-ghost'))));
      assert.ok(await page.locator('[data-test="walk-before-ok"]').evaluate((x) => x.classList.contains('btn-ghost')));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no sideways scroll');
      if (no === 2) await shot(page, `walk-again-offer-${width}`);
      await add.tap();
      await page.waitForSelector('[data-test="walk-before-again"]');
      assert.match(flat(await page.textContent('[data-test="walk-before-again"]')), new RegExp(`^Morning clinic visit · Walk ${no} of 8 to 10 · same step list`));
      await page.tap('[data-test="walk-before-ok"]');
      await page.waitForSelector('[data-test="walk"]');
      const out = await stepsAndFinish(page);
      assert.equal(out.mapId, first.mapId, `walk ${no} went onto the first map`);
    }
    // Three walks, one map.
    assert.deepEqual(await maps(page), [{ id: first.mapId, title: 'Morning clinic visit', walks: 3 }]);

    // "Mark a change" offers the latest walk first.
    await page.evaluate((id) => { location.hash = `#/process/${id}`; }, first.mapId);
    await page.waitForSelector('[data-test="change-open"]');
    await page.locator('[data-test="change-open"]').tap();
    assert.deepEqual(await page.locator('[data-test="change-after"] option').allTextContents(), ['walk 1, Tue 1 Dec, 04:00', 'walk 2, Tue 1 Dec, 07:26', 'walk 3, Tue 1 Dec, 10:52'], 'each walk with its date, and its time (the site clock) when walks share a day (#444)');
    assert.equal(await page.inputValue('[data-test="change-after"]'), '3', 'the latest walk is offered first');
    await page.locator('[data-test="change-save"]').tap();
    await page.waitForSelector('[data-test="change-line"]');
    assert.equal(flat(await page.textContent('[data-test="change-line"]')), 'Change marked after walk 3: walks 1 to 3 are before it. The next walk will be the first after the change.');
    if (width !== 1280) await shot(page, `walk-again-marked-${width}`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390x844: no walked map yet, so no offer; a first walk with no name gives a map named after the visit, never "Walk <n>"', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/home', width: 390, height: 844, touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-01T08:00:00Z', department: 'outpatients' });
  // Some walks started and deleted first, so the walk counter is past 1 (the review saw "Walk 23").
  for (let i = 0; i < 3; i += 1) { await run(page, 'ospeli_walks_start', { guidanceSeen: true, department: 'outpatients' }); await run(page, 'ospeli_walks_discard'); }
  await dockWalk(page);
  assert.equal(await page.locator('[data-test="walk-add"]').count(), 0, 'nothing to add to yet');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  const out = await stepsAndFinish(page, { first: true });
  const [m] = await maps(page);
  assert.equal(m.id, out.mapId);
  assert.doesNotMatch(m.title, /^Walk \d+$/, `the map is named "${m.title}"`);
  assert.equal(m.title, 'Patient visit');
  // The map list and the next bottom-bar Walk say the same name.
  await dockWalk(page);
  assert.equal(flat(await page.textContent('[data-test="walk-add"]')), 'Add another walk to Patient visit');
  assert.deepEqual(errors, []);
  await context.close();
});
