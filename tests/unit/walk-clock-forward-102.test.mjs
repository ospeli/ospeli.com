// #102 (Critic, 20 Nov 2026): a phone clock set FORWARD during a wait reads as a long wait, and the
// map names it "Longest wait: 1 h" with no word of warning. Tap times alone cannot tell a forward
// jump from a real wait, so nothing is changed or left out: a wait far longer than the rest of the
// walk carries a note to check the phone's time. People decide, Ospeli suggests.
// Synthetic taps only, on a clock the test moves by hand; no real walk is ever read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { suggestWalk, waitBeyondPace } from '../../web/app/core/walk.js';

const START = '2026-11-20T09:00:00.000Z';
const human = { type: 'human', role: 'ops-manager' };
async function setup() {
  let t = Date.parse(START);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  return { tick, tap };
}
const waitItem = (list) => suggestWalk(list).find((s) => s.id.startsWith('walk-wait-'));

test('#102: a clock set forward an hour during a wait: the longest wait says to check the phone\'s time, and its time is kept', async () => {
  const { tick, tap } = await setup();
  await tap('ospeli_walks_start', {});
  tick(5); await tap('ospeli_walks_step_start');
  tick(60); await tap('ospeli_walks_step_done');
  await tap('ospeli_walks_step_name', { name: 'Checked in at reception', role: 'Reception' });
  tick(30); tick(3600); // a short wait, and the phone's clock jumps forward an hour
  await tap('ospeli_walks_step_start');
  tick(20); await tap('ospeli_walks_step_done');
  await tap('ospeli_walks_step_name', { name: 'Seen by a nurse', role: 'Nurse' });
  const { mapId } = await tap('ospeli_walks_finish');
  const map = await tap('ospeli_maps_get', { mapId });
  const steps = map.map?.today?.steps || map.today?.steps;
  // The recorded times are not changed: the note is a note.
  assert.equal(steps[1].waitSec, 3630, `the wait as tapped is kept: ${JSON.stringify(steps[1])}`);
  assert.equal(waitBeyondPace(steps), true);
  const w = waitItem(steps);
  assert.ok(w, 'the longest wait is still named');
  assert.match(w.title, /Longest wait on this walk: 1 h/);
  assert.match(w.text, /check the phone's time/i, `the longest wait says nothing about the clock: ${w.text}`);
  assert.equal(w.checkClock, true);
});

test('#102: a long wait at the walk\'s own pace carries no clock note', () => {
  // 40 min waiting before a doctor in a visit whose other parts take 25 min: a real clinic visit.
  const list = [
    { id: 's1', name: 'Checked in at reception', role: 'Reception', waitSec: 300, workSec: 120 },
    { id: 's2', name: 'Seen by a nurse', role: 'Nurse', waitSec: 600, workSec: 300 },
    { id: 's3', name: 'Seen by a doctor', role: 'Doctor', waitSec: 2400, workSec: 480 },
  ];
  assert.equal(waitBeyondPace(list), false);
  const w = waitItem(list);
  assert.doesNotMatch(w.text, /phone's time/i);
  assert.equal(w.checkClock, undefined);
});

test('#102: a short walk with a short longest wait carries no clock note, however lopsided', () => {
  const list = [
    { id: 's1', name: 'Checked in at reception', role: 'Reception', waitSec: 5, workSec: 10 },
    { id: 's2', name: 'Seen by a nurse', role: 'Nurse', waitSec: 600, workSec: 10 },
  ];
  assert.equal(waitBeyondPace(list), false);
});
