// ospeli/ospeli#440 (polyclinic manager re-review r13, small catch): after an add on "Combine the week",
// the status line ("Clinic taps: 0 new clinic taps, … Nothing was changed.") sat partly under the
// bottom bar at 390x844 and had to be scrolled to be read. The answer to "Save weekly file" and to
// "Add a phone's weekly file…" is now brought above the dock once it is said. A phone set up as its
// own clinic, Outpatient manager, made-up default site names; synthetic only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, placesOf, inViewWhy } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-13T15:00:00Z'; // a Friday afternoon
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);

async function ownPhone() {
  const opened = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC', acceptDownloads: true });
  const { page } = opened;
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  for (const step of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
    await read(page); await page.locator('#main [data-test="own-next"]').click();
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await read(page); await page.locator('#main [data-test="own-finish"]').click();
  await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
  await setRole(page, 'outpatient-manager');
  await page.evaluate(() => { location.hash = '#/data'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/data' && document.documentElement.dataset.ready === 'true');
  await page.waitForSelector('#main [data-test="week-pool"] h2');
  return opened;
}

// Put the given button just above the dock, as a thumb leaves it before a tap: whatever is said below
// it then starts under the bottom bar unless the page brings it up.
const buttonOnDock = (page, sel) => page.evaluate((s) => {
  const b = document.querySelector(s).getBoundingClientRect();
  const dockTop = document.getElementById('dock').getBoundingClientRect().top;
  window.scrollBy(0, b.bottom - (dockTop - 4));
}, sel);
const clearStatus = (page) => page.evaluate(() => { document.querySelector('[data-test="week-status"]').textContent = ''; });
const statusSaid = (page) => page.waitForFunction(() => document.querySelector('[data-test="week-status"]').textContent.length > 0);
// The whole status line is above the dock and below the top of the screen.
// Shown after a tap, so an in-view check above the dock (#231), not a first-screen one.
const inView = async (page) => {
  const [p] = await placesOf(page.locator('[data-test="week-status"]'));
  const dockTop = await page.evaluate(() => document.getElementById('dock').getBoundingClientRect().top);
  return { top: Math.round(p.top), bottom: Math.round(p.bottom), dockTop: Math.round(dockTop), ok: inViewWhy(p, { end: dockTop }) === '' };
};

test('390x844, own set-up, Outpatient manager: the answer to Save weekly file and to an add is above the bottom bar, not under it', async () => {
  const { context, page, errors } = await ownPhone();
  await page.evaluate(() => window.scrollTo(0, 0));
  // Save: a set-up-only file (no tap yet), said in the status line.
  await buttonOnDock(page, '#main [data-test="week-save"]');
  await clearStatus(page);
  await read(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#main [data-test="week-save"]').tap()]);
  await statusSaid(page);
  await page.waitForTimeout(150);
  const saved = await inView(page);
  assert.ok(saved.ok, `after Save, the status line (${saved.top}–${saved.bottom} px) is above the dock (${saved.dockTop} px)`);
  const file = await dl.path();
  // Add: the same phone's file back; whatever it says is said where it can be read.
  await page.evaluate(() => window.scrollTo(0, 0));
  await buttonOnDock(page, '#main [data-test="week-add"]');
  await clearStatus(page);
  await page.setInputFiles('[data-test="week-file"]', file);
  await statusSaid(page);
  await page.waitForTimeout(150);
  const added = await inView(page);
  assert.ok(added.ok, `after an add, the status line (${added.top}–${added.bottom} px) is above the dock (${added.dockTop} px)`);
  assert.deepEqual(errors, []);
  await context.close();
});
