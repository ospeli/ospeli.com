// ospeli/ospeli#419: "Add a patient here now" is one change (ospeli_clinics_add_here), so a linked phone
// with no signal keeps it as one tap in its outbox and the site gives the new code when it arrives.
// It runs the shared ospeli_codes_open (hereNow) and ospeli_slots_book (arrivedNow) as the same person.
// Example hospital only: synthetic data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';

const TUE = '2026-11-10T14:00:00.000Z'; // Tuesday 10:00 at the example site: clinics running
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
async function site() {
  let t = Date.parse(TUE); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end: TUE, modules: true });
  ticking = true;
  return { core, run: (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who) };
}
async function todayClinic(run) {
  const r = await run('ospeli_slots_sessions', { sessionType: 'clinic', limit: 200 }, 'clinic-receptionist');
  const today = r.from;
  const s = r.sessions.find((x) => x.date === today && x.state === 'planned' && x.slots.some((y) => !y.appointmentId));
  const tomorrow = r.sessions.find((x) => x.date > today);
  return { s, free: s.slots.find((y) => !y.appointmentId).time, taken: s.slots.find((y) => y.appointmentId)?.time, tomorrow };
}

test('a walk-in and a booked patient: one new code each, booked and Arrived at the tap, the walk-in with no slot time', async () => {
  const { core, run } = await site();
  const { s, free } = await todayClinic(run);
  const n = (await core.events()).length;
  const w = await run('ospeli_clinics_add_here', { sessionId: s.id }, 'clinic-receptionist');
  const b = await run('ospeli_clinics_add_here', { sessionId: s.id, slotTime: free }, 'clinic-receptionist');
  assert.equal(w.status, 'done');
  assert.match(w.label, /^Patient P\d+$/);
  assert.notEqual(w.code, b.code, 'each patient a new code');
  const evs = (await core.events()).slice(n);
  assert.deepEqual(evs.filter((e) => /^(code\.opened|appointment\.(booked|arrived))$/.test(e.type)).map((e) => e.type),
    ['code.opened', 'appointment.booked', 'appointment.arrived', 'code.opened', 'appointment.booked', 'appointment.arrived']);
  const booked = evs.filter((e) => e.type === 'appointment.booked');
  assert.equal(booked[0].data.slotTime ?? null, null);
  assert.equal(booked[0].data.bookedFrom, 'walk-in');
  assert.equal(booked[1].data.slotTime, free);
  assert.equal(booked[1].data.bookedFrom, 'referral');
  assert.ok(evs.every((e) => e.actorRole === 'clinic-receptionist'), 'recorded as the desk role, never a person');
  assert.equal(evs.find((e) => e.type === 'code.opened' && e.subject === w.code).data.source, 'walk-in');
});

test('refused in plain words: another day or no such clinic writes nothing; a taken time says the code was made; an agent and other roles are refused', async () => {
  const { core, run } = await site();
  const { s, taken, tomorrow } = await todayClinic(run);
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_clinics_add_here', { sessionId: tomorrow.id }, 'clinic-receptionist'), code('conflict'));
  await assert.rejects(run('ospeli_clinics_add_here', { sessionId: 'ses-99999' }, 'clinic-receptionist'), code('not-found'));
  await assert.rejects(run('ospeli_clinics_add_here', { sessionId: s.id, name: 'A Person' }, 'clinic-receptionist'), code('invalid-input'));
  await assert.rejects(run('ospeli_clinics_add_here', { sessionId: s.id, slotTime: '9am' }, 'clinic-receptionist'), code('invalid-input'));
  for (const role of ['clinic-nurse', 'ward-nurse', 'coo']) await assert.rejects(run('ospeli_clinics_add_here', { sessionId: s.id }, role), code('forbidden'), role);
  await assert.rejects(run('ospeli_clinics_add_here', { sessionId: s.id }, { type: 'agent', role: 'clinic-receptionist', agent: 'test-agent' }),
    (err) => err instanceof CommandError && ['agents-off', 'forbidden'].includes(err.code) && /people only/i.test(err.message), 'people only: refused to an agent');
  assert.equal(await core.eventCount(), n, 'nothing written');
  if (taken) {
    await assert.rejects(run('ospeli_clinics_add_here', { sessionId: s.id, slotTime: taken }, 'clinic-receptionist'),
      (err) => err instanceof CommandError && /^Not added to the queue: .+ Patient P\d+ was made and is on the waiting list\.$/.test(err.message) && /^pc-/.test(err.detail.code));
  }
});
