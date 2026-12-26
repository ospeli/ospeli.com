// A walk action's before and after split at the change mark (ospeli/ospeli#386), the same rule as
// the dated run chart (modules/result-chart.js): walks up to the mark are before, walks after it
// are after, whenever the action was raised. Each side is a range, lowest to highest, never one
// walk against one. With no mark: "Mark the change to compare". An action that is not done shows
// no after and takes no credit (round-3 comment). Synthetic only: a made-up imaging visit at a
// fictional site, made-up times; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage } from './helpers.mjs';
import { walkIt, WALK1, ME } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.SHOTS_DIR || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const goMap = async (page) => { await page.goto(`${env.appUrl}#/process`); await page.waitForFunction(() => !document.querySelector('[data-test="result-panel"]')); await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' }); };
// The wait before the scan (list step 5) on walks 1 to 11: 9 to 12 min up to walk 5, 6 to 8 min from walk 6.
const SCAN = [600, 540, 660, 600, 720, 360, 420, 480, 360, 420, 360];
const walkWith = (scan) => WALK1.map((s, i) => ({ wait: i === 4 ? scan : s.wait, work: s.work }));
const item = (page) => page.locator('[data-test="ra-item"]');
const textOf = async (page, t) => ((await page.locator(`[data-test="ra-item"] [data-test="${t}"]`).count()) ? flat(await page.textContent(`[data-test="ra-item"] [data-test="${t}"]`)) : null);

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`${width} by ${height}: action made after walk 1, change marked after walk 5: before is walks 1 to 5, after is walks 6 to 11, each a range`, async () => {
    const touch = width < 600;
    const { context, page, errors } = await openPage(env, { path: '#/process', locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-02T09:00:00Z', department: 'imaging', width, height, touch });
    await walkIt(page, WALK1);
    // The action is raised after walk 1, from walk 1's longest wait (the scan).
    await run(page, 'ospeli_actions_create', { title: 'Shorten the wait before “Scan”', ownerRole: 'diagnostics-manager', source: { kind: 'walk', id: 'map001-5' } });
    for (const scan of SCAN.slice(1)) {
      await page.clock.fastForward(24 * 3600 * 1000);
      await walkIt(page, walkWith(scan), { mapId: 'map-001' });
    }
    await goMap(page);
    assert.equal(await page.locator('[data-test="bar-walk"]').count(), 11);

    // No mark yet: no comparison at all, and no walk is called "after".
    assert.equal(await item(page).count(), 1);
    assert.equal(await textOf(page, 'ra-before'), 'Mark the change to compare.');
    assert.doesNotMatch(flat(await item(page).textContent()), /After|shorter|longer/);

    // A person marks the change after walk 5 (the same tap the chart's mark comes from).
    await (touch ? page.tap('[data-test="change-open"]') : page.click('[data-test="change-open"]'));
    await page.selectOption('[data-test="change-after"]', '5');
    await (touch ? page.tap('[data-test="change-save"]') : page.click('[data-test="change-save"]'));
    await page.waitForSelector('[data-test="change-remove"]');
    await page.waitForSelector('[data-test="ra-item"]');

    // The action is still open: before is shown, but no after and no difference; it takes no credit.
    assert.equal(await textOf(page, 'ra-before'), 'Before the change, walks 1 to 5: 9 min to 12 min wait (lowest to highest).');
    assert.equal(await textOf(page, 'ra-after'), 'No after yet: this action is not done.');
    assert.equal(await page.locator('[data-test="ra-diff"]').count(), 0);

    // The owner role marks it done: now the walks after the mark are the after side.
    await run(page, 'ospeli_actions_status', { actionId: (await run(page, 'ospeli_actions_list', { status: 'all' })).actions[0].id, status: 'done', expectedState: 'open' });
    await goMap(page);
    const afterText = await textOf(page, 'ra-after');
    assert.equal(afterText, 'After the change, walks 6 to 11: 6 min to 8 min wait (lowest to highest).');
    assert.doesNotMatch(afterText, /\b[2-5]\b/, 'walks 2 to 5 are before the change, never under "After"');
    assert.equal(await textOf(page, 'ra-before'), 'Before the change, walks 1 to 5: 9 min to 12 min wait (lowest to highest).');
    // 5 before and 6 after, all apart: the end count (#445), with the regression caution said once.
    assert.equal(await textOf(page, 'ra-diff'), 'A signal worth a closer look: 11 of the 11 walks sit outside the other side\'s range; the waits after the change were shorter. An unusually long wait is often followed by a shorter one, with nothing changed. Ospeli shows the difference; a person decides whether it worked.');
    assert.doesNotMatch(flat(await item(page).textContent()), /on walk \d+\./, 'never one walk against one');
    // The chart splits at the same place.
    assert.equal(await page.locator('[data-test="run-point"][data-side="after"]').count(), 6);

    const fit = await page.evaluate(() => ({ sideways: document.documentElement.scrollWidth > window.innerWidth }));
    assert.deepEqual(fit, { sideways: false });
    if (SHOTS) {
      await item(page).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/action-mark-${width}.png` });
      await page.locator('[data-test="result-action"]').screenshot({ path: `${SHOTS}/action-mark-card-${width}.png` });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
