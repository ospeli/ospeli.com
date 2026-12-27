// ospeli/ospeli#391 (pilot pack P6 follow-up): ties and rounding on the Result.
//   1. With two tied longest waits, the action form offers both tied steps. Nothing is chosen for
//      the person: no step is picked and no title is filled in until they pick one, and Create
//      raises nothing until then. The action raised is on the step the person picked.
//   2. "How to read this" (on screen and on paper), Copy as text and the CSV never say times are
//      whole minutes while a figure with seconds ("2 min 31 s") is shown; they say the one rounding
//      rule the figures follow (core/durations.js ROUNDING_WORDS).
// Synthetic imaging visit at no real site, the same walk as walk-tie-rounding-329; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage } from './helpers.mjs';
import { ME } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.SHOTS_DIR || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const tick = (page, s) => page.clock.fastForward(s * 1000);
const actions = (page) => page.evaluate(async () => {
  const { runCommand } = await import('./core/commands.js');
  return (await runCommand(window.ospeli.core, 'ospeli_actions_list', { status: 'all', format: 'detailed' }, { type: 'human', role: 'ops-manager' })).actions;
});

// Registered takes 151 s hands-on; the wait before Safety questions is 151 s ("2 min 31 s"). The
// waits before "Cannula or prep" and "Scan" tie at 200 s, the longest.
async function walkTied(page) {
  await page.clock.pauseAt(await page.evaluate(() => Math.ceil((Date.now() + 1000) / 1000) * 1000));
  await run(page, 'ospeli_walks_start', { title: 'Outpatient scan', guidanceSeen: true, department: 'imaging' });
  await tick(page, 10); await run(page, 'ospeli_walks_step_start', { listStep: 1 });
  for (const [n, wait, work] of [[2, 60, 151], [3, 151, 60], [5, 200, 120], [6, 200, 240]]) {
    await tick(page, wait); await run(page, 'ospeli_walks_step_start', { listStep: n }); await tick(page, work); await run(page, 'ospeli_walks_step_done');
  }
  await tick(page, 40); await run(page, 'ospeli_walks_step_start', { listStep: 8 });
  return run(page, 'ospeli_walks_finish', { namesConfirmed: true, leftover: 'did-not-happen' });
}
const RULE = /in minutes and seconds under 10 minutes .*rounded to the minute from 10 minutes/;
const WHOLE = /whole minutes/i;

