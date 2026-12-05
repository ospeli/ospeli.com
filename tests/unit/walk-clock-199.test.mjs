// Issue ospeli/ospeli#199 (design audit, 28 Nov 2026): walk mode counted time that did not happen,
// and #200 items 1 and 2: the emergency department's own step lists.
//   1. A walk that begins with an arrival moment starts its clock at that tap: the time between
//      "Start the walk" and it is in no figure, on a first walk and on a repeat walk, and is never
//      named as the longest wait. (A walk whose first tap is another step counts from "Start the
//      walk", as before: the lists of the other departments get their arrival moment next.)
//   2. A moment (the patient arrived, the patient left, a result came back) is one tap with no
//      hands-on time; "Left department" does not keep timing until Finish. Undo takes it back.
//   3. A step started from the list and then given other words keeps its place: it stays timed and
//      the step after it is offered next.
//   4. A step timed a second time by mistake can be taken out; its time becomes waiting.
// Every figure is recomputed here from the stored tap times. Synthetic taps; the clock is moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { WALK_VOCAB, walkVocab, listKeyFor } from '../../web/app/core/walk.js';

const START = '2026-11-16T09:00:00.000Z';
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

test('#199 point 1: a walk that begins with "Arrived" starts its clock at that tap; the time before it is in no figure and is never the longest wait', async () => {
  const x = await setup();
  const started = await x.tap('ospeli_walks_start', { department: 'emergency', title: 'Walk-in visit', guidanceSeen: true });
  ok('ospeli_walks_start', started);
  assert.equal(started.walk.ready, true, 'the step offered first is the arrival moment: nothing is being counted yet');
  x.tick(48); // the person gets ready: the audit's 48 s
  const read = await x.tap('ospeli_walks_get');
  assert.equal(read.walk.ready, true); assert.equal(read.walk.askReason, null);
  let w = (await x.tap('ospeli_walks_step_start', { listStep: 1 })).walk; // Arrived
  assert.equal(w.ready, false); assert.equal(w.totals.elapsedSec, 0, 'the clock started at this tap');
  x.tick(40); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(60); w = (await x.tap('ospeli_walks_step_done')).walk;
  assert.deepEqual(w.steps.map((s) => [s.name, s.waitSec, s.workSec]), [['Arrived', 0, 0], ['Booked in', 40, 60]]);
  const out = await x.tap('ospeli_walks_finish');
  ok('ospeli_walks_finish', out);
  const raw = (await x.stored())[0];
  assert.equal(sec(raw.startedAt, raw.steps[0].startAt), 48, 'the 48 s is still in the stored taps');
  assert.equal(out.walk.clockFrom, raw.steps[0].startAt);
  assert.equal(out.walk.totals.elapsedSec, sec(raw.steps[0].startAt, raw.steps[1].endAt));
  assert.deepEqual([out.walk.totals.waitSec, out.walk.totals.workSec, out.walk.totals.elapsedSec], [40, 60, 100]);
  const map = await x.tap('ospeli_maps_get', { mapId: out.mapId });
  assert.equal(map.walk.startedAt, raw.steps[0].startAt, 'the map\'s walk starts at the first step');
  assert.equal(map.today.statsSec.startToFinish, 100);
  const sum = await x.tap('ospeli_maps_summary', { mapId: out.mapId });
  assert.equal(sum.biggestWait.name, 'Booked in', 'never "48 s before Arrived"');
  assert.doesNotMatch(JSON.stringify(sum.suggestions), /before “Arrived”/);

  // A repeat walk: the same rule (the audit's "Waiting 0:01" before the first tap of walk 2).
  x.tick(3600);
  await x.tap('ospeli_walks_start', { mapId: out.mapId, guidanceSeen: true });
  x.tick(75);
  w = (await x.tap('ospeli_walks_step_start')).walk; // Arrived: a moment on the saved list too
  assert.deepEqual([w.state, w.steps.length, w.steps[0].waitSec, w.steps[0].workSec], ['waiting', 1, 0, 0]);
  assert.equal(w.ready, false);
  x.tick(20); await x.tap('ospeli_walks_step_start'); x.tick(30); await x.tap('ospeli_walks_step_done');
  await x.tap('ospeli_walks_finish');
  const r = (await x.tap('ospeli_maps_get', { mapId: out.mapId })).range;
  assert.deepEqual(r.walks.map((v) => v.elapsedSec), [100, 50]);
  assert.deepEqual([r.steps[0].wait.min, r.steps[0].wait.max], [0, 0], 'no wait before the first step on either walk');
  assert.deepEqual(r.walks.map((v) => v.longest.map((l) => l.name)), [['Booked in'], []], 'walk 2: 20 s is under the floor; the 75 s before the first tap is not a wait');
});

