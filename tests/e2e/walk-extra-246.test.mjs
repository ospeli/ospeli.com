// ospeli/ospeli#246 points 3 and 4 (Adoption lead review of #219; Builder, 4 Dec 2026), in the browser
// on a phone. The extra step's sheet ("+ Another step") while a step is timed:
// 3. The keyboard open on a short screen (simulated as a 360 by 340 window, the field focused): the
//    field, the roles, Save and "Step done" are on the screen.
// 4. Every role chip is on the screen at 360 px wide: a first-timer may not slide a row.
// The clock is the page's own, moved forward by the test. Synthetic walks only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png` }); };

// Wholly inside the window (the visual viewport the keyboard leaves).
const onScreen = (page, sels) => page.evaluate((list) => Object.fromEntries(list.map((sel) => {
  const els = [...document.querySelectorAll(sel)];
  if (!els.length) return [sel, 'missing'];
  const off = els.filter((e) => { const r = e.getBoundingClientRect(); return !(r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight + 0.5 && r.right <= window.innerWidth + 0.5 && r.width > 0); });
  return [sel, off.length ? `off: ${off.map((e) => e.textContent.trim() || e.id).join(', ')}` : 'on'];
})), sels);

async function openExtra(width, height) {
  const opened = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'pharmacy', clock: '2026-12-04T09:00:00' });
  const { page } = opened;
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  await page.clock.fastForward(20 * 1000); await page.tap(main); await drawnAs(page, 'Entered starts');
  await page.clock.fastForward(40 * 1000);
  await page.tap('[data-test="walk-other"]');
  await page.waitForSelector('[data-test="walk-extra"]');
  return opened;
}

// Each one is what a tap at its middle reaches: nothing is drawn over it.
const nothingCovers = (page, sels) => page.evaluate((list) => list.every((sel) => [...document.querySelectorAll(sel)].every((e) => { const r = e.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return at === e || e.contains(at); })), sels);

const SHEET = ['#wk-xname', '[data-test="walk-extra-roles"] [data-chip="xrole"]', '[data-test="walk-extra-save"]', main];

test('#246 point 3: 360x340 (the keyboard open), the field focused: the field, every role, Save and "Step done" are on the screen', async () => {
  const { context, page, errors } = await openExtra(360, 340);
  await page.focus('#wk-xname');
  await page.keyboard.type('Phoned the ward');
  await drawnAs(page, 'Step done');
  const seen = await onScreen(page, SHEET);
  await shot(page, 'extra-keyboard-360x340');
  assert.deepEqual(seen, Object.fromEntries(SHEET.map((s) => [s, 'on'])), JSON.stringify(seen));
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'wk-xname', 'the field keeps the focus');
  assert.ok(await nothingCovers(page, SHEET), 'nothing covers the field, a role, Save or "Step done"');
  assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`#246 point 4: ${width}x${height}, every role chip in the extra step's sheet is on the screen with nothing to slide`, async () => {
    const { context, page, errors } = await openExtra(width, height);
    const n = await page.locator('[data-test="walk-extra-roles"] [data-chip="xrole"]').count();
    assert.ok(n >= 3, `the pharmacy has several roles to choose from (${n})`);
    const seen = await onScreen(page, SHEET);
    await shot(page, `extra-roles-${width}`);
    assert.deepEqual(seen, Object.fromEntries(SHEET.map((s) => [s, 'on'])), JSON.stringify(seen));
    const row = await page.evaluate(() => { const r = document.querySelector('[data-test="walk-extra-roles"]'); return r.scrollWidth - r.clientWidth; });
    assert.ok(row <= 0, `the roles do not slide sideways (${row} px hidden)`);
    // Every chip can still be tapped where it is drawn.
    assert.ok(await nothingCovers(page, SHEET), 'nothing covers the field, a role, Save or "Step done"');
    const hit = await page.evaluate(() => [...document.querySelectorAll('[data-test="walk-extra-roles"] [data-chip="xrole"]')].every((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-chip="xrole"]') === b && r.height >= 44; }));
    assert.ok(hit, 'every role chip is 44 px tall and nothing covers it');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// #246 point 5 (the 1 Dec rule, Adoption lead): no second dark button beside the main one. While the
// extra step's sheet is open the bar has one filled button, "Step done"; "Save name" is outlined.
test('#246 point 5: 360x640, one filled button in the bar while the extra step\'s sheet is open', async () => {
  const { context, page, errors } = await openExtra(360, 640);
  const filled = () => page.evaluate(() => [...document.querySelectorAll('.walk-bar button:not([aria-pressed])')].filter((b) => b.getClientRects().length && getComputedStyle(b).backgroundColor === 'rgb(11, 47, 78)').map((b) => b.textContent.trim()));
  assert.deepEqual(await filled(), ['Step done']);
  assert.equal(await page.textContent('[data-test="walk-extra-save"]'), 'Save name', 'Save is still there, in words (#436 item 1)');
  await page.tap('[data-test="walk-extra-roles"] [data-chip="xrole"]');
  assert.deepEqual(await filled(), ['Step done'], 'a chosen role is marked (a choice, not an action), and still one filled button');
  assert.deepEqual(errors, []);
  await context.close();
});
