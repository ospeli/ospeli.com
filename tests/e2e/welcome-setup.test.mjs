// Welcome setup, slice 1 (web/app/modules/welcome.js, core/setup.js; docs/MODULE-PLAN.md "Adoption
// first" item 2 in ospeli/ospeli): three questions set up one phone, with nothing typed.
// The first-time-user tests count taps at 360 by 640 px: an owner from a cold open (5 taps, the
// first one on the first-open sheet), and a colleague who opens a link they were sent (1 tap).
// Example sites only: Example Polyclinic and Example General Hospital are fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, assertFitsFirstScreen } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

let axeSource;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { axeSource = null; }

const PHONE = { width: 360, height: 640, touch: true, department: null };
const q = (page) => page.textContent('[data-test="welcome-q"]');
const asks = (page, words) => page.waitForFunction((w) => document.querySelector('#main [data-test="welcome-q"]')?.textContent === w, words);
const opt = (id) => `[data-test="welcome-opt"][data-id="${id}"]`;
// A person reads before the next tap; the app holds back a second tap in the same spot within TAP_GUARD_MS (#147).
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const state = (page) => page.evaluate(() => ({ role: document.documentElement.dataset.role, department: document.documentElement.dataset.department || null,
  route: document.documentElement.dataset.route, site: document.querySelector('.hospital-name')?.textContent, sheet: !!document.querySelector('#dept-sheet[open]') }));
