// ospeli/ospeli#219 point 2 (design audit 1 Dec 2026; Builder, 4 Dec 2026). While a prescription waits
// to be picked, the pharmacist phones the ward. The person walking adds it as a step of their own
// ("+ Another step") and ticks "Only a call, message or form". Before: the step split the wait
// (78 s, then 62 s), so the result named the wait before "Entered" (134 s) as the longest: the wrong
// answer. Now, for picking the longest wait only, the call is read as inside the wait it happened in:
// 78 s + the 20 s call + 62 s = 160 s before "Picked". The call's own row, its times and every total
// stay as timed. A step taken from a list is never folded in. Local definition, not a standard.
// Every figure is recomputed from the stored tap times. Synthetic taps; the clock is moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { wholeWaits, longestWaits, stepsInSeconds, infoWords } from '../../web/app/core/walk.js';
import { walksLongest, csvOf, CSV_HEAD, recordFromSteps } from '../../web/app/modules/result-data.js';
import { longestOneWalk, longestWalks } from '../../web/app/modules/result-words.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const human = { type: 'human', role: 'ops-manager' };
async function setup() {
  let t = Date.parse('2026-12-04T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}, who = human) => runCommand(core, name, input, who);
  return { core, tick, tap };
}
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);
const sec = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 1000);

// Handed in; "Entered" after 134 s (60 s of work); 78 s; a 20 s call added by the person; 62 s; "Picked" (90 s).
async function theAuditWalk(x, { tickIt = true } = {}) {
  await x.tap('ospeli_walks_start', { department: 'pharmacy', guidanceSeen: true });
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  x.tick(134); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(60); await x.tap('ospeli_walks_step_done');
  x.tick(78); await x.tap('ospeli_walks_step_start'); x.tick(20); await x.tap('ospeli_walks_step_done');
  await x.tap('ospeli_walks_step_name', { name: 'Phoned the ward with a query', role: 'Pharmacy', typed: true, msg: tickIt });
  x.tick(62); await x.tap('ospeli_walks_step_start', { listStep: 3 }); x.tick(90);
  const out = await x.tap('ospeli_walks_step_done');
  x.tick(5);
  const fin = await x.tap('ospeli_walks_finish');
  return { out, fin };
}

test('#219 point 2: a call the person added inside a wait leaves the longest wait whole, and no time moves', async () => {
  const x = await setup();
  const { out, fin } = await theAuditWalk(x);
  ok('ospeli_walks_step_done', out);
  // The call keeps its own row and times; the step after it keeps its own wait.
  assert.deepEqual(out.walk.steps.map((s) => [s.name, s.waitSec, s.workSec, !!s.inWait]),
    [['Handed in', 0, 0, false], ['Entered', 134, 60, false], ['Phoned the ward with a query', 78, 20, true], ['Picked', 62, 90, false]]);
  const m = await x.tap('ospeli_maps_get', { mapId: fin.mapId });
  ok('ospeli_maps_get', m);
  assert.deepEqual(m.today.steps.map((s) => [s.waitSec, s.workSec, s.msg, !!s.inWait]), [[0, 0, false, false], [134, 60, false, false], [78, 20, true, true], [62, 90, false, false]]);
  // Recomputed from the stored taps: the three parts, and the totals, which the tick does not change.
  const [w] = (await x.core.getMeta('process-walks'))?.walks?.length ? (await x.core.getMeta('process-walks')).walks : [null];
  const rec = (await x.core.getMeta('process-maps')).maps[0].walks[0];
  assert.deepEqual(rec.steps.map((s) => [s.waitSec, s.workSec]), [[0, 0], [134, 60], [78, 20], [62, 90]]);
  assert.equal(rec.steps[2].inWait, true, 'the walk record keeps the mark');
  if (w) assert.equal(sec(w.steps[1].endAt, w.steps[3].startAt), 160);
  assert.equal(m.today.statsSec.wait, 134 + 78 + 62, 'waiting is the sum of the waits as timed');
  assert.equal(m.today.statsSec.work, 60 + 20 + 90, 'the call is still hands-on time on its own row, as timed');
  // The guide names the whole wait, where it was, and says what is inside it.
  const guide = await x.tap('ospeli_maps_suggest', { mapId: fin.mapId });
  const sg = guide.suggestions.find((s) => s.id.startsWith('walk-wait-'));
  assert.match(sg.title, /^Longest wait on this walk: 2 min 40 s before “Picked” \(includes a 20 s call, message or form\)$/);
  assert.equal(sg.stepId, m.today.steps[3].id);
  assert.match(sg.basis, /Local definition, in the manner of value stream mapping \(not a standard\)/);
  // The Result tab's own pick agrees with the guide, for one walk read both ways.
  const list = stepsInSeconds(m.today.steps);
  const top = longestWaits(wholeWaits(list));
  assert.deepEqual(top.map((s) => [s.name, s.wait, s.ownWaitSec, s.infoInWait, s.infoSec]), [['Picked', 160, 62, 1, 20]]);
  assert.equal(longestOneWalk(top).text, '2 min 40 s before “Picked” (includes a 20 s call, message or form)');
  const lo = walksLongest(m.today.steps, [rec], m.range);
  assert.deepEqual(lo.walks[0].longest.map((l) => [l.name, l.waitSec, l.ownWaitSec, l.info, l.infoSec]), [['Picked', 160, 62, 1, 20]]);
  assert.deepEqual(m.range.walks[0].longest.map((l) => [l.name, l.waitSec, l.ownWaitSec, l.info]), [['Picked', 160, 62, 1]], 'ospeli_maps_get says the same');
  // The CSV carries the tick, and each row's seconds are the ones timed.
  const csv = dropClosing(csvOf({ title: m.title, department: 'Pharmacy', list: m.today.steps, records: [rec], dateOf: () => '2026-12-04' })).trim().split('\r\n').map((l) => l.split('","').map((c) => c.replace(/^"|"$/g, '')));
  const col = CSV_HEAD.indexOf('only a call, message or form'); const wait = CSV_HEAD.indexOf('wait seconds');
  assert.ok(col > 0);
  assert.deepEqual(csv.slice(1).map((r) => [r[wait], r[col]]), [['0', 'no'], ['134', 'no'], ['78', 'yes (read as part of the wait it happened in)'], ['62', 'no']]);
});

