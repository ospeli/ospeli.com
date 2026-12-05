// #180 point 1: "Waiting for what?" after a wait of two minutes or more, and "Stopped by what?"
// after "Step interrupted". One tap, never needed, nothing typed; the main button never moves off
// the screen and the walk goes on the same when the row is left alone. The result says the reason
// beside the longest wait, as recorded on the walk.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const state = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk"]')?.dataset.state === w, want);
const stored = (page) => page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
const fits = (page) => page.evaluate(() => {
  const b = (sel) => document.querySelector(sel)?.getBoundingClientRect();
  const main = b('[data-test="walk-main"]'); const row = b('[data-test="walk-reason"]');
  const el = document.querySelector('[data-test="walk-main"]');
  return { mainOn: main.top >= 0 && main.bottom <= window.innerHeight, mainTop: Math.round(main.top), mainH: Math.round(main.height),
    onTop: el.contains(document.elementFromPoint(main.left + main.width / 2, main.top + main.height / 2)),
    rowAbove: row ? row.bottom <= main.top && row.top >= 0 : null,
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    side: [...document.querySelectorAll('.walk-side > *')].map((e) => Math.round(e.getBoundingClientRect().left)),
    chips: [...document.querySelectorAll('[data-test="walk-reason"] button')].map((e) => Math.round(e.getBoundingClientRect().height)) };
});
const main = (page) => page.locator('[data-test="walk-main"]').tap();

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} px: a long wait is asked about with one row, one tap keeps the reason, and the result says it beside the longest wait`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, department: 'outpatients', clock: '2026-11-19T09:00:00' });
    await page.locator('.dock [data-dock="walk"]').tap();
    await page.locator('[data-test="walk-before-ok"]').tap();
    await page.waitForSelector('[data-test="walk"]');
    // Outpatients begins with a one-tap moment since 1 Dec 2026 (ospeli/ospeli#199 point 1): the clock starts when the patient arrives.
    await page.clock.fastForward(40 * 1000);
    assert.equal(await page.textContent('[data-test="walk-ready-line"]'), 'Tap when the patient arrives.');
    assert.equal(await page.textContent('[data-test="walk-timer"]'), '0:00', 'nothing is counted before the first tap');
    assert.equal(await page.textContent('[data-test="walk-main"]'), 'Patient arrived');
    await main(page); await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="1"]')?.dataset.state === 'timed');
    // A wait of under two minutes: no question.
    await page.clock.fastForward(90 * 1000); await main(page); await state(page, 'step');
    assert.equal(await page.locator('[data-test="walk-reason"]').count(), 0);
    const before = await fits(page);
    await page.clock.fastForward(60 * 1000); await main(page); await state(page, 'waiting');
    // Nine minutes: the question shows once the next step starts (the tap that ends the wait), beside the line that says what was saved.
    await page.clock.fastForward(9 * 60 * 1000); await main(page); await state(page, 'step');
    await page.waitForSelector('[data-test="walk-reason"]');
    assert.equal(await page.locator('[data-test="walk-reason"]').getAttribute('aria-label'), 'What did the patient seem to be waiting for? You can leave this.');
    assert.equal(await page.locator('[data-test="walk-reason-defs"] summary').textContent(), 'What these mean', '#205 item 4: one line per chip, folded');
    assert.deepEqual(await page.locator('[data-reason]').allTextContents(), ['Others ahead in line', 'Staff with other patients or tasks', 'Room or equipment', 'A result, information or paperwork', 'An approval or answer', 'Transport or moving', 'Supplies, power or system not available', 'Could not tell']);
    let f = await fits(page);
    assert.ok(f.mainOn && f.onTop && f.rowAbove, `the main button is on the screen with the row above it (${JSON.stringify(f)})`);
    assert.equal(f.mainH, before.mainH, 'the main button keeps its size');
    assert.deepEqual(f.side, before.side, 'Pause, Undo and the third place do not move sideways');
    assert.ok(f.sideways <= 0 && f.chips.every((h) => h >= 44), `44 px targets, no sideways scroll of the page (${f.chips})`);
    // With the step list on the page (27 Nov) the saved line gives way when the next step starts, so the bar stays short
    // (Adoption lead); what was saved for the step before is still on the screen's record: its row is timed, with its times.
    assert.equal(await page.locator('[data-test="walk-flash"]').count(), 0);
    assert.match(await page.locator('[data-test="walk-list-row"][data-n="2"]').textContent(), /waited .* · .* (hands-on|patient step)/, 'what was saved for the step before is still said, on its row');
    assert.equal(await page.locator('[data-test="walk-list-row"][data-n="2"]').getAttribute('data-state'), 'timed');
    assert.equal((await stored(page))[0].current.waitReason, undefined, 'nothing is kept until a person taps');
    // One tap keeps it; one line says so, with a way back.
    await page.locator('[data-reason="room-equipment"]').tap();
    await page.waitForSelector('[data-test="walk-reason-line"]');
    assert.equal(await page.textContent('[data-test="walk-reason-line"]'), 'Waited for: Room or equipmentChange reason');
    assert.equal((await stored(page))[0].current.waitReason, 'room-equipment');
    assert.equal(await page.textContent('[data-test="walk-status"]'), 'Saved: Room or equipment.');
    await page.locator('[data-test="walk-reason-change"]').tap();
    await page.waitForSelector('[data-test="walk-reason"]');
    assert.equal((await stored(page))[0].current.waitReason, undefined);
    await page.locator('[data-reason="room-equipment"]').tap();
    await page.waitForSelector('[data-test="walk-reason-line"]');
    f = await fits(page); assert.ok(f.mainOn && f.onTop);
    // The step is interrupted. Since the tap-through sheet (27 Nov) a list step was named as it started,
    // so there is no naming sheet and the question shows at once. (The sheet-first rule is checked on
    // step 3 below, a step not on the list.)
    await page.clock.fastForward(60 * 1000);
    await page.locator('[data-test="walk-stopped"]').tap(); await state(page, 'waiting');
    assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 0, 'a step named from the list is not asked for a name');
    await page.waitForSelector('[data-test="walk-reason"][data-of="stop"]');
    assert.equal(await page.locator('.walk-reason-word').textContent(), 'What stopped it?');
    f = await fits(page); assert.ok(f.mainOn && f.onTop && f.rowAbove, JSON.stringify(f));
    // Left alone: the same step carries on and nothing is kept for the interruption.
    await page.clock.fastForward(3 * 60 * 1000); await main(page); await state(page, 'step');
    assert.equal(await page.locator('[data-test="walk-reason"]').count(), 0, 'carrying on is not a new wait');
    await page.clock.fastForward(60 * 1000); await main(page); await state(page, 'waiting');
    const st = (await stored(page))[0].steps[2];
    assert.deepEqual([st.waitReason, st.stopReason], ['room-equipment', undefined]);
    // Left alone again: the row goes with the next tap on the main button and nothing is kept.
    // The step after it is a step not on the list ("+ Another step"), so it ends with no name.
    assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 0);
    await page.clock.fastForward(4 * 60 * 1000); await page.locator('[data-test="walk-other"]').tap(); await state(page, 'step');
    // The extra step's sheet comes first; the question waits until it closes (ospeli/ospeli#292: the two together squeezed the sheet).
    await page.waitForSelector('[data-test="walk-extra"]');
    assert.equal(await page.locator('[data-test="walk-reason"]').count(), 0, 'never beside the extra step\'s sheet');
    await page.locator('[data-test="walk-extra-later"]').tap();
    await page.waitForSelector('[data-test="walk-reason"]');
    // On a phone of ordinary height every answer is in sight, none slid off the side (a short phone has one row that slides).
    if (height > 720) assert.ok(await page.evaluate(() => [...document.querySelectorAll('[data-reason]')].every((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= window.innerWidth && b.top >= 0; })), 'all seven reasons are on the screen');
    // It is interrupted with no name yet: the naming sheet comes first; the question waits for it.
    await page.clock.fastForward(30 * 1000);
    await page.locator('[data-test="walk-stopped"]').tap(); await state(page, 'waiting');
    await page.waitForSelector('[data-test="walk-sheet"]');
    assert.equal(await page.locator('[data-test="walk-reason"]').count(), 0, 'never beside the naming sheet');
    await page.locator('[data-test="walk-later"]').tap();
    await page.waitForSelector('[data-test="walk-reason"][data-of="stop"]');
    f = await fits(page); assert.ok(f.mainOn && f.onTop && f.rowAbove, JSON.stringify(f));
    await page.clock.fastForward(20 * 1000); await main(page); await state(page, 'step');
    await page.clock.fastForward(10 * 1000); await main(page); await state(page, 'waiting');
    assert.equal(await page.locator('[data-test="walk-reason"], [data-test="walk-reason-line"]').count(), 0);
    assert.deepEqual([(await stored(page))[0].steps[3].waitReason, (await stored(page))[0].steps[3].stopReason], [undefined, undefined]);
    // Finish: the first line of the result names the longest wait and the reason recorded on the walk.
    await page.locator('[data-test="walk-finish"]').tap();
    await page.locator('[data-test="walk-finish-yes"], [data-test="walk-check-later"]').first().tap();
    await page.waitForFunction(() => /^#\/process\/map-/.test(location.hash));
    await page.waitForFunction(() => /Longest wait/.test(document.querySelector('main')?.textContent || ''));
    // Step 2 took its name from the list as it started (was “Step 2”, left for later, before the tap-through sheet).
    // #180 point 2 (crew night 5): the wait before the step is 9 min; the 3 min it stood still once started is
    // not part of it and is said on the step's row. The reason is said after the wait, in the headline and under the bar.
    const text = await page.textContent('main');
    assert.ok(text.includes('Longest wait: 9 min before “Seen by a nurse”. Observer\'s impression: Room or equipment.'), text.slice(0, 700));
    assert.equal((await page.textContent('[data-test="walk-longest"]')).replace(/\s+/g, ' ').trim(), 'Longest wait: 9 min before “Seen by a nurse”. Observer\'s impression: Room or equipment.');
    assert.match((await page.textContent('[data-test="result-table"]')).replace(/\s+/g, ' '), /wait 9 min · 2 min( [1-9] s)? · stood still 3 min( [1-9] s)?, interrupted 1 time/); // #329: hands-on and stood still by the one rule (seconds under 5 min); real taps add a second or two
    // #205: the reason is kept with its list and version as the observer's impression; one tap after the
    // walk marks it checked with the team, and the result then says so.
    const map = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps')).maps[0]);
    const rs = map.walks[0].steps.find((x) => x.waitReason === 'room-equipment');
    assert.deepEqual([rs.reasonList, rs.reasonListVersion, rs.waitReasonSource], ['ospeli-wait-reasons', 2, 'observer-impression']);
    await page.locator('[data-test="result-reasons"] summary').tap();
    const chk = page.locator('[data-test="reason-check"]').first();
    assert.equal(await chk.textContent(), 'Checked with the team');
    assert.ok((await chk.boundingBox()).height >= 44, '44 px target');
    await chk.tap();
    await page.waitForFunction(() => /Checked with the team: Room or equipment/.test(document.querySelector('[data-test="walk-longest"]')?.textContent || ''));
    const after = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps')).maps[0].walks[0].steps.find((x) => x.waitReason === 'room-equipment').waitReasonSource);
    assert.equal(after, 'checked-with-team');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
