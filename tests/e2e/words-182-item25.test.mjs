// ospeli/ospeli#182 item 25 (panel, 28 Dec 2026, decision 2): the words a first-time manager
// stumbled on are gone from the walk screen, the Result tab and the map at 360 by 640, and the
// new words read in their place. Synthetic imaging walks (result-seed.mjs); the clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt, twoWalkMap, WALK1 } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const OLD = /Not on the list|Not as listed|Only on walk|examples, not a sample|handovers between roles|Proposed/;
const open = () => openPage(env, { width: 360, height: 640, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging' });
const goMap = async (page, tail = '') => { await page.goto(`${env.appUrl}#/process/map-001${tail}`); await page.waitForSelector(tail ? '.steps-box' : '[data-test="result-table"]'); };
const flat = (s) => s.replace(/\s+/g, ' ').trim();
// Every word on the page, folded parts and screen-reader text too.
const words = (page) => page.evaluate(() => document.body.textContent.replace(/\s+/g, ' '));
const oldIn = (s) => (s.match(new RegExp(OLD.source, 'g')) || []);

test('360 by 640, two walks: no old words on the Result, the map or the walk screen; the new words in their place', async () => {
  const { context, page, errors } = await open();
  await twoWalkMap(page);

  await goMap(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  const result = await words(page);
  assert.deepEqual(oldIn(result), [], 'Result tab');
  assert.match(flat(await page.innerText('[data-test="result-table"]')), /\+ Contrast check · Radiology nurse Extra step · walk 2 only/);
  assert.match(flat(await page.textContent('[data-test="result-extras"] summary')), /^Different from the list: 1 extra step, 1 step done again$/);
  assert.match(result, /2 walks are a few visits, not every visit/);
  // The existing height check (result-one-screen): at most 2.5 screens.
  const tall = await page.evaluate(() => Math.round(document.querySelector('[data-test="result-panel"]').getBoundingClientRect().bottom - document.querySelector('.result-head').getBoundingClientRect().top));
  assert.ok(tall <= 2.5 * 640, `the Result tab is ${tall} px tall: at most 1600 px`);

  await goMap(page, '/edit');
  assert.deepEqual(oldIn(await words(page)), [], 'Edit map tab');
  assert.equal(await page.textContent('[data-test="v-proposed"]'), 'What if');

  // A third walk: a step timed, then "Change" opens the list.
  await goMap(page);
  await page.clock.fastForward(26 * 3600 * 1000);
  await page.locator('[data-test="walk-again"]').first().tap();
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  assert.deepEqual(oldIn(await words(page)), [], 'walk screen, waiting');
  await page.clock.fastForward(60000); await page.tap('[data-test="walk-main"]'); await page.waitForSelector('[data-test="walk"][data-state="step"]');
  await page.clock.fastForward(60000); await page.tap('[data-test="walk-main"]'); await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  await page.tap('[data-test="walk-change"]');
  await page.waitForSelector('[data-test="walk-pick"]');
  assert.equal(flat(await page.textContent('[data-test="walk-pick-off"]')), 'Another step, not on the list');
  assert.deepEqual(oldIn(await words(page)), [], 'walk screen, which step was it');
  assert.deepEqual(errors, []);
  await context.close();
});

test('360 by 640, one walk: no old words on the Result or the map; the Result says "times it passed to another role"', async () => {
  const { context, page, errors } = await open();
  await walkIt(page, WALK1);
  await goMap(page);
  const result = await words(page);
  assert.deepEqual(oldIn(result), [], 'Result tab');
  assert.match(flat(await page.textContent('[data-test="walk-handoffs"]')), /^\d+ times? it passed to another role$/);
  await goMap(page, '/edit');
  assert.deepEqual(oldIn(await words(page)), [], 'Edit map tab');
  assert.equal(await page.textContent('[data-test="v-proposed"]'), 'What if');
  assert.deepEqual(errors, []);
  await context.close();
});
