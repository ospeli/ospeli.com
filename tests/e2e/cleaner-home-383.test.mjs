// ospeli/ospeli#383 (hospitality re-review, 6 Dec): a cleaner at Example Polyclinic cold-opens on
// the cleaning board ("My team's jobs"), with a short menu of 3 pages or fewer and no patient counts;
// the polyclinic's task board shows no bed turnaround or transport measure. Example General Hospital
// is as before. Persona: a cleaner, phone in one hand, 390 px (and 360 px). Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning clinics running
const drawn = (page) => page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
async function go(page, hash) {
  const n = await drawn(page);
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([x, was]) => document.documentElement.dataset.route === x && Number(document.documentElement.dataset.drawn || 0) > was, [hash, n]);
}
async function coldOpen(page) {
  await page.goto(env.appUrl);
  await page.waitForSelector('html[data-ready="true"]');
}
async function chooseRole(page, role) {
  await go(page, '#/me');
  if ((await page.evaluate(() => document.documentElement.dataset.role)) === role) return;
  const n = await drawn(page);
  await page.selectOption('#role-select', role);
  await page.waitForFunction(([r, was]) => document.documentElement.dataset.role === r && Number(document.documentElement.dataset.drawn || 0) > was && document.querySelector('#main [data-test="me-role"]'), [role, n]);
}
// Words of Now's patient flow (booked, waiting, with the clinician) and patient counts in general.
const PATIENT_COUNTS = /\bbooked\b|with the clinician|\d+\s+patients?\b|patients? waiting/i;

for (const [width, height] of [[390, 844], [360, 800]]) {
  test(`${width}x${height}: done_when 1: a cleaner at Example Polyclinic cold-opens on My team's jobs, 3 pages or fewer, no patient counts`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await chooseRole(page, 'cleaner');
    assert.match(await page.textContent('#main [data-test="me-role-home-words"]'), /First screen: My team's jobs/);
    await coldOpen(page);
    const route = await page.evaluate(() => document.documentElement.dataset.route);
    assert.notEqual(route, '#/home', 'the cleaner does not open on Now');
    assert.equal(route, '#/support');
    await page.waitForSelector('.mod-support[data-screen="jobs"][data-role="cleaner"]');
    assert.equal(await page.locator('#main [data-test="now-flow"]').count(), 0, 'no clinic flow strip');
    const text = await page.textContent('#main');
    assert.doesNotMatch(text, PATIENT_COUNTS, 'no patient counts on the cleaner\'s first screen');
    // Journey: the short menu, then "All pages" closed.
    await go(page, '#/journey');
    const mine = await page.locator('#main [data-test="journey-mine"] .j-chip:visible').evaluateAll((as) => as.map((a) => a.dataset.module));
    assert.ok(mine.length >= 1 && mine.length <= 3, `the cleaner's menu: ${mine}`);
    assert.equal(mine[0], 'support');
    for (const id of ['beds', 'maternity', 'critical-care']) assert.ok(!mine.includes(id), id);
    assert.equal(await page.locator('#main [data-test="all-pages"]').evaluate((d) => d.open), false, 'All pages starts closed');
    assert.equal(await page.locator('#main .journey .j-chip:visible').count(), mine.length, 'only the short menu shows');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390x844: done_when 2: at Example Polyclinic the task board shows no bed turnaround or transport measure', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
  await chooseRole(page, 'ops-manager');
  await go(page, '#/support/board');
  await page.waitForSelector('#main .sup-kpis .sup-kpi');
  const kpis = await page.locator('#main .sup-kpis .sup-kpi').evaluateAll((ds) => ds.map((d) => d.dataset.kpi));
  assert.ok(kpis.includes('cleanliness-audit-score'), `measures: ${kpis}`);
  assert.ok(!kpis.includes('support-bed-turnaround'), 'no bed turnaround');
  assert.ok(!kpis.includes('porter-request-to-done'), 'no transport measure');
  assert.doesNotMatch(await page.textContent('#main #sup-kpi-h + p + .sup-kpis'), /Bed turnaround|Transport request/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('390x844: Example General Hospital is as before: the board keeps all three job measures; the cleaner has no role home', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK });
  await chooseRole(page, 'support-supervisor');
  await go(page, '#/support/board');
  await page.waitForSelector('#main .sup-kpis .sup-kpi');
  const kpis = await page.locator('#main .sup-kpis .sup-kpi').evaluateAll((ds) => ds.map((d) => d.dataset.kpi));
  assert.deepEqual(kpis, ['support-bed-turnaround', 'porter-request-to-done', 'cleanliness-audit-score']);
  await chooseRole(page, 'cleaner');
  assert.equal(await page.locator('#main [data-test="me-show-all"]').count(), 0);
  await go(page, '#/journey');
  assert.equal(await page.locator('#main [data-test="journey-mine"]').count(), 0, 'no short menu at the hospital');
  assert.deepEqual(errors, []);
  await context.close();
});
