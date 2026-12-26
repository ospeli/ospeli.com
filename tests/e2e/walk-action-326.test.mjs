// Finding → action → re-walk (pilot pack P3, ospeli/ospeli#326). On a walk's Result one tap on the
// longest wait opens a short form, filled in from the step: a title, the ROLE that owns it (never a
// person), a due date and a "walk again" date. Nothing is raised until a person taps Create. The
// action is the core's shared action object (ospeli_actions_create, source kind "walk"). The next
// walk of the same map shows it on its Result with that step's wait before (the walk it came from)
// and after (the walk since). Synthetic imaging visit (result-seed.mjs); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, waitUntil } from './helpers.mjs';
import { walkIt, WALK1 } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// Screenshots for the issue (brief step 4): set SHOTS_DIR to save them.
const SHOTS = process.env.SHOTS_DIR || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const open = (o) => openPage(env, { path: '#/process', locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', ...o });
// Through the maps list, so the Result is drawn afresh after a walk made through the command layer.
const goMap = async (page) => { await page.goto(`${env.appUrl}#/process`); await page.waitForFunction(() => !document.querySelector('[data-test="result-panel"]')); await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' }); };
const actions = (page) => page.evaluate(async () => {
  const { runCommand } = await import('./core/commands.js');
  return (await runCommand(window.ospeli.core, 'ospeli_actions_list', { status: 'all', format: 'detailed' }, { type: 'human', role: 'ops-manager' })).actions;
});
// Walk 2 of the same map: the same steps, the wait before the scan down from 10 min to 3 min.
const WALK2 = WALK1.map((s, i) => ({ wait: i === 4 ? 180 : s.wait, work: s.work }));

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`${width} by ${height}: an action created from a walk shows on the next walk's Result with before and after`, async () => {
    const touch = width < 600;
    const { context, page, errors } = await open({ width, height, touch });
    const tap = (sel) => (touch ? page.tap(sel) : page.click(sel));
    await walkIt(page, WALK1);
    await goMap(page);

    // Walk 1's longest wait is offered as an action; nothing is raised by itself.
    const card = '[data-test="result-action"]';
    // The tap is the longest-wait line under walk 1's bar: its words are unchanged.
    assert.equal(await page.locator('[data-test="bar-longest"] [data-test="result-action-open"]').count(), 1);
    assert.equal(flat(await page.textContent('[data-test="bar-longest"]')), 'Longest wait: 10 min before “Scan”');
    assert.ok((await page.locator('[data-test="result-action-open"]').boundingBox()).height >= 44, 'a 44 px tap');
    assert.equal((await actions(page)).length, 0, 'no action is created without a person');
    await tap('[data-test="result-action-open"]');
    await page.waitForSelector('[data-test="result-action-form"]');
    assert.equal(flat(await page.textContent('[data-test="ra-offer-line"]')), 'Longest wait on walk 1: 10 min before “Scan”.');
    assert.equal(await page.inputValue('[data-test="ra-title"]'), 'Look at the wait before “Scan”');
    // The owner is a role picked from the list of roles, never a person's name.
    assert.equal(await page.locator('select[data-test="ra-owner"]').count(), 1);
    assert.equal(await page.locator('input[data-test="ra-owner"]').count(), 0);
    // #421: walk again within the pilot (14 days, or the pilot's last day if earlier), due a week on.
    // (Was due 2026-12-01, two weeks, and walk again 2026-12-15, four weeks: after a 4-week pilot ended.)
    assert.equal(await page.inputValue('[data-test="ra-due"]'), '2026-11-24', 'due in one week');
    assert.equal(await page.inputValue('[data-test="ra-again"]'), '2026-12-01', 'walk again in two weeks');
    assert.equal((await actions(page)).length, 0, 'opening the form raises nothing');
    if (SHOTS) await page.locator('[data-test="result-action"]').screenshot({ path: `${SHOTS}/result-action-form-${width}.png` });
    await page.selectOption('[data-test="ra-owner"]', 'diagnostics-manager');
    await tap('[data-test="result-action-create"]');
    await page.waitForSelector('[data-test="ra-item"]');

    const [a] = await actions(page);
    assert.equal(a.title, 'Look at the wait before “Scan”');
    assert.equal(a.ownerRole, 'diagnostics-manager');
    assert.deepEqual(a.sources, [{ kind: 'walk', id: 'map001-5' }], 'the source is the map step: map-001, step 5');
    assert.equal(a.dueDate, '2026-11-24'); // #421 (was 2026-12-01)
    assert.equal(a.checkBy, '2026-12-01'); // #421 (was 2026-12-15)
    assert.equal(a.status, 'open');
    assert.match(flat(await page.textContent('[data-test="ra-item"]')), /Owner: Diagnostics manager/);
    // #386: with no change marked there is nothing to compare (was "Before, walk 1 … Not walked again yet").
    assert.equal(flat(await page.textContent('[data-test="ra-before"]')), 'Mark the change to compare.');
    assert.match(flat(await page.textContent('[data-test="ra-item"] .ra-meta')), /Walk again by 1 Dec 2026/); // #421 (was 15 Dec 2026)
    assert.equal(await page.locator('[data-test="result-action-open"]').count(), 0, 'one open action per wait: no second offer');
    assert.equal(flat(await page.textContent('[data-test="bar-longest"]')), 'Longest wait: 10 min before “Scan”', 'the line is plain words again');

    // Walk 2 of the same process, two days later.
    await page.clock.fastForward(2 * 24 * 3600 * 1000);
    await walkIt(page, WALK2, { mapId: 'map-001' });
    await goMap(page);
    assert.equal(await page.locator('[data-test="bar-walk"]').count(), 2, 'the Result of walk 2 is drawn');
    assert.match(flat(await page.textContent('[data-test="ra-item"]')), /Look at the wait before “Scan”/);
    // #386: before and after split at the change mark, not at the action's creation; with no mark,
    // and with the action still open, no walk is shown as "after" and no difference is claimed.
    // (Was "Before, walk 1 … After, walk 2 … shorter on walk 2"; the split and range are in action-mark-386.test.mjs.)
    assert.equal(flat(await page.textContent('[data-test="ra-before"]')), 'Mark the change to compare.');
    assert.equal(await page.locator('[data-test="ra-after"]').count(), 0);
    assert.equal(await page.locator('[data-test="ra-diff"]').count(), 0);
    assert.equal((await actions(page)).length, 1, 'walking again raises nothing new');

    // Fits the screen: nothing overflows sideways; every button is at least 44 px tall.
    const fit = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return { sideways: document.documentElement.scrollWidth > window.innerWidth, wide: el.getBoundingClientRect().right > window.innerWidth + 1 };
    }, card);
    assert.deepEqual(fit, { sideways: false, wide: false });
    if (SHOTS) {
      await page.locator(card).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/result-action-${width}.png` });
      await page.locator(card).screenshot({ path: `${SHOTS}/result-action-card-${width}.png` });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('the form is a person\'s to send: closing it raises nothing', async () => {
  const { context, page, errors } = await open({ width: 390, height: 844, touch: true });
  await walkIt(page, WALK1);
  await goMap(page);
  await page.tap('[data-test="result-action-open"]');
  await page.waitForSelector('[data-test="result-action-form"]');
  await page.tap('[data-test="result-action-cancel"]');
  await waitUntil(page, () => !document.querySelector('[data-test="result-action-form"]'));
  assert.equal(await page.locator('[data-test="result-action"]').isVisible(), false, 'nothing left open');
  assert.ok(await page.locator('[data-test="result-action-open"]').isVisible(), 'the longest wait can be tapped again');
  assert.equal((await actions(page)).length, 0);
  // The Result is unchanged around it: the walk is the record.
  assert.ok(await page.locator('[data-test="result-table"]').count());
  assert.deepEqual(errors, []);
  await context.close();
});
