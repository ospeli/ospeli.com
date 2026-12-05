// ospeli/ospeli#300, tests added after the build (swarm lane C run 7, 4 Dec 2026). The 9 tests in
// site-time-300.test.mjs check the helper's answers one by one. These recount whole day and month
// figures from a hand-built event log and compare them with tables written here by hand:
//   - events straddle midnight on the night the clocks go back (1 Nov 2026, a 25-hour day), the
//     night they go forward (8 Mar 2026, a 23-hour day) and the end of November;
//   - the site is on America/New_York; this test process runs on a device in Asia/Tokyo, so a
//     count that leaks the device's own clock shows up as a difference;
//   - the same figures after the store is opened again (a reload with no network);
//   - two clinic commands asked for "today" at the same moment give the same day.
// Synthetic events only: no real site, staff or patient.
process.env.TZ = 'Asia/Tokyo'; // the device in the person's hand is far from the site

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { computeKpi } from '../../web/app/core/kpi.js';
import { siteZone, localDate, localMonth, monthBounds } from '../../web/app/core/sitetime.js';

const NY = 'America/New_York';
const SITE = { id: 'site-x', type: 'site', name: 'Example site', utcOffsetMinutes: -240, timeZone: NY };

// The hand-built log: one discharge per line, with the site's wall clock written beside it.
// Summer time (-4 h) ends at 06:00Z on 1 Nov; it starts at 07:00Z on 8 Mar (-5 h before).
const LOG = [
  ['2026-03-08T04:30:00Z', '2026-03-07 23:30'],
  ['2026-03-08T05:30:00Z', '2026-03-08 00:30'],
  ['2026-03-08T07:30:00Z', '2026-03-08 03:30'], // 02:30 does not exist that night
  ['2026-03-09T03:30:00Z', '2026-03-08 23:30'],
  ['2026-03-09T04:30:00Z', '2026-03-09 00:30'],
  ['2026-11-01T03:30:00Z', '2026-10-31 23:30'],
  ['2026-11-01T04:30:00Z', '2026-11-01 00:30'],
  ['2026-11-01T05:30:00Z', '2026-11-01 01:30'], // the first 01:30 (summer time)
  ['2026-11-01T06:30:00Z', '2026-11-01 01:30'], // the second 01:30 (winter time)
  ['2026-11-02T04:30:00Z', '2026-11-01 23:30'], // still 1 Nov: the day is 25 hours long
  ['2026-11-02T05:30:00Z', '2026-11-02 00:30'],
  ['2026-12-01T04:30:00Z', '2026-11-30 23:30'], // still November at the site
  ['2026-12-01T05:30:00Z', '2026-12-01 00:30'],
].map(([at, wall], i) => ({ seq: i + 1, at: new Date(at).toISOString(), wall, type: 'patient.discharged', subject: `enc-${9000 + i}`, actorRole: 'system', data: { bedId: 'b1' } }));

// Written by hand from the wall clock column above, not from the code under test.
const DAYS = { '2026-03-07': 1, '2026-03-08': 3, '2026-03-09': 1, '2026-10-31': 1, '2026-11-01': 4, '2026-11-02': 1, '2026-11-30': 1, '2026-12-01': 1 };
const MONTHS = { '2026-03': 5, '2026-10': 1, '2026-11': 6, '2026-12': 1 };

const tally = (keys) => keys.reduce((m, k) => ({ ...m, [k]: (m[k] || 0) + 1 }), {});
const dayBuckets = (events, zone) => tally(events.filter((e) => e.type === 'patient.discharged').map((e) => localDate(e.at, zone)));
const monthBuckets = (events, zone) => tally(events.filter((e) => e.type === 'patient.discharged').map((e) => localMonth(e.at, zone)));
const inMonth = (events, month, zone) => { const b = monthBounds(month, zone); return events.filter((e) => e.type === 'patient.discharged' && e.at >= b.since && e.at < b.until).length; };

test('the device in this test is really far from the site (Tokyo, UTC+9, against New York)', () => {
  assert.equal(new Date('2026-11-01T04:30:00Z').getTimezoneOffset(), -540);
});

test('the hand-written wall clock column agrees with the site clock for every event', () => {
  for (const e of LOG) assert.equal(`${localDate(e.at, NY)} ${new Date(Date.parse(e.at)).toLocaleTimeString('en-GB', { timeZone: NY, hour: '2-digit', minute: '2-digit' })}`, e.wall, e.at);
});

