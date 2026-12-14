// ospeli/ospeli#381 (B37 hands-on check): in a 10-minute practice the receptionist could not try
// "Did not come?": the earliest practice patient it showed on came 30 min in. done_when: practice
// gives one patient booked at least 15 min before practice starts and not arrived, so "Did not come?"
// shows within a minute. Example Polyclinic, fixed clock; practice patients are codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { Core } = await import('../../web/app/core/core.js');
const { MemoryAdapter } = await import('../../web/app/core/db.js');
const { loadHospital } = await import('./hospital-clock.mjs');
const { practicePatients, NO_SHOW_GRACE_MINUTES } = await import('../../web/app/modules/clinics/commands.js');

const MIN = 60e3;
const TUE = '2026-11-10T13:00:00.000Z'; // Tuesday 09:00 at Example Polyclinic: a clinic running

test('done_when: one practice patient was booked at least the grace before practice and has not come', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(TUE) });
  await loadHospital(core, { end: TUE, example: 'polyclinic' });
  const events = await practicePatients(core);
  const booked = events.filter((e) => e.type === 'appointment.booked');
  assert.equal(booked.length, 3, 'three practice patients, as before');
  const arrived = new Set(events.filter((e) => e.type === 'appointment.arrived').map((e) => e.subject));
  assert.equal(arrived.size, 1, 'one has waited long, as before');
  const ents = await core.listEntities();
  const off = ents.find((e) => e.type === 'site' && Number.isFinite(e.utcOffsetMinutes))?.utcOffsetMinutes ?? 0;
  const local = (slot) => Date.parse(`2026-11-10T${slot}:00.000Z`) - off * MIN;
  const missed = booked.filter((e) => !arrived.has(e.subject) && local(e.data.slotTime) + NO_SHOW_GRACE_MINUTES * MIN <= Date.parse(TUE));
  assert.equal(missed.length, 1, `one not arrived, booked ${NO_SHOW_GRACE_MINUTES} min or more before 09:00: ${booked.map((e) => e.data.slotTime).join(', ')}`);
  const later = booked.filter((e) => !arrived.has(e.subject) && local(e.data.slotTime) >= Date.parse(TUE));
  assert.equal(later.length, 1, 'and one booked from now on, to arrive and call in');
});
