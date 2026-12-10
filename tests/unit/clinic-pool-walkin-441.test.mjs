// ospeli/ospeli#441 (pilot blocker, phones on their own): two desk phones set up the same way each add a
// walk-in at the same clinic on the same day. Each phone numbers its own patients from P1, and a walk-in
// has no slot time, so the visit read "clinic, code, slot, order" was the same on both phones and the
// combine took the second walk-in as "already here": two people arrived, one was counted.
// A walk-in is added by a tap at the desk, never booked ahead on two phones, so it is one visit across
// phones only when it is the same tap (its pooled id). Synthetic phones on clocks moved by hand; patient
// codes only; made-up site names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { deriveCodes } from '../../web/app/core/codes.js';
import { clinicFileFrom, addClinicFile } from '../../web/app/core/clinic-pool.js';

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;

async function phone(start = '07:00') {
  let t = Date.parse(T(start));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  const session = async () => (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const walkIn = async (hhmm) => { at(hhmm); return as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId: await session() }); };
  const callIn = (appointmentId, hhmm) => { at(hhmm); return as('clinic-receptionist')('ospeli_slots_step', { appointmentId, step: 'called' }); };
  const save = async () => JSON.stringify((await clinicFileFrom(core, { type: 'human', role: 'outpatient-manager' })).file);
  const add = (text) => addClinicFile(core, text, { type: 'human', role: 'outpatient-manager' });
  const measures = async () => clinicMeasures(await core.events(), { from: T('00:00'), to: '2026-11-11T00:00:00.000Z', entities: await core.listEntities() });
  return { core, walkIn, callIn, save, add, measures };
}

test('#441: two desk phones each add walk-in P1 at the same clinic on the same day; combined on a third phone, 2 patients, both waits in the median, each from its own Arrived tap; the same files again add nothing', async () => {
  const A = await phone(); const A2 = await phone();
  const a = await A.walkIn('09:00'); await A.callIn(a.appointmentId, '09:20'); // waits 20 min
  const b = await A2.walkIn('09:12'); await A2.callIn(b.appointmentId, '09:52'); // waits 40 min
  assert.equal(a.code, b.code, 'each phone numbers its own patients from P1');
  assert.equal(a.slotTime, null); assert.equal(b.slotTime, null);
  const M = await phone('14:00');
  const fa = await A.save(); const fb = await A2.save();
  const ra = await M.add(fa); const rb = await M.add(fb);
  assert.equal(ra.ok, true, ra.words); assert.equal(rb.ok, true, rb.words);
  assert.equal(rb.already, 0, `the second phone's walk-in is a new patient, not "already here": ${rb.words}`);
  const apts = new Set((await M.core.events({ type: 'appointment.booked' })).map((e) => e.subject));
  assert.equal(apts.size, 2, 'two walk-ins, two visits');
  const m = await M.measures();
  assert.equal(m.both.seen, 2, 'both waits are in the median');
  assert.equal(m.both.waitToBeSeenMedianSec, 30 * 60, 'waits 20 and 40 min, each from its own Arrived tap: median 30 min');
  // The same number opened on two phones for two walk-ins: maybe two people, so the list says to check (core/codes.js).
  assert.deepEqual([...deriveCodes(await M.core.events()).codes.values()].map((c) => c.clash), [true]);
  // Either order, and the same files again, add nothing more.
  for (const f of [fa, fb]) assert.equal((await M.add(f)).added, 0);
  const M2 = await phone('14:00');
  for (const f of [fb, fa, fb, fa]) assert.equal((await M2.add(f)).ok, true);
  assert.deepEqual([(await M2.measures()).both.seen, (await M2.measures()).both.waitToBeSeenMedianSec], [2, 30 * 60]);
  // A's phone takes A2's file: its own walk-in stays one, A2's is added once.
  assert.equal((await A.add(fb)).ok, true);
  assert.equal((await A.measures()).both.seen, 2);
  assert.equal((await A.add(await M.save())).added, 0, 'a combined file holding both walk-ins adds nothing to a phone that has both');
});