test('#219 point 2: the same step without the tick splits the wait as before, and the tick taken off on the map does too', async () => {
  const x = await setup();
  const { fin } = await theAuditWalk(x, { tickIt: false });
  let guide = JSON.stringify(await x.tap('ospeli_maps_suggest', { mapId: fin.mapId }));
  assert.match(guide, /Longest wait on this walk: 2 min 14 s before “Entered”/);
  const y = await setup();
  const b = await theAuditWalk(y);
  let m = await y.tap('ospeli_maps_get', { mapId: b.fin.mapId });
  await y.tap('ospeli_maps_step_update', { mapId: b.fin.mapId, stepId: m.today.steps[2].id, msg: false, expectedRevision: m.revision });
  guide = JSON.stringify(await y.tap('ospeli_maps_suggest', { mapId: b.fin.mapId }));
  assert.match(guide, /Longest wait on this walk: 2 min 14 s before “Entered”/, 'a person took the tick off: the step is a step again');
  m = await y.tap('ospeli_maps_get', { mapId: b.fin.mapId });
  assert.deepEqual(m.range.walks[0].longest.map((l) => l.name), ['Entered']);
});

test('#219 point 2: a list step that passes on information is never folded into a wait', () => {
  // A saved step with the tick but without the walk's own mark (taken from a list, or added by hand on the map).
  const steps = [{ id: 'a', name: 'A', wait: 40, work: 10 }, { id: 'b', name: 'Ward told', wait: 50, work: 5, msg: true }, { id: 'c', name: 'C', wait: 45, work: 10 }];
  assert.deepEqual(wholeWaits(steps), steps);
  assert.deepEqual(longestWaits(wholeWaits(steps)).map((s) => s.name), ['Ward told']);
});

test('#219 point 2: the rule at its edges', () => {
  const s = (name, wait, work, more = {}) => ({ id: name, name, wait, work, ...more });
  const info = { msg: true, inWait: true };
  // Two in a row are both inside the wait before the next step; the steps handed in are not changed.
  const two = [s('A', 0, 10), s('call 1', 30, 5, info), s('call 2', 10, 5, info), s('B', 20, 10)];
  const before = JSON.stringify(two);
  assert.deepEqual(wholeWaits(two).map((x) => [x.name, x.wait, x.infoInWait || 0, x.infoSec || 0, x.ownWaitSec]), [['A', 0, 0, 0, undefined], ['B', 70, 2, 10, 20]]);
  assert.equal(JSON.stringify(two), before);
  // First on the walk: inside the first step's wait.
  assert.deepEqual(wholeWaits([s('call', 25, 5, info), s('A', 10, 10)]).map((x) => [x.name, x.wait]), [['A', 40]]);
  // Last on the walk: nothing after it to be inside, so it stays as timed.
  assert.deepEqual(wholeWaits([s('A', 10, 10), s('call', 35, 5, info)]).map((x) => [x.name, x.wait]), [['A', 10], ['call', 35]]);
  // Never across the line to the steps after the visit.
  assert.deepEqual(wholeWaits([s('A', 10, 10), s('call', 35, 5, info), s('Report signed', 600, 60, { afterVisit: true })]).map((x) => [x.name, x.wait]), [['A', 10], ['call', 35], ['Report signed', 600]]);
  // The next step's wait is marked planned or required: the whole wait is left out, and the call is not named in its place.
  assert.deepEqual(longestWaits(wholeWaits([s('A', 31, 10), s('call', 40, 5, info), s('B', 40, 10, { plannedWait: true })])).map((x) => x.name), ['A']);
  // Part of it not seen: the whole wait is "at least".
  assert.equal(wholeWaits([s('A', 0, 1), s('call', 30, 5, { ...info, waitNotSeenSec: 12 }), s('B', 20, 1)])[1].waitNotSeenSec, 12);
  // The 30 s floor is read on the whole wait: 12 + 8 + 12 = 32 s is named, though no part reaches 30.
  assert.deepEqual(longestWaits(wholeWaits([s('A', 0, 5), s('call', 12, 8, info), s('B', 12, 5)])).map((x) => [x.name, x.wait]), [['B', 32]]);
  assert.equal(infoWords({ infoInWait: 2, infoSec: 75 }), ' (includes 2 calls, messages or forms, 1 min 15 s)');
  assert.equal(infoWords({}), '');
});

