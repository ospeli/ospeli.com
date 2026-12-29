// Site faults, 28 Dec 2026: in practice (Me, Start practice) nothing is kept, but a walked map's
// Result said "Saved on this device only." under Walk the next patient, and Download CSV, which does
// save a file, was announced "Practice: Downloaded … Not saved." Now the note says practice keeps
// nothing and the toast says the file is saved and the practice walk is not. Synthetic imaging visit
// (result-seed.mjs); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { twoWalkMap } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

test('in practice, the Result does not say "Saved on this device only", and Download CSV says the file is saved (site faults, 28 Dec)', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', width: 390, height: 844 });
  await twoWalkMap(page);
  // Outside practice the note says where the walk is kept.
  await page.evaluate(() => { location.hash = '#/process/map-001'; });
  await page.waitForSelector('[data-test="walk-again-note"]');
  assert.match(await page.locator('[data-test="walk-again-note"]').innerText(), /Saved on this device only\.$/);
  // Practice.
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('[data-test="me-practice-start"]');
  await page.locator('[data-test="me-practice-start"]').tap();
  await page.waitForSelector('[data-test="me-practice-leave"]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.practice), 'on');
  await page.evaluate(() => { location.hash = '#/process/map-001'; });
  await page.waitForSelector('[data-test="walk-again-note"]');
  const note = await page.locator('[data-test="walk-again-note"]').innerText();
  assert.doesNotMatch(note, /Saved on this device/, 'practice keeps nothing');
  assert.match(note, /Practice: not saved\.$/);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.tap('[data-test="result-csv"]')]);
  assert.equal(dl.suggestedFilename(), 'ospeli-outpatient-ct-walks.csv', 'the file is really saved in practice');
  await page.waitForFunction(() => /^Practice: downloaded /.test(document.querySelector('#toast')?.textContent || ''));
  const said = await page.locator('#toast').textContent();
  assert.match(said, /The file is saved; the practice walk is not\.$/);
  assert.doesNotMatch(said, /Not saved\.$/);
  assert.deepEqual(errors, []);
  await context.close();
});
