// Follow-up to ospeli/ospeli#351 item 3 (P6's one rule, #329): the "N waited past the limit" count
// (core/clinic-measures.js longWaitCount, on Clinic day and in the monthly report) uses the same rule
// as the queue's "Check in with them" (clinics/logic.js checkInPrompt): a wait counts once the minutes
// the queue row shows reach the limit. So a patient prompted at a shown "30 min" is counted. Off still
// counts nothing. Synthetic: one fictional site, patient codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { longWaitCount } from '../../web/app/core/clinic-measures.js';
import { checkInPrompt, WAIT_LIMIT_SET } from '../../web/app/modules/clinics/logic.js';

const ENTITIES = [
  { id: 'site-a', type: 'site', name: 'Site A', utcOffsetMinutes: 0 },
  { id: 'room-a', type: 'department', name: 'Room A', parentId: 'site-a' },
];
const DAY = '2026-11-10';
const ARRIVED = Date.parse(`${DAY}T09:00:00.000Z`);
const SEC = 1e3;
const MIN = 60e3;
const RANGE = { from: `${DAY}T00:00:00.000Z`, to: '2026-11-11T00:00:00.000Z', entities: ENTITIES };

// One patient, arrived at `arrivedMs`; called at `calledMs` (or still waiting when null).
function log(arrivedMs, calledMs = null) {
  let n = 0;
  const e = (type, subject, at, data = {}) => ({ id: `e${++n}`, type, subject, at: new Date(at).toISOString(), actorRole: 'clinic-receptionist', data });
  return [
    e('session.planned', 'ses-00001', Date.parse(`${DAY}T07:00:00.000Z`), { sessionType: 'clinic', service: 'general-medicine', placeId: 'room-a', date: DAY, start: '09:00', minutes: 180, slotMinutes: 15, runByRole: 'clinic-nurse' }),
    e('appointment.booked', 'apt-00001', Date.parse(`${DAY}T07:30:00.000Z`), { sessionId: 'ses-00001', slotTime: '09:00', code: 'pc-00001', slotType: 'new' }),
    e('appointment.arrived', 'apt-00001', arrivedMs),
    ...(calledMs == null ? [] : [e('appointment.called', 'apt-00001', calledMs, null)]),
  ];
}
const prompted = (arrivedMs, atMs, limit = 30) => checkInPrompt({ state: 'arrived', arrivedMs, nowMs: atMs, limit, checks: [] }).due;

test('still waiting: counted exactly when the queue shows "Check in with them", at 29:29, 29:30, 29:31 and 30:00', () => {
  for (const [m, s, due] of [[29, 29, false], [29, 30, true], [29, 31, true], [30, 0, true]]) {
    const now = ARRIVED + m * MIN + s * SEC;
    assert.equal(prompted(ARRIVED, now), due, `${m}:${s}: the prompt (test set-up)`);
    const c = longWaitCount(log(ARRIVED), { ...RANGE, now: new Date(now).toISOString() });
    assert.equal(c.both.pastLimit, due ? 1 : 0, `${m}:${s} since arriving, still waiting: ${due ? 'counted, as the prompt shows' : 'not counted, no prompt'}`);
  }
});

test('called in: counted when the wait the row showed at the call had reached the limit', () => {
  for (const [m, s, due] of [[29, 29, false], [29, 30, true], [30, 0, true]]) {
    const called = ARRIVED + m * MIN + s * SEC;
    const c = longWaitCount(log(ARRIVED, called), { ...RANGE, now: `${DAY}T12:00:00.000Z` });
    assert.equal(c.both.pastLimit, due ? 1 : 0, `called at ${m}:${s} after arriving`);
  }
});

test('taps part-way through a second: whole seconds between the taps, as the row and the prompt read them', () => {
  const arrived = ARRIVED + 700; // 09:00:00.7
  const called = ARRIVED + 29 * MIN + 30 * SEC + 100; // 09:29:30.1: 1770 whole seconds, "30 min"
  assert.equal(prompted(arrived, called), true, 'the prompt showed (test set-up)');
  assert.equal(longWaitCount(log(arrived, called), { ...RANGE, now: `${DAY}T12:00:00.000Z` }).both.pastLimit, 1);
});

test('a limit changed during the wait: the row\'s minutes against the limit in force then', () => {
  // 20 min from 09:00 to 09:19:40, then 45 min. The row read "20 min" at 09:19:30, so the prompt showed
  // under the 20 min limit: counted, though only 19 min 30 s of clock time had passed.
  let n = 100;
  const set = (at, minutes) => ({ id: `e${++n}`, type: WAIT_LIMIT_SET, subject: 'site-a', at: new Date(at).toISOString(), actorRole: 'outpatient-manager', data: { minutes } });
  const events = [set(ARRIVED - MIN, 20), ...log(ARRIVED, ARRIVED + 25 * MIN), set(ARRIVED + 19 * MIN + 40 * SEC, 45)];
  assert.equal(longWaitCount(events, { ...RANGE, now: `${DAY}T12:00:00.000Z` }).both.pastLimit, 1);
});

test('Off still counts nothing', () => {
  const c = longWaitCount(log(ARRIVED), { ...RANGE, now: new Date(ARRIVED + 90 * MIN).toISOString(), limitStart: null });
  assert.equal(c.off, true);
  assert.deepEqual(c.both, { pastLimit: 0, spokenTo: 0 });
});
