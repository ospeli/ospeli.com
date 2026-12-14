// Who holds the AI helpers off switch, on a phone at 390x844 (ospeli/ospeli#415, Rule 5). At Example
// Polyclinic and at a clinic's own setup (P23) the Outpatient manager can turn AI helpers on and off
// on the AI helpers page, and Now and the shift handover say "AI helpers turned on by <role> at
// <time>" (and "turned off by"). A role, never a person. Off by default. Example General Hospital
// keeps the Operations manager or COO. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { POLYCLINIC_ROLES, ROLES } from '../../web/app/core/model.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const PHONE = { width: 390, height: 844, touch: true, clock: CLOCK, locale: 'en-GB', timezoneId: 'UTC' };
const CLINIC_NAMES = ROLES.filter((r) => POLYCLINIC_ROLES.includes(r.id)).map((r) => r.name);
const go = async (page, hash, sel) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForSelector(sel); };

// The switch as the Outpatient manager: Off by default, turned on with one tap and one confirm, then
// shown on Now and the handover; turned off again and shown so.
async function clinicSwitch(page) {
  page.on('dialog', (d) => d.accept());
  await setRole(page, 'outpatient-manager');
  await go(page, '#/agents', '[data-test="agents-dial"]');
  assert.equal(await page.getAttribute('[data-test="agents-dial"]', 'data-dial-now'), 'off', 'AI is Off by default');
  assert.equal(await page.isDisabled('[data-dial="advise"]'), false, 'the Outpatient manager can change the switch');
  assert.equal(await page.locator('[data-test="agents-readonly"]').count(), 0);
  await page.locator('[data-dial="advise"]').tap();
  await page.waitForSelector('[data-test="agents-dial"][data-dial-now="advise"]');
  await page.waitForSelector('[data-test="agents-changed"]');
  assert.match(await page.textContent('[data-test="agents-changed"]'), /AI helpers turned on by Outpatient manager at \d\d:\d\d/);

  // Another role on the clinic's list sees who holds it, by role.
  await setRole(page, 'clinic-receptionist');
  await go(page, '#/agents', '[data-test="agents-readonly"]');
  const ro = await page.textContent('[data-test="agents-readonly"]');
  assert.match(ro, /Outpatient manager/);
  const named = CLINIC_NAMES.filter((n) => ro.includes(n));
  assert.ok(named.length >= 1, 'the page names a polyclinic role that holds the switch');
  assert.doesNotMatch(ro, /COO/, 'no holder outside the polyclinic\'s list');

  await go(page, '#/home', '[data-test="now-ai-change"]');
  assert.match(await page.textContent('[data-test="now-ai-change"]'), /^AI helpers turned on by Outpatient manager at \d\d:\d\d/);
  await go(page, '#/home/handover', '[data-test="handover-ai"]');
  assert.match(await page.textContent('[data-test="handover-ai"]'), /^AI helpers turned on by Outpatient manager at \d\d:\d\d/);
  if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/ai-switch-handover-390.png`, fullPage: true });

  await setRole(page, 'outpatient-manager');
  await go(page, '#/agents', '[data-dial="off"]:not([disabled])');
  await page.locator('[data-dial="off"]').tap();
  await page.waitForSelector('[data-test="agents-dial"][data-dial-now="off"]');
  await go(page, '#/home', '[data-test="now-ai-change"]');
  assert.match(await page.textContent('[data-test="now-ai-change"]'), /^AI helpers turned off by Outpatient manager at \d\d:\d\d/);
  await go(page, '#/home/handover', '[data-test="handover-ai"]');
  assert.match(await page.textContent('[data-test="handover-ai"]'), /^AI helpers turned off by Outpatient manager at \d\d:\d\d/);
}

test('#415 at 390x844, Example Polyclinic: the Outpatient manager holds the AI helpers switch; Now and the handover say who turned it on and off, by role', async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE, example: 'polyclinic', department: 'outpatients' });
  await clinicSwitch(page);
  assert.deepEqual(errors, []);
  await context.close();
});

test('#415 at 390x844, a clinic\'s own setup: the Outpatient manager holds the switch', async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE, example: null, department: null });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  for (const s of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${s}"]`);
    await page.waitForTimeout(400);
    await page.locator('#main [data-test="own-next"]').tap();
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await page.waitForTimeout(400);
  await page.locator('#main [data-test="own-finish"]').tap();
  await page.waitForFunction(() => document.querySelector('.hospital-name')?.textContent === 'Main site and Second site');
  await clinicSwitch(page);
  assert.deepEqual(errors, []);
  await context.close();
});

test('#415 at 390x844, Example General Hospital: Operations manager or COO, as before; not the Outpatient manager', async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE });
  page.on('dialog', (d) => d.accept());
  await setRole(page, 'outpatient-manager');
  await go(page, '#/agents', '[data-test="agents-readonly"]');
  assert.match(await page.textContent('[data-test="agents-readonly"]'), /Only the Operations manager or COO can change these settings/);
  assert.equal(await page.isDisabled('[data-dial="advise"]'), true);
  await setRole(page, 'coo');
  await go(page, '#/agents', '[data-dial="advise"]:not([disabled])');
  await page.locator('[data-dial="advise"]').tap();
  await page.waitForSelector('[data-test="agents-dial"][data-dial-now="advise"]');
  await go(page, '#/home', '[data-test="now-ai-change"]');
  assert.match(await page.textContent('[data-test="now-ai-change"]'), /^AI helpers turned on by COO at \d\d:\d\d/);
  assert.deepEqual(errors, []);
  await context.close();
});
