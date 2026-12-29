// Security read of postpilot/next-candidate (29 Dec 2026), point 2: #144 point 5's pick ("Book here
// anyway", serviceMismatch "on-purpose") is a person's. An agent that sends it is refused and nothing is
// queued; an agent's booking or move into a clinic of another service is queued without it, the
// proposal says so (acceptPicks), and the person's Accept is the pick. A proposal queued with an
// agent's pick before this change is out of date at Accept. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';

const NOW = '2026-11-06T18:00:00.000Z';
const MON = '2026-11-09';
const ev = (type, subject, data, actorRole = 'outpatient-manager') => ({ type, subject, actorRole, at: '2026-11-02T12:00:00.000Z', data });
const session = (id, service, date = MON, start = '09:00') => ev('session.planned', id, { sessionType: 'clinic', service, placeId: 'dept-outpatients', date, start, minutes: 60, slotMinutes: 20, slotTypes: ['new', 'follow-up'], runByRole: 'clinic-nurse', released: true });
const opened = (c, service) => ev('code.opened', c, { kind: 'outpatient-referral', service, source: 'referral', placeId: 'dept-outpatients' }, 'booking-clerk');
const BOT = { type: 'agent', role: 'booking-clerk', agent: 'clinic-bot' };

async function site() {
  let t = Date.parse(NOW);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: NOW, modules: false });
  await core.appendEvents([session('ses-00001', 'eye'), session('ses-00002', 'diabetes'), opened('pc-00001', 'eye'), opened('pc-00002', 'eye'), opened('pc-00003', 'diabetes')], 'system', 'hand-built clinics');
  const run = (name, input, role = 'booking-clerk') => runCommand(core, name, input, { type: 'human', role });
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'clinic-bot', role: 'booking-clerk', wards, days: 30 }, 'coo');
  const bot = (name, input) => runCommand(core, name, input, BOT);
  const book = (input) => ({ slotType: 'new', bookedFrom: 'referral', ...input });
  return { core, run, bot, book };
}
const peopleOnly = (e) => e instanceof CommandError && e.code === 'forbidden' && e.detail?.peopleOnly === true && /person/.test(e.message);

test('an agent that sends serviceMismatch on a booking or a move is refused, and nothing is queued', async () => {
  const { core, run, bot, book } = await site();
  const before = (await core.proposals()).length;
  await assert.rejects(bot('ospeli_slots_book', book({ sessionId: 'ses-00002', slotTime: '09:00', code: 'pc-00001', serviceMismatch: 'on-purpose' })), peopleOnly);
  const a = await run('ospeli_slots_book', book({ sessionId: 'ses-00001', slotTime: '09:00', code: 'pc-00002' }));
  await assert.rejects(bot('ospeli_slots_move', { appointmentId: a.appointmentId, sessionId: 'ses-00002', slotTime: '09:20', serviceMismatch: 'on-purpose' }), peopleOnly);
  assert.equal((await core.proposals()).length, before);
});

test('an agent\'s booking into a clinic of another service is queued without the pick; the person\'s Accept is the pick', async () => {
  const { core, run, bot, book } = await site();
  const p = await bot('ospeli_slots_book', book({ sessionId: 'ses-00002', slotTime: '09:00', code: 'pc-00001' }));
  assert.equal(p.status, 'proposed');
  assert.equal(p.proposal.input.serviceMismatch, undefined, 'the agent did not pick');
  assert.deepEqual(p.proposal.acceptPicks, { serviceMismatch: 'on-purpose' });
  const listed = (await run('ospeli_proposals_list', { status: 'pending' })).proposals.find((x) => x.id === p.proposal.id);
  assert.deepEqual(listed.acceptPicks, { serviceMismatch: 'on-purpose' });
  const r = await run('ospeli_proposals_accept', { id: p.proposal.id });
  assert.equal(r.status, 'accepted', r.message);
  const e = (await core.events({ type: ['appointment.booked'] })).find((x) => x.subject === r.result.appointmentId);
  assert.equal(e.data.serviceMismatch, 'on-purpose');
  assert.equal(e.actorRole, 'booking-clerk');
  // Its own service: no pick on the proposal, booked as before.
  const q = await bot('ospeli_slots_book', book({ sessionId: 'ses-00002', slotTime: '09:20', code: 'pc-00003' }));
  assert.equal(q.proposal.acceptPicks, undefined);
  assert.equal((await run('ospeli_proposals_accept', { id: q.proposal.id })).status, 'accepted');
});

test('an agent\'s move into a clinic of another service is queued without the pick; Accept moves it there on purpose', async () => {
  const { core, run, bot } = await site();
  const a = await run('ospeli_slots_book', { sessionId: 'ses-00001', slotTime: '09:00', code: 'pc-00001', slotType: 'new', bookedFrom: 'referral' });
  const p = await bot('ospeli_slots_move', { appointmentId: a.appointmentId, sessionId: 'ses-00002', slotTime: '09:20' });
  assert.equal(p.status, 'proposed');
  assert.deepEqual(p.proposal.acceptPicks, { serviceMismatch: 'on-purpose' });
  assert.equal((await run('ospeli_proposals_accept', { id: p.proposal.id })).status, 'accepted');
  const e = (await core.events({ type: ['appointment.moved'] })).at(-1);
  assert.equal(e.data.serviceMismatch, 'on-purpose');
});

test('a proposal queued with an agent\'s own pick is out of date at Accept, and nothing is booked', async () => {
  const { core, run, book } = await site();
  const old = await core.propose(BOT, 'ospeli_slots_book', book({ sessionId: 'ses-00002', slotTime: '09:00', code: 'pc-00001', serviceMismatch: 'on-purpose' }), { seenState: null }, { reason: 'Queued before the change' });
  const n = await core.eventCount();
  const r = await run('ospeli_proposals_accept', { id: old.id });
  assert.equal(r.status, 'expired');
  assert.equal(await core.eventCount(), n);
});

test('the words agents and people read say the pick is a person\'s', () => {
  const desc = commandByName('ospeli_slots_book').input.properties.serviceMismatch.description;
  assert.match(desc, /People only/);
  assert.doesNotMatch(desc, /send "on-purpose" when a person picked/);
  const view = readFileSync(new URL('../../web/app/modules/clinics/view.js', import.meta.url), 'utf8');
  // The card shows the pick from the proposal's acceptPicks, never from what the agent sent.
  assert.doesNotMatch(view, /i\.serviceMismatch \?/);
  assert.match(view, /acceptPicks\?\.serviceMismatch \? ', in a clinic of another service: Accept books it there on purpose'/);
  assert.match(view, /acceptPicks\?\.serviceMismatch \? ', in a clinic of another service: Accept moves it there on purpose'/);
});
