// Crew night 18, on a phone: under a minute, the Result says the seconds the walk timed.
//   (a) A 10-minute wait the person walking stepped out of for 40 s: the headline says "40 s more of
//       it not seen", never "under 1 min more of it not seen".
//   (b) Two short walks: the waiting across them reads "20 s to 45 s", never "under 1 min".
// Synthetic visits at no real site, made through the commands; the page's clock is pinned and moved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const ME = { type: 'human', role: 'ops-manager' };
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const tick = (page, s) => page.clock.fastForward(s * 1000);
const open = () => openPage(env, { width: 360, height: 740, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-02T09:00:00Z', department: 'imaging' });

test('360 px (a): a long wait with a short pause says the unseen seconds beside the headline', async () => {
  const { context, page, errors } = await open();
  await run(page, 'ospeli_walks_start', { title: 'Outpatient scan', guidanceSeen: true, department: 'imaging' });
  for (const [name, role] of [['Checked in', 'Reception']]) {
    await tick(page, 10); await run(page, 'ospeli_walks_step_start'); await tick(page, 60); await run(page, 'ospeli_walks_step_done'); await run(page, 'ospeli_walks_step_name', { name, role });
  }
  // The wait before "Scan": 5 min seen, 40 s not seen, 5 min seen.
  await tick(page, 300); await run(page, 'ospeli_walks_pause'); await tick(page, 40); await run(page, 'ospeli_walks_resume'); await tick(page, 300);
  await run(page, 'ospeli_walks_step_start'); await tick(page, 240); await run(page, 'ospeli_walks_step_done'); await run(page, 'ospeli_walks_step_name', { name: 'Scan', role: 'Imaging staff' });
  const fin = await run(page, 'ospeli_walks_finish');
  await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  const head = flat(await page.textContent('[data-test="walk-longest"]'));
  assert.equal(head, 'Longest wait: at least 10 min before “Scan” (40 s more of it not seen)');
  assert.doesNotMatch(head, /under 1 min/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('360 px (b): two short walks: the waiting across them is said in seconds', async () => {
  const { context, page, errors } = await open();
  const steps = (w1, w2) => [{ name: 'Checked in', role: 'Reception', wait: 0, work: 30 }, { name: 'Seen', role: 'Nurse', wait: w1, work: 40 }, { name: 'Left', role: 'Reception', wait: w2, work: 20 }];
  const fin = await walkIt(page, steps(10, 10), { title: 'Quick check' });
  await tick(page, 3600);
  await walkIt(page, steps(20, 25), { mapId: fin.mapId });
  await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  const parts = flat(await page.textContent('[data-test="walk-range-parts"]'));
  assert.match(parts, /^Waiting 20 s to 45 s · hands-on /, parts);
  const answer = flat(await page.textContent('[data-test="walk-answer"]'));
  assert.doesNotMatch(answer, /under 1 min/, answer);
  assert.deepEqual(errors, []);
  await context.close();
});
