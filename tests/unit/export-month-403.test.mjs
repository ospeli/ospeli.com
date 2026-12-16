// ospeli/ospeli#403 (polyclinic practice manager re-review, round 2, 6 Dec 2026): the owner's CSV
// (P24) and the one-page monthly report (P19) must be one month with one set of totals, in the
// report's words, and Clinic day (P18) must show the four measures for a chosen month so a person
// can check the file against a screen.
// done_when, as unit checks on Example Polyclinic's example month (P21) with the clock on 12 Jan 2027:
//  - the CSV is made for a chosen month (December 2026 here; by default the report's own month) and
//    its "Both sites" patients seen and left before being seen equal the report's parts 3 and 4;
//  - the CSV says "Patients seen" and carries the report's longest wait (part 1) and its before and
//    after lines (part 2), the same figures and words;
//  - Clinic day's summary, asked for a month, gives the four measures per site and for both sites,
//    row for row the CSV's.
// Synthetic data only: made-up sites (Central, Riverside), no person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownerExport, monthMeasures } from '../../web/app/core/owner-export.js';
import { monthChoices, defaultMonth } from '../../web/app/core/month-report-actions.js';
import { monthReportData, longestLines } from '../../web/app/modules/monthly-report.js';
import { minWords } from '../../web/app/core/durations.js';

const END = '2027-01-12T18:00:00Z'; // Tuesday 14:00 at the example site (UTC-4)
const OFF = -240;
const ME = { type: 'human', role: 'outpatient-manager' };

let cached = null;
async function seeded() {
  if (cached) return cached;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  // #371: late starts are off by default at Example Polyclinic; the four measures include them, so switch them on.
  await runCommand(core, 'ospeli_clinics_late_starts_set', { on: true }, ME);
  const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps')]);
  cached = { core, events, entities, maps: maps.maps };
  return cached;
}

// The CSV's sections, parsed back (no quoted line breaks in this file's figures).
function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"' && f === '') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { /* */ }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
export function sections(text) {
  const out = {}; let cur = null;
  for (const r of parseCsv(text.replace(/^﻿/, ''))) {
    if (r.length === 1 && r[0] === '') { cur = null; continue; }
    if (!cur) { cur = { header: null, rows: [] }; out[r[0]] = cur; continue; }
    if (!cur.header) cur.header = r; else cur.rows.push(Object.fromEntries(cur.header.map((k, i) => [k, r[i]])));
  }
  return out;
}

test('#403: the months offered are the site\'s calendar months, newest first, and include the report\'s default', () => {
  const c = monthChoices(END, OFF, 12);
  assert.equal(c.length, 12);
  assert.deepEqual(c.slice(0, 3), [{ month: '2027-01', label: 'January 2027' }, { month: '2026-12', label: 'December 2026' }, { month: '2026-11', label: 'November 2026' }]);
  assert.ok(c.some((x) => x.month === defaultMonth(END, OFF)));
  // In a month's first days the report opens on the month just ended; it is still offered, and so is this month.
  const early = monthChoices('2027-02-03T15:00:00Z', OFF, 3).map((x) => x.month);
  assert.deepEqual(early, ['2027-02', '2027-01', '2026-12']);
  assert.ok(early.includes(defaultMonth('2027-02-03T15:00:00Z', OFF)));
  // Site time: 02:00 UTC on 1 February is still 31 January at a site 4 hours behind.
  assert.equal(monthChoices('2027-02-01T02:00:00Z', OFF, 1)[0].month, '2027-01');
});

test('done_when (#403) 1: on 12 Jan the CSV for December 2026 has the report\'s patients seen and left before being seen, site by site and for both', async () => {
  const { events, entities, maps } = await seeded();
  const r = monthReportData(events, { month: '2026-12', entities, maps, now: END });
  const res = ownerExport({ events, entities, maps, now: END, month: '2026-12' });
  assert.equal(res.period.month, '2026-12');
  assert.equal(res.period.fromDay, '2026-12-01');
  assert.equal(res.period.toDay, '2026-12-31');
  const s = sections(res.text);
  const about = Object.fromEntries(s['Ospeli: the month for the owner'].rows.map((x) => [x.What, x.Value]));
  assert.equal(about.Month, 'December 2026');
  const rows = s['Clinic measures'].rows;
  assert.deepEqual(rows.map((x) => x.Site), [...r.sites.map((x) => x.name), 'Both sites']);
  for (const [i, site] of r.sites.entries()) {
    assert.equal(Number(rows[i]['Patients seen']), site.seen, `${site.name}: patients seen`);
    assert.equal(Number(rows[i]['Left before being seen']), site.leftUnseen, `${site.name}: left before being seen`);
  }
  const both = rows.find((x) => x.Site === 'Both sites');
  assert.equal(Number(both['Patients seen']), r.both.seen);
  assert.equal(Number(both['Left before being seen']), r.both.leftUnseen);
  assert.ok(r.both.seen > 0, 'December has patients seen');
  // With no month given, the CSV's month is the report's default for the same clock.
  assert.equal(ownerExport({ events, entities, maps, now: END }).period.month, defaultMonth(END, OFF));
});

