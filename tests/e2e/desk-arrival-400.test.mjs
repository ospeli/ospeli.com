// ospeli/ospeli#400 and #402: after a clinic's own setup (P23) the queue is empty, and the front desk
// had no way to put an arriving patient on it. The clinic receptionist's first screen is the queue;
// the outpatient manager needed 6 taps through the Waiting list and got a made-up booked time.
// done_when: at 360, 390 and 1280 px, on a new phone after own setup, as Clinic receptionist, the
// queue offers "Add arriving patient"; at most 3 taps after opening it a patient is on today's queue
// for a clinic running today, arrived now, as a walk-in with no booked time; Call in then works on
// that patient; the audit trail holds one human entry for the add; no sideways scroll; no console
// errors; with the clinics guide off. The outpatient manager can do the same from the queue.
// Synthetic data only: the own setup's default names, and codes Ospeli makes ("Patient P1").
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T10:20:00Z'; // a Tuesday, 10:20 on a phone set to UTC: inside 08:00-16:00
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const step = (page, id) => page.waitForSelector(`#main [data-test="own-step"][data-step="${id}"]`);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]') && !document.querySelector('#main .loading'), null, { timeout: 60000 });
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import(new URL('core/commands.js', location.href).href);
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const auditCount = (page) => page.evaluate(async () => (await window.ospeli.core.auditLog()).length);
const auditSince = (page, n) => page.evaluate(async (k) => (await window.ospeli.core.auditLog()).slice(k).map((a) => ({ action: a.action, actorType: a.actorType, role: a.actorRole ?? a.role ?? a.actor?.role ?? null })), n);
// The add's own controls and rows: 44 px targets, 15 px words, inside the screen; and no sideways scroll at all.
const faults = (page) => page.evaluate(() => {
  const out = [];
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (over > 0) out.push(`sideways scroll ${over}px`);
  const scope = [...document.querySelectorAll('#main [data-test^="walk-in"], #main [data-test="here-now"] li[data-walk-in="true"]')];
  for (const root of scope) {
    for (const n of [root, ...root.querySelectorAll('*')]) {
      if (n.matches('button, a[href], input')) {
        const r = n.getBoundingClientRect();
        if (r.width >= 1 && (r.height < 43.5 || r.width < 43.5)) out.push(`${n.textContent.trim().slice(0, 30) || n.tagName}: ${Math.round(r.width)}x${Math.round(r.height)}`);
        if (r.width >= 1 && (r.left < 0 || r.right > innerWidth)) out.push(`${n.textContent.trim().slice(0, 30)}: off the side`);
      }
      if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`small text: ${n.textContent.trim().slice(0, 30)}`);
    }
  }
  return out;
});
// A phone is tapped; a desktop is clicked.
const press = async (page, sel) => { const l = page.locator(sel).first(); if (page.viewportSize().width < 1000) await l.tap(); else await l.click(); };
const shot = async (page, name) => { try { await page.screenshot({ path: `/tmp/claude-0/shots-400/${name}.png`, fullPage: false }); } catch { /* screenshots are evidence, not the test */ } };

async function ownSetup(page) {
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await step(page, 'sites');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await press(page, `#main [data-test="${s}"]`); }
  await onQueue(page);
}

