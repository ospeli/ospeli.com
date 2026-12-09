// Pilot pack P23 (ospeli/ospeli#360): pilot setup in 10 minutes. A first-run wizard for a clinic's
// own setup (not the example): its site names, opening hours, clinic list and the long-wait limit;
// nothing else. Built on the Welcome page (modules/welcome.js, core/setup.js) beside the existing
// three questions, which still load the example ("Try the example" is unchanged).
// done_when: a new user finishes setup in 10 taps or fewer and lands on the clinic queue.
// Taps are counted honestly: every tap counts, a tap that focuses a field counts, typing does not.
// The names typed here are made up ("Hilltop", "Lakeside"): synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, 14:00 on a phone set to UTC: inside 08:00-16:00
// A new phone, exactly as the app opens it for the first time (Example Polyclinic, the clinic queue).
const newPhone = (width, height) => openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const step = (page, id) => page.waitForSelector(`#main [data-test="own-step"][data-step="${id}"]`);
const core = (page, fn, arg) => page.evaluate(fn, arg);
// What a first-time user needs of a screen: no sideways scroll, controls at least 44 px and inside
// the screen, words at least 15 px (the same check as the three-question setup's).
const screenFaults = (page) => page.evaluate(() => {
  const out = [];
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (over > 0) out.push(`sideways scroll ${over}px`);
  for (const n of document.querySelectorAll('#main a[href], #main button, #main input')) {
    const r = n.getBoundingClientRect();
    if (r.width < 1) continue;
    if (r.height < 43.5 || r.width < 43.5) out.push(`${n.textContent.trim().slice(0, 30) || n.tagName}: ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (r.left < 0 || r.right > innerWidth) out.push(`${n.textContent.trim().slice(0, 30) || n.tagName}: off the side`);
  }
  for (const n of document.querySelectorAll('#main *')) {
    if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`small text: ${n.textContent.trim().slice(0, 30)}`);
  }
  return out;
});
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });
const queueRead = (page) => page.evaluate(async () => {
  const { runCommand } = await import(new URL('core/commands.js', location.href).href);
  return runCommand(window.ospeli.core, 'ospeli_clinics_queue', {}, { type: 'human', role: 'clinic-receptionist' });
});

test('done_when (#360) at 390x844: a new phone, defaults accepted, own setup finished in 10 taps or fewer, landing on the clinic queue', async () => {
  const { context, page, errors } = await newPhone(390, 844);
  let taps = 0;
  const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); taps += 1; };
  // The new phone opens on the example's clinic queue (P1). From there: Me, then "Set up your own clinic".
  await page.waitForSelector('#main .cl[data-screen="queue"]');
  await tap('#dock [data-dock="me"]');
  await page.waitForSelector('#main [data-test="me-own-setup"]');
  await tap('#main [data-test="me-own-setup"]');
  await step(page, 'sites');
  assert.equal(await page.textContent('#main [data-test="own-count"]'), 'Step 1 of 4');
  assert.deepEqual(await page.locator('#main [data-test="own-site-name"]').evaluateAll((xs) => xs.map((x) => x.value)), ['Main site', 'Second site'], '2 sites by default');
  assert.deepEqual(await screenFaults(page), []);
  await tap('#main [data-test="own-next"]');
  await step(page, 'hours');
  assert.deepEqual(await page.locator('#main [data-test="own-day"][aria-pressed="true"]').allTextContents(), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], 'Monday to Friday by default');
  assert.equal(await page.inputValue('#main [data-test="own-opens"]'), '08:00');
  assert.equal(await page.inputValue('#main [data-test="own-closes"]'), '16:00');
  assert.deepEqual(await screenFaults(page), []);
  await tap('#main [data-test="own-next"]');
  await step(page, 'clinics');
  const on = await page.locator('#main [data-test="own-clinic"][aria-pressed="true"]').count();
  assert.ok(on >= 2, `a few common clinics are on by default (${on})`);
  assert.deepEqual(await screenFaults(page), []);
  await tap('#main [data-test="own-next"]');
  await step(page, 'limit');
  // #394 (founder decision 6 Dec 2026, row 9): the prompt starts Off on a site's own setup, Off first beside the minutes.
  assert.equal(await page.getAttribute('#main [data-test="own-limit"][aria-pressed="true"]', 'data-minutes'), 'off', 'the long-wait prompt is Off by default');
  assert.deepEqual(await page.locator('#main [data-test="own-limit"]').allTextContents(), ['Off', '15 min', '20 min', '30 min', '45 min', '60 min', '90 min'], 'Off first');
  assert.equal(await page.textContent('#main [data-test="own-summary-limit"]'), 'Off');
  assert.match(await page.textContent('#main [data-test="own-summary"]'), /Main site.*Second site/s);
  assert.deepEqual(await screenFaults(page), []);
  const finish = await page.locator('#main [data-test="own-finish"]').boundingBox();
  assert.ok(finish.height >= 44, 'Finish is a 44 px target');
  await tap('#main [data-test="own-finish"]');
  await onQueue(page);
  assert.ok(taps <= 10, `finished in ${taps} taps`);
  assert.equal(taps, 6, 'Me, Set up your own clinic, Next, Next, Next, Finish');

  // What was set up: the clinic's own sites, not the example; clinics today in opening hours; the limit fed to P9.
  const after = await core(page, async () => {
    const c = window.ospeli.core;
    return { sites: (await c.listEntities('site')).map((s) => s.name), generator: await c.getMeta('generator', null), synthetic: await c.getMeta('synthetic', null),
      top: document.querySelector('.hospital-name')?.textContent, role: document.documentElement.dataset.role,
      trail: (await c.auditLog()).filter((a) => a.action === 'setup.finished').map((a) => [a.actorType, a.detail?.own]) };
  });
  assert.deepEqual(after.sites, ['Main site', 'Second site']);
  assert.equal(after.generator, null, 'no example data');
  assert.notEqual(after.synthetic, true, 'not marked as example data');
  assert.equal(after.top, 'Main site and Second site');
  assert.deepEqual(after.trail, [['human', true]], 'a person\'s own setting, in the audit trail');
  const q = await queueRead(page);
  assert.equal(q.waitLimitMinutes, null, 'the P9 long-wait prompt uses the choice made here: Off');
  assert.equal(q.waitLimitOff, true);
  assert.ok(q.clinics?.length >= 1 || q.clinic, 'a clinic runs today at this time');
  const evs = await core(page, async () => (await window.ospeli.core.events({ type: 'clinics.wait-limit-set' })).map((e) => [e.actorRole, e.data]));
  assert.deepEqual(evs, [['outpatient-manager', { off: true }]], 'Off written in the shared log through the P9 setting, as the clinic manager (#394)');
  // It holds through a reload: the example is not loaded again.
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.deepEqual(await core(page, async () => (await window.ospeli.core.listEntities('site')).map((s) => s.name)), ['Main site', 'Second site']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('360x640: every value can be changed (names, a third site, days and hours, clinics, the limit), a bad answer is refused in plain words, and all of it is what the clinic queue uses', async () => {
  const { context, page, errors } = await newPhone(360, 640);
  let taps = 0;
  const tap = async (sel) => { await read(page); await page.locator(sel).tap(); taps += 1; };
  const type = async (sel, text) => { await tap(sel); await page.locator(sel).fill(text); }; // the tap that focuses counts; typing does not
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await step(page, 'sites');
  await type('#main [data-test="own-site-name"] >> nth=0', 'Hilltop');
  await type('#main [data-test="own-site-name"] >> nth=1', '');
  await tap('#main [data-test="own-next"]');
  await page.waitForSelector('#main [data-test="own-error"]:not([hidden])');
  assert.equal(await page.textContent('#main [data-test="own-error"]'), 'Give every site a name, or remove it.');
  await type('#main [data-test="own-site-name"] >> nth=1', 'Lakeside');
  const sites = (k) => page.waitForFunction((x) => document.querySelectorAll('#main [data-test="own-site-name"]').length === x, k);
  await tap('#main [data-test="own-add-site"]');
  await sites(3);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'own-site-2', 'the new line is ready to type in');
  await tap('#main [data-test="own-site-remove"] >> nth=2');
  await sites(2);
  assert.deepEqual(await page.locator('#main [data-test="own-site-name"]').evaluateAll((xs) => xs.map((x) => x.value)), ['Hilltop', 'Lakeside'], 'what was typed stays');
  assert.deepEqual(await screenFaults(page), []);
  await tap('#main [data-test="own-next"]');
  await step(page, 'hours');
  await tap('#main [data-test="own-day"][data-day="6"]');
  await page.locator('#main [data-test="own-opens"]').fill('09:00');
  await page.locator('#main [data-test="own-closes"]').fill('08:00');
  await tap('#main [data-test="own-next"]');
  await page.waitForSelector('#main [data-test="own-error"]:not([hidden])');
  assert.equal(await page.textContent('#main [data-test="own-error"]'), 'Closing time must be after opening time.');
  await page.locator('#main [data-test="own-closes"]').fill('13:00');
  assert.deepEqual(await screenFaults(page), []);
  await tap('#main [data-test="own-next"]');
  await step(page, 'clinics');
  // Take every clinic off: refused; then only the diabetes clinic.
  for (const id of await page.locator('#main [data-test="own-clinic"][aria-pressed="true"]').evaluateAll((xs) => xs.map((x) => x.dataset.clinic))) await tap(`#main [data-test="own-clinic"][data-clinic="${id}"]`);
  await tap('#main [data-test="own-next"]');
  await page.waitForSelector('#main [data-test="own-error"]:not([hidden])');
  assert.equal(await page.textContent('#main [data-test="own-error"]'), 'Choose at least one clinic.');
  await tap('#main [data-test="own-clinic"][data-clinic="diabetes"]');
  await tap('#main [data-test="own-next"]');
  await step(page, 'limit');
  await tap('#main [data-test="own-limit"][data-minutes="60"]');
  const sum = await page.textContent('#main [data-test="own-summary"]');
  assert.match(sum, /Hilltop.*Lakeside/s);
  assert.match(sum, /Mon.*Sat.*09:00.*13:00/s);
  assert.match(sum, /Diabetes clinic/);
  assert.match(sum, /60 min/);
  // Back keeps what was entered.
  await tap('#main [data-test="own-back"]');
  await step(page, 'clinics');
  assert.deepEqual(await page.locator('#main [data-test="own-clinic"][aria-pressed="true"]').evaluateAll((xs) => xs.map((x) => x.dataset.clinic)), ['diabetes']);
  await tap('#main [data-test="own-next"]');
  await step(page, 'limit');
  assert.deepEqual(await screenFaults(page), []);
  await tap('#main [data-test="own-finish"]');
  await onQueue(page);
  const q = await queueRead(page);
  assert.equal(q.waitLimitMinutes, 60);
  assert.deepEqual(await core(page, async () => (await window.ospeli.core.events({ type: 'clinics.wait-limit-set' })).map((e) => [e.actorRole, e.data.minutes])), [['outpatient-manager', 60]], 'set through the P9 setting, as the clinic manager');
  const got = await core(page, async () => {
    const c = window.ospeli.core;
    const tpl = (await c.events({ type: 'slot.template-set' })).map((e) => e.data);
    return { sites: (await c.listEntities('site')).map((s) => s.name), services: [...new Set(tpl.map((t) => t.service))], days: [...new Set(tpl.map((t) => t.weekday))].sort(),
      times: [...new Set(tpl.map((t) => `${t.start}+${t.minutes}`))], places: new Set(tpl.map((t) => t.placeId)).size };
  });
  assert.deepEqual(got, { sites: ['Hilltop', 'Lakeside'], services: ['diabetes'], days: [1, 2, 3, 4, 5, 6], times: ['09:00+240'], places: 2 });
  assert.ok(taps <= 30, `taps ${taps}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the example stays one step away: the wizard offers it, the three questions are unchanged, and loading it over an own setup asks first', async () => {
  const { context, page, errors } = await newPhone(390, 844);
  await page.evaluate(() => { location.hash = '#/welcome'; });
  await page.waitForSelector('#main [data-test="welcome-q"]');
  assert.deepEqual(await page.locator('#main [data-test="welcome-opt"] .welcome-opt-name').allTextContents(), ['Clinic', 'Hospital'], 'the three questions are as before');
  assert.equal(await page.getAttribute('#main [data-test="welcome-own"]', 'href'), '#/welcome/own', 'the own setup is offered beside them');
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await step(page, 'sites');
  assert.equal(await page.getAttribute('#main [data-test="own-try-example"]', 'href'), '#/welcome');
  for (const s of ['own-next', 'own-next', 'own-next']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await step(page, 'limit');
  await read(page); await page.locator('#main [data-test="own-finish"]').tap();
  await onQueue(page);
  // Now the example: what the own setup wrote is never removed with one tap.
  await page.evaluate(() => { location.hash = '#/welcome/polyclinic/outpatients/clinic-receptionist'; });
  await page.waitForSelector('#main [data-test="welcome-ready"]');
  assert.match(await page.textContent('#main [data-test="welcome-swap"]'), /in place of Main site and Second site/);
  await read(page); await page.locator('#main [data-test="welcome-go"]').tap();
  await page.waitForSelector('#main [data-test="welcome-confirm"]:not([hidden])');
  assert.deepEqual(await core(page, async () => (await window.ospeli.core.listEntities('site')).map((s) => s.name)), ['Main site', 'Second site'], 'the first tap removed nothing');
  await read(page); await page.locator('#main [data-test="welcome-replace"]').tap();
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && document.querySelector('.hospital-name')?.textContent === 'Example Polyclinic', null, { timeout: 60000 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('with no connection, once the app is saved on the phone: the own setup still finishes and lands on the clinic queue', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, timezoneId: 'UTC' });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await step(page, 'sites');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  assert.equal((await queueRead(page)).waitLimitMinutes, null, 'Off (#394)');
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e)), []);
  await context.close();
});
