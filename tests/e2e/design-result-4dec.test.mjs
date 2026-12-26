// Design audit 4 Dec 2026, watch items outside the walk screen.
// 1. Maps / Result on a phone: each bar's first step number ("1", where the walk starts) was left
//    out when the next step's number touched it, and the minutes scale dropped "45 min" while "1 h"
//    stood to the left of its own mark, so it read as sitting on another one. Now the first number
//    shows whenever the number beside it can move right inside its own step to make room (where it
//    cannot, the wider step still keeps its number, as result-n7 checks), every
//    mark keeps its line, the labels shown are evenly spaced, and each label is centred on its own
//    mark (the first starts at 0; one near the end moves in just enough to stay on the card).
// 2. Me: "A dark theme is planned" sat under Appearance. A planned feature is said only in the
//    page's "Coming later" row (navigation v2: Role, Appearance, AI helpers, Data and audit, Coming later).
// (The one clock style on Result is ospeli/ospeli#260 item 5, on its own branch.)
// Synthetic imaging visit (result-seed.mjs); the page's clock is pinned and moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, barsPlaced } from './helpers.mjs';
import { twoWalkMap, threeWalkNine } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const open = (o = {}) => openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', ...o });
const goMap = async (page) => { await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' }); await barsPlaced(page); };

// The bars' numbers and the scale as a person sees them: each shown label's text box, and where
// each mark is on the scale (from its seconds: the scale's full width is the longest walk).
const chart = (page) => page.evaluate(() => {
  const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, w: b.width }; };
  const textBox = (e) => { const g = document.createRange(); g.selectNodeContents(e); return box(g); };
  const bars = [...document.querySelectorAll('[data-test="bar-walk"]')].map((b) => {
    const row = b.closest('.bar-row');
    return { bar: box(b), nums: [...row.querySelectorAll('[data-test="bar-num"]')].map((n) => ({ t: n.textContent, seen: n.checkVisibility(), ...box(n) })) };
  });
  const s = document.querySelector('[data-test="bar-scale"]');
  const sb = box(s);
  const max = Math.max(...[...document.querySelectorAll('[data-test="bar-walk"]')].map((b) => Number(b.dataset.sec)));
  const card = box(s.closest('.card'));
  const ticks = [...s.querySelectorAll('[data-test="bar-tick"]')].map((t) => {
    const tb = textBox(t);
    const line = getComputedStyle(t, '::before');
    return { t: t.textContent, sec: Number(t.dataset.sec), x: sb.l + (Number(t.dataset.sec) / max) * sb.w, seen: t.checkVisibility() && tb.w > 0, ...tb,
      lineX: t.getBoundingClientRect().left, line: line.content !== 'none' && line.display !== 'none' && parseFloat(line.borderLeftWidth) > 0 };
  });
  return { bars, ticks, scale: sb, card };
});

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  test(`${width} px: the first step number shows where its neighbour can make room, and every scale label sits centred on its own mark, evenly spaced`, async () => {
    const { context, page, errors } = await open({ width, height, touch: width < 900 });
    await twoWalkMap(page);
    await goMap(page);
    const c = await chart(page);
    // Walk 1's first two steps are 3 and 7 minutes: "2" moves right inside its own step and "1" shows.
    // On walk 2 (2 and 5.5 minutes) a phone has no room for both inside their steps, so there the
    // wider step keeps its number (the rule result-n7 checks); on a wide screen both show.
    for (const [i, b] of c.bars.entries()) {
      assert.equal(b.nums[0].t, '1');
      if (i === 0 || width >= 900) assert.ok(b.nums[0].seen, `walk ${i + 1}: the first step's number shows: ${JSON.stringify(b.nums.map((n) => [n.t, n.seen]))}`);
      const seen = b.nums.filter((n) => n.seen);
      for (let k = 1; k < seen.length; k += 1) assert.ok(seen[k].l >= seen[k - 1].r, `walk ${i + 1}: shown numbers do not overlap: ${JSON.stringify(seen)}`);
    }
    // Every mark has its line on the scale, at its own place.
    for (const t of c.ticks) {
      assert.ok(t.line, `mark ${t.t} has a line`);
      assert.ok(Math.abs(t.lineX - t.x) <= 1.5, `mark ${t.t}'s line at ${t.lineX.toFixed(1)}, its place ${t.x.toFixed(1)}`);
    }
    const shown = c.ticks.filter((t) => t.seen);
    assert.ok(shown.length >= 2 && shown[0].t === '0', `"0" and at least one more label: ${shown.map((t) => t.t)}`);
    // Labels never touch and are evenly spaced (no mark left out in the middle of a run).
    for (let k = 1; k < shown.length; k += 1) assert.ok(shown[k].l >= shown[k - 1].r + 4, `labels do not touch: ${shown.map((t) => t.t)}`);
    const gaps = shown.slice(1).map((t, k) => t.sec - shown[k].sec);
    assert.ok(gaps.every((g) => g === gaps[0]), `labels shown evenly: ${shown.map((t) => t.t)}`);
    // Each label is on its own mark: "0" starts at it; the others are centred on it, or (near the
    // card's edge) still cover it and are nearer to it than to any other mark.
    assert.ok(Math.abs(shown[0].l - shown[0].x) <= 6, '"0" starts at the start of the scale');
    for (const t of shown.slice(1)) {
      const mid = (t.l + t.r) / 2;
      const centred = Math.abs(mid - t.x) <= 1.5;
      const nearest = c.ticks.every((o) => o === t || Math.abs(mid - t.x) < Math.abs(mid - o.x));
      assert.ok(centred || (t.l <= t.x && t.r >= t.x && nearest), `"${t.t}" sits on its own mark: label ${t.l.toFixed(0)}–${t.r.toFixed(0)}, mark ${t.x.toFixed(0)}`);
      assert.ok(t.r <= c.card.r, `"${t.t}" stays on the card`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('print: the first step numbers and the scale labels are on paper too', async () => {
  const { context, page, errors } = await open({ width: 1280, height: 860, touch: false });
  await threeWalkNine(page);
  await goMap(page);
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await page.waitForTimeout(100);
  const c = await chart(page);
  assert.ok(c.bars.every((b) => b.nums[0].seen), 'each walk\'s first number prints');
  const shown = c.ticks.filter((t) => t.seen);
  assert.ok(shown.length >= 2, 'scale labels print');
  for (let k = 1; k < shown.length; k += 1) assert.ok(shown[k].l >= shown[k - 1].r, 'printed labels do not touch');
  assert.deepEqual(errors, []);
  await context.close();
});

const PLANNED = /planned|not built yet|coming later/i;
for (const width of [360, 1280]) {
  test(`${width} px: Me says a planned feature only in its "Coming later" row; Appearance says what it is now`, async () => {
    const { context, page, errors } = await openPage(env, { width, path: '#/me', touch: width < 900, clock: '2026-11-17T09:00:00Z' });
    await page.waitForSelector('[data-test="me-appearance"]');
    const outside = await page.evaluate((src) => {
      const re = new RegExp(src, 'i');
      return [...document.querySelectorAll('#main *')].filter((e) => !e.closest('[data-test="me-later"]'))
        .map((e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim()).filter((t) => re.test(t));
    }, PLANNED.source);
    assert.deepEqual(outside, [], 'no planned feature outside "Coming later"');
    const look = (await page.textContent('[data-test="me-appearance"]')).replace(/\s+/g, ' ');
    assert.match(look, /Ospeli stays light when a phone is set to dark/);
    const later = (await page.textContent('[data-test="me-later"]')).replace(/\s+/g, ' ');
    assert.match(later, /^Coming later \(\d+\)/);
    assert.match(later, /dark theme/i, 'the dark theme is named under Coming later');
    assert.equal(await page.locator('[data-test="me-later"]').getAttribute('href'), '#/journey');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