const landed = (page, route) => page.waitForFunction((r) => document.documentElement.dataset.route === r && document.documentElement.dataset.ready === 'true' && !document.querySelector('[data-test="welcome"]'), route, { timeout: 60000 });
// What a first-time user needs of a screen: no sideways scroll, every option at least 44 px high and
// whole inside the screen's width, words at least 15 px.
const screenFaults = (page) => page.evaluate(() => {
  const out = [];
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (over > 0) out.push(`sideways scroll ${over}px`);
  for (const n of document.querySelectorAll('#main a[href], #main button, #main input')) {
    const r = n.getBoundingClientRect();
    if (r.width < 1) continue;
    if (r.height < 43.5 || r.width < 43.5) out.push(`${n.textContent.trim().slice(0, 30) || n.tagName}: ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (r.left < 0 || r.right > innerWidth) out.push(`${n.textContent.trim().slice(0, 30)}: off the side`);
  }
  for (const n of document.querySelectorAll('#main *')) {
    if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`small text: ${n.textContent.trim().slice(0, 30)}`);
  }
  return out;
});
// The control is whole on the screen with no scrolling, and a tap at its centre lands on it (not on the dock).
const inReach = (page, sel) => page.evaluate((s) => {
  const n = document.querySelector(s); const r = n.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { top: Math.round(r.top), hit: !!hit && (hit === n || n.contains(hit)), bottom: Math.round(r.bottom), vh: innerHeight };
}, sel);

test('360x640 touch, first-time owner: cold open to the clinic receptionist\'s first page in 5 taps, nothing typed', async () => {
  const { context, page, errors } = await openPage(env, PHONE);
  await page.waitForSelector('#dept-sheet[open]');
  let taps = 0;
  const tap = async (sel) => { await read(page); await page.locator(sel).tap(); taps += 1; };
  // The first-open sheet offers the setup in one line above the departments, in sight without scrolling.
  const link = await page.locator('[data-test="dept-setup"]').boundingBox();
  assert.ok(link.height >= 43.5, `the setup line is on the first screen and 44 px high (${JSON.stringify(link)})`);
  assertFitsFirstScreen(link, 640, `the setup line is on the first screen and 44 px high (${JSON.stringify(link)})`);
  await tap('[data-test="dept-setup"]');
  await asks(page, 'What kind of place is this?');
  assert.equal((await state(page)).sheet, false, 'the sheet is closed');
  assert.equal(await page.textContent('[data-test="welcome-count"]'), '1 of 3');
  assert.deepEqual(await page.locator('[data-test="welcome-opt"] .welcome-opt-name').allTextContents(), ['Clinic', 'Hospital']);
  assert.deepEqual(await screenFaults(page), []);
  await tap(opt('polyclinic'));
  await asks(page, 'Where do you work?');
  // Only what a clinic has pages for: no wards, emergency department or laboratory; what is missing is said.
  assert.deepEqual(await page.locator('[data-test="welcome-opt"] .welcome-opt-name').allTextContents(), ['Front desk and clinics', 'Whole clinic, both sites']);
  assert.match(await page.textContent('[data-test="welcome-later"]'), /Ultrasound, pharmacy stock and physiotherapy have no clinic pages yet/);
  assert.deepEqual(await screenFaults(page), []);
  await tap(opt('outpatients'));
  await asks(page, 'What is your job?');
  assert.equal((await page.locator('[data-test="welcome-opt"] .welcome-opt-name').allTextContents())[0], 'Clinic receptionist', 'the usual job is first');
  assert.deepEqual(await screenFaults(page), []);
  await tap(opt('clinic-receptionist'));
  await page.waitForSelector('#main [data-test="welcome-ready"]');
  assert.equal(await page.textContent('[data-test="welcome-ready"]'), 'Clinic receptionist');
  assert.equal(await page.textContent('[data-test="welcome-where"]'), 'Front desk and clinics · Example Polyclinic');
  assert.match(await page.textContent('[data-test="welcome-pages"]'), /^You start on: Outpatient clinics\./);
  // The phone holds the example hospital: the page says the clinic is loaded in its place, before the tap.
  assert.equal(await page.textContent('[data-test="welcome-swap"]'), 'Loads Example Polyclinic in place of Example General Hospital. Example data only.');
  assert.equal(await page.locator('[data-test="welcome-confirm"]').count(), 0, 'nothing was entered on this phone, so nothing is asked');
  assert.deepEqual(await screenFaults(page), []);
  const go = await inReach(page, '[data-test="welcome-go"]');
  assert.ok(go.top >= 0 && go.hit, `"Open my first page" is on the screen with no scrolling and not under the dock (${JSON.stringify(go)})`);
  assertFitsFirstScreen(go.bottom, go.vh, `"Open my first page" is on the first screen (${JSON.stringify(go)})`);
  // Nothing is set until that tap.
  assert.deepEqual([(await state(page)).department, (await state(page)).site], [null, 'Example General Hospital']);
  await tap('[data-test="welcome-go"]');
  await landed(page, '#/clinics');
  assert.equal(taps, 5, 'sheet line, place, department, job, open');
  assert.deepEqual(await state(page), { role: 'clinic-receptionist', department: 'outpatients', route: '#/clinics', site: 'Example Polyclinic', sheet: false });
  assert.equal(await page.locator('#main input:focus, #main textarea:focus').count(), 0, 'nothing asks for typing');
  // In the audit trail as a person's own setting; and AI helpers are off, as after any fresh example.
  const trail = await page.evaluate(async () => (await window.ospeli.core.auditLog()).filter((a) => a.action === 'setup.finished').map((a) => [a.actorType, a.detail]));
  assert.equal(trail.length, 1);
  assert.equal(trail[0][0], 'human', 'a person\'s own setting');
  assert.deepEqual(trail[0][1], { place: 'polyclinic', department: 'outpatients', role: 'clinic-receptionist', firstPage: 'clinics' });
  assert.ok(!(await page.evaluate(async () => window.ospeli.core.agentAccessInUse())), 'AI helpers are off');
  // It holds through a reload, and nothing asks again.
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.deepEqual(await state(page), { role: 'clinic-receptionist', department: 'outpatients', route: '#/clinics', site: 'Example Polyclinic', sheet: false });
  assert.deepEqual(errors, []);
  await context.close();
});

test('360x640 touch, a colleague opens the link they were sent: the Ready screen with no sheet over it, and one tap to their first page', async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE, path: '#/welcome/polyclinic/outpatients/clinic-receptionist' });
  await page.waitForSelector('#main [data-test="welcome-ready"]');
  assert.equal((await state(page)).sheet, false, 'the first-open sheet does not open over a setup link');
  assert.equal(await page.textContent('[data-test="welcome-ready"]'), 'Clinic receptionist');
  assert.equal(await page.locator('[data-test="welcome-send"]').count(), 0, 'a person who came by a link is not asked to send it on');
  assert.equal(await page.textContent('[data-test="welcome-change"]'), 'Not your job? Change it');
  assert.equal(await page.getAttribute('[data-test="welcome-change"]', 'href'), '#/welcome/polyclinic/outpatients', 'it goes back to the job question, not to the start');
  assert.deepEqual(await screenFaults(page), []);
  const go = await inReach(page, '[data-test="welcome-go"]');
  assert.ok(go.top >= 0 && go.hit, JSON.stringify(go));
  assertFitsFirstScreen(go.bottom, go.vh, `"Open my first page" is on the first screen (${JSON.stringify(go)})`);
  await page.locator('[data-test="welcome-go"]').tap();
  await landed(page, '#/clinics');
  assert.deepEqual(await state(page), { role: 'clinic-receptionist', department: 'outpatients', route: '#/clinics', site: 'Example Polyclinic', sheet: false });
  const note = await page.evaluate(async () => (await window.ospeli.core.auditLog()).find((a) => a.action === 'setup.finished')?.detail);
  assert.equal(note.byLink, true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a phone that holds a walk: one tap never removes it. The first tap asks and names what would go; "Keep" leaves everything; "Replace" is a second tap', async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE, department: 'outpatients' });
  // A walk timed on this phone (two taps of a person's own).
  await page.evaluate(async () => {
    const { runCommand } = await import(new URL('core/commands.js', location.href).href);
    const me = { type: 'human', role: 'clinic-receptionist' };
    await runCommand(window.ospeli.core, 'ospeli_walks_start', { guidanceSeen: true, title: 'Morning clinic visit', department: 'outpatients' }, me);
    await runCommand(window.ospeli.core, 'ospeli_walks_step_start', {}, me);
  });
  await page.evaluate(() => { location.hash = '#/welcome/polyclinic/outpatients/clinic-receptionist'; });
  await page.waitForSelector('#main [data-test="welcome-ready"]');
  assert.match(await page.textContent('[data-test="welcome-swap"]'), /^Anything entered on this phone before will be replaced \(1 walk/);
  await read(page); await page.locator('[data-test="welcome-go"]').tap();
  await page.waitForSelector('[data-test="welcome-confirm"]:not([hidden])');
  assert.match(await page.textContent('[data-test="welcome-confirm"]'), /This removes 1 walk.* from this phone\. To keep them, export first under Me, Data and audit\./);
  const walks = () => page.evaluate(async () => ((await window.ospeli.core.getMeta('process-walks'))?.walks || []).length);
  assert.equal(await walks(), 1, 'the first tap removed nothing');
  assert.equal((await state(page)).site, 'Example General Hospital');
  for (const sel of ['[data-test="welcome-replace"]', '[data-test="welcome-keep"]']) { const r = await inReach(page, sel); assert.ok(r.hit, `${sel} can be tapped`); }
  await read(page); await page.locator('[data-test="welcome-keep"]').tap();
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
  assert.equal(await walks(), 1, '"Keep this phone as it is" keeps the walk');
  // The other answer.
  await page.evaluate(() => { location.hash = '#/welcome/polyclinic/outpatients/clinic-receptionist'; });
  await page.waitForSelector('#main [data-test="welcome-ready"]');
  await read(page); await page.locator('[data-test="welcome-go"]').tap();
  await read(page); await page.locator('[data-test="welcome-replace"]').tap();
  await landed(page, '#/clinics');
  assert.equal((await state(page)).site, 'Example Polyclinic');
  // The person's walk is gone. Since P21 (#358) Example Polyclinic comes with its own month of walks
  // (20 or more by the hour of the week, none of this phone's): those are what is left, not 0.
  const left = await page.evaluate(async () => ((await window.ospeli.core.getMeta('process-walks'))?.walks || []).map((w) => [w.title, w.status]));
  assert.equal(left.filter(([t]) => t === 'Morning clinic visit').length, 0, 'the walk timed on this phone is gone');
  assert.ok(left.length >= 20 && left.every(([t]) => /^Clinic visit \((Central|Riverside)\)$/.test(t)), `only the example's own walks: ${JSON.stringify(left)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a link that does not fit starts at the question it breaks, says so, and Back and Not now always lead somewhere', async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE, path: '#/welcome/polyclinic/wards/ward-nurse' });
  await asks(page, 'Where do you work?');
  assert.equal(await page.textContent('[data-test="welcome-dropped"]'), 'That link did not fit, so start here.');
  await read(page); await page.locator('[data-test="welcome-back"]').tap();
  await asks(page, 'What kind of place is this?');
  // Words that mean nothing in the address: the first question, never a blank page.
  await page.evaluate(() => { location.hash = '#/welcome/nowhere/x/y'; });
  await page.waitForSelector('#main [data-test="welcome-dropped"]');
  assert.equal(await q(page), 'What kind of place is this?');
  await read(page); await page.locator('[data-test="welcome-not-now"]').tap();
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
  assert.equal((await state(page)).department, null, 'nothing was set');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the same example site: the job and department change with no reload, what was entered stays, and the link can be copied', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, department: 'wards' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const before = await page.evaluate(() => window.ospeli.core.eventCount());
  // From Me.
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.locator('[data-test="me-setup"]').tap();
  await asks(page, 'What kind of place is this?');
  await read(page); await page.locator(opt('hospital')).tap();
  await asks(page, 'Where do you work?');
  await read(page); await page.locator(opt('pharmacy')).tap();
  await asks(page, 'What is your job?');
  await read(page); await page.locator(opt('pharmacist')).tap();
  await page.waitForSelector('#main [data-test="welcome-ready"]');
  assert.equal(await page.locator('[data-test="welcome-swap"]').count(), 0, 'nothing is replaced, so nothing says so');
  // Send: where the phone has no share sheet the link is copied, and the page says so.
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });
  await read(page); await page.locator('[data-test="welcome-send"]').tap();
  await page.waitForSelector('[data-test="welcome-sent"]:not([hidden])');
  assert.match(await page.textContent('[data-test="welcome-sent"]'), /^Link copied.*It holds only your three answers\. No patient or site data is in it\./);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${env.appUrl}#/welcome/hospital/pharmacy/pharmacist`);
  // Where copying is refused, the link is shown to copy by hand: never a silent failure.
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('refused')); });
  await read(page); await page.locator('[data-test="welcome-send"]').tap();
  await page.waitForSelector('[data-test="welcome-link"]');
  assert.equal(await page.inputValue('[data-test="welcome-link"]'), `${env.appUrl}#/welcome/hospital/pharmacy/pharmacist`);
  const n = await page.evaluate(() => Number(document.documentElement.dataset.drawn));
  await read(page); await page.locator('[data-test="welcome-go"]').tap();
  await landed(page, '#/pharmacy');
  assert.deepEqual(await state(page), { role: 'pharmacist', department: 'pharmacy', route: '#/pharmacy', site: 'Example General Hospital', sheet: false });
  assert.ok(await page.evaluate((was) => Number(document.documentElement.dataset.drawn) > was, n), 'the page was drawn, not loaded afresh');
  assert.equal(await page.evaluate(() => window.ospeli.core.eventCount()), before, 'the event log is as it was');
  const kinds = await page.evaluate(async () => (await window.ospeli.core.auditLog()).slice(-3).map((a) => [a.action, a.detail?.why || null]));
  assert.deepEqual(kinds, [['department.changed', null], ['role.changed', 'setup'], ['setup.finished', null]]);
  // The first-open line is for a first open only: from the chip the sheet does not offer it.
  await page.locator('#dept-btn').tap();
  await page.waitForSelector('#dept-sheet[open]');
  assert.equal(await page.locator('[data-test="dept-setup"]').isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test('with no connection, once the app is saved on the phone: all three questions and the change of example site still work', async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE, department: 'wards', path: '#/home' });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.evaluate(() => { location.hash = '#/welcome'; });
  await asks(page, 'What kind of place is this?');
  await read(page); await page.locator(opt('polyclinic')).tap();
  await asks(page, 'Where do you work?');
  await read(page); await page.locator(opt('whole-hospital')).tap();
  await asks(page, 'What is your job?');
  await read(page); await page.locator(opt('ops-manager')).tap();
  await page.waitForSelector('#main [data-test="welcome-ready"]');
  await read(page); await page.locator('[data-test="welcome-go"]').tap();
  await landed(page, '#/process');
  assert.deepEqual(await state(page), { role: 'ops-manager', department: 'whole-hospital', route: '#/process', site: 'Example Polyclinic', sheet: false });
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e)), []);
  await context.close();
});