test('#199 point 2: "Left department" is a moment: one tap, no hands-on time, nothing left running; undo takes it back', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { department: 'emergency', guidanceSeen: true });
  let w = (await x.tap('ospeli_walks_step_start', { listStep: 1 })).walk;
  assert.equal(w.list[0].moment, true); assert.equal(w.list[7].moment, true); assert.equal(w.list[1].moment, undefined);
  x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: 7 }); x.tick(90); await x.tap('ospeli_walks_step_done');
  x.tick(200);
  w = (await x.tap('ospeli_walks_step_start', { listStep: 8 })).walk; // Left department
  assert.equal(w.state, 'waiting', 'no step is left running');
  const left = w.steps[2];
  assert.deepEqual([left.name, left.role, left.moment, left.waitSec, left.workSec, left.named], ['Left department', 'Patient', true, 200, 0, true]);
  assert.equal(w.list[7].state, 'timed');
  // The wait before a moment is asked about like any other wait of two minutes or more, and the answer is kept on it.
  assert.deepEqual(w.askReason, { of: 'wait', waitSec: 200 });
  const r = (await x.tap('ospeli_walks_reason', { of: 'wait', reason: 'transport' })).walk;
  assert.equal(r.steps[2].waitReason, 'transport'); assert.equal(r.askReason, null);
  await assert.rejects(x.tap('ospeli_walks_step_done'), (e) => e instanceof CommandError && e.code === 'conflict');
  // The person looks at the phone for 38 s before Finish (the audit): none of it is in the walk.
  x.tick(38);
  const before = (await x.tap('ospeli_walks_get')).walk;
  assert.equal(before.totals.workSec, 90, 'the moment adds no hands-on time while the walk is open');
  // Undo takes the moment back whole; tapped again, it is stamped at the new time.
  const u = await x.tap('ospeli_walks_undo');
  assert.equal(u.undone, 'step-start'); assert.equal(u.walk.steps.length, 2); assert.equal(u.walk.state, 'waiting');
  x.tick(2); await x.tap('ospeli_walks_step_start', { listStep: 8 });
  const out = await x.tap('ospeli_walks_finish');
  assert.deepEqual([out.walk.totals.waitSec, out.walk.totals.workSec, out.walk.totals.elapsedSec], [30 + 240, 90, 360]);
  const raw = (await x.stored())[0];
  assert.equal(raw.steps[2].startAt, raw.steps[2].endAt);
  assert.equal(out.walk.finishedAt, raw.steps[2].endAt, 'the visit ends when the patient left');
  const map = await x.tap('ospeli_maps_get', { mapId: out.mapId });
  // List steps 2 to 6 were not tapped: they stay on the map, not timed (#293), so "Left department" is found by name.
  const leftStep = map.today.steps.find((s) => s.name === 'Left department');
  assert.deepEqual([leftStep.moment, leftStep.workSec, leftStep.waitSec], [true, 0, 240]);
  assert.deepEqual(map.today.steps.filter((s) => s.notTimed).map((s) => s.name), ['Booked in', 'Triage', 'Seen by a clinician', 'Test or scan', 'Results looked at']);
  assert.equal((await x.tap('ospeli_maps_summary', { mapId: out.mapId })).biggestWait.name, 'Left department', 'a moment still has the wait before it');
});

