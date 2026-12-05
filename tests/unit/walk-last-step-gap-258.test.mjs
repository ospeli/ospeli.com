// Issue ospeli/ospeli#258 (design audit 4 Dec 2026, problem 1): a first walk of the laboratory's
// example list that leaves out one middle step ("Prepared": "Analysed" was tapped on the list instead)
// and ends on the list's last step ("Result released") is over, the same way a repeat walk is once its
// list offers no further step. The walk said "Waiting" and offered "Step starts" for a step that does
// not exist. The step left out can still be tapped on the list. Synthetic taps; the clock is moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { newWalk, stepStart, stepDone, walkAllDone, walkList } from '../../web/app/core/walk.js';

const START = '2026-12-04T09:00:00.000Z';
const human = { type: 'human', role: 'ops-manager' };
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);

// Every laboratory list step but "Prepared", in list order, "Analysed" picked from its row.
async function labWalkWithoutPrepared() {
  let t = Date.parse(START);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  let out = await tap('ospeli_walks_start', { department: 'laboratory', title: 'Routine sample from a clinic', guidanceSeen: true });
  const list = out.walk.list;
  const prepared = list.find((p) => p.name === 'Prepared');
  for (const p of list) {
    if (p === prepared) continue;
    if (p.n > 1) tick(60);
    out = await tap('ospeli_walks_step_start', { listStep: p.n, ...(p.name === 'Analysed' ? { picked: true } : {}) });
    if (out.walk.state === 'step') { tick(90); out = await tap('ospeli_walks_step_done'); }
  }
  return { tap, tick, out, list, prepared };
}

test('#258: after "Result released" with "Prepared" left out, the first walk is over: only Finish is left', async () => {
  const { out, prepared } = await labWalkWithoutPrepared();
  const w = out.walk;
  assert.equal(w.steps.at(-1).name, 'Result released', 'set up: the walk ended on the list\'s last step');
  assert.ok(!w.steps.some((s) => s.name === 'Prepared'), 'set up: "Prepared" was not timed');
  assert.equal(w.list.find((p) => p.n === prepared.n).state, 'later', 'set up: its row is still there to tap');
  assert.ok(!w.list.some((p) => p.state === 'next'), 'the list offers no further step');
  assert.equal(w.allDone, true, 'the list offers no further step: the walk says the visit is over, as a repeat walk does');
});

test('#258: the clock stands still after the last step, and the step left out can still be timed from its row', async () => {
  const { tap, tick, out, prepared } = await labWalkWithoutPrepared();
  const before = out.walk.totals.elapsedSec;
  tick(300);
  const got = await tap('ospeli_walks_get');
  ok('ospeli_walks_get', got);
  assert.equal(got.walk.allDone, true);
  assert.equal(got.walk.totals.elapsedSec, before, 'nothing is counted after the last step');
  // It did happen after all: its row starts it, and the walk is over again once it is done.
  let o = await tap('ospeli_walks_step_start', { listStep: prepared.n, picked: true });
  assert.equal(o.walk.state, 'step'); assert.equal(o.walk.allDone, false);
  tick(30); o = await tap('ospeli_walks_step_done');
  assert.equal(o.walk.allDone, true);
});

test('#258: walkAllDone on the stored walk: a gap behind the furthest list step does not keep the walk open', () => {
  let t = Date.parse(START);
  const at = () => new Date(t).toISOString();
  const walk = newWalk({ id: 'w1', title: 'Routine sample from a clinic', department: 'laboratory', at: at(), guidanceSeen: true });
  const list = walkList(walk);
  for (const p of list) {
    if (p.name === 'Prepared') continue;
    t += 60_000; stepStart(walk, at(), { listStep: p.n, picked: p.name === 'Analysed' });
    if (walk.current) { t += 90_000; stepDone(walk, at()); }
  }
  assert.equal(walk.steps.at(-1).name, 'Result released');
  assert.equal(walkAllDone(walk), true);
});
