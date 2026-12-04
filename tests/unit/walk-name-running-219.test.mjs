// ospeli/ospeli#219 point 3 (Builder, 4 Dec 2026): a step the person started as their own can be
// named while it runs (ospeli_walks_step_name with running: true), so its clock starts at the tap
// and nothing is asked when it ends. Only such a step: a list step keeps the list's name. People
// only, like every walk command. Synthetic taps; the clock is moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';

const human = { type: 'human', role: 'ops-manager' };
async function setup() {
  let t = Date.parse('2026-12-04T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  return { core, tick: (s) => { t += s * 1000; }, tap: (name, input = {}, who = human) => runCommand(core, name, input, who) };
}
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);

test('#219 point 3: an own step is named while it runs and keeps the name, role and tick when it ends', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { department: 'pharmacy', guidanceSeen: true });
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  x.tick(30);
  let out = await x.tap('ospeli_walks_step_start');
  ok('ospeli_walks_step_start', out);
  assert.deepEqual(out.walk.ownRunning, { named: false, msg: false });
  x.tick(8);
  out = await x.tap('ospeli_walks_step_name', { running: true, name: 'Phoned the ward with a query', role: 'Pharmacist', typed: true, roleFrom: 'chosen', msg: true });
  ok('ospeli_walks_step_name', out);
  assert.equal(out.walk.state, 'step', 'the step still runs');
  assert.deepEqual(out.walk.ownRunning, { named: true, role: 'Pharmacist', msg: true });
  assert.equal(out.walk.steps.length, 1, 'the step before was not renamed');
  x.tick(12);
  out = await x.tap('ospeli_walks_step_done');
  const st = out.walk.steps[1];
  assert.deepEqual([st.name, st.role, st.msg, st.typed, st.nameFrom, st.roleFrom, st.waitSec, st.workSec, st.inWait, st.named], ['Phoned the ward with a query', 'Pharmacist', true, true, 'typed', 'chosen', 30, 20, true, true]);
  const trail = (await x.core.auditLog()).filter((e) => e.action === 'walk.step-named');
  assert.deepEqual(trail.map((e) => [e.actorType, e.detail?.running]), [['human', true]], 'one trail entry, by a person, with no words in it');
});

test('#219 point 3: refused for a list step, for a step that ended, with other fields, and for an agent', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { department: 'pharmacy', guidanceSeen: true });
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  await assert.rejects(x.tap('ospeli_walks_step_name', { running: true, name: 'A call', role: 'Pharmacist' }), /No step of your own is running/);
  x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: 2 });
  await assert.rejects(x.tap('ospeli_walks_step_name', { running: true, name: 'A call', role: 'Pharmacist' }), /No step of your own is running/, 'a list step keeps the list\'s name');
  x.tick(10); await x.tap('ospeli_walks_step_done');
  x.tick(10); await x.tap('ospeli_walks_step_start');
  await assert.rejects(x.tap('ospeli_walks_step_name', { running: true, name: 'A call', role: 'Pharmacist', nextStarted: true }), /send only name, role, msg, typed and roleFrom/);
  await assert.rejects(x.tap('ospeli_walks_step_name', { running: true }), /Send a name, a role or msg/);
  await assert.rejects(x.tap('ospeli_walks_step_name', { running: true, name: 'A call', role: 'Pharmacist' }, { type: 'agent', role: 'ops-manager', agent: 'flow-helper' }));
  const [w] = (await x.core.getMeta('process-walks')).walks;
  assert.equal(w.current.name, undefined, 'nothing was saved by the refused calls');
});
