// Result, crew night 7: the result agrees with itself. The CSV's wait is the table's wait (the time
// a step stood still after an interruption is its own column, not inside the wait) and the rows still
// add up to each walk's waiting; the CSV says which steps were after the visit; "shorter, by under
// 1 min" when a side is under a minute; the totals and a walk's own line say the same minutes for a
// walk that was paused; names checked at Finish are said once. Synthetic walks at no real site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { csvOf, CSV_HEAD, diffWords, confirmedLine, recordFromSteps, walksLongest } from '../../web/app/modules/result-data.js';
import { rangeWords, totalSpan, walkWaitWords } from '../../web/app/modules/result-words.js';
import { stepsInSeconds } from '../../web/app/core/walk.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const list = [{ id: 's1', name: 'Arrived', role: 'Patient' }, { id: 's2', name: 'Scan', role: 'Imaging staff' }, { id: 's3', name: 'Report sent', role: 'Imaging staff', afterVisit: true }];
const REC = { id: 'w1', startedAt: '2026-11-20T09:00:00Z', steps: [
  { stepId: 's1', waitSec: 60, workSec: 120 },
  // Waited 90 s, worked 60 s, stood still 300 s after an interruption, then 240 s more.
  { stepId: 's2', waitSec: 390, interruptedWaitSec: 300, interruptions: 1, interrupted: true, workSec: 300 },
  { stepId: 's3', waitSec: 600, workSec: 60, afterVisit: true }] };
const parse = (csv) => csv.trimEnd().split('\r\n').map((l) => l.match(/"(?:[^"]|"")*"/g).map((f) => f.slice(1, -1)));

test('item 2: the CSV wait is the wait before the step, the time it stood still is its own column, and the rows add up to the walk\'s waiting', () => {
  const rows = parse(dropClosing(csvOf({ title: 'Outpatient CT', department: 'Imaging', list, records: [REC], dateOf: (iso) => iso.slice(0, 10) })));
  const head = rows[0];
  const col = (name) => head.indexOf(name);
  assert.ok(!head.some((x) => /inside wait/.test(x)), `no heading says the stood-still time is inside the wait: ${head}`);
  assert.ok(col('stood still seconds (not in wait seconds)') > 0);
  const scan = rows.find((r) => r[col('step')] === 'Scan');
  assert.equal(scan[col('wait seconds')], '90');
  assert.equal(scan[col('stood still seconds (not in wait seconds)')], '300');
  const sum = (c) => rows.slice(1).filter((r) => r[col('after the visit')] === 'no').reduce((n, r) => n + Number(r[c] || 0), 0);
  assert.equal(sum(col('wait seconds')) + sum(col('stood still seconds (not in wait seconds)')), 60 + 390, 'wait plus stood still is the walk\'s waiting');
});

test('item 5: the CSV has an after-the-visit column, yes or no on every row', () => {
  const rows = parse(dropClosing(csvOf({ title: 'Outpatient CT', department: 'Imaging', list, records: [{ ...REC, steps: REC.steps.slice(0, 2) }, REC], dateOf: (iso) => iso.slice(0, 10) })));
  const c = rows[0].indexOf('after the visit');
  assert.equal(CSV_HEAD[c], 'after the visit');
  // Walk 1 did not time "Report sent": its not-timed row still says it is a step after the visit.
  assert.deepEqual(rows.slice(1).map((r) => [r[2], r[5], r[c]]), [['1', 'Arrived', 'no'], ['1', 'Scan', 'no'], ['1', 'Report sent', 'yes'], ['2', 'Arrived', 'no'], ['2', 'Scan', 'no'], ['2', 'Report sent', 'yes']]);
});

test('item 3 (#198 point 4): "shorter, by under 1 min" when a side is under a minute and the difference is too', () => {
  const one = (s) => ({ n: 1, min: s, max: s });
  assert.deepEqual(diffWords(one(60), one(30)), { dir: 'shorter', text: 'shorter, by under 1 min (1 walk before, 1 walk after)' });
  assert.deepEqual(diffWords(one(30), one(75)), { dir: 'longer', text: 'longer, by under 1 min (1 walk before, 1 walk after)' });
  // A difference of a minute or more with a side under a minute: from the seconds, never "under".
  assert.deepEqual(diffWords(one(200), one(20)), { dir: 'shorter', text: 'shorter by 3 min (1 walk before, 1 walk after)' });
  // Ranges: the near end can be under a minute.
  assert.deepEqual(diffWords({ n: 2, min: 70, max: 240 }, { n: 2, min: 20, max: 40 }), { dir: 'shorter', text: 'shorter by up to 4 min' });
  // Both whole minutes: as before.
  assert.deepEqual(diffWords(one(780), one(300)), { dir: 'shorter', text: 'shorter by 8 min (1 walk before, 1 walk after)' });
});

