// Result, crew night 15 (29 Nov walking change, ospeli/ospeli#213 points 4 and 5).
//   A. A moment (Arrived, Left department, Results back) reads as a moment everywhere on the Result:
//      never "0 s" or "under 1 min" hands-on; a walk that begins with an arrival moment says "The clock
//      started here" on its first row, never a wait of 0, and that row is never a longest wait.
//   B. Before and after: each totals row says its own base when it is not the column head's
//      ("1 of 2 walks, walked to the end").
//   C. Before and after: a step after the visit is said as the walk-by-walk table says it, never a
//      "wait", and has no difference in the wait.
// Synthetic emergency department and imaging visits at no real site; the clock is moved by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { walkItems, resultTable, rowCellWords, walksLongest, compareModel, csvOf, CSV_HEAD, recordFromSteps, afterVisitText } from '../../web/app/modules/result-data.js';
import { resultModel, summaryOf } from '../../web/app/modules/result-view.js';
import { stepsInSeconds, walkRanges } from '../../web/app/core/walk.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const parse = (csv) => csv.trimEnd().split('\r\n').map((l) => l.match(/"(?:[^"]|"")*"/g).map((f) => f.slice(1, -1)));
const day = (iso) => iso.slice(0, 10); const clock = (iso) => iso.slice(11, 16);

// Walk-in visit: Arrived (moment, 40 s after "Start the walk"), Booked in, Triage, Seen by a
// clinician, Left department (moment, after a 3 min 20 s wait). A second walk of the same list.
async function edMap({ second = true } = {}) {
  const x = await setup('2026-11-16T09:00:00.000Z');
  await x.tap('ospeli_walks_start', { department: 'emergency', title: 'Walk-in visit', guidanceSeen: true });
  x.tick(40); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  for (const [n, w, k] of [[2, 120, 60], [3, 300, 120], [4, 900, 300]]) { x.tick(w); await x.tap('ospeli_walks_step_start', { listStep: n }); x.tick(k); await x.tap('ospeli_walks_step_done'); }
  x.tick(200); await x.tap('ospeli_walks_step_start', { listStep: 8 });
  x.tick(5); const { mapId } = await x.tap('ospeli_walks_finish', { leftover: 'did-not-happen' });
  if (second) {
    x.tick(86400);
    await x.tap('ospeli_walks_start', { mapId, guidanceSeen: true });
    x.tick(75); await x.tap('ospeli_walks_step_start'); // Arrived: one tap
    for (const [w, k] of [[60, 60], [600, 100], [1200, 240]]) { x.tick(w); await x.tap('ospeli_walks_step_start'); x.tick(k); await x.tap('ospeli_walks_step_done'); }
    // Left department: one tap, by its place on the list (#211 item 2). Walk 1's untapped list steps
    // 5 to 7 stay on the list since #467 item 6 (#293), so it is 8, and they did not happen on this visit either.
    x.tick(90); await x.tap('ospeli_walks_step_start', { listStep: 8 });
    x.tick(5); await x.tap('ospeli_walks_finish', { leftover: 'did-not-happen' });
  }
  const m = await x.tap('ospeli_maps_get', { mapId });
  const raw = await x.core.getMeta('process-maps');
  const records = second ? raw.maps.find((y) => y.id === mapId).walks : [recordFromSteps(stepsInSeconds(m.today.steps), m.walk)];
  return { m, list: m.today.steps, records, rg: m.range };
}

test('A: a moment is a moment in the data: the first arrival tap starts the clock, a later moment keeps its wait', async () => {
  const { list, records } = await edMap({ second: false });
  const items = walkItems(list, records[0]);
  assert.deepEqual(items.map((x) => [x.name, !!x.moment, !!x.clockStart]),
    [['Arrived', true, true], ['Booked in', false, false], ['Triage', false, false], ['Seen by a clinician', false, false], ['Left department', true, false]]);
  assert.equal(items[4].waitSec, 200, 'the wait before a moment is kept');
});

