// ospeli/ospeli#445 done_when 1: 2 walks before a marked change and 2 after, with the scan's wait far
// apart (10 to 15 min before, 3 min after): no "shorter" or "longer" anywhere on the Result, in Copy
// as text or in the CSV, and the table names how many more walks each side needs. Synthetic imaging
// visit (result-seed.mjs); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { walkIt, twoWalkMap, WALK1 } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const flat = (s) => s.replace(/\s+/g, ' ').trim();
const WALK3 = WALK1.map((s, i) => ({ ...s, wait: i === 4 ? 180 : Math.round(s.wait * 0.8) }));
const DIRECTION = /\b(shorter|longer) by\b|\bwere (shorter|longer)\b|took less time|took more time/i;
const CELL = 'too few walks to compare';
const NEED = 'Too few walks to compare: 3 more before, 3 more after.';

for (const [width, height] of [[360, 640], [1280, 800]]) {
  test(`${width} by ${height}: 2 walks before and 2 after: no direction on the Result, in the copy text or the CSV; how many more walks are needed`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', width, height });
    await twoWalkMap(page);
    for (let k = 0; k < 2; k += 1) { await page.clock.fastForward(26 * 3600 * 1000); await walkIt(page, WALK3, { mapId: 'map-001' }); }
    await page.goto(`${env.appUrl}#/process/map-001`);
    await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    await page.tap('[data-test="change-open"]');
    await page.selectOption('[data-test="change-after"]', '2');
    await page.tap('[data-test="change-save"]');
    await page.waitForSelector('[data-test="change-remove"]');
    // The answer card (30 reviews, 25 Dec 2026): the answer comes first, its before next, its limit right under.
    assert.equal(flat(await page.textContent('[data-test="walk-few"]')), 'Too few walks to compare yet.');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-test="walk-answer"] > *')].slice(0, 3).map((e) => e.dataset.test)), ['walk-longest', 'walk-before-change', 'walk-few']);
    const heads = await page.evaluate(() => [...document.querySelectorAll('[data-test="result-table"] thead th')].filter((t) => t.checkVisibility()).map((t) => t.textContent.trim()));
    assert.deepEqual(heads.slice(-3), ['Before (2 walks)', 'After (2 walks)', 'Difference in the wait']);
    const diffs = await page.evaluate(() => [...document.querySelectorAll('[data-test="result-table"] td.rc-diff')].map((td) => [td.textContent.replace(/\s+/g, ' ').trim(), td.dataset.dir]));
    assert.ok(diffs.length >= 5, `${diffs.length} difference cells`);
    for (const [text, dir] of diffs) {
      assert.ok(!['shorter', 'longer', 'same'].includes(dir), `data-dir ${dir}: ${text}`);
      assert.doesNotMatch(text, DIRECTION);
    }
    const scan = await page.evaluate(() => [...document.querySelectorAll('[data-test="result-table"] tr[data-row="map-001-s5"] td')].map((td) => [td.textContent.replace(/\s+/g, ' ').trim(), td.dataset.dir || null]));
    assert.deepEqual(scan[2], [CELL, 'too-few']);
    assert.match(flat(await page.textContent('[data-test="change-need"]')), new RegExp(`^${NEED.replace(/\./g, '\\.')} `));
    assert.doesNotMatch(flat(await page.innerText('[data-test="result-panel"]')), DIRECTION);
    // Copy as text.
    await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
    await page.tap('[data-test="result-copy"]');
    const copied = await page.waitForFunction(() => window.__copied).then((h) => h.jsonValue());
    assert.ok(copied.includes(NEED), 'the copy text names how many more walks');
    assert.doesNotMatch(copied, DIRECTION);
    // CSV.
    const [dl] = await Promise.all([page.waitForEvent('download'), page.tap('[data-test="result-csv"]')]);
    const csv = await readFile(await dl.path(), 'utf8');
    assert.doesNotMatch(csv, DIRECTION);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
