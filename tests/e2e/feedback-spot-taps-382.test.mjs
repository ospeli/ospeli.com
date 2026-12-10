// ospeli/ospeli#382 at Example Polyclinic, on a 390 x 844 phone, as the clinic receptionist.
// - done_when 1: a concern "Sorted out on the spot" saves with taps only: one "what was done" pick
//   from the theme's list and one answer to "Did they leave satisfied?". The test types nothing,
//   and fails if a typing box is needed (a text field shown in the spot box, or a save refused).
// - done_when 2: "Yes · Not sure · No"; "No" saves an open concern, not closed, and says so.
// - done_when 3: the close step offers a follow-up date already filled in, 7 days on.
// - The picks are 44 px tap targets; text at least 15 px.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site
const phone = () => openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
const drawn = (page) => page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
async function go(page, hash) {
  if ((await page.evaluate(() => document.documentElement.dataset.route)) === hash) return page.waitForSelector('#main');
  const n = await drawn(page);
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([x, was]) => document.documentElement.dataset.route === x && Number(document.documentElement.dataset.drawn || 0) > was, [hash, n]);
}
const shortTargets = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(`${s} :is(.fb-pick, button)`)]
  .filter((n) => n.getClientRects().length && (n.getBoundingClientRect().height < 44 || n.getBoundingClientRect().width < 44)).map((n) => `${n.textContent.trim().slice(0, 30)} ${Math.round(n.getBoundingClientRect().height)}`), sel);
const smallText = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(`${s} *`)].filter((n) => n.getClientRects().length
  && [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 15).map((n) => `${n.tagName} ${n.textContent.trim().slice(0, 30)}`), sel);
const lastOf = (page, type) => page.evaluate(async (t) => (await window.ospeli.core.events({ type: t })).at(-1), type);

async function spotForm(page, theme) {
  await page.waitForSelector('[data-test="log-form"]');
  await page.locator('.fb-pick', { hasText: 'Concern' }).tap();
  await page.locator(`[data-test="fb-theme-${theme}"]`).locator('xpath=..').tap();
  await page.locator('label[for="fb-resolved"]').tap();
  await page.waitForSelector('[data-test="fb-done"]:not([hidden]) [data-test^="fb-spot-"]');
}

