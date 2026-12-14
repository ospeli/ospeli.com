// ospeli/ospeli#490 item 3: the desk can say an Arrived tap was late ("Arrived a while ago?" 5, 10 or
// 15 min). A person sets it, never an agent; it is stored beside the tap (the tap time is kept), the
// wait uses the earlier time, and the measures count how many waits were corrected.
// Synthetic phone on a clock moved by hand; codes only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicMeasures, arrivedEarlierWords } from '../../web/app/core/clinic-measures.js';

const DAY = '2026-11-10';
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;

async function clinic() {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const desk = as('clinic-receptionist');
  const sid = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  return { core, desk, sid, at: (hhmm) => { t = Date.parse(T(hhmm)); } };
}
const measures = async (core) => clinicMeasures(await core.events(), { from: T('00:00'), to: '2026-11-11T00:00:00.000Z', entities: await core.listEntities() });

test('#490 item 3: an Arrived tap marked "10 min ago" lengthens that wait by 10 min and is counted as corrected', async () => {
  const { core, desk, sid, at } = await clinic();
  at('09:00'); const a = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
  at('09:01'); const b = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
  at('09:02'); await desk('ospeli_slots_arrived_earlier', { appointmentId: a, minutes: 10 });
  at('09:20'); await desk('ospeli_slots_step', { appointmentId: a, step: 'called' });
  at('09:31'); await desk('ospeli_slots_step', { appointmentId: b, step: 'called' });
  const m = await measures(core);
  assert.equal(m.both.seen, 2);
  assert.equal(m.both.arrivedEarlier, 1);
  // a: tapped 09:00, said 10 min earlier (08:50), called 09:20 = 30 min; b: 30 min. Median 30.
  assert.equal(m.both.waitToBeSeenMedianSec, 30 * 60);
  assert.equal(arrivedEarlierWords(1, 2), '1 of 2 arrivals was said by the desk to be earlier than the tap.');
  const q = await desk('ospeli_clinics_queue', {});
  const row = q.patients.find((p) => p.appointmentId === a);
  assert.equal(row.arrivedEarlierMin, 10);
  // The tap time is kept in the record beside the earlier time.
  const ev = (await core.events()).find((e) => e.type === 'appointment.arrived-earlier');
  assert.deepEqual(ev.data, { minutes: 10 });
  assert.equal(ev.actorRole, 'clinic-receptionist');
});

test('#490 item 3: only 5, 10 or 15 min, only while waiting, once, and never by an agent', async () => {
  const { core, desk, sid, at } = await clinic();
  at('09:00'); const a = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
  await assert.rejects(desk('ospeli_slots_arrived_earlier', { appointmentId: a, minutes: 7 }), CommandError);
  await assert.rejects(runCommand(core, 'ospeli_slots_arrived_earlier', { appointmentId: a, minutes: 5 }, { type: 'agent', agent: 'x', role: 'clinic-receptionist' }), CommandError);
  await desk('ospeli_slots_arrived_earlier', { appointmentId: a, minutes: 5 });
  // The same again writes nothing; another figure is refused.
  const n = (await core.events()).length;
  await desk('ospeli_slots_arrived_earlier', { appointmentId: a, minutes: 5 });
  assert.equal((await core.events()).length, n);
  await assert.rejects(desk('ospeli_slots_arrived_earlier', { appointmentId: a, minutes: 15 }), (e) => e.code === 'conflict');
  at('09:10'); await desk('ospeli_slots_step', { appointmentId: a, step: 'called' });
  at('09:00'); const b = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
  at('09:05'); await desk('ospeli_slots_step', { appointmentId: b, step: 'called' });
  await assert.rejects(desk('ospeli_slots_arrived_earlier', { appointmentId: b, minutes: 5 }), (e) => e.code === 'conflict', 'not after Call in');
});
