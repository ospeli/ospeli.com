// ospeli/ospeli#219 (design audit 1 Dec 2026; Builder, 2 Dec 2026): while the prescription waits the
// pharmacist phones the ward with a query. The only way to mark it was an extra step, which split the
// wait in two and made the result name the wrong longest wait. Now one tap notes that something
// happened: a time and nothing else. The wait stays one wait.
// Every figure is recomputed from the stored tap times. Synthetic taps; the clock is moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';

const human = { type: 'human', role: 'ops-manager' };
async function setup() {
  let t = Date.parse('2026-12-02T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}, who = human) => runCommand(core, name, input, who);
  const stored = async () => (await core.getMeta('process-walks')).walks;
  return { core, tick, tap, stored };
}
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);
const sec = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 1000);
// Handed in, then "Entered" after 134 s (60 s of work), then the wait before "Picked": 78 s, a note, 62 s more.
async function toTheNote(x) {
  await x.tap('ospeli_walks_start', { department: 'pharmacy', guidanceSeen: true });
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  x.tick(134); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(60); await x.tap('ospeli_walks_step_done');
  x.tick(78);
  const noted = await x.tap('ospeli_walks_wait_note');
  x.tick(62);
  return noted;
}

test('#219: a note in the middle of a wait leaves it one wait, and the longest wait is named where it was', async () => {
  const x = await setup();
  const noted = await toTheNote(x);
  ok('ospeli_walks_wait_note', noted);
  assert.equal(noted.walk.state, 'waiting'); assert.equal(noted.walk.waitNotes, 1); assert.equal(noted.walk.steps.length, 2, 'no step was made');
  let out = await x.tap('ospeli_walks_step_start', { listStep: 3 });
  assert.equal(out.walk.waitNotes, undefined, 'the note went with the wait it was made in');
  x.tick(90); out = await x.tap('ospeli_walks_step_done');
  ok('ospeli_walks_step_done', out);
  const picked = out.walk.steps[2];
  assert.deepEqual([picked.name, picked.waitSec, picked.workSec, picked.notedInWait], ['Picked', 140, 90, 1]);
  // Recomputed from the stored taps: one wait of 140 s, the note 78 s into it, and nothing else stored for it.
  const [w] = await x.stored();
  assert.equal(sec(w.steps[1].endAt, w.steps[2].startAt), 140);
  assert.deepEqual(w.steps[2].waitNotes.map((at) => sec(w.steps[1].endAt, at)), [78]);
  assert.deepEqual(w.steps[2].waitNotes.map((at) => typeof at), ['string'], 'a note is a time: no words');
  x.tick(5);
  const fin = await x.tap('ospeli_walks_finish');
  const m = await x.tap('ospeli_maps_get', { mapId: fin.mapId });
  ok('ospeli_maps_get', m);
  assert.deepEqual(m.today.steps.map((s) => [s.name, s.waitSec, s.notedInWait]), [['Handed in', 0, undefined], ['Entered', 134, undefined], ['Picked', 140, 1]]);
  const rec = (await x.core.getMeta('process-maps')).maps[0].walks[0];
  assert.equal(rec.steps[2].notedInWait, 1, 'the walk record keeps the count');
  const guide = JSON.stringify(await x.tap('ospeli_maps_suggest', { mapId: fin.mapId }));
  assert.match(guide, /Longest wait on this walk: 2 min 20 s before “Picked”/, 'the wait before "Picked" (140 s) is the longest, not the one before "Entered" (134 s)');
});

test('#219: a note is refused where there is no wait to note, and says why', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { department: 'pharmacy', guidanceSeen: true });
  await assert.rejects(x.tap('ospeli_walks_wait_note'), /Nothing is being timed yet/, 'before the first tap');
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: 2 });
  await assert.rejects(x.tap('ospeli_walks_wait_note'), /A step is running/);
  x.tick(30); await x.tap('ospeli_walks_step_done', { interrupted: true });
  await assert.rejects(x.tap('ospeli_walks_wait_note'), /interrupted/, 'a stop in a step is already marked');
  x.tick(10); await x.tap('ospeli_walks_step_start', { resume: true }); x.tick(10); await x.tap('ospeli_walks_step_done');
  x.tick(10); await x.tap('ospeli_walks_pause');
  await assert.rejects(x.tap('ospeli_walks_wait_note'), /paused/);
  await x.tap('ospeli_walks_resume');
  for (let i = 0; i < 9; i++) { x.tick(2); await x.tap('ospeli_walks_wait_note'); }
  await assert.rejects(x.tap('ospeli_walks_wait_note'), /at most 9/);
  let out;
  for (const n of [3, 4, 5, 6]) { x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: n }); x.tick(20); out = await x.tap('ospeli_walks_step_done'); }
  assert.equal(out.walk.allDone, true);
  await assert.rejects(x.tap('ospeli_walks_wait_note'), /no wait to note/, 'after the last step nothing waits');
  assert.equal(out.walk.steps[2].notedInWait, 9);
});

test('#219: Undo takes the last note back; a step start taken back gives the notes back to the wait', async () => {
  const x = await setup();
  await toTheNote(x);
  let out = await x.tap('ospeli_walks_undo');
  assert.equal(out.undone, 'note'); assert.equal(out.walk.waitNotes, undefined);
  ok('ospeli_walks_undo', out);
  await x.tap('ospeli_walks_wait_note'); x.tick(5); await x.tap('ospeli_walks_wait_note');
  x.tick(5); out = await x.tap('ospeli_walks_step_start', { listStep: 3 });
  assert.equal(out.walk.waitNotes, undefined);
  out = await x.tap('ospeli_walks_undo');
  assert.equal(out.walk.state, 'waiting'); assert.equal(out.walk.waitNotes, 2, 'the wait has its two notes again');
  x.tick(5); await x.tap('ospeli_walks_step_start', { listStep: 3 }); x.tick(30); out = await x.tap('ospeli_walks_step_done');
  assert.equal(out.walk.steps[2].notedInWait, 2);
  // "Step done" taken back and done again: the count stays with the step.
  await x.tap('ospeli_walks_undo'); x.tick(10); out = await x.tap('ospeli_walks_step_done');
  assert.equal(out.walk.steps[2].notedInWait, 2);
});

test('#219: the note is for people only; an agent\'s call is refused and nothing is queued', async () => {
  const x = await setup();
  await toTheNote(x);
  const cmd = commandByName('ospeli_walks_wait_note');
  assert.equal(cmd.agents, false); assert.deepEqual(Object.keys(cmd.input.properties), ['walkId'], 'no free text can be sent');
  await assert.rejects(x.tap('ospeli_walks_wait_note', {}, { type: 'agent', role: 'ops-manager', id: 'agent-test' }));
  const [w] = await x.stored();
  assert.equal(w.waitNotes.length, 1, 'only the person\'s note is there');
});
