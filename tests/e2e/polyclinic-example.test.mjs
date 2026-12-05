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