async function readAll(page) {
  const read = flat(await page.evaluate(() => { const d = document.querySelector('[data-test="read-this"]'); d.open = true; return d.textContent; }));
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.click('[data-test="result-copy"]');
  const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
  // The CSV the button gives, read from its download.
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-test="result-csv"]')]);
  const csv = await new Promise((res, rej) => dl.createReadStream().then((s) => { let t = ''; s.on('data', (c) => { t += c; }); s.on('end', () => res(t)); s.on('error', rej); }, rej));
  assert.ok(csv.includes('wait seconds'), 'the CSV came down');
  return { read, copied, csv };
}

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`#391 at ${width}: the action form offers both tied steps and picks neither`, async () => {
    const touch = width < 600;
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process', touch, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-02T09:00:00Z', department: 'imaging' });
    const tap = (sel) => (touch ? page.tap(sel) : page.click(sel));
    const fin = await walkTied(page);
    await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    assert.equal(flat(await page.textContent('[data-test="walk-longest"]')), 'Longest waits, tied: 3 min 20 s before “Cannula or prep” and “Scan”');

    await tap('[data-test="result-action-open"]');
    await page.waitForSelector('[data-test="result-action-form"]');
    assert.equal(flat(await page.textContent('[data-test="ra-offer-line"]')), 'Longest waits on walk 1, tied: 3 min 20 s before “Cannula or prep” and “Scan”.');
    const picks = await page.$$eval('[data-test="ra-pick"] input[type="radio"]', (xs) => xs.map((x) => ({ label: x.closest('label').textContent.replace(/\s+/g, ' ').trim(), checked: x.checked })));
    assert.deepEqual(picks.map((p) => p.label), ['“Cannula or prep” (3 min 20 s)', '“Scan” (3 min 20 s)'], 'both tied steps, in walk order');
    assert.ok(picks.every((p) => !p.checked), 'no step is picked for the person');
    assert.equal(await page.inputValue('[data-test="ra-title"]'), '', 'no title until a step is picked');
    for (const box of await page.$$eval('[data-test="ra-pick"] label', (ls) => ls.map((l) => l.getBoundingClientRect().height))) assert.ok(box >= 44, `a 44 px pick (${box})`);
    if (SHOTS) await page.locator('[data-test="result-action"]').screenshot({ path: `${SHOTS}/tie-form-${width}.png` });
    // Create with nothing picked raises nothing and says why.
    await tap('[data-test="result-action-create"]');
    assert.match(flat(await page.textContent('[data-test="ra-msg"]')), /Pick which wait/);
    assert.equal((await actions(page)).length, 0, 'nothing raised without a pick');
    // The person picks the second tied step: the title follows it, and the action is on it.
    await tap('[data-test="ra-pick"] label:nth-of-type(2)');
    assert.equal(await page.inputValue('[data-test="ra-title"]'), 'Look at the wait before “Scan”');
    await tap('[data-test="result-action-create"]');
    await page.waitForSelector('[data-test="ra-item"]');
    const made = await actions(page);
    assert.equal(made.length, 1);
    const map = await run(page, 'ospeli_maps_get', { mapId: fin.mapId });
    const scanId = map.today.steps.find((s) => s.name === 'Scan').id;
    const onStep = await page.evaluate(async (src) => { const { stepIdOfSource } = await import('./core/walk-actions.js'); return src.filter((s) => s.kind === 'walk').map((s) => stepIdOfSource(s.id)); }, made[0].sources);
  assert.deepEqual(onStep, [scanId], `the action is on the step picked: ${JSON.stringify(made[0].sources)}`);
    // The other tied step can still be made an action: one step, offered alone.
    await tap('[data-test="result-action-open"]');
    await page.waitForSelector('[data-test="result-action-form"]');
    assert.equal(flat(await page.textContent('[data-test="ra-offer-line"]')), 'Longest waits on walk 1, tied: 3 min 20 s before “Cannula or prep” and “Scan”.');
    assert.equal(await page.locator('[data-test="ra-pick"]').count(), 0, 'one tied step is left, so there is nothing to pick between');
    assert.equal(await page.inputValue('[data-test="ra-title"]'), 'Look at the wait before “Cannula or prep”', 'the tied step with no open action');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('#391: How to read this, its print, Copy as text and the CSV say the one rounding rule, never "whole minutes"', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-02T09:00:00Z', department: 'imaging' });
  const fin = await walkTied(page);
  await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  // A figure with seconds is on the screen.
  assert.ok(flat(await page.textContent('[data-test="result-table"]')).includes('2 min 31 s'));
  let { read, copied, csv } = await readAll(page);
  assert.doesNotMatch(read, WHOLE, `How to read this (one walk): ${read}`);
  assert.match(read, RULE, 'How to read this says the rule used');
  assert.doesNotMatch(copied, WHOLE, `Copy as text (one walk): ${copied}`);
  assert.match(flat(copied), RULE, 'Copy as text says the rule used');
  assert.doesNotMatch(csv, WHOLE, 'the CSV');
  // On paper: the box prints, with the same words.
  await page.emulateMedia({ media: 'print' });
  const printed = await page.evaluate(() => { const d = document.querySelector('[data-test="read-this"]'); return getComputedStyle(d).display !== 'none' ? d.innerText : ''; });
  assert.match(flat(printed), RULE, `printed: ${printed.slice(0, 300)}`);
  assert.doesNotMatch(printed, WHOLE);
  await page.emulateMedia({ media: 'screen' });

  // A second walk: the Result reads across walks, with the same rule.
  await tick(page, 600);
  await run(page, 'ospeli_walks_start', { mapId: fin.mapId, guidanceSeen: true, department: 'imaging' });
  await tick(page, 10); await run(page, 'ospeli_walks_step_start', { listStep: 1 });
  // The map's list holds the eight list steps: the two walk 1 did not tap stay on it in their place,
  // not timed (#467 item 6), and did not happen on this walk.
  for (const [n, wait, work] of [[2, 45, 151], [3, 151, 60], [5, 90, 120], [6, 400, 240]]) {
    await tick(page, wait); await run(page, 'ospeli_walks_step_start', { listStep: n }); await tick(page, work); await run(page, 'ospeli_walks_step_done');
  }
  await tick(page, 40); await run(page, 'ospeli_walks_step_start', { listStep: 8 });
  await run(page, 'ospeli_walks_finish', { namesConfirmed: true, leftover: 'did-not-happen' });
  await page.goto(`${env.appUrl}#/process`); await page.waitForFunction(() => !document.querySelector('[data-test="result-panel"]'));
  await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  assert.ok(flat(await page.textContent('[data-test="result-table"]')).includes('2 min 31 s'));
  ({ read, copied } = await readAll(page));
  assert.ok(read.includes('Two walks are called “the same”'), 'the read box of two or more walks');
  assert.doesNotMatch(read, WHOLE, `How to read this (two walks): ${read}`);
  assert.match(read, RULE);
  assert.doesNotMatch(copied, WHOLE, `Copy as text (two walks): ${copied}`);
  assert.match(flat(copied), RULE);
  assert.deepEqual(errors, []);
  await context.close();
});