test('#219 point 2: on a repeat walk a call that is not on the list is read the same way, and the headline says which walk', async () => {
  const x = await setup();
  const first = await theAuditWalk(x, { tickIt: false });
  // The first walk's call became a list step (no tick). Walk 2 follows the list and has a call of its own before "Picked".
  let m = await x.tap('ospeli_maps_get', { mapId: first.fin.mapId });
  await x.tap('ospeli_maps_step_remove', { mapId: first.fin.mapId, stepId: m.today.steps[2].id, expectedRevision: m.revision }).catch(() => {});
  await x.tap('ospeli_walks_start', { mapId: first.fin.mapId, guidanceSeen: true });
  x.tick(10); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  x.tick(50); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(30); await x.tap('ospeli_walks_step_done');
  x.tick(40); await x.tap('ospeli_walks_step_start', { offList: true }); x.tick(15); await x.tap('ospeli_walks_step_done');
  await x.tap('ospeli_walks_step_name', { name: 'Ward phoned back', role: 'Pharmacy', typed: true, msg: true });
  m = await x.tap('ospeli_maps_get', { mapId: first.fin.mapId });
  const pickedAt = m.today.steps.findIndex((s) => s.name === 'Picked') + 1;
  x.tick(35); await x.tap('ospeli_walks_step_start', { listStep: pickedAt }); x.tick(20); await x.tap('ospeli_walks_step_done');
  x.tick(5); await x.tap('ospeli_walks_finish', { leftover: 'did-not-happen' }).catch(() => x.tap('ospeli_walks_finish'));
  m = await x.tap('ospeli_maps_get', { mapId: first.fin.mapId });
  ok('ospeli_maps_get', m);
  const recs = (await x.core.getMeta('process-maps')).maps[0].walks;
  assert.equal(recs.length, 2);
  const extra = recs[1].steps.find((s) => s.name === 'Ward phoned back');
  assert.deepEqual([extra.stepId, extra.msg, extra.inWait, extra.waitSec, extra.workSec], [null, true, true, 40, 15]);
  // Walk 2: 40 + 15 + 35 = 90 s before "Picked", over the 50 s before "Entered".
  assert.deepEqual(m.range.walks[1].longest.map((l) => [l.name, l.waitSec, l.ownWaitSec, l.info]), [['Picked', 90, 35, 1]]);
  const lo = walksLongest(m.today.steps, recs, m.range);
  assert.deepEqual(lo.walks[1].longest.map((l) => [l.name, l.waitSec, l.info]), [['Picked', 90, 1]]);
  const said = longestWalks(lo, recs);
  assert.match(`${said.lead}${said.text}`, /walk 2, 1 min 30 s before “Picked” \(with a 15 s call, message or form\)/);
});

test('#219 point 2: three walks, the longest wait in one place on two of them and elsewhere on the third: every part says what is inside it', () => {
  const list = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'Picked' }];
  const call = (sec) => ({ stepId: null, name: 'Call', role: 'Pharmacist', msg: true, inWait: true, waitSec: 80, workSec: sec });
  const walk = (extra, bWait) => ({ steps: [{ stepId: 'a', waitSec: 0, workSec: 10 }, { stepId: 'b', waitSec: bWait, workSec: 10 }, ...extra, { stepId: 'c', waitSec: 60, workSec: 10 }] });
  const recs = [walk([call(20)], 40), walk([call(30)], 40), walk([], 300)];
  const rg = { walks: recs.map(() => ({ usable: true })) };
  const lo = walksLongest(list, recs, rg);
  const said = longestWalks(lo, recs);
  assert.equal(`${said.lead}${said.text}`, 'Longest wait: 2 min 40 s to 2 min 50 s before “Picked”, on 2 of 3 walks (with a 20 s call, message or form on walk 1; with a 30 s call, message or form on walk 2); walk 3, 5 min before “B”');
});
