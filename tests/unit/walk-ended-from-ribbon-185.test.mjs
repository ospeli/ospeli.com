// ospeli/ospeli#185 point 6 (Expert panel, 25 Nov 2026): the walk ribbon's button changes a walk from
// another page, so a stray tap there becomes a timing. A step ended from the ribbon is marked so in the
// record (endedFrom: "ribbon"), as a step name's source is (#170): on the stored step, on the walk the
// commands give, on the map made from the walk and on a repeat walk's record. A step ended on the walk
// screen carries no mark, and Undo takes the mark back with the tap. Synthetic taps; the clock is moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { recordFromSteps } from '../../web/app/modules/result-data.js';
import { stepsInSeconds } from '../../web/app/core/walk.js';

const START = '2026-11-16T09:00:00.000Z';
const human = { type: 'human', role: 'ops-manager' };
async function setup() {
  let t = Date.parse(START);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  const stored = async () => (await core.getMeta('process-walks')).walks;
  return { core, tick, tap, stored };
}
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);

test('#185 point 6: a step ended from the ribbon is marked endedFrom "ribbon" in the record; one ended on the walk screen is not', async () => {
  const x = await setup();
  assert.ok(commandByName('ospeli_walks_step_done').input.properties.from, 'step_done takes where the tap was made');
  await x.tap('ospeli_walks_start', { department: 'emergency', title: 'Walk-in visit', guidanceSeen: true });
  // Arrived: a one-tap moment saved from the ribbon. The tap ends the step, so it carries the mark.
  let out = await x.tap('ospeli_walks_step_start', { listStep: 1, from: 'ribbon' });
  ok('ospeli_walks_step_start', out);
  // Booked in: started and ended from the ribbon.
  x.tick(40); await x.tap('ospeli_walks_step_start', { listStep: 2, from: 'ribbon' });
  x.tick(60); out = await x.tap('ospeli_walks_step_done', { from: 'ribbon' });
  ok('ospeli_walks_step_done', out);
  // Triage: started from the ribbon, ended on the walk screen: only the end counts.
  x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: 3, from: 'ribbon' });
  x.tick(50); out = await x.tap('ospeli_walks_step_done');
  assert.deepEqual(out.walk.steps.map((s) => [s.name, s.endedFrom ?? null]), [['Arrived', 'ribbon'], ['Booked in', 'ribbon'], ['Triage', null]]);
  const raw = (await x.stored())[0];
  assert.deepEqual(raw.steps.map((s) => s.endedFrom ?? null), ['ribbon', 'ribbon', null], 'kept on the stored taps');

  // A stray tap on the ribbon, taken back on the walk screen: the mark goes with the tap.
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 4 });
  x.tick(30); await x.tap('ospeli_walks_step_done', { from: 'ribbon' });
  await x.tap('ospeli_walks_undo');
  x.tick(15); out = await x.tap('ospeli_walks_step_done');
  assert.equal(out.walk.steps[3].endedFrom, undefined, 'ended again on the walk screen after Undo: no mark');

  // Only "ribbon" is a place a tap can be made from.
  await assert.rejects(x.tap('ospeli_walks_step_start', { listStep: 5, from: 'elsewhere' }), CommandError);

  // The map made from the walk keeps the mark on its steps, and so does the result's record.
  out = await x.tap('ospeli_walks_finish');
  const map = await x.tap('ospeli_maps_get', { mapId: out.mapId });
  ok('ospeli_maps_get', map);
  assert.deepEqual(map.today.steps.map((s) => s.endedFrom ?? null), ['ribbon', 'ribbon', null, null]);
  const rec = recordFromSteps(stepsInSeconds(map.today.steps), map.walk);
  assert.deepEqual(rec.steps.map((s) => s.endedFrom ?? null), ['ribbon', 'ribbon', null, null]);

  // A repeat walk's record on the map keeps it too.
  x.tick(3600);
  await x.tap('ospeli_walks_start', { mapId: out.mapId, guidanceSeen: true });
  x.tick(10); await x.tap('ospeli_walks_step_start', { from: 'ribbon' }); // Arrived, a moment
  x.tick(20); await x.tap('ospeli_walks_step_start'); x.tick(30); await x.tap('ospeli_walks_step_done', { from: 'ribbon' });
  await x.tap('ospeli_walks_finish', { leftover: 'did-not-happen' });
  const home = (await x.core.getMeta('process-maps')).maps.find((m) => m.id === out.mapId);
  const second = home.walks[home.walks.length - 1];
  assert.deepEqual(second.steps.map((s) => s.endedFrom ?? null), ['ribbon', 'ribbon']);
});
