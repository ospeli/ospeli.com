// Performance reporting in the app (module reporting, area D4, slice 1): every role with no sideways
// scroll and no console error at 360, 390 and 1280 px; the operations manager's first five minutes on
// a 390 px touch screen (picks a period, reads each measure with its definition and the period
// before, exports the CSV, which holds the same numbers as the read, and marks the report as a
// draft); the COO marks it checked and the page shows the role and time; the manager view at 1280
// px; the guide's flags disappear with the guide off and nothing else changes; an agent's draft waits
// for a person; a role with no rights sees no action button. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-26T18:00:00Z'; // Thursday 14:00 at the example site
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function open(page, role) {
  await setRole(page, role);
  await page.evaluate(() => {
    const x = document.querySelector('.rp');
    if (x) x.dataset.stale = 'true';
    if (location.hash === '#/reporting') location.hash = '#/reporting/_';
    location.hash = '#/reporting';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.rp'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="flow-report"]'); }, role);
}
const run = (page, name, input, role, who = null) => page.evaluate(async ([n, i, r, w]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, w || { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role, who]);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.rp button, .rp a, .rp summary, .rp input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.rp *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const statusText = (page) => page.locator('[data-test="report-status"]').textContent();

for (const width of [360, 390, 1280]) {
  test(`every role renders at ${width} px with no sideways scroll and no console error`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/reporting' });
    for (const role of ['ops-manager', 'coo', 'ward-nurse', 'bed-manager']) {
      await open(page, role);
      for (const p of ['this-week', 'this-month', 'last-week']) {
        await page.locator(`[data-period="${p}"]`).click();
        await page.waitForFunction((x) => document.querySelector(`[data-period="${x}"]`)?.getAttribute('aria-pressed') === 'true', p);
        const o = await noSideways(page);
        assert.ok(o <= 0, `${role} ${p} scrolls sideways by ${o} px`);
      }
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('the operations manager\'s first five minutes on a 390 px touch screen: reads the measures, exports the CSV with the same numbers, marks a draft; the COO marks it checked', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '' });
  await open(page, 'ops-manager');
  // The report and its period come first; every measure shows its definition and the period before.
  assert.match(await page.locator('[data-test="flow-report"] h2').textContent(), /Flow report: Example General Hospital/);
  assert.match(await page.locator('.rp-period-line').textContent(), /Week from Monday 16 Nov 2026/);
  const first = await page.locator('[data-test="flow-report"]').boundingBox();
  assert.ok(first.y < 844, 'the flow report starts on the first screen');
  const m = page.locator('[data-test="measure"][data-kpi="bed-turnaround"]');
  for (const word of ['Counts', 'Out of', 'Leaves out', 'Source', 'How this was counted']) assert.match(await m.textContent(), new RegExp(word));
  assert.match(await m.locator('[data-test="before"]').textContent(), /^Period before: /);
  assert.deepEqual(await phoneProblems(page), [], 'phone rules');
  // The CSV is made on the device and holds the same numbers as the read.
  const read = await run(page, 'ospeli_reporting_report_get', { siteId: 'site-main', period: 'last-week' }, 'ops-manager');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-test="csv"]').tap()]);
  assert.equal(download.suggestedFilename(), `${read.reportId}.csv`);
  const csv = await readFile(await download.path(), 'utf8');
  assert.equal(csv, read.csv, 'the exported file is the report read, byte for byte');
  const turn = read.measures.find((x) => x.id === 'bed-turnaround');
  assert.equal(await m.locator('[data-test="value"]').textContent(), turn.display);
  // Print opens a print view of the report alone and leaves no error.
  await page.locator('[data-test="print"]').tap();
  // Mark as draft, then the COO checks it.
  await page.locator('[data-cmd="ospeli_reporting_report_draft"]').tap();
  await page.waitForFunction(() => /Draft/.test(document.querySelector('[data-test="report-status"]')?.textContent || ''));
  await open(page, 'coo');
  await page.locator('#rp-note').fill('Week figures read against the bed board');
  await page.locator('[data-cmd="ospeli_reporting_report_check"]').tap();
  await page.waitForFunction(() => /Checked/.test(document.querySelector('[data-test="report-status"]')?.textContent || ''));
  assert.match(await statusText(page), /Checked by COO, /);
  assert.equal(await page.locator('[data-cmd="ospeli_reporting_report_check"]').count(), 0, 'nothing left to check');
  // A running period cannot be checked: the page says so instead of a button.
  await page.locator('[data-period="this-week"]').tap();
  await page.waitForSelector('[data-test="check-later"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the manager view at 1280 px: measures two to a row, guide flags go with the guide off and nothing else changes', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, path: '' });
  await open(page, 'ops-manager');
  const boxes = await page.locator('.rp-group').first().locator('[data-test="measure"]').evaluateAll((els) => els.slice(0, 2).map((e) => e.getBoundingClientRect().top));
  assert.equal(Math.round(boxes[0]), Math.round(boxes[1]), 'two measures side by side');
  // A hand-made quiet week: this week so far has few cases, so the guide flags at least one.
  await page.locator('[data-period="this-week"]').click();
  await page.waitForFunction(() => document.querySelector('[data-period="this-week"]')?.getAttribute('aria-pressed') === 'true' && /so far/.test(document.querySelector('.rp-period-line')?.textContent || ''));
  const values = () => page.locator('[data-test="value"]').allTextContents();
  const before = await values();
  const flags = await page.locator('[data-test="too-few"]').count();
  const read = await run(page, 'ospeli_reporting_report_get', { siteId: 'site-main', period: 'this-week' }, 'ops-manager');
  assert.equal(flags, read.tooFew.length);
  await page.locator('[data-cmd="ospeli_reporting_guide_set"]').click();
  await page.waitForFunction(() => /Guide: off/.test(document.querySelector('[data-test="guide"] h2')?.textContent || ''));
  assert.equal(await page.locator('[data-test="too-few"]').count(), 0);
  assert.deepEqual(await values(), before, 'the same values with the guide off');
  await page.locator('[data-cmd="ospeli_reporting_guide_set"]').click();
  await page.waitForFunction(() => /Guide: on/.test(document.querySelector('[data-test="guide"] h2')?.textContent || ''));
  assert.deepEqual(errors, []);
  await context.close();
});

