// Polyclinic-only role lists (ospeli/ospeli#375). At Example Polyclinic, and at a clinic's own setup
// shaped like it, the role picker under Me, a walk action's owner and the complaint follow-up lists
// show only the clinic's roles (10 or fewer), with no ward, midwife, neonatal or critical care role,
// and a walk action's owner starts at the role of the person creating it. Example General Hospital
// keeps the full lists. Synthetic data only: a made-up clinic visit at a fictional clinic.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';
import { ROLES } from '../../web/app/core/model.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const VISIT = [['Arrived', 'Patient', 0, 60], ['Checked in at front desk', 'Receptionist', 60, 120], ['Waited in waiting area', 'Patient', 60, 600], ['Seen by clinician', 'Doctor', 300, 600], ['Left', 'Patient', 360, 60]];
const HOSPITAL_ONLY = /ward|midwife|neonatal|critical care|driver|fleet/i;
const options = (page, sel) => page.locator(`${sel} option`).evaluateAll((xs) => xs.filter((x) => x.value).map((x) => ({ id: x.value, name: x.textContent.trim() })));
const clinicOnly = (list, what, least = 3) => {
  assert.ok(list.length >= least && list.length <= 10, `${what}: ${list.length} roles, 10 or fewer (${list.map((x) => x.name).join(', ')})`);
  assert.deepEqual(list.filter((x) => HOSPITAL_ONLY.test(x.name) || x.id === 'ward-nurse'), [], `${what}: no hospital-only role`);
};
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const meRoles = async (page) => { await page.evaluate(() => { location.hash = '#/me'; }); await page.waitForSelector('#main #role-select'); return options(page, '#role-select'); };

test('#375 at 390x844, Example Polyclinic: Me, a walk action\'s owner and the complaint follow-up list hold only the clinic\'s roles; the owner starts at the creator\'s role', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/process', locale: 'en-GB', timezoneId: 'UTC', example: 'polyclinic', department: 'outpatients' });
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic');
  // The role picker under Me.
  const me = await meRoles(page);
  clinicOnly(me, 'Me role picker');
  for (const id of ['clinic-receptionist', 'clinic-nurse', 'outpatient-manager', 'ops-manager']) assert.ok(me.some((x) => x.id === id), `Me lists ${id}`);

  // A walk action's owner: the creator's role first, the clinic's roles only.
  await walkIt(page, VISIT.map(([name, role, wait, work]) => ({ name, role, wait, work })), { title: 'Clinic visit', department: 'outpatients' });
  for (const creator of ['outpatient-manager', 'ops-manager']) {
    await setRole(page, creator);
    await page.evaluate(() => { location.hash = '#/process'; });
    await page.waitForFunction(() => !document.querySelector('[data-test="result-panel"]'));
    await page.evaluate(() => { location.hash = '#/process/map-001'; });
    await page.waitForSelector('[data-test="result-action-open"]');
    await page.tap('[data-test="result-action-open"]');
    await page.waitForSelector('[data-test="result-action-form"]');
    assert.equal(await page.inputValue('[data-test="ra-owner"]'), creator, `the owner starts at the creator's role (${creator})`);
    clinicOnly(await options(page, '[data-test="ra-owner"]'), 'Action owner');
    await page.tap('[data-test="result-action-cancel"]');
  }

  // A complaint's follow-up role and owner lists.
  await setRole(page, 'patient-liaison');
  const services = (await cmd(page, 'ospeli_experience_themes_get', {}, 'patient-liaison')).options.services;
  const id = await page.evaluate(async (serviceId) => {
    const { runCommand } = await import('./core/commands.js');
    const me = { type: 'human', role: 'patient-liaison' };
    const { recordId } = await runCommand(window.ospeli.core, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId, theme: 'waiting' }, me);
    return recordId;
  }, services[0].id);
  await page.evaluate((r) => { location.hash = `#/feedback/record/${r}`; }, id);
  await page.waitForSelector(`[data-test="record"][data-record="${id}"]`);
  if (await page.locator('#fb-owner').count()) clinicOnly(await options(page, '#fb-owner'), 'Complaint owner (not the owner now)', 1);
  await cmd(page, 'ospeli_experience_record_update', { recordId: id, step: 'reply', channel: 'letter' }, 'patient-liaison');
  await page.waitForSelector(`[data-test="record"][data-record="${id}"][data-stage="replied"]`);
  await page.waitForSelector('#fb-followup-role');
  clinicOnly(await options(page, '#fb-followup-role'), 'Complaint follow-up role', 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('#375 at 390x844, a clinic\'s own setup: the Me role picker holds only the clinic\'s roles', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  for (const s of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${s}"]`);
    await page.waitForTimeout(400);
    await page.locator('#main [data-test="own-next"]').tap();
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await page.waitForTimeout(400);
  await page.locator('#main [data-test="own-finish"]').tap();
  await page.waitForFunction(() => document.querySelector('.hospital-name')?.textContent === 'Main site and Second site');
  clinicOnly(await meRoles(page), 'Me role picker (own setup)');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#375 at 1280, Example General Hospital: the Me role picker keeps every role', async () => {
  const { context, page, errors } = await openPage(env, {});
  const me = await meRoles(page);
  assert.equal(me.length, ROLES.length, 'every role at the hospital');
  assert.ok(me.some((x) => x.id === 'ward-nurse'));
  assert.deepEqual(errors, []);
  await context.close();
});
