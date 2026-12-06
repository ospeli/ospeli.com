// ospeli/ospeli#293, lead read of 6 Dec: Edit map showed a first walk's list step that was not tapped
// as timed and "added by hand" ("hands-on under 1 min · added by hand"), and numbered the steps 1 to 9
// where the Result says 1, 2, 3, 4, +, 5, 6. Edit map now says what the Result says: the step is
// "not timed", the step not on the list is "+", the list steps keep the list's numbers.
// Outpatients, first walk on the example list, as walk-untapped-extra-293; then Edit map at 390, 360
// and 1280 px wide, in the List view and the By role view. The clock is the page's own. Synthetic walks only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const row = (n) => `[data-test="walk-list-row"][data-n="${n}"]`;
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const waiting = (page) => page.waitForSelector('[data-test="walk"][data-state="waiting"]');
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png`, fullPage: true }); };
const flat = (t) => t.replace(/\s+/g, ' ').trim();

test('Edit map after a first walk: a list step not tapped says "not timed", the step not on the list is "+", numbers as on the Result', async () => {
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
  await page.clock.fastForward(40 * 1000);
  await page.tap('[data-test="walk-other"]');
  await page.waitForSelector('[data-test="walk-extra"]');
  await page.fill('#wk-xname', 'Form printed');
  await page.tap('[data-test="walk-extra-roles"] [data-chip="xrole"]:has-text("Reception")');
  await page.tap('[data-test="walk-extra-save"]');
  await drawnAs(page, 'Form printed done');
  await page.clock.fastForward(30 * 1000);
  await page.tap(main); await waiting(page);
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
  // The Result's own numbers, to match.
  const resultNums = await page.$$eval('[data-test="result-table"] tbody tr', (trs) => trs.map((tr) => (tr.textContent.replace(/\s+/g, ' ').trim().match(/^(\+|\d+)/) || [])[1]).filter(Boolean));
  // "How to read this" on the Result does not call the step not tapped "added by hand".
  assert.doesNotMatch(flat(await page.textContent('[data-test="read-this"]')), /added by hand/);

  const hash = await page.evaluate(() => location.hash);
  await page.evaluate((h) => { location.hash = `${h}/edit`; }, hash);
  await page.waitForSelector('[data-test="step-list"] li');
  const items = async () => page.$$eval('[data-test="step-list"] > li', (lis) => lis.map((li) => ({ num: li.querySelector('.num').textContent.trim(), text: li.querySelector('.what').textContent.replace(/\s+/g, ' ').trim() })));
  const list = await items();
  const of = (name) => list.find((x) => x.text.startsWith(name));
  const test5 = of('Test or scan done');
  assert.ok(test5, JSON.stringify(list));
  assert.match(test5.text, /not timed/);
  assert.doesNotMatch(test5.text, /added by hand|hands-on/);
  assert.equal(test5.num, '5');
  assert.equal(of('Form printed').num, '+');
  assert.equal(of('Medicines collected').num, '6');
  assert.deepEqual(list.map((x) => x.num), resultNums, `Edit map numbers ${JSON.stringify(list.map((x) => x.num))}, the Result's ${JSON.stringify(resultNums)}`);
  assert.equal(await page.locator('[data-test="walk-badge"]').first().textContent(), 'Measured on one walk');

  for (const [w, h] of [[390, 844], [360, 740], [1280, 860]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(150);
    await shot(page, `edit-map-293-${w}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${w} px`);
    const box = await page.locator('[data-test="step-list"] > li', { hasText: 'Test or scan done' }).locator('[data-test="step-change"]').boundingBox();
    assert.ok(box.height >= 44 && box.width >= 44, `the step's change button is ${box.width} by ${box.height} at ${w} px`);
    const num = await page.locator('[data-test="step-list"] > li', { hasText: 'Form printed' }).locator('.num').evaluate((e) => ({ size: parseFloat(getComputedStyle(e).fontSize), right: e.getBoundingClientRect().right, inner: window.innerWidth }));
    assert.ok(num.size >= 15 && num.right <= num.inner, `"+" at ${w} px: ${JSON.stringify(num)}`);
  }

  // The By role view says the same.
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.tap('[data-test="view-map"]').catch(() => page.click('[data-test="view-map"]'));
  await page.waitForSelector('.pm-step');
  const cards = await page.$$eval('.pm-step', (bs) => bs.map((b) => b.textContent.replace(/\s+/g, ' ').trim()));
  await shot(page, 'edit-map-293-by-role');
  const card5 = cards.find((t) => /Test or scan done/.test(t));
  assert.match(card5, /^Step 5\s*Test or scan done.*not timed/);
  assert.match(cards.find((t) => /Form printed/.test(t)), /^\+ Not on the list\s*Form printed/);
  assert.match(cards.find((t) => /Medicines collected/.test(t)), /^Step 6\s*Medicines collected/);
  assert.deepEqual(errors, []);
  await context.close();
});
