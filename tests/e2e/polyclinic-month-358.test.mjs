// Pilot pack P21 (ospeli/ospeli#358): a month of Example Polyclinic example data, on a fresh
// install. A new phone (the app's own first open, Example Polyclinic) shows, with nobody having
// walked or typed anything:
//   (a) the dated walk chart on a walk's Result (P5): at least 8 walks over four weeks, the change
//       a person marked ("We changed something here") in week 3, and the walks after it flagged as a
//       signal worth a closer look (#446 end count);
//   (b) in the stored events, for each of the two sites and every one of the four weeks: arrivals,
//       patients seen, left before being seen, missed appointments and at least one late clinic start;
//       arrivals not all early (#378);
//   (c) actions and complaints.
// The clock is pinned to a Tuesday 10:20 at the site. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';
import { monthFacts } from '../polyclinic-month-facts.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-08T14:20:00Z'; // Tuesday 10:20 at the example site (UTC-4)
const SHOTS = process.env.OSPELI_SHOTS || null;
const flat = (s) => s.replace(/\s+/g, ' ').trim();

test('a fresh install: the month is in the store for both sites, every week; actions and complaints', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic');
  const stored = await page.evaluate(async () => {
    const core = window.ospeli.core;
    const site = (await core.listEntities('site'))[0];
    return { events: await core.events(), gen: await core.getMeta('generator'), offset: site.utcOffsetMinutes };
  });
  const f = monthFacts(stored.events, stored.gen.end, stored.offset);
  for (const [site, weeks] of Object.entries(f.weeks)) {
    assert.equal(weeks.length, 4);
    weeks.forEach((w, i) => {
      for (const k of ['arrived', 'seen', 'left', 'missed', 'lateStarts']) assert.ok(w[k] >= 1, `${site} week ${i + 1}: ${k} ${JSON.stringify(w)}`);
    });
  }
  assert.ok(f.early.after <= 0.2, `#378: after the change ${Math.round(f.early.after * 100)}% arrived over 30 min before their booked time`);
  assert.ok(f.actions >= 2, `actions: ${f.actions}`);
  assert.ok(f.complaints >= 4, `complaints: ${f.complaints}`);
  console.log(`events stored on a fresh install: ${stored.events.length}`);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[390, 844], [360, 800], [1280, 800]]) {
  test(`${width} px, a fresh install: the Central walk's Result shows the dated chart with the week-3 change read as a signal (#446)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await page.evaluate(() => { location.hash = '#/process/map-001'; });
    await page.waitForSelector('[data-test="run-chart"] svg');
    const chart = await page.evaluate(() => {
      const box = document.querySelector('[data-test="run-chart"]');
      return {
        points: box.querySelectorAll('[data-test="run-point"]').length,
        after: box.querySelectorAll('[data-test="run-point"][data-side="after"]').length,
        ringed: box.querySelectorAll('[data-test="run-point"][data-run="true"]').length,
        mark: box.querySelectorAll('[data-test="run-mark"]').length,
        markLabel: box.querySelector('[data-test="run-mark-label"]')?.textContent,
        list: [...box.querySelectorAll('[data-test="run-points"] li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()),
        sw: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    assert.ok(chart.points >= 8, `${chart.points} walks on the chart`);
    assert.equal(chart.mark, 1, 'the change is marked');
    assert.equal(chart.markLabel, 'We changed something here');
    assert.ok(chart.after >= 6 && chart.ringed >= 6, `${chart.after} after, ${chart.ringed} meet the rule`);
    assert.match(flat(await page.textContent('[data-test="run-verdict"]')), /^A signal worth a closer look: \d+ of the \d+ walks sit outside the other side's range; the walks after the mark took less time\./);
    // Dated over four weeks: the first walk is 3 weeks or more before the last.
    // Each list line names the walk's time of day since #390 ("Walk 1, 2 Nov, morning: ..."), exactly one of the four.
    const dates = chart.list.map((x) => /Walk \d+, (\d{1,2} \w{3}), (?:morning|midday|afternoon|evening):/.exec(x)[1]);
    const day = (s) => Date.parse(`${s} 2026 UTC`) || Date.parse(`${s} 2026`);
    const span = (day(dates.at(-1)) - day(dates[0])) / 864e5;
    assert.ok(span >= 20 || span < 0, `walks from ${dates[0]} to ${dates.at(-1)}`); // < 0: across a new year
    const firstAfter = chart.list.find((x) => /after the change/.test(x));
    const daysBeforeEnd = (Date.parse(CLOCK) - day(/, (\d{1,2} \w{3}), (?:morning|midday|afternoon|evening):/.exec(firstAfter)[1])) / 864e5;
    assert.ok(daysBeforeEnd > 7 && daysBeforeEnd <= 15, `the change is in week 3 (${firstAfter})`);
    assert.equal(chart.sw, 0, 'no sideways scroll');
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.locator('[data-test="run-chart"]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/polyclinic-month-${width}.png` });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// P18 and P19 (ospeli/ospeli#358 done_when), on the same fresh install: the clinic measures (A1
// Clinics) are shown, non-empty, for Central, Riverside and both; the one-page monthly report (X2)
// opens with all five parts filled in and, once a person has typed the action sentence, prints on
// one A4 page.
test('a fresh install: P18 clinic measures per site and both, and the P19 monthly report on one A4 page', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await setRole(page, 'outpatient-manager');
  // #371: late starts are off by default at Example Polyclinic; this test checks all four measures, so the manager switches them on first.
  await page.evaluate(() => { location.hash = '#/clinics/summary'; });
  await page.waitForSelector('[data-test="site-measures"]');
  await page.evaluate(async () => { const { runCommand } = await import('/app/core/commands.js'); await runCommand(window.ospeli.core, 'ospeli_clinics_late_starts_set', { on: true }, { type: 'human', role: 'outpatient-manager' }); });
  await page.evaluate(() => { location.hash = '#/clinics'; });
  await page.evaluate(() => { location.hash = '#/clinics/summary'; });
  await page.waitForSelector('[data-test="site-measures"] [data-measure="late"]');
  for (const site of ['site-central', 'site-riverside', 'both']) {
    // The four measures; since #395 the long-wait check-in count is a fifth row beside them.
    const vals = await page.locator(`[data-test="site-measures"] [data-site="${site}"] [data-measure]:not([data-measure="long-wait"]) dd`).allInnerTexts();
    assert.equal(vals.length, 4, `${site}: four measures`);
    assert.equal(await page.locator(`[data-test="site-measures"] [data-site="${site}"] [data-measure="long-wait"] dd`).count(), 1, `${site}: the long-wait count`);
    for (const v of vals) assert.ok(v.trim(), `${site}: a value`);
  }
  await page.evaluate(() => { location.hash = '#/month-report?month=2026-11'; });
  await page.waitForSelector('[data-test="month-report"] [data-part="action"]');
  assert.match(await page.innerText('[data-part="longest"]'), /\d+ min before “/);
  assert.match(await page.innerText('[data-part="before-after"]'), /Clinic visit \(Central\)/);
  for (const p of ['seen', 'left']) {
    for (const site of ['site-central', 'site-riverside', 'both']) assert.match(await page.innerText(`[data-part="${p}"] [data-site="${site}"] dd`), /^\d+$/);
  }
  assert.ok(Number(await page.innerText('[data-part="seen"] [data-site="both"] dd')) > 0, 'patients seen');
  await page.fill('#mr-sentence', 'Open the second desk window at 08:15 on clinic mornings');
  await page.click('[data-test="mr-save"]');
  await page.waitForSelector('[data-test="mr-saved"]');
  await page.emulateMedia({ media: 'print' });
  const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true, printBackground: true });
  assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length, 1, 'one A4 page');
  assert.deepEqual(errors, []);
  await context.close();
});
