// ospeli/ospeli#430 (design audit, 7 Dec; pilot pack P6): one walk showed up to four different waiting
// totals ("4 min", "at least 3 min", "38 s to at least 3 min"), "No wait of 30 seconds or more" beside
// "3 min waiting", and time the work stood still (a step interrupted, then carried on) could never be
// the longest hold-up. The audit's walk, made through the command layer on a clock moved by hand.
// Synthetic day-surgery visit at no real site; made-up step names and times.
//
// The one definition (result-data.js walkWaiting): waiting in all = the waits before each step plus
// the time a step stood still; time not seen (paused) is in neither; "at least", rounded down, only
// for a walk paused during a wait. The one rounding rule for a total and the one tie rule are P6's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { stepsInSeconds } from '../../web/app/core/walk.js';
import * as data from '../../web/app/modules/result-data.js';
import * as words from '../../web/app/modules/result-words.js';
import { resultModel, summaryOf, longestLine } from '../../web/app/modules/result-view.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const human = { type: 'human', role: 'ops-manager' };
const NAMES = [['Arrived at day unit', 'Patient'], ['Admission checks', 'Nurse'], ['Changed for theatre', 'Patient'], ['Seen by anaesthetist', 'Doctor'], ['Walked to theatre', 'Porter']];
// Walk 1: [wait, work]; Admission checks interrupted after 30 s, stood still 61 s, then 45 s more;
// a pause of 40 s during the wait before "Changed for theatre" (10 s seen before it, 15 s after).
// Waits seen 20 + 51 + 25 + 28 + 54 = 178 s, stood still 61 s: waiting in all 239 s ("at least 3 min").
// Walk 2, the same map: waits 10 + 8 + 5 + 10 + 5 = 38 s, no pause, no interruption.
export const WALK2 = [[10, 30], [8, 60], [5, 40], [10, 80], [5, 25]];

