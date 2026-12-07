// A walk action on its owner role's Now (pilot pack, ospeli/ospeli#385). The owner role is told on
// Now, within the first screen, when its action is due or overdue, and can tap Done there (2 taps or
// fewer from Now). Once the walk-again date has passed, Now says "Walk again: <map>" and one tap
// starts the next walk on that map. Another role's Now does not show it. AI off throughout.
// Example Polyclinic, a made-up clinic visit (synthetic data only); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.SHOTS_DIR || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const VISIT = [['Arrived', 'Patient', 0, 60], ['Checked in at front desk', 'Receptionist', 60, 120], ['Waited in waiting area', 'Patient', 60, 600], ['Seen by clinician', 'Doctor', 300, 600], ['Left', 'Patient', 360, 60]];
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const goNow = async (page) => {
  await page.goto(`${env.appUrl}#/process`);
  await page.goto(`${env.appUrl}#/home`);
  await page.waitForSelector('[data-test="now-needs"]');
  await page.waitForFunction(() => !document.querySelector('[data-counting]'));
};

async function setUp(width) {
  const { context, page, errors } = await openPage(env, { width, height: 844, touch: width < 640, clock: '2026-12-08T14:00:00Z', path: '#/home', locale: 'en-GB', timezoneId: 'UTC', example: 'polyclinic', department: 'outpatients' });
  const walk = await walkIt(page, VISIT.map(([name, role, wait, work]) => ({ name, role, wait, work })), { title: 'Morning clinic visit', department: 'outpatients' });
  const mapId = walk.mapId;
  assert.ok(mapId, 'the walk made a map');
  const map = await cmd(page, 'ospeli_maps_get', { mapId }, 'clinic-nurse').catch(() => null);
  const stepId = map?.map?.steps?.[2]?.id || map?.steps?.[2]?.id || `${mapId}-s3`;
  const sourceId = stepId.replace(/^map-([0-9]+)-s([0-9]+)$/, 'map$1-$2');
  const made = await cmd(page, 'ospeli_actions_create', { title: 'Shorten the wait in the waiting area', ownerRole: 'clinic-nurse', source: { kind: 'walk', id: sourceId }, dueDate: '2026-12-22', checkBy: '2027-01-05' }, 'outpatient-manager');
  return { context, page, errors, mapId, actionId: made.actionId };
}

for (const width of [390, 360, 1280]) {
  test(`${width} px: the Clinic nurse's Now shows her overdue walk action in the first screen, then "Walk again" after the date`, async () => {
    const { context, page, errors, mapId, actionId } = await setUp(width);
    await setRole(page, 'clinic-nurse');
    // 23 Dec: overdue.
    await page.clock.setSystemTime(new Date('2026-12-23T14:00:00Z'));
    await goNow(page);
    const item = page.locator(`[data-test="my-action"][data-action="${actionId}"]`);
    assert.equal(await item.count(), 1, 'the action is on the owner\'s Now');
    assert.match(flat(await item.textContent()), /Overdue/);
    assert.match(flat(await item.textContent()), /Shorten the wait in the waiting area/);
    const box = await item.boundingBox();
    assert.ok(box.y + box.height <= 844, `within the first 844 px (bottom at ${Math.round(box.y + box.height)})`);
    assert.doesNotMatch(flat(await page.textContent('main')), /Nothing needs you right now/, 'Now does not say nothing needs her');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/action-now-overdue-${width}.png` });

    // 6 Jan: the walk-again date has passed.
    await page.clock.setSystemTime(new Date('2027-01-06T14:00:00Z'));
    await goNow(page);
    const again = page.locator(`[data-test="my-action-walk-again"][data-action="${actionId}"]`);
    await again.waitFor({ timeout: 5000 }).catch(() => {});
    assert.equal(await again.count(), 1, `"Walk again" is on Now: ${await page.locator('[data-test="now-my-actions"]').innerHTML().catch(() => 'no section')}`);
    assert.equal(flat(await again.textContent()), 'Walk again: Morning clinic visit');
    assert.ok((await again.boundingBox()).height >= 44, 'a 44 px tap');
    const ab = await again.boundingBox();
    assert.ok(ab.y + ab.height <= 844, 'within the first 844 px');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/action-now-walk-again-${width}.png` });
    if (width < 640) await again.tap(); else await again.click();
    await page.waitForFunction((id) => location.hash === `#/process/walk/${id}`, mapId);
    // The next walk on that map: its own title and "Walk 2", the same step list.
    await page.waitForSelector('[data-test="walk-before-again"]', { timeout: 10000 });
    assert.match(flat(await page.textContent('[data-test="walk-before-again"]')), /^Morning clinic visit · Walk 2\b.*same step list/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390 px: the owner role marks the action Done from Now in 2 taps or fewer; another role does not see it', async () => {
  const { context, page, errors, actionId } = await setUp(390);
  await setRole(page, 'clinic-receptionist');
  await page.clock.setSystemTime(new Date('2026-12-23T14:00:00Z'));
  await goNow(page);
  assert.equal(await page.locator(`[data-test="my-action"][data-action="${actionId}"]`).count(), 0, 'not on another role\'s Now');

  await setRole(page, 'clinic-nurse');
  await goNow(page);
  let taps = 0;
  const done = page.locator(`[data-test="my-action"][data-action="${actionId}"] [data-test="my-action-done"]`);
  assert.equal(await done.count(), 1, '"Done" on Now');
  assert.ok((await done.boundingBox()).height >= 44, 'a 44 px tap');
  await done.tap(); taps += 1;
  await page.waitForFunction(async (id) => {
    const { runCommand } = await import('./core/commands.js');
    const out = await runCommand(window.ospeli.core, 'ospeli_actions_get', { actionId: id }, { type: 'human', role: 'clinic-nurse' }).catch(() => null);
    return out?.action?.status === 'done';
  }, actionId);
  assert.ok(taps <= 2, `Done from Now in ${taps} taps`);
  const log = await page.evaluate(async (id) => (await window.ospeli.core.events({ type: ['action.status'] })).filter((e) => e.subject === id).map((e) => e.actorRole), actionId);
  assert.deepEqual(log, ['clinic-nurse'], 'one status change, by the owner role');
  assert.deepEqual(errors, []);
  await context.close();
});
