// ospeli/ospeli#220 (design audit 1 Dec 2026; Builder, 3 Dec 2026): a pharmacy walk of medicines to take
// home had no list of its own (no screening step, no ward role), kept "patient" words on a prescription
// walk, refused a step that started the instant the one before ended, and "Check the names" could not
// take a word of the person's own. Every figure is recomputed from the stored tap times.
// Synthetic taps; the clock is moved by hand. Step and role names only, nothing about any medicine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { WALK_BEFORE, WALK_VOCAB, walkBefore, walkPractice, walkStateLine, sameButtonTwice, listKeyFor, ROLE_NOT_SET } from '../../web/app/core/walk.js';

const human = { type: 'human', role: 'ops-manager' };
async function setup() {
  let t = Date.parse('2026-12-03T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}, who = human) => runCommand(core, name, input, who);
  const stored = async () => (await core.getMeta('process-walks')).walks;
  return { core, tick, tap, stored };
}
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);
const sec = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 1000);
const y0 = async () => { const y = await setup(); return y.tap('ospeli_walks_get', { department: 'pharmacy' }); };
const TAKE_HOME = ['Handed in', 'Screened', 'Dispensed', 'Final check', 'Ready for the ward', 'Collected'];
// One prescription: handed in; 120 s; Screened 60 s; Dispensed starts 0.3 s later, 300 s; 10 s; Final check
// 60 s; 5 s; Ready for the ward; 900 s on the shelf; Collected.
async function walked(x, title = 'Medicines to take home') {
  await x.tap('ospeli_walks_start', { department: 'pharmacy', title, guidanceSeen: true });
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  x.tick(120); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(60); await x.tap('ospeli_walks_step_done');
  x.tick(0.3); await x.tap('ospeli_walks_step_start', { listStep: 3 }); x.tick(300); await x.tap('ospeli_walks_step_done');
  x.tick(10); await x.tap('ospeli_walks_step_start', { listStep: 4 }); x.tick(60); await x.tap('ospeli_walks_step_done');
  x.tick(5); await x.tap('ospeli_walks_step_start', { listStep: 5 });
  x.tick(900); return x.tap('ospeli_walks_step_start', { listStep: 6 });
}

test('#220: the title "Medicines to take home" brings its own example list and roles; any other title keeps the usual one', async () => {
  assert.equal(listKeyFor('pharmacy', 'Medicines to take home'), 'takeHome');
  assert.equal(listKeyFor('pharmacy', 'Outpatient prescription'), null);
  const x = await setup();
  const out = await x.tap('ospeli_walks_start', { department: 'pharmacy', title: 'Medicines to take home', guidanceSeen: true });
  ok('ospeli_walks_start', out);
  assert.deepEqual(out.walk.list.map((p) => p.name), TAKE_HOME);
  assert.deepEqual(out.walk.list.filter((p) => p.moment).map((p) => p.name), ['Handed in', 'Ready for the ward', 'Collected'], 'three one-tap moments; the rest are timed');
  assert.ok(out.walk.list.every((p) => p.role), 'every list step comes with a usual role, so none reads "Not set" on the map');
  assert.equal(out.walk.list[1].role, 'Pharmacist', 'screening is the pharmacist\'s step, not data entry at the counter');
  assert.equal(out.walk.ready, true, 'nothing is timed before "Handed in"');
  const g = await x.tap('ospeli_walks_get', {});
  ok('ospeli_walks_get', g);
  assert.ok(g.roleChips.includes('Ward staff') && g.roleChips.includes('Transport assistant'), `ward roles are offered: ${g.roleChips}`);
  assert.ok(g.roleChips.length <= 6, 'the role row stays at six');
  assert.equal(g.momentWords['Handed in'], 'Prescription handed in'); assert.equal(g.momentWords.Collected, 'Collected by the ward');
  // The list is a role and step list: no step name is longer than four words, and none says "patient".
  // Every word for a moment button belongs to a moment on this list.
  for (const name of Object.keys(g.momentWords)) assert.ok(out.walk.list.find((p) => p.name === name)?.moment, `${name} is a moment on the list`);
  assert.equal((await y0()).momentWords.Collected, undefined, 'the outpatient list has no "Collected" moment, so no word for one');
  for (const [name] of WALK_VOCAB.pharmacy.lists.takeHome.steps) { assert.ok(name.split(' ').length <= 4, name); assert.doesNotMatch(name, /patient/i); }
  const y = await setup();
  const usual = await y.tap('ospeli_walks_start', { department: 'pharmacy', title: 'Outpatient prescription', guidanceSeen: true });
  assert.deepEqual(usual.walk.list.map((p) => p.name), ['Handed in', 'Entered', 'Picked', 'Labelled', 'Final check', 'Handed over'], 'the outpatient list is unchanged');
});

