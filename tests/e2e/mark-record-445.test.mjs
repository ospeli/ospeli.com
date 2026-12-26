// #445 point 5 (the mark is a record): on a phone (390 by 844) a person marks a change with what changed,
// the step they expect to change and the direction expected, each one pick from a fixed list. The
// mark keeps the date and the role; the Result's change box and Copy as text say it in plain words,
// and never say the change worked. Synthetic imaging visit (result-seed.mjs); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { twoWalkMap } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const flat = (s) => s.replace(/\s+/g, ' ').trim();

test('390 by 844: mark a change with picks; the Result says the record; no typed text is kept', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', width: 390, height: 844, touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging' });
  await twoWalkMap(page);
  await page.goto(`${env.appUrl}#/process/map-001`);
  await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  await page.tap('[data-test="change-open"]');
  assert.deepEqual(await page.locator('[data-test="change-what"] option').allTextContents(), ['Not said', 'Staffing', 'Room or layout', 'Order of steps', 'Equipment', 'Booking times', 'Something else']);
  assert.deepEqual(await page.locator('[data-test="change-expect"] option').allTextContents(), ['Not said', 'Shorter', 'Longer', 'Not sure']);
  assert.equal(await page.locator('[data-test="change-box"] input, [data-test="change-box"] textarea').count(), 0, 'no free text');
  await page.selectOption('[data-test="change-after"]', '1');
  await page.selectOption('[data-test="change-what"]', 'step-order');
  await page.selectOption('[data-test="change-step"]', { label: '5. Scan' });
  await page.selectOption('[data-test="change-expect"]', 'shorter');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(sw <= 0, `the open box fits the phone (sideways scroll ${sw})`);
  await page.tap('[data-test="change-save"]');
  await page.waitForSelector('[data-test="change-record"]');
  const stored = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps')).maps[0].changeMark);
  assert.equal(stored.what, 'step-order'); assert.equal(stored.expect, 'shorter'); assert.equal(stored.stepId, 'map-001-s5');
  assert.ok(stored.at && stored.role, 'the date and the role are kept');
  const line = flat(await page.textContent('[data-test="change-record"]'));
  assert.match(line, /^Change marked \w{3} 18 Nov by [A-Z][^:]+: Order of steps; expected Scan to be shorter\.$/);
  assert.equal(flat(await page.textContent('[data-test="change-line"]')), 'Change marked after walk 1: walk 1 is before it, walk 2 after.');
  assert.doesNotMatch(flat(await page.innerText('[data-test="change-box"]')), /worked|improv|better|success/i);
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.tap('[data-test="result-copy"]');
  const copied = await page.waitForFunction(() => window.__copied).then((h) => h.jsonValue());
  assert.ok(copied.includes(line), 'Copy as text carries the record');
  assert.deepEqual(errors, []);
  await context.close();
});
