// Pilot pack P23 (ospeli/ospeli#360): pilot setup in 10 minutes. A new phone still opens on Example
// Polyclinic's clinic queue (P1, #324); "Set up your own clinic" is a short wizard that asks only for
// the site names, the opening hours, the clinic list and the long-wait limit (the front-desk prompt
// of P9, #339). It ends on the clinic queue with the person's own site and clinic names.
//
// A tap, as these tests count it: one click or tap on the screen. Typing into a box counts as the one
// tap that puts the cursor in it; the letters typed are not taps. The count runs from the first
// wizard screen to the clinic queue with the person's own names on it. done_when: 10 taps or fewer.
//
// Everything stays on the phone, works offline and uses no AI. The names below are made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

const SHOTS = process.env.OSPELI_SHOTS || null; // a folder for screenshots, when asked

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const TUESDAY = '2026-11-10T10:00:00Z'; // Tuesday 10:00 on a phone set to UTC: inside 08:00 to 16:00
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const step = (page, n) => page.waitForFunction((x) => document.querySelector('#main [data-test="own-count"]')?.textContent === `${x} of 4`, n);
// What a first-time user needs of a screen: no sideways scroll, every control at least 44 px and whole
// inside the screen's width, words at least 15 px.
const screenFaults = (page) => page.evaluate(() => {
  const out = [];
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (over > 0) out.push(`sideways scroll ${over}px`);
  for (const n of document.querySelectorAll('#main a[href], #main button, #main input, #main select')) {
    const r = n.getBoundingClientRect();
    if (r.width < 1) continue;
    if (r.height < 43.5 || r.width < 43.5) out.push(`${n.textContent.trim().slice(0, 30) || n.tagName}: ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (r.left < 0 || r.right > innerWidth) out.push(`${n.textContent.trim().slice(0, 30) || n.tagName}: off the side`);
  }
  for (const n of document.querySelectorAll('#main *')) {
    if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`small text: ${n.textContent.trim().slice(0, 30)}`);
  }
  for (const n of document.querySelectorAll('#main input, #main select')) if (parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`small text in ${n.name || n.tagName}`);
  return out;
});
const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/P23-${name}.png`, fullPage: true }); } };

// The wizard, walked through with every tap counted. `check` runs on each screen before its taps.
async function walkWizard(page, { width, touch = true, check = async () => {} }) {
  let taps = 0;
  // A tap on a phone, a click on a computer: one each.
  const tap = async (sel) => { await read(page); if (touch) await page.locator(sel).tap(); else await page.locator(sel).click(); taps += 1; };
  const type = async (sel, words) => { await tap(sel); await page.locator(sel).fill(words); };
  await step(page, 1);
  assert.equal(await page.textContent('#main h1'), 'Your sites');
  await check('sites'); if (width) await shot(page, `1-sites-${width}`);
  await type('[data-test="own-site"][data-n="1"]', 'North Clinic');
  await type('[data-test="own-site"][data-n="2"]', 'South Clinic');
  await tap('[data-test="own-next"]');
  await step(page, 2);
  assert.equal(await page.textContent('#main h1'), 'Opening hours');
  assert.equal(await page.inputValue('[data-test="own-open"]'), '08:00', 'opening time filled in');
  assert.equal(await page.inputValue('[data-test="own-close"]'), '16:00', 'closing time filled in');
  await check('hours'); if (width) await shot(page, `2-hours-${width}`);
  await tap('[data-test="own-next"]');
  await step(page, 3);
  assert.equal(await page.textContent('#main h1'), 'Your clinics');
  await check('clinics'); if (width) await shot(page, `3-clinics-${width}`);
  await type('[data-test="own-clinic"][data-n="1"]', 'Skin clinic');
  await type('[data-test="own-clinic"][data-n="2"]', 'Child health clinic');
  await tap('[data-test="own-next"]');
  await step(page, 4);
  assert.equal(await page.textContent('#main h1'), 'Long-wait limit');
  // The limit the front-desk prompt uses (P9), already picked at its default.
  assert.equal(await page.getAttribute('[data-test="own-limit"][data-minutes="30"]', 'aria-pressed'), 'true');
  assert.match(await page.textContent('#main [data-test="own-summary"]'), /North Clinic, South Clinic.*08:00 to 16:00.*Skin clinic, Child health clinic/s);
  await check('limit'); if (width) await shot(page, `4-limit-${width}`);
  await tap('[data-test="own-finish"]');
  return () => taps;
}

