// Audit (security and audit night): the long-wait count reads a log with taps added from another
// phone in the order they were added, not the order they happened, unlike clinicMeasures (#426).
// A nurse phone's Call in that sits before the desk phone's Arrived in the log is dropped by the
// slot replay, so a patient seen after 5 minutes is counted as still waiting and "past the limit".
// Synthetic: one fictional site, patient codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clinicMeasures, longWaitCount } from '../../web/app/core/clinic-measures.js';

const ENTITIES = [
  { id: 'site-a', type: 'site', name: 'Site A', utcOffsetMinutes: 0 },
  { id: 'room-a', type: 'department', name: 'Room A', parentId: 'site-a' },
];
const DAY = '2026-11-10';
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;

function pooledLog() {
  let n = 0;
  const e = (type, subject, at, data = {}) => ({ id: `e${++n}`, type, subject, at, actorRole: 'clinic-nurse', data });
  return [
    e('session.planned', 'ses-00001', T('07:00'), { sessionType: 'clinic', service: 'general-medicine', placeId: 'room-a', date: DAY, start: '09:00', minutes: 180, slotMinutes: 15, runByRole: 'clinic-nurse' }),
    e('appointment.booked', 'apt-00001', T('07:30'), { sessionId: 'ses-00001', slotTime: '09:00', code: 'pc-00001', slotType: 'new' }),
    // This phone (the nurse's) holds the Call in at 09:10 ...
    e('appointment.called', 'apt-00001', T('09:10'), null),
    // ... and the desk phone's Arrived at 09:05 was added later from its weekly file (pooled).
    e('appointment.arrived', 'apt-00001', T('09:05'), { pool: 'phone-desk' }),
  ];
}

test('a pooled log: clinicMeasures sees one patient seen after 5 min', () => {
  const m = clinicMeasures(pooledLog(), { from: `${DAY}T00:00:00.000Z`, to: '2026-11-11T00:00:00.000Z', entities: ENTITIES });
  assert.equal(m.both.seen, 1);
  assert.equal(m.both.waitToBeSeenMedianSec, 300);
});

test('a pooled log: longWaitCount must not count the same patient as waiting past the 30 min limit', () => {
  const c = longWaitCount(pooledLog(), { from: `${DAY}T00:00:00.000Z`, to: '2026-11-11T00:00:00.000Z', now: T('12:00'), entities: ENTITIES });
  assert.equal(c.off, false);
  assert.deepEqual(c.both, { pastLimit: 0, spokenTo: 0 }, 'seen after 5 minutes: not past a 30 minute limit');
});
