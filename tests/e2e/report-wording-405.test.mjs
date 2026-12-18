// ospeli/ospeli#405 items 3 and 4 (polyclinic practice manager re-review, round 2, 6 Dec 2026).
// Item 3 done_when: the January report heading reads "1 to 12 January 2027 (so far)" (the month said
// once). Item 4: after a clinic's own setup, the role picker under Me and the owner picker of a walk's
// action list only the polyclinic's roles (no ward, maternity or critical care roles; #375).
// Example Polyclinic and made-up site names only; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';
import { walkIt, WALK1 } from './result-seed.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';
import { ROLES, POLYCLINIC_ROLES, PILOT_ROLES } from '../../web/app/core/model.js';
import { OWN_PILOT } from '../../web/app/core/own-setup.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.SHOTS_DIR || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const POLY = ROLES.filter((r) => POLYCLINIC_ROLES.includes(r.id)).map((r) => r.name);
// The pickers offer the polyclinic's roles; in the pilot build (OWN_PILOT, pilot-1 tag) the pilot's only.
const OFFERED = OWN_PILOT ? ROLES.filter((r) => PILOT_ROLES.includes(r.id)).map((r) => r.name) : POLY;

for (const [width, height] of [[360, 800], [390, 844], [1280, 900]]) {
  test(`#405 item 3 at ${width} px: on 12 January the report heading says the month once`, async () => {
    // 12 January 2027, 10:00 at Example Polyclinic (UTC-4): January is the month so far.
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: '2027-01-12T14:00:00Z', example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(page, 'outpatient-manager');
    await page.evaluate(() => { location.hash = '#/month-report?month=2027-01'; });
    await page.waitForSelector('[data-test="month-report"] [data-part="action"]');
    const head = flat(await page.innerText('[data-test="month-report"] .mr-head .meta'));
    assert.match(head, /^Monthly report, 1 to 12 January 2027 \(so far\)\./, head);
    assert.equal((head.match(/Jan/g) || []).length, 1, `the month once: ${head}`);
    // A month that is over: its name alone.
    await page.click('[data-test="mr-prev"]');
    await page.waitForFunction(() => /December 2026/.test(document.querySelector('[data-test="month-report"] h2')?.textContent || ''));
    assert.match(flat(await page.innerText('[data-test="month-report"] .mr-head .meta')), /^Monthly report, December 2026\. /);
    await page.click('[data-test="mr-next"]');
    await page.waitForFunction(() => /January 2027/.test(document.querySelector('[data-test="month-report"] h2')?.textContent || ''));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/405-report-heading-${width}.png` });
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('#405 item 4: after own setup, the role picker and the action owner picker list only the polyclinic\'s roles', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2026-11-10T14:00:00Z', example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  // Before: Example Polyclinic as it is loaded on a new phone (every role, as before; #375 is its own issue).
  await page.waitForSelector('html[data-ready="true"]');
  // #420: own setup keeps the role this phone already had (when it is a polyclinic role), so that role is the person's own role below.
  const ownRole = await page.evaluate(() => document.documentElement.dataset.role);
  assert.ok(POLYCLINIC_ROLES.includes(ownRole), `the phone starts on a polyclinic role (${ownRole})`);
  // Own setup, defaults accepted (made-up site names "Main site" and "Second site").
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  for (const s of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${s}"]`);
    await page.waitForTimeout(TAP_GUARD_MS + 100);
    await page.locator('#main [data-test="own-next"]').tap();
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await page.waitForTimeout(TAP_GUARD_MS + 100);
  await page.locator('#main [data-test="own-finish"]').tap();
  // A confirm may ask first (another item of #405); accept it if it shows.
  const confirm = page.locator('#main [data-test="own-confirm-yes"], dialog[open] [data-test="own-confirm-yes"]');
  await page.waitForFunction(() => /^#\/clinics/.test(location.hash) || !!document.querySelector('[data-test="own-confirm-yes"]'), null, { timeout: 60000 });
  if (await confirm.count()) { await page.waitForTimeout(TAP_GUARD_MS + 100); await confirm.first().tap(); }
  await page.waitForFunction(() => /^#\/clinics/.test(location.hash) && document.documentElement.dataset.ready === 'true' && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });
  assert.equal(await page.evaluate(() => document.querySelector('.hospital-name')?.textContent), 'Main site and Second site');

  // Stored: the polyclinic's roles only.
  const stored = await page.evaluate(async () => (await window.ospeli.core.listEntities('role')).map((e) => e.roleId).sort());
  assert.deepEqual(stored, [...POLYCLINIC_ROLES].sort());

  // Me: the role picker.
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('#main #role-select');
  const mine = await page.locator('#role-select option').allTextContents();
  assert.deepEqual([...mine].sort(), [...OFFERED].sort(), `role picker: ${mine.join(', ')}`);
  assert.ok(mine.length <= 10);
  for (const n of mine) assert.doesNotMatch(n, /ward|midwife|neonatal|critical/i);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/405-me-roles-390.png`, fullPage: true });

  // A walk's action: the owner picker.
  await walkIt(page, WALK1, { department: 'outpatients' });
  const mapId = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps', null))?.maps?.[0]?.id);
  await page.evaluate((id) => { location.hash = `#/process/${id}`; }, mapId);
  await page.waitForSelector('[data-test="result-action-open"]');
  await page.locator('[data-test="result-action-open"]').first().tap();
  await page.waitForSelector('[data-test="result-action-form"]');
  const owners = await page.locator('[data-test="ra-owner"] option').allTextContents();
  assert.deepEqual([...owners].sort(), [...OFFERED].sort(), `owner picker: ${owners.join(', ')}`);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.role), ownRole, 'own setup kept the phone\'s role (#420)');
  assert.equal(await page.inputValue('[data-test="ra-owner"]'), ownRole, 'the owner starts as the person\'s own role');
  if (SHOTS) await page.locator('[data-test="result-action"]').screenshot({ path: `${SHOTS}/405-owner-roles-390.png` });
  assert.deepEqual(errors, []);
  await context.close();
});
