// Pilot pack P20 (ospeli/ospeli#357): outpatient dispensing. A prescription is a job with two taps,
// Handed in and Handed over; the counter's time is handed in to handed over. done_when: 10 synthetic
// prescriptions give a median and a 90th-percentile time; stock-outs list the item and the site.
// Numbers worked out by hand in the comments. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { buildPolyclinicModel } from '../../web/app/core/example-site.js';
import { runCommand } from '../../web/app/core/commands.js';
import { minWords } from '../../web/app/core/durations.js';
import {
  deriveScripts, handoverStats, scriptTurnaround, nearestRank, stockOutRows, P90_MIN, PERCENTILE_METHOD,
} from '../../web/app/modules/pharmacy/logic.js';

const z = (hm) => `2026-11-20T${hm}:00.000Z`;
const handIn = (n, site, at, code) => ({ type: 'pharmacy.script-handed-in', subject: `op-${String(n).padStart(5, '0')}`, actorRole: 'pharmacy-technician', at: z(at), data: { siteId: site, ...(code ? { code } : {}) } });
const handOver = (n, at) => ({ type: 'pharmacy.script-handed-over', subject: `op-${String(n).padStart(5, '0')}`, actorRole: 'pharmacy-technician', at: z(at), data: {} });

// Ten prescriptions at the Central site, handed in at 13:00 and handed over after
// 4, 6, 7, 9, 10, 12, 15, 18, 25 and 40 minutes (written out of order).
const MINUTES = [12, 4, 40, 9, 6, 25, 10, 18, 7, 15];
const TEN = MINUTES.flatMap((m, i) => [handIn(i + 1, 'site-central', '13:00', i % 2 ? `pc-0000${i + 1}` : null), handOver(i + 1, `13:${String(m).padStart(2, '0')}`)]);

test('done_when: 10 prescriptions give a median and a 90th percentile, by one stated method and the shared rounding', () => {
  const all = deriveScripts(TEN);
  assert.equal(all.size, 10);
  const t = scriptTurnaround(all, { siteId: 'site-central', since: z('00:00'), until: z('23:59') });
  // Sorted: 4 6 7 9 10 | 12 15 18 25 40. Median: the mean of the 5th and 6th, (10 + 12) / 2 = 11 min.
  // 90th percentile, nearest rank: rank ceil(0.9 x 10) = 9, the 9th smallest: 25 min.
  assert.equal(t.n, 10);
  assert.equal(t.median, 11 * 60);
  assert.equal(t.p90, 25 * 60);
  assert.equal(t.medianText, '11 min');
  assert.equal(t.p90Text, '25 min');
  assert.equal(t.medianText, minWords(t.median), 'the shared rounding of core/durations.js');
  assert.match(PERCENTILE_METHOD, /nearest rank/);
  // The method itself: nearest rank on a sorted list.
  assert.equal(nearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9);
  assert.equal(nearestRank([5], 0.9), 5);
  assert.equal(nearestRank([], 0.9), null);
});

test('fewer than 10 handed over: a median, and no 90th percentile (it says why); the other site and an open job are left out', () => {
  assert.equal(P90_MIN, 10);
  const nine = TEN.filter((e) => e.subject !== 'op-00010');
  const t = scriptTurnaround(deriveScripts(nine), { siteId: 'site-central', since: z('00:00'), until: z('23:59') });
  assert.equal(t.n, 9);
  assert.equal(t.p90, null);
  assert.match(t.p90Text, /10 or more/);
  // Riverside: one handed over after 3 min 40 s (rounds to 4 min), one still waiting.
  const log = [...TEN, handIn(11, 'site-riverside', '14:00'), { ...handOver(11, '14:03'), at: '2026-11-20T14:03:40.000Z' }, handIn(12, 'site-riverside', '14:10')];
  const all = deriveScripts(log);
  const r = scriptTurnaround(all, { siteId: 'site-riverside', since: z('00:00'), until: z('23:59') });
  assert.deepEqual([r.n, r.median, r.medianText], [1, 220, '4 min']);
  assert.equal(all.get('op-00012').handedOverAt, null);
  // A second "handed over", or one before it was handed in, changes nothing.
  const odd = deriveScripts([handIn(1, 'site-central', '13:00'), handOver(1, '13:05'), handOver(1, '13:30'), handOver(2, '13:00')]);
  assert.equal(odd.get('op-00001').handedOverAt, z('13:05'));
  assert.equal(odd.has('op-00002'), false);
  // A clock set back (handed over before handed in) is left out and counted.
  const back = scriptTurnaround(deriveScripts([handIn(1, 'site-central', '13:00'), handOver(1, '12:50')]), { siteId: 'site-central', since: z('00:00'), until: z('23:59') });
  assert.deepEqual([back.n, back.clockBack], [0, 1]);
  assert.equal(handoverStats([]).medianText, 'None yet');
});

