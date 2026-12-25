// Walk-first week, Builder night 1 (ospeli/ospeli docs/briefs/2026-11-22-walk-first.md), in the
// browser at 360 and 390 px. The acceptance lines that belong to the walk screen:
//   - the main button is on the screen in every state of a walk (checked after every tap);
//   - once the department is set, the first walk of a 6-step imaging visit needs at most 15 taps
//     from the before-you-walk screen and nothing typed;
//   - a walk that had an interruption is walked again and every tap is filed under its own step.
// The clock is the page's own, moved forward by the test.
// Since the one-screen result (crew night 3) a walked map opens on its Result tab; the step list
// and the guide are read on the Edit map tab (a tap after the walk, so not in the walk's count).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, openMore, assertPinnedOnScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const state = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk"]')?.dataset.state === w, want);
const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
// Where the main button, the clock and Pause are, and whether the page's dock is showing.
const look = (page) => page.evaluate(() => {
  const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, h: b.height, w: b.width }; };
  const main = document.querySelector('[data-test="walk-main"]');
  const mid = main.getBoundingClientRect();
  return { main: r('[data-test="walk-main"]'), timer: r('[data-test="walk-timer"]'), pause: r('[data-test="walk-pause"]'), mainText: main.textContent,
    // The element a finger would hit at the middle of the main button is the button itself: nothing lies over it.
    onTop: main.contains(document.elementFromPoint(mid.left + mid.width / 2, mid.top + mid.height / 2)),
    dock: getComputedStyle(document.querySelector('.dock')).display, vh: window.innerHeight, vw: window.innerWidth,
    targets: [...document.querySelectorAll('[data-test="walk-bar"] button')].map((e) => Math.round(e.getBoundingClientRect().height)) };
});
// The acceptance line: the main button (and the clock) are on the screen, whole, with nothing over them.
async function mainOnScreen(page, when) {
  const l = await look(page);
  await assertPinnedOnScreen(page.locator('[data-test="walk-main"]'), `${when}: the main button, pinned in the walk bar`);
  assert.ok(l.onTop, `${when}: nothing lies over the main button`);
  assert.ok(l.main.h >= 72, `${when}: the main button is ${l.main.h} px high`);
  assert.ok(l.timer.top >= 0 && l.timer.bottom <= l.main.top, `${when}: the clock is on the screen, above the button`);
  assert.equal(l.dock, 'none', `${when}: the dock is hidden during a walk`);
  assert.ok(l.targets.every((h) => h >= 44), `${when}: tap targets ${l.targets}`);
  return l;
}
const IMAGING = [['Arrived', 'Patient'], ['Registered', 'Reception'], ['Safety questions', 'Imaging staff'], ['Changed into gown', 'Patient'], ['Cannula or prep', 'Radiology nurse'], ['Scan', 'Imaging staff']];

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} px, imaging: a first walk of six steps in 14 taps from the before-you-walk screen, nothing typed, the main button on the screen after every tap`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, department: 'imaging', clock: '2026-11-19T09:00:00' });
    let taps = 0;
    const tap = async (sel) => { await page.locator(sel).first().tap(); taps += 1; };
    // From Now, Walk is one tap (the dock); the count of the walk itself starts on the screen it opens.
    await page.locator('.dock [data-dock="walk"]').tap();
    await page.waitForSelector('[data-test="walk-before"]');
    // The examples are the department's own; the box can be left empty.
    assert.deepEqual(await page.locator('[data-chip="title"]').allTextContents(), ['Outpatient CT', 'Outpatient MRI', 'Walk-in X-ray', 'Inpatient ultrasound']);
    const okBox = await page.locator('[data-test="walk-before-ok"]').boundingBox();
    // Too tight for 30 px to spare (ospeli/ospeli#231, reported on #155): kept at its old margin, listed in tests/unit/first-screen-spare-231.test.mjs.
    assert.ok(okBox.y + okBox.height <= height, `the start button is on the first screen (${okBox.y + okBox.height} of ${height})`);
    await tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"]');
    await mainOnScreen(page, 'walk started');
    // The tap-through walk sheet (27 Nov 2026): the step offered next is no longer pre-chosen in a naming
    // sheet (#170: that offer goes). It is named on the main button and highlighted as a row; the tap
    // starts it by that name, and the record says the name and role are the list's, not confirmed.
    const rowInSight = (n) => page.evaluate((k) => {
      const r = document.querySelector(`[data-test="walk-list-row"][data-n="${k}"]`)?.getBoundingClientRect(); const bar = document.querySelector('[data-test="walk-bar"]').getBoundingClientRect();
      const head = document.querySelector('.topbar')?.getBoundingClientRect();
      return r ? { top: r.top, bottom: r.bottom, barTop: bar.top, headBottom: head && /fixed|sticky/.test(getComputedStyle(document.querySelector('.topbar')).position) ? head.bottom : 0 } : null;
    }, n);
    for (const [i, [name, role]] of IMAGING.entries()) {
      // The offer is on the main button and its row; nothing is saved until the tap.
      // "Arrived" is a one-tap moment since 2 Dec 2026 (#199 point 1): the button says "Patient arrived", and its
      // one tap saves it and starts the clock (the screen never shows a running step for it).
      assert.equal(await page.textContent('[data-test="walk-main"]'), i === 0 ? 'Patient arrived' : `${name} starts`);
      assert.equal(await page.getAttribute(`[data-test="walk-list-row"][data-n="${i + 1}"]`, 'data-state'), 'next');
      assert.equal((await stored(page))[0].steps.length, i, 'an offer is not saved until the tap');
      assert.equal((await stored(page))[0].current, null);
      await page.clock.fastForward(60 * 1000);
      let l;
      if (i === 0) {
        await tap('[data-test="walk-main"]');
        await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="1"]')?.dataset.state === 'timed');
        assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting', 'a moment is one tap: no step runs');
        l = await mainOnScreen(page, 'arrived');
      } else {
        await tap('[data-test="walk-main"]'); await state(page, 'step');
        l = await mainOnScreen(page, `step ${i + 1} running`);
        assert.equal(l.mainText, `${name} done`);
        assert.equal(await page.getAttribute(`[data-test="walk-list-row"][data-n="${i + 1}"]`, 'data-state'), 'running');
        await page.clock.fastForward(120 * 1000);
        await tap('[data-test="walk-main"]'); await state(page, 'waiting');
        l = await mainOnScreen(page, `step ${i + 1} done`);
      }
      // No naming sheet: the step was saved by that tap with the list's words, and one line says so and whose words they are.
      assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 0);
      assert.match(await page.textContent('[data-test="walk-flash"]'), new RegExp(`^${name} saved · from the listChange$`));
      const st = (await stored(page))[0].steps[i];
      assert.deepEqual([st.name, st.role, st.nameFrom, st.roleFrom], [name, role, 'list', 'list']);
      // The row that comes next is whole and in sight above the bar after every tap.
      const r = await rowInSight(i + 2);
      assert.equal(await page.getAttribute(`[data-test="walk-list-row"][data-n="${i + 2}"]`, 'data-state'), 'next');
      assert.ok(r.top >= r.headBottom && r.bottom <= r.barTop, `after step ${i + 1} the next row is in sight (${Math.round(r.top)} to ${Math.round(r.bottom)}; top bar ${Math.round(r.headBottom)}, walk bar ${Math.round(r.barTop)})`);
      assert.equal(await page.locator('[data-chip][aria-pressed="true"]').count(), 0, 'nothing is offered already chosen');
      assert.ok(await noSideways(page) <= 0);
    }
    // Finish is on the screen beside Pause and Undo, with nothing to scroll, and keeps what is chosen for the last step.
    const fin = await page.locator('[data-test="walk-finish"]').boundingBox();
    assert.equal(await page.locator('[data-test="walk-finish"]').count(), 1);
    await assertPinnedOnScreen(page.locator('[data-test="walk-finish"]'), 'Finish walk, pinned in the walk bar');
    assert.ok(fin.height >= 44, `Finish walk is a 44 px target (${fin.height})`);
    await tap('[data-test="walk-finish"]');
    // Since 28 Nov a first walk that kept the list's names finishes on "Check the names" (#170 point 3):
    // the walk's main button gives way to that screen's answers, which must all be on the screen.
    // "Finish, check later" is the one-tap finish that changes nothing, as "Yes, finish" was.
    await page.waitForSelector('[data-test="walk-check"]');
    for (const sel of ['walk-check-ok', 'walk-check-back', 'walk-check-later']) {
      const b = await page.locator(`[data-test="${sel}"]`).boundingBox();
      await assertPinnedOnScreen(page.locator(`[data-test="${sel}"]`), `${sel}, pinned in the walk bar`);
      assert.ok(b.height >= 44, `${sel} is a 44 px target (${b.height})`);
    }
    await tap('[data-test="walk-check-later"]');
    await page.waitForSelector('[data-test="pm-stats"]');
    assert.equal(taps, 14, 'start 1, "Patient arrived" 1, five steps of 2 taps, finish 2');
    const w = (await stored(page))[0];
    assert.deepEqual(w.steps.map((s) => [s.name, s.role]), IMAGING);
    assert.deepEqual(w.steps.map((s) => `${s.nameFrom}/${s.roleFrom}`), IMAGING.map(() => 'list/list'), 'every name and role is marked as the list\'s, not confirmed');
    assert.equal(w.department, 'imaging');
    await page.tap('[data-test="tab-edit"]');
    await page.waitForSelector('[data-test="tab-edit"][aria-selected="true"]');
    assert.equal(await page.locator('[data-test="step-list"] li').count(), 6);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.walkFull), undefined, 'the dock is back after the walk');
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.dock')).display), 'none');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360 px: Pause never moves, Undo has its own place, More options and a typed name keep the main button on the screen, and the way out leaves the walk running', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, path: '#/process/walk', touch: true, department: 'imaging', clock: '2026-11-19T09:00:00' });
  await page.waitForSelector('[data-test="walk-before"]');
  // What is being walked: one tap on an example, and it is the walk's title.
  await page.locator('[data-chip="title"]:text-is("Outpatient CT")').tap();
  assert.equal(await page.inputValue('#wk-title'), 'Outpatient CT');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  assert.equal((await stored(page))[0].title, 'Outpatient CT');
  assert.match(await page.textContent('[data-test="walk-sub"]'), /^Outpatient CT · step by step$/);
  const places = [];
  const note = async (when) => { const l = await mainOnScreen(page, when); if (l.pause) places.push([when, Math.round(l.pause.left), Math.round(l.pause.w)]); return l; };
  await note('waiting, no undo');
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 0);
  // "Arrived" is a one-tap moment since 2 Dec 2026 (#199 point 1): the clock starts there, so the patient arrives
  // first and is step 1 of the walk; the steps below are one later than they were.
  assert.equal(await page.textContent('[data-test="walk-main"]'), 'Patient arrived');
  await page.tap('[data-test="walk-main"]');
  await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="1"]')?.dataset.state === 'timed');
  await page.clock.fastForward(30 * 1000);
  // A step that is not on the list: its button is in the bar, in sight, and the step is named after it ends.
  { const o = await page.locator('[data-test="walk-other"]').boundingBox(); await assertPinnedOnScreen(page.locator('[data-test="walk-other"]'), '"+ Another step", pinned in the walk bar'); assert.ok(o.height >= 44, `"+ Another step" is a 44 px target (${o.height})`); }
  await page.tap('[data-test="walk-other"]'); await state(page, 'step');
  assert.equal(await page.textContent('[data-test="walk-main"]'), 'Step done');
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 1);
  await note('step, undo offered');
  await page.clock.runFor(11000);
  // 25 Dec 2026, 30 reviews: Undo stays until the next tap.
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 1);
  await note('step, undo still offered');
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-main"]'); await page.waitForSelector('[data-test="walk-sheet"]');
  await note('naming, undo offered');
  // Nothing is offered already chosen for a step the person said is not on the list (#170).
  assert.equal(await page.locator('[data-chip][aria-pressed="true"]').count(), 0);
  assert.equal(await page.textContent('[data-test="walk-sheet-hint"]'), 'Name this step. The clock keeps running.');
  // Typing is behind "More options". With it open the sheet scrolls inside itself; the button stays.
  await openMore(page);
  await note('more options open');
  await page.fill('#wk-name', 'Sent to the other desk');
  await page.locator('[data-chip="role"]:text-is("Reception")').tap();
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  assert.deepEqual((await stored(page))[0].steps.map((s) => [s.name, s.role]), [['Arrived', 'Patient'], ['Sent to the other desk', 'Reception']]);
  assert.equal((await stored(page))[0].steps[1].nameFrom, 'typed');
  // The next step, again not from the list: a name typed once is offered straight away, first in the row, then the
  // list's words from the step it offers next. (Before the tap-through sheet the list's first step came first, already chosen;
  // nothing is pre-chosen now.) With "Arrived" tapped first (one-tap moment, #199 point 1) the list offers "Registered"
  // next, so its words start there (they started at "Arrived" while nothing on the list had been tapped).
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-other"]'); await state(page, 'step');
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-main"]'); await page.waitForSelector('[data-test="walk-sheet"]');
  assert.deepEqual((await page.locator('[data-test="walk-row-name"] [data-chip]').allTextContents()).slice(0, 3), ['Sent to the other desk', 'Registered', 'Safety questions']);
  assert.equal(await page.locator('[data-chip][aria-pressed="true"]').count(), 0);
  // One tap on a step word brings its usual role, and the main button saves both: the name as chosen, the role as the list's.
  await page.locator('[data-chip="name"]:text-is("Registered")').tap();
  assert.deepEqual(await page.locator('[data-chip][aria-pressed="true"]').allTextContents(), ['Registered', 'Reception']);
  assert.equal((await stored(page))[0].steps[2].name, null);
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-main"]'); await state(page, 'step');
  assert.deepEqual((await stored(page))[0].steps.map((s) => [s.name, s.role]), [['Arrived', 'Patient'], ['Sent to the other desk', 'Reception'], ['Registered', 'Reception']]);
  assert.deepEqual([(await stored(page))[0].steps[2].nameFrom, (await stored(page))[0].steps[2].roleFrom], ['chosen', 'list']);
  // "Change" on the line that says what was saved opens the sheet again for that step, while the next one runs.
  await page.tap('[data-test="walk-flash-change"]'); await page.waitForSelector('[data-test="walk-sheet"]');
  await note('changing a saved name during a step');
  await page.locator('[data-chip="role"]:text-is("Imaging staff")').tap();
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  assert.deepEqual((await stored(page))[0].steps[2].role, 'Imaging staff');
  assert.equal((await stored(page))[0].steps[2].roleFrom, 'chosen', 'a role the person tapped is theirs');
  // Pause: the same place holds nothing while paused, and Pause is where it was when back.
  await page.tap('[data-test="walk-pause"]'); await state(page, 'paused');
  await mainOnScreen(page, 'paused');
  await page.tap('[data-test="walk-main"]'); await state(page, 'step');
  await note('back from a pause');
  assert.equal(new Set(places.map((p) => `${p[1]}/${p[2]}`)).size, 1, `Pause is in one place in every state: ${JSON.stringify(places)}`);
  // Rename, then leave: the walk keeps running, the dock is back, and Walk returns to it.
  await page.tap('[data-test="walk-rename"]');
  await page.fill('#wk-rename', 'Outpatient CT with contrast');
  await page.tap('[data-test="walk-rename-save"]');
  await page.waitForFunction(() => /Outpatient CT with contrast/.test(document.querySelector('[data-test="walk-sub"]')?.textContent || ''));
  // The way out (#201 item 3, Adoption lead 4 Dec; was "Hide walk (keeps timing)", full width at the top of the page):
  // "‹ All pages" in the pinned bar's top row, so it is in the thumb's reach wherever the person has scrolled
  // (here, down to rename the walk). It opens Journey, with the walk still timing.
  const leave = await page.locator('[data-test="walk-leave"]').boundingBox();
  const vh = page.viewportSize().height;
  assert.ok(leave.height >= 44 && leave.width >= 88 && leave.y >= vh / 2, `the way out is a full-size target in the bottom half (${leave.width} by ${leave.height} at ${leave.y})`);
  await assertPinnedOnScreen(page.locator('[data-test="walk-leave"]'), 'the way out, in the pinned bar');
  // #187 item 2 (26 Nov): a plain bordered button with words that say where it goes, not a heading with a chevron.
  assert.equal((await page.textContent('[data-test="walk-leave"]')).replace(/\s+/g, ' ').trim(), '‹ All pages');
  assert.notEqual(await page.locator('[data-test="walk-leave"]').evaluate((e) => getComputedStyle(e).borderTopStyle), 'none');
  assert.equal(await page.locator('[data-test="walk"] a, [data-test="walk"] button').filter({ hasText: 'Hide walk' }).count(), 0, 'one way out, not two');
  await page.tap('[data-test="walk-leave"]');
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/journey' && !document.documentElement.dataset.walkFull);
  assert.match((await page.textContent('#toast')).replace(/\s+/g, ' '), /Walk still timing\. Tap Running to come back\./);
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.dock')).display), 'none');
  const kept = (await stored(page))[0];
  assert.deepEqual([kept.status, kept.title, !!kept.current], ['walking', 'Outpatient CT with contrast', true], 'the walk is still running, with its step');
  await page.locator('.dock [data-dock="walk"]').tap();
  await state(page, 'step');
  await mainOnScreen(page, 'back on the walk');
  assert.deepEqual(errors, []);
  await context.close();
});

test('390 px: after "Step held up" the main button carries the same step on by default; it is one step on the map, and the walk is walked again with every tap under its own step', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process/walk', touch: true, department: 'imaging', clock: '2026-11-19T09:00:00' });
  await page.waitForSelector('[data-test="walk-before"]');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  // Walk 1: six steps of 60 s waiting and 120 s hands-on; step 4 stops after 120 s, stands still 300 s, then takes 180 s more.
  // "Arrived" is a one-tap moment since 2 Dec 2026 (#199 point 1): one tap 60 s after the start, which starts the
  // clock, with no hands-on time; the 60 s before it is in no figure.
  for (let i = 0; i < 6; i++) {
    await page.clock.fastForward(60 * 1000);
    if (i === 0) {
      assert.equal(await page.textContent('[data-test="walk-main"]'), 'Patient arrived');
      await page.tap('[data-test="walk-main"]');
      await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="1"]')?.dataset.state === 'timed');
      assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting');
      continue;
    }
    await page.tap('[data-test="walk-main"]'); await state(page, 'step');
    await page.clock.fastForward(120 * 1000);
    if (i === 3) {
      await page.tap('[data-test="walk-stopped"]'); await state(page, 'waiting');
      await page.waitForSelector('[data-test="walk-resume"]');
      // The default is the same step: the big button says so, and "No, new step" is beside it.
      // The step is said by its name, not its number (#198 point 2, 29 Nov 2026).
      assert.equal(await page.textContent('[data-test="walk-resume"]'), '“Changed into gown” was held up. Same step again?');
      // The interrupted step is named on the button. It was named when it started (the tap-through sheet), so no
      // sheet asks for its name and nothing is offered: the record already holds it, marked as the list's.
      assert.equal(await page.textContent('[data-test="walk-main"]'), 'Changed into gown carries on');
      assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 0);
      { const st = (await stored(page))[0].steps[3]; assert.deepEqual([st.name, st.nameFrom, st.interrupted], ['Changed into gown', 'list', true]); }
      assert.equal(await page.textContent('[data-test="walk-new-step"]'), 'No, new step');
      await mainOnScreen(page, 'interrupted');
      await page.clock.fastForward(300 * 1000);
      await page.tap('[data-test="walk-main"]'); await state(page, 'step');
      const mid = (await stored(page))[0];
      assert.equal(mid.steps.length, 3, 'the interrupted step is running again, not saved as a step of its own');
      assert.equal(mid.current.name, 'Changed into gown', 'what was chosen when it stopped is kept');
      // Undo takes the coming back away again, and the choice is offered as before.
      await page.tap('[data-test="walk-undo"]'); await state(page, 'waiting');
      assert.equal(await page.textContent('[data-test="walk-main"]'), 'Changed into gown carries on');
      await page.tap('[data-test="walk-main"]'); await state(page, 'step');
      await page.clock.fastForward(180 * 1000);
    }
    await page.tap('[data-test="walk-main"]'); await state(page, 'waiting');
  }
  await page.tap('[data-test="walk-finish"]');
  await page.tap('[data-test="walk-check-later"]');
  await page.waitForSelector('[data-test="pm-stats"]');
  const one = (await stored(page))[0];
  assert.deepEqual(one.steps.map((s) => s.name), IMAGING.map((s) => s[0]), 'six steps, each once');
  const m = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps')).maps[0]);
  assert.equal(m.today.length, 6);
  // Hands-on 120 + 180 s. Waiting 60 s before it and 300 s stood still (the undo and the second coming back
  // are real taps, so up to 3 s more of standing still). The two parts of the waiting always add up.
  const scan = m.today[3];
  assert.equal(scan.workSec, 300); assert.equal(scan.interruptions, 1);
  assert.ok(scan.interruptedWaitSec >= 300 && scan.interruptedWaitSec <= 303, `stood still ${scan.interruptedWaitSec} s`);
  assert.equal(scan.waitSec, 60 + scan.interruptedWaitSec);
  // Start to finish runs from "Patient arrived" (the clock starts there, #199 point 1): the five timed steps and the
  // time the fourth stood still and went on: 5 x 180 + 300 + 180 s = 23 min (was 6 x 180 + 300 + 180 s = 26 min while
  // "Arrived" was a timed step). The undo and the second coming back are real taps, so a second or two more.
  assert.match(await page.textContent('[data-test="pm-stats"]'), /23 min( [1-3] s)?\s*start to finish on this walk/);
  // The guide counts the interruption and says where the longest wait was (on the Edit map tab).
  await page.tap('[data-test="tab-edit"]');
  await page.waitForSelector('[data-test="tab-edit"][aria-selected="true"]');
  const guide = await page.textContent('[data-test="guide"]');
  // Every step waited 1 min before it. The 5 min the fourth stood still is not a wait before a step
  // (#180 point 2, 28 Nov): it is not named as the longest wait, and has its own line below.
  // (real taps can add a second or two to one wait, so it is one step's or a tie).
  assert.match(guide, /Longest wait on this walk(, tied)?: 1 min( [1-3] s)?( each,)? before “/);
  assert.doesNotMatch(guide, /Longest wait on this walk: 6 min|at “Changed into gown”/);
  assert.match(guide, /1 interruption on this walk: 5 min( [1-3] s)? stood still/);

  // Walk 2 of the same map: the button names each list step, and each tap is filed under it.
  // "Walk the next patient" is on the Result tab.
  await page.tap('[data-test="tab-result"]');
  await page.waitForSelector('[data-test="result-panel"]');
  await page.tap('[data-test="walk-again"]');
  await page.waitForSelector('[data-test="walk-before"]');
  assert.equal(await page.locator('#wk-title').count(), 0, 'a repeat walk carries its map\'s title: nothing to name');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  for (let i = 0; i < 6; i++) {
    // "Arrived" is a one-tap moment since 2 Dec 2026 (#199 point 1): one tap, filed under it, with no length.
    if (i === 0) {
      assert.equal(await page.textContent('[data-test="walk-main"]'), 'Patient arrived');
      await page.clock.fastForward(60 * 1000);
      await page.tap('[data-test="walk-main"]');
      await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Registered starts');
      assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting');
      await mainOnScreen(page, 'walk 2, arrived');
      continue;
    }
    assert.equal(await page.textContent('[data-test="walk-main"]'), `${IMAGING[i][0]} starts`);
    await page.clock.fastForward(60 * 1000);
    await page.tap('[data-test="walk-main"]'); await state(page, 'step');
    assert.equal(await page.textContent('[data-test="walk-main"]'), `${IMAGING[i][0]} done`);
    await mainOnScreen(page, `walk 2, step ${i + 1}`);
    await page.clock.fastForward(10 * (i + 1) * 1000);
    await page.tap('[data-test="walk-main"]'); await state(page, 'waiting');
    await mainOnScreen(page, `walk 2, step ${i + 1} done`);
  }
  // The list is used up, so the main button is "Finish walk" (2 Dec 2026, #199: also when the last list step was a timed step).
  assert.equal(await page.textContent('[data-test="walk-main"]'), 'Finish walk', 'the list is used up');
  await page.tap('[data-test="walk-main"]');
  await page.tap('[data-test="walk-finish-yes"]');
  await page.waitForSelector('[data-test="pm-stats"]');
  const two = (await stored(page))[1];
  assert.deepEqual(two.steps.map((s) => [s.name, s.planIndex, Math.round((Date.parse(s.endAt) - Date.parse(s.startAt)) / 1000)]), IMAGING.map((s, i) => [s[0], i, i === 0 ? 0 : 10 * (i + 1)]));
  assert.deepEqual(errors, []);
  await context.close();
});

test('390 px: "No, new step" after an interruption starts a new step, and a name that looks like a person is refused for a walk and for a step without losing a tap', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process/walk', touch: true, department: 'outpatients', clock: '2026-11-19T09:00:00' });
  await page.waitForSelector('[data-test="walk-before"]');
  // Outpatients has its own examples and words.
  assert.deepEqual(await page.locator('[data-chip="title"]').allTextContents(), ['Morning clinic visit', 'Follow-up visit']);
  await page.fill('#wk-title', 'Mr J. Smith');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk-error"]');
  assert.match(await page.textContent('[data-test="walk-error"]'), /person's name or a personal detail/);
  assert.equal((await stored(page)).length, 0, 'no walk was started with it');
  await page.fill('#wk-title', 'Follow-up visit');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  // Outpatients begins with a one-tap moment since 1 Dec 2026 (ospeli/ospeli#199 point 1): "Patient arrived" starts the
  // clock and is step 1 of the walk, so the steps below are one later than they were.
  assert.equal(await page.textContent('[data-test="walk-main"]'), 'Patient arrived');
  await page.tap('[data-test="walk-main"]');
  await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="1"]')?.dataset.state === 'timed');
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-main"]'); await state(page, 'step');
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-stopped"]'); await state(page, 'waiting');
  // The interrupted step was named as it started (the list's first timed step, kept as the list's); no sheet offers a name.
  assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 0);
  { const st = (await stored(page))[0].steps[1]; assert.deepEqual([st.name, st.role, st.nameFrom], ['Checked in at reception', 'Reception', 'list']); }
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-new-step"]'); await state(page, 'step');
  let w = (await stored(page))[0];
  assert.deepEqual([w.steps.length, w.steps[1].interrupted, w.steps[1].name, !!w.current, w.current.gaps], [2, true, 'Checked in at reception', true, undefined]);
  assert.equal(w.current.name, 'Seen by a nurse', 'the new step is the one the list offers next');
  // A typed name that names a person: the tap that starts the next step is still stamped, and the sheet says why.
  // Typing belongs to a step that is not on the list, so the new step ends and such a step is timed first.
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-main"]'); await state(page, 'waiting');
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-other"]'); await state(page, 'step');
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-main"]'); await page.waitForSelector('[data-test="walk-sheet"]');
  await openMore(page);
  await page.fill('#wk-name', 'Seen by Dr Sarah Jones');
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-main"]'); await state(page, 'step');
  await page.waitForSelector('[data-test="walk-error"]');
  await mainOnScreen(page, 'a refused name, the next step running');
  w = (await stored(page))[0];
  assert.deepEqual([w.steps.length, w.steps[3].name, !!w.current], [4, null, true], 'the step started; the refused words were not saved');
  assert.equal(await page.inputValue('#wk-name'), 'Seen by Dr Sarah Jones', 'what was typed is still there to change');
  assert.deepEqual(errors.filter((e) => !/invalid-input|400/.test(e)), []);
  await context.close();
});

test('the phone is asked to keep the data when a walk starts; one honest line shows only when it says no', async () => {
  for (const answer of [false, true]) {
    const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, department: 'imaging' });
    await context.addInitScript((a) => {
      window.__persistAsked = 0; let kept = false;
      Object.defineProperty(navigator, 'storage', { configurable: true, value: { persist: async () => { window.__persistAsked += 1; kept = a; return a; }, persisted: async () => kept, estimate: async () => ({ usage: 0, quota: 1e9 }) } });
    }, answer);
    await page.goto(`${env.appUrl}#/process/walk`);
    await page.reload();
    await page.waitForSelector('[data-test="walk-before"]');
    // The app asks once when it opens (issue #87); the walk asks again at the moment it matters.
    const atOpen = await page.evaluate(() => window.__persistAsked);
    assert.ok(atOpen <= 1, `asked ${atOpen} times at opening`);
    await page.tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"]');
    assert.equal(await page.evaluate(() => window.__persistAsked), atOpen + 1, 'asked once more when the walk starts');
    if (answer) assert.equal(await page.locator('[data-test="walk-keep"]').count(), 0);
    else {
      assert.equal(await page.textContent('[data-test="walk-keep"]'), 'This phone may clear saved walks. Finish, then print or save the map today.');
      await mainOnScreen(page, 'the line about keeping data');
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
});
