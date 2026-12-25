// The dated walk chart says each walk's time of day (ospeli/ospeli#390): under each date label on
// the chart, on each point's own label, and in the list in words; and when the walks before the
// mark were all mornings and the walks after it all afternoons, the verdict adds "Before and after
// were walked at different times of day". Labels must not overlap at 360 px.
// Synthetic only: a made-up three-step visit at a fictional site, made-up times; the clock is pinned (UTC).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.OSPELI_SHOTS ? `${process.env.OSPELI_SHOTS}/chart-time-of-day` : null; // screenshots only when asked
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const LIST = [['Arrived', 'Patient'], ['Registered', 'Reception'], ['Scan', 'Imaging staff']];
const steps = (min) => [{ wait: 60, work: 120 }, { wait: min * 60 - 900, work: 240 }, { wait: 300, work: 180 }]
  .map((s, i) => ({ ...s, name: LIST[i][0], role: LIST[i][1] }));
// Six morning walks (09:00) at about 30 min, then six afternoon walks (15:00) at about 21 min, a day apart.
const TOTALS = [30, 31, 30, 31, 29, 32, 22, 21, 23, 20, 22, 21];
const DAY0 = Date.parse('2026-11-02T04:00:00Z'); // midnight on the site's clock, the one a walk's time of day is read on (25 Dec 2026)
const SPLIT = (i) => (i < 6 ? 9 : 15);
async function twelveWalks(page, hour = SPLIT) {
  for (const [i, min] of TOTALS.entries()) {
    const target = DAY0 + i * 24 * 3600 * 1000 + hour(i) * 3600 * 1000;
    const now = await page.evaluate(() => Date.now());
    if (target > now) await page.clock.fastForward(target - now);
    await walkIt(page, steps(min), i ? { mapId: 'map-001' } : { title: 'Outpatient scan' });
  }
}
const mark = async (page, n) => {
  await page.tap('[data-test="change-open"]');
  await page.selectOption('[data-test="change-after"]', String(n));
  await page.tap('[data-test="change-save"]');
  await page.waitForSelector('[data-test="change-remove"]');
};
const LINE = 'Before and after were walked at different times of day';

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`${width} by ${height}: mornings before the mark, afternoons after: time of day on every point and in words, and the verdict says so`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width, height, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-02T12:00:00Z', department: 'imaging' });
    await twelveWalks(page);
    await page.goto(`${env.appUrl}#/process/map-001`);
    await page.waitForSelector('[data-test="run-chart"] svg');
    assert.ok(!flat(await page.textContent('[data-test="run-verdict"]')).includes(LINE), 'no mark: no time-of-day line');
    await mark(page, 6);
    await page.waitForFunction(() => /^A signal worth a closer look/.test(document.querySelector('[data-test="run-verdict"]')?.textContent.trim() || ''));
    const verdict = flat(await page.textContent('[data-test="run-verdict"]'));
    assert.ok(verdict.includes(`${LINE}: the walks before the mark in the morning, the walks after it in the afternoon.`), verdict);
    await page.click('[data-test="run-chart"] summary');
    const chart = await page.evaluate(() => {
      const box = document.querySelector('[data-test="run-chart"]');
      const svg = box.querySelector('svg');
      const px = (e) => parseFloat(getComputedStyle(e).fontSize) * (svg.getBoundingClientRect().width / svg.viewBox.baseVal.width);
      const rect = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, s: e.textContent }; };
      return {
        dates: [...svg.querySelectorAll('[data-test="run-x"]')].map((t) => t.textContent),
        tods: [...svg.querySelectorAll('[data-test="run-tod"]')].map((t) => `${t.textContent} ${t.getAttribute('data-from')}-${t.getAttribute('data-to')}`),
        pointTods: [...svg.querySelectorAll('[data-test="run-point"]')].map((c) => c.getAttribute('data-time-of-day')),
        pointTitles: [...svg.querySelectorAll('[data-test="run-point"]')].map((c) => c.querySelector('title')?.textContent || ''),
        labels: [...svg.querySelectorAll('text')].map(rect),
        small: [...svg.querySelectorAll('text')].filter((t) => px(t) < 15).map((t) => t.textContent),
        list: [...box.querySelectorAll('[data-test="run-points"] li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()),
        sw: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        overBox: svg.getBoundingClientRect().right - box.getBoundingClientRect().right,
      };
    });
    const want = TOTALS.map((_, i) => (i < 6 ? 'morning' : 'afternoon'));
    assert.deepEqual(chart.pointTods, want, 'each point carries its time of day');
    chart.pointTitles.forEach((t, i) => assert.match(t, new RegExp(`^Walk ${i + 1}, \\d{1,2} Nov, ${want[i]}: \\d+ min`), t));
    // Under the dates: walks 1 to 6 bracketed "morning", walks 7 to 12 "afternoon", so every point shows its time of day.
    assert.deepEqual(chart.tods, ['morning 1-6', 'afternoon 7-12']);
    assert.equal(chart.list.length, 12);
    assert.equal(chart.list[0], 'Walk 1, 2 Nov, morning: 30 min, before the change');
    assert.equal(chart.list[6], 'Walk 7, 8 Nov, afternoon: 22 min, after the change');
    chart.list.forEach((l, i) => assert.ok(l.includes(`, ${want[i]}: `), l));
    // No two chart labels overlap.
    const L = chart.labels;
    for (let a = 0; a < L.length; a += 1) for (let b = a + 1; b < L.length; b += 1) {
      const o = L[a].l < L[b].r - 0.5 && L[b].l < L[a].r - 0.5 && L[a].t < L[b].b - 0.5 && L[b].t < L[a].b - 0.5;
      assert.ok(!o, `labels overlap at ${width}px: "${L[a].s}" and "${L[b].s}"`);
    }
    assert.deepEqual(chart.small, [], 'no chart text under 15 px');
    assert.equal(chart.sw, 0, 'no sideways scroll');
    assert.ok(chart.overBox <= 1, 'the chart fits its card');
    if (SHOTS) await page.locator('[data-test="run-chart"]').screenshot({ path: `${SHOTS}/run-chart-${width}.png` });
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// A mixed spread (morning, midday and afternoon on both sides of the mark): no line, and the
// time-of-day words under the chart still never overlap at 360 px.
test('360 by 800: a mixed spread before and after the mark: no time-of-day line; labels do not overlap', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width: 360, height: 800, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-02T12:00:00Z', department: 'imaging' });
  const HOURS = [9, 12, 15, 9, 15, 12, 15, 9, 12, 9, 15, 12];
  await twelveWalks(page, (i) => HOURS[i]);
  await page.goto(`${env.appUrl}#/process/map-001`);
  await page.waitForSelector('[data-test="run-chart"] svg');
  await mark(page, 6);
  await page.waitForFunction(() => /^A signal worth a closer look/.test(document.querySelector('[data-test="run-verdict"]')?.textContent.trim() || ''));
  assert.ok(!flat(await page.textContent('[data-test="run-verdict"]')).includes(LINE));
  const got = await page.evaluate(() => {
    const svg = document.querySelector('[data-test="run-chart"] svg');
    return {
      pointTods: [...svg.querySelectorAll('[data-test="run-point"]')].map((c) => c.getAttribute('data-time-of-day')),
      labels: [...svg.querySelectorAll('text')].map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, s: e.textContent }; }),
    };
  });
  assert.deepEqual(got.pointTods, HOURS.map((h) => (h < 11 ? 'morning' : h < 14 ? 'midday' : 'afternoon')));
  const L = got.labels;
  for (let a = 0; a < L.length; a += 1) for (let b = a + 1; b < L.length; b += 1) {
    const o = L[a].l < L[b].r - 0.5 && L[b].l < L[a].r - 0.5 && L[a].t < L[b].b - 0.5 && L[b].t < L[a].b - 0.5;
    assert.ok(!o, `labels overlap: "${L[a].s}" and "${L[b].s}"`);
  }
  if (SHOTS) await page.locator('[data-test="run-chart"]').screenshot({ path: `${SHOTS}/run-chart-360-mixed.png` });
  assert.deepEqual(errors, []);
  await context.close();
});