test('an agent\'s draft waits for a person on the page; a role with no rights sees no action button', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '' });
  await open(page, 'ward-nurse');
  assert.equal(await page.locator('.rp [data-cmd]').count(), 0, 'no action buttons for a ward nurse');
  assert.match(await page.locator('[data-test="who-checks"]').textContent(), /Operations manager or COO can mark this report checked/);
  const wards = await page.evaluate(async () => (await window.ospeli.core.listEntities('ward')).map((w) => w.id));
  await run(page, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run(page, 'ospeli_agents_add', { name: 'report-bot', role: 'ops-manager', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'ops-manager', agent: 'report-bot' };
  const p = await run(page, 'ospeli_reporting_report_draft', { siteId: 'site-main', period: 'last-week' }, null, bot);
  assert.equal(p.status, 'proposed');
  const sign = await run(page, 'ospeli_reporting_report_check', { siteId: 'site-main', period: 'last-week' }, null, bot);
  assert.equal(sign.error, 'forbidden', 'an agent cannot mark a report checked');
  await open(page, 'ops-manager');
  await page.waitForSelector('[data-test="proposals"] [data-proposal]');
  assert.match(await page.locator('[data-test="proposals"]').textContent(), /Mark the flow report for last week as a draft/);
  assert.match(await statusText(page), /Not started/, 'nothing written until a person accepts');
  assert.deepEqual(errors, []);
  await context.close();
});