test('#220: ready to collected is waiting, never hands-on; the pharmacy\'s time and the wait for the ward stay apart', async () => {
  const x = await setup();
  const out = await walked(x);
  ok('ospeli_walks_step_start', out);
  const [w] = await x.stored();
  // From the stored taps: hands-on is the three timed steps; everything else between the first and last tap waited.
  const work = w.steps.reduce((n, s) => n + sec(s.startAt, s.endAt), 0);
  const whole = sec(w.steps[0].startAt, w.steps[5].endAt);
  assert.equal(work, 420); assert.equal(out.walk.totals.workSec, 420, 'Screened 60 + Dispensed 300 + Final check 60');
  assert.equal(out.walk.totals.waitSec, whole - work, 'waiting is the rest of handed in to collected');
  const ready = out.walk.steps[4]; const collected = out.walk.steps[5];
  assert.equal(ready.moment, true); assert.equal(ready.workSec, 0, 'nobody works on a prescription that is ready');
  assert.equal(collected.workSec, 0); assert.equal(collected.waitSec, 900, 'the 15 minutes on the shelf are the wait before "Collected"');
  assert.equal(sec(w.steps[0].startAt, w.steps[4].startAt), 555, 'handed in to ready: the pharmacy\'s time, from the taps');
  assert.equal(out.walk.allDone, true, 'the list ends at "Collected": only Finish is left');
  const fin = await x.tap('ospeli_walks_finish', {});
  const map = await x.tap('ospeli_maps_get', { mapId: fin.mapId });
  assert.deepEqual(map.today.steps.map((s) => s.name), TAKE_HOME);
  assert.ok(map.today.steps.every((s) => s.role !== ROLE_NOT_SET), 'no list step reaches the map with its role not set');
});

test('#220: a step may start the instant the step before ended; only the same button twice is a double tap', async () => {
  const x = await setup();
  const out = await walked(x);
  assert.equal(out.walk.steps[2].name, 'Dispensed'); assert.equal(out.walk.steps[2].waitSec, 0, 'Dispensed began 0.3 s after Screened ended and was accepted');
  assert.equal(out.walk.steps.length, 6);
  assert.equal(sameButtonTwice(5000, 5300), true); assert.equal(sameButtonTwice(5000, 6000), false); assert.equal(sameButtonTwice(null, 5300), false);
  assert.equal(sameButtonTwice(5000, 4000), false, 'a clock that moved back never swallows a tap');
  // A "Step done" under a second after its own start is still taken as a double tap: that button also changes meaning.
  const y = await setup();
  await y.tap('ospeli_walks_start', { department: 'pharmacy', title: 'Medicines to take home' });
  y.tick(5); await y.tap('ospeli_walks_step_start', { listStep: 1 }); y.tick(5); await y.tap('ospeli_walks_step_start', { listStep: 2 });
  y.tick(0.4); await assert.rejects(() => y.tap('ospeli_walks_step_done'), (err) => err.code === 'conflict' && /less than a second/.test(err.message));
});

