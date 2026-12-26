// ospeli/ospeli#410 and the report bullet of #411: on paper and on screen, the one-page monthly
// report (P19) never mixes walks from before and after the change a person marked.
// Example Polyclinic's month (P21) with the clock on 29 Jan 2027, so the four weeks sit inside
// January (Central: 14 walks, the change marked after walk 6). The outpatient manager opens
// #/month-report?month=2027-01:
//  - Part 1: "Before the change: X min before “Seen by a doctor” (6 walks)" and "After: Y min (8 walks)".
//  - Part 2: the step the action names, before and after; "first walk after the change: <date>",
//    never "changed on" the next walk's date.
//  - #411: the clinic's wait to be seen before → after the change, per site and both.
//  - With AI off, the saved sentence lets it print, still one A4 page. Screenshots at 360, 390, 1280.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2027-01-29T14:20:00Z'; // Friday 10:20 at the example site (UTC-4)
const SHOTS = join(process.env.OSPELI_SHOTS || tmpdir(), 'monthly-report-410'); // a writable folder on any machine (#428)
const SENTENCE = 'Keep giving each patient their own arrival time';
const pdfPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;

async function open(width, height) {
  const o = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await setRole(o.page, 'outpatient-manager');
  await o.page.evaluate(() => { location.hash = '#/month-report?month=2027-01'; });
  await o.page.waitForSelector('[data-test="month-report"] [data-part="action"]');
  return o;
}

test('done_when (#410, #411 report bullet): before and after, never mixed; first walk after the change; clinic wait split; one A4 page with AI off', async () => {
  const { context, page, errors } = await open(1280, 900);
  assert.match(await page.innerText('[data-test="month-report"] h2'), /January 2027/);
  const want = await page.evaluate(async () => {
    const { monthReportData } = await import('/app/modules/monthly-report.js');
    const core = window.ospeli.core;
    const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps', null)]);
    return monthReportData(events, { month: '2027-01', entities, maps: maps?.maps || [], now: core.now() });
  });
  // Part 1: two figures, each from its own side of the mark.
  const big = await page.locator('[data-part="longest"] [data-test="mr-longest"]').allInnerTexts();
  const min = (s) => `${Math.round(s / 60)} min`;
  assert.deepEqual(big.map((t) => t.trim()), [
    `Before the change: ${min(want.longestWait.before.medianSec)} before “Seen by a doctor” (6 walks)`,
    `After: ${min(want.longestWait.after.medianSec)} (8 walks)`]);
  assert.ok(want.longestWait.before.medianSec > want.longestWait.after.medianSec);
  assert.match(await page.innerText('[data-part="longest"]'), /Clinic visit \(Central\)/);
  // Part 2: the step the action names, before and after, split at the mark; and the honest date.
  const p2 = await page.innerText('[data-part="before-after"]');
  assert.match(p2, /Clinic visit \(Central\): change marked after walk 6; first walk after the change: 16 Jan\./);
  assert.doesNotMatch(p2, /changed on/i, 'never the next walk\'s date as the day of the change');
  assert.match(p2, /“Seen by a doctor”: wait \d+ to \d+ min before, \d+ to \d+ min after; a signal worth a closer look: 14 of the 14 walks sit outside the other side's range; the waits after the change were shorter\./); // #445
  // 25 Dec 2026, 30 reviews: the example's open action is on a wait the change does not touch, and Riverside's action is on its longest wait.
  assert.match(p2, /“Next visit booked”: wait .* before, .* after; no clear difference/, 'the open action\'s step');
  assert.match(p2, /“Seen by a doctor”: wait 28 to 31 min before, 10 to 13 min after; a signal worth a closer look: 11 of the 11 walks sit outside the other side's range; the waits after the change were shorter\./, 'Riverside\'s action step (5 walks before and 6 after since 26 Dec 2026)');
  // #411: the clinic's wait to be seen before → after the change, per site and both.
  const cw = await page.innerText('[data-test="mr-clinic-wait"]');
  const w = (m) => `${Math.round(m.waitToBeSeenMedianSec / 60)} min`;
  assert.match(cw, new RegExp(`Both sites ${w(want.clinicWait.before.both)} → ${w(want.clinicWait.after.both)}`));
  // Changed by #422: each row now says its own dates (each site splits at its own map's change), so the
  // one shared "Before: up to 13 Jan; after: from 16 Jan" sentence became one per row; each date is
  // still checked exactly (Central's last walk before the mark 13 Jan, Riverside's too since its 5th walk before the change, 26 Dec 2026, both first after 16 Jan).
  // #446 adds what the clinic days say, inside the same brackets, once a side has 10 or more clinic days
  // ("; no signal over 27 clinic days"); the dates are still checked exactly.
  const sig = '(?:; [^)]*clinic days)?';
  assert.match(cw, new RegExp(`Central site \\d+ min → \\d+ min \\(before: up to 13 Jan; after: from 16 Jan${sig}\\) · Riverside site \\d+ min → \\d+ min \\(before: up to 13 Jan; after: from 16 Jan${sig}\\) · Both sites \\d+ min → \\d+ min \\(before: up to 13 Jan; after: from 16 Jan${sig}\\)\\.`));
  assert.match(cw, /The days between the last walk before a change and the first walk after it are left out\./);

  // AI helpers off (the default); the report needs none of them.
  const dial = await page.evaluate(async () => {
    const { runCommand } = await import('/app/core/commands.js');
    return (await runCommand(window.ospeli.core, 'ospeli_agents_list', {}, { type: 'human', role: 'outpatient-manager' })).dial;
  });
  assert.notEqual(dial, 'advise', 'AI helpers off');
  await page.fill('#mr-sentence', SENTENCE);
  await page.click('[data-test="mr-save"]');
  await page.waitForSelector('[data-test="mr-saved"]');
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/monthly-report-1280.png`, fullPage: true });
  await page.emulateMedia({ media: 'print' });
  const shown = await page.evaluate(() => ['longest', 'before-after', 'seen', 'left', 'action'].map((p) => {
    const el = document.querySelector(`[data-part="${p}"]`); return !!el && el.getBoundingClientRect().height > 0;
  }).concat([!!document.querySelector('[data-test="mr-clinic-wait"]')?.getBoundingClientRect().height]));
  assert.deepEqual(shown, [true, true, true, true, true, true], 'all five parts and the clinic wait print');
  const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true, printBackground: true });
  writeFileSync(`${SHOTS}/monthly-report-2027-01.pdf`, pdf);
  assert.equal(pdfPages(pdf), 1, 'one A4 page');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [390, 844]]) {
  test(`#410 ${width} px: no sideways scroll; touch targets 44 px; screenshot`, async () => {
    const { context, page, errors } = await open(width, height);
    assert.equal(await page.locator('[data-test="mr-longest"]').count(), 2);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    const small = await page.evaluate(() => [...document.querySelectorAll('#main button, #main a, #main input, #main textarea')]
      .filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 80)));
    assert.deepEqual(small, []);
    const fs = await page.evaluate(() => [...document.querySelectorAll('[data-test="month-report"] p, [data-test="month-report"] li, [data-test="month-report"] span')]
      .filter((e) => e.getClientRects().length && e.textContent.trim()).map((e) => parseFloat(getComputedStyle(e).fontSize)).filter((x) => x < 15));
    assert.deepEqual(fs, [], 'text 15 px or more');
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/monthly-report-${width}.png`, fullPage: true });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
