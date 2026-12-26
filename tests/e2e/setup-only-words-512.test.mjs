// ospeli/ospeli#512 in the browser, at 360x640: a phone that ran its own set-up and has no tap saves a
// set-up-only weekly file from the Data page. On the site lead's phone (Outpatient manager) it says to
// send the file to the other phones; on a front-desk phone (Clinic receptionist) it says to give it to the
// site lead for the set-up check (RUNBOOK 2.6, #497 item 3). Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-30T14:00:00Z';
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const phone = () => openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });

async function setUpOwn(p) {
  await p.evaluate(() => { location.hash = '#/welcome/own/sites'; });
  for (const step of ['sites', 'hours', 'clinics']) {
    await p.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
    await read(p); await p.locator('#main [data-test="own-next"]').tap();
  }
  await p.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await read(p); await p.locator('#main [data-test="own-finish"]').tap();
  await p.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
}

async function saveSetupOnly(p) {
  await p.evaluate(() => { location.hash = '#/data'; });
  await p.waitForFunction(() => document.documentElement.dataset.route === '#/data' && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
  await p.waitForSelector('#main [data-test="week-save"]', { timeout: 30000 });
  await read(p);
  await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.locator('#main [data-test="week-save"]').tap()]);
  await p.waitForSelector('#main [data-test="week-status"][data-setup-only="true"]');
  return (await p.textContent('#main [data-test="week-status"]')).trim();
}

for (const [role, expected, not] of [
  ['clinic-receptionist', /Give it to the site lead for the set-up check\.$/, /Send it to the other phones/],
  ['outpatient-manager', /Send it to the other phones: each one taps "Take the set-up from a weekly file" when it is set up\.$/, /Give it to the site lead/],
]) {
  test(`#512: a ${role} phone's set-up-only save names the right next step`, { timeout: 5 * 60e3 }, async () => {
    const one = await phone();
    try {
      const p = one.page;
      await setUpOwn(p);
      await setRole(p, role);
      const said = await saveSetupOnly(p);
      assert.match(said, /^Saved the set-up only: no walks and no clinic taps yet\./);
      assert.match(said, expected);
      assert.doesNotMatch(said, not);
    } finally { await one.context.close(); }
  });
}