const landedOnQueue = (page) => page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics' && document.documentElement.dataset.ready === 'true'
  && document.querySelector('.cl [data-test="clinic"]'), null, { timeout: 60000 });

test('done_when (#360) at 360x640 touch: a new phone, "Set up your own clinic", and the clinic queue with its own names in 10 taps or fewer', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: TUESDAY, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  // The default path is unchanged: Example Polyclinic's queue (P1).
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics');
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic');
  // The wizard is offered under Me and on the Welcome page.
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('[data-test="me-own-setup"]');
  assert.equal((await page.textContent('[data-test="me-own-setup"]')).trim(), 'Set up your own clinic');
  await read(page); await page.locator('[data-test="me-own-setup"]').tap();
  const count = await walkWizard(page, { width: 360, check: async (where) => assert.deepEqual(await screenFaults(page), [], where) });
  await landedOnQueue(page);
  const taps = count();
  assert.ok(taps <= 10, `${taps} taps`);
  assert.equal(taps, 8, 'two site names, Next; Next; two clinic names, Next; Finish');
  // The person's own names on the queue.
  assert.equal((await page.textContent('.hospital-name')).trim(), 'North Clinic');
  assert.match(await page.textContent('[data-test="clinic"] h2'), /^Skin clinic, North Clinic$/);
  const chips = await page.locator('.cl-pick button').allTextContents();
  assert.deepEqual(chips.sort(), ['Child health 08:00, North Clinic', 'Child health 08:00, South Clinic', 'Skin 08:00, North Clinic', 'Skin 08:00, South Clinic']);
  assert.match(await page.textContent('[data-test="clinic"]'), /08:00 to 16:00/);
  assert.match(await page.textContent('[data-test="wait-limit-note"]'), /after 30 min waiting/);
  assert.equal((await page.textContent('[data-test="queue-empty"]')).trim(), 'Nobody else is booked to come.', 'no example patients');
  const st = await page.evaluate(async () => {
    const core = window.ospeli.core;
    return { role: document.documentElement.dataset.role, department: document.documentElement.dataset.department,
      sites: (await core.listEntities('site')).map((s) => s.name).sort(), beds: (await core.listEntities('bed')).length,
      badge: document.querySelector('#synthetic-badge').textContent, appointments: (await core.events({ type: 'appointment.booked' })).length,
      trail: (await core.auditLog()).filter((a) => a.action === 'setup.own-finished').map((a) => [a.actorType, a.detail]), agents: await core.agentAccessInUse() };
  });
  assert.deepEqual([st.role, st.department], ['clinic-receptionist', 'outpatients']);
  assert.deepEqual(st.sites, ['North Clinic', 'South Clinic']);
  assert.equal(st.beds, 0);
  assert.equal(st.appointments, 0, 'nothing from the example is left');
  assert.equal(st.badge, 'Your own setup', 'never "Synthetic data" over a site\'s own names');
  assert.deepEqual(st.trail, [['human', { sites: ['North Clinic', 'South Clinic'], open: '08:00', close: '16:00', clinics: ['Skin clinic', 'Child health clinic'], waitLimitMinutes: 30 }]]);
  assert.ok(!st.agents, 'AI helpers are off');
  await shot(page, 'queue-360');
  // It holds through a reload: the same queue, nothing asked again, no example loaded over it.
  await page.reload();
  await landedOnQueue(page);
  assert.equal((await page.textContent('.hospital-name')).trim(), 'North Clinic');
  assert.equal(await page.locator('#dept-sheet[open]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// The founder's added clause (6 Dec 2026, docs/decisions/2026-12-06-pilot-answers.md, ospeli/ospeli):
// after setup the queue shows ONLY the site's own clinics and no Example Polyclinic bookings, on a phone
// used on its own. From a fresh phone that holds Example Polyclinic and its bookings, still in 10 taps.
test('founder clause (#360): on a fresh Example Polyclinic phone, after setup the queue and the clinics list hold only the typed clinics at the typed sites, no example bookings or patients, this week and weeks ahead', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: TUESDAY, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics' && document.documentElement.dataset.ready === 'true');
  // What the example put on this phone: its sites, its clinics' names and its bookings.
  const before = await page.evaluate(async () => {
    const core = window.ospeli.core;
    const { SERVICES } = await import(new URL('modules/clinics/commands.js', location.href).href);
    return { hospital: (await core.getMeta('generator'))?.hospital, sites: (await core.listEntities('site')).map((s) => s.name), services: Object.values(SERVICES),
      booked: (await core.events({ type: 'appointment.booked' })).length };
  });
  assert.equal(before.hospital, 'Example Polyclinic');
  assert.ok(before.booked > 0, 'the example phone holds bookings before setup');
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  const count = await walkWizard(page, {});
  await landedOnQueue(page);
  assert.ok(count() <= 10, `${count()} taps`);
  const SITES = ['North Clinic', 'South Clinic'];
  const CLINICS = ['Skin clinic', 'Child health clinic'];
  // The queue's clinic picks: each typed clinic at each typed site, nothing else.
  const chips = (await page.locator('.cl-pick button').allTextContents()).sort();
  assert.deepEqual(chips, ['Child health 08:00, North Clinic', 'Child health 08:00, South Clinic', 'Skin 08:00, North Clinic', 'Skin 08:00, South Clinic']);
  const after = await page.evaluate(async () => {
    const core = window.ospeli.core;
    const { runCommand } = await import(new URL('core/commands.js', location.href).href);
    const me = { type: 'human', role: 'clinic-receptionist' };
    const day = (n) => new Date(Date.parse('2026-11-10T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
    const lists = {};
    for (const n of [0, 1, 7, 14, 28]) {
      const q = await runCommand(core, 'ospeli_clinics_queue', { date: day(n) }, me);
      const s = await runCommand(core, 'ospeli_clinics_day_summary', { date: day(n), format: 'short' }, me);
      lists[day(n)] = { queue: q.clinics.map((c) => ({ name: c.name, serviceWord: c.serviceWord, siteName: c.siteName })),
        summary: s.clinics.map((c) => ({ name: c.name, serviceWord: c.serviceWord, siteName: c.siteName })), patients: q.total, waiting: s.counts.waitingNow };
    }
    const types = [...new Set((await core.events()).map((e) => e.type))].sort();
    return { lists, types, sites: (await core.listEntities('site')).map((s) => s.name).sort(),
      booked: (await core.events({ type: 'appointment.booked' })).length, generator: await core.getMeta('generator') };
  });
  assert.deepEqual(after.sites, SITES, 'only the sites the user typed');
  assert.equal(after.booked, 0, 'zero example bookings');
  assert.deepEqual(after.types, ['clinics.wait-limit-set', 'session.planned', 'slot.template-set'], 'no patient, referral or booking of any kind');
  for (const [date, l] of Object.entries(after.lists)) {
    for (const which of ['queue', 'summary']) {
      assert.equal(l[which].length, 4, `${which} on ${date}: each typed clinic at each typed site`);
      for (const c of l[which]) {
        assert.ok(CLINICS.includes(c.serviceWord) && SITES.includes(c.siteName), `${which} on ${date}: ${JSON.stringify(c)} is the user's own`);
        assert.equal(c.name, `${c.serviceWord}, ${c.siteName}`, `${which} on ${date}: named by the user's own words`);
      }
    }
    assert.equal(l.patients, 0, `no patients on the queue on ${date}`);
  }
  // On the screen too: the queue and the clinics list (Clinic day) name nothing of the example.
  for (const hash of ['#/clinics/queue', '#/clinics/summary']) {
    await page.evaluate((x) => { location.hash = x; }, hash);
    await page.waitForFunction((x) => document.documentElement.dataset.route === x && document.documentElement.dataset.ready === 'true' && document.querySelector('.cl [data-test]'), hash);
    await page.waitForFunction(() => !document.querySelector('#main .loading'));
    const words = await page.textContent('#main');
    for (const w of [...before.services, ...before.sites, before.hospital]) assert.ok(!words.includes(w), `${hash} shows "${w}" from the example`);
    assert.ok(words.includes('Skin clinic') || words.includes('Skin'), `${hash} names the user's own clinic`);
  }
  assert.ok(!(await page.textContent('header')).includes('Example Polyclinic'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('the steps at 390 and 1280 px: nothing cut off, every target 44 px, words 15 px', async () => {
  for (const [width, height] of [[390, 844], [1280, 860]]) {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: TUESDAY, example: null, department: null, timezoneId: 'UTC', path: '#/welcome/own' });
    const count = await walkWizard(page, { width, touch: width < 1000, check: async (where) => assert.deepEqual(await screenFaults(page), [], `${where} at ${width}`) });
    await landedOnQueue(page);
    assert.ok(count() <= 10);
    await shot(page, `queue-${width}`);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('the Welcome page offers it beside the example sites; an empty name is said, never a silent Next; Back keeps what was typed', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: TUESDAY, department: 'outpatients', path: '#/welcome' });
  await page.waitForSelector('[data-test="welcome-own"]');
  assert.deepEqual(await page.locator('[data-test="welcome-opt"] .welcome-opt-name').allTextContents(), ['Clinic', 'Hospital'], 'the two example sites, as before');
  await read(page); await page.locator('[data-test="welcome-own"]').tap();
  await step(page, 1);
  await read(page); await page.locator('[data-test="own-next"]').tap();
  await page.waitForSelector('[data-test="own-error"]');
  assert.equal(await page.textContent('[data-test="own-error"]'), 'Type the name of at least one site.');
  await page.locator('[data-test="own-site"][data-n="1"]').fill('Hill Clinic');
  await read(page); await page.locator('[data-test="own-next"]').tap();
  await step(page, 2);
  await page.selectOption('[data-test="own-close"]', '07:30');
  await read(page); await page.locator('[data-test="own-next"]').tap();
  assert.equal(await page.textContent('[data-test="own-error"]'), 'Closing time must be after opening time.');
  await read(page); await page.locator('[data-test="own-back"]').tap();
  await step(page, 1);
  assert.equal(await page.inputValue('[data-test="own-site"][data-n="1"]'), 'Hill Clinic', 'Back keeps what was typed');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a phone that holds a walk: Finish asks first and names what would go; "Keep" leaves everything', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: TUESDAY, department: 'outpatients' });
  await page.evaluate(async () => {
    const { runCommand } = await import(new URL('core/commands.js', location.href).href);
    await runCommand(window.ospeli.core, 'ospeli_walks_start', { guidanceSeen: true, title: 'Morning clinic visit', department: 'outpatients' }, { type: 'human', role: 'clinic-receptionist' });
  });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await step(page, 1);
  await page.locator('[data-test="own-site"][data-n="1"]').fill('Hill Clinic');
  await read(page); await page.locator('[data-test="own-next"]').tap(); await step(page, 2);
  await read(page); await page.locator('[data-test="own-next"]').tap(); await step(page, 3);
  await page.locator('[data-test="own-clinic"][data-n="1"]').fill('Eye clinic');
  await read(page); await page.locator('[data-test="own-next"]').tap(); await step(page, 4);
  await read(page); await page.locator('[data-test="own-finish"]').tap();
  await page.waitForSelector('[data-test="own-confirm"]:not([hidden])');
  assert.match(await page.textContent('[data-test="own-confirm"]'), /This removes 1 walk.* from this phone\. To keep them, export first under Me, Data and audit\./);
  await read(page); await page.locator('[data-test="own-keep"]').tap();
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  assert.equal(await page.evaluate(async () => ((await window.ospeli.core.getMeta('process-walks'))?.walks || []).length), 1, 'the walk is kept');
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example General Hospital');
  assert.deepEqual(errors, []);
  await context.close();
});

test('with no connection, once the app is saved on the phone: the whole setup works and lands on the queue', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: TUESDAY, department: 'outpatients', timezoneId: 'UTC', path: '#/home' });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  const count = await walkWizard(page, { width: 0 });
  await landedOnQueue(page);
  assert.ok(count() <= 10);
  assert.equal((await page.textContent('.hospital-name')).trim(), 'North Clinic');
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e)), []);
  await context.close();
});

test('in practice, which saves nothing: the wizard says so, Finish sets nothing up and the example stays', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: TUESDAY, example: null, department: null, timezoneId: 'UTC' });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics' && document.documentElement.dataset.ready === 'true');
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('[data-test="me-practice-start"]');
  await read(page); await page.locator('[data-test="me-practice-start"]').tap();
  await page.waitForSelector('[data-test="me-practice-leave"]');
  const stored = () => page.evaluate(async () => ({ sites: (await window.ospeli.core.listEntities('site')).map((s) => s.name).sort(), hospital: (await window.ospeli.core.getMeta('generator'))?.hospital }));
  const was = await stored();
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await step(page, 1);
  assert.match(await page.textContent('[data-test="own-practice"]'), /practice, which saves nothing/);
  await walkWizard(page, {});
  await page.waitForFunction(() => document.querySelector('[data-test="own-error"]:not([hidden])'));
  assert.equal(await page.textContent('[data-test="own-error"]'), 'Leave practice first: practice saves nothing.');
  assert.deepEqual(await stored(), was, 'nothing set up');
  assert.equal(was.hospital, 'Example Polyclinic');
  assert.deepEqual(errors, []);
  await context.close();
});
