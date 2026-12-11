// ospeli/ospeli#472 item 3 in the browser (Critic, 11 Dec): an outpatient manager tries the weekly
// routine on the demo before January with two fresh Example Polyclinic phones. Phone A saves its weekly
// file on the Data page; phone B adds it with one tap. Before the fix B said "14 new walks … 8 not
// added: a map holds at most 20 walks" and asked to join the example's own maps: the example walks
// were pooled under each phone's random tag. done_when: the add finds "0 new walks" and B's example
// maps keep their walks. Synthetic example data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-11T15:00:00.000Z';
const go = async (page, hash, sel) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x && document.documentElement.dataset.ready === 'true', hash);
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};
const exampleWalks = (page) => page.evaluate(async () => ((await window.ospeli.core.getMeta('process-maps', null))?.maps || []).filter((m) => m.walk).map((m) => (m.walks || []).length));

test('#472 item 3 at 390x844: two fresh example phones, one weekly file added: 0 new walks, no join question, no walk doubled', { timeout: 240000 }, async () => {
  const phones = [];
  for (let i = 0; i < 2; i++) {
    const p = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(p.page, 'outpatient-manager');
    await go(p.page, '#/data', '[data-test="week-pool"]');
    phones.push(p);
  }
  const [A, B] = phones;
  const [download] = await Promise.all([A.page.waitForEvent('download'), A.page.locator('[data-test="week-save"]').tap()]);
  const file = await download.path();
  assert.ok(file, 'phone A saved its weekly file');

  const before = await exampleWalks(B.page);
  assert.ok(before.reduce((a, b) => a + b, 0) >= 10, `the example holds walks: ${before}`);
  await B.page.waitForTimeout(TAP_GUARD_MS + 100);
  await B.page.setInputFiles('[data-test="week-file"]', file);
  await B.page.waitForFunction(() => document.querySelector('[data-test="week-status"]').textContent.length > 0 || !document.querySelector('[data-test="week-ask"]').hidden, null, { timeout: 60000 });
  assert.equal(await B.page.locator('[data-test="week-ask"]').isHidden(), true, 'no question about joining the example\'s own maps');
  const said = await B.page.textContent('[data-test="week-status"]');
  assert.match(said, /Walks: 0 new walks, \d+ already here\./, said);
  assert.doesNotMatch(said, /not added: a map holds at most/, said);
  assert.deepEqual(await exampleWalks(B.page), before, 'no example walk doubled');
  for (const p of phones) { assert.deepEqual(p.errors, []); await p.context.close(); }
});