export async function auditWalks({ second = true } = {}) {
  let t = Date.parse('2026-12-07T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  const name = (i) => tap('ospeli_walks_step_name', { name: NAMES[i][0], role: NAMES[i][1] });
  await tap('ospeli_walks_start', { guidanceSeen: true, title: 'Day surgery visit', department: 'outpatients' });
  tick(20); await tap('ospeli_walks_step_start'); tick(40); await tap('ospeli_walks_step_done'); await name(0);
  tick(51); await tap('ospeli_walks_step_start'); tick(30); await tap('ospeli_walks_step_done', { interrupted: true }); await name(1);
  tick(61); await tap('ospeli_walks_step_start', { resume: true }); tick(45); await tap('ospeli_walks_step_done');
  tick(10); await tap('ospeli_walks_pause'); tick(40); await tap('ospeli_walks_resume'); tick(15);
  await tap('ospeli_walks_step_start'); tick(60); await tap('ospeli_walks_step_done'); await name(2);
  tick(28); await tap('ospeli_walks_step_start'); tick(90); await tap('ospeli_walks_step_done'); await name(3);
  tick(54); await tap('ospeli_walks_step_start'); tick(30); await tap('ospeli_walks_step_done'); await name(4);
  const { mapId } = await tap('ospeli_walks_finish', { namesConfirmed: true });
  const one = await tap('ospeli_maps_get', { mapId });
  if (!second) return { core, one, mapId };
  tick(3600);
  await tap('ospeli_walks_start', { guidanceSeen: true, mapId });
  for (const [wait, work] of WALK2) { tick(wait); await tap('ospeli_walks_step_start'); tick(work); await tap('ospeli_walks_step_done'); }
  await tap('ospeli_walks_finish', {});
  const two = await tap('ospeli_maps_get', { mapId });
  const raw = await core.getMeta('process-maps', null);
  return { core, one, two, mapId, records: raw.maps.find((x) => x.id === mapId).walks };
}
const day = () => 'Mon 7 Dec'; const clock = () => '09:00';
const csvRows = (csv) => csv.trimEnd().split('\r\n').map((l) => l.match(/"(?:[^"]|"")*"/g).map((f) => f.slice(1, -1)));

test('#430 one walk: one waiting total, the same figure in the totals, the bar, Copy as text, the CSV and the core', async () => {
  const { one } = await auditWalks({ second: false });
  const list = one.today.steps;
  const rec = data.recordFromSteps(stepsInSeconds(list), one.walk);
  const wt = data.walkWaiting(list, rec);
  assert.deepEqual([wt.sec, wt.stoodSec, wt.notSeenSec, wt.words], [239, 61, 40, 'at least 3 min 59 s'], 'waits 178 s + stood still 61 s; paused during a wait');
  assert.equal(one.today.statsSec.wait, wt.sec, 'the core\'s figure is the same seconds');
  // The totals line on the single-walk answer (process.js passes the wait not seen).
  const t = data.oneWalkTotals({ wait: wt.sec, work: one.today.statsSec.work, elapsed: one.today.statsSec.elapsed, notSeen: 40, waitNotSeen: wt.notSeenSec });
  assert.equal(t.waiting, 'at least 3 min 59 s waiting', 'never "4 min" beside "at least 3 min 59 s"');
  // The bar and Copy as text read resultModel's walk.
  const model = resultModel({ m: one, rg: one.range, records: [rec], list, oneWalkTop: words.oneWalkTop(stepsInSeconds(list)).map((x) => x.id), day, clock });
  assert.equal(model.walks[0].wait, 239); assert.equal(model.walks[0].waitWords, 'at least 3 min 59 s');
  const text = summaryOf({ model, headLines: ['Day surgery visit'], headline: 'x', totals: [t.line], read: 'r' });
  assert.match(text, /· waiting at least 3 min 59 s ·/, 'Copy as text, the walk\'s own line');
  assert.match(text, /at least 3 min 59 s waiting/, 'Copy as text, the totals line');
  assert.doesNotMatch(text, /\b4 min waiting|waiting 4 min/);
  // The CSV: every row of the walk carries the walk's one total, and the rows still add up to it.
  const rows = csvRows(dropClosing(data.csvOf({ title: 'Day surgery visit', department: 'Outpatients', list, records: [rec], dateOf: (iso) => iso.slice(0, 10) })));
  const col = (n) => rows[0].indexOf(n);
  assert.ok(col('walk waiting in all seconds (waits plus stood still)') > 0);
  assert.deepEqual([...new Set(rows.slice(1).map((r) => r[col('walk waiting in all seconds (waits plus stood still)')]))], ['239']);
  assert.deepEqual([...new Set(rows.slice(1).map((r) => r[col('walk waiting in all as the Result says it')]))], ['at least 3 min 59 s']);
  const sum = (c) => rows.slice(1).reduce((n, r) => n + Number(r[c] || 0), 0);
  assert.equal(sum(col('wait seconds')) + sum(col('stood still seconds (not in wait seconds)')), 239);
});

test('#430 one walk: the 61 s the work stood still is the longest hold-up, named before the 54 s wait, on the headline and under the bar', async () => {
  const { one } = await auditWalks({ second: false });
  const list = one.today.steps;
  const rec = data.recordFromSteps(stepsInSeconds(list), one.walk);
  const top = words.oneWalkTop(stepsInSeconds(list));
  const model = resultModel({ m: one, rg: one.range, records: [rec], list, oneWalkTop: top.map((x) => x.id), day, clock });
  const HOLD = 'Longest hold-up: 1 min 1 s at “Admission checks” (work stood still). Longest wait: 54 s before “Walked to theatre”';
  assert.equal(model.walks[0].longest, HOLD, 'the line under the bar');
  // The bar outlines that block (data-holdup) beside the longest wait.
  const adm = model.walks[0].items.find((x) => x.name === 'Admission checks');
  assert.deepEqual(model.walks[0].stoodPos, [adm.p]);
  // The headline's own pieces (process.js): the same words.
  const st = data.stoodTop(data.visitItems(list, rec));
  const hu = words.withHoldUp(words.longestOneWalk(top), { waitSec: top[0].wait, waitParts: words.oneWalkParts(top), stood: st.top.map((x) => ({ ...x, at: x.p })) });
  assert.equal(`${hu.lead}${hu.text}`, HOLD);
});

test('#430: "No wait of 30 seconds or more" is never said beside 30 s or more of waiting; a stood-still block alone is named', () => {
  const list = [{ id: 'a', name: 'Booked in', role: 'Reception' }, { id: 'b', name: 'Checks', role: 'Nurse' }, { id: 'c', name: 'Seen', role: 'Doctor' }];
  // A real walk (over 5 minutes) of short waits.
  const small = { id: 'w1', steps: [{ stepId: 'a', waitSec: 20, workSec: 330 }, { stepId: 'b', waitSec: 25, workSec: 40 }, { stepId: 'c', waitSec: 20, workSec: 50 }] };
  const items = data.visitItems(list, small);
  const wt = data.walkWaiting(list, small);
  assert.equal(wt.words, '1 min 5 s');
  assert.equal(longestLine(items, [], { stood: [], total: wt }), 'No single wait of 30 seconds or more on this walk. Its waiting in all (1 min 5 s) is shorter waits added together.');
  assert.doesNotMatch(longestLine(items, [], { stood: [], total: wt }), /^No wait of/);
  // Under 30 s in all on a real walk: the old words stay.
  const tiny = { id: 'w2', steps: [{ stepId: 'a', waitSec: 5, workSec: 330 }, { stepId: 'b', waitSec: 9, workSec: 40 }] };
  assert.equal(longestLine(data.visitItems(list, tiny), [], { total: data.walkWaiting(list, tiny) }), words.NO_LONG_WAIT(false));
  assert.equal(words.NO_LONG_WAIT(false), 'No wait of 30 seconds or more on this walk.');
  // A quick try (5 minutes or less) names its longest short wait: never "No wait" above a waiting share.
  const quick = (steps, l = list) => longestLine(data.visitItems(l, { id: 'q', steps }), [], { total: data.walkWaiting(l, { id: 'q', steps }) });
  assert.equal(quick([{ stepId: 'a', waitSec: 2, workSec: 3 }, { stepId: 'b', waitSec: 5, workSec: 1 }, { stepId: 'c', waitSec: 10, workSec: 2 }]), 'Longest wait: 10 s before “Seen”. A quick try: real waits are usually longer.');
  assert.match(quick([{ stepId: 'a', waitSec: 20, workSec: 30 }, { stepId: 'b', waitSec: 25, workSec: 40 }, { stepId: 'c', waitSec: 20, workSec: 50 }]), /^Longest wait: 25 s before “Checks”\. A quick try:/, 'the same when the short waits add up to more than 30 s');
  assert.match(quick([{ stepId: 'a', waitSec: 5, workSec: 3 }, { stepId: 'b', waitSec: 5, workSec: 1 }]), /^Longest waits, tied: .*“Booked in”.*“Checks”\. A quick try:/, 'the one tie rule');
  assert.equal(quick([{ stepId: 'a', waitSec: 0, workSec: 3 }]), 'No wait of 30 seconds or more on this walk.', 'no wait at all: nothing to name');
  // Every wait under 30 s, and a step stood still 1 min 30 s (r1's walk): the hold-up is named, never "No wait".
  const stood = { id: 'w3', steps: [{ stepId: 'a', waitSec: 20, workSec: 30 }, { stepId: 'b', waitSec: 25 + 90, interruptedWaitSec: 90, interruptions: 1, interrupted: true, workSec: 40 }, { stepId: 'c', waitSec: 20, workSec: 50 }] };
  const its = data.visitItems(list, stood); const st = data.stoodTop(its);
  assert.equal(longestLine(its, [], { stood: st.top, total: data.walkWaiting(list, stood) }), 'Longest hold-up: 1 min 30 s at “Checks” (work stood still)');
  // A wait marked planned or required is left out of the longest wait: the words say so.
  const planned = [{ ...list[0] }, { ...list[1], plannedWait: true }, list[2]];
  const pl = { id: 'w4', steps: [{ stepId: 'a', waitSec: 5, workSec: 30 }, { stepId: 'b', waitSec: 200, workSec: 40 }] }; // under 5 minutes: said the same on a quick try
  assert.equal(longestLine(data.visitItems(planned, pl), [], { total: data.walkWaiting(planned, pl) }), 'No wait of 30 seconds or more on this walk, other than waits marked planned or required.');
});

test('#430 tie rule (P6): a stood-still block exactly as long as the longest wait ties with it, both named in walk order', () => {
  const list = [{ id: 'a', name: 'Booked in', role: 'Reception' }, { id: 'b', name: 'Checks', role: 'Nurse' }, { id: 'c', name: 'Seen', role: 'Doctor' }];
  const rec = { id: 'w1', steps: [{ stepId: 'a', waitSec: 10, workSec: 30 }, { stepId: 'b', waitSec: 10 + 45, interruptedWaitSec: 45, interruptions: 1, interrupted: true, workSec: 40 }, { stepId: 'c', waitSec: 45, workSec: 50 }] };
  const items = data.visitItems(list, rec);
  const c = items.find((x) => x.stepId === 'c');
  assert.equal(longestLine(items, [c.p], { stood: data.stoodTop(items).top, total: data.walkWaiting(list, rec) }), 'Longest hold-ups, tied: 45 s at “Checks” (work stood still) and 45 s before “Seen”');
  // Shorter than the longest wait: the line is the longest wait's alone, as before.
  const short = { id: 'w2', steps: [{ stepId: 'a', waitSec: 10, workSec: 30 }, { stepId: 'b', waitSec: 10 + 40, interruptedWaitSec: 40, interruptions: 1, interrupted: true, workSec: 40 }, { stepId: 'c', waitSec: 45, workSec: 50 }] };
  const its = data.visitItems(list, short);
  const st = data.stoodTop(its); const cc = its.find((x) => x.stepId === 'c');
  assert.equal(longestLine(its, [cc.p], { stood: st.sec >= 45 ? st.top : [], total: data.walkWaiting(list, short) }), 'Longest wait: 45 s before “Seen”');
});

test('#430 two walks: each walk\'s figure is the same in its own line, the range, the CSV and the core; the hands-on range holds each walk\'s own step time', async () => {
  const { two, records } = await auditWalks();
  const list = two.today.steps;
  const rg = two.range;
  const wts = records.map((r) => data.walkWaiting(list, r));
  assert.deepEqual(wts.map((w) => [w.sec, w.words]), [[239, 'at least 3 min 59 s'], [38, '38 s']]);
  assert.deepEqual(rg.walks.map((w) => w.waitSec), [239, 38], 'the core\'s range sums the same seconds');
  const range = words.rangeWords(words.totalSpan(rg, 'wait'));
  assert.equal(range, '38 s to at least 3 min 59 s', 'the two-walk "Waiting" range; its ends are the walks\' own words');
  const model = resultModel({ m: two, rg, records, list, day, clock });
  assert.deepEqual(model.walks.map((w) => w.waitWords), ['at least 3 min 59 s', '38 s']);
  const text = summaryOf({ model, headLines: ['Day surgery visit'], headline: 'x', totals: [], read: 'r' });
  assert.match(text, /Walk 1, [^\n]*· waiting at least 3 min 59 s ·/); assert.match(text, /Walk 2, [^\n]*· waiting 38 s ·/);
  const rows = csvRows(dropClosing(data.csvOf({ title: 'Day surgery visit', department: 'Outpatients', list, records, dateOf: (iso) => iso.slice(0, 10) })));
  const c = rows[0].indexOf('walk waiting in all as the Result says it');
  assert.deepEqual([...new Set(rows.slice(1).map((r) => `${r[2]}:${r[c]}`))], ['1:at least 3 min 59 s', '2:38 s']);
  // Walk 1's line under its bar names the hold-up; walk 2 (under 5 minutes, every wait under 30 s, 38 s in all) is a quick try: its longest waits named, never "No wait".
  assert.match(model.walks[0].longest, /^Longest hold-up: 1 min 1 s at “Admission checks” \(work stood still\)/);
  assert.equal(model.walks[1].longest, 'Longest waits, tied: 10 s before “Arrived at day unit” and “Seen by anaesthetist”. A quick try: real waits are usually longer.');
  // The two-walk headline names the hold-up on walk 1 after the longest wait.
  const lo = data.walksLongest(list, records, rg);
  const lw = words.withWalksHoldUps(words.longestWalks(lo), data.walksHoldUps(list, records, lo));
  assert.equal(`${lw.lead}${lw.text}`, 'Longest wait: 54 s before “Walked to theatre”, on 1 of 2 walks. Longest hold-up on walk 1: 1 min 1 s at “Admission checks” (work stood still)');
  // Point 4: Admission checks' hands-on is 1 min 15 s on walk 1 and 1 min on walk 2: the range holds both.
  const sp = data.stepSpans(list, records).get(list.find((s) => s.name === 'Admission checks').id);
  assert.deepEqual([sp.work.min, sp.work.max], [60, 75]);
  assert.equal(words.rangeWords(sp.work, { fine: true }), '1 min to 1 min 15 s');
});

test('#430: "How to read this" writes the definition down and never says "Times are whole minutes"', () => {
  assert.match(words.WAITING_DEF, /the waits before the steps plus the time a step stood still/);
  assert.match(words.WAITING_DEF, /longest hold-up/);
  assert.doesNotMatch(words.WAITING_DEF, /whole minutes/);
});
