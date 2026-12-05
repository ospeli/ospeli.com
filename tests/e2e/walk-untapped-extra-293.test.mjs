// ospeli/ospeli#293 (walk retest, 4 Dec 2026), in the browser on a phone, 390 by 844.
// Outpatients, first walk on the example list. After "Seen by a doctor" the person adds a step that
// is not on the list ("Form printed", Reception). "Test or scan done" did not happen on this visit,
// so the "Medicines collected" row is tapped instead. After Finish:
//   (a) the result table still has a "Test or scan done" row, saying "not timed";
//   (b) "Form printed" is marked as not on the list, in the table and on the bar ("+");
//   (c) walk 2's list still offers "Test or scan done", and does not take "Form printed" as a list step.
// The clock is the page's own, moved forward by the test. Synthetic walks only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const row = (n) => `[data-test="walk-list-row"][data-n="${n}"]`;
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const waiting = (page) => page.waitForSelector('[data-test="walk"][data-state="waiting"]');
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png`, fullPage: true }); };

test('390x844, outpatients: a list step not tapped stays on the map and on walk 2\'s list; an extra step is marked "+", not on the list', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process/walk', touch: true, department: 'outpatients', clock: '2026-12-04T09:00:00' });
  await page.waitForSelector('[data-test="walk-before"]');
  await page.tap('[data-test="walk-before-ok"]');
  await waiting(page);
  await page.clock.fastForward(20 * 1000);
  await page.tap(main); await drawnAs(page, 'Checked in at reception starts');
  for (const name of ['Checked in at reception', 'Seen by a nurse', 'Seen by a doctor']) {
    await page.clock.fastForward(50 * 1000);
    await page.tap(main); await drawnAs(page, `${name} done`);
    await page.clock.fastForward(90 * 1000);
    await page.tap(main); await waiting(page);
  }
  // A step not on the list: "Form printed", by Reception.
  await page.clock.fastForward(40 * 1000);
  await page.tap('[data-test="walk-other"]');
  await page.waitForSelector('[data-test="walk-extra"]');
  await page.fill('#wk-xname', 'Form printed');
  await page.tap('[data-test="walk-extra-roles"] [data-chip="xrole"]:has-text("Reception")');
  await page.tap('[data-test="walk-extra-save"]');
  await drawnAs(page, 'Form printed done');
  await page.clock.fastForward(30 * 1000);
  await page.tap(main); await waiting(page);
  // "Test or scan done" did not happen: the "Medicines collected" row is tapped instead.
  await page.clock.fastForward(60 * 1000);
  await page.tap(row(6));
  await page.waitForSelector('[data-test="walk"][data-state="step"]');
  await page.clock.fastForward(80 * 1000);
  await page.tap(main); await waiting(page);
  if (await page.locator('[data-test="walk-sheet"]').count()) await page.tap('[data-test="walk-later"]');
  await page.clock.fastForward(40 * 1000);
  await drawnAs(page, 'Next visit booked starts');
  await page.tap(main); await drawnAs(page, 'Next visit booked done');
  await page.clock.fastForward(60 * 1000);
  await page.tap(main); await waiting(page);
  await page.clock.fastForward(20 * 1000);
  await drawnAs(page, 'Patient left');
  await page.tap(main); await drawnAs(page, 'Finish walk');
  await page.tap(main);
  await page.waitForSelector('[data-test="walk-check"]');
  await page.tap('[data-test="walk-check-ok"]');
  await page.waitForFunction(() => /^#\/process\/map-/.test(location.hash));
  await page.waitForSelector('[data-test="result-table"] tbody tr');
  await shot(page, 'w1-result-293');

  const rows = await page.$$eval('[data-test="result-table"] tbody tr', (trs) => trs.map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()));
  // (a) The list step that was not tapped keeps its row, and says it was not timed.
  const test1 = rows.find((r) => /Test or scan done/.test(r));
  assert.ok(test1, `a row for "Test or scan done" (${JSON.stringify(rows)})`);
  assert.match(test1, /did not happen|not timed/);
  // (b) The extra step is marked as not on the list, in the table and on its bar.
  const form = rows.find((r) => /Form printed/.test(r));
  assert.ok(form, `a row for "Form printed" (${JSON.stringify(rows)})`);
  assert.match(form, /^\+ Form printed/);
  assert.match(form, /not on the list/i);
  // List numbers stay the list's: "Medicines collected" is 6 whatever was added before it.
  assert.ok(rows.some((r) => /^6\. Medicines collected/.test(r)), JSON.stringify(rows));
  assert.ok(rows.some((r) => /^5\. Test or scan done/.test(r)), JSON.stringify(rows));
  const nums = await page.$$eval('[data-test="walk-bars"] [data-test="bar-num"]', (els) => els.map((e) => e.textContent.trim()));
  assert.ok(nums.includes('+'), `a "+" on the bar for the extra step (${JSON.stringify(nums)})`);
  assert.ok(!nums.includes('5'), `no "5" on the bar: step 5 was not timed (${JSON.stringify(nums)})`);

  // (c) Walk 2's list is the example list as walked: "Test or scan done" is still on it, "Form printed" is not.
  await page.tap('[data-test="walk-again"]');
  await page.waitForSelector('[data-test="walk-before-ok"]');
  await page.tap('[data-test="walk-before-ok"]');
  await waiting(page);
  const list2 = await page.locator('[data-test="walk-list-row"] .wl-what b').allTextContents();
  await shot(page, 'w2-list-293');
  assert.deepEqual(list2, ['Arrived', 'Checked in at reception', 'Seen by a nurse', 'Seen by a doctor', 'Test or scan done', 'Medicines collected', 'Next visit booked', 'Left']);
  assert.deepEqual(errors, []);
  await context.close();
});
