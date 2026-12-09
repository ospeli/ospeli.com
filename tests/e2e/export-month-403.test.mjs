// ospeli/ospeli#403 on screen (polyclinic practice manager re-review, round 2, 6 Dec 2026). With the
// clock on 12 Jan 2027 and Example Polyclinic's example month (P21):
//  - the Data page's "Save the month (CSV)" offers a month, by default the one the report opens on,
//    and the PDF link opens the report for that same month; choosing December 2026, the file's "Both
//    sites" patients seen and left before being seen equal the report page's parts 3 and 4, and its
//    longest wait and before and after lines are the report's parts 1 and 2;
//  - Clinic day shows the four measures (and patients seen) for a chosen month, row for row the CSV.
// Screenshots at 360, 390 and 1280 px when OSPELI_SHOTS names a folder. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, setRole } from './helpers.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null;
const CLOCK = '2027-01-12T18:00:00Z'; // Tuesday 14:00 at the example site (UTC-4)
const MONTH = '2026-12';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// RFC 4180, as in owner-export-361 (not imported: importing a test file would run its tests too).
function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"' && f === '') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { /* the \n ends the record */ }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
function sections(rows) {
  const out = {}; let cur = null;
  for (const r of rows) {
    if (r.length === 1 && r[0] === '') { cur = null; continue; }
    if (!cur) { cur = { header: null, rows: [] }; out[r[0]] = cur; continue; }
    if (!cur.header) cur.header = r; else cur.rows.push(Object.fromEntries(cur.header.map((k, i) => [k, r[i]])));
  }
  return out;
}

async function open(width, height) {
  const opened = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await setRole(opened.page, 'outpatient-manager');
  // #371: late starts are off by default at Example Polyclinic; this file checks them row for row, so switch them on.
  await opened.page.evaluate(async () => { const { runCommand } = await import('/app/core/commands.js'); await runCommand(window.ospeli.core, 'ospeli_clinics_late_starts_set', { on: true }, { type: 'human', role: 'outpatient-manager' }); });
  return opened;
}

async function saveCsv(page) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-test="month-csv"]')]);
  const file = join(tmpdir(), `export-month-403-${process.pid}-${Date.now()}.csv`);
  await download.saveAs(file);
  return { name: download.suggestedFilename(), s: sections(parseCsv(readFileSync(file, 'utf8').slice(1))) };
}

const waitWords = (sec) => (sec === '' ? 'not enough data yet' : Number(sec) < 60 ? 'under 1 min' : `${Math.round(Number(sec) / 60)} min`);

