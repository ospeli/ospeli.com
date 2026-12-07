// ospeli/ospeli#400 and #402: after a clinic's own setup (P23) the queue is empty, and the Clinic
// receptionist at the front desk puts today's patients on it from the queue screen itself.
// done_when (#400): at 390x844 the receptionist puts a patient code on today's queue as arrived
// (walk-in or booked) from the queue screen, in 3 taps or fewer, and the patient then shows
// "Waiting 0 min". Fails if the receptionist has to change role or screen.
// done_when (#402): a walk-in shows under "Here now" with the arrival time of the tap, with a new
// code and no name, and no made-up booked time; the same for a booked patient (from the site's own
// list for the day: the booked time on it), 3 taps or fewer each; P18 counts the wait from that tap.
// Taps are counted honestly: every tap counts. Synthetic data only: the own setup's default names.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, 14:00 on a phone set to UTC: inside 08:00-16:00
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const where = (page) => page.evaluate(() => ({ role: document.documentElement.dataset.role, route: document.documentElement.dataset.route, hash: location.hash }));
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import(new URL('core/commands.js', location.href).href);
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const appointments = (page) => page.evaluate(async () => {
  const evs = await window.ospeli.core.events({ type: ['appointment.booked', 'appointment.arrived', 'code.opened'] });
  return evs.map((e) => ({ type: e.type, subject: e.subject, at: e.at, role: e.actorRole, slotTime: e.data?.slotTime ?? null, bookedFrom: e.data?.bookedFrom ?? null, source: e.data?.source ?? null, code: e.data?.code ?? null }));
});