test('day counts recounted from the log match the hand tally, across both changes of clocks and the month end', () => {
  assert.deepEqual(dayBuckets(LOG, NY), DAYS);
  // 1 Nov holds four discharges in its 25 hours, two of them at 01:30.
  assert.equal(LOG.filter((e) => e.wall.startsWith('2026-11-01')).length, DAYS['2026-11-01']);
});

test('month counts recounted from the log match the hand tally, by date and by month edges', () => {
  assert.deepEqual(monthBuckets(LOG, NY), MONTHS);
  for (const [m, n] of Object.entries(MONTHS)) assert.equal(inMonth(LOG, m, NY), n, `${m} counted between its edges`);
  // The month edges tile the year with no gap and no overlap: every event falls in exactly one.
  assert.equal(Object.keys(MONTHS).reduce((s, m) => s + inMonth(LOG, m, NY), 0), LOG.length);
});

test('the discharge KPI over November at the site counts the November discharges and no others', () => {
  const b = monthBounds('2026-11', NY);
  const r = computeKpi('discharge-timing', LOG, { since: b.since, until: b.until, bedCount: 4, zone: NY });
  assert.equal(r.denominator, MONTHS['2026-11']);
  // By hour on the site clock: 00:30 once, 01:30 twice, 23:30 twice (1 Nov and 30 Nov), 00:30 on 2 Nov.
  assert.equal(r.byHour[0], 2);
  assert.equal(r.byHour[1], 2);
  assert.equal(r.byHour[23], 2);
  assert.equal(r.numerator, 4, 'before noon: the four small-hours discharges');
});

test('the site zone read from the stored site gives the same buckets as the zone named by hand', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-12-02T15:00:00Z') });
  await core.putEntity(SITE, 'coo');
  const zone = siteZone(await core.listEntities());
  assert.equal(zone, NY);
  assert.deepEqual(dayBuckets(LOG, zone), DAYS);
});

test('offline reload: the site, the event log and the day and month buckets are the same after the store is opened again', async () => {
  const adapter = new MemoryAdapter();
  const t0 = Date.parse('2026-12-02T15:00:00Z');
  let t = t0;
  const first = await Core.open({ adapter, clock: () => new Date(t += 1000) });
  await first.putEntity(SITE, 'coo');
  await first.putEntity({ id: 'ward-x', type: 'ward', name: 'Ward X', parentId: 'site-x' }, 'coo');
  await first.putEntity({ id: 'b1', type: 'bed', name: 'Bed 1', parentId: 'ward-x' }, 'coo');
  await first.appendEvents(LOG.map(({ seq, wall, ...e }) => e), 'system', 'hand-built test log');
  const read = async (core) => {
    const ents = await core.listEntities();
    const evs = await core.events({ type: ['patient.discharged'] });
    const zone = siteZone(ents);
    return { zone, n: evs.length, ats: evs.map((e) => e.at), days: dayBuckets(evs, zone), months: monthBuckets(evs, zone),
      kpi: (await runCommand(core, 'ospeli_kpi_get', { id: 'discharge-timing', days: 7 }, { type: 'human', role: 'coo' })).denominator };
  };
  const before = await read(first);
  assert.deepEqual(before.days, DAYS);
  assert.deepEqual(before.months, MONTHS);
  t = t0; // the same moment, read again
  const again = await Core.open({ adapter, clock: () => new Date(t += 1000) });
  const after = await read(again);
  assert.deepEqual(after, before);
});

test('two clinic screens asked for "today" at 23:30 on 30 Nov at the site name the same day, 30 Nov', async () => {
  // 04:30Z on 1 Dec: 23:30 on 30 Nov in New York (winter time, -5 h); 13:30 on 1 Dec on this device.
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-12-01T04:30:00Z') });
  await core.putEntity(SITE, 'coo');
  const who = { type: 'human', role: 'outpatient-manager' };
  const sessions = await runCommand(core, 'ospeli_slots_sessions', { sessionType: 'clinic', format: 'short', limit: 1 }, who);
  assert.equal(sessions.from, '2026-11-30', 'the core slot command (changed on this branch)');
  const summary = await runCommand(core, 'ospeli_clinics_day_summary', { format: 'short', limit: 1 }, who);
  // The clinics screen reads both: its booking list starts from the first, its day summary from the second.
  assert.equal(summary.date, '2026-11-30', 'the clinics module day summary (still reads the fixed -4 h offset)');
});