test('axe at 360 and 1280 px: the first question and the Ready screen have no WCAG 2.1 A or AA fault', async (t) => {
  if (!axeSource) { t.skip('axe-core is not installed here; the pipeline installs it'); return; }
  for (const width of [360, 1280]) {
    const { context, page } = await openPage(env, { width, height: width === 360 ? 640 : 860, department: null, path: '#/welcome' });
    for (const hash of ['#/welcome', '#/welcome/polyclinic', '#/welcome/polyclinic/outpatients/clinic-receptionist']) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await page.waitForFunction((h) => document.documentElement.dataset.route === h, hash);
      await page.waitForTimeout(300);
      await page.evaluate(axeSource);
      const faults = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`));
      assert.deepEqual(faults, [], `${hash} at ${width} px`);
    }
    await context.close();
  }
});

// ospeli/ospeli#322, first part: a person whose job is in no list (a technician, a driver) is never
// left with only Back. Questions 2 and 3 offer "My job is not here", which opens Me, where every job is.
test('360x640 touch: "My job is not here" on questions 2 and 3 opens Me, where every job can be chosen', async () => {
  const { context, page, errors } = await openPage(env, { ...PHONE, path: '#/welcome/hospital' });
  await asks(page, 'Where do you work?');
  assert.deepEqual(await screenFaults(page), []);
  await page.evaluate(() => { location.hash = '#/welcome/hospital/wards'; });
  await asks(page, 'What is your job?');
  assert.deepEqual(await screenFaults(page), []);
  await read(page); await page.locator('[data-test="welcome-not-here"]').tap();
  await page.waitForSelector('#main #role-select');
  const jobs = await page.locator('#role-select option').allTextContents();
  for (const name of ['Facilities technician', 'Driver']) assert.ok(jobs.includes(name), `${name} can be chosen under Me`);
  assert.equal(await page.locator('[data-test="welcome-not-here"]').count(), 0);
  await page.evaluate(() => { location.hash = '#/welcome'; });
  await asks(page, 'What kind of place is this?');
  assert.equal(await page.locator('[data-test="welcome-not-here"]').count(), 0, 'question 1 is about the place, not the job');
  assert.deepEqual(errors, []);
  await context.close();
});
