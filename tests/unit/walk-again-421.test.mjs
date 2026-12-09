// Walk again inside the pilot (ospeli/ospeli#421). The pilot plan raises the action in week 2 and
// walks again in week 4 of four. The form's dates are an offer a person can change: walk again in
// 14 days or by the pilot's last day, whichever is earlier, and due before the walk-again date. The
// pilot's four weeks run from the first walk on the map. Pure dates; synthetic only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionDates, PILOT_DAYS, AGAIN_DAYS, DUE_DAYS, pilotWords } from '../../web/app/modules/result-action.js';

const plus = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const FIRST = '2026-11-10'; // day 1 of a 28-day pilot: its last day is 7 Dec 2026

test('the settings: a 28-day pilot, walk again within 14 days, due before that', () => {
  assert.equal(PILOT_DAYS, 28);
  assert.equal(AGAIN_DAYS, 14);
  assert.ok(DUE_DAYS < AGAIN_DAYS);
});

test('day 10 of a 28-day pilot: walk again on or before the pilot\'s last day and within 14 days; due before it', () => {
  const today = plus(FIRST, 9); // day 10
  const d = actionDates({ today, firstWalk: FIRST });
  assert.equal(d.pilotEnd, '2026-12-07', 'day 28');
  assert.ok(d.again <= d.pilotEnd, `walk again ${d.again} is on or before the pilot's last day`);
  assert.ok(d.again <= plus(today, 14), `walk again ${d.again} is within 14 days`);
  assert.equal(d.again, plus(today, 14), 'the earlier of the two: 14 days, in week 4');
  assert.ok(d.due < d.again, `due ${d.due} is before walk again ${d.again}`);
  assert.ok(d.due >= today, 'never in the past');
  assert.equal(d.afterPilot, false);
});

test('every day of the pilot: the offer stays inside it while there is a day left', () => {
  for (let day = 1; day <= 27; day++) {
    const today = plus(FIRST, day - 1);
    const d = actionDates({ today, firstWalk: FIRST });
    assert.ok(d.again <= d.pilotEnd && d.again <= plus(today, 14) && d.again > today, `day ${day}: ${d.again}`);
    assert.ok(d.due < d.again && d.due >= today, `day ${day}: due ${d.due} before ${d.again}`);
    assert.equal(d.afterPilot, false, `day ${day}`);
  }
  // Day 20: the pilot ends first, 8 days on.
  assert.deepEqual(actionDates({ today: plus(FIRST, 19), firstWalk: FIRST }), { due: '2026-12-06', again: '2026-12-07', pilotEnd: '2026-12-07', afterPilot: false });
});

test('on the last day or after the pilot, 14 days on, and the offer says it is after the pilot', () => {
  for (const day of [28, 35]) {
    const today = plus(FIRST, day - 1);
    const d = actionDates({ today, firstWalk: FIRST });
    assert.equal(d.again, plus(today, AGAIN_DAYS), `day ${day}`);
    assert.equal(d.due, plus(today, DUE_DAYS));
    assert.equal(d.afterPilot, true);
  }
});

test('with no walk date there is no pilot to keep inside: 14 days and 7 days', () => {
  assert.deepEqual(actionDates({ today: '2026-11-17', firstWalk: null }), { due: '2026-11-24', again: '2026-12-01', pilotEnd: null, afterPilot: false });
});

test('the plain words, only when the walk-again date is after the pilot ends', () => {
  assert.equal(pilotWords({ again: '2026-12-07', pilotEnd: '2026-12-07', firstWalk: FIRST }), '');
  assert.equal(pilotWords({ again: '2026-12-08', pilotEnd: null, firstWalk: null }), '');
  assert.equal(pilotWords({ again: '', pilotEnd: '2026-12-07', firstWalk: FIRST }), '');
  const w = pilotWords({ again: '2026-12-15', pilotEnd: '2026-12-07', firstWalk: FIRST });
  // Dates in the device's own words (the page test pins en-GB: "15 Dec 2026").
  const dw = (ymd) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  assert.equal(w, `${dw('2026-12-15')} is after the pilot ends on ${dw('2026-12-07')} (four weeks from the first walk on this map, ${dw('2026-11-10')}). The walk again and "Did it work?" would come after the pilot. You can pick an earlier date.`);
});
