// ospeli/ospeli#467 item 1, follow-on (accessibility): the reasons asked after "Step held up" ("What stopped it?")
// and after a long wait ("What did it seem to be waiting for?") were one row that slid sideways on a phone 720 px
// tall or less, so most reasons were off the screen. Like the reasons "Mark a moment" opens (minor-465), every
// reason is now on the screen with nothing sliding sideways, the bar is wholly on the screen and the main button
// keeps its place: on a first walk with the department's list, a first walk with no list, and a repeat walk.
// Synthetic walks only; the page's clock is pinned and moved by the test. OSPELI_SHOTS=<dir> saves screenshots.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, placesOf, inViewWhy, pinnedOnScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const main = '[data-test="walk-main"]';
const state = (page, s) => page.waitForSelector(`[data-test="walk"][data-state="${s}"]`);
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png` }); };

// Name the step that just ended from the chips, as a first-time user does (no typing).
async function nameIt(page, name, role) {
  await page.waitForSelector('[data-test="walk-sheet"]');
  await page.tap(`[data-chip="name"]:text-is("${name}")`); await page.tap(`[data-chip="role"]:text-is("${role}")`);
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
}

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

// The walk up to a wait of two and a half minutes, ready for the tap that starts the next step.
const KINDS = {
  // A first walk with the department's list (imaging): the patient arrives, then waits.
  list: { department: 'imaging', path: '#/process/walk', go: async (page) => {
    await page.waitForSelector('[data-test="walk-before-ok"]'); await page.tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"]');
    await page.clock.fastForward(20 * 1000); await page.tap(main); // Patient arrived (a moment)
    await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="1"]')?.dataset.state === 'timed');
  }, stopName: null, wait: true },
  // A first walk with no list (wards): each step is named from the chips when it ends, and the saved line shows.
  none: { department: 'wards', path: '#/process/walk', go: async (page) => {
    await page.waitForSelector('[data-test="walk-before-ok"]'); await page.tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"]');
    await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(60 * 1000); await page.tap(main); await nameIt(page, 'Checked in at reception', 'Reception');
  }, stopName: ['Seen by a nurse', 'Nurse'], wait: true },
  // A repeat walk: the saved list's steps, nothing to name. The step's saved line stays while the next step runs, and
  // the wait is not asked beside it, so only "Step held up" is asked about here.
  repeat: { department: 'wards', path: '#/process', go: async (page) => {
    await firstWalk(page);
    await page.clock.setSystemTime(new Date('2026-12-07T14:30:00Z'));
    await page.locator('[data-test="walk-again"]').first().tap();
    await page.tap('[data-test="walk-before-ok"]'); await state(page, 'waiting');
    await page.clock.fastForward(30 * 1000); await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(60 * 1000); await page.tap(main); await state(page, 'waiting');
  }, stopName: null, wait: false },
};

const look = (page) => page.evaluate(() => {
  const bar = document.querySelector('[data-test="walk-bar"]');
  const row = bar.querySelector('[data-test="walk-reason"]');
  const r = (e) => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) }; };
  return {
    of: row ? row.dataset.of : null, word: row ? row.querySelector('.walk-reason-word').textContent : null,
    reasons: row ? row.querySelectorAll('[data-reason]').length : 0, skip: row ? row.querySelectorAll('[data-test="walk-reason-skip"]').length : 0,
    chips: row ? [...row.querySelectorAll('button')].map((b) => { const x = b.getBoundingClientRect(); return { t: b.textContent.trim(), h: Math.round(x.height), w: Math.round(x.width), font: parseFloat(getComputedStyle(b).fontSize), cut: b.scrollWidth > b.clientWidth + 1 }; }) : [],
    slides: row ? row.scrollWidth - row.clientWidth : 0,
    main: r(bar.querySelector('[data-test="walk-main"]')),
    bar: { ...r(bar), cut: bar.scrollHeight - bar.clientHeight },
    // What the bar holds, and how tall each part is: said in a failure, so a squeeze can be read from the log.
    parts: [...bar.children].map((e) => `${e.dataset.test || String(e.className).split(' ')[0]} ${Math.round(e.getBoundingClientRect().height)}`).join(', '),
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});

async function checkRow(page, of, word, was, when) {
  await page.waitForSelector(`[data-test="walk-reason"][data-of="${of}"]`);
  const l = await look(page);
  const said = `${when} (bar ${JSON.stringify(l.bar)}; ${l.parts})`;
  assert.equal(l.word, word, `${when}: the same words`);
  assert.equal(l.reasons, 7, `${when}: seven reasons`);
  assert.equal(l.chips.length, l.reasons + l.skip, `${when}: every button in the row is a reason or the skip button`);
  assert.ok(l.slides <= 1, `${when}: the reasons wrap, nothing slides sideways in their row (${l.slides} px); ${said}`);
  for (const c of await placesOf(page.locator('[data-test="walk-reason"] button'))) assert.equal(inViewWhy(c), '', `${when}: "${c.what}" is wholly on the screen; ${said}`);
  assert.ok(l.chips.every((c) => c.h >= 44 && c.w >= 44 && c.font >= 15 && !c.cut), `${when}: every reason 44 px, 15 px words, none cut (${JSON.stringify(l.chips)})`);
  assert.ok(l.bar.top >= 0 && l.bar.cut <= 1, `${when}: the bar is wholly on the screen, nothing in it cut off; ${said}`);
  assert.equal(await pinnedOnScreen(page.locator(main)), '', `${when}: the main button is pinned on the screen; ${said}`);
  assert.equal(l.main.bottom, was.main.bottom, `${when}: the main button keeps its place; ${said}`);
  assert.ok(l.sideways <= 0, `${when}: no sideways scroll`);
}

for (const [kind, k] of Object.entries(KINDS)) for (const [width, height] of [[360, 640], [360, 740], [390, 844]]) {
  test(`${width}x${height}, ${kind === 'list' ? 'first walk with a list' : kind === 'none' ? 'first walk with no list' : 'repeat walk'}: the reasons after ${k.wait ? 'a long wait and after ' : ''}"Step held up" are all on the screen, the bar too, and the main button stays`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: k.path, touch: true, department: k.department, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-05T09:00:00Z' });
    await k.go(page);
    // A wait of two and a half minutes, then the next step starts: what did it seem to be waiting for?
    await page.clock.fastForward(150 * 1000);
    const was = await look(page);
    assert.equal(was.of, null, 'no reasons asked yet');
    await page.tap(main); await state(page, 'step');
    if (k.wait) {
      await checkRow(page, 'wait', 'Seemed to wait for:', was, `${kind}, after a long wait`);
      await shot(page, `reason-rows-${kind}-wait-${width}x${height}`);
    }
    // The step is held up: what stopped it? (A step with no name yet is named first, from the chips.)
    await page.clock.fastForward(60 * 1000);
    await page.tap('[data-test="walk-stopped"]'); await state(page, 'waiting');
    if (k.stopName) await nameIt(page, ...k.stopName);
    await checkRow(page, 'stop', 'What stopped it?', was, `${kind}, after "Step held up"`);
    await shot(page, `reason-rows-${kind}-stop-${width}x${height}`);
    // One tap still keeps a reason, as before.
    await page.locator('[data-test="walk-reason"] [data-reason="room-equipment"]').tap();
    await page.waitForSelector('[data-test="walk-reason-line"]');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
