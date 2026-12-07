// ospeli/ospeli#394 (pilot blocker) in the app, at 360 x 640 and 390 x 844 on a touch screen: the
// Outpatient manager picks "Off" under Clinic day > Long-wait check-in; the choice is in the log with
// the role and the time; a patient then waiting a very long time shows no "Check in with them", and
// the queue says "Long-wait check-in: Off" in words; picking 30 again brings the prompt back.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: clinics running
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const go = async (page, hash) => { await page.evaluate((x) => { location.hash = x; }, hash); };

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`done_when (#394) at ${width} x ${height}: Off on Clinic day; no "Check in with them" at any wait; in the log; 30 brings it back`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '' });
    await setRole(page, 'outpatient-manager');
    await go(page, '#/clinics/summary');
    const card = page.locator('[data-test="wait-limit"]');
    await card.waitFor();
    const off = card.locator('[data-minutes="off"]');
    assert.equal((await off.textContent()).trim(), 'Off', 'an Off choice beside the minute picks');
    const box = await off.boundingBox();
    assert.ok(box.height >= 44, `Off is a 44 px target (${box.height})`);
    await off.tap();
    await page.waitForFunction(() => document.querySelector('[data-test="wait-limit"] [data-minutes="off"]')?.getAttribute('aria-pressed') === 'true');
    assert.match(await card.textContent(), /Now: Off\./);
    assert.doesNotMatch(await card.textContent(), /NaN|null|undefined|Now: 0/);
    const e = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'clinics.wait-limit-set' })).at(-1));
    assert.equal(e.actorRole, 'outpatient-manager', 'the role in the log');
    assert.ok(Date.parse(e.at) > 0, 'the time in the log');
    assert.deepEqual(e.data, { off: true });

    // A patient waits a very long time (100 minutes): no prompt anywhere on the queue.
    await go(page, '#/clinics/queue');
    await page.waitForSelector('[data-test="queue"]');
    const q = await run(page, 'ospeli_clinics_queue', {}, 'outpatient-manager');
    const p = q.patients.find((x) => x.state === 'booked');
    assert.ok(p, 'a booked patient in the clinic running now');
    assert.equal((await run(page, 'ospeli_slots_step', { appointmentId: p.appointmentId, step: 'arrived' }, 'outpatient-manager')).status, 'done');
    await page.clock.fastForward(100 * 60e3);
    const row = page.locator(`li[data-appointment="${p.appointmentId}"]`);
    await page.waitForFunction((id) => /^Waiting 1/.test(document.querySelector(`li[data-appointment="${id}"] [data-test="wait"]`)?.textContent || ''), p.appointmentId);
    assert.equal(await row.count(), 1, 'the long-waiting patient is on screen');
    assert.equal(await page.locator('[data-test="check-in"]').count(), 0, 'no "Check in with them" at any wait');
    assert.equal(await page.getByText('Check in with them', { exact: true }).count(), 0);
    assert.match(await page.locator('[data-test="wait-limit-note"]').textContent(), /Long-wait check-in: Off/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');

    // Back to 30: the prompt comes back for the same patient.
    await go(page, '#/clinics/summary');
    await card.locator('[data-minutes="30"]').waitFor();
    await card.locator('[data-minutes="30"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="wait-limit"] [data-minutes="30"]')?.getAttribute('aria-pressed') === 'true');
    await go(page, '#/clinics/queue');
    await row.locator('[data-test="check-in"]').waitFor();
    assert.equal((await row.locator('[data-test="check-in"]').textContent()).trim(), 'Check in with them');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
