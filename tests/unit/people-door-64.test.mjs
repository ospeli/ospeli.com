// Issue #64 (browser half): once the app has claimed the people door in a page, a person's
// change runs only with the app's own key. A call without it (a page script that imported the
// modules) is refused, changes nothing and is recorded as a refused call from an unlisted
// caller, never as a person. A read still answers. Where nobody claims the door (the site
// server, these tests) people's calls run as before.
// This file claims the door for its whole process; node --test runs each file on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, claimPeopleDoor, CommandError } from '../../web/app/core/commands.js';

const END = '2026-12-04T12:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;

let key = null; // the screens' key, claimed by the first test

async function setup() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  return core;
}

test('issue #64: before the door is claimed people\'s calls run as before; after, only with the key', async () => {
  const core = await setup();
  await runCommand(core, 'ospeli_agents_set_access', { allowed: false }, human('coo'));

  key = claimPeopleDoor();
  assert.throws(() => claimPeopleDoor(), code('forbidden'), 'the door is claimed once per page');

  const before = (await core.auditLog()).length;
  await assert.rejects(runCommand(core, 'ospeli_agents_set_access', { allowed: true }, human('coo')), code('forbidden'));
  await assert.rejects(runCommand(core, 'ospeli_agents_set_access', { allowed: true }, human('coo'), { door: {} }), code('forbidden'), 'a made-up key is refused');
  await assert.rejects(runCommand(core, 'ospeli_agents_add', { name: 'sneaky', role: 'coo', days: 30 }, human('coo')), code('forbidden'));
  assert.equal((await runCommand(core, 'ospeli_agents_list', {}, human('coo'))).allowed, false, 'a read still answers, and nothing changed');

  const added = (await core.auditLog()).slice(before);
  assert.ok(added.length >= 1);
  assert.ok(added.every((e) => e.actorType !== 'human'), JSON.stringify(added.map((e) => [e.actorType, e.action])));
  assert.ok(added.every((e) => e.action === 'agent.refused' && e.detail.reason === 'not-from-screens' && e.agent === 'unlisted'));

  // A second copy of the module (another address for the same file) sees the same claim.
  const fresh = await import('../../web/app/core/commands.js?copy=64');
  await assert.rejects(fresh.runCommand(core, 'ospeli_agents_set_access', { allowed: true }, human('coo')), code('forbidden'));
  await assert.rejects(fresh.runCommand(core, 'ospeli_agents_set_access', { allowed: true }, human('coo'), { door: {} }), code('forbidden'), 'a copy refuses a made-up key too');
  assert.throws(() => fresh.claimPeopleDoor(), code('forbidden'), 'a copy cannot claim the door again');

  // The app's own screens hold the key: the change runs and is recorded as a person.
  const ran = await runCommand(core, 'ospeli_agents_set_access', { allowed: true }, human('coo'), { door: key });
  assert.equal(ran.allowed, true);
  const last = (await core.auditLog()).at(-1);
  assert.equal(last.action, 'agents.access-changed');
  assert.equal(last.actorType, 'human');
});

test('issue #64: accepting an agent\'s proposal on the screens runs the change through the same door', async () => {
  assert.ok(key, 'the first test claimed the door');
  const core = await setup();
  const door = { door: key };
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, human('coo'), door);
  await runCommand(core, 'ospeli_agents_add', { name: 'night-helper', role: 'ward-nurse', wards: ['ward-a1'], days: 30 }, human('coo'), door);
  const board = await runCommand(core, 'ospeli_beds_board', { wardId: 'ward-a1' }, human('ward-nurse'));
  let bed = board.beds.find((b) => b.state === 'available');
  if (!bed) {
    bed = board.beds.find((b) => b.state === 'occupied');
    await runCommand(core, 'ospeli_beds_mark_vacated', { bedId: bed.id }, human('ward-nurse'), door);
    await runCommand(core, 'ospeli_beds_finish_clean', { bedId: bed.id }, human('ward-nurse'), door);
  }
  const out = await runCommand(core, 'ospeli_beds_take_out_of_service', { bedId: bed.id, reason: 'Electrical' }, { type: 'agent', role: 'ward-nurse', agent: 'night-helper' });
  assert.equal(out.status, 'proposed');
  const id = (await core.proposals()).at(-1).id;
  const events = await core.eventCount();
  await assert.rejects(runCommand(core, 'ospeli_proposals_accept', { id }, human('ward-nurse')), code('forbidden'), 'a page script cannot accept as a person');
  assert.equal((await core.proposals()).at(-1).status, 'pending');
  assert.equal(await core.eventCount(), events);
  const done = await runCommand(core, 'ospeli_proposals_accept', { id }, human('ward-nurse'), door);
  assert.equal(done.status, 'accepted');
  assert.ok(await core.eventCount() > events, 'the accepted change ran');
});
