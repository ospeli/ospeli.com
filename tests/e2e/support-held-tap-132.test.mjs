// ospeli/ospeli#132 point 9, Cleaning and transport: a press on the big button of "My team's jobs"
// that is still held when the screen is drawn again (a ward asks for another job on another device)
// still counts as a tap, for "take this job" and for "done", at 360, 390 and 1280 px. Before the fix
// the redraw put a new button under the finger and the tap was lost. Synthetic example data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
async function asRole(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  const hash = `#/support/${screen}`;
  await page.evaluate((target) => {
    const sup = document.querySelector('.sup');
    if (location.hash === target) return;
    if (sup) sup.dataset.stale = 'true';
    location.hash = target;
  }, hash);
  await page.waitForFunction(([r, s]) => {
    const x = document.querySelector('.sup');
    return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s;
  }, [role, screen]);
}
async function until(check, what) {
  for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`timed out waiting for ${what}`);
}
const lastType = (page, id) => page.evaluate(async (t) => (await window.ospeli.core.events({ subject: t })).at(-1).type, id);
// A ward asks for another job on another device: the porter's screen is drawn again about 0.1 s later.
const wardAsks = (page, ward) => page.evaluate(async (w) => {
  const { runCommand } = await import('/app/core/commands.js');
  return (await runCommand(window.ospeli.core, 'ospeli_tasks_request', { kind: 'item-run', locationId: w, toLocationId: 'dept-laboratory', detail: 'Supplies' }, { type: 'human', role: 'ward-nurse' })).taskId;
}, ward);
// Press the big button, let a redraw happen while it is held, then lift.
async function holdAcrossRedraw(page, ward) {
  const main = page.locator('[data-test="main-action"]');
  await main.scrollIntoViewIfNeeded();
  const b = await main.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.evaluate(() => { document.querySelector('[data-test="next-job"]').dataset.old = 'yes'; });
  assert.ok(await wardAsks(page, ward));
  await page.waitForTimeout(1000);
  await page.mouse.up();
}

for (const width of [360, 390, 1280]) {
  test(`#132 at ${width} px: a press on the big button of My team's jobs held across a redraw still takes the job, and still finishes it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: width < 500, clock: CLOCK, path: '#/support' });
    await asRole(page, 'porter', 'jobs');
    const card = page.locator('[data-test="next-job"]');
    await card.waitFor();
    const id = await card.getAttribute('data-task');
    assert.equal(await card.getAttribute('data-mode'), 'next');

    await holdAcrossRedraw(page, 'ward-c1');
    await until(async () => (await lastType(page, id)) === 'task.started', 'the job to be taken');
    await page.waitForFunction((t) => { const c = document.querySelector('[data-test="next-job"]'); return c && !c.dataset.old && c.dataset.mode === 'mine' && c.dataset.task === t; }, id);

    // After the pause on the done button, the same held press finishes the job.
    await page.waitForFunction(() => { const x = document.querySelector('[data-test="main-action"]'); return x && !x.disabled && x.dataset.cmd === 'ospeli_tasks_complete'; }, null, { timeout: 10e3 });
    await holdAcrossRedraw(page, 'ward-a1');
    await until(async () => (await lastType(page, id)) === 'task.completed', 'the job to be finished');
    await page.waitForFunction((t) => { const c = document.querySelector('[data-test="next-job"]'); return c && !c.dataset.old && c.dataset.task !== t; }, id);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
