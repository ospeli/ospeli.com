// ospeli/ospeli#334 (split from #172, walk point 2): a one-walk Result that has an interruption says
// what one is under "How to read this": a step marked "Step held up" and carried on, whose time
// standing still counts as waiting. A walk with no interruption has no such line. Synthetic imaging
// visits at no real site, made through the commands; the page's clock is pinned and moved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt, WALK1 } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const open = () => openPage(env, { path: '#/process', touch: true, width: 360, height: 640, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging' });
const flat = (s) => s.replace(/\s+/g, ' ').trim();

test('360 px: a walk with an interruption defines it once under "How to read this" (#334)', async () => {
  const { context, page, errors } = await open();
  await walkIt(page, WALK1);
  await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  await page.waitForSelector('[data-test="read-this"]', { state: 'attached' });
  assert.equal(await page.locator('[data-test="read-interruption"]').count(), 1);
  const line = flat(await page.textContent('[data-test="read-interruption"]'));
  assert.match(line, /^An interruption is a step marked “Step held up” and then carried on\./);
  assert.match(line, /counts as waiting/);
  assert.match(line, /Local definition\.$/);
  assert.equal(await page.evaluate(() => document.querySelector('[data-test="read-this"]').open), false, 'the list stays folded, so the page is no taller');
  assert.deepEqual(errors, []);
  await context.close();
});

test('360 px: a walk with no interruption has no such line (#334)', async () => {
  const { context, page, errors } = await open();
  await walkIt(page, WALK1.map(({ stopAfter, stood, ...s }) => s));
  await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  await page.waitForSelector('[data-test="read-this"]', { state: 'attached' });
  assert.equal(await page.locator('[data-test="read-interruption"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
