// ospeli/ospeli#329 (pilot pack P6): one tie rule and one rounding rule for a walk's figures, on every
// screen that shows them: the walk itself, the Result (headline, the bar chart and its line, the step
// table, Copy as text), Edit map (step rows and the guide) and Now.
//   Tie rule: when steps tie for the longest wait, every tied step is named, in walk order, the time
//     said once ("3 min 20 s before “A” and “B”").
//   Rounding rule: one step's time on one walk (its wait, its hands-on) under 5 minutes keeps its
//     seconds ("2 min 31 s"); from 5 minutes, whole minutes. The rule is core/durations.js stepTime.
// Synthetic imaging visit at no real site, made through the commands; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { ME } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const tick = (page, s) => page.clock.fastForward(s * 1000);

// The imaging list: 1 Arrived (a moment), 2 Registered, 3 Safety questions, 4 Changed into gown, 5 Cannula or prep,
// 6 Scan, 7 Recovery, 8 Left (a moment); 4 and 7 do not happen on this walk.
// Registered takes 151 s hands-on; the wait before Safety questions is 151 s. The waits before
// "Cannula or prep" and "Scan" tie at 200 s, the longest.
const TIED = 'Longest waits, tied: 3 min 20 s before “Cannula or prep” and “Scan”';
const T151 = '2 min 31 s';

test('#329 at 390 px: tied waits name the same steps everywhere, and 151 s reads "2 min 31 s" everywhere', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-02T09:00:00Z', department: 'imaging' });
  // The clock stands still between taps, so every time is the exact whole second set here.
  await page.clock.pauseAt(await page.evaluate(() => Math.ceil((Date.now() + 1000) / 1000) * 1000));
  await run(page, 'ospeli_walks_start', { title: 'Outpatient scan', guidanceSeen: true, department: 'imaging' });
  await tick(page, 10); await run(page, 'ospeli_walks_step_start', { listStep: 1 });
  for (const [n, wait, work] of [[2, 60, 151], [3, 151, 60], [5, 200, 120], [6, 200, 240]]) {
    await tick(page, wait); await run(page, 'ospeli_walks_step_start', { listStep: n }); await tick(page, work); await run(page, 'ospeli_walks_step_done');
  }
  await tick(page, 40); await run(page, 'ospeli_walks_step_start', { listStep: 8 });

  // The walk screen, before Finish: each list row says what the taps gave.
  await page.goto(`${env.appUrl}#/process/walk`); await page.waitForSelector('[data-test="walk-list-row"][data-n="3"]');
  const rowText = (n) => page.textContent(`[data-test="walk-list-row"][data-n="${n}"] .wl-role`).then(flat);
  assert.equal(await rowText(2), `Reception · waited 1 min · ${T151} hands-on`, 'walk screen, Registered');
  assert.equal(await rowText(3), `Imaging staff · waited ${T151} · 1 min hands-on`, 'walk screen, Safety questions');
  assert.equal(await rowText(5), 'Radiology nurse · waited 3 min 20 s · 2 min hands-on', 'walk screen, Cannula or prep');

  const fin = await run(page, 'ospeli_walks_finish', { namesConfirmed: true, leftover: 'did-not-happen' });
  const map = await run(page, 'ospeli_maps_get', { mapId: fin.mapId });
  const nameOf = (id) => map.today.steps.find((s) => s.id === id)?.name;

  // ---- Result
  await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  const head = flat(await page.textContent('[data-test="walk-longest"]'));
  assert.equal(head, TIED, 'the headline');
  assert.equal(flat(await page.textContent('[data-test="bar-longest"]')), TIED, 'the line under the bar says the headline\'s words');
  // The bar chart outlines the same steps, in walk order.
  const ringed = await page.$$eval('[data-test="bar-walk"] i[data-longest="true"]', (is) => [...new Set(is.map((i) => i.dataset.step))]);
  assert.deepEqual(ringed.map(nameOf), ['Cannula or prep', 'Scan'], 'the chart outlines the tied steps');
  const cells = (name) => page.evaluate((n) => [...document.querySelectorAll('[data-test="result-table"] tbody tr')].filter((tr) => tr.querySelector('th b')?.textContent.includes(n))
    .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()))[0][0], name);
  assert.equal(await cells('Registered'), `wait 1 min · ${T151}`, 'the table, Registered');
  assert.equal(await cells('Safety questions'), `wait ${T151} · 1 min`, 'the table, Safety questions');
  // Copy as text.
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.tap('[data-test="result-copy"]');
  const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
  assert.ok(copied.includes(`\n${TIED}\n`), `Copy as text gives the headline: ${copied}`);
  assert.match(copied, new RegExp(`Registered \\(Reception\\): wait 1 min · ${T151}\\n`));
  assert.match(copied, new RegExp(`Safety questions \\(Imaging staff\\): wait ${T151} · 1 min\\n`));
  assert.doesNotMatch(copied, /Registered \(Reception\): wait 1 min · 3 min/);

  // ---- Edit map: step rows and the guide.
  await page.tap('[data-test="tab-edit"]'); await page.waitForSelector('[data-test="step-list"]');
  const lis = await page.$$eval('[data-test="step-list"] > li', (els) => els.map((li) => ({ name: li.querySelector('b, .name, strong')?.textContent.trim(), text: li.textContent.replace(/[▾▴]/g, '').replace(/\s+/g, ' ').trim(), hot: !!li.querySelector('.wait.hot') })));
  const li = (n) => lis.find((x) => x.text.includes(n));
  assert.match(li('Registered').text, new RegExp(`Reception · hands-on ${T151}`), 'Edit map, Registered');
  assert.match(li('Safety questions').text, new RegExp(`Waits ${T151}`), 'Edit map, Safety questions');
  assert.deepEqual(lis.filter((x) => x.hot).map((x) => ['Cannula or prep', 'Scan'].find((n) => x.text.includes(n))), ['Cannula or prep', 'Scan'], 'Edit map rings the tied steps');
  const guide = flat(await page.textContent('[data-test="guide"]'));
  assert.ok(guide.includes('Longest wait on this walk, tied: 3 min 20 s before “Cannula or prep” and “Scan”'), `the guide names the tie in the same words: ${guide.slice(0, 400)}`);

  // ---- Now
  // Now fills its walk line in once the page is on screen (ospeli/ospeli#427), after a frame: let the
  // clock, paused above for exact taps, run again so the frame comes.
  await page.clock.resume();
  await page.goto(`${env.appUrl}#/home`); await page.waitForSelector('[data-test="now-walk-line"]');
  assert.equal(flat(await page.textContent('[data-test="now-walk-line"]')), `Outpatient scan: ${TIED.replace('Longest', 'longest')}`, 'Now names both tied steps with the same time');
  assert.deepEqual(errors, []);
  await context.close();
});
