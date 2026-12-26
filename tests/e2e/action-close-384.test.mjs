// A walk action closed by its owner role (pilot blocker, ospeli/ospeli#384). On a walk's Result the
// owner role opens the action and taps "Done"; once the walk-again date has come and the visit has
// been walked again (#384 r5), it taps "Worked",
// "Partly" or "Did not work". Both are a person's taps (ospeli_actions_status, ospeli_actions_check),
// logged with the role. With AI off (the agents dial at Off, as on a new device) it all works.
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

const CLOCK = '2026-11-10T14:00:00Z';
const VISIT = [['Arrived', 'Patient', 0, 60], ['Checked in at front desk', 'Receptionist', 60, 120], ['Waited in waiting area', 'Patient', 60, 600], ['Seen by clinician', 'Doctor', 300, 600], ['Left', 'Patient', 360, 60]];
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const goMap = async (page) => { await page.goto(`${env.appUrl}#/process`); await page.waitForFunction(() => !document.querySelector('[data-test="result-panel"]')); await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' }); };
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const actions = async (page) => (await cmd(page, 'ospeli_actions_list', { status: 'all', format: 'detailed' }, 'ops-manager')).actions;
const logged = (page, type, id) => page.evaluate(async ([t, i]) => (await window.ospeli.core.events({ type: [t] })).filter((e) => e.subject === i).map((e) => ({ role: e.actorRole, data: e.data })), [type, id]);
const tall = async (page, sel) => (await page.locator(sel).boundingBox()).height >= 44;

for (const result of [['worked', 'Worked'], ['partly', 'Partly'], ['did-not', 'Did not work']]) {
  test(`390 by 844, AI off: the Clinic nurse marks a walk action Done, then after the walk-again date taps "${result[1]}"`, async () => {
    const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/process', locale: 'en-GB', timezoneId: 'UTC', example: 'polyclinic', department: 'outpatients' });
    assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic');
    // AI off: the agents dial is at Off (the off switch on the Agents page).
    await page.goto(`${env.appUrl}#/agents`);
    await page.waitForSelector('[data-test="agents-dial"]');
    assert.equal(await page.getAttribute('[data-test="agents-dial"]', 'data-dial-now'), 'off', 'AI helpers are off');

    await walkIt(page, VISIT.map(([name, role, wait, work]) => ({ name, role, wait, work })), { title: 'Clinic visit', department: 'outpatients' });
    await setRole(page, 'clinic-nurse');
    await goMap(page);
    // The nurse raises the action from the longest wait; the owner is her role.
    await page.tap('[data-test="result-action-open"]');
    await page.waitForSelector('[data-test="result-action-form"]');
    assert.equal(await page.inputValue('[data-test="ra-owner"]'), 'clinic-nurse');
    // The example month (P21) holds its own actions: this test follows the one the nurse makes now.
    const seeded = new Set((await actions(page)).map((x) => x.id));
    const mine = async () => (await actions(page)).filter((x) => !seeded.has(x.id));
    await page.tap('[data-test="result-action-create"]');
    await page.waitForSelector('[data-test="ra-item"]');
    for (let i = 0; i < 50 && (await mine()).length === 0; i++) await page.waitForTimeout(100);
    const [a0] = await mine();
    const R = `[data-action="${a0.id}"] `; // this action's own item on the Result
    assert.equal((await mine()).length, 1, 'one new action');
    assert.equal(a0.status, 'open');
    // #421: the offered walk-again date is 14 days on, inside the pilot (was 2026-12-08, 28 days on).
    assert.equal(a0.checkBy, '2026-11-24');

    // Step 1: "Done", on the screen.
    assert.equal(await page.locator(`${R}[data-test="ra-done"]`).count(), 1, '"Done" is on the screen');
    assert.equal(flat(await page.textContent(`${R}[data-test="ra-done"]`)), 'Done');
    assert.ok(await tall(page, `${R}[data-test="ra-done"]`), 'a 44 px tap');
    if (SHOTS) await page.locator('[data-test="result-action"]').screenshot({ path: `${SHOTS}/action-close-open-390.png` });
    await page.tap(`${R}[data-test="ra-done"]`);
    await page.waitForSelector(`${R}[data-test="ra-check-wait"]`);
    assert.equal((await mine())[0].status, 'done');
    assert.match(flat(await page.textContent(`${R}[data-test="ra-check-wait"]`)), /Walk again by 24 Nov 2026, then say whether it worked\./); // #421 (was 8 Dec 2026)
    assert.equal(await page.locator(`${R}[data-test^="ra-check-"][data-result]`).count(), 0, 'no "did it work" before the walk-again date');

    // Step 2: after the walk-again date (move the page clock), "did it work?" on the screen.
    await page.clock.setSystemTime(new Date('2026-12-09T14:00:00Z'));
    await goMap(page);
    // #384 r5: the date alone is not enough. No walk since the action was done: walk again first.
    await page.waitForSelector(`${R}[data-test="ra-check-first"]`);
    assert.equal(flat(await page.textContent(`${R}[data-test="ra-check-first"]`)), 'Walk again first: no walk since the change yet. Then say whether it worked.');
    assert.equal(await page.locator(`${R}[data-result]`).count(), 0, 'no Worked / Partly / Did not work before a walk since the change');
    // One walk again of the same visit, then the buttons show.
    const tick = (sec) => page.clock.fastForward(sec * 1000);
    await cmd(page, 'ospeli_walks_start', { mapId: 'map-001', guidanceSeen: true }, 'clinic-nurse');
    // A one-tap moment ("Arrived", "Left") has no step running to finish; every other step is finished.
    const done = () => cmd(page, 'ospeli_walks_step_done', {}, 'clinic-nurse').catch((e) => { if (!/No step is running/.test(String(e))) throw e; });
    for (const [, , wait, work] of VISIT) { await tick(wait || 30); await cmd(page, 'ospeli_walks_step_start', {}, 'clinic-nurse'); await tick(work); await done(); }
    await cmd(page, 'ospeli_walks_finish', {}, 'clinic-nurse');
    await goMap(page);
    await page.waitForSelector(`${R}[data-test="ra-check"]`);
    for (const [, label] of [['worked', 'Worked'], ['partly', 'Partly'], ['did-not', 'Did not work']]) {
      const b = page.locator(`${R}[data-test="ra-check"] button`, { hasText: new RegExp(`^${label}$`) });
      assert.equal(await b.count(), 1, `"${label}" is on the screen`);
      assert.ok((await b.boundingBox()).height >= 44, `"${label}" is a 44 px tap`);
    }
    assert.match(flat(await page.textContent(`${R}[data-test="ra-check"]`)), /Did it work\?/);
    if (SHOTS) await page.locator('[data-test="result-action"]').screenshot({ path: `${SHOTS}/action-close-check-390.png` });
    await page.tap(`${R}[data-test="ra-check"] button[data-result="${result[0]}"]`);
    await page.waitForSelector(`${R}[data-test="ra-checked"]`);
    assert.equal(await page.locator(`${R}[data-test="ra-check"]`).count(), 0);
    assert.match(flat(await page.textContent(`${R}[data-test="ra-checked"]`)), new RegExp(`Did it work: ${result[0] === 'partly' ? 'Partly worked' : result[1]}\\. A person recorded it\\.`));

    const [a] = await mine();
    assert.equal(a.status, 'done');
    assert.equal(a.checkResult, result[0]);
    // A person's taps, logged with the role.
    assert.deepEqual(await logged(page, 'action.status', a0.id), [{ role: 'clinic-nurse', data: { status: 'done' } }]);
    assert.deepEqual(await logged(page, 'action.checked', a0.id), [{ role: 'clinic-nurse', data: { result: result[0] } }]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'no sideways scroll');
    if (SHOTS && result[0] === 'worked') await page.locator('[data-test="result-action"]').screenshot({ path: `${SHOTS}/action-close-checked-390.png` });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
