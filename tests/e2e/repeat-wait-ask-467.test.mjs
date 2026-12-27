// ospeli/ospeli#467 follow-on (#180 point 1): on a repeat walk the line that says what the step before was saved as
// stayed up while the next step ran, and the bar never asks a question beside a sheet, so "What did it seem to be
// waiting for?" was never offered after a long wait there. It is now offered just as on a first walk: the saved line
// gives way when the next step starts, as it does on a first walk with the list, the reasons are all on the screen
// and the main button keeps its place. Synthetic walks only; the page's clock is pinned and moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, placesOf, inViewWhy, pinnedOnScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const state = (page, s) => page.waitForSelector(`[data-test="walk"][data-state="${s}"]`);
const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);

async function nameIt(page, name, role) {
  await page.waitForSelector('[data-test="walk-sheet"]');
  await page.tap(`[data-chip="name"]:text-is("${name}")`); await page.tap(`[data-chip="role"]:text-is("${role}")`);
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
}

// Walk 1 (wards, no list): three steps named from the chips, then Finish. The map then has a saved list.
const FIRST = [['Checked in at reception', 'Reception', 120, 180], ['Seen by a nurse', 'Nurse', 600, 240], ['Seen by a doctor', 'Doctor', 1500, 540]];
async function firstWalk(page) {
  await page.waitForSelector('[data-test="walk-start"]');
  await page.tap('[data-test="walk-start"]'); await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  for (const [name, role, wait, work] of FIRST) {
    await page.clock.fastForward(wait * 1000);
    await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(work * 1000);
    await page.tap(main); await nameIt(page, name, role);
  }
  await page.tap('[data-test="walk-finish"]'); await page.tap('[data-test="walk-finish-yes"]');
  await page.waitForSelector('[data-test="walk-answer"]');
}

const look = (page) => page.evaluate(() => {
  const bar = document.querySelector('[data-test="walk-bar"]');
  const row = bar.querySelector('[data-test="walk-reason"]');
  const r = (e) => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; };
  return {
    of: row ? row.dataset.of : null, label: row ? row.getAttribute('aria-label') : null, word: row ? row.querySelector('.walk-reason-word').textContent : null,
    reasons: row ? [...row.querySelectorAll('[data-reason]')].map((b) => b.textContent) : [],
    main: r(bar.querySelector('[data-test="walk-main"]')), bar: { ...r(bar), cut: bar.scrollHeight - bar.clientHeight },
    parts: [...bar.children].map((e) => `${e.dataset.test || String(e.className).split(' ')[0]} ${Math.round(e.getBoundingClientRect().height)}`).join(', '),
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});

for (const [width, height] of [[360, 640], [360, 740], [390, 844]]) {
  test(`${width}x${height}, repeat walk: after a wait of two minutes or more the next step is asked what it seemed to wait for, as on a first walk`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process', touch: true, department: 'wards', locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-05T09:00:00Z' });
    await firstWalk(page);
    // Walk 2 on the same map: the saved list's steps, nothing to name.
    await page.clock.setSystemTime(new Date('2026-12-07T14:30:00Z'));
    await page.locator('[data-test="walk-again"]').first().tap();
    await page.tap('[data-test="walk-before-ok"]'); await state(page, 'waiting');
    await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'waiting');
    await page.waitForSelector('[data-test="walk-saved"]');
    // A wait of two and a half minutes, then step 2 starts with the main button.
    await page.clock.fastForward(150 * 1000);
    const was = await look(page);
    assert.equal(was.of, null, 'no reasons asked during the wait');
    await page.tap(main); await state(page, 'step');
    await page.waitForSelector('[data-test="walk-reason"][data-of="wait"]', { timeout: 5000 }).catch(() => null);
    const l = await look(page);
    const said = `(bar ${JSON.stringify(l.bar)}; ${l.parts})`;
    assert.equal(l.of, 'wait', `the long wait is asked about once the next step starts ${said}`);
    assert.match(l.label, /^What did (the [a-z ]+|it) seem to be waiting for\? You can leave this\.$/);
    assert.equal(l.word, 'Seemed to wait for:');
    assert.equal(l.reasons.length, 7, `seven reasons (${l.reasons})`);
    assert.equal(await page.locator('[data-test="walk-saved"]').count(), 0, 'the saved line of the step before gives way, as on a first walk with the list');
    assert.match(await page.locator('[data-test="walk-list-row"]').first().textContent(), /waited .* · .*hands-on/, 'what was saved for step 1 is still said, on its row');
    for (const c of await placesOf(page.locator('[data-test="walk-reason"] button'))) assert.equal(inViewWhy(c), '', `"${c.what}" is wholly on the screen ${said}`);
    assert.ok(l.bar.top >= 0 && l.bar.cut <= 1, `the bar is wholly on the screen ${said}`);
    assert.equal(await pinnedOnScreen(page.locator(main)), '', `the main button is pinned on the screen ${said}`);
    assert.equal(l.main.bottom, was.main.bottom, `the main button keeps its place ${said}`);
    assert.ok(l.sideways <= 0, 'no sideways scroll');
    assert.equal((await stored(page)).find((w) => w.status === 'walking')?.current?.waitReason, undefined, 'nothing is kept until a person taps');
    // One tap keeps it, on this walk, and one line says so.
    await page.locator('[data-test="walk-reason"] [data-reason="room-equipment"]').tap();
    await page.waitForSelector('[data-test="walk-reason-line"]');
    assert.equal(await page.textContent('[data-test="walk-reason-line"]'), 'Seemed to wait for: Room or equipmentChange reason');
    assert.equal((await stored(page)).find((w) => w.status === 'walking')?.current?.waitReason, 'room-equipment');
    // The step ends: its saved line comes back, as before.
    await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'waiting');
    assert.match(await page.textContent('[data-test="walk-saved"]'), /^Step 2 saved as Seen by a nurse/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
