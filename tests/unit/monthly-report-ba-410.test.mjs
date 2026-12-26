// ospeli/ospeli#410 (and the report bullet of #411): the one-page monthly report (P19) never mixes
// walks from before and after the change a person marked on a walk map.
//  - Part 1 gives two figures, before the change and after it, for the step that was the longest
//    wait before the change; never one figure from walks on both sides of the mark.
//  - Part 2 also gives the wait of a step an action names, before and after, split at the mark
//    (the Result page's own before-and-after table, result-data.js compareModel).
//  - "Changed on" is never the next walk's date: the mark keeps no date, so the report says
//    "first walk after the change: <date>".
//  - #411: the clinic's "wait to be seen" (P18, core/clinic-measures.js) before and after the change.
// Example Polyclinic's month (P21) with the clock on 29 Jan 2027, so the four weeks sit inside
// January: Central has 14 walks, the change marked after walk 6. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { waitBeforeOf } from '../../web/app/modules/result-data.js';
import { monthReportData, longestLines, changedOnWords } from '../../web/app/modules/monthly-report.js';

const END = '2027-01-29T14:20:00Z'; // Friday 10:20 at the example site (UTC-4)
const OFF = -240;

async function month() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps')]);
  return { events, entities, maps: maps.maps, r: monthReportData(events, { month: '2027-01', entities, maps: maps.maps, now: END }) };
}
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// A step's wait before it on each walk, read straight from the walk records (its first time on the walk).
const waitsOf = (map, stepId, ns) => ns.map((n) => map.walks[n - 1].steps.find((s) => s.stepId === stepId)).filter(Boolean).map(waitBeforeOf);

test('the fixture: Central has 14 walks in January, the change marked after walk 6', async () => {
  const { maps } = await month();
  const central = maps.find((m) => m.title === 'Clinic visit (Central)');
  assert.equal(central.walks.length, 14);
  assert.equal(central.changeAfterWalk, 6);
  assert.ok(central.walks.every((w) => w.startedAt.startsWith('2027-01')), 'all in one calendar month');
});

test('done_when 1 (#410): Part 1 gives "Before the change" (6 walks) and "After" (8 walks), never one figure from both sides', async () => {
  const { maps, r } = await month();
  const central = maps.find((m) => m.title === 'Clinic visit (Central)');
  const lw = r.longestWait;
  assert.equal(lw.map, 'Clinic visit (Central)');
  assert.equal(lw.step, 'Seen by a doctor');
  assert.ok(lw.before && lw.after, `split at the mark: ${JSON.stringify(lw)}`);
  assert.equal(lw.before.walks, 6);
  assert.equal(lw.after.walks, 8);
  const doc = 'map-001-s4';
  const b = Math.round(med(waitsOf(central, doc, [1, 2, 3, 4, 5, 6])));
  const a = Math.round(med(waitsOf(central, doc, [7, 8, 9, 10, 11, 12, 13, 14])));
  const mixed = Math.round(med(waitsOf(central, doc, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])));
  assert.equal(lw.before.medianSec, b, 'before: the 6 walks before the mark only');
  assert.equal(lw.after.medianSec, a, 'after: the 8 walks after the mark only');
  assert.ok(b > a);
  assert.notEqual(lw.medianSec, mixed, 'the headline is never the median of walks on both sides');
  const [one, two] = longestLines(lw);
  assert.equal(one, `Before the change: ${Math.round(b / 60)} min before “Seen by a doctor” (6 walks)`);
  assert.equal(two, `After: ${Math.round(a / 60)} min (8 walks)`);
});

test('a map with no mark, or a month on one side of it, still gives one figure, said for that side', async () => {
  const { events, entities, maps } = await month();
  const unmarked = maps.map((m) => { const { changeAfterWalk, ...rest } = m; return rest; });
  const r = monthReportData(events, { month: '2027-01', entities, maps: unmarked, now: END });
  assert.equal(r.longestWait.before, undefined);
  assert.equal(longestLines(r.longestWait).length, 1);
  assert.match(longestLines(r.longestWait)[0], /^\d+ min before “Seen by a doctor”$/);
});

