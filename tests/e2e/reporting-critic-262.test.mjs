// Performance reporting: the Critic's findings on issue #262 (scores 6/10 and 6/10), each as a check
// that fails on the code the Critic scored.
//   1. Scope: the figures are for the whole hospital, so the card title, the print and every CSV
//      row say so, never one site ("Main site").
//   2. Journey: a fresh 390 px profile reaches the report from Journey (a chip to #/reporting).
//   3. The first screen at 390 px shows a figure; definitions open on tap, so the page is short.
//   4. Times on the page are site time, not the device's clock; the CSV carries site-time dates.
//   5. Plain words: a refused note starts with a capital; a target says "example" once.
// Synthetic data only: Example General Hospital is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, openPage, setRole, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-26T18:00:00Z'; // Thursday 26 Nov 2026, 14:00 at the example site (UTC-4)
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
function csvRows(csv) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (q) { if (c === '"' && csv[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  return rows;
}

test('scope: the title, the print view and every CSV row say whole hospital, never one site', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, department: 'whole-hospital' });
  await open(page, 'ops-manager');
  const title = await page.locator('[data-test="flow-report"] h2').textContent();
  assert.match(title, /whole hospital/i, `title: "${title}"`);
  assert.doesNotMatch(title, /Main site/);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-test="csv"]').tap()]);
  const rows = csvRows(await readFile(await download.path(), 'utf8'));
  const site = rows[0].indexOf('Site');
  assert.ok(site >= 0);
  for (const r of rows.slice(1)) {
    assert.match(r[site], /whole hospital/i, `CSV Site column: "${r[site]}"`);
    assert.doesNotMatch(r[site], /Main site/);
  }
  // Dates a person reads, in site time, beside the exact moments.
  assert.equal(rows[1][rows[0].indexOf('First day (site time)')], '16 Nov 2026');
  assert.equal(rows[1][rows[0].indexOf('Last day (site time)')], '22 Nov 2026');
  // The print view's title says the same.
  // The print frame stays a second after Print, long enough to read its title.
  const printed = await page.evaluate(() => {
    document.querySelector('[data-test="print"]').click();
    return document.querySelector('.rp-print-frame')?.contentDocument.querySelector('h1')?.textContent || '';
  });
  assert.match(printed, /whole hospital/i, `print title: "${printed}"`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Journey: a fresh 390 px profile reaches Performance reporting from Journey in one tap', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, department: 'whole-hospital' });
  await page.locator('#dock [data-dock="journey"]').tap();
  await page.waitForSelector('#main .journey');
  const chip = page.locator('#main .journey a[href="#/reporting"]');
  assert.equal(await chip.count(), 1, 'one chip to Performance reporting');
  assert.ok((await chip.evaluate((e) => e.getBoundingClientRect().height)) >= 44);
  await chip.tap();
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/reporting');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height, screens] of [[390, 844, 6], [360, 640, 8]]) {
  test(`${width} px: a figure on the first screen, definitions open on tap, the page at most ${screens} screens`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, department: 'whole-hospital' });
    await open(page, 'ops-manager');
    const fig = await page.locator('[data-test="glance"] [data-test="glance-value"]').first().boundingBox();
    assert.ok(fig, `the first figure is on the first screen (at ${fig && Math.round(fig.y)} px)`);
    assertFitsFirstScreen(fig, height, `the first figure is on the first screen (at ${fig && Math.round(fig.y)} px)`);
    const card = page.locator('[data-test="measure"][data-kpi="bed-turnaround"]');
    const def = card.locator('details.rp-defs');
    assert.equal(await def.count(), 1, 'the definition is behind a tap');
    assert.equal(await def.evaluate((d) => d.open), false, 'closed at first');
    assert.equal(await card.locator('dl').isVisible(), false);
    await def.locator('summary').tap();
    assert.equal(await card.locator('dl').isVisible(), true, 'a tap opens it');
    const tall = await page.evaluate(() => document.documentElement.scrollHeight / window.innerHeight);
    assert.ok(tall <= screens, `the page is ${tall.toFixed(1)} screens long`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('times on the page are site time, whatever the device clock says', async () => {
  // A device set to Tokyo (UTC+9); the site is UTC-4. Thursday 14:00 at the site is 03:00 Friday in Tokyo.
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, department: 'whole-hospital', timezoneId: 'Asia/Tokyo', locale: 'en-GB' });
  await open(page, 'ops-manager');
  await page.locator('[data-period="last-week"]').tap();
  await page.locator('[data-cmd="ospeli_reporting_report_draft"]').tap();
  await page.waitForFunction(() => /Draft/.test(document.querySelector('[data-test="report-status"]')?.textContent || ''));
  const status = await page.locator('[data-test="report-status"]').textContent();
  assert.match(status, /26 Nov 2026, 14:00 site time/, `status: "${status}"`);
  assert.doesNotMatch(status, /27 Nov|03:00/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('plain words: a refused note starts with a capital; a target says "example" once', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, department: 'whole-hospital' });
  await open(page, 'coo');
  await page.locator('[data-period="last-week"]').tap();
  await page.locator('#rp-note').fill('Checked by phone 0771234567');
  await page.locator('[data-cmd="ospeli_reporting_report_check"]').tap();
  await page.waitForSelector('.rp-msg');
  const msg = await page.locator('.rp-msg').textContent();
  assert.match(msg, /^Not saved\. Note looks like/, `message: "${msg}"`);
  const target = await page.locator('[data-test="measure"][data-kpi="bed-turnaround"]').evaluate((c) => [...c.querySelectorAll('.rp-def')].find((d) => d.querySelector('dt')?.textContent === 'Target')?.querySelector('dd')?.textContent || '');
  assert.equal((target.match(/example/gi) || []).length, 1, `target: "${target}"`);
  assert.deepEqual(errors, []);
  await context.close();
});