test('item 4: the totals and a paused walk\'s own line give that walk the same whole minutes', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true, title: 'Walk-in X-ray' });
  for (const [w, k, name] of [[60, 60, 'Came in'], [300, 60, 'X-ray taken']]) { x.tick(w); await x.tap('ospeli_walks_step_start'); x.tick(k); await x.tap('ospeli_walks_step_done'); await x.tap('ospeli_walks_step_name', { name, role: 'Imaging staff' }); }
  x.tick(5); const { mapId } = await x.tap('ospeli_walks_finish');
  x.tick(86400);
  // Walk 2: 630 s of the wait before the X-ray were seen (10 min 30 s), 120 s were not (paused).
  await x.tap('ospeli_walks_start', { guidanceSeen: true, mapId });
  x.tick(60); await x.tap('ospeli_walks_step_start'); x.tick(60); await x.tap('ospeli_walks_step_done');
  x.tick(200); await x.tap('ospeli_walks_pause'); x.tick(120); await x.tap('ospeli_walks_resume'); x.tick(370);
  await x.tap('ospeli_walks_step_start'); x.tick(60); await x.tap('ospeli_walks_step_done'); x.tick(5);
  await x.tap('ospeli_walks_finish');
  const rg = (await x.tap('ospeli_maps_get', { mapId })).range;
  const total = rangeWords(totalSpan(rg, 'wait'));
  const lines = rg.walks.map((w) => walkWaitWords(w.waitSec, w.waitNotSeenSec));
  assert.equal(total, '6 to at least 10 min');
  assert.deepEqual(lines, ['6 min', 'at least 10 min'], 'walk 2\'s own line says the minutes the total gives it');
  // The paused walk giving the low end: the same rounding down there too.
  const lo = { walks: [{ complete: true, waitSec: 590, waitNotSeenSec: 60 }, { complete: true, waitSec: 900 }] };
  assert.equal(rangeWords(totalSpan(lo, 'wait')), '9 min 50 s to 15 min · partly not seen');
  assert.equal(walkWaitWords(590, 60), 'at least 9 min 50 s');
});

test('item 5: names checked at Finish are said once; nothing when they were not', async () => {
  const walkOnce = async (confirm) => {
    const x = await setup();
    await x.tap('ospeli_walks_start', { guidanceSeen: true, department: 'imaging', title: 'Outpatient CT' });
    // List steps 2 to 4: step 1, "Arrived", is a one-tap moment since 1 Dec 2026 (#199 point 1).
    for (const n of [2, 3, 4]) { x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: n }); x.tick(120); await x.tap('ospeli_walks_step_done'); }
    x.tick(5);
    const { mapId } = await x.tap('ospeli_walks_finish', confirm ? { namesConfirmed: true } : {});
    const m = await x.tap('ospeli_maps_get', { mapId });
    const steps = stepsInSeconds(m.today.steps);
    return { steps, rec: recordFromSteps(steps, m.walk) };
  };
  const yes = await walkOnce(true);
  assert.equal(confirmedLine(yes.steps, [yes.rec]), 'Step names were checked at the end of the walk.');
  const no = await walkOnce(false);
  assert.equal(confirmedLine(no.steps, [no.rec]), null);
  // Two walks, the first checked: the walk is named.
  assert.equal(confirmedLine(yes.steps, [yes.rec, { ...no.rec, steps: no.rec.steps.map(({ nameFrom, roleFrom, ...s }) => s) }]), 'Step names were checked at the end of walk 1.');
});

test('acceptance: a step after the visit is never a walk\'s longest wait', () => {
  const rg = { walks: [{ usable: true }] };
  const lo = walksLongest(list, [REC], rg);
  assert.deepEqual(lo.walks[0].longest.map((l) => [l.name, l.waitSec]), [['Scan', 90]], 'the 600 s before "Report sent" is not named; the scan\'s 90 s before it is');
});
