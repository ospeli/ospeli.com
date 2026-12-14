// ospeli/ospeli#411 (bullets 1 and 3): the four clinic measures week by week, not only today or a
// month total. On the synthetic month (core/example-month.js, the P21 Example Polyclinic seed) with
// the clock at Fri 29 Jan 2027 15:00 at the site (19:00 UTC), the last four clinic weeks (each from
// Monday 00:00 at the site, the latest to now: #486, re-pinned 13 Dec; before it, 7 days back from now
// gave 30, 33, 17 and 18 min) give, for both sites, a median wait to be seen of 24, 26, 16 and 25 min. Clinic day's summary carries the four
// measures per week, per site and for both, with the week of the change marked (the change set on a
// walk map); the owner's CSV has one row per week per site in its own section, the month totals left
// as they were. Synthetic data only: fictional sites, patient codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateHospital, loadSyntheticHospital } from '../../web/app/core/generator.js';
import { clinicMeasures, clinicWeeks, changeMarks } from '../../web/app/core/clinic-measures.js';
import { ownerExport } from '../../web/app/core/owner-export.js';
import { slotCatalogue } from '../../web/app/core/slots.js';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';

const END = '2027-01-29T19:00:00.000Z'; // Friday 15:00 at the example site (UTC-4)
const WEEK = 7 * 864e5;
const WANT_BOTH_MIN = [24, 26, 16, 25]; // #486: clinic weeks from Monday (7 days back from now gave 30, 33, 17, 18); #378: today's clinics run a little behind, so week 4 is 25 (was 22)
const MON_25 = Date.parse('2027-01-25T04:00:00.000Z'); // Mon 25 Jan 00:00 at the site
const mins = (sec) => Math.round(sec / 60);

async function monthCore() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  return core;
}

test('done_when (#411, #486): clinicWeeks gives the last 4 clinic weeks; both sites wait to be seen 24, 26, 16, 25 min', () => {
  const { events, entities } = generateHospital({ end: END, example: 'polyclinic' });
  const weeks = clinicWeeks(events, { end: END, entities, catalogue: slotCatalogue(MODULE_PACKS, null) });
  assert.equal(weeks.length, 4);
  assert.deepEqual(weeks.map((w) => w.n), [1, 2, 3, 4]);
  assert.deepEqual(weeks.map((w) => w.to - w.from), [WEEK, WEEK, WEEK, Date.parse(END) - MON_25], 'three whole Monday weeks, then Monday to now');
  assert.equal(weeks[3].to, Date.parse(END), 'the last week ends now');
  assert.deepEqual(weeks.map((w) => mins(w.both.waitToBeSeenMedianSec)), WANT_BOTH_MIN);
  assert.deepEqual(weeks.map((w) => w.both.seen), [100, 113, 173, 148], 'patients in each median (#486; 7 days back from now gave 101, 106, 177, 160; #378 moved week 4 from 146 to 148)');
  // Each week is exactly the one calculation for that week; per site, and the sites add up to both.
  for (const w of weeks) {
    const m = clinicMeasures(events, { from: w.from, to: w.to, entities, catalogue: slotCatalogue(MODULE_PACKS, null) });
    assert.deepEqual(w.both, m.both);
    assert.deepEqual(Object.keys(w.bySite).sort(), ['site-central', 'site-riverside']);
    for (const k of ['seen', 'missed', 'leftUnseen', 'lateStarts']) assert.equal(w.bySite['site-central'][k] + w.bySite['site-riverside'][k], w.both[k], `week ${w.n} ${k}`);
  }
  // Not a month total: the four weeks differ.
  assert.ok(new Set(weeks.map((w) => w.both.waitToBeSeenMedianSec)).size > 1);
});

test('changeMarks: the change marked on each walk map falls in week 3; a map with no mark gives none', async () => {
  const core = await monthCore();
  const maps = (await core.getMeta('process-maps')).maps;
  const marks = changeMarks(maps);
  assert.deepEqual(marks.map((x) => x.title), ['Clinic visit (Central)', 'Clinic visit (Riverside)']);
  for (const x of marks) {
    const map = maps.find((m) => m.id === x.mapId);
    assert.equal(x.at, Date.parse(map.walks[map.changeAfterWalk].startedAt), 'the first walk after the mark, as the walk chart marks it');
    assert.ok(x.at >= Date.parse(END) - 2 * WEEK && x.at < Date.parse(END) - WEEK, `${x.title}: week 3`);
  }
  assert.deepEqual(changeMarks([{ ...maps[0], changeAfterWalk: null }]), []);
  assert.deepEqual(changeMarks(null), []);
});

