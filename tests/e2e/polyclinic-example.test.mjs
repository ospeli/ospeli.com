// Pilot pack (swarm 4 Dec): Example Polyclinic is picked on Data and audit at 390 px, beside
// Example General Hospital (still the default). The top bar names it; Outpatient clinics shows the
// day's clinics at both its sites; the bed board says the polyclinic does not use it. And the two
// visit times, "Wait to be seen" and "Door to door", read the same on a walk's Result and on
// Outpatient clinics, from one shared file (core/visit-words.js). Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { walkIt, IMAGING } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning clinics running
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const go = async (page, hash, sel) => { await page.evaluate((x) => { location.hash = x; }, hash); await page.waitForSelector(sel); };
const words = (page) => page.$$eval('[data-test="visit-words"] dt, [data-test="visit-words"] dd', (xs) => xs.map((x) => x.textContent.trim()));

test('390 px: pick Example Polyclinic; the top bar names it, Clinics shows both sites, the bed board says it is not used there', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/data', locale: 'en-GB', timezoneId: 'UTC' });
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example General Hospital', 'the hospital is still the default');
  await page.waitForSelector('[data-test="load-polyclinic"]');
  page.once('dialog', (d) => d.accept());
  await Promise.all([page.waitForEvent('load'), page.tap('[data-test="load-polyclinic"]')]);
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic');
  assert.equal(await page.evaluate(async () => (await window.ospeli.core.listEntities('site')).length), 2);

  await setRole(page, 'outpatient-manager');
  await go(page, '#/clinics', '[data-test="clinics"]');
  const clinics = await page.innerText('[data-test="clinics"]');
  assert.match(clinics, /Consulting rooms \(Central\)/, 'a clinic at the Central site');
  assert.match(clinics, /Consulting rooms \(Riverside\)/, 'a clinic at the Riverside site');
  assert.ok(await noSideways(page) <= 0, 'no sideways scroll');

  // Critic review of #271, problem 1: the receptionist's clinic chips name the site when the day's
  // clinics run at both sites ("General medicine 08:30" read twice before).
  await setRole(page, 'clinic-receptionist');
  await go(page, '#/clinics/queue', '.cl-pick [data-session]');
  const chips = (await page.$$eval('.cl-pick [data-session]', (xs) => xs.map((x) => x.textContent.trim())));
  assert.ok(chips.length >= 2, `clinic chips: ${chips.join(' | ')}`);
  assert.equal(new Set(chips).size, chips.length, `no two chips read the same: ${chips.join(' | ')}`);
  for (const c of chips) assert.match(c, /, (Central|Riverside)$/, c);
  assert.ok(await noSideways(page) <= 0, 'no sideways scroll with the longer chips');

  await go(page, '#/beds', '[data-test="not-at-site"]');
  assert.match(await page.innerText('[data-test="not-at-site"]'), /Example Polyclinic does not use this page\. It has no wards or beds\./);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('390 px: a walk\'s Result and Outpatient clinics name "Wait to be seen" and "Door to door" in the same words', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/process', locale: 'en-GB', timezoneId: 'UTC', department: 'imaging' });
  await walkIt(page, IMAGING.map(([name, role]) => ({ name, role, wait: 60, work: 60 })));
  await page.goto(`${env.appUrl}#/process/map-001`);
  await page.waitForSelector('[data-test="result-table"]');
  await page.waitForSelector('[data-test="read-this"] [data-test="visit-words"]', { state: 'attached' }); // with every definition, under "How to read this"
  const onResult = await words(page);
  // Critic review of #271, problem 2: a walk that is not a clinic visit shows no visit-times line.
  assert.equal(await page.$('[data-test="walk-visit-times"]'), null, 'an imaging walk names no visit times on figures');

  await setRole(page, 'outpatient-manager');
  await go(page, '#/clinics', '[data-test="visit-words"]');
  const onClinics = await words(page);
  assert.deepEqual(onResult, ['Wait to be seen', 'From arriving to first being called in by the clinician.', 'Door to door', 'From arriving to leaving.']);
  assert.deepEqual(onClinics, onResult, 'the same labels and the same definitions on both pages');
  // The clinics measure of arrived to called carries the same label.
  assert.equal((await page.textContent('[data-kpi="clinic-wait"] .cl-kpi-name')).trim(), 'Wait to be seen');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic review of #271, problem 2: a clinic visit walked from Arrived to Left, with the clinician's
// step, shows both visit words on figures in the Result's answer; the door-to-door figure is the walk's
// start to finish. A walk that is not a visit (the imaging walk above) shows no such line.
test('390 px: a walked clinic visit names "Wait to be seen" and "Door to door" on figures in its Result', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/process', locale: 'en-GB', timezoneId: 'UTC', department: 'outpatients' });
  const VISIT = [['Arrived', 'Patient', 0, 60], ['Checked in at front desk', 'Receptionist', 60, 120], ['Waited in waiting area', 'Patient', 60, 600], ['Seen by clinician', 'Doctor', 300, 600], ['Left', 'Patient', 360, 60]];
  await walkIt(page, VISIT.map(([name, role, wait, work]) => ({ name, role, wait, work })), { title: 'Clinic visit', department: 'outpatients' });
  await page.goto(`${env.appUrl}#/process/map-001`);
  await page.waitForSelector('[data-test="walk-answer"]');
  // Arrived to the clinician: 60 + 60 + 120 + 60 + 600 + 300 s = 20 min; to leaving: + 600 + 360 + 60 s = 37 min.
  const line = (await page.innerText('[data-test="walk-visit-times"]')).replace(/\s+/g, ' ').trim();
  assert.match(line, /^Wait to be seen 20 min · Door to door 37 min$/);
  assert.match(await page.innerText('[data-test="walk-answer"]'), /37 min start to finish on this walk/, 'door to door is the walk\'s own start to finish');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic review of #271, problem 3: with Example Polyclinic loaded, Now does not read as a hospital's
// page. "On this device" counts no wards or beds it does not have, "Your pages" and the flow's page
// lists leave out pages the polyclinic does not use, and the data badge does not call it a hospital.
test('390 px: Now at Example Polyclinic leaves out what it does not have and pages it does not use', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/data', locale: 'en-GB', timezoneId: 'UTC', department: 'outpatients' });
  await page.waitForSelector('[data-test="load-polyclinic"]');
  page.once('dialog', (d) => d.accept());
  await Promise.all([page.waitForEvent('load'), page.tap('[data-test="load-polyclinic"]')]);
  await page.waitForSelector('html[data-ready="true"]');
  await setRole(page, 'outpatient-manager');
  await go(page, '#/', '[data-test="now-flow"]');
  const device = await page.innerText('#dev-h + .stats');
  assert.doesNotMatch(device, /\bWards\b|\bBeds\b/, `device counts: ${device}`);
  const shortcuts = await page.innerText('[data-test="role-shortcuts"]');
  assert.doesNotMatch(shortcuts, /Diagnostics|Bed board|Transfers/, shortcuts);
  assert.match(shortcuts, /Outpatient clinics/);
  const flow = await page.$$eval('[data-test="now-flow"] .flow-tile', (xs) => xs.map((x) => x.textContent));
  assert.ok(flow.length > 0);
  for (const t of flow) assert.doesNotMatch(t, /Transfers|Bed board|Diagnostics/, t);
  const badge = await page.getAttribute('#synthetic-badge', 'title');
  assert.match(badge, /fictional polyclinic/);
  assert.doesNotMatch(badge, /hospital/i, badge);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});
