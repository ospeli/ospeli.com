// ospeli/ospeli#440 (polyclinic manager re-review r5, finding 5): the Friday combine is the one weekly
// job the manager does in the app, so on the Data page "Combine the week" is the first card, within the
// first screen at 390x844, and the two one-kind cards ("Walks from other phones", "Clinic taps from other
// phones") are not shown open beside it: they sit in one closed group. Their files are still taken by
// "Add a phone's weekly file…" (unit week-combine-426 checks that). A phone set up as its own clinic,
// Outpatient manager, made-up default site names; synthetic only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-13T15:00:00Z'; // a Friday afternoon
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function ownPhone(width, height) {
  const opened = await openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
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
  await page.evaluate(() => window.scrollTo(0, 0));
  return opened;
}

test('390x844, own set-up, Outpatient manager: "Combine the week" is first on the first screen; the walks-only and clinic-taps-only cards are in one closed group', async () => {
  const { context, page, errors } = await ownPhone(390, 844);
  // done_when 1: the heading's top is within the first 844 px.
  const top = await page.evaluate(() => {
    const h2 = [...document.querySelectorAll('#main h2')].find((x) => x.textContent.trim() === 'Combine the week');
    return h2 ? h2.getBoundingClientRect().top + window.scrollY : null;
  });
  assert.ok(top != null, 'the Combine the week heading is on the page');
  assert.ok(top < 844, `Combine the week starts at ${top} px, within the first 844 px`);
  // It is the first card on the page, before Export, the month and Import.
  const firstCard = await page.evaluate(() => document.querySelector('#main .grid > .card')?.dataset.test || null);
  assert.equal(firstCard, 'week-pool');
  const order = await page.evaluate(() => [...document.querySelectorAll('#main .grid > .card h2, #main .grid > .card > summary')].map((x) => x.textContent.trim()));
  assert.ok(order.indexOf('Combine the week') < order.indexOf('Import'), `order: ${order.join(' | ')}`);
  // done_when 2: the two older cards are not shown open; they sit in one closed group.
  const group = page.locator('#main details[data-test="older-pools"]');
  assert.equal(await group.count(), 1);
  assert.equal(await group.evaluate((d) => d.open), false, 'the group is closed on first view');
  assert.equal(await group.locator('[data-test="walks-pool"]').count(), 1, 'walks card inside the group');
  assert.equal(await group.locator('[data-test="clinic-taps-pool"]').count(), 1, 'clinic taps card inside the group');
  assert.equal(await page.locator('#main [data-test="walks-pool"]').isVisible(), false, 'Walks from other phones is not shown open');
  assert.equal(await page.locator('#main [data-test="clinic-taps-pool"]').isVisible(), false, 'Clinic taps from other phones is not shown open');
  assert.equal(await page.locator('#main [data-test="week-add"]').isVisible(), true, 'Add a phone’s weekly file… is shown');
  // The group opens with one tap on its 44 px summary, and its buttons are then 44 px targets.
  const summary = group.locator('summary');
  const sb = await summary.boundingBox();
  assert.ok(sb.height >= 43.5, `summary is ${sb.height} px high`);
  await read(page); await summary.tap();
  assert.equal(await group.evaluate((d) => d.open), true);
  assert.equal(await page.locator('#main [data-test="walks-pool"]').isVisible(), true);
  assert.equal(await page.locator('#main [data-test="clinic-taps-pool"]').isVisible(), true);
  const small = await group.evaluate((d) => [...d.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 43.5).map((b) => b.textContent));
  assert.deepEqual(small, []);
  assert.equal(await noSideways(page), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// done_when 3: 44 px targets and no sideways scroll at 360 and 390 px.
for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}: the weekly card's buttons and the group's summary are 44 px targets; no sideways scroll`, async () => {
    const { context, page, errors } = await ownPhone(width, height);
    const small = await page.evaluate(() => {
      const out = [];
      for (const b of document.querySelectorAll('#main [data-test="week-pool"] button, #main [data-test="older-pools"] > summary')) {
        const r = b.getBoundingClientRect(); if (r.height < 43.5 || r.width < 43.5) out.push(`${b.textContent.trim()}: ${r.width}x${r.height}`);
      }
      return out;
    });
    assert.deepEqual(small, []);
    assert.equal(await noSideways(page), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
