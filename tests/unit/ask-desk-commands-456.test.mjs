// ospeli/ospeli#456 military re-review r11, hole 1: the close-out hid its buttons on a visit added on another
// phone, but the commands under them still closed it, so today's Clinic queue (or an agent, or any other
// screen) could close the desk's visit on the combining phone and the two closes could differ again.
// done_when 1 (commands part): ospeli_slots_cancel and ospeli_slots_step on that visit from that phone are
// refused in plain words, and nothing changes; this phone's own visits still step and close as before.
// Not refused (a lead's choice, named in the build log): Arrived, Call in and Finished on such a visit,
// because tests/unit/week-combine-426.test.mjs pins that the lead's phone can tap a combined visit on.
// Made-up site (the own set-up defaults), patient codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';

const FRI = '2026-11-13';
const at = (hhmm) => Date.parse(`${FRI}T${hhmm}:00.000Z`);
const lead = { type: 'human', role: 'outpatient-manager' };

async function phone(start) {
  const clock = { t: start };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(clock.t) });
  const as = (role) => (n, input = {}) => runCommand(core, n, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { offsetMinutes: 0, run: as('outpatient-manager') });
  const sessionId = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  return { core, clock, as, sessionId };
}
const idOf = (r) => r.appointmentId ?? r.appointment?.id ?? r.id;

test('#456 r11: a visit that came in another phone\'s weekly file is not stepped or closed here; this phone\'s own still is', async () => {
  // Desk A: a walk-in at 15:30, still waiting, then its weekly file.
  const desk = await phone(at('07:00'));
  desk.clock.t = at('15:30');
  const added = await desk.as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId: desk.sessionId });
  const deskVisit = idOf(added);
  assert.ok(deskVisit, 'the desk\'s walk-in has an id');
  desk.clock.t = at('16:10');
  const file = JSON.stringify((await weekFileFrom(desk.core, lead)).file);

  // The lead's combining phone: one walk-in of its own, then the desk's file at 16:20.
  const C = await phone(at('07:00'));
  C.clock.t = at('16:00');
  const own = idOf(await C.as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId: C.sessionId }));
  C.clock.t = at('16:20');
  const r = await addWeekFile(C.core, file, lead);
  assert.ok(!r.error, `the desk's file is added (${r.error || ''})`);

  const queue = await C.as('clinic-receptionist')('ospeli_clinics_queue', { sessionId: C.sessionId });
  const rows = queue.patients ?? queue.queue ?? queue.appointments ?? [];
  const away = rows.filter((p) => p.elsewhere === true);
  assert.equal(away.length, 1, 'the queue marks the desk\'s visit as added on another phone');
  assert.equal(rows.filter((p) => p.elsewhere === false).length, 1, 'and this phone\'s own visit as its own');
  const farId = away[0].appointmentId;
  assert.notEqual(farId, own);

  const before = (await C.core.events({})).length;
  const tries = [
    ['clinic-receptionist', 'ospeli_slots_cancel', { appointmentId: farId, by: 'patient', reason: 'Left before being seen' }],
    ['clinic-receptionist', 'ospeli_slots_step', { appointmentId: farId, step: 'seen-no-times' }],
    ['outpatient-manager', 'ospeli_slots_step', { appointmentId: farId, step: 'seen-no-times' }],
  ];
  for (const [role, name, input] of tries) {
    let err = null;
    try { await C.as(role)(name, input); } catch (e) { err = e; }
    assert.ok(err, `${name} ${input.step || input.reason} on the desk's visit is refused`);
    assert.equal(err.code, 'conflict');
    assert.match(err.message, /added on another phone/);
    assert.match(err.message, /ask that desk/);
    assert.match(err.message, /locked export/);
  }
  assert.equal((await C.core.events({})).length, before, 'nothing was written');
  const still = ((await C.as('clinic-receptionist')('ospeli_clinics_queue', { sessionId: C.sessionId })).patients ?? []).find((p) => p.appointmentId === farId);
  assert.equal(still?.state, 'arrived', 'the desk\'s visit is unchanged');

  // This phone's own visit: unchanged behaviour.
  const done = await C.as('clinic-receptionist')('ospeli_slots_cancel', { appointmentId: own, by: 'patient', reason: 'Left before being seen' });
  assert.equal(done.status, 'done');
  assert.equal(done.state, 'cancelled');

  // The desk's own phone still closes its own visit, and its next file is added on the lead's phone.
  desk.clock.t = at('16:40');
  const closed = await desk.as('clinic-receptionist')('ospeli_slots_cancel', { appointmentId: deskVisit, by: 'patient', reason: 'Left before being seen' });
  assert.equal(closed.status, 'done');
  C.clock.t = at('16:45');
  const r2 = await addWeekFile(C.core, JSON.stringify((await weekFileFrom(desk.core, lead)).file), lead);
  assert.ok(!r2.error, `the desk's second file is added (${r2.error || ''})`);
  const after = ((await C.as('clinic-receptionist')('ospeli_clinics_queue', { sessionId: C.sessionId })).patients ?? []).find((p) => p.appointmentId === farId);
  assert.equal(after?.state, 'cancelled', 'the desk\'s close arrives with its file, and only that close');
});