test('#199 point 3: a list step given other words keeps its place: it stays timed and the next step is offered', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { department: 'emergency', guidanceSeen: true });
  await x.tap('ospeli_walks_step_start', { listStep: 1 });
  for (const n of [2, 3, 4]) { x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: n }); x.tick(30); await x.tap('ospeli_walks_step_done'); }
  let w = (await x.tap('ospeli_walks_get')).walk;
  assert.deepEqual(w.list.slice(0, 5).map((p) => p.state), ['timed', 'timed', 'timed', 'timed', 'next']);
  // "Change": the step that just ended is given the site's own words.
  w = (await x.tap('ospeli_walks_step_name', { name: 'Seen by a nurse practitioner', role: 'Nurse practitioner', typed: true, roleFrom: 'chosen' })).walk;
  ok('ospeli_walks_step_name', { status: 'done', walk: w });
  assert.deepEqual([w.steps[3].name, w.steps[3].nameFrom, w.steps[3].listN], ['Seen by a nurse practitioner', 'typed', 3]);
  assert.deepEqual(w.list.slice(0, 5).map((p) => p.state), ['timed', 'timed', 'timed', 'timed', 'next'], 'the renamed step keeps its tick; step 5 is still next');
  assert.equal(w.list[3].savedAs, 'Seen by a nurse practitioner');
  assert.equal(w.list[3].name, 'Seen by a clinician', 'the list itself is not changed');
  // The main button's step (the one offered next) is step 5, not step 4 again.
  x.tick(20); w = (await x.tap('ospeli_walks_step_start', { listStep: w.list.find((p) => p.state === 'next').n })).walk;
  assert.equal(w.running.name, 'Test or scan');
  assert.equal(w.running.again, undefined, 'and it is not "done again"');
});

test('#199 point 4: a step timed a second time by mistake is taken out; its time becomes waiting; nothing else can be removed', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { department: 'emergency', guidanceSeen: true });
  await x.tap('ospeli_walks_step_start', { listStep: 1 });
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(30); await x.tap('ospeli_walks_step_done');
  x.tick(10); await x.tap('ospeli_walks_step_start', { listStep: 2, picked: true }); x.tick(5); let w = (await x.tap('ospeli_walks_step_done')).walk; // the slip
  assert.deepEqual([w.steps[2].name, w.steps[2].again], ['Booked in', true]);
  x.tick(45); await x.tap('ospeli_walks_step_start', { listStep: 3 }); x.tick(60); w = (await x.tap('ospeli_walks_step_done')).walk;
  assert.deepEqual(w.steps.map((s) => [s.waitSec, s.workSec]), [[0, 0], [20, 30], [10, 5], [45, 60]]);
  await assert.rejects(x.tap('ospeli_walks_step_remove', { step: 2 }), /done again/);
  await assert.rejects(x.tap('ospeli_walks_step_remove', { step: 9 }), (e) => e.code === 'conflict');
  const agent = { type: 'agent', role: 'ops-manager', agent: 'flow-bot' };
  await assert.rejects(x.tap('ospeli_walks_step_remove', { step: 3 }, agent), (e) => e instanceof CommandError);
  assert.equal(commandByName('ospeli_walks_step_remove').agents, false, 'people only');
  const out = await x.tap('ospeli_walks_step_remove', { step: 3 });
  ok('ospeli_walks_step_remove', out);
  assert.deepEqual(out.walk.steps.map((s) => [s.name, s.waitSec, s.workSec]), [['Arrived', 0, 0], ['Booked in', 20, 30], ['Triage', 60, 60]], 'the 10 + 5 + 45 s are the wait before Triage');
  assert.equal(out.walk.totals.elapsedSec, 170, 'start to finish is unchanged');
  assert.equal(out.walk.list[1].times, 1);
  const a = (await x.core.auditLog()).find((e) => e.action === 'walk.step-removed');
  assert.deepEqual([a.actorType, a.detail.step], ['human', 3]);
  assert.ok(!JSON.stringify(a).includes('Booked in'), 'ids and numbers only in the audit');
});

