// ospeli/ospeli#422: the monthly report's clinic wait before and after the change split at the
// earliest mark of ANY walk map, even a map whose first walk after the mark was before the month.
// done_when:
//  1. Two maps, one per site, first walks after the mark on 12 Jan and 19 Jan: each site's clinic
//     wait splits at its own map's date, and "Both sites" says which dates it used.
//  2. A map whose first walk after the mark is before the report month does not set the split.
//  3. The report and Clinic day's week view name the same change date for the same map.
// Example Polyclinic's month (P21) with the clock on 29 Jan 2027 (UTC-4). The walk maps in tests 1
// and 2 are made up here; times are made up. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { clinicMeasures, changeMarks } from '../../web/app/core/clinic-measures.js';
import { localDate } from '../../web/app/core/slots.js';
import { monthReportData, clinicWaitWords, changedOnWords } from '../../web/app/modules/monthly-report.js';

const END = '2027-01-29T14:20:00Z'; // Friday 10:20 at the example site (UTC-4)
const OFF = -240;
const DAY = 864e5;
const STEPS = [{ id: 's1', name: 'Registration', role: 'clerk' }, { id: 's2', name: 'Seen by a doctor', role: 'doctor' }];
// Local midnight of a site day (UTC-4): 04:00Z.
const dayStart = (iso) => Date.parse(`${iso}T04:00:00Z`);

async function example() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps')]);
  return { core, events, entities, maps: maps.maps };
}
// A made-up walk map: one walk at 09:00 site time on each day given; the change marked after walk `after`.
function map(id, title, days, after, siteId = null) {
  const walks = days.map((d, i) => ({ id: `${id}-w${i + 1}@dev-1`, startedAt: `${d}T13:00:00.000Z`, finishedAt: `${d}T15:00:00.000Z`,
    steps: [{ stepId: 's1', waitSec: 300, workSec: 120 }, { stepId: 's2', waitSec: i < after ? 2400 : 900, workSec: 600 }] }));
  return { id, title, today: STEPS, walks, walk: walks.at(-1), changeAfterWalk: after, ...(siteId ? { siteId } : {}) };
}
// The report reads the clinic measures with late starts left out (#371: a late start can point to one
// person, so the one-page report never counts them); the expected figures are read the same way.
const want = (events, entities, from, to) => clinicMeasures(events, { from, to, entities, offsetMinutes: OFF, lateStarts: false });
const mins = (m) => `${Math.round(m.waitToBeSeenMedianSec / 60)} min`;

