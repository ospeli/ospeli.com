// ospeli/ospeli#481 item 1 (Critic, 12 Dec): the before-and-after table did not keep the rounding
// rule printed on the same page (#430: minutes and seconds under 10 minutes, whole minutes from 10):
// "1 to 2 min", "under 1 min", "6 min" for waits with seconds. On a phone, no Before or After cell
// gives a whole-minute range for a time under 10 minutes; copy as text says the same. Synthetic
// 9-step imaging map (result-seed.mjs); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { threeWalkNine } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// A whole-minute time under 10 min with no seconds after it ("2 min ·", "1 to 2 min"), or "under 1 min".
// Every wait and hands-on time in this seed has seconds or is an exact minute, so an exact minute is
// checked against the seed by the cell itself (the first row) and the pattern looks for ranges only.
const WHOLE_RANGE_UNDER_10 = /(^|[^\d])[1-9] to [1-9] min\b|under 1 min/;

test('390 by 844: every Before and After cell of the before-and-after table keeps the rounding rule', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width: 390, height: 844, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging' });
  await threeWalkNine(page);
  await page.goto(`${env.appUrl}#/process/map-001`);
  await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  await page.tap('[data-test="change-open"]');
  await page.selectOption('[data-test="change-after"]', '2');
  await page.tap('[data-test="change-save"]');
  await page.waitForSelector('[data-test="change-remove"]');
  const rows = await page.evaluate(() => [...document.querySelectorAll('[data-test="result-table"] tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim())));
  const sides = rows.flatMap((r) => r.slice(0, 2));
  assert.ok(sides.length >= 18, `the table has its rows (${sides.length} side cells)`);
  for (const c of sides) assert.doesNotMatch(c, WHOLE_RANGE_UNDER_10, `cell "${c}"`);
  // Step 1 waited 60 s and 90 s before, with 120 s and 100 s hands-on (threeWalkNine).
  assert.equal(rows[0][0], 'wait 1 min to 1 min 30 s · 1 min 40 s to 2 min');
  assert.deepEqual(errors, []);
  await context.close();
});
