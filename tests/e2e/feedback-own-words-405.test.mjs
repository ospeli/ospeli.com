// ospeli/ospeli#405 r5 (hospitality re-review, 9 Dec; still open in r8, 10 Dec).
// done_when: on an own-set-up phone with no feedback, the Feedback pages contain no "example hospital".
// A phone that still holds an example site keeps its old words (app-feedback pins them).
// Made-up site names only ("Main site", "Second site"); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();

test('#405 r5: after own setup, the Feedback pages never say "example hospital"', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2026-11-10T14:00:00Z', example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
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
  await page.waitForFunction(() => /^#\/clinics/.test(location.hash) && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
  assert.equal(await page.evaluate(() => document.querySelector('.hospital-name')?.textContent), 'Main site and Second site');

  await setRole(page, 'outpatient-manager');
  await page.evaluate(() => { location.hash = '#/feedback/themes'; });
  await page.waitForSelector('#main .fb-tabs');
  // The empty-state card is shown (no feedback on this phone) and speaks of this phone, not an example.
  await page.waitForSelector('[data-test="no-history"]');
  const note = flat(await page.locator('[data-test="no-history"]').textContent());
  assert.match(note, /^No feedback is recorded on this device yet\./, note);
  assert.doesNotMatch(note, /example/i, note);

  // Every Feedback tab this role sees, the Complaints queue among them.
  const tabs = await page.locator('#main .fb-tabs a[data-tab]').evaluateAll((as) => as.map((a) => a.dataset.tab));
  assert.ok(tabs.includes('queue'), `tabs: ${tabs.join(', ')}`);
  for (const id of tabs) {
    await page.evaluate((t) => { location.hash = `#/feedback/${t}`; }, id);
    await page.waitForFunction((t) => document.querySelector(`#main .fb-tabs a[data-tab="${t}"]`)?.getAttribute('aria-current') === 'page' && document.documentElement.dataset.ready === 'true', id);
    await page.waitForTimeout(300);
    const text = flat(await page.locator('#main').innerText());
    assert.doesNotMatch(text, /example hospital/i, `#/feedback/${id}: ${text.slice(0, 400)}`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});
