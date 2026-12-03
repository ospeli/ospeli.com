// Issues ospeli/ospeli#199 and #200 (design audit, 28 Nov 2026), in the browser on a phone: an
// emergency department walk-in visit.
//   - Before the first tap nothing is timed: the bar says "Ready" and the clock stands at 0:00
//     (the audit saw "Waiting 0:01" rising, and "48 s before Arrived" named as the longest wait).
//   - "Patient arrived" and "Patient left department" are one tap each (moments); after the
//     patient left, the big button is "Finish walk" and no clock runs on a step.
//   - The list is in emergency department words; a first-time user walks it with the main button
//     only, with nothing typed and no naming sheet, within a fixed number of taps.
//   - A step given other words with "Change" keeps its tick and the next step is offered.
//   - A step timed twice by a slip can be removed at "Check the names".
//   - "Arrival by ambulance" picks its own list; a step of one's own shows in the list.
// The clock is the page's own, moved forward by the test. Synthetic walk only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const row = (n) => `[data-test="walk-list-row"][data-n="${n}"]`;
const main = '[data-test="walk-main"]';
const text = async (page, sel) => (await page.textContent(sel)).trim();
const drawnAs = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === w, want);
const bar = (page) => page.evaluate(() => {
  const b = document.querySelector('[data-test="walk-bar"]'); const m = document.querySelector('[data-test="walk-main"]').getBoundingClientRect();
  const a = document.activeElement;
  return { buttons: [...b.querySelectorAll('button, a')].map((e) => [e.textContent.trim(), Math.round(e.getBoundingClientRect().height)]), mainOn: m.top >= 0 && m.bottom <= window.innerHeight, // not first screen: in the walk bar, pinned to the foot of the screen (app.css .walk-bar), so its bottom does not move with the fonts
    typing: !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA'), sheet: !!document.querySelector('[data-test="walk-sheet"]') };
});
async function begin({ width = 360, height = 640, title = null } = {}) {
  const o = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'emergency', clock: '2026-11-19T09:00:00' });
  await o.page.waitForSelector('[data-test="walk-before"]');
  if (title) await o.page.locator('[data-chip="title"]', { hasText: title }).tap();
  return o;
}
const WALK_IN = ['Arrived', 'Booked in', 'Triage', 'Seen by a clinician', 'Test or scan', 'Results looked at', 'Treatment and advice', 'Left department'];

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}, first-time user: a walk-in visit from "Patient arrived" to the result in 17 taps, nothing typed, and no time counted that did not happen`, async () => {
    const { context, page, errors } = await begin({ width, height });
    let taps = 0;
    const tap = async (sel) => { await page.tap(sel); taps += 1; };
    const easy = async (when) => {
      const l = await bar(page);
      assert.ok(l.mainOn, `${when}: the main button is on the screen`);
      assert.ok(l.buttons.every(([, h]) => h >= 44), `${when}: every control in the bar is 44 px high or more (${JSON.stringify(l.buttons)})`);
      assert.equal(l.typing, false, `${when}: nothing is being typed`); assert.equal(l.sheet, false, `${when}: no naming sheet`);
      assert.ok(await noSideways(page) <= 0, `${when}: no sideways scroll`);
    };
    await tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    assert.deepEqual(await page.locator('[data-test="walk-list-row"] .wl-what b').allTextContents(), WALK_IN, 'the list is in emergency department words');
    // The person gets ready for 48 s (the audit's walk): nothing is counted.
    await page.clock.fastForward(48 * 1000);
    assert.equal(await text(page, '[data-test="walk-state"]'), 'Ready');
    assert.equal(await text(page, '[data-test="walk-timer"]'), '0:00', 'no clock runs before the first tap');
    assert.equal(await text(page, '[data-test="walk-ready-line"]'), 'Tap when the patient arrives.');
    assert.equal(await text(page, main), 'Patient arrived');
    await easy('ready');
    // One tap: the patient arrived. It is a moment: nothing is left running and the clock starts here.
    await tap(main);
    await drawnAs(page, 'Booked in starts');
    assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting');
    assert.equal(await text(page, '[data-test="walk-state"]'), 'Waiting');
    assert.match(await text(page, row(1)), /Patient · the clock started here/);
    await easy('arrived');
    for (const name of WALK_IN.slice(1, 7)) {
      await page.clock.fastForward(40 * 1000);
      assert.equal(await text(page, main), `${name} starts`);
      await tap(main); await drawnAs(page, `${name} done`);
      await page.clock.fastForward(90 * 1000);
      await tap(main); await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
      await easy(name);
    }
    // The patient leaves: one tap, and the one thing left to do is finish.
    await page.clock.fastForward(200 * 1000);
    assert.equal(await text(page, main), 'Patient left department');
    await tap(main);
    await drawnAs(page, 'Finish walk');
    assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting', '"Left department" is not left running');
    assert.equal(await text(page, '[data-test="walk-all-done"]'), 'The patient has left. Finish, then check the names.');
    // Domain lead, 29 Nov: after the patient left nothing reads as waiting, and the clock stands at arrival to leaving.
    assert.equal(await text(page, '[data-test="walk-state"]'), 'Whole walk'); // was "Done": beside the clock it read as a time of day (leads, 2 Dec 2026)
    assert.equal(await page.locator('[data-test="walk-def"]').count(), 0, 'no "Waiting: no one is working on this patient" once the patient has gone');
    const stood = await text(page, '[data-test="walk-timer"]');
    assert.match(stood, /^16:2\d$/, `the clock shows arrival to leaving (980 s): ${stood}`);
    assert.equal(await page.locator('[data-test="walk-bar"] [data-test="walk-finish"]').count(), 0, 'one Finish, not two');
    assert.equal(await page.locator(`${row(8)}[data-state="timed"]`).count(), 1);
    await easy('left');
    // The person looks at the phone for 38 s before finishing (the audit): none of it is in the walk.
    await page.clock.fastForward(38 * 1000);
    await page.waitForTimeout(700); // the walk's own half-second tick has run
    assert.equal(await text(page, '[data-test="walk-timer"]'), stood, 'the clock stood still for the 38 s before Finish');
    await tap(main);
    await page.waitForSelector('[data-test="walk-check"]');
    assert.match(await text(page, '[data-test="walk-check-row"][data-n="1"]'), /1\. Arrived · Patient\s*The clock started here/);
    assert.match(await text(page, '[data-test="walk-check-row"][data-n="8"]'), /8\. Left department · Patient\s*waited 3 min · a moment/);
    await tap('[data-test="walk-check-ok"]');
    await page.waitForFunction(() => /^#\/process\/map-/.test(location.hash));
    assert.ok(taps <= 17, `${taps} taps`);
    // The record, recomputed from the stored taps: the 48 s and the 38 s are in no figure.
    const w = (await stored(page))[0];
    const sec = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 1000);
    assert.equal(w.steps.length, 8);
    assert.equal(sec(w.startedAt, w.steps[0].startAt), 48);
    assert.deepEqual([w.steps[0].moment, w.steps[0].startAt === w.steps[0].endAt, w.steps[7].moment, w.steps[7].startAt === w.steps[7].endAt], [true, true, true, true]);
    assert.ok(Math.abs(sec(w.steps[0].startAt, w.finishedAt) - (6 * (40 + 90) + 200)) <= 3, 'start to finish: from "Arrived" to "Left department"');
    const map = await page.evaluate(async (id) => { const { runCommand } = await import('./core/commands.js'); return runCommand(window.ospeli.core, 'ospeli_maps_get', { mapId: id }, { type: 'human', role: 'ops-manager' }); }, w.mapId);
    // The page's clock also runs for the moments the test itself takes, so a second or two more is allowed.
    const near = (got, want) => got >= want && got <= want + 3;
    assert.ok(near(map.today.statsSec.startToFinish, 980), `start to finish ${map.today.statsSec.startToFinish} s; the 48 s and the 38 s would make it 1028 or 1066`);
    assert.deepEqual([map.today.steps[0].waitSec, map.today.steps[0].workSec, map.today.steps[7].workSec], [0, 0, 0]);
    assert.ok(near(map.today.steps[7].waitSec, 200), `the wait before "Left department": ${map.today.steps[7].waitSec} s`);
    const sum = await page.evaluate(async (id) => { const { runCommand } = await import('./core/commands.js'); return runCommand(window.ospeli.core, 'ospeli_maps_summary', { mapId: id }, { type: 'human', role: 'ops-manager' }); }, w.mapId);
    assert.equal(sum.biggestWait.name, 'Left department', 'the longest wait is one that happened, never "before Arrived"');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360x640: a step renamed with "Change" keeps its tick and the next step is offered; a slip timed twice is removed at "Check the names"', async () => {
  const { context, page, errors } = await begin();
  await page.tap('[data-test="walk-before-ok"]'); await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  await page.tap(main); await drawnAs(page, 'Booked in starts');
  for (const name of ['Booked in', 'Triage', 'Seen by a clinician']) {
    await page.clock.fastForward(30 * 1000); await page.tap(main); await drawnAs(page, `${name} done`);
    await page.clock.fastForward(60 * 1000); await page.tap(main); await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  }
  // "Change" on the saved line: the role is the person's choice, and the step takes one of the other words.
  await page.tap('[data-test="walk-flash-change"]');
  await page.waitForSelector('[data-test="walk-sheet"]');
  await page.locator('[data-chip="role"]', { hasText: 'Nurse practitioner' }).tap();
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  let w = (await stored(page))[0];
  assert.deepEqual([w.steps[3].name, w.steps[3].role, w.steps[3].roleFrom, w.steps[3].listN], ['Seen by a clinician', 'Nurse practitioner', 'chosen', 3]);
  // Its own words for the step: typed through "+ Add your own", which is first in the row.
  await page.tap('[data-test="walk-flash-change"]');
  await page.waitForSelector('[data-test="walk-sheet"]');
  assert.equal(await page.locator('[data-test="walk-row-name"] button').first().textContent(), '+ Add your own');
  await page.tap('[data-test="walk-own"]');
  await page.fill('#wk-name', 'Seen in minor injuries');
  await page.tap('[data-test="walk-save"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  w = (await stored(page))[0];
  assert.deepEqual([w.steps[3].name, w.steps[3].listN, w.steps.length, w.current], ['Seen in minor injuries', 3, 4, null]);
  assert.equal(await page.getAttribute(row(4), 'data-state'), 'timed', 'the renamed step keeps its tick');
  assert.match(await text(page, row(4)), /^✓Seen in minor injuries/);
  assert.equal(await page.getAttribute(row(5), 'data-state'), 'next');
  assert.equal(await text(page, main), 'Test or scan starts', 'the big button moves on; it does not offer the renamed step again');
  // A slip: the done row "Booked in" is tapped, and this time the answer is yes.
  await page.clock.fastForward(20 * 1000);
  await page.locator(row(2)).tap(); await page.tap('[data-test="walk-again-yes"]');
  await drawnAs(page, 'Booked in done');
  await page.clock.fastForward(5 * 1000); await page.tap(main); await page.waitForSelector('[data-test="walk-again-mark"]');
  await page.clock.fastForward(5 * 1000);
  await page.tap('[data-test="walk-finish"]');
  await page.waitForSelector('[data-test="walk-check"]');
  assert.equal(await page.locator('[data-test="walk-check-remove"]').count(), 1, 'only the step done again can be removed');
  const rm = await page.locator('[data-test="walk-check-remove"]').boundingBox();
  assert.ok(rm.height >= 44, `Remove is ${rm.height} px high`);
  await page.tap('[data-test="walk-check-remove"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-test="walk-check-row"]').length === 4);
  w = (await stored(page))[0];
  assert.deepEqual(w.steps.map((s) => s.name), ['Arrived', 'Booked in', 'Triage', 'Seen in minor injuries']);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('390x844: "Arrival by ambulance" picks its own list, "Results back" is one tap, and a step of one\'s own shows in the list', async () => {
  const { context, page, errors } = await begin({ width: 390, height: 844, title: 'Arrival by ambulance' });
  await page.tap('[data-test="walk-before-ok"]'); await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  assert.deepEqual(await page.locator('[data-test="walk-list-row"] .wl-what b').allTextContents(), ['Arrived by ambulance', 'Handover from ambulance crew', 'Booked in', 'Assessed by a nurse', 'Seen by a clinician', 'Tests taken', 'Results back', 'Decision made', 'Left department']);
  assert.equal(await text(page, main), 'Patient arrived by ambulance');
  await page.tap(main); await drawnAs(page, 'Handover from ambulance crew starts');
  // A step that is not on the list: timed, named from the role words, and then shown in the list.
  await page.clock.fastForward(30 * 1000);
  await page.tap('[data-test="walk-other"]'); await page.waitForSelector('[data-test="walk"][data-state="step"]');
  await page.clock.fastForward(60 * 1000); await page.tap(main);
  await page.waitForSelector('[data-test="walk-sheet"]');
  await page.tap('[data-test="walk-own"]'); await page.fill('#wk-name', 'Moved to a trolley');
  await page.locator('[data-chip="role"]', { hasText: 'Ambulance crew' }).tap();
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  assert.match(await text(page, '[data-test="walk-list-own"]'), /^✓Moved to a trolleyYour own step · 1 min$/);
  // "Results back" is a moment: tapped as a row, it is saved whole.
  await page.clock.fastForward(150 * 1000);
  await page.locator(row(7)).tap();
  await page.waitForSelector(`${row(7)}[data-state="timed"]`);
  assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting');
  const w = (await stored(page))[0];
  assert.deepEqual(w.steps.map((s) => [s.name, !!s.moment]), [['Arrived by ambulance', true], ['Moved to a trolley', false], ['Results back', true]]);
  // The wait before it was 2 min or more, so its reason may be given: a result is among the words.
  assert.ok((await page.locator('[data-reason]').allTextContents()).includes('A result, information or paperwork'));
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});
