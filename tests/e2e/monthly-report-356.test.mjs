// Pilot pack P19 (ospeli/ospeli#356): the one-page monthly report for the polyclinic owner.
// done_when: a synthetic month prints one A4 page with all five parts; with AI off it still prints.
// Example Polyclinic's month of example data (P21) on a fresh install; the outpatient manager opens
// #/month-report?month=2026-11, sees the five parts (longest wait and where, before and after,
// patients seen and left unseen per site and both, the action sentence), cannot print until a
// person has typed and saved the sentence, saves it (kept as an action from the monthly report),
// and the page prints, AI helpers off, as one A4 page with all five parts. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-08T14:20:00Z'; // Tuesday 10:20 at the example site (UTC-4)
const SHOTS = join(process.env.OSPELI_SHOTS || tmpdir(), 'monthly-report-356'); // a writable folder on any machine (#428)
const PARTS = ['longest', 'before-after', 'seen', 'left', 'action'];
const SENTENCE = 'Open the second desk window at 08:15 on clinic mornings';
const pdfPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;

async function open(width, height, month = '2026-11') {
  const o = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await setRole(o.page, 'outpatient-manager');
  await o.page.evaluate((m) => { location.hash = `#/month-report${m ? `?month=${m}` : ''}`; }, month);
  await o.page.waitForSelector('[data-test="month-report"] [data-part="action"]');
  return o;
}

test('done_when (#356): a synthetic month prints one A4 page with all five parts; with AI off it still prints', async () => {
  const { context, page, errors } = await open(1280, 900);
  assert.match(await page.innerText('[data-test="month-report"] h2'), /November 2026/);
  // Five parts, each filled in from the month's data.
  for (const p of PARTS) assert.equal(await page.locator(`[data-test="month-report"] [data-part="${p}"]`).count(), 1, `part ${p}`);
  assert.match(await page.innerText('[data-part="longest"]'), /min before “Seen by a doctor”.*Clinic visit \(Central\)/s);
  assert.match(await page.innerText('[data-part="before-after"]'), /Clinic visit \(Central\).*before: .*after: /s);
  for (const p of ['seen', 'left']) {
    const t = await page.innerText(`[data-part="${p}"]`);
    assert.match(t, /Central site\s*\d+/); assert.match(t, /Riverside site\s*\d+/); assert.match(t, /Both sites\s*\d+/);
  }
  // The figures are the shared calculation's (P18), for the same month.
  const want = await page.evaluate(async () => {
    const { monthReportData } = await import('/app/modules/monthly-report.js');
    const core = window.ospeli.core;
    const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps', null)]);
    return monthReportData(events, { month: '2026-11', entities, maps: maps?.maps || [], now: core.now() });
  });
  assert.equal(await page.innerText('[data-part="seen"] [data-site="both"] dd'), String(want.both.seen));
  assert.equal(await page.innerText('[data-part="left"] [data-site="both"] dd'), String(want.both.leftUnseen));

  // AI helpers are off (the default), and nothing on the report needs them.
  const dial = await page.evaluate(async () => {
    const { runCommand } = await import('/app/core/commands.js');
    return (await runCommand(window.ospeli.core, 'ospeli_agents_list', {}, { type: 'human', role: 'outpatient-manager' })).dial;
  });
  assert.notEqual(dial, 'advise', 'AI helpers off');

  // Print waits for the sentence a person types.
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await page.click('[data-test="mr-print"]');
  assert.equal(await page.evaluate(() => window.__printed), 0, 'no print before the sentence is saved');
  await page.waitForFunction(() => /Type and save the action sentence first/.test(document.querySelector('[data-test="mr-print-note"]')?.textContent || ''));
  await page.fill('#mr-sentence', SENTENCE);
  await page.click('[data-test="mr-save"]');
  await page.waitForSelector('[data-test="mr-saved"]');
  assert.equal((await page.innerText('[data-test="mr-saved"]')).trim(), SENTENCE);
  // Kept as an action from the monthly report: it is still there after the app is opened again.
  await page.reload();
  await page.waitForSelector('[data-test="mr-saved"]');
  assert.equal((await page.innerText('[data-test="mr-saved"]')).trim(), SENTENCE);
  const saved = await page.evaluate(async () => {
    const { runCommand } = await import('/app/core/commands.js');
    return (await runCommand(window.ospeli.core, 'ospeli_actions_list', { sourceKind: 'report', sourceId: 'month-202611' }, { type: 'human', role: 'outpatient-manager' })).actions.map((a) => a.title);
  });
  assert.deepEqual(saved, [SENTENCE]);
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await page.click('[data-test="mr-print"]');
  assert.equal(await page.evaluate(() => window.__printed), 1, 'Print opens the browser\'s print');

  // The print: the report alone (no bars, buttons or form), all five parts, one A4 page.
  await page.emulateMedia({ media: 'print' });
  const shown = await page.evaluate((parts) => {
    const vis = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
    return {
      parts: parts.map((p) => vis(document.querySelector(`[data-part="${p}"]`))),
      bars: ['.topbar', '.dock', '[data-test="mr-print"]', '#mr-sentence', '.mr-nav'].map((s) => vis(document.querySelector(s))),
      sentence: vis(document.querySelector('[data-test="mr-saved"]')),
    };
  }, PARTS);
  assert.deepEqual(shown.parts, PARTS.map(() => true), 'all five parts print');
  assert.deepEqual(shown.bars, [false, false, false, false, false], 'no bars, buttons or form on paper');
  assert.ok(shown.sentence, 'the sentence prints');
  const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true, printBackground: true });
  assert.equal(pdfPages(pdf), 1, 'one A4 page');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the current month by default; a front-desk role sees the report but does not type the sentence', async () => {
  const { context, page, errors } = await open(390, 844, null);
  assert.match(await page.innerText('[data-test="month-report"] h2'), /December 2026/);
  assert.match(await page.innerText('[data-test="month-report"]'), /so far/);
  for (const p of PARTS) assert.equal(await page.locator(`[data-part="${p}"]`).count(), 1, `part ${p}`);
  // The front desk sees the report, not the box: the sentence is typed by a manager.
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/month-report?month=2026-11'; });
  await page.waitForSelector('[data-test="month-report"] [data-part="action"]');
  assert.equal(await page.locator('#mr-sentence').count(), 0);
  assert.match(await page.innerText('[data-part="action"]'), /typed by the Outpatient manager/);
  await page.evaluate(() => { location.hash = '#/month-report'; });
  await page.waitForFunction(() => /December 2026/.test(document.querySelector('[data-test="month-report"] h2')?.textContent || ''));
  // The month before is one tap away.
  await page.click('[data-test="mr-prev"]');
  await page.waitForFunction(() => /November 2026/.test(document.querySelector('[data-test="month-report"] h2')?.textContent || ''));
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [390, 844], [1280, 900]]) {
  test(`${width} px: no sideways scroll; touch targets 44 px; screenshot`, async () => {
    const { context, page, errors } = await open(width, height);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    const small = await page.evaluate(() => [...document.querySelectorAll('#main button, #main a, #main input, #main textarea')]
      .filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 80)));
    assert.deepEqual(small, []);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/monthly-report-${width}.png`, fullPage: true });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
