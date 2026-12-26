// Walk again inside the pilot (ospeli/ospeli#421). The pilot plan raises the action in week 2 and
// walks again in week 4. On day 10 of a 28-day pilot (its four weeks from the map's first walk) the
// action form offers a walk-again date on or before the pilot's last day and within 14 days, with
// the due date before it. A person can change either date; when the walk-again date is after the
// pilot ends, the form says so in plain words. Synthetic imaging visit; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage } from './helpers.mjs';
import { walkIt, WALK1 } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.SHOTS_DIR || process.env.OSPELI_SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const DAY1 = '2026-11-10T09:00:00Z'; // the first walk: day 1 of the pilot, whose last day is 7 Dec 2026
const DAY10 = '2026-11-19T09:00:00Z';
const PILOT_LAST = '2026-12-07';
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const goMap = async (page) => { await page.goto(`${env.appUrl}#/process`); await page.waitForFunction(() => !document.querySelector('[data-test="result-panel"]')); await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' }); };
const actions = (page) => page.evaluate(async () => {
  const { runCommand } = await import('./core/commands.js');
  return (await runCommand(window.ospeli.core, 'ospeli_actions_list', { status: 'all', format: 'detailed' }, { type: 'human', role: 'ops-manager' })).actions;
});
const note = '[data-test="ra-again-note"]';
const noteText = async (page) => ((await page.locator(note).count()) && (await page.locator(note).isVisible()) ? flat(await page.textContent(note)) : '');

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`${width} px: day 10 of a 28-day pilot, the walk-again date is inside the pilot and the due date before it`, async () => {
    const touch = width < 600;
    const { context, page, errors } = await openPage(env, { width, height, touch, path: '#/process', locale: 'en-GB', timezoneId: 'UTC', clock: DAY1, department: 'imaging' });
    const tap = (sel) => (touch ? page.tap(sel) : page.click(sel));
    await walkIt(page, WALK1); // day 1
    await page.clock.setSystemTime(new Date(DAY10)); // day 10, week 2: the action is raised
    await goMap(page);
    await tap('[data-test="result-action-open"]');
    await page.waitForSelector('[data-test="result-action-form"]');

    const due = await page.inputValue('[data-test="ra-due"]');
    const again = await page.inputValue('[data-test="ra-again"]');
    assert.ok(again <= PILOT_LAST, `walk again ${again} is on or before the pilot's last day, ${PILOT_LAST}`);
    assert.ok(again <= '2026-12-03', `walk again ${again} is within 14 days of day 10`);
    assert.equal(again, '2026-12-03', 'the earlier of the two: 14 days on, in week 4');
    assert.ok(due < again, `due ${due} is before walk again ${again}`);
    assert.ok(due >= '2026-11-19', 'due is not in the past');
    assert.equal(await noteText(page), '', 'inside the pilot: no note');

    // A person can change the date; after the pilot's last day the form says so in plain words.
    await page.fill('[data-test="ra-again"]', '2026-12-15');
    await page.dispatchEvent('[data-test="ra-again"]', 'change');
    assert.equal(await noteText(page), '15 Dec 2026 is after the pilot ends on 7 Dec 2026 (four weeks from the first walk on this map, 10 Nov 2026). The walk again and "Did it work?" would come after the pilot. You can pick an earlier date.');
    // The words sit in the form, readable, and fit the screen.
    const box = await page.locator(note).boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1, 'the note fits the screen');
    assert.ok(parseFloat(await page.locator(note).evaluate((el) => getComputedStyle(el).fontSize)) >= 15, '15 px text or more');
    if (SHOTS) await page.locator('[data-test="result-action-form"]').screenshot({ path: `${SHOTS}/walk-again-421-form-after-pilot-${width}.png` });
    // Back to the pilot's last day: the note goes.
    await page.fill('[data-test="ra-again"]', PILOT_LAST);
    await page.dispatchEvent('[data-test="ra-again"]', 'change');
    assert.equal(await noteText(page), '');
    await page.fill('[data-test="ra-again"]', again);
    await page.dispatchEvent('[data-test="ra-again"]', 'change');
    if (SHOTS) await page.locator('[data-test="result-action-form"]').screenshot({ path: `${SHOTS}/walk-again-421-form-day10-${width}.png` });

    // Nothing is raised until a person taps Create; the action keeps the dates offered.
    assert.equal((await actions(page)).length, 0);
    await tap('[data-test="result-action-create"]');
    await page.waitForSelector('[data-test="ra-item"]');
    const [a] = await actions(page);
    assert.equal(a.checkBy, again);
    assert.equal(a.dueDate, due);
    assert.match(flat(await page.textContent('[data-test="ra-item"] .ra-meta')), /Walk again by 3 Dec 2026/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390 px: raised after the pilot, the offered walk-again date says it is after the pilot ends', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, path: '#/process', locale: 'en-GB', timezoneId: 'UTC', clock: DAY1, department: 'imaging' });
  await walkIt(page, WALK1);
  await page.clock.setSystemTime(new Date('2026-12-09T09:00:00Z')); // day 30
  await goMap(page);
  await page.tap('[data-test="result-action-open"]');
  await page.waitForSelector('[data-test="result-action-form"]');
  const again = await page.inputValue('[data-test="ra-again"]');
  assert.equal(again, '2026-12-23', '14 days on: there is no pilot day left to offer');
  assert.ok((await page.inputValue('[data-test="ra-due"]')) < again);
  assert.match(await noteText(page), /^23 Dec 2026 is after the pilot ends on 7 Dec 2026/);
  if (SHOTS) await page.locator('[data-test="result-action-form"]').screenshot({ path: `${SHOTS}/walk-again-421-form-day30-390.png` });
  assert.deepEqual(errors, []);
  await context.close();
});
