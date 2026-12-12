// ospeli/ospeli#478 (critic 12 Dec): "Set up your own clinic" refused "Central Polyclinic" as a person's
// name with no way through. done_when: set-up finishes with "Central Polyclinic" at 390 by 844, by touch.
// The step still says why it stopped; one tap on '"Central Polyclinic" is a place, not a person' goes on,
// and the answer is in the trail ('setup.finished'). "Dr Smith clinic" gets no such button.
// Made-up names only: synthetic data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const step = (page, id) => page.waitForSelector(`#main [data-test="own-step"][data-step="${id}"]`);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });

test('done_when (#478) at 390x844: set-up finishes with "Central Polyclinic" after one "a place, not a person" tap; a titled name has no such button', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); };
  const type = async (sel, text) => { await tap(sel); await page.locator(sel).fill(text); };
  await page.waitForSelector('#main .cl[data-screen="queue"]');
  await tap('#dock [data-dock="me"]');
  await tap('#main [data-test="me-own-setup"]');
  await step(page, 'sites');

  // A titled name: refused, and no "place" button.
  await type('#main [data-test="own-site-name"] >> nth=0', 'Dr Smith clinic');
  await tap('#main [data-test="own-next"]');
  await page.waitForSelector('#main [data-test="own-error"]:not([hidden])');
  assert.match(await page.textContent('#main [data-test="own-error"]'), /looks like it names a person/);
  assert.equal(await page.locator('#main [data-test="own-is-place"]').isVisible(), false, 'no place answer for a titled name');

  // The critic's name: still stopped and told why, with one button that goes on.
  await type('#main [data-test="own-site-name"] >> nth=0', 'Central Polyclinic');
  await type('#main [data-test="own-site-name"] >> nth=1', 'Hilltop');
  await tap('#main [data-test="own-next"]');
  await page.waitForSelector('#main [data-test="own-is-place"]', { state: 'visible' });
  assert.match(await page.textContent('#main [data-test="own-error"]'), /^Site 1 may hold a person's name \("Central Polyclinic"\)/);
  const btn = page.locator('#main [data-test="own-is-place"]');
  assert.equal((await btn.innerText()).trim(), '"Central Polyclinic" is a place, not a person');
  const box = await btn.boundingBox();
  assert.ok(box.height >= 44 && box.width >= 44, `a 44 px target (${box.width}x${box.height})`);
  const dock = await page.evaluate(() => { const r = document.querySelector('#dock')?.getBoundingClientRect(); return r && r.height > 0 ? r.top : window.innerHeight; }); // no bottom bar on set-up
  assert.ok(box.y >= 0 && box.y + box.height <= dock, `seen without scrolling, above the bottom bar (${Math.round(box.y)}–${Math.round(box.y + box.height)} px, bar at ${Math.round(dock)} px)`);
  await tap('#main [data-test="own-is-place"]');
  await step(page, 'hours');
  await tap('#main [data-test="own-next"]');
  await step(page, 'clinics');
  await tap('#main [data-test="own-next"]');
  await step(page, 'limit');
  assert.match(await page.textContent('#main [data-test="own-summary"]'), /Central Polyclinic, Hilltop/);
  await tap('#main [data-test="own-finish"]');
  await onQueue(page);

  const got = await page.evaluate(async () => {
    const c = window.ospeli.core;
    return { sites: (await c.listEntities('site')).map((s) => s.name).sort(),
      trail: (await c.auditLog()).filter((a) => a.action === 'setup.finished').map((a) => a.detail?.places ?? null),
      meta: (await c.getMeta('own-site', null))?.places };
  });
  assert.deepEqual(got.sites, ['Central Polyclinic', 'Hilltop']);
  assert.deepEqual(got.meta, ['Central Polyclinic'], 'the answer is kept with the set-up');
  assert.deepEqual(got.trail, [['Central Polyclinic']], 'and is in the trail');
  assert.deepEqual(errors, []);
  await context.close();
});
