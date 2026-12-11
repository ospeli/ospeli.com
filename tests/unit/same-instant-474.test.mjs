// ospeli/ospeli#474 (lean re-review r12): two desk phones set up the same way each add walk-in P1 at the
// same instant, one at Main site and one at Second site. Each phone numbers its own records from
// apt-00001, and `appointment.arrived` carries no data, so the two Arrived taps made the same pooled id:
// the combining phone said "already here" for the second phone's Arrived (and its Left), with no word, and
// Second site lost a patient. A tap is the same tap only when it names the same visit here: a pooled id
// that matches a tap on another visit is a different tap. Synthetic phones on clocks moved by hand;
// patient codes only; made-up site names (the own setup's defaults).
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';
import { clinicFileFrom, addClinicFile } from '../../web/app/core/clinic-pool.js';

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const lead = { type: 'human', role: 'outpatient-manager' };

async function phone(start = '07:00') {
  let t = Date.parse(T(start));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  const desk = as('clinic-receptionist');
  // The first clinic held today at this site's consulting rooms.
  const session = async (placeId) => {
    const c = (await desk('ospeli_clinics_queue', {})).clinics.find((x) => x.placeId === placeId);
    assert.ok(c, `a clinic today at ${placeId}`);
    return c.sessionId;
  };
  const walkIn = async (placeId, hhmm) => { const sessionId = await session(placeId); at(hhmm); return desk('ospeli_clinics_add_here', { sessionId }); };
  const callIn = (appointmentId, hhmm) => { at(hhmm); return desk('ospeli_slots_step', { appointmentId, step: 'called' }); };
  const left = (appointmentId, hhmm) => { at(hhmm); return desk('ospeli_slots_cancel', { appointmentId, by: 'patient', reason: 'Left before being seen', expectedState: 'arrived' }); };
  const week = async () => JSON.stringify((await weekFileFrom(core, lead)).file);
  const taps = async () => JSON.stringify((await clinicFileFrom(core, lead)).file);
  const measures = async () => clinicMeasures(await core.events(), { from: T('00:00'), to: '2026-11-11T00:00:00.000Z', entities: await core.listEntities() });
  return { core, at, walkIn, callIn, left, week, taps, measures, addWeek: (x) => addWeekFile(core, x, lead), addTaps: (x) => addClinicFile(core, x, lead) };
}

const site = (m, id) => m.bySite[id] || { seen: 0, leftUnseen: 0 };

async function twoDesks() {
  const A = await phone(); const B = await phone();
  const a = await A.walkIn('dept-own-1-consulting', '09:00');
  const b = await B.walkIn('dept-own-2-consulting', '09:00'); // the same millisecond, the other site
  assert.equal(a.code, b.code, 'each phone numbers its own patients from P1');
  assert.equal(a.appointmentId, b.appointmentId, 'and its own records from apt-00001');
  await A.callIn(a.appointmentId, '09:20');
  await B.left(b.appointmentId, '09:30');
  return { A, B };
}

test('#474 done_when: two desks add walk-in P1 in the same millisecond at two sites; a third phone combining both weekly files reads 0 already here, Main site 1 seen, Second site 1 left', async () => {
  const { A, B } = await twoDesks();
  const M = await phone('14:00');
  const ra = await M.addWeek(await A.week()); const rb = await M.addWeek(await B.week());
  assert.equal(ra.ok, true, ra.words); assert.equal(rb.ok, true, rb.words);
  assert.ok(rb.clinic?.events > 0, rb.words);
  assert.equal(rb.clinic.already, 0, `the second desk's taps are new here: ${rb.words}`);
  const m = await M.measures();
  assert.equal(site(m, 'site-own-1').seen, 1, 'Main site: 1 seen');
  assert.equal(site(m, 'site-own-1').leftUnseen, 0);
  assert.equal(site(m, 'site-own-2').leftUnseen, 1, 'Second site: 1 left before being seen');
  assert.equal(site(m, 'site-own-2').seen, 0);
  assert.equal(m.both.seen, 1); assert.equal(m.both.leftUnseen, 1);
  // P1 opened on two phones for two walk-ins: both openings are kept here (none dropped as "already here").
  assert.equal((await M.core.events({ type: 'code.opened' })).length, 2);
});

test('#474: the same files again, in either order, add nothing; each desk takes the other\'s file and reads both; a combined file adds nothing back', async () => {
  const { A, B } = await twoDesks();
  const fa = await A.week(); const fb = await B.week();
  const M = await phone('14:00');
  for (const f of [fb, fa]) assert.equal((await M.addWeek(f)).ok, true);
  for (const f of [fa, fb, fb, fa]) assert.equal((await M.addWeek(f)).clinic?.added ?? 0, 0, 'the same file twice adds nothing');
  const m = await M.measures();
  assert.deepEqual([site(m, 'site-own-1').seen, site(m, 'site-own-2').leftUnseen, m.both.seen, m.both.leftUnseen], [1, 1, 1, 1]);
  // Each desk takes the other's clinic taps: its own visit stays one, the other's is added once.
  assert.equal((await A.addTaps(await B.taps())).ok, true);
  assert.equal((await B.addTaps(await A.taps())).ok, true);
  for (const P of [A, B]) {
    const p = await P.measures();
    assert.deepEqual([p.both.seen, p.both.leftUnseen], [1, 1]);
  }
  // A file from a phone that holds both adds nothing to phones that hold both.
  const fm = await M.taps();
  for (const P of [A, B, M]) assert.equal((await P.addTaps(fm)).added, 0);
  assert.equal((await A.addTaps(await B.taps())).added, 0, 'B\'s file, now holding A\'s taps too, adds nothing back to A');
  for (const P of [A, B, M]) {
    const p = await P.measures();
    assert.deepEqual([p.both.seen, p.both.leftUnseen], [1, 1]);
  }
});