test('A: the per-step table says "The clock started here" and "a moment", never 0 s, 0 min or under 1 min of hands-on', async () => {
  const { list, records } = await edMap();
  const rows = resultTable(list, records);
  const words = (name) => rows.find((r) => r.name === name).cells.map((c) => rowCellWords(rows.find((r) => r.name === name), c));
  assert.deepEqual(words('Arrived'), ['The clock started here', 'The clock started here']);
  // One rule for a wait (#228): seconds under 5 minutes (200 s and 90 s).
  assert.deepEqual(words('Left department'), ['wait 3 min 20 s · a moment', 'wait 1 min 30 s · a moment']);
  for (const r of rows.filter((y) => y.moment)) for (const c of r.cells) assert.doesNotMatch(rowCellWords(r, c), /\b0 s\b|\b0 min\b|under 1 min$|wait 0/, r.name);
  assert.equal(words('Triage')[0], 'wait 5 min · 2 min', 'other steps unchanged');
});

test('A: the first row of a walk that began with "Arrived" is never a longest wait', async () => {
  const { list, records, rg } = await edMap();
  const lo = walksLongest(list, records, rg);
  for (const w of lo.walks) assert.ok(!w.longest.some((l) => l.name === 'Arrived'), JSON.stringify(w.longest));
  assert.deepEqual(lo.walks.map((w) => w.longest.map((l) => l.name)), [['Seen by a clinician'], ['Seen by a clinician']]);
});

test('A: Copy as text says the moments in words', async () => {
  const { m, list, records, rg } = await edMap();
  const model = resultModel({ m, rg, records, list, day, clock });
  const t = summaryOf({ model, headLines: [m.title], headline: 'Longest wait: x', totals: [], read: 'r' });
  assert.match(t, /1\. Arrived \(Patient, a moment\): The clock started here \| The clock started here/);
  assert.match(t, /8\. Left department \(Patient, a moment\): wait 3 min 20 s · a moment \| wait 1 min 30 s · a moment/);
  assert.doesNotMatch(t, /wait under 1 min · under 1 min|wait 0/);
});

test('A: before and after: a moment never has hands-on words; the clock start is no difference in the wait', async () => {
  const { list, records, rg } = await edMap();
  const c = compareModel({ list, records, rg, afterWalk: 1 });
  const arrived = c.rows.find((r) => r.name === 'Arrived');
  assert.equal(arrived.beforeText, 'The clock started here');
  assert.equal(arrived.afterText, 'The clock started here');
  assert.equal(arrived.diff.dir, 'none');
  assert.doesNotMatch(arrived.diff.text, /shorter|longer|same|wait/);
  const left = c.rows.find((r) => r.name === 'Left department');
  assert.equal(left.beforeText, 'wait 3 min 20 s · a moment');
  assert.equal(left.afterText, 'wait 1 min 30 s · a moment');
  // 1 walk a side: too few for a direction (#445); the wait before a moment is still a row with both sides.
  assert.equal(left.diff.dir, 'too-few', 'the wait before a moment is still a row, and too few walks to compare');
  assert.equal(left.diff.text, 'too few walks to compare');
  assert.match(c.need, /^Too few walks to compare: 4 more before, 4 more after\./);
});

test('A: the CSV says which steps are moments, in a column of its own; the other columns stay where they were', async () => {
  const { list, records } = await edMap();
  const rows = parse(dropClosing(csvOf({ title: 'Walk-in visit', department: 'Emergency department', deptId: 'emergency', list, records, dateOf: day })));
  const col = rows[0].indexOf('moment');
  assert.ok(col > 0, rows[0].join('|'));
  assert.equal(rows[0].indexOf('after the visit'), col - 1, 'beside "after the visit"');
  assert.deepEqual(CSV_HEAD.slice(0, 14), ['map', 'department', 'walk number', 'walk date', 'step order', 'step', 'role', 'on list', 'wait seconds', 'hands-on seconds', 'not-seen seconds', 'interrupted count', 'stood still seconds (not in wait seconds)', 'done again']);
  assert.deepEqual(CSV_HEAD.slice(0, -5).slice(-5), ['name from', 'role from', 'wait reason (recorded on the walk)', 'last stop reason (recorded on the walk)', 'step name typed']); // #124 item 5 (28 Dec 2026) adds five columns after these; they keep their place.
  const walk1 = rows.slice(1).filter((r) => r[2] === '1' && r[14] === 'timed').map((r) => [r[5], r[col]]);
  assert.deepEqual(walk1, [['Arrived', 'yes (the clock started here)'], ['Booked in', 'no'], ['Triage', 'no'], ['Seen by a clinician', 'no'], ['Left department', 'yes']]);
});

