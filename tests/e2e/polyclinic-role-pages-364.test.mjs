// ospeli/ospeli#364 (blocker): every page on a polyclinic role's own short menu (pilot pack P15,
// modules/departments.js ROLE_HOME.polyclinic) works for that role. Before this fix, Feedback was on
// the clinic receptionist's 4-page menu (and the appointments scheduler's, and the outpatient
// manager's) but opened on "<role> does not use patient feedback".
// - Sweep: at Example Polyclinic, on a 390 x 844 phone, each of clinic receptionist, appointments
//   scheduler (booking clerk), clinic nurse and outpatient manager opens every page on its short
//   menu; the test fails on any "does not use" text or "no rights" notice.
// - P10 service recovery at the polyclinic front desk: the clinic receptionist logs a concern
//   "Sorted out on the spot" with what was done; the event is in the log with her role.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { ROLE_HOME } from '../../web/app/modules/departments.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning clinics running
const ROLES = ['clinic-receptionist', 'booking-clerk', 'clinic-nurse', 'outpatient-manager'];
const phone = () => openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
const drawn = (page) => page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
async function go(page, hash) {
  if ((await page.evaluate(() => document.documentElement.dataset.route)) === hash) return page.waitForSelector('#main');
  const n = await drawn(page);
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([x, was]) => document.documentElement.dataset.route === x && Number(document.documentElement.dataset.drawn || 0) > was, [hash, n]);
}

test('#364 at 390 px: every page on each polyclinic role\'s short menu opens for that role, with no "does not use"', async () => {
  const { context, page, errors } = await phone();
  const refused = [];
  for (const role of ROLES) {
    const menu = ROLE_HOME.polyclinic[role]?.menu;
    assert.ok(menu?.length, `${role} has a short menu`);
    await setRole(page, role);
    for (const id of menu) {
      await go(page, `#/${id}`);
      // A page draws its body after it loads its data: wait for the main area to settle.
      await page.waitForFunction(() => (document.querySelector('#main')?.textContent || '').trim().length > 40);
      await page.waitForTimeout(150);
      const text = await page.evaluate(() => document.querySelector('#main').innerText);
      const notice = await page.locator('#main [data-test="no-rights"]').count();
      if (/does not use/i.test(text) || notice) refused.push(`${role} on ${id}: ${(text.match(/[^\n]*does not use[^\n]*/i) || ['no-rights notice'])[0].trim()}`);
    }
  }
  assert.deepEqual(refused, [], 'a page on a role\'s own menu refuses it');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#364 at 390 px: the clinic receptionist logs a concern "Sorted out on the spot" with what was done; the log has her role', async () => {
  const { context, page, errors } = await phone();
  await setRole(page, 'clinic-receptionist');
  await go(page, '#/feedback');
  await page.waitForSelector('[data-test="log-form"]');
  await page.locator('.fb-pick', { hasText: 'Concern' }).tap();
  await page.locator('.fb-pick', { hasText: 'Waiting' }).first().tap();
  await page.locator('label[for="fb-resolved"]').tap();
  assert.ok(await page.locator('[data-test="fb-done"]').isVisible(), 'asks what was done');
  // #382: what was done is a pick from the theme's list, not typed; and whether they left satisfied.
  await page.locator('[data-test="fb-done"] .fb-pick', { hasText: 'Explained the wait' }).tap();
  await page.locator('[data-test="fb-done"] .fb-pick', { hasText: /^Yes$/ }).tap();
  await page.locator('[data-cmd="ospeli_experience_complaint_log"]').tap();
  await page.waitForFunction(() => /^Saved: FB-\d{5}/.test(document.querySelector('[data-test="log-status"]')?.textContent || ''));
  const evs = await page.evaluate(async () => {
    const closed = (await window.ospeli.core.events({ type: 'feedback.closed' })).at(-1);
    const all = await window.ospeli.core.events({ subject: closed.subject });
    return all.map((e) => [e.type, e.actorRole, e.data?.onTheSpot ?? null, e.data?.whatWasDone ?? null, e.data?.kind ?? null]);
  });
  assert.deepEqual(evs, [
    ['feedback.logged', 'clinic-receptionist', null, null, 'concern'],
    ['feedback.closed', 'clinic-receptionist', true, 'Explained the wait and gave an expected time', null],
  ]);
  assert.deepEqual(errors, []);
  await context.close();
});
