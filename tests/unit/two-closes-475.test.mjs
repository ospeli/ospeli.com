// ospeli/ospeli#475 (military re-review r13, 11 Dec 2026): a found desk phone and its restored
// replacement can both close the same visit, differently. The weekly combine kept the earlier close
// ("Left before being seen") and said only "1 new clinic tap", so nobody knew the found phone had said
// "Seen, no times".
// done_when: desk A (walk-in left open, locked export saved), replacement R restored from that export
// closes it Left before being seen, A later closes it Seen, no times and saves a weekly file. Adding the
// files on a third phone in either order gives one stated outcome AND a line that names the visit closed
// two ways. The counted outcome is unchanged (the earliest close, as before).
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
const at = (day, hhmm) => Date.parse(`${day}T${hhmm}:00.000Z`);
const TUE = '2027-01-05'; const WED = '2027-01-06'; const FRI = '2027-01-08';
const lead = { type: 'human', role: 'outpatient-manager' };
const LINE = /Patient P\d+ was closed on two phones: kept Left before being seen \(Tue 5 Jan, 08:05\); the other phone said Seen, no times \(Wed 6 Jan, 08:00\)\. Only the kept close is counted\./;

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

async function story() {
  // Mon: desk A adds a walk-in at 15:00 and leaves it open; 16:30 weekly file and a locked-export backup.
  const A = await phone(at(MON, '07:00'));
  const sessionId = (await A.as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  A.clock.t = at(MON, '15:00');
  const visit = idOf(await A.as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId }));
  A.clock.t = at(MON, '16:30');
  const monFile = await fileOf(A);
  await A.core.recordExport('outpatient-manager');
  const backup = JSON.parse(JSON.stringify(await A.core.exportData()));

  // Tue: replacement R, restored from A's backup, closes the visit "Left before being seen" at 08:05.
  const R = await open(at(TUE, '08:00'));
  await R.core.importData(backup, 'outpatient-manager');
  R.clock.t = at(TUE, '08:05');
  const left = await R.as('clinic-receptionist')('ospeli_slots_cancel', { appointmentId: visit, by: 'patient', reason: 'Left before being seen', expectedState: 'arrived' });
  assert.equal(left.status, 'done', 'the replacement closes the restored visit');
  R.clock.t = at(TUE, '16:30');
  const rFile = await fileOf(R);

  // Wed: A is found; its owner closes the same visit "Seen, no times" at 08:00 and saves a weekly file.
  A.clock.t = at(WED, '08:00');
  const seen = await A.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: visit, step: 'seen-no-times' });
  assert.equal(seen.status, 'done', 'the found phone closes it too (the setting this test guards)');
  A.clock.t = at(WED, '08:10');
  const wedFile = await fileOf(A);
  return { A, monFile, rFile, wedFile };
}

const monDay = async (p) => (await p.as('outpatient-manager')('ospeli_clinics_day_summary', { date: MON })).clinics.find((c) => c.placeId === 'dept-own-1-consulting' && c.service === 'general-medicine');

for (const order of [['monFile', 'rFile', 'wedFile'], ['wedFile', 'rFile', 'monFile']]) {
  test(`#475 done_when: a third phone adding ${order.join(', ')} keeps one close and names the visit closed two ways`, async () => {
    const files = await story();
    const C = await phone(at(FRI, '07:00'));
    C.clock.t = at(FRI, '16:30');
    const said = [];
    for (const k of order) {
      const r = await addWeekFile(C.core, files[k], lead);
      assert.ok(r.ok, `${k} is added (${r.words})`);
      said.push(r.words);
    }
    const lines = said.filter((w) => LINE.test(w));
    assert.equal(lines.length, 1, `exactly one add names the visit closed two ways:\n${said.join('\n')}`);
    assert.ok(said.slice(0, said.findIndex((w) => LINE.test(w))).every((w) => !/two phones/.test(w)), 'no earlier add says it');

    // One stated outcome: the earliest close is kept and counted, the same in either order.
    const day = await monDay(C);
    assert.equal(day.leftBeforeSeen, 1, 'the visit is counted once, as left before being seen');
    assert.equal(day.twoCloses?.length, 1, 'Clinic day names the visit closed two ways');
    assert.deepEqual({ kept: day.twoCloses[0].kept, other: day.twoCloses[0].other, keptDate: day.twoCloses[0].keptDate, keptClock: day.twoCloses[0].keptClock, otherDate: day.twoCloses[0].otherDate, otherClock: day.twoCloses[0].otherClock },
      { kept: 'Left before being seen', other: 'Seen, no times', keptDate: TUE, keptClock: '08:05', otherDate: WED, otherClock: '08:00' });
  });
}

test('#475: a visit closed one way only says nothing (the found phone alone, a third phone with one file, adding a file twice)', async () => {
  const files = await story();
  assert.deepEqual((await monDay(files.A)).twoCloses, [], 'the found phone alone holds one close');
  const C = await phone(at(FRI, '07:00'));
  C.clock.t = at(FRI, '16:30');
  for (const k of ['monFile', 'wedFile', 'wedFile']) {
    const r = await addWeekFile(C.core, files[k], lead);
    assert.ok(r.ok);
    assert.doesNotMatch(r.words, /two phones/, `${k}: ${r.words}`);
  }
  assert.deepEqual((await monDay(C)).twoCloses, []);
});
