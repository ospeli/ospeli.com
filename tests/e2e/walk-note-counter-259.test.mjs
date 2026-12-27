// ospeli/ospeli#259 point 1, the counter (design audit 4 Dec 2026): after "Mark a moment" the count of
// notes read "Noted: 1" on the button itself, so a tap on what looked like a count noted a second call
// (the map then said "2 times noted"). The count is now words beside the button, never a button; the
// button keeps saying what it does, and Undo takes back a note tapped by mistake.
// Pharmacy, first walk, synthetic. The clock is the page's own, moved forward by the test.
// OSPELI_SHOTS=<dir> saves screenshots.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, assertPinnedOnScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const main = '[data-test="walk-main"]';
const note = '[data-test="walk-wait-note"]';
const noted = '[data-test="walk-wait-noted"]';
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png` }); };
const notes = async (page) => ((await stored(page))[0].waitNotes || []).length;

async function fits(page, height, when) {
  const l = await page.evaluate(() => {
    const b = document.querySelector('[data-test="walk-bar"]');
    return { h: Math.round(b.getBoundingClientRect().height), top: Math.round(b.getBoundingClientRect().top), cut: b.scrollHeight - b.clientHeight, reasonsOpen: !!b.querySelector('[data-test="walk-reason"][data-of="open"]'), small: Math.min(...[...b.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() && e.getClientRects().length).map((e) => parseFloat(getComputedStyle(e).fontSize))),
      targets: [...b.querySelectorAll('button')].map((e) => Math.round(Math.min(e.getBoundingClientRect().height, e.getBoundingClientRect().width))) };
  });
  // While the reasons the note opens are on the screen (#467 item 1) they wrap, every one in sight: the bar may then be taller, never past the screen.
  if (l.reasonsOpen && height <= 640) assert.ok(l.top >= 0 && l.cut <= 1, `${when}: with the reasons open the bar is wholly on the screen (top ${l.top} px, ${l.cut} px cut)`);
  else assert.ok(l.h <= 300 || height > 640, `${when}: the bar leaves the list its room (${l.h} px; 300 or less on a 360 by 640 phone)`);
  assert.ok(l.targets.every((x) => x >= 44), `${when}: every control is 44 px or more (${l.targets})`);
  assert.ok(l.small >= 15, `${when}: text is 15 px or more (${l.small})`);
  await assertPinnedOnScreen(page.locator('[data-test="walk-main"]'), `${when}: the main button, pinned in the walk bar`); assert.ok(await noSideways(page) <= 0, `${when}: no sideways scroll`);
}

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  test(`${width}x${height}, pharmacy: after "Mark a moment" the count is not a button; a slip is undone`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'pharmacy', clock: '2026-12-04T09:00:00' });
    await page.waitForSelector('[data-test="walk-before"]');
    await page.tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    await page.clock.fastForward(20 * 1000); await page.tap(main); await drawnAs(page, 'Entered starts');
    await page.clock.fastForward(60 * 1000); await page.tap(main); await drawnAs(page, 'Entered done');
    await page.clock.fastForward(60 * 1000); await page.tap(main); await drawnAs(page, 'Picked starts');
    await page.clock.fastForward(60 * 1000);
    await page.tap(note);
    await page.waitForSelector(noted);
    assert.equal(await notes(page), 1);
    await shot(page, `note-counter-${width}`);
    await fits(page, height, 'after the first note, the saved line still showing');
    assert.equal(await text(page, note), 'Mark a moment', 'the button keeps saying what it does');
    assert.equal(await page.$eval(noted, (e) => !!e.closest('button, a, [role="button"]')), false, 'the count is not part of a button');
    assert.match(await text(page, noted), /^1 moment marked$/);
    // A tap on the count notes nothing.
    await page.tap(noted, { force: true });
    await page.clock.fastForward(1000);
    assert.equal(await notes(page), 1, 'a tap on the count is not a second note');
    // A second note by mistake is taken back with Undo.
    await page.tap(note);
    await page.waitForFunction(() => /2 moments marked/.test(document.querySelector('[data-test="walk-wait-noted"]')?.textContent || ''));
    await page.tap('[data-test="walk-undo"]');
    await page.waitForFunction(() => /1 moment marked$/.test(document.querySelector('[data-test="walk-wait-noted"]')?.textContent.trim() || ''));
    assert.equal(await notes(page), 1);
    await fits(page, height, 'after Undo');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