test('done_when (#411): Clinic day summary carries the four measures per week, per site and both, the change week marked', async () => {
  const core = await monthCore();
  // #371: late starts are off by default at Example Polyclinic; the four measures include them, so switch them on.
  await runCommand(core, 'ospeli_clinics_late_starts_set', { on: true }, { type: 'human', role: 'outpatient-manager' });
  const out = await runCommand(core, 'ospeli_clinics_day_summary', {}, { type: 'human', role: 'outpatient-manager' });
  const sw = out.siteWeeks;
  assert.ok(sw, 'siteWeeks in the full format');
  assert.equal(sw.weeks.length, 4);
  assert.deepEqual(sw.sites.map((s) => s.id), ['site-central', 'site-riverside']);
  assert.deepEqual(sw.weeks.map((w) => mins(w.both.waitToBeSeenMedianSec)), WANT_BOTH_MIN);
  for (const w of sw.weeks) {
    for (const s of sw.sites) for (const k of ['waitToBeSeenMedianSec', 'missed', 'leftUnseen', 'lateStarts']) assert.ok(k in w.bySite[s.id], `week ${w.n} ${s.id} ${k}`);
    for (const k of ['waitToBeSeenMedianSec', 'missed', 'leftUnseen', 'lateStarts']) assert.ok(k in w.both, `week ${w.n} both ${k}`);
  }
  assert.deepEqual(sw.weeks.map((w) => w.changes.length > 0), [false, true, false, false], 'the change (Sat 16 Jan) is marked in week 2 only, Mon 11 to Mon 18 (#486)');
  assert.deepEqual(sw.weeks[1].changes.map((c) => c.title), ['Clinic visit (Central)', 'Clinic visit (Riverside)']);
  const short = await runCommand(core, 'ospeli_clinics_day_summary', { format: 'short' }, { type: 'human', role: 'outpatient-manager' });
  assert.equal(short.siteWeeks, undefined, 'full format only');
});

// The CSV, read the way a spreadsheet reads it: sections of a title row, a header row and rows.
function sections(text) {
  const rows = text.replace(/^﻿/, '').split('\r\n').map((l) => (l === '' ? [''] : l.split(',')));
  const out = {}; let cur = null;
  for (const r of rows) {
    if (r.length === 1 && r[0] === '') { cur = null; continue; }
    if (!cur) { cur = { header: null, rows: [] }; out[r[0]] = cur; continue; }
    if (!cur.header) cur.header = r; else cur.rows.push(Object.fromEntries(cur.header.map((k, i) => [k, r[i]])));
  }
  return out;
}

test('done_when (#411): the owner CSV has one row per week per site for the four measures; month totals unchanged', async () => {
  const core = await monthCore();
  const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps')]);
  const res = ownerExport({ events, maps: maps.maps, entities, now: END });
  const s = sections(res.text);
  // The month section is as it was: one row per site and one for both.
  assert.equal(s['Clinic measures'].rows.length, 3);
  const wk = s['Clinic measures by week'];
  assert.ok(wk, 'a clearly labelled weekly section');
  for (const k of ['Week', 'From', 'To', 'Site', 'Change marked', 'Median wait to be seen (min)', 'Missed appointments', 'Left before being seen', 'Late clinic starts']) assert.ok(wk.header.includes(k), `column ${k}`);
  assert.equal(wk.rows.length, 4 * 3, 'one row per week per site, and both sites');
  const weeks = clinicWeeks(events, { end: END, entities, catalogue: slotCatalogue(MODULE_PACKS, null) });
  for (const w of weeks) {
    const rows = wk.rows.filter((r) => r.Week === String(w.n));
    assert.deepEqual(rows.map((r) => r.Site), ['Central site', 'Riverside site', 'Both sites']);
    for (const [r, m] of [[rows[0], w.bySite['site-central']], [rows[1], w.bySite['site-riverside']], [rows[2], w.both]]) {
      assert.equal(Number(r['Median wait to be seen (min)']), mins(m.waitToBeSeenMedianSec));
      assert.equal(Number(r['Missed appointments']), m.missed);
      assert.equal(Number(r['Left before being seen']), m.leftUnseen);
      assert.equal(Number(r['Late clinic starts']), m.lateStarts);
      assert.equal(r['Change marked'], w.n === 2 ? 'Yes' : 'No'); // #486: the change (Sat 16 Jan) is in the week from Mon 11
    }
  }
  assert.deepEqual(wk.rows.filter((r) => r.Site === 'Both sites').map((r) => Number(r['Median wait to be seen (min)'])), WANT_BOTH_MIN);
  assert.deepEqual(wk.rows.filter((r) => r.Site === 'Both sites').map((r) => r.From), ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
});
