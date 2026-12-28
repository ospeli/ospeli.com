// ospeli/ospeli#430 (design audit, 7 Dec; pilot pack P6): one waiting total per walk, the same figure on
// every screen; "No wait of 30 seconds or more" never beside 30 s or more of waiting; the time the work
// stood still (a step interrupted, then carried on) can be the longest hold-up. The audit's walk at
// 360 and 390 px: "Admission checks" interrupted, stood still 61 s, carried on; a pause during a
// wait; finished; then a second walk of the same map. Synthetic day-surgery visit at no real site,
// made through the commands on a pinned clock. SHOTS_430=<folder> saves screenshots there.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';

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
const SHOTS = process.env.SHOTS_430 || null;

const NAMES = [['Arrived at day unit', 'Patient'], ['Admission checks', 'Nurse'], ['Changed for theatre', 'Patient'], ['Seen by anaesthetist', 'Doctor'], ['Walked to theatre', 'Porter']];
// Walk 1: waits seen 20 + 51 + 25 + 28 + 54 = 178 s and 61 s stood still: 239 s, paused 40 s during a wait.
async function walkOne(page) {
  const name = (i) => run(page, 'ospeli_walks_step_name', { name: NAMES[i][0], role: NAMES[i][1] });
  await run(page, 'ospeli_walks_start', { title: 'Day surgery visit', guidanceSeen: true, department: 'outpatients' });
  await tick(page, 20); await run(page, 'ospeli_walks_step_start'); await tick(page, 40); await run(page, 'ospeli_walks_step_done'); await name(0);
  await tick(page, 51); await run(page, 'ospeli_walks_step_start'); await tick(page, 30); await run(page, 'ospeli_walks_step_done', { interrupted: true }); await name(1);
  await tick(page, 61); await run(page, 'ospeli_walks_step_start', { resume: true }); await tick(page, 45); await run(page, 'ospeli_walks_step_done');
  await tick(page, 10); await run(page, 'ospeli_walks_pause'); await tick(page, 40); await run(page, 'ospeli_walks_resume'); await tick(page, 15);
  await run(page, 'ospeli_walks_step_start'); await tick(page, 60); await run(page, 'ospeli_walks_step_done'); await name(2);
  await tick(page, 28); await run(page, 'ospeli_walks_step_start'); await tick(page, 90); await run(page, 'ospeli_walks_step_done'); await name(3);
  await tick(page, 54); await run(page, 'ospeli_walks_step_start'); await tick(page, 30); await run(page, 'ospeli_walks_step_done'); await name(4);
  return run(page, 'ospeli_walks_finish', { namesConfirmed: true });
}
// Walk 2 of the same map: waits 38 s in all, none 30 s or more; Admission checks 1 min hands-on.
async function walkTwo(page, mapId) {
  await run(page, 'ospeli_walks_start', { mapId, guidanceSeen: true });
  for (const [wait, work] of [[10, 30], [8, 60], [5, 40], [10, 80], [5, 25]]) { await tick(page, wait); await run(page, 'ospeli_walks_step_start'); await tick(page, work); await run(page, 'ospeli_walks_step_done'); }
  return run(page, 'ospeli_walks_finish', {});
}
const HOLD = 'Longest hold-up: 1 min 1 s at “Admission checks” (work stood still). Longest wait: 54 s before “Walked to theatre”';

