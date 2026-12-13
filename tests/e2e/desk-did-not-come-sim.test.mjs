// SIM-1 layer 2 week 1, item 1 (docs/pilot/sim/layer2-week-1.md): on a site's own set-up the queue
// starts empty and "Add a patient here now" marks Arrived, so a booked patient who never came had no
// row and no tap: no-shows went on paper. done_when: at 390x844 on touch, after the own set-up with its
// defaults, the Clinic receptionist records the 08:00 patient on the site's own list who did not come,
// from the queue's add panel, in 4 taps or fewer, without changing role or screen; the queue then
// counts 1 missed, with a new code, "Did not arrive", by the receptionist. A time whose grace has not
// passed is not offered. Synthetic data only: the own set-up's default names.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T09:00:00Z'; // a Tuesday, 09:00 on a phone set to UTC: the 08:00 clinic is an hour in
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const onQueue = (page) => page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });

test('done_when (SIM-1 L2 item 1) at 390x844: the desk records a booked patient who did not come, 4 taps, counted as missed', async () => {
  const { page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);
  const where = () => page.evaluate(() => ({ role: document.documentElement.dataset.role, route: document.documentElement.dataset.route }));
  const start = await where();

  let taps = 0;
  const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); taps += 1; };
  await tap('#main [data-test="add-here"]');
  await tap('#main [data-test="add-clinic"][data-service="general-medicine"]');
  await page.waitForSelector('#main [data-test="add-missed-box"]', { timeout: 10000 });
  await tap('#main [data-test="add-missed-box"] summary');
  const offered = await page.locator('#main [data-test="add-missed"]').evaluateAll((bs) => bs.map((b) => b.dataset.slot));
  assert.ok(offered.includes('08:00'), `08:00 offered: ${offered}`);
  assert.ok(!offered.some((t) => t > '08:45'), `no time whose grace has not passed: ${offered}`);
  await tap('#main [data-test="add-missed"][data-slot="08:00"]');
  assert.ok(taps <= 4, `recorded in ${taps} taps`);

  const missedCount = () => page.evaluate(async () => (await window.ospeli.core.events({ type: 'appointment.no-show' })).length);
  for (let i = 0; i < 50 && await missedCount() !== 1; i++) await page.waitForTimeout(200);
  const evs = await page.evaluate(async () => {
    const out = [];
    for (const type of ['appointment.booked', 'appointment.no-show', 'appointment.arrived']) out.push(...await window.ospeli.core.events({ type }));
    return out.map((e) => ({ type: e.type, subject: e.subject, role: e.actorRole, slotTime: e.data?.slotTime ?? null, reason: e.data?.reason ?? null }));
  });
  const booked = evs.filter((e) => e.type === 'appointment.booked');
  assert.equal(booked.length, 1);
  assert.equal(booked[0].slotTime, '08:00');
  const miss = evs.find((e) => e.type === 'appointment.no-show');
  assert.equal(miss.subject, booked[0].subject);
  assert.equal(miss.reason, 'Did not arrive');
  assert.equal(miss.role, 'clinic-receptionist');
  assert.ok(!evs.some((e) => e.type === 'appointment.arrived'), 'never marked arrived');
  assert.deepEqual(await where(), start, 'same role, same screen');
  await onQueue(page);
  await page.waitForFunction(() => /1 missed/.test(document.querySelector('#main .cl[data-screen="queue"]')?.textContent || ''), null, { timeout: 10000 });
  assert.deepEqual(errors, []);
});