// ---- B and C: a synthetic imaging list with a step after the visit ----
const list = [{ id: 's1', name: 'Arrived', role: 'Patient' }, { id: 's2', name: 'Scan', role: 'Imaging staff' }, { id: 's3', name: 'Left', role: 'Patient' },
  { id: 's4', name: 'Report signed', role: 'Radiologist', afterVisit: true }];
const rec = (id, d, steps, extra = {}) => ({ id, startedAt: `2026-11-${d}T09:00:00Z`, finishedAt: `2026-11-${d}T10:00:00Z`, steps: steps.map(([stepId, waitSec, workSec, x = {}]) => ({ stepId, waitSec, workSec, ...x })), ...extra });
const W1 = rec('w1', 17, [['s1', 60, 60], ['s2', 600, 900], ['s3', 60, 30], ['s4', 600, 60, { afterVisit: true }]]);
// Walk 2 stopped before "Left": in the rows, out of the totals.
const W2 = rec('w2', 18, [['s1', 60, 60], ['s2', 780, 840]], { stoppedEarly: true, notTimed: ['s3', 's4'] });
const W3 = rec('w3', 19, [['s1', 30, 60], ['s2', 300, 900], ['s3', 30, 30], ['s4', 900, 60, { afterVisit: true }]]);
const ALL = [W1, W2, W3];
const rg = walkRanges(list, ALL);

test('B (#213 point 4): a totals row says its own base when it covers fewer walks than the column head', () => {
  const c = compareModel({ list, records: ALL, rg, afterWalk: 2 });
  assert.deepEqual(c.heads.slice(0, 2), ['Before (2 walks)', 'After (1 walk)']);
  for (const t of c.totals) {
    assert.match(t.beforeText, / \(1 of 2 walks, walked to the end\)$/, `${t.label}: ${t.beforeText}`);
    assert.doesNotMatch(t.afterText, /walked to the end/, 'the after side covers its one walk: the head says it');
  }
  assert.equal(c.totals[0].beforeText, '29 min (1 of 2 walks, walked to the end)');
  // The step rows still cover both walks before.
  assert.equal(c.rows.find((r) => r.stepId === 's2').beforeText, 'wait 10 to 13 min · 14 to 15 min');
  // No walk walked to the end on a side: said, not "not timed".
  const none = compareModel({ list, records: [W2, W3], rg: walkRanges(list, [W2, W3]), afterWalk: 1 });
  assert.equal(none.totals[0].beforeText, 'no walk walked to the end');
  assert.equal(none.totals[0].diff.dir, 'none');
});

test('C (#213 point 5): a step after the visit is said as the walk-by-walk table says it: never a wait, no difference in the wait', () => {
  const c = compareModel({ list, records: ALL, rg, afterWalk: 2 });
  const later = c.rows.find((r) => r.stepId === 's4');
  assert.equal(later.afterVisit, true);
  assert.equal(later.beforeText, '10 min after the visit · took 1 min (on 1 of 2 walks)');
  assert.equal(later.afterText, '15 min after the visit · took 1 min');
  assert.equal(later.diff.dir, 'none');
  for (const s of [later.beforeText, later.afterText, later.diff.text]) assert.doesNotMatch(s, /\bwait\b|shorter|longer/, s);
  // The walk-by-walk table words it the same way, from the same helper.
  const rows = resultTable(list, [W1]);
  const r = rows.find((y) => y.stepId === 's4');
  assert.equal(rowCellWords(r, r.cells[0]), afterVisitText('10 min', '1 min'));
  // In no visit figure: the totals are the visit's own.
  const wait = c.totals.find((t) => t.label === 'Waiting in all');
  assert.equal(wait.before.max, 720);
});
