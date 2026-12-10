// Pilot pack P10, ospeli/ospeli#340: service recovery on a 390 x 844 phone.
// - Closing a replied complaint with no follow-up date or no follow-up role is refused in plain
//   words, and nothing is written; with both it closes and the event carries the date and the role.
// - Ticking "Sorted out on the spot" asks "What was done?"; saving without an answer is refused, and
//   the answer is kept with the record.
// Fixed clock: Monday 16 Nov 2026, 11:00 site time. Synthetic hospital only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-16T15:00:00.000Z';
const count = (page) => page.evaluate(async () => (await window.ospeli.core.events()).length);
const smallText = (page, root) => page.evaluate((sel) => [...document.querySelectorAll(`${sel} *`)].filter((n) => n.getClientRects().length
  && [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 15).map((n) => `${n.tagName} ${n.textContent.trim().slice(0, 30)}`), root);
const shortTargets = (page, root) => page.evaluate((sel) => [...document.querySelectorAll(`${sel} :is(button, select, textarea, a, summary, .fb-pick, .fb-check, input[type="text"], input[type="date"])`)]
  .filter((n) => n.getClientRects().length && n.getBoundingClientRect().height < 44).map((n) => `${n.tagName} ${n.textContent.trim().slice(0, 30)} ${Math.round(n.getBoundingClientRect().height)}`), root);

test('#340 at 390 px: closing a complaint without a follow-up is refused in plain words; with one it closes', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK });
  await setRole(page, 'patient-liaison');
  const id = await page.evaluate(async () => {
    // As a person (the patient relations lead), straight through the command layer.
    const { runCommand } = await import('./core/commands.js');
    const me = { type: 'human', role: 'patient-liaison' };
    const { recordId } = await runCommand(window.ospeli.core, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting' }, me);
    await runCommand(window.ospeli.core, 'ospeli_experience_record_update', { recordId, step: 'reply', channel: 'letter' }, me);
    return recordId;
  });
  await page.evaluate((r) => { location.hash = `#/feedback/record/${r}`; }, id);
  await page.waitForSelector(`[data-test="record"][data-record="${id}"][data-stage="replied"]`);
  assert.equal(await page.locator('[data-step="close"]').count(), 1);
  assert.ok(await page.locator('[data-test="fb-followup-date"]').isVisible(), 'asks for a follow-up date');
  assert.ok(await page.locator('[data-test="fb-followup-role"]').isVisible(), 'asks who follows it up');
  assert.deepEqual(await shortTargets(page, '[data-test="next"]'), []);
  assert.deepEqual(await smallText(page, '[data-test="next"]'), []);
  // #382: the date now starts filled in (7 days on); cleared, closing is refused as before.
  assert.equal(await page.inputValue('#fb-followup-date'), '2026-11-23');
  await page.fill('#fb-followup-date', '');
  const n = await count(page);
  await page.selectOption('#fb-outcome', 'resolved');
  await page.locator('[data-step="close"]').tap();
  await page.waitForSelector('[data-test="saved"].fb-bad');
  assert.match(await page.locator('[data-test="saved"]').textContent(), /^Not saved\. Add a follow-up date and who follows it up before closing\./);
  assert.equal(await count(page), n, 'nothing written');
  assert.equal(await page.locator('[data-test="record"]').getAttribute('data-stage'), 'replied');
  // Only the role: still refused.
  await page.selectOption('#fb-outcome', 'resolved');
  await page.fill('#fb-followup-date', '');
  await page.selectOption('#fb-followup-role', 'ward-nurse');
  const first = await page.$('[data-test="saved"]');
  await page.locator('[data-step="close"]').tap();
  await page.waitForFunction((el) => !el.isConnected, first); // the screen has redrawn with the new answer
  assert.match(await page.locator('[data-test="saved"].fb-bad').textContent(), /^Not saved\. Add a follow-up date and who follows it up before closing\./);
  assert.equal(await count(page), n, 'still nothing written');
  // Both: it closes, and the event carries the date and the role.
  await page.selectOption('#fb-outcome', 'resolved');
  await page.fill('#fb-followup-date', '2026-11-24');
  await page.selectOption('#fb-followup-role', 'ward-nurse');
  await page.locator('[data-step="close"]').tap();
  await page.waitForSelector('[data-test="record"][data-stage="closed"]');
  const ev = await page.evaluate(async (r) => (await window.ospeli.core.events({ subject: r })).at(-1), id);
  assert.deepEqual([ev.type, ev.data.outcome, ev.data.followUpDate, ev.data.followUpRole], ['feedback.closed', 'resolved', '2026-11-24', 'ward-nurse']);
  assert.match(await page.locator('[data-test="record-followup"]').textContent(), /24 Nov|Nov 24/);
  assert.match(await page.locator('[data-test="record-followup"]').textContent(), /Ward or department lead/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('#340 at 390 px: "Sorted out on the spot" asks what was done, and the answer is kept with it', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK });
  await setRole(page, 'receptionist');
  await page.waitForSelector('[data-test="log-form"]');
  await page.locator('.fb-pick', { hasText: 'Concern' }).tap();
  await page.locator('.fb-pick', { hasText: 'Environment' }).tap();
  assert.equal(await page.locator('[data-test="fb-done"]').isVisible(), false, 'not asked until ticked');
  await page.locator('label[for="fb-resolved"]').tap();
  assert.ok(await page.locator('[data-test="fb-done"]').isVisible(), 'asks what was done');
  // #382: "What was done?" is a pick from the theme's list (no typing box).
  assert.equal(await page.locator('[data-test="fb-done"] legend').first().textContent(), 'What was done?');
  assert.equal(await page.locator('[data-test="fb-done"] textarea').count(), 0);
  assert.deepEqual(await shortTargets(page, '[data-test="log-form"]'), []);
  assert.deepEqual(await smallText(page, '[data-test="log-form"]'), []);
  const n = await count(page);
  await page.locator('[data-cmd="ospeli_experience_complaint_log"]').tap();
  await page.waitForSelector('[data-test="log-error"]');
  assert.match(await page.locator('[data-test="log-error"]').textContent(), /^Not saved\. What was done\? Pick one\./);
  assert.equal(await count(page), n, 'nothing written');
  await page.locator('[data-test="fb-done"] .fb-pick', { hasText: 'Area cleaned' }).tap();
  await page.locator('[data-test="fb-done"] .fb-pick', { hasText: /^Yes$/ }).tap();
  await page.locator('[data-cmd="ospeli_experience_complaint_log"]').tap();
  await page.waitForFunction(() => /^Saved: FB-\d{5}/.test(document.querySelector('[data-test="log-status"]').textContent));
  const ev = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'feedback.closed' })).at(-1));
  assert.deepEqual([ev.data.onTheSpot, ev.data.whatWasDone, ev.data.leftSatisfied], [true, 'Area cleaned and tidied', 'yes']);
  assert.equal(await page.locator('input[name="fb-spot"]:checked, input[name="fb-satisfied"]:checked').count(), 0, 'the form is clear for the next person');
  assert.deepEqual(errors, []);
  await context.close();
});