test('#220: "Check the names" takes a word of the person\'s own, marked as typed, and still never a person\'s name', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { department: 'pharmacy', guidanceSeen: true });
  x.tick(5); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: 3 }); x.tick(90); await x.tap('ospeli_walks_step_done');
  const named = await x.tap('ospeli_walks_step_name', { step: 2, name: 'Dispensed', typed: true });
  ok('ospeli_walks_step_name', named);
  assert.equal(named.walk.steps[1].name, 'Dispensed'); assert.equal(named.walk.steps[1].typed, true); assert.equal(named.walk.steps[1].nameFrom, 'typed');
  assert.equal(named.walk.steps[1].workSec, 90, 'no time is changed by a name');
  assert.equal(named.walk.steps[1].listN, 2, 'it keeps its place on the list, so "Picked" is not offered again');
  assert.equal(named.walk.fromList.names, 1, 'only "Handed in" still has a name from the list');
  await assert.rejects(() => x.tap('ospeli_walks_step_name', { step: 2, name: 'Mary Jones', typed: true }), (err) => err.detail?.confirm === 'notAName');
  await assert.rejects(() => x.tap('ospeli_walks_step_name', { step: 2, name: 'Dr Patel', typed: true }), (err) => /names a person/.test(err.message));
  assert.equal((await x.tap('ospeli_walks_get', {})).walk.steps[1].name, 'Dispensed', 'a refused name changes nothing');
});

test('#220: a prescription walk is told in its own word; a patient walk reads exactly as before', async () => {
  const x = await setup();
  const ph = await x.tap('ospeli_walks_get', { department: 'pharmacy' });
  assert.equal(ph.thing, 'prescription');
  assert.equal(ph.before.length, 4); /* 25 Dec 2026, 30 reviews: was 6 lines */ assert.doesNotMatch(ph.before.join(' '), /patient/i, 'no "patient" before a prescription walk');
  assert.match(ph.before[0], /^If care is affected, stop and tell the person in charge\.$/, 'the stop rule is still first');
  assert.match(ph.before[1], /was asked and agreed, and can stop the walk at any time/, 'the people whose work is timed are asked and can stop it');
  assert.deepEqual(ph.before.slice(2), WALK_BEFORE.slice(2));
  assert.doesNotMatch((await x.tap('ospeli_walks_get', { department: 'laboratory' })).before.join(' '), /patient/i);
  for (const d of ['outpatients', 'emergency', 'imaging', 'wards']) assert.deepEqual((await x.tap('ospeli_walks_get', { department: d })).before, WALK_BEFORE, d);
  assert.deepEqual((await x.tap('ospeli_walks_get', {})).before, WALK_BEFORE);
  assert.equal(walkBefore('patient'), WALK_BEFORE); assert.equal(walkBefore(undefined), WALK_BEFORE);
  assert.doesNotMatch(walkPractice('prescription'), /patient/i);
  assert.equal(walkPractice(undefined), 'Practise with a made-up visit. A real patient needs your organisation\'s approval first.');
  assert.equal(walkStateLine('step', 'prescription'), 'Hands-on: someone is working on this prescription.');
  assert.equal(walkStateLine('waiting', 'sample'), 'Waiting: no one is working on this sample right now.');
  assert.equal(walkStateLine('step', 'patient'), 'Hands-on: someone is working on this patient or item.');
  assert.equal(walkStateLine('waiting', undefined), 'Waiting: no one is working on this patient or item right now.');
});

test('#220: a repeat walk keeps its map\'s department, so it never says "Tap when the patient arrives" for a prescription', async () => {
  const x = await setup();
  await walked(x);
  const fin = await x.tap('ospeli_walks_finish', {});
  // The repeat is started from the map, on a device whose department chip says nothing (as the walk screen does).
  x.tick(3600);
  const again = await x.tap('ospeli_walks_start', { mapId: fin.mapId, guidanceSeen: true });
  ok('ospeli_walks_start', again);
  assert.equal(again.walk.department, 'pharmacy');
  const g = await x.tap('ospeli_walks_get', {});
  assert.equal(g.thing, 'prescription'); assert.equal(g.ready, 'Tap when the prescription is handed in.');
  assert.equal(g.momentWords.Collected, 'Collected by the ward');
  assert.doesNotMatch(g.before.join(' '), /patient/i);
  assert.deepEqual(again.walk.repeat.list.map((p) => p.name), TAKE_HOME);
});
