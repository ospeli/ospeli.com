// Demand beside the map (ospeli/ospeli#481 item 4): while a clinic is still running, the pace is
// arrivals over the time it has run so far, not over its planned length. At 11:32 in an 08:30 to
// 12:30 clinic, 6 arrivals are over 3 h 2 min (about 2 an hour), not over 4 h (1.5 an hour).
// Synthetic clinic and arrival times only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paceOf, minutesSoFar, PACE_MIN_SO_FAR, NOT_ENOUGH } from '../../web/app/modules/result-pace.js';

const T = (hhmm) => Date.parse(`2026-12-08T${hhmm}:00Z`);
const iso = (hhmm) => new Date(T(hhmm)).toISOString();
const CLINIC = { id: 'ses-1', minutes: 240, startsAt: iso('08:30'), arrivals: ['08:31', '08:50', '09:20', '10:05', '10:40', '11:15'].map(iso) };

test('done_when (#481 item 4): at 11:32 in an 08:30 to 12:30 clinic, 6 arrivals are over the 3 h 2 min so far', () => {
  const p = paceOf({ sessions: [CLINIC], now: T('11:32') });
  assert.equal(p.enough, true);
  assert.equal(p.openMinutes, 182);
  assert.equal(p.running, true);
  assert.equal(p.perHour, 2);
  assert.match(p.line, /^6 patients arrived over 3 h 2 min of clinic so far: about 2 an hour, one every /);
  assert.doesNotMatch(p.line, /1\.5 an hour|over 4 h/);
});

test('once the clinic has ended, its planned length is used and "so far" is not said', () => {
  const p = paceOf({ sessions: [CLINIC], now: T('13:00') });
  assert.equal(p.openMinutes, 240);
  assert.equal(p.running, false);
  assert.equal(p.line.includes('so far'), false);
  assert.match(p.line, /^6 patients arrived over 4 h of clinic: about 1\.5 an hour/);
});

test('without a time given (the pure reads), the planned minutes are used as before', () => {
  assert.equal(paceOf({ sessions: [CLINIC] }).openMinutes, 240);
  assert.equal(minutesSoFar(CLINIC), 240);
});

test('a clinic just started sets no pace yet, and says why, never a number', () => {
  const early = { ...CLINIC, arrivals: ['08:20', '08:25', '08:31', '08:35'].map(iso) };
  const p = paceOf({ sessions: [early], now: T('08:40') });
  assert.equal(p.enough, false);
  assert.equal(p.perHour, null);
  assert.ok(p.line.startsWith(`${NOT_ENOUGH} yet: the clinic has run 10 min so far (at least ${PACE_MIN_SO_FAR} min are needed).`), p.line);
  assert.doesNotMatch(p.line, /an hour|every \d/);
});

test('the time so far is never shorter than the latest "Arrived" tap, nor longer than planned', () => {
  // A phone whose clock is behind the tap: the tap's time counts.
  assert.equal(minutesSoFar(CLINIC, T('11:00')), 165);
  assert.equal(minutesSoFar(CLINIC, T('15:00')), 240);
  assert.equal(minutesSoFar({ minutes: 120, startsAt: 'not a time', arrivals: [] }, T('11:00')), 120);
});

test('two sessions, one ended and one running: the ended one counts whole, the running one so far', () => {
  const ended = { id: 'ses-0', minutes: 120, startsAt: '2026-12-07T08:30:00Z', arrivals: ['2026-12-07T09:00:00Z', '2026-12-07T09:30:00Z'] };
  const p = paceOf({ sessions: [ended, CLINIC], now: T('11:32') });
  assert.equal(p.openMinutes, 120 + 182);
  assert.equal(p.arrivals, 8);
  assert.match(p.line, / so far: /);
});
