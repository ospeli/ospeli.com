// ospeli/ospeli#430, design audit 10 Dec 2026 (rounding): the Result's first screen at 360 by 740.
// A walk that waited 1 min 37 s in all, never paused, read "at least 1 min waiting" beside "3 min start
// to finish"; with a second walk the line read "Waiting 1 to 3 min". Now the waiting and the start to
// finish are said by one rule (minutes and seconds under 10 minutes), with no "at least", and the
// longer words still fit the phone: no sideways scroll, text 15 px or more.
// Synthetic visit made through the command layer; the page's clock is moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const ME = { type: 'human', role: 'ops-manager' };
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const NAMES = [['Registered', 'Reception'], ['Safety questions', 'Imaging staff'], ['Scan', 'Imaging staff']];

async function walk(page, steps, mapId = null) {
  await run(page, 'ospeli_walks_start', { guidanceSeen: true, ...(mapId ? { mapId } : { title: 'Outpatient scan' }) });
  for (const [i, [wait, work]] of steps.entries()) {
    await page.clock.fastForward(wait * 1000); await run(page, 'ospeli_walks_step_start');
    await page.clock.fastForward(work * 1000); await run(page, 'ospeli_walks_step_done');
    if (!mapId) await run(page, 'ospeli_walks_step_name', { name: NAMES[i][0], role: NAMES[i][1] });
  }
  await run(page, 'ospeli_walks_finish', {});
}
async function openResult(page, again = false) {
  await page.goto(`${env.appUrl}#/process/map-001`);
  if (again) { await page.reload(); await page.waitForSelector('html[data-ready="true"]'); }
  await page.waitForSelector('html[data-route]');
  await page.waitForSelector('[data-test="walk-answer"]');
}
const fits = (page) => page.evaluate(() => {
  const box = document.querySelector('[data-test="walk-answer"]');
  const texts = [...box.querySelectorAll('*')].filter((e) => e.offsetParent && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  return { sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth, smallest: Math.min(...texts.map((e) => parseFloat(getComputedStyle(e).fontSize))),
    over: texts.filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5).map((e) => e.textContent.trim().slice(0, 30)),
    labels: [...document.querySelectorAll('.result-bars .bar-label')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5).length };
});

test('360x740: one walk that waited 1 min 37 s, never paused, says "1 min 37 s waiting" beside "3 min 12 s start to finish"; two walks say "Waiting 1 min 37 s to 3 min 20 s"', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 740, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-10T09:00:00Z', department: 'imaging' });
  // Waits 20 + 30 + 47 = 97 s; hands-on 25 + 20 + 50 = 95 s.
  await walk(page, [[20, 25], [30, 20], [47, 50]]);
  await openResult(page);
  const big = flat(await page.textContent('[data-test="walk-answer"] .wa-big'));
  const totals = flat(await page.textContent('[data-test="walk-totals"]'));
  assert.equal(big, '3 min 12 s start to finish on this walk');
  assert.equal(totals, '1 min 37 s waiting (51% of this walk) · 1 min 35 s hands-on');
  assert.doesNotMatch(flat(await page.textContent('[data-test="walk-answer"]')), /at least/, 'the walk was never paused');
  // The first screen: the answer's lines are above the fold.
  const bottom = await page.evaluate(() => document.querySelector('[data-test="walk-totals"]').getBoundingClientRect().bottom);
  assertFitsFirstScreen(bottom, 740, `the waiting line is on the first screen (bottom ${bottom})`);
  let f = await fits(page);
  assert.ok(f.sideways <= 0, 'no sideways scroll'); assert.ok(f.smallest >= 15, `smallest text ${f.smallest}px`);
  assert.deepEqual(f.over, []); assert.equal(f.labels, 0, 'the bar labels fit');

  // A second walk: waits 60 + 60 + 80 = 200 s.
  await page.clock.fastForward(3600 * 1000);
  await walk(page, [[60, 30], [60, 30], [80, 60]], 'map-001');
  await openResult(page, true);
  await page.waitForSelector('[data-test="walk-range-parts"]');
  const parts = flat(await page.textContent('[data-test="walk-range-parts"]'));
  assert.match(parts, /^Waiting 1 min 37 s to 3 min 20 s · hands-on /);
  assert.doesNotMatch(flat(await page.textContent('[data-test="walk-answer"]')), /at least/);
  f = await fits(page);
  assert.ok(f.sideways <= 0, 'no sideways scroll'); assert.ok(f.smallest >= 15, `smallest text ${f.smallest}px`);
  assert.deepEqual(f.over, []); assert.equal(f.labels, 0, 'the bar labels fit');
  assert.deepEqual(errors, []);
  await context.close();
});
