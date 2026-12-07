// Pilot pack P24 (ospeli/ospeli#361): export for the owner. On the Data page, one tap saves the month
// (walks, clinic measures, actions) as one CSV file on the device. done_when: the file opens in a
// spreadsheet with the same totals as P18. On a fresh install of Example Polyclinic (the P21 month
// seed), the download is parsed with a real CSV parser (quotes, doubled quotes, commas and line
// breaks inside quotes) and its per-site and both-sites figures (seen, missed, left unseen, late
// starts, median wait) must equal clinicMeasures for the same month; its walk and action rows must
// equal the stored ones. Also: UTF-8 with a byte order mark, formula-safe cells, and the PDF link to
// the one-page report shown only when that page exists. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, setRole } from './helpers.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null;
const CLOCK = '2026-12-08T14:20:00Z'; // Tuesday 10:20 at the example site (UTC-4)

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
    const { monthPeriod } = await import('/app/core/owner-export.js');
    const { walkRecords } = await import('/app/core/walk.js');
    const { deriveActions } = await import('/app/core/actions.js');
    const [events, ents, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps', null)]);
    const off = ents.find((e) => e.type === 'site').utcOffsetMinutes;
    const { from, to } = monthPeriod(core.now(), off);
    const m = clinicMeasures(events, { from, to, entities: ents, offsetMinutes: off, catalogue: slotCatalogue(MODULE_PACKS, null) });
    const sites = ents.filter((e) => e.type === 'site').map((x) => ({ id: x.id, name: x.name }));
    const all = (maps?.maps || []).flatMap((mp) => walkRecords(mp));
    const inMonth = (iso) => Date.parse(iso) >= from && Date.parse(iso) < to;
    const acts = deriveActions(events).all;
    const day = (t) => new Date(t + off * 60e3).toISOString().slice(0, 10);
    return { sites, bySite: m.bySite, both: m.both, fromDay: day(from), toDay: day(to),
      walksStored: all.length, walksInMonth: all.filter((r) => inMonth(r.startedAt)).length,
      actionsStored: acts.length, actionsInMonth: acts.filter((a) => Date.parse(a.createdAt) < to && !(a.doneAt && Date.parse(a.doneAt) < from)).length, actionIds: acts.map((a) => a.id) };
  });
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
    assert.equal(Number(r['Missed appointments']), m.missed, `${name}: missed`);
    assert.equal(Number(r['Left before being seen']), m.leftUnseen, `${name}: left unseen`);
    assert.equal(Number(r['Late clinic starts']), m.lateStarts, `${name}: late starts`);
    assert.equal(Number(r['Median wait to be seen (seconds)']), m.waitToBeSeenMedianSec, `${name}: median wait (s)`);
    assert.equal(Number(r['Median wait to be seen (min)']), Math.round(m.waitToBeSeenMedianSec / 60), `${name}: median wait (min)`);
  }
  // A spreadsheet's own sum of the two sites gives the both-sites count.
  for (const k of ['Patients in the median', 'Missed appointments', 'Left before being seen', 'Late clinic starts']) {
    assert.equal(Number(rows[0][k]) + Number(rows[1][k]), Number(rows[2][k]), `${k}: sites add up to both`);
  }

  // Walks and actions: one row each, as stored (the whole month seed is inside the month).
  assert.ok(want.walksStored >= 8, `${want.walksStored} walks stored`);
  assert.equal(want.walksInMonth, want.walksStored);
  assert.equal(s.Walks.rows.length, want.walksStored, 'walk rows');
  for (const r of s.Walks.rows) {
    assert.match(r.Date, /^\d{4}-\d\d-\d\d$/); assert.match(r['Start time'], /^\d\d:\d\d$/);
    assert.match(r['Start to finish (min)'], /^\d+$/); assert.match(r['Wait to be seen (min)'], /^\d+$/);
    assert.ok(r.Date >= want.fromDay && r.Date <= want.toDay);
  }
  assert.ok(want.actionsStored >= 2);
  assert.equal(want.actionsInMonth, want.actionsStored);
  assert.equal(s.Actions.rows.length, want.actionsStored, 'action rows');
  assert.deepEqual(s.Actions.rows.map((r) => r.Action), want.actionIds);
  assert.ok(s.Actions.rows.every((r) => r['Owner (role)'] && !/^[=+\-@]/.test(r.What)));

  // Recorded in the audit trail by role, with counts; nothing else sent.
  const audit = await page.evaluate(async () => (await window.ospeli.core.auditLog()).filter((e) => e.action === 'month.exported'));
  assert.equal(audit.length, 1);
  assert.equal(audit[0].detail.walks, want.walksStored);
  assert.match(await page.innerText('[data-test="month-status"]'), /Saved on this device/);
  // P19's page is not on this build: no link to it.
  assert.equal(await page.locator('[data-test="month-report-link"]').count(), 0);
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
  test(`${width} px: the export card fits, and the PDF link shows once the one-page report page exists`, async () => {
    const { context, page, errors } = await openData(width, height);
    const card = page.locator('[data-test="month-export"]');
    await card.waitFor();
    assert.equal(await page.locator('[data-test="month-report-link"]').count(), 0);
    // Pretend P19 has landed: a month-report page in the registry. The Data page then offers it.
    await page.evaluate(async () => {
      const { MODULES } = await import('/app/modules/registry.js');
      if (!MODULES.some((m) => m.id === 'month-report')) MODULES.push({ id: 'month-report', name: 'Monthly report', summary: 'test', load: () => import('/app/modules/soon.js') });
      location.hash = '#/me'; await new Promise((r) => setTimeout(r, 50)); location.hash = '#/data';
    });
    await page.waitForSelector('[data-test="month-report-link"]');
    assert.equal(await page.getAttribute('[data-test="month-report-link"]', 'href'), '#/month-report');
    assert.equal((await page.innerText('[data-test="month-report-link"]')).trim(), 'Print the one-page report (PDF)');
    const box = await page.locator('[data-test="month-csv"]').boundingBox();
    assert.ok(box.height >= 44, 'tap target');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/owner-export-${width}.png` });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