test('done_when 2 (#410): Part 2 gives the wait of the step an action names, before and after, split at the mark', async () => {
  const { maps, r } = await month();
  const central = maps.find((m) => m.title === 'Clinic visit (Central)');
  const c = r.beforeAfter.find((x) => x.map === 'Clinic visit (Central)');
  // The example's first action is raised from Central's step 4, "Seen by a doctor" (map001-4).
  const doc = c.steps.find((s) => s.step === 'Seen by a doctor');
  assert.ok(doc, `Central's action step: ${JSON.stringify(c.steps)}`);
  const bw = waitsOf(central, 'map-001-s4', [1, 2, 3, 4, 5, 6]);
  const aw = waitsOf(central, 'map-001-s4', [7, 8, 9, 10, 11, 12, 13, 14]);
  assert.equal(doc.before.n, 6); assert.equal(doc.after.n, 8);
  assert.equal(doc.before.min, Math.min(...bw)); assert.equal(doc.before.max, Math.max(...bw));
  assert.equal(doc.after.min, Math.min(...aw)); assert.equal(doc.after.max, Math.max(...aw));
  // #445: the step an action names is read with the end count (6 before, 8 after: enough walks).
  assert.match(doc.words, /^“Seen by a doctor”: wait \d+ to \d+ min before, \d+ to \d+ min after; a signal worth a closer look: 14 of the 14 walks sit outside the other side's range; the waits after the change were shorter$/);
  assert.equal(doc.dir, 'signal');
  // Riverside's action names its step 4, its longest wait (25 Dec 2026, 30 reviews: it named step 3).
  const rv = r.beforeAfter.find((x) => x.map === 'Clinic visit (Riverside)');
  // 26 Dec 2026: 5 walks before and 6 after (4 and 4 before it), so its step is read with the end count too.
  const rs = rv.steps.find((s) => s.step === 'Seen by a doctor');
  assert.deepEqual([rs.before.n, rs.after.n], [5, 6]);
  assert.match(rs.words, /; a signal worth a closer look: 11 of the 11 walks sit outside the other side's range; the waits after the change were shorter$/);
  assert.equal(rs.dir, 'signal');
});

test('done_when 3 (#410): "changed on" never prints the next walk\'s date as the day of the change', async () => {
  const { maps, r } = await month();
  const central = maps.find((m) => m.title === 'Clinic visit (Central)');
  const c = r.beforeAfter.find((x) => x.map === 'Clinic visit (Central)');
  assert.equal(c.firstAfter, central.walks[6].startedAt);
  const words = changedOnWords(c, OFF);
  assert.equal(words, 'change marked after walk 6; first walk after the change: 16 Jan');
  assert.doesNotMatch(words, /changed on/);
  // A mark with no walk after it yet.
  assert.equal(changedOnWords({ afterWalk: 3, firstAfter: null }, OFF), 'change marked after walk 3; no walk after the change yet');
});

test('#411 report bullet: the clinic\'s wait to be seen before and after the change, split at the change, the days in between left out', async () => {
  const { events, entities, maps, r } = await month();
  const cw = r.clinicWait;
  assert.ok(cw && cw.split, JSON.stringify(cw));
  // The change is somewhere between the last walk before the mark and the first walk after it: those
  // days are in neither side. Changed by #422 (it was: the latest walk before ANY mark and the earliest
  // walk after ANY mark, for every row, which mixed one site's days with the other's): each site now
  // splits at its own map's walks (the example's maps say their site), and both sites before the
  // earliest change and after the latest one. Every window and every figure is still checked exactly.
  const dayStart = (t) => { const l = t + OFF * 60e3; return l - (l % 864e5) - OFF * 60e3; };
  const lo = Date.parse(r.from); const hi = Date.parse(r.to);
  const want = (from, to) => clinicMeasures(events, { from, to, entities, offsetMinutes: OFF });
  const own = {};
  for (const m of maps) {
    const fa = dayStart(Date.parse(m.walks[m.changeAfterWalk].startedAt));
    own[m.siteId] = { beforeTo: Math.min(fa, dayStart(Date.parse(m.walks[m.changeAfterWalk - 1].startedAt)) + 864e5), afterFrom: fa };
  }
  assert.deepEqual(Object.keys(own).sort(), ['site-central', 'site-riverside']);
  for (const id of ['site-central', 'site-riverside']) {
    assert.equal(Date.parse(cw.windows[id].beforeTo), own[id].beforeTo, id);
    assert.equal(Date.parse(cw.windows[id].afterFrom), own[id].afterFrom, id);
    const b = want(lo, own[id].beforeTo); const a = want(own[id].afterFrom, hi);
    assert.equal(cw.before.bySite[id].waitToBeSeenMedianSec, b.bySite[id].waitToBeSeenMedianSec);
    assert.equal(cw.after.bySite[id].waitToBeSeenMedianSec, a.bySite[id].waitToBeSeenMedianSec);
    assert.equal(cw.before.bySite[id].seen, b.bySite[id].seen);
    assert.equal(cw.after.bySite[id].seen, a.bySite[id].seen);
  }
  const bothTo = Math.min(...Object.values(own).map((x) => x.beforeTo)); const bothFrom = Math.max(...Object.values(own).map((x) => x.afterFrom));
  assert.equal(Date.parse(cw.beforeTo), bothTo);
  assert.equal(Date.parse(cw.afterFrom), bothFrom);
  const b = want(lo, bothTo); const a = want(bothFrom, hi);
  assert.equal(cw.before.both.waitToBeSeenMedianSec, b.both.waitToBeSeenMedianSec);
  assert.equal(cw.before.both.seen, b.both.seen);
  assert.equal(cw.after.both.waitToBeSeenMedianSec, a.both.waitToBeSeenMedianSec);
  assert.equal(cw.after.both.seen, a.both.seen);
  assert.ok(cw.before.both.waitToBeSeenMedianSec > cw.after.both.waitToBeSeenMedianSec, 'shorter after the change in the example');
  assert.ok(b.both.seen > 50 && a.both.seen > 50);
});

test('#411: with no change marked, the clinic\'s wait to be seen is given for the whole month', async () => {
  const { events, entities, maps } = await month();
  const unmarked = maps.map((m) => { const { changeAfterWalk, ...rest } = m; return rest; });
  const r = monthReportData(events, { month: '2027-01', entities, maps: unmarked, now: END });
  const whole = clinicMeasures(events, { from: r.from, to: r.to, entities, offsetMinutes: OFF });
  assert.equal(r.clinicWait.split, false);
  assert.equal(r.clinicWait.month.both.waitToBeSeenMedianSec, whole.both.waitToBeSeenMedianSec);
});
