// ospeli/ospeli#221 items 4 and 5 on a phone. The Patient relations lead opens a complaint marked for
// clinical review: the guide asks "Is an update due?" once the example interval has passed; "Update
// given today" is one tap and Undo takes it back; a new reply date agreed with the person who
// complained shows beside the first date, which stays; once replied, "Responses on time" says
// "1 had a new date agreed; 1 of those was met" beside the headline. At 360 and 390 px: 44 px tap
// targets, 15 px text or more on the new lines, no sideways scroll, no console error. Example data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-16T15:00:00.000Z';
const DAY = 864e5;
const read = (page, name, input) => page.evaluate(async ([n, i]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: 'patient-liaison' });
}, [name, input]);

for (const width of [360, 390]) {
  test(`${width} px: update given with Undo, a new reply date beside the first, and the measure line (#221 items 4 and 5)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: true, clock: CLOCK, path: '#/feedback/queue' });
    await setRole(page, 'patient-liaison');
    await page.waitForSelector('[data-test="queue-list"] [data-record]');
    // A complaint received 20 days back and marked for clinical review now, made here so the test
    // does not depend on the example's draw.
    const id = (await read(page, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting', receivedAt: new Date(Date.parse(CLOCK) - 20 * DAY).toISOString(), clinical: true })).recordId;
    // The example interval passes with no update.
    await page.clock.fastForward(15 * DAY);
    await page.locator('[data-view="clinical"]').tap();
    await waitUntil(page, (rid) => !!document.querySelector(`[data-test="updates-due"] [data-suggestion="update-due-${rid}"]`), id);
    assert.match(await page.locator(`[data-suggestion="update-due-${id}"]`).textContent(), /Is an update due\?.*last update to the person who complained: none recorded/);

    await page.evaluate((rid) => { location.hash = `#/feedback/record/${rid}`; }, id);
    await page.waitForSelector('[data-test="contact"]');
    assert.match(await page.locator('[data-test="update-due"]').textContent(), /^Is an update due\?/);
    assert.equal(await page.locator('[data-test="last-update"]').textContent(), 'No update to them recorded yet.');
    // One tap.
    await page.locator('[data-test="update-given"]').tap();
    await waitUntil(page, () => /Last update given/.test(document.querySelector('[data-test="last-update"]')?.textContent || ''));
    assert.equal(await page.locator('[data-test="update-due"]').count(), 0, 'no longer asked');
    assert.equal(await page.locator('[data-test="timeline"] [data-step="update-given"]').count(), 1);
    // Undo, for a mistaken tap: the entry goes, the history stays.
    await page.locator('[data-test="undo-update"]').tap();
    await waitUntil(page, () => document.querySelector('[data-test="last-update"]')?.textContent === 'No update to them recorded yet.');
    assert.equal(await page.locator('[data-test="timeline"] [data-step="entry-undone"]').count(), 1);
    await page.locator('[data-test="update-given"]').tap();
    await waitUntil(page, () => /Last update given/.test(document.querySelector('[data-test="last-update"]')?.textContent || ''));

    // A new reply date agreed with the person who complained: the first date stays.
    const first = (await read(page, 'ospeli_experience_record_get', { recordId: id })).due.replyDueAt;
    const today = (await read(page, 'ospeli_experience_queue_list', { view: 'open', limit: 1 })).asOf;
    const agreed = new Date(Date.parse(today) + 10 * DAY).toISOString().slice(0, 10);
    await page.locator('details[data-keep="new-date"] > summary').tap();
    await page.locator('[data-test="fb-new-date"]').fill(agreed);
    // Another device writes to the log: the card is drawn again, keeps the date, and the button stays ready.
    await read(page, 'ospeli_experience_complaint_log', { kind: 'concern', channel: 'phone', serviceId: 'dept-imaging', theme: 'waiting' });
    await page.waitForTimeout(600);
    assert.equal(await page.inputValue('[data-test="fb-new-date"]'), agreed);
    assert.equal(await page.locator('[data-test="agree-date"]').textContent(), 'Record new reply date');
    assert.ok(await page.locator('[data-test="agree-date"]').isEnabled(), 'a redraw keeps the picked date usable');
    await page.locator('[data-test="agree-date"]').tap();
    await waitUntil(page, () => !!document.querySelector('[data-test="agreed-date"]'));
    assert.match(await page.locator('[data-test="agreed-date"]').textContent(), /^New reply date agreed: .* · the first date above still counts$/);
    assert.equal((await read(page, 'ospeli_experience_record_get', { recordId: id })).due.replyDueAt, first, 'the first reply due date is kept');
    assert.match(await page.locator('[data-test="due"]').textContent(), /Reply by .* · late · with clinical review/);

    // Sizes, on the new controls and lines.
    for (const sel of ['[data-test="update-given"]', '[data-test="undo-date"]', 'details[data-keep="new-date"] > summary', 'details[data-keep="told-on"] > summary']) {
      // Measured in one step in the page: a refresh after a save may draw the card again in between.
      const height = await waitUntil(page, (q) => document.querySelector(q)?.getBoundingClientRect().height, sel);
      assert.ok(height >= 44, `${sel}: ${height} px tall`);
    }
    for (const sel of ['[data-test="last-update"]', '[data-test="agreed-date"]', '[data-test="contact"] .meta']) {
      // Every match, read in one step in the page (a refresh may draw the card again between two steps).
      const sizes = await waitUntil(page, (q) => { const els = [...document.querySelectorAll(q)]; return els.length ? els.map((e) => parseFloat(getComputedStyle(e).fontSize)) : null; }, sel);
      assert.ok(sizes.every((px) => px >= 15), `${sel}: ${sizes.join(', ')} px`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');

    // Replied before the new date: the headline counts it late; the line beside it says the new date was met.
    await read(page, 'ospeli_experience_record_update', { recordId: id, step: 'reply', channel: 'letter' });
    await page.evaluate(() => { location.hash = '#/feedback/queue'; });
    await page.waitForSelector('[data-kpi="feedback-responses-on-time"]');
    await waitUntil(page, () => !!document.querySelector('[data-kpi="feedback-responses-on-time"] [data-test="new-date"]'));
    assert.equal(await page.locator('[data-kpi="feedback-responses-on-time"] [data-test="new-date"]').textContent(), '1 had a new date agreed; 1 of those was met. Counted above against the first date.');
    assert.doesNotMatch(await page.locator('.mod-feedback').textContent(), /paused|on hold/i);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
