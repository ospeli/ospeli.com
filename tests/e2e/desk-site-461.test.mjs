// ospeli/ospeli#461: own phones at two sites. The Second site's front desk opened the Clinic queue on
// the Main site's clinic every time ("Waiting 0, nobody yet"), because the clinic picked was kept for
// one visit to the page only. The phone now keeps the clinic last picked (its site and service, never
// a patient) and opens on that site's clinic today.
// done_when (#461), 390x844:
// 1. Own set-up with two sites; add a walk-in to the Second site's clinic; open Now, then Clinic queue:
//    the queue shows the Second site's clinic and the walk-in. Fails if it shows the Main site's clinic.
// 2. The same after a reload of the app.
// 3. A phone that has never tapped at either site still opens on the first clinic running now.
// Synthetic data only: the own set-up's default names (Main site, Second site).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-09T08:12:00Z'; // a Monday, 08:12 on a phone set to UTC: inside 08:00-16:00
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"] [data-test="clinic"]'), null, { timeout: 60000 });
const shown = (page) => page.evaluate(() => {
  const c = document.querySelector('#main [data-test="clinic"]');
  return { session: c?.dataset.session || null, name: (c?.querySelector('h2')?.textContent || '').replace(/\s+/g, ' '),
    arrived: [...document.querySelectorAll('#main [data-test="here-now"] .cl-row[data-state="arrived"]')].map((r) => r.dataset.appointment) };
});

async function ownSetup(page) {
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);
}

test('done_when 1 and 2 (#461) at 390x844: the Second site desk adds a walk-in; Now, then Clinic queue, opens on the Second site with the walk-in, and again after a reload', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await ownSetup(page);
  const first = await shown(page);
  assert.match(first.name, /Main site/, `a phone that never picked opens on the first site's clinic (${first.name})`);

  // The Second site's desk: Add a patient here now > General medicine, Second > Walk-in: arrived now.
  await read(page); await page.locator('#main [data-test="add-here"]').tap();
  await page.waitForSelector('#main [data-test="add-panel"]');
  const second = page.locator('#main [data-test="add-clinic"][data-service="general-medicine"]', { hasText: 'Second' });
  assert.equal(await second.count(), 1, 'one General medicine clinic at the Second site');
  const secondSession = await second.getAttribute('data-session');
  await read(page); await second.tap();
  await read(page); await page.locator('#main [data-test="add-walk-in"]').tap();
  await page.waitForFunction((s) => document.querySelector('#main [data-test="clinic"]')?.dataset.session === s
    && document.querySelectorAll('#main [data-test="here-now"] .cl-row[data-state="arrived"]').length === 1, secondSession);
  const added = await shown(page);
  assert.equal(added.arrived.length, 1);

  // Mon 08:30: Now, then back to Clinic queue.
  await page.clock.setSystemTime(new Date('2026-11-09T08:30:00Z'));
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home' && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);
  let back = await shown(page);
  assert.equal(back.session, secondSession, `opens on the Second site's clinic, not ${back.name}`);
  assert.match(back.name, /Second site/);
  assert.deepEqual(back.arrived, added.arrived, 'the walk-in is on the first screen');

  // The same after a reload of the app.
  await page.reload();
  await onQueue(page);
  back = await shown(page);
  assert.equal(back.session, secondSession, `after a reload: the Second site's clinic, not ${back.name}`);
  assert.deepEqual(back.arrived, added.arrived, 'after a reload: the walk-in is on the first screen');

  // Nothing about a patient is kept for this: only the site and the service.
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('ospeli-clinic-pick') || 'null'));
  assert.deepEqual(Object.keys(kept || {}).sort(), ['placeId', 'service']);
  assert.equal(kept.service, 'general-medicine');
  assert.deepEqual(errors, []);
  await context.close();
});

test('done_when 3 (#461) at 390x844: a phone that has never tapped at either site still opens on the first clinic running now', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await ownSetup(page);
  const first = await shown(page);
  assert.ok(first.session, 'a clinic is shown, not nothing');
  assert.match(first.name, /Main site/);
  await page.reload();
  await onQueue(page);
  assert.equal((await shown(page)).session, first.session, 'unchanged after a reload');
  assert.equal(await page.evaluate(() => localStorage.getItem('ospeli-clinic-pick')), null, 'nothing kept until a person picks');
  assert.deepEqual(errors, []);
  await context.close();
});
