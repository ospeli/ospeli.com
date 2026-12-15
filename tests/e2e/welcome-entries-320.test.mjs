// ospeli/ospeli#320: the Welcome setup must ask before it replaces a phone that holds a person's
// everyday entries (a job started, a bed step, stock issued). Those are written to the event log
// and leave no row of their own in the audit trail, so the page reads the event log: any event that
// did not come with the example site is an entry made on this phone.
// Example sites only: Example General Hospital and Example Polyclinic are fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const PHONE = { width: 390, height: 844, touch: true };
const LINK = '#/welcome/polyclinic/outpatients/clinic-receptionist';
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const site = (page) => page.textContent('.hospital-name');
const count = (page) => page.evaluate(() => window.ospeli.core.eventCount());
const landed = (page, route) => page.waitForFunction((r) => document.documentElement.dataset.route === r && document.documentElement.dataset.ready === 'true' && !document.querySelector('[data-test="welcome"]'), route, { timeout: 60000 });

test('390 px, a technician started a job, then opens a polyclinic setup link: the warning names the entry and replacing takes two taps', async () => {
  const { context, page, errors } = await openPage(env, PHONE);
  await setRole(page, 'estates-tech');
  await page.evaluate(() => { location.hash = '#/engineering'; });
  const start = page.locator('#main button[data-cmd="ospeli_workorders_start"]').first();
  await start.waitFor();
  const before = await count(page);
  await read(page); await start.tap();
  await waitUntil(page, async (n) => (await window.ospeli.core.eventCount()) === n + 1, before);
  // The audit trail holds no row for the job: only the event log shows it (the gap in #320).
  const rows = await page.evaluate(async () => (await window.ospeli.core.auditLog()).filter((a) => a.actorType === 'human').map((a) => a.action));
  assert.ok(rows.every((a) => ['role.changed', 'department.changed'].includes(a)), `no audit row for the job (${rows.join(', ')})`);

  await page.evaluate((to) => { location.hash = to; }, LINK);
  await page.waitForSelector('#main [data-test="welcome-ready"]');
  assert.match(await page.textContent('[data-test="welcome-swap"]'), /^Anything entered on this phone before will be replaced \(1 entry\)\. This loads Example Polyclinic in place of Example General Hospital\./);
  await read(page); await page.locator('[data-test="welcome-go"]').tap();
  await page.waitForSelector('[data-test="welcome-confirm"]:not([hidden])');
  assert.match(await page.textContent('[data-test="welcome-confirm"]'), /This removes 1 entry from this phone\. To keep them, export first under Me, Data and audit\./);
  assert.equal(await count(page), before + 1, 'the first tap removed nothing');
  assert.equal(await site(page), 'Example General Hospital');
  await read(page); await page.locator('[data-test="welcome-replace"]').tap();
  await landed(page, '#/clinics');
  assert.equal(await site(page), 'Example Polyclinic');
  assert.deepEqual(errors, []);
  await context.close();
});

test('390 px, nothing entered on the phone: the same link still opens in one tap, with no warning', async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE, path: LINK, department: null });
  await page.waitForSelector('#main [data-test="welcome-ready"]');
  assert.match(await page.textContent('[data-test="welcome-swap"]'), /^Loads Example Polyclinic in place of .+\. Example data only\.$/);
  assert.equal(await page.locator('[data-test="welcome-confirm"]').count(), 0);
  await read(page); await page.locator('[data-test="welcome-go"]').tap();
  await landed(page, '#/clinics');
  assert.equal(await site(page), 'Example Polyclinic');
  assert.deepEqual(errors, []);
  await context.close();
});

test('390 px, only a department and a job were chosen (settings, not entries): still one tap', async () => {
  const { context, page, errors } = await openPage(env, PHONE);
  await setRole(page, 'estates-tech');
  await page.evaluate((to) => { location.hash = to; }, LINK);
  await page.waitForSelector('#main [data-test="welcome-ready"]');
  assert.equal(await page.locator('[data-test="welcome-confirm"]').count(), 0);
  assert.match(await page.textContent('[data-test="welcome-swap"]'), /^Loads Example Polyclinic/);
  assert.deepEqual(errors, []);
  await context.close();
});
