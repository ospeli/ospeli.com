// ospeli/ospeli#481 item 6 (Critic, 12 Dec 2026): #475 names two closes, not a close against an open
// visit. The replacement phone taps "Left before being seen" at 09:00; the found desk phone, still
// holding the visit open, taps "Call in" at 09:05. The combine said nothing and counted the patient as
// left; words came only after "Finished", which the receptionist has no button for.
// done_when (this part): a unit test combines "Left" on one phone with "Call in" on another and finds
// the visit named. The counted outcome is unchanged (the earliest close, as #475 keeps it).
// Made-up site (the own set-up defaults), patient codes only, clocks moved by hand. Synthetic data only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';

const MON = '2027-01-04';
const FRI = '2027-01-08';
const at = (day, hhmm) => Date.parse(`${day}T${hhmm}:00.000Z`);
const lead = { type: 'human', role: 'outpatient-manager' };
const LINE = /Patient P\d+ was closed on one phone as Left before being seen \(Mon 4 Jan, 09:00\) and called in on another \(Mon 4 Jan, 09:05\)\. Only the close is counted\. Ask the desk which is right\./;

async function open(start) {
  const clock = { t: start };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(clock.t) });
  const as = (role) => (n, input = {}) => runCommand(core, n, input, { type: 'human', role });
  return { core, clock, as };
}
async function phone(start) {
  const p = await open(start);
  await writeOwnSetup(p.core, ownDefaults(), { offsetMinutes: 0, run: p.as('outpatient-manager') });
  return p;
}
const fileOf = async (p) => JSON.stringify((await weekFileFrom(p.core, lead)).file);
const idOf = (r) => r.appointmentId ?? r.appointment?.id ?? r.id;
const desk = (p) => p.as('clinic-receptionist');

// Mon: desk A adds a walk-in at 08:30 and a backup is restored onto replacement R. R taps Left at 09:00;
// A (found, still holding the visit open) taps Call in at 09:05. Each saves its weekly file.
async function story({ finishOnA = false } = {}) {
  const A = await phone(at(MON, '07:00'));
  const sessionId = (await desk(A)('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  A.clock.t = at(MON, '08:30');
  const visit = idOf(await desk(A)('ospeli_clinics_add_here', { sessionId }));
  A.clock.t = at(MON, '08:40');
  await A.core.recordExport('outpatient-manager');
  const backup = JSON.parse(JSON.stringify(await A.core.exportData()));

  const R = await open(at(MON, '08:50'));
  await R.core.importData(backup, 'outpatient-manager');
  R.clock.t = at(MON, '09:00');
  const left = await desk(R)('ospeli_slots_cancel', { appointmentId: visit, by: 'patient', reason: 'Left before being seen', expectedState: 'arrived' });
  assert.equal(left.status, 'done', 'the replacement taps Left');
  R.clock.t = at(MON, '16:30');
  const rFile = await fileOf(R);

  A.clock.t = at(MON, '09:05');
  const called = await desk(A)('ospeli_slots_step', { appointmentId: visit, step: 'called' });
  assert.equal(called.status, 'done', 'the found phone taps Call in');
  if (finishOnA) { A.clock.t = at(MON, '09:20'); await desk(A)('ospeli_slots_step', { appointmentId: visit, step: 'finished' }); }
  A.clock.t = at(MON, '16:35');
  const aFile = await fileOf(A);
  return { rFile, aFile };
}

const monDay = async (p) => (await p.as('outpatient-manager')('ospeli_clinics_day_summary', { date: MON })).clinics.find((c) => c.placeId === 'dept-own-1-consulting' && c.service === 'general-medicine');

for (const order of [['rFile', 'aFile'], ['aFile', 'rFile']]) {
  test(`#481 item 6 done_when: a lead adding ${order.join(' then ')} finds the visit named (Left on one phone, Call in on another)`, async () => {
    const files = await story();
    const C = await phone(at(FRI, '07:00'));
    C.clock.t = at(FRI, '16:30');
    const said = [];
    for (const k of order) {
      const r = await addWeekFile(C.core, files[k], lead);
      assert.ok(r.ok, `${k} is added (${r.words})`);
      said.push(r.words);
    }
    assert.equal(said.filter((w) => LINE.test(w)).length, 1, `exactly one add names the visit:\n${said.join('\n')}`);
    assert.doesNotMatch(said[0], LINE, 'the first file alone holds one story: nothing to say yet');

    const day = await monDay(C);
    assert.equal(day.leftBeforeSeen, 1, 'the count is unchanged: the earliest close (Left) is kept');
    assert.equal(day.twoCloses?.length, 1, 'Clinic day names the visit');
    assert.deepEqual({ kept: day.twoCloses[0].kept, other: day.twoCloses[0].other, keptClock: day.twoCloses[0].keptClock, otherClock: day.twoCloses[0].otherClock },
      { kept: 'Left before being seen', other: 'Call in', keptClock: '09:00', otherClock: '09:05' });
  });
}

test('#481 item 6: when the found phone also taps Finished, the call-in is still the one named first', async () => {
  const files = await story({ finishOnA: true });
  const C = await phone(at(FRI, '07:00'));
  C.clock.t = at(FRI, '16:30');
  await addWeekFile(C.core, files.rFile, lead);
  const r = await addWeekFile(C.core, files.aFile, lead);
  assert.match(r.words, LINE, r.words);
  const day = await monDay(C);
  assert.equal(day.leftBeforeSeen, 1);
  assert.equal(day.twoCloses[0].other, 'Call in');
});

test('#481 item 6: an ordinary call-in on one phone says nothing (a desk calls in and finishes; the file added twice)', async () => {
  const A = await phone(at(MON, '07:00'));
  const sessionId = (await desk(A)('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  A.clock.t = at(MON, '08:30');
  const visit = idOf(await desk(A)('ospeli_clinics_add_here', { sessionId }));
  A.clock.t = at(MON, '09:05');
  await desk(A)('ospeli_slots_step', { appointmentId: visit, step: 'called' });
  A.clock.t = at(MON, '09:10');
  await desk(A)('ospeli_slots_cancel', { appointmentId: visit, by: 'patient', reason: 'Left before being seen', expectedState: 'called' }).catch(() => null);
  A.clock.t = at(MON, '16:30');
  const f = await fileOf(A);
  const C = await phone(at(FRI, '07:00'));
  C.clock.t = at(FRI, '16:30');
  for (let i = 0; i < 2; i++) assert.doesNotMatch((await addWeekFile(C.core, f, lead)).words, /called in on another|two phones/);
  assert.deepEqual((await monDay(C)).twoCloses, []);
  assert.deepEqual((await monDay(A)).twoCloses, []);
});
