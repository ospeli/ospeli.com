// ospeli/ospeli#219, the Result's part (crew night 18), on a phone and a desk. A prescription waits
// to be entered (a query to the ward: noted twice) and then to be picked (a call: noted once). The
// Result says each count on its own wait: in the table row, beside the longest-wait headline and
// under the bar, in Copy as text and in the CSV's "noted during the wait" column. The first phone
// screen still answers where the longest wait is. Synthetic walk at no real site, made through the
// commands; the page's clock is pinned and moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, openPage, assertFitsFirstScreen } from './helpers.mjs';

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
const cells = (page, name) => page.evaluate((n) => [...document.querySelectorAll('[data-test="result-table"] tbody tr')].filter((tr) => tr.querySelector('th b')?.textContent.includes(n))
  .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()))[0], name);

// "Handed in" (a one-tap moment), then a 134 s wait with two notes before "Entered" (60 s), then a
// 140 s wait with one note before "Picked" (90 s), then the rest of the list with short waits.
export async function notedWalk(page) {
  await run(page, 'ospeli_walks_start', { department: 'pharmacy', guidanceSeen: true });
  await tick(page, 20); await run(page, 'ospeli_walks_step_start', { listStep: 1 });
  await tick(page, 40); await run(page, 'ospeli_walks_wait_note'); await tick(page, 50); await run(page, 'ospeli_walks_wait_note'); await tick(page, 44);
  await run(page, 'ospeli_walks_step_start', { listStep: 2 }); await tick(page, 60); await run(page, 'ospeli_walks_step_done');
  await tick(page, 78); await run(page, 'ospeli_walks_wait_note'); await tick(page, 62);
  await run(page, 'ospeli_walks_step_start', { listStep: 3 }); await tick(page, 90); await run(page, 'ospeli_walks_step_done');
  for (const n of [4, 5, 6]) { await tick(page, 20); await run(page, 'ospeli_walks_step_start', { listStep: n }); await tick(page, 30); await run(page, 'ospeli_walks_step_done'); }
  return run(page, 'ospeli_walks_finish');
}

// Since #223 item 1 (panel night list, 28 Dec 2026) a note says how far into its wait it was made, not only a count.
const HEAD = 'Longest wait: 2 min 20 s before “Picked” (noted 1 min into this wait)';

for (const [width, height] of [[360, 740], [1280, 800]]) {
  test(`${width} px: a wait with notes says so on its row, beside the headline, in Copy as text and the CSV`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process', touch: width < 640, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-02T09:00:00Z', department: 'pharmacy' });
    const fin = await notedWalk(page);
    await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    assert.equal(flat(await page.textContent('[data-test="walk-longest"]')), HEAD);
    assert.deepEqual(await page.$$eval('[data-test="bar-longest"]', (ps) => ps.map((p) => p.textContent.replace(/\s+/g, ' ').trim())), [HEAD]);
    assert.match((await cells(page, 'Picked'))[0], / · noted 1 min into this wait$/);
    assert.match((await cells(page, 'Entered'))[0], / · noted 40 s and 1 min into this wait$/);
    assert.doesNotMatch((await cells(page, 'Labelled'))?.[0] || '', /noted/);
    // The first phone screen still answers where the longest wait is.
    const head = await page.evaluate(() => { const r = document.querySelector('[data-test="walk-longest"]').getBoundingClientRect(); return { bottom: r.bottom, vh: window.innerHeight, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });
    assertFitsFirstScreen(head, head.vh, `the headline ends on the first screen (${head.bottom} of ${head.vh})`);
    assert.ok(head.wide <= 0, 'no sideways scroll');
    if (process.env.OSPELI_SHOTS && width === 360) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/result-360.png` });
    // Copy as text: the headline, the walk's line and each row with its own count.
    await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
    await page.click('[data-test="result-copy"]');
    const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
    assert.equal(copied.split(HEAD).length, 3, 'the headline and the walk\'s own line both say it');
    assert.match(copied, /\n3\. Picked \([^)]*\): wait [^\n]* · noted 1 min into this wait\n/);
    assert.match(copied, /\n2\. Entered \([^)]*\): wait [^\n]* · noted 40 s and 1 min into this wait\n/);
    // The CSV: a number in its own column, 0 where nothing was noted.
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-test="result-csv"]')]);
    const lines = (await readFile(await dl.path(), 'utf8')).replace(/^﻿/, '').trimEnd().split('\r\n').map((l) => l.split(',').map((f) => f.replace(/^"|"$/g, '')));
    const col = lines[0].indexOf('noted during the wait');
    assert.ok(col > 0);
    assert.deepEqual(lines.slice(1).map((l) => [l[5], l[col]]).slice(0, 4), [['Handed in', '0'], ['Entered', '2'], ['Picked', '1'], ['Labelled', '0']]);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
