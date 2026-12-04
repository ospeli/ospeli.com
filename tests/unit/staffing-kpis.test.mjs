// Staffing and rosters (module staffing, area C1): the four measures and the two guide rules
// recomputed from a hand-built event log, with every number checked by hand below. Counts of places
// by staff role, never a person. Synthetic data only (a fictional ward on the example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHIFT_TEAMS, deriveStaffing, gapLeft, gapState, fillRate, unfilledHours, coveredBeforeStart, timeToCover, byUnit,
  ruleGapsSoon, ruleNotCounted, guideOn, shiftWord, GUIDE_RULES,
} from '../../web/app/modules/staffing/logic.js';

const OFFSET = -240; // the example site's clock, UTC-4
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * 60e3).toISOString();
const ev = (type, subject, atIso, data = null, actorRole = 'ward-nurse') => ({ type, subject, actorRole, at: atIso, data });
const plan = (id, pat, date, start, end, roles) => {
  const s = at(date, start);
  const e = end <= start ? at(new Date(Date.parse(`${date}T00:00:00Z`) + 864e5).toISOString().slice(0, 10), end) : at(date, end);
  return ev('roster.planned', id, '2026-10-30T12:00:00.000Z', { patternId: pat, date, start, end, startAt: s, endAt: e, roles }, 'unit-manager');
};
const DAY_ROLES = [{ staffRole: 'registered-nurse', needed: 4 }, { staffRole: 'nursing-assistant', needed: 2 }];
const NIGHT_ROLES = [{ staffRole: 'registered-nurse', needed: 3 }, { staffRole: 'nursing-assistant', needed: 1 }];

// ---- the hand-built log: Ward A1, day 07:00-19:30 and night 19:00-07:30 (12.5 hours each) ----
// shift-00001 day Mon 2 Nov: recorded 4 RN + 2 NA own -> 6 of 6 filled.
// shift-00002 night Mon 2 Nov: gap-00004 (1 RN) raised 08:00, covered by extra hours 13:00 (5 h).
//   Recorded 2 RN own + 1 RN extra hours, 1 NA own (4 of 4); then -1 own "Left the shift early" and
//   +1 staff pool "Extra cover arranged": still 4 of 4.
// shift-00003 day Tue 3 Nov: gap-00001 (1 RN) raised Mon 10:00, covered by the staff pool Mon 16:00
//   (6 h, before the start); gap-00002 (1 NA) raised Mon 12:00, never covered (left to the count).
//   Recorded 3 RN own + 1 RN staff pool, 1 NA own -> 5 of 6; 1 NA place not covered for 12.5 h.
// shift-00004 night Tue 3 Nov: planned, never recorded (counted apart). gap-00003 (2 RN) raised and
//   closed "Raised in error" (left out of every measure).
// shift-00005 day Thu 5 Nov: gap-00005 (2 RN) raised Wed 09:00, 1 covered by agency Wed 10:00: 1 open.
// shift-00006 day Wed 4 Nov: planned, running at "now" (Wed 12:00) and not counted.
// A gap-covered after its shift was counted, and one for more than is left, are ignored.
function handLog() {
  return [
    ev('roster.pattern-set', 'spat-00001', '2026-10-30T12:00:00.000Z', { team: 'ward-nursing', placeId: 'ward-a1', start: '07:00', end: '19:30', weekdays: [1, 2, 3, 4, 5, 6, 7], roles: DAY_ROLES }, 'unit-manager'),
    ev('roster.pattern-set', 'spat-00002', '2026-10-30T12:00:00.000Z', { team: 'ward-nursing', placeId: 'ward-a1', start: '19:00', end: '07:30', weekdays: [1, 2, 3, 4, 5, 6, 7], roles: NIGHT_ROLES }, 'unit-manager'),
    plan('shift-00001', 'spat-00001', '2026-11-02', '07:00', '19:30', DAY_ROLES),
    plan('shift-00002', 'spat-00002', '2026-11-02', '19:00', '07:30', NIGHT_ROLES),
    plan('shift-00003', 'spat-00001', '2026-11-03', '07:00', '19:30', DAY_ROLES),
    plan('shift-00004', 'spat-00002', '2026-11-03', '19:00', '07:30', NIGHT_ROLES),
    plan('shift-00005', 'spat-00001', '2026-11-05', '07:00', '19:30', DAY_ROLES),
    plan('shift-00006', 'spat-00001', '2026-11-04', '07:00', '19:30', DAY_ROLES),
    ev('roster.recorded', 'shift-00001', at('2026-11-02', '07:10'), { roles: [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'nursing-assistant', own: 2 }] }),
    ev('staffing.gap-raised', 'gap-00004', at('2026-11-02', '08:00'), { shiftId: 'shift-00002', grade: 'registered-nurse', count: 1 }),
    ev('staffing.gap-raised', 'gap-00001', at('2026-11-02', '10:00'), { shiftId: 'shift-00003', grade: 'registered-nurse', count: 1 }, 'staffing-coordinator'),
    ev('staffing.gap-raised', 'gap-00002', at('2026-11-02', '12:00'), { shiftId: 'shift-00003', grade: 'nursing-assistant', count: 1 }),
    ev('staffing.gap-covered', 'gap-00004', at('2026-11-02', '13:00'), { cover: 'extraHours', count: 1 }, 'staffing-coordinator'),
    ev('staffing.gap-covered', 'gap-00001', at('2026-11-02', '16:00'), { cover: 'staffPool', count: 1 }, 'staffing-coordinator'),
    ev('staffing.gap-covered', 'gap-00001', at('2026-11-02', '16:30'), { cover: 'staffPool', count: 1 }, 'staffing-coordinator'), // more than is left: ignored
    ev('roster.recorded', 'shift-00002', at('2026-11-02', '19:05'), { roles: [{ staffRole: 'registered-nurse', own: 2, extraHours: 1 }, { staffRole: 'nursing-assistant', own: 1 }] }),
    ev('roster.late-change', 'shift-00002', at('2026-11-02', '23:00'), { staffRole: 'registered-nurse', cover: 'own', change: -1, reason: 'Left the shift early' }),
    ev('roster.late-change', 'shift-00002', at('2026-11-03', '00:30'), { staffRole: 'registered-nurse', cover: 'staffPool', change: 1, reason: 'Extra cover arranged' }),
    ev('roster.recorded', 'shift-00003', at('2026-11-03', '07:15'), { roles: [{ staffRole: 'registered-nurse', own: 3, staffPool: 1 }, { staffRole: 'nursing-assistant', own: 1 }] }),
    ev('staffing.gap-covered', 'gap-00002', at('2026-11-03', '09:00'), { cover: 'agency', count: 1 }), // after the count: ignored
    ev('staffing.gap-raised', 'gap-00003', at('2026-11-03', '09:00'), { shiftId: 'shift-00004', grade: 'registered-nurse', count: 2 }),
    ev('staffing.gap-closed', 'gap-00003', at('2026-11-03', '09:05'), { reason: 'Raised in error' }),
    ev('staffing.gap-raised', 'gap-00005', at('2026-11-04', '09:00'), { shiftId: 'shift-00005', grade: 'registered-nurse', count: 2 }),
    ev('staffing.gap-covered', 'gap-00005', at('2026-11-04', '10:00'), { cover: 'agency', count: 1 }, 'staffing-coordinator'),
  ];
}
const SINCE = at('2026-11-02', '00:00');
const UNTIL = at('2026-11-04', '00:00');
const NOW = at('2026-11-04', '12:00');

