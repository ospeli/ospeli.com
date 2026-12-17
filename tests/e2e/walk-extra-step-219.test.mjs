// ospeli/ospeli#219 points 2 and 3 (design audit 1 Dec 2026; Builder, 4 Dec 2026), in the browser on a phone.
// A prescription waits to be picked; part-way through, the pharmacist phones the ward. The person
// walking taps "+ Another step": the clock starts at that tap and the step is named while it runs,
// with the tick "Only a call, message or form" above the buttons. Nothing is asked when it ends.
// The result names the whole wait before "Picked" (the call inside it) as the longest, not the
// shorter one before "Entered". First-time user: the whole walk is 13 taps and one typed name.
// The clock is the page's own, moved forward by the test. Synthetic walks only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, assertPinnedOnScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const maps = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps'))?.maps || []);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const main = '[data-test="walk-main"]';
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png` }); };
// The extra step's sheet as a thumb meets it: sizes, order, and what is on the screen.
const sheetLook = (page) => page.evaluate(() => {
  const s = document.querySelector('[data-test="walk-extra"]'); const box = (e) => e.getBoundingClientRect();
  const tick = box(s.querySelector('.check')); const save = box(s.querySelector('[data-test="walk-extra-save"]'));
  const small = [...s.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() && e.getClientRects().length).map((e) => parseFloat(getComputedStyle(e).fontSize));
  return { controls: [...s.querySelectorAll('button, input:not([type="checkbox"]), label.check')].map((e) => [e.dataset.test || e.id || e.textContent.trim(), Math.round(box(e).height), Math.round(box(e).width)]),
    minText: Math.min(...small), tickAboveSave: tick.bottom <= save.top + 1,
    focused: document.activeElement?.id || '', scrollsInside: s.scrollHeight > s.clientHeight + 1 };
});

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}, pharmacy, first-time user: a call added as an extra step is named while it runs, and the result keeps the wait whole`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'pharmacy', clock: '2026-12-04T09:00:00' });
    let taps = 0; const tap = async (sel) => { taps += 1; await page.tap(sel); };
    await page.waitForSelector('[data-test="walk-before"]');
    await tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    await page.clock.fastForward(20 * 1000); await tap(main); await drawnAs(page, 'Entered starts');
    await page.clock.fastForward(134 * 1000); await tap(main); await drawnAs(page, 'Entered done');
    await page.clock.fastForward(60 * 1000); await tap(main); await drawnAs(page, 'Picked starts');
    // The wait before "Picked": 78 s, then the call.
    await page.clock.fastForward(78 * 1000);
    await tap('[data-test="walk-other"]');
    await page.waitForSelector('[data-test="walk-extra"]');
    let [w] = await stored(page);
    assert.ok(w.current && !w.current.name, 'the clock started at the tap, before any name');
    assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'step');
    assert.equal(await text(page, '#wk-extra-h'), 'Extra step: timing now');
    const look = await sheetLook(page);
    assert.ok(look.tickAboveSave, 'the tick is above the buttons');
    for (const [sel, what] of [['[data-test="walk-extra"] .check', 'the tick'], ['[data-test="walk-extra-save"]', 'Save'], ['[data-test="walk-main"]', 'the main button']]) await assertPinnedOnScreen(page.locator(sel), `${what}, pinned in the walk bar`);
    assert.ok(!look.scrollsInside, `nothing to slide in the sheet (${JSON.stringify(look)})`);
    assert.ok(look.controls.every(([, h, wd]) => h >= 44 && wd >= 44), `every control is 44 px or more (${JSON.stringify(look.controls)})`);
    assert.ok(look.minText >= 15, `text is 15 px or more (${look.minText})`);
    assert.notEqual(look.focused, 'wk-xname', 'the keyboard is not opened unasked');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.match(await text(page, '[data-test="walk-extra"] .check'), /^Only a call, message or form$/);
    await shot(page, `extra-open-${width}`);
    // Save with nothing said: told what is missing, in the sheet; the step still runs.
    await tap('[data-test="walk-extra-save"]');
    await page.waitForSelector('[data-test="walk-error"]');
    assert.match(await text(page, '[data-test="walk-error"]'), /^Say what happened, or tap “Name it later”\.$/);
    taps -= 1; // a slip, not part of the task
    await page.fill('#wk-xname', 'Phoned the ward with a query');
    await tap('[data-test="walk-extra-roles"] [data-chip="xrole"]:has-text("Pharmacist")');
    await tap('#wk-xmsg');
    await tap('[data-test="walk-extra-save"]');
    await drawnAs(page, 'Phoned the ward with a query done');
    assert.equal(await page.locator('[data-test="walk-extra"]').count(), 0, 'the sheet closes once the step is named');
    [w] = await stored(page);
    assert.deepEqual([w.current.name, w.current.role, w.current.msg, w.current.typed], ['Phoned the ward with a query', 'Pharmacist', true, true]);
    await page.clock.fastForward(20 * 1000); await tap(main);
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 0, 'nothing is asked when the step ends: it has its name');
    await drawnAs(page, 'Picked starts');
    await page.clock.fastForward(62 * 1000); await tap(main); await drawnAs(page, 'Picked done');
    await page.clock.fastForward(90 * 1000); await tap(main);
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    [w] = await stored(page);
    const whole = Math.round((Date.parse(w.steps[3].startAt) - Date.parse(w.steps[1].endAt)) / 1000);
    assert.ok(whole >= 160 && whole <= 166, `78 s, the 20 s call and 62 s: ${whole} s from "Entered" ending to "Picked" starting (real taps add a second or two)`);
    await tap('[data-test="walk-finish"]');
    await page.waitForSelector('[data-test="walk-check"]');
    await tap('[data-test="walk-check-ok"]');
    await page.waitForSelector('[data-test="pm-stats"]');
    assert.ok(taps <= 13, `the whole walk took ${taps} taps (13 or fewer)`);
    const stats = await text(page, '[data-test="pm-stats"]');
    assert.match(stats, /Longest wait: 2 min 4\d s before “Picked” \(includes a 2\d s call, message or form\)/, 'the headline names the whole wait the call fell in');
    assert.doesNotMatch(stats, /Longest wait[^.]*Entered/);
    const m = (await maps(page))[0];
    assert.deepEqual(m.today.map((s) => [s.name, !!s.msg, !!s.inWait]), [['Handed in', false, false], ['Entered', false, false], ['Phoned the ward with a query', true, true], ['Picked', false, false]]);
    // The call keeps its own row and its own times: nothing was moved into another step.
    assert.ok(m.today[2].waitSec >= 78 && m.today[2].waitSec <= 80 && m.today[2].workSec >= 20 && m.today[2].workSec <= 22 && m.today[3].waitSec >= 62 && m.today[3].waitSec <= 64, JSON.stringify(m.today.map((s) => [s.waitSec, s.workSec])));
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the result');
    // The bar outlines the whole wait: the wait before the call, the call, and the wait before "Picked".
    const outlined = await page.evaluate(() => [...document.querySelectorAll('[data-test="bar-walk"] i[data-longest="true"]')].map((e) => `${e.className.split(' ')[0]}:${e.dataset.step.startsWith('off:') ? 'off' : e.dataset.step.split('-').pop()}`));
    assert.deepEqual(outlined, ['w:s3', 'k:s3', 'w:s4'], 'three parts outlined, in order');
    await shot(page, `extra-result-${width}`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360x640: "Name it later" closes the extra step\'s sheet, and the step is named when it ends, as before', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, path: '#/process/walk', touch: true, department: 'pharmacy', clock: '2026-12-04T09:00:00' });
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  await page.clock.fastForward(20 * 1000); await page.tap(main); await drawnAs(page, 'Entered starts');
  await page.clock.fastForward(40 * 1000);
  await page.tap('[data-test="walk-other"]');
  await page.waitForSelector('[data-test="walk-extra"]');
  await page.tap('[data-test="walk-extra-later"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-extra"]'));
  await drawnAs(page, 'Step done');
  await page.clock.fastForward(15 * 1000); await page.tap(main);
  await page.waitForSelector('[data-test="walk-sheet"]');
  const [w] = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
  assert.deepEqual([w.steps.length, w.steps[1].name], [2, null]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('360x640: "Step done" with the extra step\'s sheet half answered keeps what was given, and words that look like a person\'s name are asked about in full view', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, path: '#/process/walk', touch: true, department: 'pharmacy', clock: '2026-12-04T09:00:00' });
  const walks = () => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  await page.clock.fastForward(20 * 1000); await page.tap(main); await drawnAs(page, 'Entered starts');
  await page.clock.fastForward(40 * 1000);
  // A name and the tick, no role: "Step done" keeps both; the role is asked when the step has ended.
  await page.tap('[data-test="walk-other"]');
  await page.waitForSelector('[data-test="walk-extra"]');
  await page.fill('#wk-xname', 'Phoned the ward');
  await page.tap('#wk-xmsg');
  await page.clock.fastForward(15 * 1000); await page.tap(main);
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  let [w] = await walks();
  assert.deepEqual([w.steps[1].name, w.steps[1].role ?? null, w.steps[1].msg], ['Phoned the ward', null, true]);
  await page.waitForSelector('[data-test="walk-sheet"]');
  // Words that look like a person's name: the question is the whole sheet, on the screen, and the step runs on.
  await page.tap('[data-test="walk-later"]');
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-other"]');
  await page.waitForSelector('[data-test="walk-extra"]');
  await page.fill('#wk-xname', 'Asked Mary Jones');
  await page.tap('[data-test="walk-extra-roles"] [data-chip="xrole"]');
  await page.clock.fastForward(10 * 1000); await page.tap(main);
  await page.waitForSelector('[data-test="walk-extra"] [data-test="name-question"]');
  const q = await page.evaluate(() => { const keep = document.querySelector('[data-test="name-keep"]').getBoundingClientRect(); const change = document.querySelector('[data-test="name-change"]').getBoundingClientRect();
    const top = (r) => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.dataset.test;
    return { hit: [top(keep), top(change)], field: !!document.querySelector('#wk-xname'), state: document.querySelector('[data-test="walk"]').dataset.state }; });
  await assertPinnedOnScreen(page.locator('[data-test="name-keep"]'), 'Keep, pinned in the walk bar');
  assert.ok(await page.locator('[data-test="name-change"]').evaluate((e) => e.getBoundingClientRect().top >= 0), 'Change starts on the screen');
  assert.deepEqual(q, { hit: ['name-keep', 'name-change'], field: false, state: 'step' }, 'both answers can be seen and tapped; the step still runs');
  await page.tap('[data-test="name-change"]');
  await page.waitForSelector('#wk-xname');
  assert.equal(await page.inputValue('#wk-xname'), 'Asked Mary Jones', 'the words are still there to change');
  [w] = await walks();
  assert.equal(w.current.name, undefined, 'nothing was saved while the question was open');
  assert.deepEqual(errors, []);
  await context.close();
});
