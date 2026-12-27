// ospeli/ospeli#219 (design audit 1 Dec 2026; Builder, 2 Dec 2026), in the browser on a phone.
// A prescription waits to be picked; part-way through, the pharmacist phones the ward with a query.
// One tap on "Mark a moment" notes it. The wait stays one wait, so the result names the wait
// before "Picked" as the longest, not the shorter one before "Entered".
// The clock is the page's own, moved forward by the test. Synthetic walks only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, pinnedOnScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const maps = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps'))?.maps || []);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const main = '[data-test="walk-main"]';
const note = '[data-test="walk-wait-note"]';
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png` }); };
const bar = async (page) => ({ ...await page.evaluate(() => {
  const b = document.querySelector('[data-test="walk-bar"]');
  const small = [...b.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() && e.getClientRects().length).map((e) => parseFloat(getComputedStyle(e).fontSize));
  const next = document.querySelector('[data-test="walk-list-row"].is-next')?.getBoundingClientRect() || null;
  return { buttons: [...b.querySelectorAll('button, a')].map((e) => { const r = e.getBoundingClientRect(); return [e.textContent.trim(), Math.round(r.height), Math.round(r.width), e.scrollWidth <= Math.ceil(r.width) + 1]; }),
    minText: Math.min(...small), barTop: b.getBoundingClientRect().top, reasonsOpen: !!b.querySelector('[data-test="walk-reason"][data-of="open"]'), barCut: b.scrollHeight - b.clientHeight, barH: Math.round(b.getBoundingClientRect().height), nextTop: next ? next.top : null, vh: window.innerHeight };
}), mainPinned: await pinnedOnScreen(page.locator('[data-test="walk-main"]')) });

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}, pharmacy: "Mark a moment" in the middle of a wait is one tap, the wait stays one wait, and the result names it as the longest`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'pharmacy', clock: '2026-12-02T09:00:00' });
    await page.waitForSelector('[data-test="walk-before"]');
    await page.tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    // Ready: nothing waits yet, so there is nothing to note.
    assert.equal(await page.locator(note).count(), 0, 'no note before the clock starts');
    await page.clock.fastForward(20 * 1000); await page.tap(main); await drawnAs(page, 'Entered starts');
    assert.equal(await page.locator(note).count(), 1, 'offered as soon as the prescription waits');
    assert.equal(await text(page, '[data-test="walk-undo"]'), 'Undo tap', 'a tap can be taken back straight after it');
    await page.clock.fastForward(100 * 1000); await page.tap(main); await drawnAs(page, 'Entered done');
    assert.equal(await page.locator(note).count(), 0, 'not while a step runs: "Step held up" is the control there');
    await page.clock.fastForward(60 * 1000); await page.tap(main); await drawnAs(page, 'Picked starts');
    // The wait before "Picked": 78 s, the call, 62 s more.
    await page.clock.fastForward(78 * 1000);
    const l = await bar(page);
    assert.ok(l.buttons.some((b) => b[0] === 'Mark a moment'), 'the note is offered in the bar');
    assert.ok(l.barH <= 300 || height > 640, `the bar leaves the list its room (${l.barH} px; 300 or less on a 360 by 640 phone)`);
    assert.ok(l.buttons.every(([, h, w]) => h >= 44 && w >= 44), `every control in the bar is 44 px or more (${JSON.stringify(l.buttons)})`);
    assert.ok(l.buttons.every((b) => b[3]), `every control's words fit it (${JSON.stringify(l.buttons.filter((b) => !b[3]))})`);
    assert.ok(l.minText >= 15, `text in the bar is 15 px or more (${l.minText})`);
    assert.equal(l.mainPinned, '', 'the main button is pinned in the walk bar, on the screen');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.match(await page.getAttribute(note, 'aria-label'), /^Mark a moment: something happened during this wait, for example a call or a query\. The wait carries on\.$/);
    await shot(page, `note-before-${width}`);
    await page.tap(note);
    await page.waitForSelector('[data-test="walk-wait-noted"]');
    // #259 point 1: the count is words beside the button, never on it.
    assert.equal(await text(page, note), 'Mark a moment'); assert.equal(await text(page, '[data-test="walk-wait-noted"]'), '1 moment marked');
    assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting', 'still waiting');
    assert.equal(await text(page, main), 'Picked starts', 'the next step is still the next step');
    assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 0, 'nothing to name or type');
    let [w] = await stored(page);
    assert.deepEqual([w.steps.length, w.current, w.waitNotes.length], [2, null, 1], 'no step was made: a time was kept');
    const l2 = await bar(page);
    // The reasons the note opens wrap onto the screen (#467 item 1): while they are open the bar may be taller than 300 px, never past the screen.
    const room = l2.barH <= 300 || height > 640 || (l2.reasonsOpen && l2.barTop >= 0 && l2.barCut <= 1);
    assert.ok(l2.buttons.every(([, h, w2]) => h >= 44 && w2 >= 44) && l2.buttons.every((b) => b[3]) && l2.mainPinned === '' && room && await noSideways(page) <= 0, `with the count shown, everything still fits (bar ${l2.barH} px, ${l2.barCut} px cut; ${JSON.stringify(l2.buttons)})`);
    await shot(page, `note-after-${width}`);
    // A slip of the thumb: a second note, taken back with Undo.
    await page.tap(note);
    await page.waitForFunction(() => /2 moments marked/.test(document.querySelector('[data-test="walk-wait-noted"]')?.textContent || ''));
    await page.tap('[data-test="walk-undo"]');
    await page.waitForFunction(() => /1 moment marked/.test(document.querySelector('[data-test="walk-wait-noted"]')?.textContent || ''));
    await page.clock.fastForward(62 * 1000);
    await page.tap(main); await drawnAs(page, 'Picked done');
    await page.clock.fastForward(90 * 1000); await page.tap(main);
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    [w] = await stored(page);
    const wait = Math.round((Date.parse(w.steps[2].startAt) - Date.parse(w.steps[1].endAt)) / 1000);
    assert.ok(wait >= 140 && wait <= 144, `one wait of 2 min 20 s before "Picked" (${wait} s; real taps add a second or two)`);
    assert.equal(w.steps[2].waitNotes.length, 1);
    await page.tap('[data-test="walk-finish"]');
    await page.waitForSelector('[data-test="walk-check"]');
    assert.match(await text(page, '[data-test="walk-check-row"][data-n="3"]'), /^3\. Picked · .*waited 2 min 2\d s · 1 min 3\d s hands-on · 1 note in the wait/); // #329: the Result's rule (140 s and 90 s, real taps add a second or two)
    await page.tap('[data-test="walk-check-ok"]');
    await page.waitForSelector('[data-test="pm-stats"]');
    const stats = await text(page, '[data-test="pm-stats"]');
    assert.match(stats, /Longest wait: 2 min 2\d s before “Picked”/, 'the headline names the wait the call fell in');
    assert.doesNotMatch(stats, /Longest wait[^.]*Entered/);
    const m = (await maps(page))[0];
    assert.deepEqual(m.today.map((s) => [s.name, s.notedInWait]), [['Handed in', undefined], ['Entered', undefined], ['Picked', 1]]);
    assert.equal(m.today.length, 3, 'the call is not a step on the map');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
