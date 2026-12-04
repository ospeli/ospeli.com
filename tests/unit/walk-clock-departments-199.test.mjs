// Issue ospeli/ospeli#199 point 1, the rest (Builder, 1 Dec 2026; the Domain lead's list of 29 Nov
// and 1 Dec): the clock rule the emergency department has had since 29 Nov now holds in outpatients,
// the pharmacy and the laboratory (imaging is next: its list is the one most browser tests walk). A walk that begins with its list's first step, a one-tap
// moment, starts its clock at that tap: the time between "Start the walk" and it is in no figure.
//   outpatients: "Arrived" first and "Left" last, both moments with no role (staff do not do them);
//   pharmacy:    "Handed in" is the moment that starts the clock; "Handed over" stays a timed step;
//   laboratory:  "Sample taken", "Sent" (#260 item 2), "Received in lab" and "Result released" are moments.
// Which steps are moments is an example setting, not a standard. Every figure is recomputed here
// from the stored tap times. Synthetic taps; the clock is moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { WALK_VOCAB } from '../../web/app/core/walk.js';

const START = '2026-12-01T09:00:00.000Z';
const human = { type: 'human', role: 'ops-manager' };
async function setup() {
  let t = Date.parse(START);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}, who = human) => runCommand(core, name, input, who);
  const stored = async () => (await core.getMeta('process-walks')).walks;
  return { core, tick, tap, stored };
}
const sec = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 1000);
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);
// Imaging since 2 Dec 2026: the last department ("Arrived" and "Left", with the role Patient kept from its list).
const MOMENTS = { outpatients: ['Arrived', 'Left'], imaging: ['Arrived', 'Left'], pharmacy: ['Handed in'], laboratory: ['Sample taken', 'Sent', 'Received in lab', 'Result released'] };
// #260 item 2 (design audit 4 Dec 2026): "Sent" became a moment, so the sample's time in the transport bag is waiting.

// The whole list, in order: `ready` seconds before the first tap, then 90 s of waiting before each
// step and 120 s of work on each timed step.
async function wholeWalk(department, ready) {
  const x = await setup();
  const started = await x.tap('ospeli_walks_start', { department, guidanceSeen: true });
  ok('ospeli_walks_start', started);
  const list = started.walk.list.filter((p) => !p.afterVisit);
  x.tick(ready);
  let out = started;
  for (const p of list) {
    if (p.n > 1) x.tick(90);
    out = await x.tap('ospeli_walks_step_start', { listStep: p.n });
    if (out.walk.state === 'step') { x.tick(120); out = await x.tap('ospeli_walks_step_done'); }
  }
  return { x, started, list, walk: out.walk, last: out };
}