test('done_when 1 (#422): each site splits at its own map\'s date; "Both sites" uses and names the dates it used', async () => {
  const { events, entities } = await example();
  const maps = [
    map('map-c', 'Clinic visit (Central)', ['2027-01-05', '2027-01-07', '2027-01-09', '2027-01-12', '2027-01-14'], 3, 'site-central'),
    map('map-r', 'Clinic visit (Riverside)', ['2027-01-06', '2027-01-08', '2027-01-13', '2027-01-15', '2027-01-19', '2027-01-21'], 4, 'site-riverside'),
  ];
  const r = monthReportData(events, { month: '2027-01', entities, maps, now: END });
  const cw = r.clinicWait;
  const lo = Date.parse(r.from); const hi = Date.parse(r.to);
  assert.ok(cw.split, JSON.stringify(cw));
  // Central: last walk before the mark 9 Jan, first after 12 Jan; 10 and 11 Jan in neither side.
  const c = cw.windows['site-central'];
  assert.equal(c.split, true);
  assert.equal(Date.parse(c.beforeTo), dayStart('2027-01-10'));
  assert.equal(Date.parse(c.afterFrom), dayStart('2027-01-12'));
  assert.deepEqual(c.maps, ['Clinic visit (Central)']);
  // Riverside: last before 15 Jan, first after 19 Jan.
  const rv = cw.windows['site-riverside'];
  assert.equal(Date.parse(rv.beforeTo), dayStart('2027-01-16'));
  assert.equal(Date.parse(rv.afterFrom), dayStart('2027-01-19'));
  assert.deepEqual(rv.maps, ['Clinic visit (Riverside)']);
  // Each site's figures are its own window's, never the other site's dates.
  const cb = want(events, entities, lo, dayStart('2027-01-10')); const ca = want(events, entities, dayStart('2027-01-12'), hi);
  const rb = want(events, entities, lo, dayStart('2027-01-16')); const ra = want(events, entities, dayStart('2027-01-19'), hi);
  assert.deepEqual(cw.before.bySite['site-central'], cb.bySite['site-central']);
  assert.deepEqual(cw.after.bySite['site-central'], ca.bySite['site-central']);
  assert.deepEqual(cw.before.bySite['site-riverside'], rb.bySite['site-riverside']);
  assert.deepEqual(cw.after.bySite['site-riverside'], ra.bySite['site-riverside']);
  assert.notEqual(cw.after.bySite['site-central'].seen, ra.bySite['site-central']?.seen, 'Central\'s after side starts on 12 Jan, not 19 Jan');
  // Both sites: before, while neither site had changed (up to 9 Jan); after, once both had (from 19 Jan).
  const b = cw.windows.both;
  assert.equal(b.split, true);
  assert.equal(Date.parse(b.beforeTo), dayStart('2027-01-10'));
  assert.equal(Date.parse(b.afterFrom), dayStart('2027-01-19'));
  assert.deepEqual(cw.before.both, want(events, entities, lo, dayStart('2027-01-10')).both);
  assert.deepEqual(cw.after.both, want(events, entities, dayStart('2027-01-19'), hi).both);
  // The words say each row's own dates.
  const words = clinicWaitWords(r);
  assert.match(words, new RegExp(`Central site ${mins(cb.bySite['site-central'])} → ${mins(ca.bySite['site-central'])} \\(before: up to 9 Jan; after: from 12 Jan\\)`), words);
  assert.match(words, new RegExp(`Riverside site ${mins(rb.bySite['site-riverside'])} → ${mins(ra.bySite['site-riverside'])} \\(before: up to 15 Jan; after: from 19 Jan\\)`), words);
  assert.match(words, /Both sites \d+ min → \d+ min \(before: up to 9 Jan, before either site's change; after: from 19 Jan, once both had changed\)/, words);
  assert.doesNotMatch(words, /Before: up to 15 Jan; after: from 12 Jan/, 'never one site\'s days mixed with the other\'s');
});

test('done_when 2 (#422): a map whose first walk after the mark is before the month does not set the split', async () => {
  const { events, entities } = await example();
  // The issue's case: two maps marked in December (first walk after 22 Dec), and a map marked in
  // January (first walk after 19 Jan) that names no site, so it counts for every site.
  const dec = (id, title, siteId) => map(id, title, ['2026-12-14', '2026-12-16', '2026-12-18', '2026-12-22', '2027-01-04'], 3, siteId);
  const maps = [dec('map-c', 'Clinic visit (Central)', 'site-central'), dec('map-r', 'Clinic visit (Riverside)', 'site-riverside'),
    map('map-gp', 'Morning GP visit', ['2027-01-11', '2027-01-13', '2027-01-15', '2027-01-19', '2027-01-20'], 3)];
  const r = monthReportData(events, { month: '2027-01', entities, maps, now: END });
  const cw = r.clinicWait;
  for (const id of ['site-central', 'site-riverside', 'both']) {
    assert.equal(cw.windows[id].split, true, id);
    assert.equal(Date.parse(cw.windows[id].afterFrom), dayStart('2027-01-19'), `${id}: the January map's date, never 22 Dec`);
    assert.equal(Date.parse(cw.windows[id].beforeTo), dayStart('2027-01-16'), id);
  }
  assert.deepEqual(cw.windows['site-central'].maps, ['Morning GP visit']);
  assert.doesNotMatch(clinicWaitWords(r), /Dec/);

  // Only the December maps: no split this month; the month is all after the change, and it says so.
  const r2 = monthReportData(events, { month: '2027-01', entities, maps: maps.slice(0, 2), now: END });
  assert.equal(r2.clinicWait.split, false);
  assert.deepEqual(r2.clinicWait.month.both, want(events, entities, Date.parse(r2.from), Date.parse(r2.to)).both);
  assert.match(clinicWaitWords(r2), /The change was before this month, so not split\./);

  // A December map at one site, a January map at the other: one site split, the other and both not.
  const r3 = monthReportData(events, { month: '2027-01', entities, now: END,
    maps: [maps[0], map('map-r2', 'Clinic visit (Riverside)', ['2027-01-11', '2027-01-13', '2027-01-15', '2027-01-19'], 3, 'site-riverside')] });
  const w3 = r3.clinicWait.windows;
  assert.equal(w3['site-central'].split, false);
  assert.equal(w3['site-central'].reason, 'before-month');
  assert.equal(w3['site-riverside'].split, true);
  assert.equal(Date.parse(w3['site-riverside'].afterFrom), dayStart('2027-01-19'));
  assert.equal(w3.both.split, false);
  const words3 = clinicWaitWords(r3);
  assert.match(words3, /Central site \d+ min this month \(the change was before this month\)/, words3);
  assert.match(words3, /Both sites \d+ min this month \(not split: Central site has no change this month\)/, words3);
});

test('done_when 3 (#422): the report and Clinic day\'s week view name the same change date for the same map', async () => {
  const { core, events, entities, maps } = await example();
  assert.deepEqual(maps.map((m) => m.siteId), ['site-central', 'site-riverside'], 'the example\'s maps say their site');
  const r = monthReportData(events, { month: '2027-01', entities, maps, now: END });
  const out = await runCommand(core, 'ospeli_clinics_day_summary', {}, { type: 'human', role: 'outpatient-manager' });
  const week = new Map(out.siteWeeks.weeks.flatMap((w) => w.changes).map((c) => [c.title, c.day]));
  assert.equal(week.size, 2);
  const marks = changeMarks(maps);
  for (const c of r.beforeAfter) {
    const m = maps.find((x) => x.id === c.mapId);
    const day = localDate(c.firstAfter, OFF);
    assert.equal(week.get(c.map), day, `${c.map}: Part 2 and the week view`);
    assert.equal(localDate(new Date(marks.find((x) => x.mapId === c.mapId).at).toISOString(), OFF), day, 'one shared function dates the mark');
    // The clinic wait for the map's site splits on that same day.
    assert.equal(localDate(r.clinicWait.windows[m.siteId].afterFrom, OFF), day, `${c.map}: the clinic wait line`);
    const [, mm, dd] = day.split('-').map(Number);
    assert.match(changedOnWords(c, OFF), new RegExp(`first walk after the change: ${dd} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][mm - 1]}$`));
  }
});
