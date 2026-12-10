// ospeli/ospeli#350 on a phone and a desktop. A complaint closed with a follow-up date of tomorrow;
// two days on, the Patient relations lead sees it first under "Follow-ups due", marked overdue in
// words, and on Now ("Needs you"). On the complaint, "Followed up" is one pick and a tap: the record
// then says it was followed up late, the timeline has the step, and it leaves the list. The measure
// beside the response measures reads "0 of 1 follow-ups done by their date". At 360 and 390 px:
// 44 px tap targets, 15 px text or more on the new lines, no sideways scroll, no console error.
// Example data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-16T15:00:00.000Z'; // Monday 11:00 site time
const DAY = 864e5;
const read = (page, name, input) => page.evaluate(async ([n, i]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: 'patient-liaison' });
}, [name, input]);

for (const width of [360, 390, 1280]) {
  test(`${width} px: an overdue follow-up is listed first, recorded in one pick, and counted (#350)`, async () => {
    const phone = width < 640;
    const press = (loc) => (phone ? loc.tap() : loc.click());
    const { context, page, errors } = await openPage(env, { width, height: phone ? 844 : 900, touch: phone, clock: CLOCK, path: '#/feedback/queue' });
    await setRole(page, 'patient-liaison');
    await page.waitForSelector('[data-test="queue-list"] [data-record]');
    const id = (await read(page, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting' })).recordId;
    await read(page, 'ospeli_experience_record_update', { recordId: id, step: 'reply', channel: 'letter' });
    await read(page, 'ospeli_experience_record_update', { recordId: id, step: 'close', outcome: 'resolved', followUpDate: '2026-11-17', followUpRole: 'patient-liaison' });
    await page.clock.fastForward(2 * DAY);
    await page.evaluate(() => { location.hash = '#/home'; });
    await page.evaluate(() => { location.hash = '#/feedback/queue'; });
    // Wait for the queue drawn after the clock moved (the list from before the jump shows it "coming up").
    await waitUntil(page, (r) => document.querySelector(`[data-test="follow-ups-list"] [data-follow-up="${r}"]`)?.dataset.state === 'overdue', id);
    // The example site has a few older follow-ups not yet recorded: overdue ones come first, oldest first.
    const states = await page.$$eval('[data-test="follow-ups-list"] [data-follow-up]', (els) => els.map((e) => e.dataset.state));
    const order = { overdue: 0, today: 1, 'coming-up': 2 };
    assert.deepEqual(states, [...states].sort((x, y) => order[x] - order[y]), 'overdue first, then today, then coming up');
    const first = page.locator(`[data-test="follow-ups-list"] [data-follow-up="${id}"]`);
    assert.equal(await first.getAttribute('data-state'), 'overdue');
    assert.match(await first.textContent(), /follow-up overdue by 1 day/, 'overdue in words, not colour alone');
    assert.match(await page.locator('[data-test="follow-up-measure"]').first().textContent(), /follow-ups? done by their date · \d+ overdue/);

    await press(first.locator('a'));
    await page.waitForSelector('[data-test="followed-up"]');
    assert.match(await page.locator('[data-test="record-followup"]').textContent(), /not yet recorded, overdue/);
    assert.equal(await page.locator('[data-test="followed-up"]').textContent(), 'Choose how it went');
    await page.selectOption('[data-test="fb-followup-how"]', 'spoke');
    assert.equal(await page.locator('[data-test="followed-up"]').textContent(), 'Record follow-up');
    if (phone) {
      for (const sel of ['[data-test="followed-up"]', '[data-test="fb-followup-how"]', '[data-test="fb-followup-on"]']) {
        const height = await waitUntil(page, (q) => document.querySelector(q)?.getBoundingClientRect().height, sel);
        assert.ok(height >= 44, `${sel}: ${height} px tall`);
      }
      const sizes = await page.evaluate(() => [...document.querySelectorAll('.fb-followup p, .fb-followup label')].map((e) => parseFloat(getComputedStyle(e).fontSize)));
      assert.ok(sizes.length && sizes.every((px) => px >= 15), `follow-up text: ${sizes.join(', ')} px`);
    }
    await press(page.locator('[data-test="followed-up"]'));
    await waitUntil(page, () => /followed up late/.test(document.querySelector('[data-test="record-followup"]')?.textContent || ''));
    assert.match(await page.locator('[data-test="record-followup"]').textContent(), /Spoke with the person/);
    assert.equal(await page.locator('[data-test="timeline"] [data-step="followed-up"]').count(), 1);
    assert.equal(await page.locator('[data-test="undo-follow-up"]').count(), 1, 'undo for a mistaken tap');

    await page.evaluate(() => { location.hash = '#/feedback/queue'; });
    await page.waitForSelector('[data-test="follow-ups"]');
    await waitUntil(page, (rid) => !document.querySelector(`[data-test="follow-ups"] [data-follow-up="${rid}"]`), id);
    if (phone) {
      const sizes = await page.evaluate(() => [...document.querySelectorAll('[data-test="follow-ups"] p, [data-test="follow-ups"] li, [data-test="follow-up-measure"] p')].map((e) => parseFloat(getComputedStyle(e).fontSize)));
      assert.ok(sizes.every((px) => px >= 15), `list text: ${sizes.join(', ')} px`);
      for (const sel of ['[data-test="follow-up-measure"] summary', '[data-test="follow-ups"] a']) {
        const hs = await page.evaluate((q) => [...document.querySelectorAll(q)].map((e) => e.getBoundingClientRect().height), sel);
        assert.ok(hs.every((x) => x >= 44), `${sel}: ${hs.join(', ')}`);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390 px: Now shows a complaint follow-up due to the Patient relations lead (#350)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/feedback/queue', department: 'whole-hospital' });
  await setRole(page, 'patient-liaison');
  await page.waitForSelector('[data-test="queue-list"]');
  const id = (await read(page, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'access' })).recordId;
  await read(page, 'ospeli_experience_record_update', { recordId: id, step: 'reply', channel: 'letter' });
  await read(page, 'ospeli_experience_record_update', { recordId: id, step: 'close', outcome: 'resolved', followUpDate: '2026-11-17', followUpRole: 'patient-liaison' });
  await page.clock.fastForward(2 * DAY);
  await page.evaluate(() => { location.hash = '#/home'; });
  await waitUntil(page, () => [...document.querySelectorAll('.needs-card[data-page="feedback"]')].some((a) => /complaint follow-ups? due, \d+ overdue/.test(a.textContent)), undefined, { timeout: 20000 });
  assert.deepEqual(errors, []);
  await context.close();
});