// Opens "Add arriving patient" and adds one walk-in to the clinic the queue shows. Returns the taps used after opening.
async function addWalkIn(page, tag) {
  await page.waitForSelector('#main [data-test="walk-in-open"]');
  assert.match(await page.textContent('#main [data-test="walk-in-open"]'), /Add arriving patient/);
  await read(page);
  await press(page, '#main [data-test="walk-in-open"]'); // opening it
  await page.waitForSelector('#main [data-test="walk-in-panel"]');
  await shot(page, `${tag}-1-panel`);
  let taps = 0;
  await read(page);
  await press(page, '#main [data-test="walk-in-add"]'); taps += 1;
  await page.waitForSelector('#main [data-test="here-now"] li[data-walk-in="true"][data-state="arrived"]');
  await shot(page, `${tag}-2-added`);
  return taps;
}

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  test(`#400 done_when at ${width}px: after own setup the clinic receptionist adds an arriving walk-in from the queue in at most 3 taps; Call in works; one human audit entry; guide off`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await page.waitForSelector('#main .cl[data-screen="queue"]');
    await ownSetup(page);
    // The guide (the clinics' only AI-style helper) off: everything here works without it.
    await run(page, 'ospeli_clinics_guide_set', { on: false }, 'outpatient-manager');
    await setRole(page, 'clinic-receptionist');
    await onQueue(page);
    const before = await run(page, 'ospeli_clinics_queue', {}, 'clinic-receptionist');
    assert.ok(before.clinic && before.clinic.date === before.date, 'a clinic runs today');
    assert.equal(before.patients.length, 0, 'own setup: the queue starts empty');
    const n = await auditCount(page);

    const taps = await addWalkIn(page, `${width}-receptionist`);
    assert.ok(taps <= 3, `added in ${taps} taps after opening`);
    const row = page.locator('#main [data-test="here-now"] li[data-walk-in="true"]').first();
    const words = await row.textContent();
    assert.match(words, /Patient P\d+/);
    assert.match(words, /[Ww]alk-in/);
    assert.match(words, /Waiting 0 min/);
    assert.match(words, /arrived 10:20/);
    assert.doesNotMatch(words, /booked \d/, 'no booked time is made up');
    assert.deepEqual(await faults(page), []);

    const q = await run(page, 'ospeli_clinics_queue', { sessionId: before.sessionId }, 'clinic-receptionist');
    assert.equal(q.patients.length, 1);
    const p = q.patients[0];
    assert.equal(p.state, 'arrived');
    assert.equal(p.walkIn, true);
    assert.equal(p.slotTime, null, 'a walk-in has no booked time');
    assert.ok(Math.abs(Date.parse(p.arrivedAt) - Date.parse(CLOCK)) < 60e3, `arrived at the tap (${p.arrivedAt})`); // the page clock runs on from CLOCK
    assert.equal(p.clocks.arrived, '10:20');
    assert.equal(p.waitMinutes, 0);
    assert.equal(p.pastBookedMinutes, 0);
    assert.equal(q.clinic.counts.waiting, 1);

    const trail = await auditSince(page, n);
    assert.equal(trail.length, 1, `one audit entry for the add: ${JSON.stringify(trail)}`);
    assert.equal(trail[0].actorType, 'human');

    // Call in then works on that patient (the nurse calls in).
    await setRole(page, 'clinic-nurse');
    await onQueue(page);
    const call = page.locator(`#main li[data-appointment="${p.appointmentId}"] [data-step="called"]`);
    await call.waitFor();
    await read(page);
    if (width < 1000) await call.tap(); else await call.click();
    await page.waitForSelector(`#main li[data-appointment="${p.appointmentId}"][data-state="called"]`);
    const after = await run(page, 'ospeli_clinics_queue', { sessionId: before.sessionId }, 'clinic-nurse');
    assert.equal(after.patients[0].state, 'called');
    await shot(page, `${width}-nurse-called`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('#400/#402: the outpatient manager adds an arriving walk-in from the queue the same way, at 390px', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForSelector('#main .cl[data-screen="queue"]');
  await ownSetup(page);
  await run(page, 'ospeli_clinics_guide_set', { on: false }, 'outpatient-manager');
  await setRole(page, 'outpatient-manager');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; });
  await onQueue(page);
  const n = await auditCount(page);
  const taps = await addWalkIn(page, '390-manager');
  assert.ok(taps <= 3);
  const q = await run(page, 'ospeli_clinics_queue', {}, 'outpatient-manager');
  const p = q.patients.find((x) => x.walkIn);
  assert.ok(p && p.state === 'arrived' && p.slotTime === null);
  const trail = await auditSince(page, n);
  assert.equal(trail.length, 1);
  assert.equal(trail[0].actorType, 'human');
  assert.deepEqual(await faults(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('#400: a role that does not work the desk is not offered the add (clinic nurse, booking clerk)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForSelector('#main .cl[data-screen="queue"]');
  await ownSetup(page);
  for (const role of ['clinic-nurse', 'booking-clerk']) {
    await setRole(page, role);
    await page.evaluate(() => { location.hash = '#/clinics/queue'; });
    await onQueue(page);
    assert.equal(await page.locator('#main [data-test="walk-in-open"]').count(), 0, role);
  }
  assert.deepEqual(errors, []);
  await context.close();
});