async function copyText(page) {
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.tap('[data-test="result-copy"]');
  return page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
}
async function csvRows(page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.tap('[data-test="result-csv"]')]);
  // The file's closing line (#124 item 5) is not a step row.
  return (await readFile(await dl.path(), 'utf8')).replace(/^﻿/, '').trimEnd().split('\r\n').filter((l) => l !== '"Each time is the moment the observer tapped."').map((l) => l.match(/"(?:[^"]|"")*"/g).map((f) => f.slice(1, -1)));
}
async function phoneLook(page) {
  return page.evaluate(() => {
    const px = (e) => parseFloat(getComputedStyle(e).fontSize);
    const texts = [...document.querySelectorAll('[data-test="walk-answer"] *, [data-test="walk-bars"] .bar-longest')].filter((e) => e.offsetParent && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
    return { sw: document.documentElement.scrollWidth - document.documentElement.clientWidth, small: texts.filter((e) => px(e) < 15).map((e) => `${e.tagName}.${e.className}:${px(e)}`) };
  });
}

for (const [width, height] of [[360, 740], [390, 844]]) {
  test(`#430 at ${width} px: one waiting total per walk everywhere, and the stood-still time named as the longest hold-up`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-07T09:00:00Z', department: 'outpatients' });
    await page.clock.pauseAt(await page.evaluate(() => Math.ceil((Date.now() + 1000) / 1000) * 1000));
    const { mapId } = await walkOne(page);

    // ---- one walk: the Result
    await page.goto(`${env.appUrl}#/process/${mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    const head = flat(await page.textContent('[data-test="walk-longest"]'));
    assert.equal(head, HOLD, 'the headline names the stood-still time first, then the longest wait');
    assert.doesNotMatch(head, /No wait of 30 seconds/);
    const totals = flat(await page.textContent('[data-test="walk-totals"]'));
    assert.match(totals, /^at least 3 min 59 s waiting \(/, `the walk's one total, "at least" (paused during a wait): ${totals}`);
    assert.equal(flat(await page.textContent('[data-test="bar-longest"]')), HOLD, 'the line under the bar says the headline\'s words');
    const bar = await page.getAttribute('[data-test="walk-bars"] [data-test="bar-walk"]', 'aria-label');
    assert.match(bar, /: at least 3 min 59 s waiting and /, bar);
    const held = await page.$$eval('[data-test="bar-walk"] i[data-holdup="true"]', (is) => is.map((i) => i.dataset.step));
    assert.equal(held.length, 1, 'the bar outlines the stood-still block');
    assert.match(flat(await page.textContent('[data-test="bar-legend"]')), /Longest wait or hold-up/);
    assert.match(flat(await page.textContent('[data-test="read-waiting"]')), /Waiting in all: the waits before the steps plus the time a step stood still/);
    assert.doesNotMatch(flat(await page.textContent('[data-test="read-this"]')), /whole minutes/);
    const table = flat(await page.innerText('[data-test="result-table"]'));
    assert.match(table, /wait 51 s · 1 min 15 s · stood still 1 min 1 s, interrupted 1 time/);
    const look = await phoneLook(page);
    assert.ok(look.sw <= 0, `sideways scroll ${look.sw}`); assert.deepEqual(look.small, []);
    if (SHOTS && width === 360) { await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: `${SHOTS}/430-one-walk-360x740.png` }); await page.screenshot({ path: `${SHOTS}/430-one-walk-360-full.png`, fullPage: true }); }
    // Copy as text and the CSV.
    const copied = await copyText(page);
    assert.ok(copied.includes(`\n${HOLD}\n`), copied);
    assert.match(copied, /\nat least 3 min 59 s waiting \(/); assert.match(copied, /· waiting at least 3 min 59 s ·/);
    assert.doesNotMatch(copied, /\b4 min waiting|waiting 4 min|whole minutes/);
    assert.match(copied, /How to read this: [^\n]*Waiting in all: the waits before the steps plus the time a step stood still/);
    const rows = await csvRows(page);
    const c = rows[0].indexOf('walk waiting in all as the Result says it');
    assert.deepEqual([...new Set(rows.slice(1).map((r) => r[c]))], ['at least 3 min 59 s']);
    assert.deepEqual([...new Set(rows.slice(1).map((r) => r[rows[0].indexOf('walk waiting in all seconds (waits plus stood still)')]))], ['239']);
    // Print: the same words on paper.
    await page.emulateMedia({ media: 'print' });
    const printed = flat(await page.innerText('[data-test="walk-answer"]'));
    assert.ok(printed.includes(HOLD) && /at least 3 min 59 s waiting/.test(printed), printed);
    await page.emulateMedia({ media: 'screen' });
    // Edit map: the step's wait before it, the stood-still time apart (never "Waits 1 min 52 s"), and the same total.
    await page.tap('[data-test="tab-edit"]'); await page.waitForSelector('[data-test="step-list"]');
    const adm = await page.$$eval('[data-test="step-list"] > li', (els) => els.map((li) => li.textContent.replace(/[▾▴]/g, '').replace(/\s+/g, ' ').trim()).find((t) => t.includes('Admission checks')));
    assert.match(adm, /Waits 51 s · stood still 1 min 1 s after it started/, adm);
    assert.doesNotMatch(adm, /Waits 1 min 52 s/);
    assert.match(flat(await page.textContent('[data-test="bar-legend"]')), /Waiting at least 3 min 59 s/);

    // ---- two walks
    await tick(page, 3600); await walkTwo(page, mapId);
    await page.goto(`${env.appUrl}#/process/${mapId}/result`); await page.reload(); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    if (!(await page.$('[data-test="walk-range-parts"]'))) { await page.tap('[data-test="tab-result"]'); await page.waitForSelector('[data-test="walk-range-parts"]'); }
    assert.match(flat(await page.textContent('[data-test="walk-range-parts"]')), /^Waiting 38 s to at least 3 min 59 s · hands-on /);
    const head2 = flat(await page.textContent('[data-test="walk-longest"]'));
    assert.equal(head2, 'Longest wait: 54 s before “Walked to theatre”, on 1 of 2 walks. Longest hold-up on walk 1: 1 min 1 s at “Admission checks” (work stood still)');
    const bars = await page.$$eval('[data-test="walk-bars"] [data-test="bar-walk"]', (bs) => bs.map((b) => b.getAttribute('aria-label')));
    assert.match(bars[0], /^Walk 1: at least 3 min 59 s waiting and /); assert.match(bars[1], /^Walk 2: 38 s waiting and /);
    const lines = await page.$$eval('[data-test="bar-longest"]', (ps) => ps.map((p) => p.textContent.replace(/\s+/g, ' ').trim()));
    assert.deepEqual(lines, [HOLD, 'Longest waits, tied: 10 s before “Arrived at day unit” and “Seen by anaesthetist”. A quick try: real waits are usually longer.']);
    const look2 = await phoneLook(page);
    assert.ok(look2.sw <= 0, `sideways scroll ${look2.sw}`); assert.deepEqual(look2.small, []);
    if (SHOTS && width === 360) { await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: `${SHOTS}/430-two-walks-360x740.png` }); await page.screenshot({ path: `${SHOTS}/430-two-walks-360-full.png`, fullPage: true }); }
    const copied2 = await copyText(page);
    assert.match(copied2, /Walk 1, [^\n]*· waiting at least 3 min 59 s ·/); assert.match(copied2, /Walk 2, [^\n]*· waiting 38 s ·/);
    assert.match(copied2, /\nWaiting 38 s to at least 3 min 59 s · hands-on /);
    const rows2 = await csvRows(page);
    const c2 = rows2[0].indexOf('walk waiting in all as the Result says it');
    assert.deepEqual([...new Set(rows2.slice(1).map((r) => `${r[2]}:${r[c2]}`))], ['1:at least 3 min 59 s', '2:38 s']);
    // Edit map across the walks: a step's hands-on range holds each walk's own time (1 min 15 s and 1 min).
    await page.tap('[data-test="tab-edit"]'); await page.waitForSelector('[data-test="step-list"]');
    const adm2 = await page.$$eval('[data-test="step-list"] > li', (els) => els.map((li) => li.textContent.replace(/\s+/g, ' ').trim()).find((t) => t.includes('Admission checks')));
    assert.match(adm2, /hands-on 1 min to 1 min 15 s/, adm2);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