test('done_when (#403) 2: the CSV uses the report\'s words and carries its longest wait (part 1) and before and after lines (part 2)', async () => {
  const { events, entities, maps } = await seeded();
  for (const month of ['2026-12', '2027-01']) {
    const r = monthReportData(events, { month, entities, maps, now: END });
    const s = sections(ownerExport({ events, entities, maps, now: END, month }).text);
    assert.ok(s['Clinic measures'].header.includes('Patients seen'), 'the report\'s word');
    assert.equal(s['Clinic measures'].header[1], 'Patients seen');

    const lw = s['Longest wait'];
    assert.ok(lw, `${month}: a Longest wait section`);
    assert.ok(r.longestWait, `${month}: the report has a longest wait`);
    assert.equal(lw.rows.length, 1);
    const row = lw.rows[0];
    assert.equal(row.Map, r.longestWait.map);
    assert.equal(row.Step, r.longestWait.step);
    assert.equal(row.Where, r.longestWait.where);
    // The report's own part 1 line(s), word for word: since #410 "Before the change: …" and "After: …"
    // when a change is marked, or its one line with "(all walks after the change)" (longestLines);
    // with no change marked, r.longestWait.words exactly.
    assert.equal(row['In the report'], longestLines(r.longestWait).map((l) => l.replace(/^./, (c) => c.toUpperCase())).join(' '));
    if (!r.longestWait.before && !r.longestWait.side) assert.equal(row['In the report'], r.longestWait.words.replace(/^./, (c) => c.toUpperCase()));
    assert.equal(Number(row['Longest wait (min)']), Math.round(r.longestWait.medianSec / 60));
    if (r.longestWait.medianSec >= 60 && r.longestWait.medianSec < 3600) assert.equal(`${Number(row['Longest wait (min)'])} min`, minWords(r.longestWait.medianSec), 'the one rounding rule');
    assert.equal(Number(row['Walks it was the longest']), r.longestWait.walks);
    assert.equal(Number(row['Walks in the month']), r.longestWait.ofWalks);

    const ba = s['Before and after the change'];
    assert.ok(ba, `${month}: a Before and after section`);
    assert.ok(r.beforeAfter.length, `${month}: the report has a before and after line`);
    assert.equal(ba.rows.length, r.beforeAfter.length);
    for (const [i, c] of r.beforeAfter.entries()) {
      const x = ba.rows[i];
      assert.equal(x.Map, c.map);
      // The mark keeps no date (#445): the column holds the first walk after it, so it is named that.
      assert.equal('Changed on' in x, false, 'no column says when the change was made');
      assert.equal(x['First walk after the change'], c.changeAt ? new Date(Date.parse(c.changeAt) + OFF * 60e3).toISOString().slice(0, 10) : '');
      assert.equal(Number(x['Before: walks']), c.before.walks);
      assert.equal(x['Before: start to finish (min)'], c.before.medianSec == null ? '' : String(Math.round(c.before.medianSec / 60)));
      assert.equal(Number(x['After: walks']), c.after.walks);
      assert.equal(x['After: start to finish (min)'], c.after.medianSec == null ? '' : String(Math.round(c.after.medianSec / 60)));
      assert.equal(x['What the chart says'], c.verdictWords);
    }
  }
});

test('#403: a month with no walks and no change marked says so in the report\'s words', async () => {
  const { events, entities } = await seeded();
  const s = sections(ownerExport({ events, entities, maps: [], now: END, month: '2026-12' }).text);
  assert.deepEqual(s['Longest wait'].rows.map((x) => x.Map), ['No walk this month.']);
  assert.deepEqual(s['Before and after the change'].rows.map((x) => x.Map), ['No change marked on a walk map yet.']);
});

test('done_when (#403) 3: Clinic day, asked for a month, gives the four measures per site and for both, row for row the CSV\'s', async () => {
  const { core, events, entities, maps } = await seeded();
  for (const month of ['2026-12', '2027-01']) {
    const out = await runCommand(core, 'ospeli_clinics_day_summary', { month, limit: 1 }, ME);
    const sm = out.siteMeasures;
    assert.equal(sm.month, month);
    assert.equal(sm.label, month === '2026-12' ? 'December 2026' : 'January 2027');
    const cols = [...sm.sites, { name: 'Both sites', ...sm.both }];
    const rows = sections(ownerExport({ events, entities, maps, now: END, month }).text)['Clinic measures'].rows;
    assert.equal(rows.length, cols.length);
    for (const [i, c] of cols.entries()) {
      const x = rows[i];
      assert.equal(x.Site, c.name);
      assert.equal(x['Median wait to be seen (seconds)'], c.waitToBeSeenMedianSec == null ? '' : String(c.waitToBeSeenMedianSec), `${month} ${c.name}: wait`);
      assert.equal(Number(x['Missed appointments']), c.missed, `${month} ${c.name}: missed`);
      assert.equal(Number(x['Left before being seen']), c.leftUnseen, `${month} ${c.name}: left`);
      assert.equal(Number(x['Late clinic starts']), c.lateStarts, `${month} ${c.name}: late starts`);
      assert.equal(Number(x['Patients seen']), c.seen + c.noTimes, `${month} ${c.name}: patients seen`);
    }
    // The same one calculation as the CSV and the report.
    // (#395 adds the long-wait check-in count beside the four measures; it is not part of the CSV's.)
    const { longWait, ...both } = sm.both;
    assert.equal(typeof longWait?.words, 'string');
    assert.deepEqual(both, { ...monthMeasures(events, { month, entities, offsetMinutes: OFF }).both });
  }
  // Without a month, the day as before.
  const day = await runCommand(core, 'ospeli_clinics_day_summary', { limit: 1 }, ME);
  assert.equal(day.siteMeasures.month, undefined);
  assert.equal(day.siteMeasures.date, day.date);
  await assert.rejects(runCommand(core, 'ospeli_clinics_day_summary', { month: '2026-13' }, ME));
});
