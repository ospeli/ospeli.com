// Result, crew night 7: the result agrees with itself. When two step numbers on a bar would meet,
// the wider step keeps its number (#198 point 3); "How to read this" says once that the time a step
// stood still after an interruption is not in its wait (#198 point 1); a paused walk's own line and
// the totals give it the same minutes (audit, 28 Nov); step names checked at Finish are said once,
// on screen, in Copy as text and on paper; "Saved on this device only". Synthetic imaging visits
// at no real site, made through the commands; the page's clock is pinned and moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, barsPlaced } from './helpers.mjs';
import { nightSeven } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const open = (o = {}) => openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', ...o });
const flat = (s) => s.replace(/\s+/g, ' ').trim();

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} px: the wider step keeps its number; one rule for "stood still"; the names check and the walk lines agree with the page`, async () => {
    const { context, page, errors } = await open({ width, height });
    await nightSeven(page);
    await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    await barsPlaced(page);
    // Item 1: walk 2's redone "Registered" (50 s) sits just before the 10-minute scan: the scan's number shows.
    const nums = await page.evaluate(() => [...document.querySelectorAll('[data-test="bar-walk"]')].map((b) => {
      const row = b.closest('.bar-row');
      // Where each number would sit: measured with the hidden ones shown for a moment, then hidden again.
      const all = [...row.querySelectorAll('[data-test="bar-num"]')];
      const seen = all.map((n) => n.checkVisibility());
      all.forEach((n) => { n.hidden = false; });
      const out = all.map((n, i) => ({ t: n.textContent, seen: seen[i], w: Number(n.dataset.w), l: n.getBoundingClientRect().left, r: n.getBoundingClientRect().right, hot: n.dataset.longest === 'true' }));
      all.forEach((n, i) => { n.hidden = !seen[i]; });
      return out;
    }));
    const w2 = nums[1];
    assert.deepEqual(w2.map((n) => n.t), ['1', '2', '3', '4', '5', '2', '6', '7', '8']);
    assert.ok(w2[6].seen, `the 10-minute scan keeps its number: ${JSON.stringify(w2)}`);
    assert.ok(!w2[5].seen, 'the 50-second redo before it gives way');
    // The rule everywhere: a hidden number is never on a wider step than the shown one it would touch.
    for (const bar of nums) {
      for (const n of bar.filter((x) => !x.seen)) {
        const near = bar.filter((x) => x.seen && x.l < n.r + 4 && n.l < x.r + 4);
        assert.ok(near.length, 'a number is hidden only where it would touch another');
        assert.ok(near.some((x) => x.hot || x.w >= n.w), `hidden ${n.t} (${n.w}) next to ${JSON.stringify(near)}`);
      }
      const seen = bar.filter((x) => x.seen);
      for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i].l >= seen[i - 1].r, 'shown numbers never overlap');
    }
    // Acceptance: a step after the visit is never a walk's longest wait (its 30 min is not a wait before a visit step).
    const head = flat(await page.textContent('[data-test="walk-longest"]'));
    assert.doesNotMatch(head, /Report signed/, head);
    assert.equal(head, 'Longest wait moved: walk 1, 9 min before “Scan”; walk 2, at least 9 min before “Recovery”');
    const under = await page.$$eval('[data-test="bar-longest"]', (ps) => ps.map((p) => p.textContent.replace(/\s+/g, ' ').trim()));
    assert.deepEqual(under, ['Longest wait: 9 min before “Scan”', 'Longest wait: at least 9 min before “Recovery”']);
    // Item 2: "How to read this" says once that the time a step stood still is not in its wait.
    const read = flat(await page.evaluate(() => document.querySelector('[data-test="read-this"]').textContent));
    assert.doesNotMatch(read, /stood still is part of its wait/);
    assert.equal(read.match(/stood still after an interruption is not in/g)?.length, 1, read);
    // Item 5: the names check, said once above the table.
    assert.equal(await page.locator('[data-test="names-confirmed"]').count(), 1);
    assert.equal(flat(await page.textContent('[data-test="names-confirmed"]')), 'Step names were checked at the end of walk 1.');
    assert.equal(await page.locator('[data-test="names-from"]').count(), 0, 'no name is left "from the list"');
    // Item 5: true on a phone and a desk alike.
    assert.match(flat(await page.textContent('[data-test="walk-again-note"]')), /Saved on this device only\.$/);
    // Copy as text: the names line once; walk 2's waiting in the same words as the totals.
    await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
    await page.tap('[data-test="result-copy"]');
    const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
    assert.equal(copied.split('\nStep names were checked at the end of walk 1.\n').length, 2, 'said once in the copy');
    const parts = flat(await page.textContent('[data-test="walk-range-parts"]'));
    // Walk 2 (paused, 17 min of waiting seen) gives the low end: the least it can have been, rounded down.
    // Since "Arrived" is a one-tap moment that starts the clock (2 Dec 2026, #199 point 1) the wait before it is in no
    // figure: walk 2 lost 30 s (17 min 30 s → 17 min), walk 1 lost 60 s (28 → 27 min, its 5 min stood still included).
    assert.match(parts, /^Waiting 17 to 27 min · partly not seen/);
    assert.match(copied, /\nWalk 2, [^\n]*· waiting at least 17 min ·/, 'walk 2 reads 17 min, as the totals do');
    assert.match(await page.getAttribute('[data-test="bar-walk"] >> nth=1', 'aria-label'), /: at least 17 min waiting/);
    // The 1600 px limit at 360 px is held by result-night6 and result-one-screen, on their own walks.
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('print and desktop: the names check is on paper; "Saved on this device only" at desktop width', async () => {
  const { context, page, errors } = await open({ width: 1280, height: 800, touch: false });
  await nightSeven(page);
  await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  assert.match(flat(await page.textContent('[data-test="walk-again-note"]')), /Saved on this device only\.$/);
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.evaluate(() => document.querySelector('[data-test="names-confirmed"]')?.checkVisibility() || false), true);
  assert.deepEqual(errors, []);
  await context.close();
});