for (const [department, moments] of Object.entries(MOMENTS)) {
  test(`#199 point 1, ${department}: the clock starts at the first tap ("${moments[0]}"); the time before it is in no figure`, async () => {
    const { x, started, list, walk: w, last } = await wholeWalk(department, 48);
    assert.equal(started.walk.ready, true, 'before the first tap nothing is being counted');
    assert.deepEqual(list.filter((p) => p.moment).map((p) => p.name), moments, 'the moments are the ones the Domain lead listed');
    assert.equal(list[0].name, moments[0]);
    ok(last.walk.steps.at(-1).moment ? 'ospeli_walks_step_start' : 'ospeli_walks_step_done', last);
    // Recomputed from the stored taps.
    const [stored] = await x.stored();
    const first = stored.steps[0];
    assert.equal(sec(stored.startedAt, first.startAt), 48, 'set up: 48 s between "Start the walk" and the first tap');
    assert.equal(first.startAt, first.endAt, 'the first step is one tap');
    assert.equal(w.clockFrom, first.startAt);
    assert.deepEqual([w.steps[0].waitSec, w.steps[0].workSec], [0, 0], 'no wait before the clock started, no hands-on time');
    const timed = list.length - moments.length;
    assert.equal(w.totals.waitSec, 90 * (list.length - 1), 'every wait after the first tap is kept, also the wait before a moment');
    assert.equal(w.totals.workSec, 120 * timed, 'a moment has no hands-on time');
    assert.equal(w.totals.elapsedSec, sec(first.startAt, stored.steps.at(-1).endAt));
    assert.equal(w.totals.elapsedSec, w.totals.waitSec + w.totals.workSec, 'waiting and hands-on add up to start to finish');
    for (const s of w.steps) assert.equal(!!s.moment, moments.includes(s.name), s.name);
    // The finished map: the 48 s are in no figure and are never named as the longest wait.
    x.tick(5);
    const fin = await x.tap('ospeli_walks_finish');
    const m = await x.tap('ospeli_maps_get', { mapId: fin.mapId });
    assert.equal(m.today.statsSec.startToFinish, w.totals.elapsedSec);
    assert.equal(m.today.statsSec.wait, w.totals.waitSec);
    assert.doesNotMatch(JSON.stringify(await x.tap('ospeli_maps_suggest', { mapId: fin.mapId })), new RegExp(`before “${moments[0]}”`));
    // A second walk of the saved list keeps the rule: the first tap is the same moment.
    x.tick(3600);
    const two = await x.tap('ospeli_walks_start', { mapId: fin.mapId, guidanceSeen: true });
    assert.equal(two.walk.ready, true);
    x.tick(75);
    const t = (await x.tap('ospeli_walks_step_start')).walk;
    assert.deepEqual([t.steps[0].name, t.steps[0].moment, t.steps[0].waitSec, t.state], [moments[0], true, 0, 'waiting']);
    assert.equal(t.totals.elapsedSec, 0);
  });
}

test('#199 point 1: a moment staff do not do carries no role, and the last pharmacy step stays a timed step', async () => {
  const role = (d, name) => WALK_VOCAB[d].steps.find((s) => s[0] === name)[1];
  assert.equal(role('outpatients', 'Arrived'), null); assert.equal(role('outpatients', 'Left'), null);
  assert.equal(role('pharmacy', 'Handed in'), null);
  assert.equal(WALK_VOCAB.pharmacy.steps.at(-1)[2], undefined, '"Handed over" takes time at the counter: not a moment');
  const { walk: w } = await wholeWalk('pharmacy', 30);
  assert.deepEqual([w.steps.at(-1).name, w.steps.at(-1).workSec, w.steps.at(-1).moment], ['Handed over', 120, undefined]);
  const { walk: o } = await wholeWalk('outpatients', 30);
  assert.deepEqual([o.steps[0].role, o.steps.at(-1).role].map((r) => r === 'Patient'), [false, false]);
  assert.equal(o.allDone, true, 'after "Left" only Finish is left');
});

test('#199 point 1: each department says what the first tap is, and the words for a moment button, through ospeli_walks_get', async () => {
  const x = await setup();
  const want = { outpatients: ['patient', /patient arrives/, { Arrived: 'Patient arrived', Left: 'Patient left' }],
    pharmacy: ['prescription', /prescription is handed in/, { 'Handed in': 'Prescription handed in' }], laboratory: ['sample', /sample is taken/, undefined], emergency: ['patient', /patient arrives/, undefined] };
  for (const [department, [thing, ready, words]] of Object.entries(want)) {
    const out = await x.tap('ospeli_walks_get', { department });
    ok('ospeli_walks_get', out);
    assert.equal(out.thing, thing, department); assert.match(out.ready, ready, department); assert.deepEqual(out.momentWords, words, department);
    for (const k of Object.keys(words || {})) assert.ok(WALK_VOCAB[department].steps.some((s) => s[0] === k && s[2] === 'moment'), `${department}: ${k} is a moment on the list`);
    assert.ok(out.ready.length <= 40 && Object.values(words || {}).every((v) => v.length <= 24), `${department}: the words fit a phone`);
  }
  const none = await x.tap('ospeli_walks_get', { department: 'wards' });
  assert.deepEqual([none.thing, none.ready, none.momentWords], [undefined, undefined, undefined], 'no list, no first moment: the walk counts from "Start the walk"');
});

