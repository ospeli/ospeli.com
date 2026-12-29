// ospeli/ospeli#199 point 1 outside the emergency department (Builder, 1 Dec 2026): outpatients, the
// pharmacy and the laboratory begin with a one-tap moment that starts the clock, in their own words.
//   - First-time user at 360 by 640, outpatients: "Patient arrived" to the result within a fixed
//     number of taps, nothing typed, no naming sheet, every control 44 px or more, no sideways scroll,
//     and the time before the first tap is in no figure.
//   - The pharmacy follows a prescription and the laboratory a sample: the ready line, the first
//     button and the question about a wait say so, never "patient".
// The clock is the page's own, moved forward by the test. Synthetic walks only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, pinnedOnScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const row = (n) => `[data-test="walk-list-row"][data-n="${n}"]`;
const main = '[data-test="walk-main"]';
const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png` }); };
const bar = async (page) => ({ ...await page.evaluate(() => {
  const b = document.querySelector('[data-test="walk-bar"]'); const m = document.querySelector('[data-test="walk-main"]').getBoundingClientRect();
  const a = document.activeElement;
  const small = [...b.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() && e.getClientRects().length).map((e) => parseFloat(getComputedStyle(e).fontSize));
  return { buttons: [...b.querySelectorAll('button, a')].map((e) => [e.textContent.trim(), Math.round(e.getBoundingClientRect().height)]),
    mainFits: document.querySelector('[data-test="walk-main"]').scrollWidth <= Math.ceil(m.width), minText: Math.min(...small),
    typing: !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA'), sheet: !!document.querySelector('[data-test="walk-sheet"]') };
}), mainPinned: await pinnedOnScreen(page.locator('[data-test="walk-main"]')) });
async function begin(department, { width = 360, height = 640 } = {}) {
  const o = await openPage(env, { width, height, path: '#/process/walk', touch: true, department, clock: '2026-12-01T09:00:00' });
  await o.page.waitForSelector('[data-test="walk-before"]');
  return o;
}
const easyAt = (page) => async (when) => {
  const l = await bar(page);
  assert.equal(l.mainPinned, '', `${when}: the main button is pinned in the walk bar, on the screen`);
  assert.ok(l.mainFits, `${when}: the main button's words fit it`);
  assert.ok(l.buttons.every(([, h]) => h >= 44), `${when}: every control in the bar is 44 px high or more (${JSON.stringify(l.buttons)})`);
  assert.ok(l.minText >= 15, `${when}: text in the bar is 15 px or more (${l.minText})`);
  assert.equal(l.typing, false, `${when}: nothing is being typed`); assert.equal(l.sheet, false, `${when}: no naming sheet`);
  assert.ok(await noSideways(page) <= 0, `${when}: no sideways scroll`);
};
const CLINIC = ['Arrived', 'Checked in at reception', 'Seen by a nurse', 'Seen by a doctor', 'Test or scan done', 'Medicines collected', 'Next visit booked', 'Left'];

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}, first-time user, outpatients: from "Patient arrived" to the result in 18 taps, nothing typed, and the time before the first tap is in no figure`, async () => {
    const { context, page, errors } = await begin('outpatients', { width, height });
    let taps = 0;
    const tap = async (sel) => { await page.tap(sel); taps += 1; };
    const easy = easyAt(page);
    await tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    assert.deepEqual(await page.locator('[data-test="walk-list-row"] .wl-what b').allTextContents(), CLINIC);
    // The person gets ready for 55 s: nothing is counted.
    await page.clock.fastForward(55 * 1000);
    assert.equal(await text(page, '[data-test="walk-state"]'), 'Ready');
    assert.equal(await text(page, '[data-test="walk-timer"]'), '0:00', 'no clock runs before the first tap');
    assert.equal(await text(page, '[data-test="walk-ready-line"]'), 'Tap when the patient arrives.');
    assert.equal(await text(page, main), 'Patient arrived');
    await easy('ready'); await shot(page, `outpatients-ready-${width}`);
    await tap(main);
    await drawnAs(page, 'Checked in at reception starts');
    assert.match(await text(page, row(1)), /the clock started here/);
    assert.doesNotMatch(await text(page, row(1)), /Patient ·|hands-on/, 'arriving is no one\'s work: no role and no hands-on time on the row');
    await easy('arrived'); await shot(page, `outpatients-arrived-${width}`);
    for (const name of CLINIC.slice(1, 7)) {
      await page.clock.fastForward(50 * 1000);
      // The button adds its own "starts" and "done": "Test or scan done" reads once (site faults, 28 Dec).
      const onButton = name.replace(/ done$/, '');
      assert.equal(await text(page, main), `${onButton} starts`);
      await tap(main); await drawnAs(page, `${onButton} done`);
      await page.clock.fastForward(100 * 1000);
      await tap(main); await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
      // The one list step with no usual role asks who did it: one tap on a role word, nothing typed (the role is never assumed, #170).
      if (name === 'Test or scan done') {
        await page.waitForSelector('[data-test="walk-sheet"]');
        assert.equal(await text(page, '[data-test="walk-sheet-hint"]'), 'Tap the role that did “Test or scan done”.');
        assert.equal(await page.locator('[data-test="walk-row-name"]').count(), 0, 'the step has its name: only the role is asked');
        assert.deepEqual(await page.locator('[data-chip][aria-pressed="true"]').allTextContents(), [], 'no role is offered already chosen');
        assert.equal(await page.locator('[data-test="walk-save"]').count(), 0, 'a role tap saves: no second dark button beside the main one');
        assert.equal(await page.locator('[data-test="walk-later"]').count(), 1, 'the role can still be left for later');
        await shot(page, `outpatients-role-${width}`);
        await tap('[data-chip="role"]:text-is("Laboratory")');
        await page.waitForSelector('[data-test="walk-sheet"]', { state: 'detached' });
        const st = (await stored(page))[0].steps.at(-1);
        assert.deepEqual([st.name, st.role, st.nameFrom, st.roleFrom], ['Test or scan done', 'Laboratory', 'list', 'chosen']);
      }
      await easy(name);
    }
    await page.clock.fastForward(30 * 1000);
    assert.equal(await text(page, main), 'Patient left');
    await tap(main);
    await drawnAs(page, 'Finish walk');
    assert.match(await text(page, '[data-test="walk-all-done"]'), /^The patient has left\. Finish/);
    assert.equal(await text(page, '[data-test="walk-state"]'), 'Whole walk'); // was "Done": beside the clock it read as a time of day (leads, 2 Dec 2026)
    await easy('left'); await shot(page, `outpatients-left-${width}`);
    // The person looks at the phone before finishing: none of it is in the walk.
    await page.clock.fastForward(45 * 1000);
    await tap(main);
    await tap('[data-test="walk-check-later"]');
    await page.waitForFunction(() => /^#\/process\/map-/.test(location.hash));
    assert.equal(taps, 18, 'before-you-walk, arrived, six steps of two taps, one role, left, finish, check later');
    // Recomputed from the stored taps: 6 waits of 50 s and one of 30 s, 6 steps of 100 s; the 55 s and the 45 s are nowhere.
    const [w] = await stored(page);
    const sec = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 1000);
    assert.ok(sec(w.startedAt, w.steps[0].startAt) >= 55, 'set up: the person took 55 s or more to get ready');
    // The page's own clock also runs while the test taps, so a few seconds more than the 930 moved by hand; never the 55 s or the 45 s.
    const visit = sec(w.steps[0].startAt, w.steps.at(-1).endAt);
    assert.ok(visit >= 930 && visit <= 940, `arrival to leaving is ${visit} s`);
    assert.deepEqual(w.steps.filter((s) => s.moment).map((s) => [s.name, s.role, s.startAt === s.endAt]), [['Arrived', null, true], ['Left', null, true]]);
    await page.waitForFunction(() => /Longest wait|start to finish/i.test(document.querySelector('main')?.textContent || ''));
    const result = await text(page, 'main');
    assert.match(result, /15 min 30 s|16 min/, `the result gives arrival to leaving (930 s), not 55 s more: ${result.slice(0, 300)}`);
    assert.doesNotMatch(result, /before “Arrived”/, 'the time before the first tap is never named as a wait');
    await shot(page, `outpatients-result-${width}`);
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

for (const [department, ready, first, second, thing] of [
  ['pharmacy', 'Tap when the prescription is handed in.', 'Prescription handed in', 'Entered', 'prescription'],
  ['laboratory', 'Tap when the sample is taken.', 'Sample taken', 'Labelled', 'sample']]) {
  test(`360x640, ${department}: the first tap is "${first}", one tap starts the clock, and a wait is asked about in the ${thing}'s name`, async () => {
    const { context, page, errors } = await begin(department);
    const easy = easyAt(page);
    // The before-you-walk screen no longer says the clock starts with its own button.
    assert.match(await text(page, '.walk-before-foot'), /^The clock starts with your first tap on the next screen\./);
    await page.tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    await page.clock.fastForward(70 * 1000);
    assert.equal(await text(page, '[data-test="walk-state"]'), 'Ready');
    assert.equal(await text(page, '[data-test="walk-timer"]'), '0:00');
    assert.equal(await text(page, '[data-test="walk-ready-line"]'), ready);
    assert.equal(await text(page, main), first);
    assert.doesNotMatch(await text(page, '[data-test="walk-bar"]'), /patient/i);
    assert.doesNotMatch(await text(page, '[data-test="walk"]'), /One visit/, 'the walk says what it follows');
    assert.match(await text(page, '[data-test="walk"]'), new RegExp(`One ${thing}, step by step`));
    await easy('ready'); await shot(page, `${department}-ready-360`);
    await page.tap(main);
    await drawnAs(page, `${second} starts`);
    assert.match(await text(page, row(1)), /the clock started here/);
    // A wait of three minutes, then the next step starts: the question names what is followed, as an impression.
    await page.clock.fastForward(180 * 1000);
    await page.tap(main); await drawnAs(page, `${second} done`);
    await page.waitForSelector('[data-test="walk-reason"]');
    assert.equal(await page.getAttribute('[data-test="walk-reason"]', 'aria-label'), `What did the ${thing} seem to be waiting for? You can leave this.`);
    assert.equal(await text(page, '.walk-reason-word'), 'Seemed to wait for:');
    // The first answer is in sight beside the words on a small phone: the question does not push the answers off the screen.
    const chip = await page.locator('[data-reason]').first().boundingBox();
    assert.ok(chip.x >= 0 && chip.x + chip.width <= 360, `the first answer is whole on the screen (${Math.round(chip.x)} to ${Math.round(chip.x + chip.width)})`);
    await easy('asked'); await shot(page, `${department}-reason-360`);
    const [w] = await stored(page);
    assert.deepEqual([w.steps.length, w.steps[0].moment, w.steps[0].startAt === w.steps[0].endAt], [1, true, true]);
    assert.equal(Math.round((Date.parse(w.current.startAt) - Date.parse(w.steps[0].endAt)) / 1000), 180, 'the wait runs from the first tap, not from "Start the walk"');
    if (department === 'laboratory') {
      // The sample's last list step is a moment too: afterwards the line never speaks of a patient.
      await page.clock.fastForward(60 * 1000); await page.tap(main); await drawnAs(page, 'Sent starts');
      for (const [name, moment, next] of [['Sent', false, 'Received in lab'], ['Received in lab', true, 'Booked in starts'], ['Booked in', false, 'Prepared starts'], ['Prepared', false, 'Analysed starts'],
        ['Analysed', false, 'Result checked starts'], ['Result checked', false, 'Result released'], ['Result released', true, 'Finish walk']]) {
        await page.clock.fastForward(20 * 1000); await page.tap(main);
        if (!moment) { await drawnAs(page, `${name} done`); await page.clock.fastForward(20 * 1000); await page.tap(main); await drawnAs(page, next); }
        else await drawnAs(page, next);
      }
      assert.match(await text(page, '[data-test="walk-all-done"]'), /^That was the last step\. Finish/);
      const [done] = await stored(page);
      assert.deepEqual(done.steps.filter((x) => x.moment).map((x) => x.name), ['Sample taken', 'Received in lab', 'Result released']);
      await easy('all done'); await shot(page, 'laboratory-done-360');
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Design audit 1 Dec 2026 on #199 (Builder, 2 Dec 2026): the pharmacy's list ends on a timed step. After it the
// screen showed "Waiting" with a running clock and "Step starts"; the one thing left is to finish. And a repeat
// walk's before-you-walk screen said "The clock starts when you tap." though it starts at the first step.
test('360x640, pharmacy: after "Handed over" the clock stands, the main button is "Finish walk", and the next walk says where its clock starts', async () => {
  const { context, page, errors } = await begin('pharmacy');
  const easy = easyAt(page);
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  await page.clock.fastForward(40 * 1000); await page.tap(main); await drawnAs(page, 'Entered starts');
  const LIST = ['Entered', 'Picked', 'Labelled', 'Final check', 'Handed over'];
  for (const [i, name] of LIST.entries()) {
    await page.clock.fastForward(30 * 1000); await page.tap(main); await drawnAs(page, `${name} done`);
    await page.clock.fastForward(60 * 1000); await page.tap(main);
    await drawnAs(page, i < LIST.length - 1 ? `${LIST[i + 1]} starts` : 'Finish walk');
  }
  // 5 waits of 30 s and 5 steps of 60 s from the first tap: 7 min 30 s, and it stays there.
  assert.equal(await text(page, '[data-test="walk-all-done"]'), 'That was the last step. Finish, then check the names.');
  const shown = await text(page, '[data-test="walk-timer"]');
  await page.clock.fastForward(5 * 60 * 1000);
  assert.equal(await text(page, '[data-test="walk-timer"]'), shown, 'the clock stands still after the last step');
  assert.doesNotMatch(await text(page, '[data-test="walk-bar"]'), /Step starts/);
  assert.equal(await page.locator('[data-test="walk-finish"]').count(), 0, 'one Finish, the main button, not two');
  assert.equal(await page.getAttribute(main, 'data-cmd'), 'ospeli_walks_finish');
  await easy('all done'); await shot(page, 'pharmacy-done-360');
  await page.tap(main);
  await page.waitForSelector('[data-test="walk-check"]');
  await page.tap('[data-test="walk-check-ok"]');
  await page.waitForSelector('[data-test="pm-stats"]');
  // 7 min 30 s from the first tap, said in whole minutes on the result (#189): never 13 min, the time to this tap.
  assert.match(await text(page, '[data-test="pm-stats"]'), /7 min 30 s start to finish on this walk/);
  const [w] = await stored(page);
  assert.equal(Math.round((Date.parse(w.finishedAt) - Date.parse(w.steps[0].startAt)) / 1000 / 10) * 10, 450, 'the walk ended at the end of "Handed over", not 5 min later');
  // The next walk on the same list: its first step is the one-tap moment, and the screen says so.
  const mapId = w.mapId;
  await page.evaluate((id) => { location.hash = `#/process/walk/${id}`; }, mapId);
  await page.waitForSelector('[data-test="walk-before-again"]');
  assert.match(await text(page, '.walk-before-foot'), /^The clock starts with your first tap on the next screen\./);
  assert.deepEqual(errors, []);
  await context.close();
});
