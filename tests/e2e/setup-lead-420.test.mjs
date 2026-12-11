// ospeli/ospeli#420 (hospitality r12, 11 Dec): every phone came out of a clinic's own setup as the Clinic
// receptionist, including the clinic lead's own phone, so the lead had to change the role under Me to
// write the monthly report's action sentence. done_when: after "Set up your own clinic" (not from a file)
// Me shows Outpatient manager, or set-up asks "Is this the lead's phone?" in one tap. The last step now
// asks "Who uses this phone?": the phone's role now is picked (a desk phone taps nothing; setup-role-420
// pins that), and the lead taps once. Synthetic data only: the default site names.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, 14:00 on a phone set to UTC: inside 08:00-16:00
const newPhone = (width, height) => openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });

async function toLastStep(page) {
  const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); };
  await tap('#dock [data-dock="me"]');
  await page.waitForSelector('#main [data-test="me-own-setup"]');
  await tap('#main [data-test="me-own-setup"]');
  for (const s of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${s}"]`);
    await tap('#main [data-test="own-next"]');
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  return tap;
}

for (const [width, height] of [[390, 844], [360, 640]]) {
  test(`done_when (#420 r12) at ${width}x${height}: a fresh phone's own setup asks who uses it; one tap on the clinic lead finishes as the Outpatient manager, and Me says so after a reload`, async () => {
    const { context, page, errors } = await newPhone(width, height);
    await page.waitForSelector('#main .cl[data-screen="queue"]');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist', 'a fresh phone opens as the Clinic receptionist (P1)');
    const tap = await toLastStep(page);

    // The question: the phone's role now is picked; the lead is one tap.
    const picks = page.locator('#main [data-test="own-phone-role"]');
    assert.equal(await picks.count(), 2);
    assert.deepEqual(await picks.evaluateAll((bs) => bs.map((b) => [b.dataset.role, b.getAttribute('aria-pressed')])),
      [['clinic-receptionist', 'true'], ['outpatient-manager', 'false']]);
    assert.match(await page.locator('#main [data-test="own-phone"]').innerText(), /Who uses this phone\?/);
    assert.match(await picks.nth(1).innerText(), /clinic lead \(Outpatient manager\)/);
    for (const b of await picks.all()) {
      await b.scrollIntoViewIfNeeded();
      const box = await b.boundingBox();
      assert.ok(box.height >= 44 && box.width >= 44, `the pick is a 44 px target (${box.width}x${box.height})`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll on the last step');

    await tap('#main [data-test="own-phone-role"][data-role="outpatient-manager"]');
    assert.equal(await picks.nth(1).getAttribute('aria-pressed'), 'true');
    await tap('#main [data-test="own-finish"]');
    await onQueue(page);

    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'outpatient-manager', 'the lead\'s phone finishes as the Outpatient manager');
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'outpatient-manager', 'still the lead\'s after a reload');
    await page.evaluate(() => { location.hash = '#/me'; });
    await page.waitForSelector('#main #role-select');
    assert.equal(await page.locator('#main #role-select').inputValue(), 'outpatient-manager', 'Me shows Outpatient manager');

    // The setup and the long-wait setting are still the Outpatient manager's in the log (#394).
    const log = await page.evaluate(async () => {
      const c = window.ospeli.core;
      return { limit: (await c.events({ type: 'clinics.wait-limit-set' })).map((e) => e.actorRole),
        setup: (await c.auditLog()).filter((a) => a.action === 'setup.finished').map((a) => a.actorRole) };
    });
    assert.deepEqual(log, { limit: ['outpatient-manager'], setup: ['outpatient-manager'] });
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('#420 r12: tapping the lead, then the phone\'s own role again, finishes with the role it had (the pick is undone, not kept)', async () => {
  const { context, page, errors } = await newPhone(390, 844);
  await page.waitForSelector('#main .cl[data-screen="queue"]');
  const tap = await toLastStep(page);
  await tap('#main [data-test="own-phone-role"][data-role="outpatient-manager"]');
  await tap('#main [data-test="own-phone-role"][data-role="clinic-receptionist"]');
  await tap('#main [data-test="own-finish"]');
  await onQueue(page);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist');
  assert.deepEqual(errors, []);
  await context.close();
});