for (const [width, height] of [[390, 844], [360, 800], [1280, 860]]) {
  test(`done_when (#403) at ${width} px: the CSV offers the report's month, December's file equals the report, and Clinic day shows December row for row`, async () => {
    const { context, page, errors } = await open(width, height);
    await page.evaluate(() => { location.hash = '#/data'; });
    await page.waitForSelector('[data-test="month-pick"] option', { state: 'attached' });

    // The month on offer is the one the report opens on, and the link opens the report for it.
    const reportDefault = await page.evaluate(async () => {
      const { defaultMonth } = await import('/app/core/month-report-actions.js');
      const ents = await window.ospeli.core.listEntities();
      return defaultMonth(window.ospeli.core.now(), ents.find((e) => e.type === 'site').utcOffsetMinutes);
    });
    assert.equal(await page.inputValue('[data-test="month-pick"]'), reportDefault);
    assert.equal(await page.getAttribute('[data-test="month-report-link"]', 'href'), `#/month-report?month=${reportDefault}`);
    const offered = await page.locator('[data-test="month-pick"] option').evaluateAll((os) => os.map((o) => o.value));
    assert.ok(offered.includes(MONTH), 'December 2026 is offered');

    // December, chosen.
    await page.selectOption('[data-test="month-pick"]', MONTH);
    assert.equal((await page.innerText('[data-test="month-which"]')).trim(), 'December 2026');
    assert.equal(await page.getAttribute('[data-test="month-report-link"]', 'href'), `#/month-report?month=${MONTH}`);
    const pick = await page.locator('[data-test="month-pick"]').boundingBox();
    assert.ok(pick.height >= 44, 'month picker tap target');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll (Data)');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.locator('[data-test="month-export"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/data-month-${width}.png` }); }

    const { name, s } = await saveCsv(page);
    assert.equal(name, 'ospeli-month-2026-12-01-to-2026-12-31.csv');
    // The status line is written after the file is handed over and the export is logged: wait for it.
    await page.waitForFunction(() => /Saved on this device/.test(document.querySelector('[data-test="month-status"]')?.textContent || ''));
    assert.match(await page.innerText('[data-test="month-status"]'), /Saved on this device: December 2026, 2026-12-01 to 2026-12-31/);
    const rows = s['Clinic measures'].rows;
    assert.equal(s['Clinic measures'].header[1], 'Patients seen');

    // The report page the link opens, for the same month.
    await page.click('[data-test="month-report-link"]');
    await page.waitForSelector('[data-test="month-report"] [data-part="seen"] [data-site="both"] dd');
    assert.match(await page.innerText('[data-test="month-report"] h2'), /December 2026/);
    const sids = await page.locator('[data-part="seen"] [data-site]').evaluateAll((els) => els.map((e) => [e.dataset.site, e.querySelector('dt').textContent]));
    assert.deepEqual(sids.map(([, n]) => n), rows.map((r) => r.Site), 'the same sites, in the same order');
    for (const [sid, site] of sids) {
      const r = rows.find((y) => y.Site === site);
      assert.equal(await page.innerText(`[data-part="seen"] [data-site="${sid}"] dd`), r['Patients seen'], `${site}: patients seen, report = CSV`);
      assert.equal(await page.innerText(`[data-part="left"] [data-site="${sid}"] dd`), r['Left before being seen'], `${site}: left before being seen, report = CSV`);
    }
    assert.ok(Number(rows.find((y) => y.Site === 'Both sites')['Patients seen']) > 0);
    // Part 1 and part 2, the same words.
    const lw = s['Longest wait'].rows[0];
    // Every line of the report's part 1 (one, or before and after the change since #410), in order.
    assert.equal((await page.locator('[data-part="longest"] [data-test="mr-longest"]').allInnerTexts()).map((t) => t.trim()).join(' '), lw['In the report']);
    const baLines = await page.locator('[data-part="before-after"] li').allInnerTexts();
    assert.equal(baLines.length, s['Before and after the change'].rows.length);
    for (const [i, x] of s['Before and after the change'].rows.entries()) {
      assert.ok(baLines[i].startsWith(x.Map), `${x.Map}: the report's line`);
      assert.ok(baLines[i].includes(x['What the chart says']), `${x.Map}: the same verdict words`);
      assert.match(baLines[i], new RegExp(`median of ${x['Before: walks']} walks?\\)`), `${x.Map}: before walks`);
    }

    // Clinic day, the same month: the four measures and patients seen, row for row the CSV's.
    await page.evaluate(() => { location.hash = '#/clinics/summary'; });
    await page.waitForSelector('[data-test="site-measures"] [data-test="sm-for-month"]');
    await page.click('[data-test="sm-for-month"]');
    await page.waitForSelector('[data-test="sm-month"]');
    assert.equal(await page.inputValue('[data-test="sm-month"]'), reportDefault, 'Clinic day opens on the report\'s month too');
    await page.selectOption('[data-test="sm-month"]', MONTH);
    await page.waitForFunction(() => /December 2026/.test(document.querySelector('#cl-sm-h')?.textContent || ''));
    const cols = page.locator('[data-test="site-measures"] [data-site]');
    assert.equal(await cols.count(), rows.length);
    for (let i = 0; i < rows.length; i++) {
      const col = cols.nth(i); const r = rows[i];
      const dd = async (k) => (await col.locator(`[data-measure="${k}"] dd`).innerText()).trim();
      assert.equal((await col.locator('h3').innerText()).trim(), r.Site);
      assert.equal(await dd('wait'), waitWords(r['Median wait to be seen (seconds)']), `${r.Site}: wait`);
      assert.equal(await dd('missed'), r['Missed appointments'], `${r.Site}: missed`);
      assert.equal(await dd('left'), r['Left before being seen'], `${r.Site}: left`);
      assert.equal(await dd('late'), r['Late clinic starts'], `${r.Site}: late starts`);
      assert.equal(await dd('seen'), r['Patients seen'], `${r.Site}: patients seen`);
    }
    const tap = await page.locator('[data-test="sm-for-day"]').boundingBox();
    assert.ok(tap.height >= 44, 'day/month tap target');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll (Clinic day)');
    if (SHOTS) { await page.locator('[data-test="site-measures"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/clinic-day-month-${width}.png` }); }
    // Back to the day: the day's card as before, no patients seen line.
    await page.click('[data-test="sm-for-day"]');
    await page.waitForFunction(() => !document.querySelector('[data-test="sm-month"]'));
    assert.equal(await page.locator('[data-test="site-measures"] [data-measure="seen"]').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
