// Result, crew night 15: moments (29 Nov walking change), and Before and after (#213 points 4 and 5).
//   - An emergency department walk that begins with "Arrived" and ends with "Left department": the
//     first row says "The clock started here", never a wait of 0; "Left department" says "a moment",
//     never 0 s of hands-on; the bars mark each moment with no width and its name; "How to read this",
//     Copy as text, the CSV and the print page say the same.
//   - Before and after: a totals row over fewer walks than its column head says its own base; a step
//     after the visit is never a "wait" and has no difference in the wait.
// Synthetic visits at no real site, made through the commands; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, openPage, assertFitsFirstScreen } from './helpers.mjs';
import { edWalks, compareAfterVisit } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const open = (o = {}) => openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'emergency', ...o });
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const goMap = async (page) => { await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' }); };
const cells = (page, name) => page.evaluate((n) => [...document.querySelectorAll('[data-test="result-table"] tbody tr')].filter((tr) => tr.querySelector('th b')?.textContent.includes(n))
  .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()))[0], name);

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`${width} px: one emergency department walk: the clock starts at "Arrived", "Left department" is a moment, the bars mark both`, async () => {
    const { context, page, errors } = await open({ width, height, touch: width < 640 });
    await edWalks(page);
    await goMap(page);
    assert.deepEqual(await cells(page, 'Arrived'), ['The clock started here']);
    // One rule for a wait (#228): 200 s reads "3 min 20 s", as a headline would say it.
    assert.deepEqual(await cells(page, 'Left department'), ['wait 3 min 20 s · a moment']);
    const table = flat(await page.textContent('[data-test="result-table"]'));
    assert.doesNotMatch(table, /wait 0|\b0 s\b|· under 1 min/, table);
    const head = flat(await page.textContent('[data-test="walk-longest"]'));
    assert.equal(head, 'Longest wait: 15 min before “Seen by a clinician”');
    // The bars: a mark of no width for each moment, named; never a hands-on part for it.
    const marks = await page.$$eval('[data-test="bar-moment"]', (ms) => ms.map((m) => [m.getAttribute('title'), m.getBoundingClientRect().width]));
    assert.deepEqual(marks.map((x) => x[0]), ['Arrived: the clock started here', 'Left department: a moment']);
    assert.ok(marks.every((x) => x[1] === 0));
    assert.equal(await page.locator('[data-test="key-moment"]').count(), 1);
    assert.match(await page.getAttribute('[data-test="bar-walk"]', 'aria-label'), /Moments: Arrived \(the clock started here\), Left department\./);
    // "How to read this": one short clause.
    const read = flat(await page.evaluate(() => document.querySelector('[data-test="read-moment"]')?.textContent || ''));
    assert.match(read, /is one tap: it has no hands-on time, only the wait before it\. Where a walk began with the patient arriving, the clock started at that tap/);
    // Copy as text and the CSV.
    await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
    await page.click('[data-test="result-copy"]');
    const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
    assert.match(copied, /\n1\. Arrived \(Patient, a moment\): The clock started here\n/);
    // The list's own number (#467 item 6, #293): walk 1's untapped list steps 5 and 6 stay on the map, not timed.
    assert.match(copied, /\n8\. Left department \(Patient, a moment\): wait 3 min 20 s · a moment\n/);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-test="result-csv"]')]);
    const lines = (await readFile(await dl.path(), 'utf8')).replace(/^﻿/, '').trimEnd().split('\r\n').map((l) => l.split(',').map((f) => f.replace(/^"|"$/g, '')));
    const col = lines[0].indexOf('moment');
    assert.ok(col > 0);
    assert.deepEqual(lines.slice(1).filter((l) => l[14] === 'timed').map((l) => [l[5], l[col]]),
      [['Arrived', 'yes (the clock started here)'], ['Booked in', 'no'], ['Triage', 'no'], ['Seen by a clinician', 'no'], ['Treatment and advice', 'no'], ['Left department', 'yes']]);
    // On paper: the same words, one A4 page.
    await page.emulateMedia({ media: 'print' });
    assert.deepEqual(await cells(page, 'Arrived'), ['The clock started here']);
    const pdf = await page.pdf({ format: 'A4' });
    assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length, 1, 'exactly one page');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390 px: two emergency department walks: both first rows start the clock; neither is a longest wait', async () => {
  const { context, page, errors } = await open({ width: 390, height: 844 });
  await edWalks(page, { second: true });
  await goMap(page);
  assert.deepEqual(await cells(page, 'Arrived'), ['The clock started here', 'The clock started here']);
  assert.deepEqual(await cells(page, 'Left department'), ['wait 3 min 20 s · a moment', 'wait 1 min 30 s · a moment']);
  const head = flat(await page.textContent('[data-test="walk-longest"]'));
  assert.doesNotMatch(head, /Arrived/);
  const under = await page.$$eval('[data-test="bar-longest"]', (ps) => ps.map((p) => p.textContent.replace(/\s+/g, ' ').trim()));
  assert.ok(under.every((t) => !/Arrived/.test(t)), under.join(' | '));
  // The longest wait is still on the first phone screen.
  const box = await page.locator('[data-test="walk-longest"]').boundingBox();
  assert.ok(box, 'the longest wait is on the first screen');
  assertFitsFirstScreen(box, 844, 'the longest wait is on the first screen');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`${width} px: Before and after: the totals say their own base; a step after the visit is not a wait`, async () => {
    const { context, page, errors } = await open({ width, height, touch: width < 640, department: 'imaging' });
    await compareAfterVisit(page);
    await goMap(page);
    const heads = await page.$$eval('[data-test="result-table"] thead th', (ths) => ths.map((t) => t.textContent.trim()));
    assert.deepEqual(heads, ['Step', 'Before (2 walks)', 'After (1 walk)', 'Difference in the wait']);
    const totals = await page.$$eval('[data-test="result-table"] tr[data-row="total"]', (trs) => trs.map((tr) => [...tr.querySelectorAll('th, td')].map((c) => c.textContent.replace(/\s+/g, ' ').trim())));
    assert.deepEqual(totals.map((t) => t[0]), ['Start to finish', 'Waiting in all', 'Hands-on in all']);
    for (const t of totals) {
      assert.match(t[1], /\(1 of 2 walks, walked to the end\)$/, t.join(' | '));
      assert.doesNotMatch(t[2], /walked to the end/);
    }
    const later = await cells(page, 'Report signed');
    assert.deepEqual(later.slice(0, 2), ['10 min after the visit · took 2 min (on 1 of 2 walks)', '15 min after the visit · took 2 min']);
    assert.equal(later[2], 'after the visit, not compared');
    for (const t of later) assert.doesNotMatch(t, /\bwait\b|shorter|longer/);
    await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
    await page.click('[data-test="result-copy"]');
    const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
    assert.match(copied, /\nStart to finish: \d+ min \(1 of 2 walks, walked to the end\) \| \d+ min \| /);
    assert.match(copied, /\n9\. Report signed \(Radiologist\): 10 min after the visit · took 2 min \(on 1 of 2 walks\) \| 15 min after the visit · took 2 min \| after the visit, not compared\n/);
    await page.emulateMedia({ media: 'print' });
    const printed = await page.$$eval('[data-test="result-table"] tr[data-row="total"] td', (tds) => tds.filter((t) => t.checkVisibility()).map((t) => t.textContent.trim()));
    assert.match(printed[0], /\(1 of 2 walks, walked to the end\)$/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