test('#200 items 1 and 2: the emergency department has a walk-in list and one for an arrival by ambulance, chosen by the title', async () => {
  assert.equal(listKeyFor('emergency', 'Arrival by ambulance'), 'ambulance');
  assert.equal(listKeyFor('emergency', 'Walk-in visit'), null);
  assert.equal(listKeyFor('imaging', 'Arrival by ambulance'), null);
  const walkIn = WALK_VOCAB.emergency.steps.map((s) => s[0]);
  assert.deepEqual(walkIn, ['Arrived', 'Booked in', 'Triage', 'Seen by a clinician', 'Test or scan', 'Results looked at', 'Treatment and advice', 'Left department']);
  assert.ok(walkVocab('emergency').roles.includes('Nurse practitioner') && walkVocab('emergency').roles.includes('Imaging staff'));
  const x = await setup();
  const before = await x.tap('ospeli_walks_get', { department: 'emergency' });
  assert.deepEqual(before.titles, ['Walk-in visit', 'Arrival by ambulance']);
  let w = (await x.tap('ospeli_walks_start', { department: 'emergency', title: 'Arrival by ambulance', guidanceSeen: true })).walk;
  assert.deepEqual(w.list.map((p) => p.name), ['Arrived by ambulance', 'Handover from ambulance crew', 'Booked in', 'Assessed by a nurse', 'Seen by a clinician', 'Tests taken', 'Results back', 'Decision made', 'Left department']);
  assert.deepEqual(w.list.filter((p) => p.moment).map((p) => p.name), ['Arrived by ambulance', 'Results back', 'Left department']);
  assert.ok((await x.tap('ospeli_walks_get')).roleChips.includes('Ambulance crew'));
  // Before the first tap the title can still be changed, and the list follows; after it, the list stays.
  w = (await x.tap('ospeli_walks_rename', { title: 'Walk-in visit' })).walk;
  assert.equal(w.list[0].name, 'Arrived');
  await x.tap('ospeli_walks_step_start', { listStep: 1 });
  w = (await x.tap('ospeli_walks_rename', { title: 'Arrival by ambulance' })).walk;
  assert.equal(w.list[0].name, 'Arrived', 'a walk under way keeps its list');
  // "A result" is among the seven reasons, so a wait for imaging has an answer (the list stays at seven).
  assert.ok(before.waitReasons.some((r) => /result/i.test(r.text)));
  assert.equal(before.waitReasons.length, 7);
});

test('#199 point 1, the other case: a walk whose first tap is not an arrival moment still counts from "Start the walk"', async () => {
  // A person who joins an outpatient visit at the desk, after the patient arrived: the queue they stood in is a real wait.
  // (Outpatients has its own arrival moment since 1 Dec 2026; the walk is ready for it, and this person does not use it.)
  const x = await setup();
  const started = await x.tap('ospeli_walks_start', { department: 'outpatients', guidanceSeen: true });
  assert.equal(started.walk.ready, true);
  x.tick(300); await x.tap('ospeli_walks_step_start', { listStep: 2, picked: true }); x.tick(60);
  const w = (await x.tap('ospeli_walks_step_done')).walk;
  assert.deepEqual([w.steps[0].name, w.steps[0].waitSec, w.steps[0].workSec], ['Checked in at reception', 300, 60]);
  assert.equal(w.clockFrom, w.startedAt);
  // In the emergency department a person who joins at Triage is in the same case.
  const y = await setup();
  await y.tap('ospeli_walks_start', { department: 'emergency', guidanceSeen: true });
  y.tick(120); await y.tap('ospeli_walks_step_start', { listStep: 3, picked: true }); y.tick(60);
  const v = (await y.tap('ospeli_walks_step_done')).walk;
  assert.deepEqual([v.steps[0].name, v.steps[0].waitSec], ['Triage', 120]);
});