test('done_when (#400, #402) at 390x844: after own setup the receptionist adds a walk-in and a booked patient from the queue, 3 taps each, both "Waiting 0 min"; P18 counts from the tap', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  // Own setup (P23), defaults accepted: Main site and Second site, three clinics, Monday to Friday 08:00-16:00.
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);
  await page.waitForSelector('#main [data-test="queue-empty"]');
  assert.equal(await page.textContent('#main [data-test="queue-empty"]'), 'Nobody else is booked to come.', 'the own setup has no example bookings');
  const start = await where(page);
  assert.equal(start.role, 'clinic-receptionist');

  // 1. A walk-in, here now.
  let taps = 0;
  const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); taps += 1; };
  await tap('#main [data-test="add-here"]');
  await page.waitForSelector('#main [data-test="add-panel"]');
  await tap('#main [data-test="add-clinic"][data-service="general-medicine"]');
  await tap('#main [data-test="add-walk-in"]');
  await page.waitForSelector('#main [data-test="here-now"] .cl-row[data-state="arrived"]');
  assert.ok(taps <= 3, `walk-in in ${taps} taps`);
  const walk = page.locator('#main [data-test="here-now"] .cl-row[data-state="arrived"]').first();
  const walkText = (await walk.textContent()).replace(/\s+/g, ' ');
  assert.match(walkText, /Patient P\d+/, 'a code, never a name');
  // stack-p3: #365 (one clinic wait, crew22) words the queue's wait from the Arrived tap in seconds:
  // a wait under a minute reads "under 1 min since arriving", where #400 was built on "0 min". Same rule, newer words.
  assert.match(walkText, /Waiting under 1 min since arriving/);
  assert.match(walkText, /Waiting under 1 min since arriving · walk-in, arrived 14:0\d/, 'the arrival time of the tap');
  assert.doesNotMatch(walkText, /booked \d\d:\d\d/, 'no made-up booked time');
  assert.deepEqual(await where(page), start, 'same role, same screen');

  let evs = await appointments(page);
  const walkBooked = evs.filter((e) => e.type === 'appointment.booked');
  assert.equal(walkBooked.length, 1);
  assert.equal(walkBooked[0].slotTime, null, 'a walk-in is not given a slot');
  assert.equal(walkBooked[0].bookedFrom, 'walk-in');
  assert.equal(walkBooked[0].role, 'clinic-receptionist');
  const walkArrived = evs.find((e) => e.type === 'appointment.arrived' && e.subject === walkBooked[0].subject);
  assert.ok(walkArrived, 'marked arrived');
  assert.ok(Math.abs(Date.parse(walkArrived.at) - Date.parse(CLOCK)) < 5 * 60e3, `arrived now (${walkArrived.at})`);
  assert.equal(evs.find((e) => e.type === 'code.opened' && e.subject === walkBooked[0].code)?.source, 'walk-in', 'a new code, opened as a walk-in');

  // 2. A booked patient from the site's own list for the day: booked 14:30, here now (early).
  taps = 0;
  await tap('#main [data-test="add-here"]');
  await page.waitForSelector('#main [data-test="add-panel"]');
  await tap('#main [data-test="add-clinic"][data-service="general-medicine"]');
  await tap('#main [data-test="add-booked"][data-slot="14:30"]');
  await page.waitForFunction(() => document.querySelectorAll('#main [data-test="here-now"] .cl-row[data-state="arrived"]').length === 2);
  assert.ok(taps <= 3, `booked patient in ${taps} taps`);
  evs = await appointments(page);
  const booked = evs.filter((e) => e.type === 'appointment.booked').find((e) => e.subject !== walkBooked[0].subject);
  assert.equal(booked.slotTime, '14:30');
  assert.notEqual(booked.code, walkBooked[0].code, 'each patient a new code');
  const row = page.locator(`#main [data-test="here-now"] .cl-row[data-appointment="${booked.subject}"]`);
  const rowText = (await row.textContent()).replace(/\s+/g, ' ');
  assert.match(rowText, /Waiting under 1 min since arriving · booked 14:30, arrived 14:0\d/);
  assert.deepEqual(await where(page), start, 'same role, same screen');

  // The panel is usable on a phone: no sideways scroll, targets at least 44 px.
  await read(page);
  await page.locator('#main [data-test="add-here"]').tap();
  await page.waitForSelector('#main [data-test="add-panel"]');
  await page.locator('#main [data-test="add-clinic"][data-service="general-medicine"]').first().tap();
  const faults = await page.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('sideways scroll');
    for (const n of document.querySelectorAll('#main [data-test="add-panel"] button')) {
      const r = n.getBoundingClientRect();
      if (r.width && (r.height < 43.5 || r.width < 43.5)) out.push(`${n.textContent.trim()}: ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out;
  });
  assert.deepEqual(faults, []);

  // 3. P18 counts the walk-in's wait from that Arrived tap: called in 12 minutes later.
  await page.clock.fastForward(12 * 60e3);
  await run(page, 'ospeli_slots_step', { appointmentId: walkBooked[0].subject, step: 'called' }, 'clinic-nurse');
  const sum = await run(page, 'ospeli_clinics_day_summary', {}, 'outpatient-manager');
  const site = sum.siteMeasures.sites.find((s) => s.name === 'Main site');
  assert.equal(site.seen, 1);
  const calledAt = (await page.evaluate(async () => (await window.ospeli.core.events({ type: 'appointment.called' })).map((e) => e.at)))[0];
  const want = Math.floor(Date.parse(calledAt) / 1000) - Math.floor(Date.parse(walkArrived.at) / 1000);
  assert.equal(site.waitToBeSeenMedianSec, want, 'wait from the Arrived tap to the call');
  assert.ok(want >= 12 * 60 && want < 14 * 60, `about 12 minutes (${want} s)`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the receptionist opens a code only for a patient here now, cannot book one into another day or book for the waiting list, and an agent cannot record one', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  const out = await page.evaluate(async () => {
    const { runCommand } = await import(new URL('core/commands.js', location.href).href);
    const core = window.ospeli.core;
    const sessions = (await runCommand(core, 'ospeli_slots_sessions', { sessionType: 'clinic', from: '2026-11-10', to: '2026-11-12', limit: 50 }, { type: 'human', role: 'clinic-receptionist' })).sessions;
    const today = sessions.find((s) => s.date === '2026-11-10');
    const tomorrow = sessions.find((s) => s.date === '2026-11-11' && s.service === today.service);
    const { code } = await runCommand(core, 'ospeli_codes_open', { kind: 'outpatient-referral', service: today.service, source: 'walk-in', hereNow: true }, { type: 'human', role: 'clinic-receptionist' });
    const tryIt = async (input, actor) => { try { await runCommand(core, 'ospeli_slots_book', input, actor); return 'done'; } catch (e) { return e.code; } };
    const tryOpen = async (input) => { try { await runCommand(core, 'ospeli_codes_open', input, { type: 'human', role: 'clinic-receptionist' }); return 'done'; } catch (e) { return e.code; } };
    return {
      openForList: await tryOpen({ kind: 'outpatient-referral', service: today.service, source: 'referral' }),
      tomorrow: await tryIt({ sessionId: tomorrow.id, code, slotType: 'new', bookedFrom: 'walk-in', arrivedNow: true }, { type: 'human', role: 'clinic-receptionist' }),
      notHere: await tryIt({ sessionId: today.id, slotTime: '15:00', code, slotType: 'new', bookedFrom: 'referral' }, { type: 'human', role: 'clinic-receptionist' }),
      noSlot: await tryIt({ sessionId: today.id, code, slotType: 'new', bookedFrom: 'referral', arrivedNow: true }, { type: 'human', role: 'clinic-receptionist' }),
      agent: await tryIt({ sessionId: today.id, code, slotType: 'new', bookedFrom: 'walk-in', arrivedNow: true }, { type: 'agent', role: 'clinic-receptionist', agent: 'test-agent' }),
    };
  });
  assert.deepEqual(out, { openForList: 'forbidden', tomorrow: 'conflict', notHere: 'forbidden', noSlot: 'invalid-input', agent: 'forbidden' });
  assert.deepEqual(errors, []);
  await context.close();
});