test('stock-outs list the item and the site: open ones first, then those ended in the last 7 days, at most 5', () => {
  const entities = buildPolyclinicModel();
  const NOW = Date.parse(z('15:00'));
  const so = (id, itemName, placeId, startedAt, endedAt = null) => ({ id, itemId: itemName.toLowerCase().replace(/ /g, '-'), itemName, placeId, startedAt, endedAt, open: !endedAt });
  const rows = stockOutRows([
    so('so-00001', 'Gauze swabs', 'dept-central-consulting', '2026-11-01T12:00:00.000Z', '2026-11-02T12:00:00.000Z'), // ended 18 days ago: left out
    so('so-00002', 'Hand rub', 'dept-riverside-physio', '2026-11-19T12:00:00.000Z', '2026-11-19T20:00:00.000Z'),
    so('so-00003', 'Masks', 'dept-riverside-consulting', '2026-11-20T13:00:00.000Z'),
    so('so-00004', 'Gloves', 'store-pharmacy', '2026-11-20T10:00:00.000Z'),
  ], entities, { nowMs: NOW });
  assert.deepEqual(rows.map((r) => [r.itemName, r.siteName, r.open]), [['Masks', 'Riverside site', true], ['Gloves', 'Central site', true], ['Hand rub', 'Riverside site', false]]);
  assert.equal(rows[0].siteId, 'site-riverside');
  const many = Array.from({ length: 8 }, (_, i) => so(`so-1000${i}`, `Item ${i}`, 'dept-central-waiting', `2026-11-20T0${i}:00:00.000Z`));
  assert.equal(stockOutRows(many, entities, { nowMs: NOW }).length, 5);
});

test('the counter command, on Example Polyclinic: both sites, two taps, median and 90th percentile', async () => {
  const END = '2026-11-24T19:00:00.000Z'; // a Tuesday, 15:00 at the example site
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  const tech = { type: 'human', role: 'pharmacy-technician' };
  for (const siteId of ['site-central', 'site-riverside']) {
    const c = await runCommand(core, 'ospeli_pharmacy_counter', { siteId }, tech);
    assert.equal(c.siteId, siteId);
    assert.deepEqual(c.sites.map((s) => s.id), ['site-central', 'site-riverside']);
    const week = c.times.find((x) => x.period === 'week');
    assert.ok(week.n >= P90_MIN, `${siteId}: ${week.n} handed over in 7 days`);
    assert.match(week.medianText, /min/);
    assert.match(week.p90Text, /min/);
    const made = await runCommand(core, 'ospeli_pharmacy_script_hand_in', { siteId }, tech);
    const after = await runCommand(core, 'ospeli_pharmacy_counter', { siteId }, tech);
    assert.ok(after.waiting.some((w) => w.id === made.scriptId));
    await runCommand(core, 'ospeli_pharmacy_script_hand_over', { scriptId: made.scriptId }, tech);
    await assert.rejects(runCommand(core, 'ospeli_pharmacy_script_hand_over', { scriptId: made.scriptId }, tech), /already handed over/);
  }
  // An agent cannot say a prescription was handed in or over: people only.
  await assert.rejects(runCommand(core, 'ospeli_pharmacy_script_hand_in', { siteId: 'site-central' }, { type: 'agent', role: 'pharmacy-technician', agent: 'helper' }), /people only|forbidden|person/i);
  // No medicine, dose or name anywhere in a job.
  const g = generateHospital({ end: END, example: 'polyclinic', days: 7 });
  const jobs = g.events.filter((e) => e.type.startsWith('pharmacy.script-'));
  assert.ok(jobs.length > 50);
  for (const e of jobs) for (const k of Object.keys(e.data || {})) assert.ok(['siteId', 'code'].includes(k), k);
});