test('the pack declares two teams that roster by staff role, never people', () => {
  assert.deepEqual(SHIFT_TEAMS.map((t) => t.id), ['ward-nursing', 'ed-nursing']);
  for (const t of SHIFT_TEAMS) assert.ok(!JSON.stringify(t).match(/name|phone|email|employee/i), `${t.id}: no person-like key or word`);
});

test('gaps are derived from the log: open, covered, closed and overtaken by the count; bad events are ignored', () => {
  const st = deriveStaffing(handLog());
  assert.equal(st.shifts.size, 6);
  const g = (id) => st.gaps.get(id);
  assert.equal(gapLeft(g('gap-00001')), 0);
  assert.equal(g('gap-00001').covered, 1, 'the second cover, more than was left, is ignored');
  assert.equal(gapState(g('gap-00001'), st.shifts.get('shift-00003')), 'covered');
  assert.equal(gapState(g('gap-00002'), st.shifts.get('shift-00003')), 'counted', 'the shift was counted while it was open');
  assert.equal(g('gap-00002').covered, 0, 'a cover after the count is ignored');
  assert.equal(gapState(g('gap-00003'), st.shifts.get('shift-00004')), 'closed');
  assert.equal(gapLeft(g('gap-00003')), 0);
  assert.equal(gapState(g('gap-00005'), st.shifts.get('shift-00005')), 'open');
  assert.equal(gapLeft(g('gap-00005')), 1);
  assert.equal(g('gap-00001').coveredAt, at('2026-11-02', '16:00'));
  // A raise on a shift that does not exist, a made-up grade, a count of 0 or above the number needed: ignored.
  const bad = deriveStaffing([...handLog(),
    ev('staffing.gap-raised', 'gap-00009', NOW, { shiftId: 'shift-99999', grade: 'registered-nurse', count: 1 }),
    ev('staffing.gap-raised', 'gap-00010', NOW, { shiftId: 'shift-00005', grade: 'surgeon', count: 1 }),
    ev('staffing.gap-raised', 'gap-00011', NOW, { shiftId: 'shift-00005', grade: 'registered-nurse', count: 0 }),
    ev('staffing.gap-raised', 'gap-00012', NOW, { shiftId: 'shift-00005', grade: 'nursing-assistant', count: 3 }),
    ev('staffing.gap-raised', 'gap-00013', NOW, { shiftId: 'shift-00001', grade: 'nursing-assistant', count: 1 }), // shift already counted
    ev('staffing.gap-raised', 'gap-00014', NOW, { shiftId: 'shift-00005', grade: 'nursing-assistant', count: 1, staffName: 'A. Person' }),
  ]);
  assert.deepEqual([...bad.gaps.keys()].filter((k) => k > 'gap-00008'), ['gap-00014']);
  assert.ok(!JSON.stringify([...bad.gaps.values()]).includes('A. Person'), 'only known fields are kept');
});

