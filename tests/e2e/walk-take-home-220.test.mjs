// ospeli/ospeli#220 (design audit 1 Dec 2026; Builder, 3 Dec 2026), in the browser on a phone.
// A first-day pharmacy assistant walks one prescription of medicines to take home from a cold open:
// handed in, screened, dispensed, final check, ready for the ward, collected. Nothing is typed, every
// line says "prescription" and never "patient", a step that starts the instant the one before ended is
// saved, and the time on the shelf before the ward collects is waiting, never hands-on.
// The clock is the page's own, moved forward by the test. Synthetic walks only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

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
const toast = (page) => page.evaluate(() => document.querySelector('#toast.show')?.textContent || '');
// The walk as laid out: every control's size, the smallest text, the main button's lines, and all the words on the screen.
const layout = (page) => page.evaluate(() => {
  const m = document.querySelector('[data-test="walk-main"]'); const r = m.getBoundingClientRect(); const cs = getComputedStyle(m);
  const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
  const range = document.createRange(); range.selectNodeContents(m);
  const lines = new Set([...range.getClientRects()].map((x) => Math.round(x.top))).size;
  const seen = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const walk = document.querySelector('[data-test="walk"]');
  return { mainLines: lines, mainFits: m.scrollWidth <= Math.ceil(r.width) + 1, mainOn: r.top >= 0 && r.bottom <= window.innerHeight, lineH, // not first screen: in the walk bar, pinned to the foot of the screen (app.css .walk-bar), so its bottom does not move with the fonts
    buttons: [...walk.querySelectorAll('button, a')].filter(seen).map((e) => { const b = e.getBoundingClientRect(); return [e.textContent.trim().slice(0, 40), Math.round(b.height), Math.round(b.width)]; }),
    minText: Math.min(...[...walk.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() && seen(e) && !e.classList.contains('sr-only')).map((e) => parseFloat(getComputedStyle(e).fontSize))),
    words: walk.innerText };
});
const TAKE_HOME = ['Handed in', 'Screened', 'Dispensed', 'Final check', 'Ready for the ward', 'Collected'];

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}, first-time user: medicines to take home from a cold open to the result, nothing typed, 15 taps or fewer, never "Not saved"`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, department: null, clock: '2026-12-03T09:00:00' });
    let taps = 0; const said = [];
    const tap = async (sel) => { await (typeof sel === 'string' ? page.locator(sel) : sel).tap(); taps += 1; const t = await toast(page); if (t) said.push(t); };
    const checkScreen = async (when) => {
      const l = await layout(page);
      assert.ok(l.buttons.every(([, h, w]) => h >= 44 && w >= 44), `${when}: every control is 44 px or more (${JSON.stringify(l.buttons.filter(([, h, w]) => h < 44 || w < 44))})`);
      assert.ok(l.minText >= 15, `${when}: text is 15 px or more (${l.minText})`);
      assert.ok(l.mainLines <= 2 && l.mainFits, `${when}: the main button's words fit in two lines or fewer (${l.mainLines})`);
      assert.ok(l.mainOn, `${when}: the main button is on the screen`);
      assert.ok(await noSideways(page) <= 0, `${when}: no sideways scroll`);
      assert.doesNotMatch(l.words, /\bpatients?\b/i, `${when}: a prescription walk never says "patient"`);
      return l;
    };
    // 1. Cold open: "Walk a visit now" beside Pharmacy.
    assert.equal(await page.locator('#dept-sheet[open]').count(), 1, 'a first open asks for the department');
    await tap('#dept-sheet [data-dept-walk="pharmacy"]');
    await page.waitForSelector('[data-test="walk-before"]');
    const beforeWords = await page.locator('[data-test="walk-before"]').innerText();
    assert.doesNotMatch(beforeWords, /\bpatients?\b/i, 'Before you walk speaks of the prescription\'s team, not of a patient');
    assert.match(beforeWords, /If care is affected, stop and tell the person in charge\./, 'the stop rule is there');
    assert.match(beforeWords, /The team here was asked, and can stop the walk at any time\./);
    // 2. What is walked: one tap on the example, nothing typed.
    await tap(page.locator('[data-test="walk-row-title"] button', { hasText: 'Medicines to take home' }));
    await shot(page, `220-before-${width}`);
    // 3. Start.
    await tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    assert.equal(await text(page, '[data-test="walk-ready-line"]'), 'Tap when the prescription is handed in.');
    assert.deepEqual(await page.locator('[data-test="walk-list-row"] .wl-what b').allTextContents(), TAKE_HOME, 'the discharge list, with a screening step');
    assert.equal(await text(page, main), 'Prescription handed in');
    await checkScreen('ready'); await shot(page, `220-ready-${width}`);
    // 4. Handed in: one tap starts the clock.
    await page.clock.fastForward(20 * 1000); await tap(main); await drawnAs(page, 'Screened starts');
    assert.equal(await text(page, '[data-test="walk-def"]'), 'Waiting: no one is working on this prescription right now.');
    // 5, 6. Screened, two minutes after it was handed in.
    await page.clock.fastForward(120 * 1000); await tap(main); await drawnAs(page, 'Screened done');
    assert.equal(await text(page, '[data-test="walk-def"]'), 'Hands-on: someone is working on this prescription.');
    await checkScreen('a step running'); await shot(page, `220-running-${width}`);
    await page.clock.fastForward(60 * 1000); await tap(main); await drawnAs(page, 'Dispensed starts');
    // 7. Dispensing starts the instant screening ends: its row is tapped 0.3 s later and the step is saved.
    await page.clock.fastForward(300);
    await tap('[data-test="walk-list-row"][data-n="3"]'); await drawnAs(page, 'Dispensed done');
    assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'step', 'a step that starts 0.3 s after the one before is a step');
    // 8. Dispensed done.
    await page.clock.fastForward(300 * 1000); await tap(main); await drawnAs(page, 'Final check starts');
    // 9, 10. Final check.
    await page.clock.fastForward(10 * 1000); await tap(main); await drawnAs(page, 'Final check done');
    await page.clock.fastForward(60 * 1000); await tap(main); await drawnAs(page, 'Ready for the ward');
    // A slip: the thumb lands on the same button again 0.3 s after it ended the step. Nothing happens, and
    // nothing is said: "Ready for the ward" is not saved by the second half of a double tap. (Not counted as a tap of the task.)
    await page.clock.fastForward(300); await page.locator(main).tap();
    await page.clock.fastForward(200);
    assert.equal((await stored(page))[0].steps.length, 4, 'the second half of a double tap saves no step');
    assert.equal(await text(page, main), 'Ready for the ward'); assert.equal(await toast(page), '', 'and no message');
    // 11. Ready for the ward, 5 s after the check: one tap.
    await page.clock.fastForward(4500); await tap(main); await drawnAs(page, 'Collected by the ward');
    await checkScreen('ready for the ward'); await shot(page, `220-after-ready-${width}`);
    assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting', 'ready is a moment: the prescription waits for the ward');
    // 12. Fifteen minutes on the shelf, then collected.
    await page.clock.fastForward(900 * 1000); await tap(main); await drawnAs(page, 'Finish walk');
    assert.match(await text(page, '[data-test="walk-all-done"]'), /^That was the last step\. Finish, then check the names\.$/);
    await page.clock.fastForward(5 * 1000);
    // 13. Finish: "Check the names".
    await tap(main); await page.waitForSelector('[data-test="walk-check"]');
    const rows = (await page.locator('[data-test="walk-check-row"]').allTextContents()).map((r) => r.replace(/\s+/g, ' '));
    assert.match(rows[4], /5\. Ready for the ward .*waited under 1 min · a moment/);
    assert.match(rows[5], /6\. Collected · Ward staff.*waited 15 min · a moment/, 'the time on the shelf is the wait before "Collected"');
    assert.doesNotMatch(rows.join(' '), /Not set|\bpatients?\b/i, 'every step has a role, and none is a patient\'s');
    assert.equal(await page.locator('[data-test="walk-check"] input').count(), 0, 'nothing to type unless a step is opened');
    await shot(page, `220-check-${width}`);
    // 14. Yes, all correct: the result.
    await tap('[data-test="walk-check-ok"]');
    await page.waitForSelector('[data-test="pm-stats"]');
    assert.ok(taps <= 15, `${taps} taps from the cold open to the result (15 or fewer)`);
    assert.deepEqual(said.filter((t) => /Not saved/.test(t)), [], 'no "Not saved" at any point');
    const m = (await maps(page))[0];
    assert.deepEqual(m.today.map((s) => s.name), TAKE_HOME);
    // Each figure on the map is what the walk above did. The browser's own time between two taps is added to the
    // page's clock, and a figure is the difference of two whole seconds, so one may read up to 2 s more, never less.
    // The exact figures, from stored taps on a clock moved by hand, are in tests/unit/walk-take-home-220.test.mjs.
    const planned = [[0, 0], [120, 60], [0, 300], [10, 60], [5, 0], [900, 0]];
    m.today.forEach((st, i) => { const dw = st.waitSec - planned[i][0]; const dh = st.workSec - planned[i][1]; assert.ok(dw >= 0 && dw <= 2 && dh >= 0 && dh <= 2, `step ${i + 1}, ${st.name}: waited ${st.waitSec} s, hands-on ${st.workSec} s (walked: ${planned[i]})`); });
    assert.equal(m.today[0].workSec, 0, '"Handed in" is a moment');
    assert.equal(m.today[4].workSec + m.today[5].workSec, 0, 'ready and collected are moments: the 15 minutes on the shelf are waiting, never hands-on');
    assert.ok(m.today.every((s) => s.role && s.role !== 'Not set'));
    assert.equal(await page.locator('[data-test="result-name-step"], [data-test="name-step"]').count(), 0, 'the result asks for no step to be named');
    // The result keeps the walk's own word (Domain and Adoption leads, 3 Dec 2026): never "patient" on a prescription walk.
    assert.equal((await page.textContent('[data-test="result-panel"] [data-test="walk-again"]')).trim(), 'Walk the next prescription');
    assert.doesNotMatch(await page.innerText('#main, main'), /next patient/i, 'no "next patient" on a prescription result');
    assert.ok(await noSideways(page) <= 0, 'the result: no sideways scroll');
    await shot(page, `220-result-${width}`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360x640: a step of one\'s own sits after the step it followed, and "Check the names" takes a typed name but never a person\'s', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, path: '#/process/walk', touch: true, department: 'pharmacy', clock: '2026-12-03T10:00:00' });
  await page.waitForSelector('[data-test="walk-before"]');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  await page.clock.fastForward(5000); await page.tap(main); await drawnAs(page, 'Entered starts');
  await page.clock.fastForward(30000); await page.tap(main); await drawnAs(page, 'Entered done');
  await page.clock.fastForward(60000); await page.tap(main); await drawnAs(page, 'Picked starts');
  // A step that is not on the list, straight after "Entered": timed, and left without a name.
  await page.clock.fastForward(20000); await page.tap('[data-test="walk-other"]');
  await page.waitForSelector('[data-test="walk"][data-state="step"]');
  await page.clock.fastForward(45000); await page.tap(main);
  await page.waitForSelector('[data-test="walk-sheet"]');
  await page.clock.fastForward(10000); await page.tap('[data-test="walk-list-row"][data-n="3"]'); await drawnAs(page, 'Picked done');
  await page.clock.fastForward(90000); await page.tap(main); await drawnAs(page, 'Labelled starts');
  // The order on the page is the order it happened in: Handed in, Entered, the person's own step, Picked.
  const order = await page.locator('[data-test="walk-list"] .walk-rows > li').evaluateAll((li) => li.map((x) => x.querySelector('.wl-what b')?.textContent.trim()).filter(Boolean));
  assert.deepEqual(order.slice(0, 4), ['Handed in', 'Entered', 'Step 3, no name yet', 'Picked'], `the person's own step follows "Entered", not the foot of the list (${order.join(' · ')})`);
  assert.equal(await page.getAttribute('[data-test="walk-list-own"]', 'data-after'), '2');
  // Finish: at "Check the names" the step called "Picked" is given the pharmacy's own word.
  await page.clock.fastForward(5000);
  await page.tap('[data-test="walk-finish"]'); await page.waitForSelector('[data-test="walk-check"]');
  const picked = page.locator('[data-test="walk-check-row"]', { hasText: 'Picked' });
  await picked.locator('[data-test="walk-check-change"]').tap();
  await page.waitForSelector('[data-test="walk-check-own"]');
  assert.equal(await text(page, '[data-test="walk-check-own"] label'), 'Other step name');
  const f = await page.evaluate(() => { const i = document.querySelector('#wc-own-name').getBoundingClientRect(); const b = document.querySelector('[data-test="walk-check-own-save"]').getBoundingClientRect(); return { ih: i.height, bh: b.height, bw: b.width, fs: parseFloat(getComputedStyle(document.querySelector('#wc-own-name')).fontSize), right: Math.max(i.right, b.right), vw: window.innerWidth }; });
  assert.ok(f.ih >= 44 && f.bh >= 44 && f.bw >= 44, `the field and its button are 44 px or more (${JSON.stringify(f)})`);
  assert.ok(f.fs >= 16, 'typed words are 16 px or more, so the phone does not zoom'); assert.ok(f.right <= f.vw, 'the field and its button fit the screen');
  assert.ok(await noSideways(page) <= 0, 'no sideways scroll with the field open');
  const clear = await page.evaluate(() => document.querySelector('[data-test="walk-check-own-save"]').getBoundingClientRect().bottom <= document.querySelector('[data-test="walk-bar"]').getBoundingClientRect().top);
  assert.ok(clear, 'the field and its button are clear of the pinned bar as soon as the step is opened');
  await shot(page, '220-check-typed-360');
  // A person's name is refused, in the row, and nothing changes.
  await page.fill('#wc-own-name', 'Dr Patel'); await page.tap('[data-test="walk-check-own-save"]');
  await page.waitForSelector('[data-test="walk-check-own-error"]');
  assert.match(await text(page, '[data-test="walk-check-own-error"]'), /That looks like a person's name\. Say what happened/);
  assert.ok((await stored(page))[0].steps.some((s) => s.name === 'Picked'), 'a refused name changes nothing');
  await page.fill('#wc-own-name', 'Dispensed'); await page.tap('[data-test="walk-check-own-save"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-check-own"]'));
  const w = (await stored(page))[0]; const step = w.steps.find((s) => s.name === 'Dispensed');
  assert.ok(step && step.typed === true, 'the name is the person\'s own, and kept as typed');
  assert.equal(Math.round((Date.parse(step.endAt) - Date.parse(step.startAt)) / 1000), 90, 'no time changed');
  assert.ok(!w.steps.some((s) => s.name === 'Picked'), '"Picked" became "Dispensed"');
  assert.match((await page.locator('[data-test="walk-check-row"]').allTextContents()).join(' '), /Dispensed/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('390x844: a repeat walk of a prescription says "prescription" before and during the walk, whatever department the phone shows', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process/walk', touch: true, department: 'pharmacy', clock: '2026-12-03T11:00:00' });
  await page.waitForSelector('[data-test="walk-before"]');
  await page.locator('[data-test="walk-row-title"] button', { hasText: 'Medicines to take home' }).tap();
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  for (const [wait, word] of [[5, 'Screened starts'], [30, 'Screened done'], [60, 'Dispensed starts'], [10, 'Dispensed done'], [120, 'Final check starts'], [10, 'Final check done'], [40, 'Ready for the ward'], [5, 'Collected by the ward'], [300, 'Finish walk']]) {
    await page.clock.fastForward(wait * 1000); await page.tap(main); await drawnAs(page, word);
  }
  await page.clock.fastForward(3000); await page.tap(main); await page.waitForSelector('[data-test="walk-check"]');
  await page.tap('[data-test="walk-check-ok"]'); await page.waitForSelector('[data-test="pm-stats"]');
  const mapId = (await maps(page))[0].id;
  // The phone is on another department when the map is walked again.
  const { chooseDepartment } = await import('./helpers.mjs');
  await chooseDepartment(page, 'outpatients');
  await page.evaluate((id) => { location.hash = `#/process/walk/${id}`; }, mapId);
  await page.waitForSelector('[data-test="walk-before-again"]');
  const b = await page.locator('[data-test="walk-before"]').innerText();
  assert.doesNotMatch(b, /\bpatients?\b/i, 'Before you walk, for a repeat walk of a prescription');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  assert.equal(await text(page, '[data-test="walk-ready-line"]'), 'Tap when the prescription is handed in.', 'not "Tap when the patient arrives."');
  assert.equal(await text(page, main), 'Prescription handed in');
  assert.doesNotMatch(await page.locator('[data-test="walk"]').innerText(), /\bpatients?\b/i);
  assert.equal((await stored(page)).at(-1).department, 'pharmacy');
  assert.deepEqual(errors, []);
  await context.close();
});
