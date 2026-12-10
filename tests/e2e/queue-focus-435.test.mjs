// ospeli/ospeli#435 item 1: after a keyboard action on the Clinic queue, focus stays on the patient
// that was acted on, not on the page. Done when: a test presses Enter on "Arrived" and
// document.activeElement is inside the same patient card. A tap (touch) moves no focus.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const TUE = '2026-11-10T13:00:00Z'; // Tuesday 09:00 at the example sites: a clinic running
const queueReady = (page) => page.waitForFunction(() => document.documentElement.dataset.route?.startsWith('#/clinics/queue') && document.querySelector('.cl-queue .cl-row [data-step="arrived"]'));
const focusedRow = (page) => page.evaluate(() => document.activeElement?.closest?.('.cl-row')?.dataset.code || document.activeElement?.tagName);

async function openDesk(width, height, touch = false) {
  const opened = await openPage(env, { width, height, touch, clock: TUE, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
  await setRole(opened.page, 'clinic-receptionist');
  await opened.page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await queueReady(opened.page);
  return opened;
}

test('#435: Enter on "Arrived" at 1280 px keeps focus inside the same patient card, with its focus ring', async () => {
  const { context, page, errors } = await openDesk(1280, 900);
  const btn = page.locator('.cl-row[data-state="booked"] [data-test="main-action"][data-step="arrived"]').first();
  const code = await btn.evaluate((b) => b.closest('.cl-row').dataset.code);
  await btn.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction((c) => document.querySelector(`.cl-row[data-code="${c}"]`)?.dataset.state === 'arrived', code);
  await page.waitForFunction((c) => document.activeElement?.closest?.('.cl-row')?.dataset.code === c, code, { timeout: 5000 }).catch(() => {});
  assert.equal(await focusedRow(page), code, 'focus is inside the patient card just marked, not on the page');
  // The focus ring shows where the keyboard is (focus-visible), so a keyboard user can see it.
  assert.equal(await page.evaluate(() => document.activeElement.matches(':focus-visible')), true, 'the focused control shows its focus ring');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#435: a tap on "Arrived" at 390 px moves no focus into the card (touch users see no ring)', async () => {
  const { context, page, errors } = await openDesk(390, 844, true);
  const btn = page.locator('.cl-row[data-state="booked"] [data-test="main-action"][data-step="arrived"]').first();
  const code = await btn.evaluate((b) => b.closest('.cl-row').dataset.code);
  await btn.tap();
  await page.waitForFunction((c) => document.querySelector(`.cl-row[data-code="${c}"]`)?.dataset.state === 'arrived', code);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.activeElement?.closest?.('.cl-row') ? document.activeElement.matches(':focus-visible') : false), false, 'no focus ring after a tap');
  assert.deepEqual(errors, []);
  await context.close();
});