test('fill rate: places filled up to the number needed, over places needed, on counted shifts; uncounted shifts apart (hand-checked: 15 of 16)', () => {
  const st = deriveStaffing(handLog());
  const v = fillRate(st, { since: SINCE, until: UNTIL, now: NOW });
  // Needed: 6 + 4 + 6 = 16. Filled up to need: 6 + 4 + (4 RN + 1 NA) = 15. 15 / 16 = 93.75 % -> 93.8.
  assert.deepEqual({ value: v.value, numerator: v.numerator, denominator: v.denominator, recorded: v.recorded, notRecorded: v.notRecorded }, { value: 93.8, numerator: 15, denominator: 16, recorded: 3, notRecorded: 1 });
});

test('unfilled hours: places not covered times the shift length, on counted shifts (hand-checked: 1 place x 12.5 h)', () => {
  const st = deriveStaffing(handLog());
  const v = unfilledHours(st, { since: SINCE, until: UNTIL });
  // Needed place-hours: (6 + 4 + 6) x 12.5 = 200. Not covered: shift-00003, 1 NA x 12.5 = 12.5.
  assert.deepEqual(v, { value: 12.5, numerator: 12.5, denominator: 200, share: 6.3 });
});

test('gaps covered before the shift started (hand-checked: 2 of 3; the gap raised in error left out)', () => {
  const st = deriveStaffing(handLog());
  const v = coveredBeforeStart(st, { since: SINCE, until: UNTIL });
  assert.deepEqual(v, { value: 66.7, numerator: 2, denominator: 3 });
});

test('time to cover a gap: raised to fully covered, median hours (hand-checked: 5 h and 6 h -> 5.5 h)', () => {
  const st = deriveStaffing(handLog());
  const v = timeToCover(st, { since: SINCE, until: UNTIL });
  assert.deepEqual(v, { value: 5.5, numerator: 2, denominator: null });
  // A period with no gap covered: no value, never 0.
  assert.equal(timeToCover(st, { since: at('2026-11-10', '00:00'), until: at('2026-11-11', '00:00') }).value, null);
});

test('by unit: the same numbers for each place, places only', () => {
  const st = deriveStaffing(handLog());
  const rows = byUnit(st, { since: SINCE, until: UNTIL, now: NOW });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { placeId: 'ward-a1', fillRate: 93.8, needed: 16, filled: 15, recorded: 3, notRecorded: 1, unfilledHours: 12.5, gapsRaised: 3, coveredBeforeStart: 2 });
});

test('guide rules: open gaps on shifts starting within 36 hours, and a running shift not counted; off switch', () => {
  const log = handLog();
  const st = deriveStaffing(log);
  const placeName = (id) => (id === 'ward-a1' ? 'Ward A1' : id);
  const soon = ruleGapsSoon(st, { now: NOW, offsetMinutes: OFFSET, placeName });
  assert.equal(soon.length, 1);
  assert.equal(soon[0].shiftId, 'shift-00005');
  assert.equal(soon[0].open, 1);
  assert.equal(soon[0].text, '1 gap open on Ward A1, tomorrow day shift: 1 registered nurse.');
  assert.match(soon[0].basis, /example setting, not a standard/i);
  const nc = ruleNotCounted(st, { now: NOW, offsetMinutes: OFFSET, placeName });
  assert.deepEqual(nc.map((s) => s.shiftId), ['shift-00006']);
  assert.match(nc[0].text, /Ward A1, today day shift has not been counted/);
  assert.equal(shiftWord(st.shifts.get('shift-00002')), 'night');
  assert.deepEqual(GUIDE_RULES.map((r) => r.id), ['gaps-soon', 'not-counted']);
  assert.equal(guideOn(log), true, 'on until a person turns it off');
  assert.equal(guideOn([...log, ev('staffing.guide-set', 'staffing-guide', NOW, { on: false }, 'unit-manager')]), false);
});
