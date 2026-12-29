// Issue #144 point 5 (panel night list, 28 Dec, item 1): a patient code opened for one service is
// booked into a clinic of another service only when a person picks it on purpose. The Domain lead's
// ruling (20 Nov) was "warn with a required pick, and count it, do not refuse": the core refuses the
// booking until serviceMismatch "on-purpose" is sent, says both services so a screen can ask "Book
// here anyway" or "Pick another clinic", and the Clinic day counts such bookings per clinic and day.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { deriveSlots, serviceMismatched } from '../../web/app/core/slots.js';
import * as pack from '../../web/app/modules/clinics/commands.js';

const NOW = '2026-11-06T18:00:00.000Z'; // Friday 14:00 at the example site (UTC-4)
const OFFSET = -240;
const MON = '2026-11-09';
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const ev = (type, subject, data, actorRole = 'outpatient-manager') => ({ type, subject, actorRole, at: '2026-11-02T12:00:00.000Z', data });
const session = (id, service, date = MON, start = '09:00') => ev('session.planned', id, { sessionType: 'clinic', service, placeId: 'dept-outpatients', date, start, minutes: 60, slotMinutes: 20, slotTypes: ['new', 'follow-up'], runByRole: 'clinic-nurse', released: true });
const opened = (c, service) => ev('code.opened', c, { kind: 'outpatient-referral', service, source: 'referral', placeId: 'dept-outpatients' }, 'booking-clerk');

async function site() {
  let t = Date.parse(NOW);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: NOW, modules: false });
  await core.appendEvents([session('ses-00001', 'eye'), session('ses-00002', 'diabetes'), session('ses-00003', 'diabetes', '2026-11-10'),
    opened('pc-00001', 'eye'), opened('pc-00002', 'eye'), opened('pc-00003', 'diabetes')], 'system', 'hand-built clinics');
  const run = (name, input, role = 'booking-clerk', type = 'human') => runCommand(core, name, input, { type, role });
  return { core, run };
}
const book = (run, sessionId, slotTime, c, more = {}) => run('ospeli_slots_book', { sessionId, slotTime, code: c, slotType: 'new', bookedFrom: 'referral', ...more });

test('#144 point 5: a code booked into a clinic of another service is refused until a person picks it on purpose; both services are said', async () => {
  const { core, run } = await site();
  const n = await core.eventCount();
  await assert.rejects(book(run, 'ses-00002', '09:00', 'pc-00001'), (e) => {
    assert.ok(code('conflict')(e), e.message);
    assert.match(e.message, /Patient P1 was added to the Eye clinic list/);
    assert.match(e.message, /Diabetes clinic/);
    assert.deepEqual(e.detail, { serviceMismatch: true, codeService: 'eye', sessionService: 'diabetes', confirm: 'on-purpose' });
    return true;
  });
  assert.equal(await core.eventCount(), n, 'nothing written');
  // Its own service books as before, with no pick.
  assert.equal((await book(run, 'ses-00001', '09:00', 'pc-00002')).status, 'done');
  // The pick sent where the services match is refused: it would count a booking that is not one.
  await assert.rejects(book(run, 'ses-00002', '09:20', 'pc-00003', { serviceMismatch: 'on-purpose' }), (e) => code('invalid-input')(e) && /leave serviceMismatch out/.test(e.message));
  // Picked on purpose: booked, the pick kept on the booking and in the audit.
  const r = await book(run, 'ses-00002', '09:00', 'pc-00001', { serviceMismatch: 'on-purpose' });
  assert.equal(r.status, 'done');
  const e = (await core.events({ type: ['appointment.booked'] })).find((x) => x.subject === r.appointmentId);
  assert.equal(e.data.serviceMismatch, 'on-purpose');
  const audit = (await core.auditLog()).filter((x) => x.action === 'appointment.booked' && x.target === r.appointmentId);
  assert.equal(audit.at(-1).detail.serviceMismatch, 'on-purpose');
  const d = deriveSlots(await core.events(), { packs: [pack], offsetMinutes: OFFSET });
  assert.equal(serviceMismatched(d, d.appointments.get(r.appointmentId)), true);
  // The same booking again (a double tap) answers with the first and writes nothing.
  const m = await core.eventCount();
  assert.equal((await book(run, 'ses-00002', '09:00', 'pc-00001', { serviceMismatch: 'on-purpose' })).appointmentId, r.appointmentId);
  assert.equal(await core.eventCount(), m);
  // Only the one word is taken.
  assert.deepEqual(commandByName('ospeli_slots_book').input.properties.serviceMismatch.enum, ['on-purpose']);
});