test('#382 at 390 px, clinic receptionist: sorted out on the spot with taps only; "Yes" closes it and the answer is kept', async () => {
  const { context, page, errors } = await phone();
  await setRole(page, 'clinic-receptionist');
  await go(page, '#/feedback');
  await spotForm(page, 'waiting');
  const box = '[data-test="fb-done"]';
  assert.equal(await page.locator(`${box} legend`).first().textContent(), 'What was done?');
  assert.deepEqual(await page.locator(`${box} [data-test="fb-spot-picks"] .fb-pick b`).allTextContents(),
    ['Explained the wait and gave an expected time', 'Checked their place in the queue and told them', 'Apologised and talked it through'], 'the waiting theme\'s own list');
  assert.equal(await page.locator(`${box} legend`).nth(1).textContent(), 'Did they leave satisfied?');
  assert.deepEqual(await page.locator(`${box} [role="radiogroup"]`).nth(1).locator('.fb-pick b').allTextContents(), ['Yes', 'Not sure', 'No']);
  assert.equal(await page.locator(`${box} :is(textarea, input[type="text"])`).count(), 0, 'no typing box for what was done');
  assert.deepEqual(await shortTargets(page, box), [], '44 px picks');
  assert.deepEqual(await smallText(page, box), []);
  if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/spot-taps/spot-390.png`, fullPage: false }); // only when asked
  await page.locator(`${box} .fb-pick`, { hasText: 'Explained the wait' }).tap();
  await page.locator(`${box} .fb-pick`, { hasText: /^Yes$/ }).tap();
  await page.locator('[data-cmd="ospeli_experience_complaint_log"]').tap();
  await page.waitForFunction(() => /^Saved: FB-\d{5}.*closed as sorted out on the spot/.test(document.querySelector('[data-test="log-status"]')?.textContent || ''));
  const ev = await lastOf(page, 'feedback.closed');
  assert.equal(ev.actorRole, 'clinic-receptionist');
  assert.deepEqual(ev.data, { outcome: 'resolved', onTheSpot: true, spotDone: 'explained-wait', whatWasDone: 'Explained the wait and gave an expected time', leftSatisfied: 'yes' });
  assert.equal(await page.locator('input[name="fb-spot"]:checked, input[name="fb-satisfied"]:checked').count(), 0, 'clear for the next person');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#382 at 390 px: "No" keeps it open as a concern, not closed; the record says what was tried', async () => {
  const { context, page, errors } = await phone();
  await setRole(page, 'clinic-receptionist');
  await go(page, '#/feedback');
  await spotForm(page, 'environment');
  // No answer to the question yet: refused in plain words, nothing typed.
  await page.locator('[data-test="fb-done"] .fb-pick', { hasText: 'Moved them to a quieter' }).tap();
  const n = await page.evaluate(async () => (await window.ospeli.core.events()).length);
  await page.locator('[data-cmd="ospeli_experience_complaint_log"]').tap();
  await page.waitForSelector('[data-test="log-error"]');
  assert.match(await page.locator('[data-test="log-error"]').textContent(), /^Not saved\. Did they leave satisfied\?/);
  assert.equal(await page.evaluate(async () => (await window.ospeli.core.events()).length), n, 'nothing written');
  await page.locator('[data-test="fb-done"] .fb-pick', { hasText: /^No$/ }).tap();
  await page.locator('[data-cmd="ospeli_experience_complaint_log"]').tap();
  await page.waitForFunction(() => /^Saved: FB-\d{5}.*kept open: they did not leave satisfied/.test(document.querySelector('[data-test="log-status"]')?.textContent || ''));
  const logged = await lastOf(page, 'feedback.logged');
  const subjectEvents = await page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => e.type), logged.subject);
  assert.deepEqual(subjectEvents, ['feedback.logged'], 'not closed');
  assert.deepEqual([logged.data.kind, logged.data.leftSatisfied, logged.data.whatWasDone], ['concern', 'no', 'Moved them to a quieter or cooler place']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('#382 at 390 px: the close step offers the follow-up date already filled in, 7 days on', async () => {
  const { context, page, errors } = await phone();
  await setRole(page, 'patient-liaison');
  const id = await page.evaluate(async () => {
    const { runCommand } = await import('./core/commands.js');
    const me = { type: 'human', role: 'patient-liaison' };
    const svc = (await runCommand(window.ospeli.core, 'ospeli_experience_themes_get', {}, me)).options.services[0].id;
    const { recordId } = await runCommand(window.ospeli.core, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: svc, theme: 'waiting' }, me);
    await runCommand(window.ospeli.core, 'ospeli_experience_record_update', { recordId, step: 'reply', channel: 'letter' }, me);
    return recordId;
  });
  await go(page, `#/feedback/record/${id}`);
  await page.waitForSelector(`[data-test="record"][data-record="${id}"][data-stage="replied"]`);
  assert.equal(await page.inputValue('[data-test="fb-followup-date"]'), '2026-11-17', '7 days on from Tuesday 10 Nov');
  // Taps only: the outcome and the role, then Close.
  await page.selectOption('#fb-outcome', 'resolved');
  await page.selectOption('#fb-followup-role', 'ward-nurse');
  await page.locator('[data-step="close"]').tap();
  await page.waitForSelector('[data-test="record"][data-stage="closed"]');
  const ev = await lastOf(page, 'feedback.closed');
  assert.deepEqual([ev.data.followUpDate, ev.data.followUpRole], ['2026-11-17', 'ward-nurse']);
  assert.deepEqual(errors, []);
  await context.close();
});
