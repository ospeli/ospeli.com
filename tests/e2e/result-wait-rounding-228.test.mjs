// ospeli/ospeli#228 (six-person audit, 2 Dec 2026), on a phone: one rounding rule for a wait. The
// row of the longest wait and the headline give the same figure for it ("1 min 31 s", never "2 min"
// beside "1 min 31 s"), and so do the line under the bar, Copy as text and Edit map's step row.
// Synthetic imaging visit at no real site, made through the commands; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const flat = (s) => s.replace(/\s+/g, ' ').trim();
const cells = (page, name) => page.evaluate((n) => [...document.querySelectorAll('[data-test="result-table"] tbody tr')].filter((tr) => tr.querySelector('th b')?.textContent.includes(n))
  .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()))[0], name);
// The longest wait is 91 s, before "Scan"; the wait of 75 s before "Registered" is not the longest.
const STEPS = [['Checked in', 'Reception', 0, 60], ['Registered', 'Reception', 75, 120], ['Scan', 'Imaging staff', 91, 240], ['Images checked', 'Imaging staff', 30, 30]]
  .map(([name, role, wait, work]) => ({ name, role, wait, work }));

test('390 px: the 91 s longest wait reads "1 min 31 s" in its row, the headline, under the bar, in Copy as text and in Edit map', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-02T09:00:00Z', department: 'imaging' });
  const fin = await walkIt(page, STEPS, { title: 'Outpatient scan' });
  await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  const head = flat(await page.textContent('[data-test="walk-longest"]'));
  assert.equal(head, 'Longest wait: 1 min 31 s before “Scan”');
  const row = (await cells(page, 'Scan'))[0];
  assert.equal(row, 'wait 1 min 31 s · 4 min', 'the row gives the figure the headline gives');
  assert.equal((await cells(page, 'Registered'))[0], 'wait 1 min 15 s · 2 min', 'a wait that is not the longest follows the same rule');
  assert.equal(flat(await page.textContent('[data-test="bar-longest"]')), 'Longest wait: 1 min 31 s before “Scan”');
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.tap('[data-test="result-copy"]');
  const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
  assert.match(copied, /\nLongest wait: 1 min 31 s before “Scan”\n/);
  assert.match(copied, /\n3\. Scan \(Imaging staff\): wait 1 min 31 s · 4 min\n/);
  assert.doesNotMatch(copied, /wait 2 min/);
  // Edit map's step row.
  await page.tap('[data-test="tab-edit"]'); await page.waitForSelector('[data-test="step-list"]');
  const waits = await page.$$eval('[data-test="step-list"] > li', (lis) => lis.map((li) => (li.querySelector('.wait')?.textContent || '').replace(/[▾▴]/g, '').replace(/\s+/g, ' ').trim()));
  assert.equal(waits[2], 'Waits 1 min 31 s · the longest wait on this walk');
  assert.equal(waits[1], 'Waits 1 min 15 s');
  assert.deepEqual(errors, []);
  await context.close();
});
