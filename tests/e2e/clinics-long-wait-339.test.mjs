// Pilot pack P9 (ospeli/ospeli#339) in the app: the front-desk long-wait prompt on a 390 x 844 touch
// screen. A patient who arrived 45 minutes ago, with the limit at its default (30 minutes, an example
// setting), shows "Check in with them" on their queue row (mango, not an alarm); tapping it records
// a clinics.checked-in-with entry in the event log with the role and the wait at that time; the row
// then says "Checked 0 min ago", and the tap can be undone. A patient waiting under the limit shows
// no prompt. Synthetic data only.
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

test('done_when (#339) at 390 x 844: a 45 min wait shows "Check in with them"; the tap is in the log; under the limit, no prompt', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '' });
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  // setRole leaves the phone on #/clinics, whose queue is already on screen: wait until the queue
  // opened at #/clinics/queue is the one drawn (its first read done and its redraws on), or the taps
  // below can land while that read is still out and the open queue never shows them.
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics/queue');
  await page.waitForSelector('[data-test="queue"]');
  const q = await run(page, 'ospeli_clinics_queue', {}, 'clinic-receptionist');
  const [first, second] = q.patients.filter((p) => p.state === 'booked');
  assert.ok(first && second, 'two booked patients in the clinic running now');
  assert.equal((await run(page, 'ospeli_slots_step', { appointmentId: first.appointmentId, step: 'arrived' }, 'clinic-receptionist')).status, 'done');
  await page.clock.fastForward(35 * 60e3);
  assert.equal((await run(page, 'ospeli_slots_step', { appointmentId: second.appointmentId, step: 'arrived' }, 'clinic-receptionist')).status, 'done');
  await page.clock.fastForward(10 * 60e3); // first: 45 min; second: 10 min
  const rowA = page.locator(`li[data-appointment="${first.appointmentId}"]`);
  const rowB = page.locator(`li[data-appointment="${second.appointmentId}"]`);
  // The queue redraws every minute; wait for the drawing at 45 minutes.
  await page.waitForFunction((id) => /^Waiting 45 min/.test(document.querySelector(`li[data-appointment="${id}"] [data-test="wait"]`)?.textContent || ''), first.appointmentId);
  const btn = rowA.locator('[data-test="check-in"]');
  await btn.waitFor();
  assert.equal((await btn.textContent()).trim(), 'Check in with them');
  assert.match(await rowA.locator('[data-test="wait"]').textContent(), /^Waiting 45 min/);
  assert.equal(await rowB.locator('[data-test="check-in"]').count(), 0, 'a 10 min wait shows no prompt');
  const box = await btn.boundingBox();
  assert.ok(box.height >= 44, `the prompt is a 44 px target (${box.height})`);
  const look = await btn.evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).borderColor, size: parseFloat(getComputedStyle(el).fontSize) }));
  assert.ok(look.size >= 15, `text at least 15 px (${look.size})`);
  assert.ok([look.bg, look.border].some((c) => /238, 155, 0/.test(c)) || /mango|238/.test(JSON.stringify(look)), `mango, not coral: ${JSON.stringify(look)}`);
  assert.ok(![look.bg, look.border].some((c) => /224, 88, 62/.test(c)), 'not the coral alarm');

  await btn.tap();
  await rowA.locator('[data-test="checked"]').waitFor();
  assert.equal((await rowA.locator('[data-test="checked"]').textContent()).trim(), 'Checked 0 min ago');
  assert.equal(await rowA.locator('[data-test="check-in"]').count(), 0, 'the prompt is gone until another full limit');
  const evs = await page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => [e.type, e.actorRole, e.data?.waitMinutes ?? null]), first.appointmentId);
  assert.deepEqual(evs.at(-1), ['clinics.checked-in-with', 'clinic-receptionist', 45], 'the tap is in the log with the role and the wait');

  // Undo, as the module's other taps have: both entries stay in the log and the prompt is back.
  await rowA.locator('[data-test="check-in-undo"]').tap();
  await rowA.locator('[data-test="check-in"]').waitFor();
  const types = await page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => e.type).slice(-2), first.appointmentId);
  assert.deepEqual(types, ['clinics.checked-in-with', 'clinics.check-in-undone']);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the outpatient manager sets the limit on Clinic day (an example setting, not a standard)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '' });
  await setRole(page, 'outpatient-manager');
  await page.evaluate(() => { location.hash = '#/clinics/summary'; });
  // The card can be on the page being swapped out: wait for Clinic day to be the page drawn (LESSONS, 10 Dec).
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics/summary');
  const card = page.locator('[data-test="wait-limit"]');
  await card.waitFor();
  assert.match(await card.textContent(), /30 min/);
  assert.match(await card.textContent(), /example setting, not a standard/i);
  await card.locator('[data-minutes="45"]').tap();
  await page.waitForFunction(() => document.querySelector('[data-test="wait-limit"] [data-minutes="45"]')?.getAttribute('aria-pressed') === 'true');
  const e = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'clinics.wait-limit-set' })).at(-1));
  assert.deepEqual([e.actorRole, e.data.minutes], ['outpatient-manager', 45]);
  assert.deepEqual(errors, []);
  await context.close();
});
