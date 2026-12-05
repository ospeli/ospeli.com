// Issue ospeli/ospeli#130 (Critic's points carried from #142), checked now that a module switches
// the slot object on: the session list is site-wide for agents like the appointments; a requestRef
// names a module of this build and a record already in the log, never a slug; two writers on one
// store never make the same apt- id. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { site, clinic, book, code, settled, CMDS, END } from './slots-helper.mjs';

const human = (role) => ({ type: 'human', role });
const agent = (role, name) => ({ type: 'agent', role, agent: name });

test('#130 point 1: an agent allowed on one ward cannot read the site-wide session list; one allowed on every ward can', async () => {
  const { core } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id).sort();
  assert.deepEqual((await CMDS.ospeli_slots_sessions.wardOf(core, {})).sort(), wards, 'the slot object: sessions name every ward');
  const reg = commandByName('ospeli_slots_sessions');
  assert.ok(reg, 'a module switches the slot object on, so the command is in the registry');
  assert.equal(typeof reg.wardOf, 'function', 'the registry command has the ward check');
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  const role = reg.roles[0];
  await runCommand(core, 'ospeli_agents_add', { name: 'one-ward-bot', role, wards: [wards[0]], days: 30 }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'site-bot', role, wards, days: 30 }, human('coo'));
  await assert.rejects(runCommand(core, 'ospeli_slots_sessions', {}, agent(role, 'one-ward-bot')), (err) => err.code === 'agents-off' || err.code === 'forbidden', 'one ward only: refused');
  const ok = await runCommand(core, 'ospeli_slots_sessions', {}, agent(role, 'site-bot'));
  assert.ok(Array.isArray(ok.sessions), 'every ward: the list is read');
  // A person is not gated by ward.
  assert.ok(Array.isArray((await runCommand(core, 'ospeli_slots_sessions', {}, human(role))).sessions));
});

test('#130 point 2: requestRef names a module of this build and a record already in the log; a slug is refused before anything is written or queued', async () => {
  const { core } = await site();
  const { sessionId } = await clinic(core);
  const props = CMDS.ospeli_slots_book.input.properties.requestRef.properties;
  assert.deepEqual(props.module.enum, ['testslots'], 'the module is a pick from the packs');
  const input = (ref) => ({ sessionId, slotTime: '09:00', code: 'pc-00001', slotType: 'test-new', bookedFrom: 'referral', requestRef: ref });
  assert.ok(validate(CMDS.ospeli_slots_book.input, input({ module: 'jane-doe', id: 'req-00001' })).length, 'a module that is not in the build is refused by the schema');
  const n0 = await core.eventCount();
  // An id-shaped slug that spells a person and a date: no such record, so not-found, and nothing written.
  await assert.rejects(book(core, { sessionId, slotTime: '09:00', code: 'pc-00001', requestRef: { module: 'testslots', id: 'jane-doe-1970-01-01' } }), code('not-found'));
  await assert.rejects(CMDS.ospeli_slots_book.precheck(core, input({ module: 'testslots', id: 'jane-doe-1970-01-01' }), { actor: agent('receptionist', 'slot-bot') }), code('not-found'), 'an agent\'s proposal is refused before it is queued');
  // Neither a session nor a patient code is "the record in another module".
  await assert.rejects(book(core, { sessionId, slotTime: '09:00', code: 'pc-00001', requestRef: { module: 'testslots', id: sessionId } }), code('not-found'));
  await assert.rejects(book(core, { sessionId, slotTime: '09:00', code: 'pc-00001', requestRef: { module: 'testslots', id: 'pc-00002' } }), code('not-found'));
  assert.equal(await core.eventCount(), n0, 'nothing written');
  assert.equal((await core.proposals()).length, 0, 'nothing queued');
  // A real record: booked, and the ref is kept.
  await core.appendEvents([{ type: 'testslots.requested', subject: 'req-00001', actorRole: 'ops-manager', at: END, data: null }], 'system', 'synthetic test record');
  await CMDS.ospeli_slots_book.precheck(core, input({ module: 'testslots', id: 'req-00001' }), { actor: agent('receptionist', 'slot-bot') });
  const a = await book(core, { sessionId, slotTime: '09:00', code: 'pc-00001', requestRef: { module: 'testslots', id: 'req-00001' } });
  const [ev] = await core.events({ type: 'appointment.booked', subject: a.appointmentId });
  assert.deepEqual(ev.data.requestRef, { module: 'testslots', id: 'req-00001' });
  // The registry's book command offers only the build's modules.
  assert.ok(commandByName('ospeli_slots_book').input.properties.requestRef.properties.module.enum.includes('clinics'));
});

test('#130 point 4: two writers on one store booking at the same moment get different apt- ids', async () => {
  const shared = new MemoryAdapter();
  const time = { now: END };
  const clock = () => new Date(time.now);
  // Two cores on one store: two tabs on a device, or the site server's one log (the only writer
  // for connected devices, core/site.js). A device not connected keeps its own log and never merges.
  const a = await Core.open({ adapter: shared, clock });
  await loadSyntheticHospital(a, { end: END, modules: false });
  await a.appendEvents(['pc-00001', 'pc-00002', 'pc-00003', 'pc-00004'].map((c) => ({ type: 'code.opened', subject: c, actorRole: 'ops-manager', at: END, data: null })), 'system', 'synthetic test codes');
  const b = await Core.open({ adapter: shared, clock });
  const { sessionId } = await clinic(a);
  const tries = await Promise.all([
    settled(book(a, { sessionId, slotTime: '09:00', code: 'pc-00001' })),
    settled(book(b, { sessionId, slotTime: '09:20', code: 'pc-00002' })),
    settled(book(a, { sessionId, slotTime: '09:40', code: 'pc-00003' })),
    settled(book(b, { sessionId, slotTime: '10:00', code: 'pc-00004' })),
  ]);
  assert.ok(tries.every((x) => x.ok), 'four free slots, four bookings');
  const ids = tries.map((x) => x.value.appointmentId);
  assert.equal(new Set(ids).size, 4, `distinct ids: ${ids.join(', ')}`);
  const booked = await a.events({ type: 'appointment.booked' });
  assert.equal(new Set(booked.map((e) => e.subject)).size, booked.length, 'no id written twice');
  assert.equal(booked.length, 4);
});

