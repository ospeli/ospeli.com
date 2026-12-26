// Issue #182 item 25 (walk retest, 4 Dec): after a first walk the result says "Walk 2 of 3 on the
// same steps" and nothing says why 3; the Before-you-walk page for walk 2 says it again. Both now
// say why, once each. And a step that has a name but no role carries "Add the role", not
// "Name this step", and the link opens Edit map at that step's role.
// Synthetic only: a made-up visit at no real site, made-up step names and times.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const ME = { type: 'human', role: 'ops-manager' };
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const tick = (page, s) => page.clock.fastForward(s * 1000);

// The aim is 8 to 10 walks since #327 (pilot pack P4); it was 3 when this test was written.
const WHY = 'Why 8 to 10: walks on different days or at different hours show how the time varies. 8 to 10 is a suggestion, not a rule.';

// One walk of three steps: the first has a name and no role, the second neither, the third both.
async function oneWalk(page) {
  await run(page, 'ospeli_walks_start', { title: 'Outpatient visit', guidanceSeen: true });
  const step = async (wait, work, name) => { await tick(page, wait); await run(page, 'ospeli_walks_step_start'); await tick(page, work); await run(page, 'ospeli_walks_step_done'); if (name) await run(page, 'ospeli_walks_step_name', name); };
  await step(60, 120, { name: 'Checked in', nameFrom: 'chosen' });
  await step(300, 240, null);
  await step(120, 180, { name: 'Seen by a nurse', role: 'Nurse', nameFrom: 'chosen', roleFrom: 'typed' });
  await run(page, 'ospeli_walks_finish');
}

for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  test(`${width} px: "Walk 2 of 8 to 10" says why on the result and before the walk; a named step with no role says "Add the role"`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process', touch: width < 640, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z' });
    await oneWalk(page);
    await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    assert.equal(flat(await page.textContent('[data-test="walk-again-note"]')), 'Walk 2 of 8 to 10 on the same steps. They show how the time varies. Saved on this device only.');

    // The links: one for the step with no name, one for the step with a name and no role.
    const links = await page.$$eval('[data-test="result-table"] [data-test="name-step"]', (as) => as.map((a) => [a.closest('tr').dataset.row, a.textContent.trim(), a.getAttribute('href'), a.getAttribute('aria-label')]));
    assert.deepEqual(links, [
      ['map-001-s1', 'Add the role', '#/process/map-001/edit/map-001-s1/role', 'Add the role for step 1 in Edit map'],
      ['map-001-s2', 'Name this step', '#/process/map-001/edit/map-001-s2', 'Name step 2 in Edit map'],
    ]);
    const role = page.locator('[data-test="result-table"] tr[data-row="map-001-s1"] [data-test="name-step"]');
    assert.ok((await role.boundingBox()).height >= 44);
    await role.click();
    await page.waitForSelector('[data-test="step-form"]');
    await page.waitForFunction(() => document.activeElement?.id === 'st-role');

    // Walk 2: the Before-you-walk page says why 3 under its header.
    await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="walk-again"]');
    await page.click('[data-test="walk-again"]');
    await page.waitForSelector('[data-test="walk-before"]');
    assert.match(flat(await page.textContent('[data-test="walk-before-again"]')), /Walk 2 of 8 to 10 · same step list/);
    assert.equal(flat(await page.textContent('[data-test="walk-before-why"]')), WHY);
    const look = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth - document.documentElement.clientWidth, px: parseFloat(getComputedStyle(document.querySelector('[data-test="walk-before-why"]')).fontSize) }));
    assert.ok(look.sw <= 0, `sideways scroll ${look.sw}`);
    assert.ok(look.px >= 15, `text ${look.px} px`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
