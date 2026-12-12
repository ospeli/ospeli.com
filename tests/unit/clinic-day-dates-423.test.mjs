// ospeli/ospeli#423 r5 (lean re-review, 9 Dec): on Fri 29 Jan of a Monday-to-Friday own set-up, the
// monthly report's Part 5 offered Due Sat 30 Jan and Walk again Sun 31 Jan (the pilot's last day).
// done_when: on Fri 29 Jan of a Mon–Fri set-up both default dates are clinic days and walk again is
// at least 7 days after today. One rule for both forms (core/actions.js actionDates, #421): with the
// site's open days known, the offer falls on open days; with none known (the examples) it is unchanged.
// Synthetic dates only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionDates, DUE_DAYS, AGAIN_DAYS, PILOT_DAYS } from '../../web/app/core/actions.js';
import { actionDates as formDates } from '../../web/app/modules/result-action.js';
import { openDaysOf } from '../../web/app/core/backup-age.js';

const plus = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const weekday = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay() || 7;
const MON_FRI = [1, 2, 3, 4, 5];
const FIRST = '2027-01-04'; // Monday: the first walk, so the pilot's 28th day is Sun 31 Jan

test('the review\'s day: Fri 29 Jan, Mon–Fri, pilot from Mon 4 Jan: both dates are clinic days, walk again 7+ days on', () => {
  const today = '2027-01-29';
  assert.equal(weekday(today), 5);
  const d = actionDates({ today, firstWalk: FIRST, openDays: MON_FRI });
  assert.equal(d.pilotEnd, '2027-01-31');
  assert.ok(MON_FRI.includes(weekday(d.due)), `due ${d.due} is a clinic day`);
  assert.ok(MON_FRI.includes(weekday(d.again)), `walk again ${d.again} is a clinic day`);
  assert.ok(d.again >= plus(today, 7), `walk again ${d.again} is at least 7 days after ${today}`);
  assert.deepEqual(d, { due: '2027-02-05', again: '2027-02-12', pilotEnd: '2027-01-31', afterPilot: true });
  // The walk's form offers the same (one rule).
  assert.deepEqual(formDates({ today, firstWalk: FIRST, openDays: MON_FRI }), d);
  // Before this change the same day offered a Saturday and a Sunday.
  assert.deepEqual(actionDates({ today, firstWalk: FIRST }), { due: '2027-01-30', again: '2027-01-31', pilotEnd: '2027-01-31', afterPilot: false });
});

test('every day of a Mon–Fri pilot and the week after: clinic days, due before walk again, never in the past', () => {
  for (let i = 0; i < 35; i++) {
    const today = plus(FIRST, i);
    const d = actionDates({ today, firstWalk: FIRST, openDays: MON_FRI });
    assert.ok(MON_FRI.includes(weekday(d.due)) && MON_FRI.includes(weekday(d.again)), `${today}: ${d.due} / ${d.again}`);
    assert.ok(d.due >= today && d.due < d.again, `${today}: due ${d.due} before ${d.again}`);
    assert.ok(d.again > today && d.again <= plus(today, AGAIN_DAYS), `${today}: walk again ${d.again} within ${AGAIN_DAYS} days`);
    assert.ok(d.due <= plus(today, DUE_DAYS), `${today}: due within ${DUE_DAYS} days`);
    // Inside the pilot when its last clinic day is a week or more away; otherwise said to be after it.
    if (!d.afterPilot) assert.ok(d.again <= d.pilotEnd, `${today}`);
    else assert.ok(d.again > d.pilotEnd, `${today}`);
  }
  // Day 10 (Wed 13 Jan): 14 days on is Wed 27 Jan, inside the pilot; due Wed 20 Jan.
  assert.deepEqual(actionDates({ today: '2027-01-13', firstWalk: FIRST, openDays: MON_FRI }), { due: '2027-01-20', again: '2027-01-27', pilotEnd: '2027-01-31', afterPilot: false });
  // Fri 22 Jan: the pilot's last clinic day (Fri 29 Jan) is exactly 7 days on, so the walk again is kept inside it.
  assert.deepEqual(actionDates({ today: '2027-01-22', firstWalk: FIRST, openDays: MON_FRI }), { due: '2027-01-28', again: '2027-01-29', pilotEnd: '2027-01-31', afterPilot: false });
});

test('a site open Mon, Wed and Thu only, and no pilot: the last open day within each window', () => {
  const open = [1, 3, 4];
  // Tue 2 Feb 2027: 7 days on is Tue 9 Feb (closed) → Mon 8 Feb; 14 days on is Tue 16 Feb → Mon 15 Feb.
  assert.deepEqual(actionDates({ today: '2027-02-02', firstWalk: null, openDays: open }), { due: '2027-02-08', again: '2027-02-15', pilotEnd: null, afterPilot: false });
});

test('no open days known (the examples), all seven, or nonsense: the #421 rule exactly as before', () => {
  for (let i = 0; i < 35; i++) {
    const today = plus(FIRST, i);
    const before = actionDates({ today, firstWalk: FIRST });
    for (const openDays of [null, [], [1, 2, 3, 4, 5, 6, 7], ['Mon'], [0, 8]]) {
      assert.deepEqual(actionDates({ today, firstWalk: FIRST, openDays }), before, `${today} ${JSON.stringify(openDays)}`);
    }
  }
  assert.equal(PILOT_DAYS, 28);
});

test('the open days are read from the sites of an own set-up (the same reader as the backup line)', () => {
  assert.deepEqual(openDaysOf([{ type: 'site', openDays: [1, 2, 3, 4, 5] }, { type: 'site', openDays: [1, 2, 3, 4, 5] }]).sort(), MON_FRI);
  assert.equal(openDaysOf([{ type: 'site' }]), null);
});
