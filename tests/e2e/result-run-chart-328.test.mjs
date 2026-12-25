// Dated walk chart on Result (pilot pack P5, ospeli/ospeli#328): each walk's start-to-finish time
// by date (inline SVG, no library), the change a person marked as a labelled line ("We changed
// something here", stored with the walks by ospeli_maps_change_set), the median of the walks before
// it, and the run-chart verdict in plain words; the points in words for a screen reader.
// Synthetic only: a made-up three-step visit at a fictional site, made-up times; the clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const flat = (s) => s.replace(/\s+/g, ' ').trim();
const LIST = [['Arrived', 'Patient'], ['Registered', 'Reception'], ['Scan', 'Imaging staff']];
// A walk of about `min` minutes start to finish: the wait before registering takes up the difference.
const steps = (min) => [{ wait: 60, work: 120 }, { wait: min * 60 - 900, work: 240 }, { wait: 300, work: 180 }]
  .map((s, i) => ({ ...s, name: LIST[i][0], role: LIST[i][1] }));
// Twelve walks a day apart: six at about 30 min (the minimum before a mark, ospeli/ospeli#367),
// then six at about 21 min.
const TOTALS = [30, 31, 30, 31, 29, 32, 22, 21, 23, 20, 22, 21];
async function tenWalks(page) {
  for (const [i, min] of TOTALS.entries()) {
    if (i) await page.clock.fastForward(24 * 3600 * 1000);
    await walkIt(page, steps(min), i ? { mapId: 'map-001' } : { title: 'Outpatient scan' });
  }
}
const mark = async (page, n) => {
  await page.tap('[data-test="change-open"]');
  await page.selectOption('[data-test="change-after"]', String(n));
  await page.tap('[data-test="change-save"]');
  await page.waitForSelector('[data-test="change-remove"]');
};

for (const [width, height] of [[360, 800], [1280, 800]]) {
  test(`${width} by ${height}: 12 dated walks, a change marked after walk 6: the chart, the labelled mark, the end count in words (#446)`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width, height, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-02T13:00:00Z' /* 09:00 on the site's clock */, department: 'imaging' });
    await tenWalks(page);
    await page.goto(`${env.appUrl}#/process/map-001`);
    await page.waitForSelector('[data-test="run-chart"] svg');
    // No mark yet: the chart is there, and its words say what a mark does.
    assert.match(flat(await page.textContent('[data-test="run-verdict"]')), /^No change marked\. Mark a change when you change the way this works/);
    assert.equal(await page.locator('[data-test="run-mark"]').count(), 0);

    // Marked after walk 4: too few walks before it (ospeli/ospeli#367; 5 a side since #446).
    await mark(page, 4);
    await page.waitForSelector('[data-test="run-mark"]', { state: 'attached' });
    assert.match(flat(await page.textContent('[data-test="run-verdict"]')), /^Too few walks to compare: 1 more before the mark\. From 5 walks on each side of the mark, 7 or more walks outside the other side's range is a signal worth a closer look\./);
    assert.equal(await page.locator('[data-test="run-point"][data-run="true"]').count(), 0, 'no walks ringed');
    await page.tap('[data-test="change-remove"]');
    await page.waitForSelector('[data-test="change-open"]');
    await mark(page, 6);
    await page.waitForFunction(() => /^A signal worth a closer look/.test(document.querySelector('[data-test="run-verdict"]')?.textContent.trim() || ''));
    const chart = await page.evaluate(() => {
      const box = document.querySelector('[data-test="run-chart"]');
      const svg = box.querySelector('svg');
      const px = (e) => parseFloat(getComputedStyle(e).fontSize) * (svg.getBoundingClientRect().width / svg.viewBox.baseVal.width);
      return {
        role: svg.getAttribute('role'), label: svg.getAttribute('aria-label') || '',
        points: svg.querySelectorAll('[data-test="run-point"]').length,
        after: svg.querySelectorAll('[data-test="run-point"][data-side="after"]').length,
        ringed: svg.querySelectorAll('[data-test="run-point"][data-run="true"]').length,
        dates: [...svg.querySelectorAll('[data-test="run-x"]')].map((t) => t.textContent),
        markLabel: svg.querySelector('[data-test="run-mark-label"]')?.textContent,
        markX: +svg.querySelector('[data-test="run-mark"]').getAttribute('x1'),
        xs: [...svg.querySelectorAll('[data-test="run-point"]')].map((c) => +c.getAttribute('cx')),
        small: [...svg.querySelectorAll('text')].filter((t) => px(t) < 15).map((t) => t.textContent),
        list: [...box.querySelectorAll('[data-test="run-points"] li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()),
        libs: [...document.scripts].map((s) => s.src).filter((s) => /chart|d3|plotly/i.test(s)),
        sw: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        overBox: svg.getBoundingClientRect().right - box.getBoundingClientRect().right,
      };
    });
    assert.equal(chart.role, 'img');
    assert.match(chart.label, /12 walks/);
    assert.equal(chart.points, 12);
    assert.equal(chart.after, 6);
    assert.equal(chart.ringed, 12, 'every walk outside the other side\'s range is ringed: all 12 here');
    assert.ok(chart.dates.length >= 3, `dates on the x axis: ${chart.dates}`);
    assert.equal(chart.dates[0], '2 Nov');
    for (const d of chart.dates) assert.match(d, /^\d{1,2} Nov$/);
    assert.equal(chart.markLabel, 'We changed something here');
    assert.ok(chart.markX > chart.xs[5] && chart.markX < chart.xs[6], 'the mark sits between walk 6 and walk 7');
    assert.deepEqual(chart.small, [], 'no chart text under 15 px');
    assert.deepEqual(chart.libs, [], 'no chart library');
    assert.equal(chart.sw, 0, 'no sideways scroll');
    assert.ok(chart.overBox <= 1, 'the chart fits its card');
    // The points in words, for a screen reader and on paper.
    assert.equal(chart.list.length, 12);
    assert.equal(chart.list[0], 'Walk 1, 2 Nov, morning: 30 min, before the change');
    assert.equal(chart.list[5], 'Walk 6, 7 Nov, midday: 32 min, before the change');
    assert.equal(chart.list[6], 'Walk 7, 8 Nov, midday: 22 min, after the change');
    assert.match(flat(await page.textContent('[data-test="run-verdict"]')), /^A signal worth a closer look: 12 of the 12 walks sit outside the other side's range; the walks after the mark took less time\. It does not say the change worked/);
    // Walks 1 to 6 and 7 to 12 share midday, so no time-of-day line (ospeli/ospeli#390).
    assert.doesNotMatch(flat(await page.textContent('[data-test="run-verdict"]')), /different times of day/);

    // The mark moved to after walk 10: two walks after it are too few.
    await page.tap('[data-test="change-remove"]');
    await page.waitForSelector('[data-test="change-open"]');
    await mark(page, 10);
    await page.waitForFunction(() => /^Too few walks to compare/.test(document.querySelector('[data-test="run-verdict"]')?.textContent.trim() || ''));
    assert.match(flat(await page.textContent('[data-test="run-verdict"]')), /^Too few walks to compare: 3 more after the mark\./);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
