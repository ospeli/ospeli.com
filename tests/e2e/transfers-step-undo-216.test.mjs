// Issue ospeli/ospeli#216 point 1: on the driver's screen each step saved on one tap with no way
// back. Now the step this phone tapped shows "Saved" with an Undo under the step button (never over
// it), for the few minutes the command allows (ospeli_transfers_step_undo, people only): the journey
// goes back to that step, the step button is paused again, and the step and the undo both stay in
// the log. It works with the phone offline, and after "Handed over" too (the job comes back).
// 390 px touch screen, pinned clock. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // 10:00 at the example site: the day shift
async function until(check, what) {
  for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`timed out waiting for ${what}`);
}
async function asDriver(page) {
  await setRole(page, 'driver');
  await until(async () => (await page.evaluate(() => window.ospeli.core.getMeta('role'))) === 'driver', 'role driver');
  await page.evaluate(() => { location.hash = '#/transfers/jobs'; });
  await page.waitForFunction(() => { const x = document.querySelector('.trf'); return x && x.dataset.role === 'driver' && x.dataset.screen === 'jobs'; });
}
const lastType = (page, id) => page.evaluate(async (t) => (await window.ospeli.core.events({ subject: t })).at(-1).type, id);
const ready = (page, step) => page.waitForFunction((s) => { const b = document.querySelector('[data-test="main-action"]'); return b && b.dataset.step === s && !b.disabled; }, step);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('390 px, offline: a step tapped by mistake is undone from the line under the button, then tapped again; Undo goes after the few minutes', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/transfers' });
  await asDriver(page);
  await page.locator('[data-vehicle="asset-vehicle-2"]').tap();
  await page.waitForSelector('[data-test="next-job"][data-state="assigned"]');
  const id = await page.locator('[data-test="next-job"]').getAttribute('data-transfer');
  const main = page.locator('[data-test="main-action"]');

  // The phone loses its signal; the driver taps on.
  await context.setOffline(true);
  await ready(page, 'arrived-pickup');
  await main.tap();
  await ready(page, 'departed');
  await main.tap(); // "Departed" by mistake: still at pickup
  const line = page.locator('[data-test="step-done"]');
  await page.waitForFunction(() => document.querySelector('[data-test="step-done"]')?.dataset.step === 'departed');
  assert.match(await line.textContent(), new RegExp(`Departed: ${id}\\. Saved\\.`));
  const undo = line.locator('[data-test="step-undo"]');
  assert.equal(await undo.getAttribute('data-cmd'), 'ospeli_transfers_step_undo');
  const u = await undo.boundingBox(); const m = await main.boundingBox();
  assert.ok(u.height >= 44, `Undo is ${Math.round(u.height)} px tall`);
  assert.ok(u.y >= m.y + m.height, 'Undo is under the step button, never where a second tap lands');
  assert.equal(await noSideways(page), 0, 'no sideways scroll');
  assert.equal(await lastType(page, id), 'transfers.departed');

  await undo.tap();
  await page.waitForFunction(() => /Undone: Departed for trf-\d+\. Tap it again when it happens\./.test(document.querySelector('[data-test="step-done"]')?.textContent || ''));
  assert.equal(await lastType(page, id), 'transfers.step-undone');
  const types = await page.evaluate(async (t) => (await window.ospeli.core.events({ subject: t })).map((e) => e.type), id);
  assert.ok(types.includes('transfers.departed'), 'the step stays in the log');
  await page.waitForSelector('[data-test="next-job"][data-state="at-pickup"]');
  assert.match(await main.textContent(), /^Departed \(wait \d s\)$/, 'the step button is paused again');
  assert.equal(await page.locator('[data-test="steps"] [data-step="departed"].is-done').count(), 0, 'Departed no longer shows a time');

  // Tapped again when the vehicle really leaves; then left: the Undo goes when its time is up.
  await ready(page, 'departed');
  await main.tap();
  await page.waitForFunction(() => document.querySelector('[data-test="step-undo"]'));
  await page.clock.fastForward(5 * 60e3 + 2e3);
  await page.waitForFunction(() => !document.querySelector('[data-test="step-undo"]'));
  assert.equal(await lastType(page, id), 'transfers.departed');
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch|net::/.test(e)), []);
  await context.setOffline(false);
  await context.close();
});

test('390 px: "Handed over" by mistake: the job has gone from the list, Undo stands above the next card and brings it back', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/transfers' });
  await asDriver(page);
  await page.locator('[data-vehicle="asset-vehicle-2"]').tap();
  await page.waitForSelector('[data-test="next-job"][data-state="assigned"]');
  const id = await page.locator('[data-test="next-job"]').getAttribute('data-transfer');
  const main = page.locator('[data-test="main-action"]');
  for (const step of ['arrived-pickup', 'departed', 'arrived-destination', 'handed-over']) { await ready(page, step); await main.tap(); }
  await page.waitForFunction((t) => document.querySelector('[data-test="next-job"]')?.dataset.transfer !== t, id);
  const line = page.locator(`[data-test="step-done"][data-transfer="${id}"]`);
  await line.waitFor();
  assert.match(await line.textContent(), /Handed over: trf-\d+\. Saved\./);
  assert.equal(await noSideways(page), 0);
  await line.locator('[data-test="step-undo"]').tap();
  await page.waitForFunction((t) => { const c = document.querySelector('[data-test="next-job"]'); return c?.dataset.transfer === t && c.dataset.state === 'at-destination'; }, id);
  await ready(page, 'handed-over');
  assert.equal(await lastType(page, id), 'transfers.step-undone');
  assert.deepEqual(errors, []);
  await context.close();
});
