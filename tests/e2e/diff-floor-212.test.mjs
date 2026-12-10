// ospeli/ospeli#212: before and after a change, where the walk after the change was paused during
// the wait before the scan. That wait is only "at least 5 min" against 10 min before, so the
// Difference column names no direction ("cannot tell"), in the table, its data-dir and Copy as
// text; and Now's "From your walks" says the Result tab's own headline, after the change only.
// Synthetic imaging visit (result-seed.mjs's list); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { walkIt, WALK1, ME } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); if (SHOTS) await mkdir(SHOTS, { recursive: true }); });
after(async () => { await env.close(); });

// Screenshots for a person to read are taken only when OSPELI_SHOTS names a folder.
const SHOTS = process.env.OSPELI_SHOTS || null;
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const route = (page, h) => page.waitForFunction((x) => document.documentElement.dataset.route === x, h);
const go = async (page, h) => { await page.evaluate((x) => { location.hash = x; }, h); await route(page, h); };

// Walk 2, after the change: the same six steps; the walk paused for 10 min of the wait before the scan,
// so 5 min of that wait was seen.
async function pausedAfterWalk(page) {
  const tick = (s) => page.clock.fastForward(s * 1000);
  await run(page, 'ospeli_walks_start', { mapId: 'map-001', guidanceSeen: true });
  for (const [i, [wait, work]] of [[60, 120], [200, 180], [120, 240], [200, 240], [300, 900], [60, 30]].entries()) {
    if (i === 4) { await tick(150); await run(page, 'ospeli_walks_pause'); await tick(600); await run(page, 'ospeli_walks_resume'); await tick(150); } else await tick(wait);
    await run(page, 'ospeli_walks_step_start'); await tick(work); await run(page, 'ospeli_walks_step_done');
  }
  await run(page, 'ospeli_walks_finish');
}

// The phone rules for one part of the page: no sideways scroll, text 15 px or more, taps 44 px.
const phoneLook = (page, sel) => page.evaluate((s) => {
  const box = document.querySelector(s); const px = (e) => parseFloat(getComputedStyle(e).fontSize);
  const texts = [...box.querySelectorAll('*')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().width > 1 && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  return { sw: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    small: texts.filter((e) => px(e) < 15).map((e) => `${e.tagName}.${e.className}:${px(e)}`),
    cut: texts.filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'hidden').map((e) => e.textContent.trim().slice(0, 30)),
    targets: [...box.querySelectorAll('a, button, summary, select')].filter((e) => e.checkVisibility()).map((e) => [e.textContent.trim().slice(0, 20), Math.round(e.getBoundingClientRect().height)]).filter((t) => t[1] < 44) };
}, sel);

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} by ${height}: an "at least" wait after the change is never called shorter; Now says the Result's headline`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', width, height, touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging' });
    await walkIt(page, WALK1);
    await page.clock.fastForward(26 * 3600 * 1000);
    await pausedAfterWalk(page);
    await page.goto(`${env.appUrl}#/process/map-001`);
    await page.waitForSelector('[data-test="result-table"]');
    await page.tap('[data-test="change-open"]');
    await page.selectOption('[data-test="change-after"]', '1');
    await page.tap('[data-test="change-save"]');
    await page.waitForSelector('[data-test="change-caveat"]');

    // The scan's row: 10 min before, at least 5 min after: no direction.
    const scan = await page.evaluate(() => [...document.querySelectorAll('[data-test="result-table"] tr[data-row="map-001-s5"] td')].map((td) => [td.textContent.replace(/\s+/g, ' ').trim(), td.dataset.dir || null]));
    assert.deepEqual(scan, [['wait 10 min · 15 min', null], ['wait at least 5 min · 15 min', null], ['cannot tell: part of the wait was not seen (1 walk before, 1 walk after)', 'unclear']]);
    // No row anywhere claims a direction its floor cannot hold.
    const claims = await page.evaluate(() => [...document.querySelectorAll('[data-test="result-table"] tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => [td.textContent.replace(/\s+/g, ' ').trim(), td.dataset.dir || null])).filter((r) => r.length === 3));
    for (const [b, a, d] of claims) {
      const floor = (t) => /at least|partly not seen/.test(t);
      assert.ok(!(floor(a[0]) && d[1] === 'shorter') && !(floor(b[0]) && d[1] === 'longer'), `"${b[0]}" | "${a[0]}" | "${d[0]}"`);
      if (d[1] === 'shorter' || d[1] === 'longer') if (floor(a[0]) || floor(b[0])) assert.match(d[0], /by at least /, `a floor's gap is said "at least": "${d[0]}"`);
    }
    // Copy as text carries the same words.
    await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
    await page.tap('[data-test="result-copy"]');
    const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
    assert.match(copied, /\n5\. Scan \(Imaging staff\): wait 10 min · 15 min \| wait at least 5 min · 15 min \| cannot tell: part of the wait was not seen \(1 walk before, 1 walk after\)\n/);
    assert.doesNotMatch(copied, /Scan[^\n]*\| (shorter|longer)/);

    const head = flat(await page.textContent('[data-test="walk-longest"]'));
    assert.match(head, /^Longest wait after the change: /);
    await page.evaluate(() => window.scrollTo(0, 0));
    const look = await phoneLook(page, '[data-test="result-panel"]');
    assert.ok(look.sw <= 0, `sideways scroll ${look.sw}`);
    assert.deepEqual(look.small, [], 'text 15 px or more');
    assert.deepEqual(look.cut, [], 'nothing cut off');
    assert.deepEqual(look.targets, [], 'targets 44 px');
    if (width === 360) {
      await page.locator('[data-test="result-table"]').scrollIntoViewIfNeeded();
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/result-360.png`, fullPage: true });
    }

    // Now: "From your walks" says the Result's headline, word for word.
    await go(page, '#/journey'); await go(page, '#/home');
    await page.waitForSelector('[data-test="now-walk-line"]');
    assert.equal(flat(await page.textContent('[data-test="now-walk-line"]')), `Outpatient CT, 2 walks. ${head}.`);
    const nowLook = await phoneLook(page, '[data-test="now-walks"]');
    assert.ok(nowLook.sw <= 0, `sideways scroll ${nowLook.sw}`);
    assert.deepEqual(nowLook.small, [], 'text 15 px or more');
    assert.deepEqual(nowLook.cut, [], 'nothing cut off');
    assert.deepEqual(nowLook.targets, [], 'targets 44 px');
    if (width === 360) {
      await page.locator('[data-test="now-walks"]').scrollIntoViewIfNeeded();
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/now-360.png`, fullPage: true });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
