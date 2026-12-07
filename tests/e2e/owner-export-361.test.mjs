// Pilot pack P24 (ospeli/ospeli#361): export for the owner. On the Data page, one tap saves the month
// (walks, clinic measures, actions) as one CSV file on the device. done_when: the file opens in a
// spreadsheet with the same totals as P18. On a fresh install of Example Polyclinic (the P21 month
// seed), the download is parsed with a real CSV parser (quotes, doubled quotes, commas and line
// breaks inside quotes) and its per-site and both-sites figures (seen, missed, left unseen, late
// starts, median wait) must equal clinicMeasures for the same month; its walk and action rows must
// equal the stored ones for that month. The month is the one-page report's (P19): the same calendar
// month (monthBounds, defaultMonth), and the CSV's patients seen and left unseen equal the report's for
// it. Also: UTF-8 with a byte order mark, formula-safe cells, and the PDF link opens the real report
// for that same month. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, setRole } from './helpers.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null;
// Thursday 10:20 at the example site (UTC-4), 3 December: in the first 7 days of a month the report's
// month is the one just ended, November 2026. The seed's four weeks (from 5 Nov) reach into December,
// so the walks of 1 to 3 December must be left out of November's file.
const CLOCK = '2026-12-03T14:20:00Z';
const MONTH = '2026-11';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// RFC 4180: fields split by commas, records by CRLF or LF; a quoted field may hold commas, line
// breaks and doubled quotes. Returns rows of strings.
export function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"' && f === '') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { /* the \n ends the record */ }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
test('the parser itself: quotes, doubled quotes, commas and line breaks inside quotes', () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi""","x\r\ny"\r\n,1\r\n'), [['a', 'b, c', 'say "hi"', 'x\r\ny'], ['', '1']]);
});

// The sections of the file: a title row, a header row, rows, an empty row before the next title.
function sections(rows) {
  const out = {}; let cur = null;
  for (const r of rows) {
    if (r.length === 1 && r[0] === '') { cur = null; continue; }
    if (!cur) { cur = { header: null, rows: [] }; out[r[0]] = cur; continue; }
    if (!cur.header) cur.header = r; else cur.rows.push(Object.fromEntries(cur.header.map((k, i) => [k, r[i]])));
  }
  return out;
}

async function openData(width, height) {
  const opened = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await setRole(opened.page, 'outpatient-manager');
  await opened.page.evaluate(() => { location.hash = '#/data'; });
  await opened.page.waitForSelector('[data-test="import-choose"]');
  return opened;
}

test('done_when (#361): one tap saves the month as CSV with the same totals as P18, and the stored walks and actions', async () => {
  const { context, page, errors } = await openData(390, 844);
  // #371: late-start figures are off by default at Example Polyclinic; the manager switches them on at
  // both sites first, so the file's late starts can be checked against P18 as before.
  await page.evaluate(async () => {
    const { runCommand } = await import('/app/core/commands.js');
    for (const siteId of ['site-central', 'site-riverside']) await runCommand(window.ospeli.core, 'ospeli_clinics_late_starts_set', { siteId, on: true }, { type: 'human', role: 'outpatient-manager' });
  });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-test="month-csv"]')]);
  assert.match(download.suggestedFilename(), /^ospeli-month-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d\.csv$/);
  const file = join(tmpdir(), `owner-export-${process.pid}.csv`);
  await download.saveAs(file);
  const bytes = readFileSync(file);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 with a byte order mark');
  const text = bytes.toString('utf8').slice(1);
  assert.match(text, /\r\n/, 'CRLF line ends');
  const s = sections(parseCsv(text));
  for (const k of ['Clinic measures', 'Walks', 'Actions']) assert.ok(s[k], `section ${k}`);
  const about = Object.fromEntries(s['Ospeli: the month for the owner'].rows.map((r) => [r.What, r.Value]));

  // What the app's own records say, read separately in the page.
  const want = await page.evaluate(async () => {
    const core = window.ospeli.core;
    const { clinicMeasures } = await import('/app/core/clinic-measures.js');
    const { slotCatalogue } = await import('/app/core/slots.js');
    const { MODULE_PACKS } = await import('/app/core/modules.js');
    const { monthBounds, defaultMonth } = await import('/app/modules/monthly-report.js');
    const { walkRecords } = await import('/app/core/walk.js');
    const { deriveActions } = await import('/app/core/actions.js');
    const [events, ents, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps', null)]);
    const off = ents.find((e) => e.type === 'site').utcOffsetMinutes;
    const month = defaultMonth(core.now(), off);
    const b = monthBounds(month, off);
    const from = Date.parse(b.from); const to = Date.parse(b.to);
    const m = clinicMeasures(events, { from, to, entities: ents, offsetMinutes: off, catalogue: slotCatalogue(MODULE_PACKS, null) });
    const sites = ents.filter((e) => e.type === 'site').map((x) => ({ id: x.id, name: x.name }));
    const all = (maps?.maps || []).flatMap((mp) => walkRecords(mp));
    const inMonth = (iso) => Date.parse(iso) >= from && Date.parse(iso) < to;
    const acts = deriveActions(events).all;
    const openIn = acts.filter((a) => Date.parse(a.createdAt) < to && !(a.doneAt && Date.parse(a.doneAt) < from) && !(a.droppedAt && Date.parse(a.droppedAt) < from));
    const day = (t) => new Date(t + off * 60e3).toISOString().slice(0, 10);
    return { month, label: b.label, sites, bySite: m.bySite, both: m.both, fromDay: day(from), toDay: day(Math.min(to - 1, Date.parse(core.now()))),
      walksStored: all.length, walksInMonth: all.filter((r) => inMonth(r.startedAt)).length,
      walkIds: all.filter((r) => inMonth(r.startedAt)).map((r) => String(r.id).replace(/@.*$/, '')).sort(),
      actionsStored: acts.length, actionsInMonth: openIn.length, actionIds: openIn.map((a) => a.id) };
  });
  // The report's month: the calendar month just ended, 1 to 30 November at the site.
  assert.equal(want.month, MONTH);
  assert.equal(about.Month, 'November 2026');
  assert.equal(about.From, '2026-11-01');
  assert.equal(about.To, '2026-11-30');
  assert.equal(about.From, want.fromDay);
  assert.equal(about.To, want.toDay);
  assert.deepEqual(want.sites.map((x) => x.id), ['site-central', 'site-riverside']);

  const rows = s['Clinic measures'].rows;
  const expect = [...want.sites.map((x) => [x.name, want.bySite[x.id]]), ['Both sites', want.both]];
  assert.equal(rows.length, expect.length, 'one row per site and one for both');
  for (const [name, m] of expect) {
    const r = rows.find((x) => x.Site === name);
    assert.ok(r, `a row for ${name}`);
    assert.ok(m.seen > 0 && m.missed > 0 && m.lateStarts > 0, `${name}: the month seed gives real figures ${JSON.stringify(m)}`);
    assert.equal(Number(r['Patients in the median']), m.seen, `${name}: seen`);
    assert.equal(Number(r['Patients seen']), m.seen + m.noTimes, `${name}: seen, with and without times`);
    assert.equal(Number(r['Missed appointments']), m.missed, `${name}: missed`);
    assert.equal(Number(r['Left before being seen']), m.leftUnseen, `${name}: left unseen`);
    assert.equal(Number(r['Late clinic starts']), m.lateStarts, `${name}: late starts`);
    assert.equal(Number(r['Median wait to be seen (seconds)']), m.waitToBeSeenMedianSec, `${name}: median wait (s)`);
    assert.equal(Number(r['Median wait to be seen (min)']), Math.round(m.waitToBeSeenMedianSec / 60), `${name}: median wait (min)`);
  }
  // A spreadsheet's own sum of the two sites gives the both-sites count.
  for (const k of ['Patients seen', 'Patients in the median', 'Missed appointments', 'Left before being seen', 'Late clinic starts']) {
    assert.equal(Number(rows[0][k]) + Number(rows[1][k]), Number(rows[2][k]), `${k}: sites add up to both`);
  }

  // Walks and actions: one row each for the month, as stored (the seed's December walks left out).
  assert.ok(want.walksInMonth >= 8, `${want.walksInMonth} of ${want.walksStored} walks in the month`);
  assert.ok(want.walksInMonth <= want.walksStored);
  assert.equal(s.Walks.rows.length, want.walksInMonth, 'walk rows');
  assert.deepEqual(s.Walks.rows.map((r) => r.Walk).sort(), want.walkIds, 'the month\'s walks, each once');
  for (const r of s.Walks.rows) {
    assert.match(r.Date, /^\d{4}-\d\d-\d\d$/); assert.match(r['Start time'], /^\d\d:\d\d$/);
    assert.match(r['Start to finish (min)'], /^\d+$/); assert.match(r['Wait to be seen (min)'], /^\d+$/);
    assert.ok(r.Date >= want.fromDay && r.Date <= want.toDay);
  }
  assert.ok(want.actionsInMonth >= 2);
  assert.equal(want.actionsInMonth, want.actionsStored, 'the seed\'s actions are all open in November');
  assert.equal(s.Actions.rows.length, want.actionsInMonth, 'action rows');
  assert.deepEqual(s.Actions.rows.map((r) => r.Action), want.actionIds);
  assert.ok(s.Actions.rows.every((r) => r['Owner (role)'] && !/^[=+\-@]/.test(r.What)));

  // Recorded in the audit trail by role, with counts; nothing else sent.
  const audit = await page.evaluate(async () => (await window.ospeli.core.auditLog()).filter((e) => e.action === 'month.exported'));
  assert.equal(audit.length, 1);
  assert.equal(audit[0].detail.walks, want.walksInMonth);
  assert.match(await page.innerText('[data-test="month-status"]'), /Saved on this device: November 2026, 2026-11-01 to 2026-11-30/);

  // The report and the CSV say the same: patients seen and left unseen, per site and both, for the
  // same month, from P19's own data and from the report page the PDF link opens.
  const report = await page.evaluate(async (month) => {
    const { monthReportData } = await import('/app/modules/monthly-report.js');
    const core = window.ospeli.core;
    const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps', null)]);
    return monthReportData(events, { month, entities, maps: maps?.maps || [], now: core.now() });
  }, MONTH);
  const fromReport = [...report.sites.map((x) => [x.id, x.name, x]), ['both', 'Both sites', report.both]];
  for (const [, name, x] of fromReport) {
    const r = rows.find((y) => y.Site === name);
    assert.ok(x.seen > 0, `${name}: the report has patients seen`);
    assert.equal(Number(r['Patients seen']), x.seen, `${name}: seen, CSV = report`);
    assert.equal(Number(r['Left before being seen']), x.leftUnseen, `${name}: left unseen, CSV = report`);
  }
  assert.equal(await page.getAttribute('[data-test="month-report-link"]', 'href'), `#/month-report?month=${MONTH}`);
  await page.click('[data-test="month-report-link"]');
  await page.waitForSelector('[data-test="month-report"] [data-part="seen"] [data-site="both"] dd');
  assert.match(await page.innerText('[data-test="month-report"] h2'), /November 2026/);
  for (const [sid, name] of fromReport) {
    const r = rows.find((y) => y.Site === name);
    assert.equal(await page.innerText(`[data-part="seen"] [data-site="${sid}"] dd`), r['Patients seen'], `${name}: seen on the report page`);
    assert.equal(await page.innerText(`[data-part="left"] [data-site="${sid}"] dd`), r['Left before being seen'], `${name}: left unseen on the report page`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('formula-looking text is written safe: a leading apostrophe, quoted where needed', async () => {
  const { context, page, errors } = await openData(1280, 860);
  const out = await page.evaluate(async () => {
    const { csvCell, ownerExport } = await import('/app/core/owner-export.js');
    const core = window.ospeli.core;
    const ev = (await core.events()).map((e) => (e.type === 'action.created' && e.subject === 'act-00001' ? { ...e, data: { ...e.data, title: '=HYPERLINK("x","y"), then +1' } } : e));
    const res = ownerExport({ events: ev, maps: [], entities: await core.listEntities(), now: core.now() });
    return { cells: ['=1+1', '+1', '-2', '@SUM(A1)', 'plain', 'a,b', 'say "hi"', -3, null].map(csvCell), text: res.text };
  });
  assert.deepEqual(out.cells, ["'=1+1", "'+1", "'-2", "'@SUM(A1)", 'plain', '"a,b"', '"say ""hi"""', '-3', '']);
  const row = parseCsv(out.text.slice(1)).find((r) => r[0] === 'act-00001');
  assert.equal(row[1], '\'=HYPERLINK("x","y"), then +1');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [390, 844], [1280, 860]]) {
  test(`${width} px: the export card fits, and the PDF link opens the one-page report for the same month`, async () => {
    const { context, page, errors } = await openData(width, height);
    const card = page.locator('[data-test="month-export"]');
    await card.waitFor();
    // P19's page is on this build (the real registry entry, nothing faked): the Data page offers it.
    assert.equal(await page.evaluate(async () => typeof (await import('/app/modules/registry.js')).moduleById('month-report')?.load), 'function');
    assert.equal(await page.locator('[data-test="month-report-link"]').count(), 1);
    await page.waitForFunction(() => document.querySelector('[data-test="month-which"]')?.textContent === 'November 2026');
    assert.equal(await page.getAttribute('[data-test="month-report-link"]', 'href'), `#/month-report?month=${MONTH}`);
    assert.equal((await page.innerText('[data-test="month-report-link"]')).trim(), 'Print the one-page report (PDF)');
    const box = await page.locator('[data-test="month-csv"]').boundingBox();
    assert.ok(box.height >= 44, 'tap target');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/owner-export-${width}.png` });
    }
    // The link opens the real report for that month.
    await page.click('[data-test="month-report-link"]');
    await page.waitForSelector('[data-test="month-report"] h2');
    assert.match(await page.innerText('[data-test="month-report"] h2'), /November 2026/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