test('#144 point 5: a move into a clinic of another service asks the same; moving within the service it was booked into on purpose does not', async () => {
  const { run } = await site();
  const a = await book(run, 'ses-00001', '09:00', 'pc-00001');
  await assert.rejects(run('ospeli_slots_move', { appointmentId: a.appointmentId, sessionId: 'ses-00002', slotTime: '09:20' }), (e) => code('conflict')(e) && e.detail.serviceMismatch === true);
  assert.equal((await run('ospeli_slots_move', { appointmentId: a.appointmentId, sessionId: 'ses-00002', slotTime: '09:20', serviceMismatch: 'on-purpose' })).status, 'done');
  // Already booked into the diabetes clinic on purpose: another diabetes clinic is no new pick.
  assert.equal((await run('ospeli_slots_move', { appointmentId: a.appointmentId, sessionId: 'ses-00003', slotTime: '09:00' })).status, 'done');
  await assert.rejects(run('ospeli_slots_move', { appointmentId: a.appointmentId, sessionId: 'ses-00003', slotTime: '09:20', serviceMismatch: 'on-purpose' }), code('invalid-input'));
  // Back to its own service: no pick.
  assert.equal((await run('ospeli_slots_move', { appointmentId: a.appointmentId, sessionId: 'ses-00001', slotTime: '09:40' })).status, 'done');
});

// Security read, 29 Dec: the pick is a person's. The agent proposes without it and the Accept picks.
test('#144 point 5: an agent proposes it without the pick, and a person\'s Accept is the pick; the Clinic day counts it per clinic and day', async () => {
  const { core, run } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'clinic-bot', role: 'booking-clerk', wards, days: 30 }, 'coo');
  const bot = (input) => runCommand(core, 'ospeli_slots_book', { slotType: 'new', bookedFrom: 'referral', ...input }, { type: 'agent', role: 'booking-clerk', agent: 'clinic-bot' });
  await assert.rejects(bot({ sessionId: 'ses-00002', slotTime: '09:00', code: 'pc-00001', serviceMismatch: 'on-purpose' }), code('forbidden'), 'the agent\'s own pick: nothing is queued');
  const p = await bot({ sessionId: 'ses-00002', slotTime: '09:00', code: 'pc-00001' });
  assert.equal(p.status, 'proposed');
  assert.deepEqual(p.proposal.acceptPicks, { serviceMismatch: 'on-purpose' });
  assert.equal((await run('ospeli_proposals_accept', { id: p.proposal.id })).status, 'accepted');
  await book(run, 'ses-00002', '09:20', 'pc-00003');
  const s = await run('ospeli_clinics_day_summary', { date: MON }, 'outpatient-manager');
  assert.deepEqual(validate(commandByName('ospeli_clinics_day_summary').output, s), []);
  const by = Object.fromEntries(s.clinics.map((c) => [c.sessionId, c.otherService]));
  assert.deepEqual(by, { 'ses-00001': 0, 'ses-00002': 1 });
  const short = await run('ospeli_clinics_day_summary', { date: MON, format: 'short' }, 'outpatient-manager');
  assert.equal(short.clinics.find((c) => c.sessionId === 'ses-00002').otherService, 1);
});