test('#199 point 1, the other case in every department: a walk joined at a later step counts from "Start the walk"', async () => {
  for (const department of Object.keys(MOMENTS)) {
    const x = await setup();
    await x.tap('ospeli_walks_start', { department, guidanceSeen: true });
    x.tick(200); await x.tap('ospeli_walks_step_start', { listStep: 2, picked: true }); x.tick(60);
    const w = (await x.tap('ospeli_walks_step_done')).walk;
    assert.deepEqual([w.steps[0].waitSec, w.steps[0].workSec], [200, 60], department);
    assert.equal(w.clockFrom, w.startedAt, department);
  }
});

// Design audit 1 Dec 2026 on #199: after the pharmacy's last list step ("Handed over", a timed step)
// the screen kept a "Waiting" clock and offered "Step starts". Finish has always ended a walk at the
// end of its last step, so that wait was in no figure: the walk now says the visit is over.
test('#199, a list that ends on a timed step (pharmacy): after it only Finish is left and start to finish stands still', async () => {
  const { x, walk: w } = await wholeWalk('pharmacy', 30);
  assert.equal(w.steps.at(-1).name, 'Handed over'); assert.equal(!!w.steps.at(-1).moment, false, 'set up: the last step is timed, not a moment');
  assert.equal(w.allDone, true, 'the list is used up: only Finish is left');
  const before = w.totals.elapsedSec;
  x.tick(400);
  const got = await x.tap('ospeli_walks_get'); const later = got.walk;
  ok('ospeli_walks_get', got);
  assert.equal(later.allDone, true);
  assert.equal(later.totals.elapsedSec, before, 'nothing is counted after the last step');
  const fin = await x.tap('ospeli_walks_finish');
  const m = await x.tap('ospeli_maps_get', { mapId: fin.mapId });
  assert.equal(m.today.statsSec.startToFinish, before, 'the map says the same as the walk screen did');
});
test('#199: a walk is not over while a step runs or the last step was interrupted; a list step left out behind does not keep it open (#258)', async () => {
  const x = await setup();
  let out = await x.tap('ospeli_walks_start', { department: 'pharmacy', guidanceSeen: true });
  const n = out.walk.list.length;
  // Every step but "Picked" (list step 3), ending on the list's last step.
  for (let i = 1; i <= n; i++) {
    if (i === 3) continue;
    x.tick(30); out = await x.tap('ospeli_walks_step_start', { listStep: i, ...(i === 4 ? { picked: true } : {}) });
    if (out.walk.state === 'step') { assert.equal(out.walk.allDone, false, 'never while a step runs'); x.tick(40); out = await x.tap('ospeli_walks_step_done'); }
  }
  // Changed by ospeli/ospeli#258 (design audit 4 Dec 2026): a list step left out behind the last one tapped
  // no longer keeps a first walk open (the screen offered "Step starts" for a step that does not exist).
  // The walk is over, as a repeat walk is; the step left out can still be timed from its row, below.
  assert.equal(out.walk.allDone, true, 'the list offers no further step: the walk is over even with "Picked" untimed');
  x.tick(30); out = await x.tap('ospeli_walks_step_start', { listStep: 3, picked: true }); x.tick(20);
  out = await x.tap('ospeli_walks_step_done', { interrupted: true });
  assert.equal(out.walk.allDone, false, 'an interrupted step may carry on');
  x.tick(20); out = await x.tap('ospeli_walks_step_start', { resume: true }); x.tick(20); out = await x.tap('ospeli_walks_step_done');
  assert.equal(out.walk.allDone, true);
});
