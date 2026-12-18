// ospeli/ospeli#468 items 1 and 2 (panel pick, 18 Dec 2026, docs/decisions/2026-12-18-walk-labels-468.md), on a
// 360 by 740 phone: the three look-alike controls on the walk screen read "Pause walk", "Step held up" and
// "Mark a moment"; each is on one line, at least 44 px tall, its words 15 px or more. The kept reason line
// hedges like the question does (#205): "Seemed to wait for: Room or equipment". Stored event names do not
// change. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const state = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk"]')?.dataset.state === w, want);
const main = (page) => page.locator('[data-test="walk-main"]').tap();
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
// A button as drawn: its words, how many lines they take, its height and the size of its words.
const drawn = (page, sel) => page.$eval(sel, (b) => {
  const r = document.createRange(); r.selectNodeContents(b);
  const lines = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))).size;
  return { text: b.textContent.trim(), lines, height: Math.round(b.getBoundingClientRect().height), size: parseFloat(getComputedStyle(b).fontSize),
    inside: b.scrollWidth <= b.clientWidth + 1 };
});
const oneLine = (d, what) => {
  assert.equal(d.lines, 1, `${what} is on one line (${JSON.stringify(d)})`);
  assert.ok(d.inside, `${what}: its words stay inside the button (${JSON.stringify(d)})`);
  assert.ok(d.height >= 44, `${what} is 44 px or more (${d.height})`);
  assert.ok(d.size >= 15, `${what}: words of 15 px or more (${d.size})`);
};

test('360x740: "Pause walk", "Step held up" and "Mark a moment" each on one line and 44 px; the kept reason reads "Seemed to wait for"', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 740, touch: true, department: 'outpatients', clock: '2026-12-18T09:00:00' });
  await page.locator('.dock [data-dock="walk"]').tap();
  await page.locator('[data-test="walk-before-ok"]').tap();
  await page.waitForSelector('[data-test="walk"]');
  // Measured in the brand font, as a phone with the release saved draws it.
  await page.waitForFunction(() => !document.documentElement.dataset.fonts);
  await page.evaluate(async () => { await document.fonts.load('800 16px Nunito'); await document.fonts.ready; });
  await main(page); // Patient arrived: the clock starts
  await page.clock.fastForward(90 * 1000); await main(page); await state(page, 'step');
  // While a step runs: Pause walk and Step held up, and the hint line under the step names them the same way.
  const pause = await drawn(page, '[data-test="walk-pause"]');
  const held = await drawn(page, '[data-test="walk-stopped"]');
  assert.equal(pause.text, 'Pause walk'); oneLine(pause, '"Pause walk"');
  assert.equal(held.text, 'Step held up'); oneLine(held, '"Step held up"');
  assert.match(await page.getAttribute('[data-test="walk-pause"]', 'aria-label'), /^Pause walk: /, 'the spoken name starts with the words in sight');
  assert.equal(flat(await page.textContent('[data-test="walk-which"]')), 'Step held up: the work stopped. Pause walk: you stepped out.');
  // While waiting: Mark a moment, beside the clock.
  await page.clock.fastForward(60 * 1000); await main(page); await state(page, 'waiting');
  await page.waitForSelector('[data-test="walk-wait-note"]');
  const mark = await drawn(page, '[data-test="walk-wait-note"]');
  assert.equal(mark.text, 'Mark a moment'); oneLine(mark, '"Mark a moment"');
  assert.match(await page.getAttribute('[data-test="walk-wait-note"]', 'aria-label'), /^Mark a moment: /);
  oneLine(await drawn(page, '[data-test="walk-pause"]'), '"Pause walk" while waiting');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no sideways scroll');
  await page.locator('[data-test="walk-wait-note"]').tap();
  await page.waitForFunction(() => document.querySelector('[data-test="walk-wait-noted"]')?.textContent.trim() === '1 moment marked');
  // The reason for the wait under way, kept: the line hedges like the question.
  await page.waitForSelector('[data-test="walk-reason"][data-of="open"]');
  await page.locator('[data-test="walk-reason"][data-of="open"] [data-reason="room-equipment"]').tap();
  await page.waitForSelector('[data-test="walk-reason-line"]');
  assert.match(flat(await page.innerText('[data-test="walk-reason-line"]')), /^Seemed to wait for: Room or equipment Change reason$/);
  // The stored names do not change: the note is still a wait note, the reason still a waitReason.
  const w = await page.evaluate(async () => ((await window.ospeli.core.getMeta('process-walks'))?.walks || []).find((x) => x.status === 'walking'));
  assert.equal(w.waitNotes.length, 1); assert.equal(w.waitReason, 'room-equipment');
  assert.deepEqual(errors, []);
  await context.close();
});
