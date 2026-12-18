// ospeli/ospeli#383 (hospitality re-review r5): a cleaner's phone that finished a clinic's own set-up
// landed on the Clinic queue, though a cold open takes the cleaner to My team's jobs. done_when: a
// cleaner phone finishing own set-up lands on My team's jobs. The clinic roles still land on the queue
// (setup-lead-420). Synthetic data only: the default site names.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';
import { OWN_PILOT } from '../../web/app/core/own-setup.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);

test('done_when (#383 r5) at 390x844: a cleaner phone finishing own set-up lands on My team\'s jobs, not the Clinic queue', { skip: OWN_PILOT && 'the pilot build (OWN_PILOT) has no cleaner role or cleaning pages' }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForSelector('#main .cl[data-screen="queue"]');
  await setRole(page, 'cleaner');
  const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); };
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('#main [data-test="me-own-setup"]');
  await tap('#main [data-test="me-own-setup"]');
  for (const s of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${s}"]`);
    await tap('#main [data-test="own-next"]');
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await tap('#main [data-test="own-finish"]');
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && /^#\/support/.test(document.documentElement.dataset.route || ''), null, { timeout: 60000 });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'cleaner', 'the phone stays the cleaner\'s');
  assert.equal(await page.locator('#main .cl[data-screen="queue"]').count(), 0, 'not the Clinic queue');
  const setup = await page.evaluate(async () => (await window.ospeli.core.auditLog()).filter((a) => a.action === 'setup.finished').map((a) => a.data?.firstPage ?? null));
  assert.deepEqual(errors, []);
  await context.close();
  assert.ok(setup.length === 1, 'one set-up recorded');
});
