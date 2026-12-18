// The pilot release on a phone at 390x844 (Lane A value item 5; panel plan 15 Dec 2026 step 1 and
// pilot-1 item 1, docs/decisions/2026-12-15-panel-first-real-test.md in ospeli/ospeli). A clinic's own
// set-up (defaults accepted, made-up sites "Main site" and "Second site"), marked as the pilot (meta
// 'own-site' pilot: true, as a set-up made with core/own-setup.js OWN_PILOT on writes it): the role
// picker under Me offers the pilot's roles only; the dock and the Journey page offer pilot pages only,
// with no "Coming later" or "Not used" groups; a page outside the pilot answers "Not in this version"
// instead of breaking; AI helpers start off. The same set-up unmarked (the full build) keeps every
// polyclinic role, as before. Pharmacy roles are left as they are (#375). Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';
import { ROLES, POLYCLINIC_ROLES, PILOT_ROLES } from '../../web/app/core/model.js';
import { PILOT_MODULES, parseRoute } from '../../web/app/modules/registry.js';
import { OWN_PILOT } from '../../web/app/core/own-setup.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const PHONE = { width: 390, height: 844, touch: true, clock: '2026-11-10T14:00:00Z', example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' };
const names = (ids) => ROLES.filter((r) => ids.includes(r.id)).map((r) => r.name).sort();
const go = async (page, hash, sel) => { await page.evaluate((x) => { location.hash = x; }, hash); await page.waitForSelector(sel); };

async function ownSetup(page) {
  await page.waitForSelector('html[data-ready="true"]');
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  for (const s of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${s}"]`);
    await page.waitForTimeout(TAP_GUARD_MS + 100);
    await page.locator('#main [data-test="own-next"]').tap();
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await page.waitForTimeout(TAP_GUARD_MS + 100);
  await page.locator('#main [data-test="own-finish"]').tap();
  const confirm = page.locator('#main [data-test="own-confirm-yes"], dialog[open] [data-test="own-confirm-yes"]');
  await page.waitForFunction(() => /^#\/clinics/.test(location.hash) || !!document.querySelector('[data-test="own-confirm-yes"]'), null, { timeout: 60000 });
  if (await confirm.count()) { await page.waitForTimeout(TAP_GUARD_MS + 100); await confirm.first().tap(); }
  await page.waitForFunction(() => /^#\/clinics/.test(location.hash) && document.documentElement.dataset.ready === 'true' && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });
}

const pickerNames = async (page) => {
  await go(page, '#/me', '#main #role-select');
  return (await page.locator('#role-select option').allTextContents()).sort();
};

test('pilot at 390x844: own set-up offers only pilot roles, the dock and Journey only pilot pages, other pages say "Not in this version", AI helpers start off', { timeout: 240000 }, async () => {
  const { context, page, errors } = await openPage(env, PHONE);
  await ownSetup(page);
  // The full build: every polyclinic role, as before. The pilot build (OWN_PILOT, pilot-1 tag) marks
  // its own set-up already, so the picker offers the pilot's roles from the start.
  assert.deepEqual(await pickerNames(page), names(OWN_PILOT ? PILOT_ROLES : POLYCLINIC_ROLES));

  // Marked as the pilot, then opened afresh.
  await page.evaluate(async () => { const c = window.ospeli.core; await c.setMeta('own-site', { ...(await c.getMeta('own-site')), pilot: true }); });
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.ok(PILOT_ROLES.includes(await page.evaluate(() => document.documentElement.dataset.role)), 'the phone is on a pilot role');

  // Me: the role picker offers the pilot's roles only; no "Coming later" row.
  const picked = await pickerNames(page);
  assert.deepEqual(picked, names(PILOT_ROLES), `role picker: ${picked.join(', ')}`);
  for (const n of picked) assert.doesNotMatch(n, /stores|facilities|cleaner|pharmac|ward|midwife|critical/i);
  assert.equal(await page.locator('[data-test="me-later"]').count(), 0);

  // The dock: every place is a pilot page.
  const dock = await page.$$eval('#dock a', (as) => as.map((a) => a.getAttribute('href')));
  assert.ok(dock.length >= 4, dock.join(' '));
  for (const href of dock) assert.ok(PILOT_MODULES.includes(parseRoute(href).id), `dock: ${href}`);

  // Journey (as the clinic lead, who sees every page): pilot pages only, no hidden groups.
  await setRole(page, 'outpatient-manager');
  await go(page, '#/journey', '#main [data-test="journey"]');
  const chips = await page.$$eval('#main .j-chip', (as) => [...new Set(as.map((a) => a.dataset.module))]);
  for (const id of chips) assert.ok(PILOT_MODULES.includes(id), `Journey offers ${id}`);
  for (const id of ['clinics', 'process', 'feedback', 'month-report']) assert.ok(chips.includes(id), `Journey offers ${id}`);
  assert.equal(await page.locator('#main [data-test="coming-later"], #main [data-test="not-used"]').count(), 0);
  // Now: its page cards are pilot pages.
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home' && !!document.querySelector('#main [data-test="role-shortcuts"]'));
  await page.waitForTimeout(500); // Now fills some cards in after it is drawn
  const nowLinks = await page.$$eval('#main a[href^="#/"]', (as) => as.map((a) => a.getAttribute('href')));
  for (const href of nowLinks) assert.ok(PILOT_MODULES.includes(href.replace(/^#\/?/, '').split(/[/?]/)[0] || 'home'), `Now links to ${href}`);

  // A page outside the pilot, built, frozen or planned: "Not in this version", the way back to Now, no error.
  for (const hash of ['#/stores', '#/engineering', '#/support', '#/beds', '#/dashboard']) {
    await go(page, hash, '#main [data-test="not-in-version"]');
    assert.match(await page.innerText('#main [data-test="not-in-version"]'), /^Not in this version\./, hash);
    assert.equal(await page.locator('#main h2:text-is("Something went wrong")').count(), 0, hash);
    assert.equal(await page.getAttribute('#main [data-test="not-in-version-back"]', 'href'), '#/home');
  }

  // AI helpers: off, and the clinic lead can still switch them.
  await go(page, '#/agents', '[data-test="agents-dial"]');
  assert.equal(await page.getAttribute('[data-test="agents-dial"]', 'data-dial-now'), 'off', 'AI helpers start off');
  assert.equal(await page.isDisabled('[data-dial="advise"]'), false, 'the person can still turn them on');
  assert.deepEqual(errors, []);
  await context.close();
});
