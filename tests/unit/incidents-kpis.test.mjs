// Incidents, risk and actions (module incidents, area C2): the five measures, each worked out again
// from a hand-built event log with numbers checked by hand. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportsReceived, timeToTriage, overdueActions, risksReviewedOnTime, harmShare } from '../../web/app/modules/incidents/logic.js';
import { KPIS } from '../../web/app/modules/incidents/commands.js';

// ---- the hand-built log (UTC; the site offset is passed separately, 0 here) ----
// Period: 1 Nov 00:00 to 8 Nov 00:00. "Today" on the site's calendar is 7 Nov.
//   inc-00001 1 Nov 08:00, equipment, ward-a1; triaged 1 Nov 12:00 "low harm"
//   inc-00002 1 Nov 09:00, delay, near miss, ward-a2; triaged 2 Nov 09:00 "no harm"
//   inc-00003 2 Nov 10:00, equipment, ward-a1; marked a duplicate of inc-00001 at 11:00 (never triaged)
//   inc-00004 3 Nov 06:00, fall, dept-emergency; triaged 10:00 "no harm", regraded 4 Nov 10:00 "moderate harm"
//   inc-00005 5 Nov 12:00, supplies, ward-b1; not triaged
//   inc-00006 30 Oct 12:00 (before the period), equipment; triaged 1 Nov 12:00 "severe harm"
//   inc-00007 6 Nov 20:00, security, near miss; not triaged
let seq = 0;
const e = (type, subject, at, data = null, actorRole = 'safety-lead') => ({ seq: ++seq, type, subject, actorRole, at, data });
const rep = (id, at, type, nearMiss, placeId) => e('incidents.reported', id, at, { type, nearMiss, placeId, occurredAt: at, immediate: ['area-safe'] }, 'staff');
const tri = (id, at, grade, reason) => e('incidents.triaged', id, at, { grade, response: 'local-review', factors: ['equipment'], ...(reason ? { reason } : {}) });
// Actions on the shared action object (core/actions.js): only those raised from an incident count.
const act = (id, at, sourceKind, sourceId, dueDate) => e('action.created', id, at, { title: 'Fix the thing in the corridor', ownerRole: 'ward-nurse', sourceKind, sourceId, ...(dueDate ? { dueDate } : {}) });
// Risks: review dates (reviewBy) on the site's calendar.
const risk = (id, at, reviewBy) => e('incidents.risk-added', id, at, { category: 'equipment', placeId: null, title: 'Elevator out of service with no back-up', ownerRole: 'facilities-manager', likelihood: 3, impact: 4, reviewBy });
function handLog() {
  seq = 0;
  return [
    risk('rsk-00001', '2026-10-20T09:00:00.000Z', '2026-11-02'), risk('rsk-00005', '2026-10-20T09:00:00.000Z', '2026-11-06'),
    risk('rsk-00002', '2026-10-25T09:00:00.000Z', '2026-11-03'), risk('rsk-00003', '2026-10-25T09:00:00.000Z', '2026-11-04'),
    rep('inc-00006', '2026-10-30T12:00:00.000Z', 'equipment', false, 'ward-a3'),
    rep('inc-00001', '2026-11-01T08:00:00.000Z', 'equipment', false, 'ward-a1'),
    rep('inc-00002', '2026-11-01T09:00:00.000Z', 'delay', true, 'ward-a2'),
    e('incidents.risk-reviewed', 'rsk-00001', '2026-11-01T10:00:00.000Z', { likelihood: 2, impact: 4, reviewBy: '2026-11-20' }),
    risk('rsk-00004', '2026-11-01T11:00:00.000Z', '2026-11-07'),
    tri('inc-00001', '2026-11-01T12:00:00.000Z', 'low'), tri('inc-00006', '2026-11-01T12:00:00.000Z', 'severe'),
    act('act-00001', '2026-11-01T13:00:00.000Z', 'incident', 'inc-00001', '2026-11-05'),
    act('act-00003', '2026-11-01T13:05:00.000Z', 'incident', 'inc-00001', '2026-11-03'),
    act('act-00004', '2026-11-01T13:10:00.000Z', 'audit', 'aud-00001', '2026-11-01'),
    tri('inc-00002', '2026-11-02T09:00:00.000Z', 'none'),
    rep('inc-00003', '2026-11-02T10:00:00.000Z', 'equipment', false, 'ward-a1'),
    e('incidents.duplicate', 'inc-00003', '2026-11-02T11:00:00.000Z', { of: 'inc-00001' }),
    act('act-00005', '2026-11-02T12:00:00.000Z', 'incident', 'inc-00002', null),
    rep('inc-00004', '2026-11-03T06:00:00.000Z', 'fall', false, 'dept-emergency'),
    e('action.status', 'act-00003', '2026-11-03T08:00:00.000Z', { status: 'done' }, 'ward-nurse'),
    tri('inc-00004', '2026-11-03T10:00:00.000Z', 'none'),
    act('act-00002', '2026-11-03T11:00:00.000Z', 'incident', 'inc-00004', '2026-11-10'),
    tri('inc-00004', '2026-11-04T10:00:00.000Z', 'moderate', 'new-facts'),
    rep('inc-00005', '2026-11-05T12:00:00.000Z', 'supplies', false, 'ward-b1'),
    e('incidents.risk-reviewed', 'rsk-00002', '2026-11-05T09:00:00.000Z', { likelihood: 3, impact: 4, reviewBy: '2026-12-01' }),
    e('incidents.risk-closed', 'rsk-00005', '2026-11-05T09:30:00.000Z', { reason: 'no-longer-applies' }),
    rep('inc-00007', '2026-11-06T20:00:00.000Z', 'security', true, 'ward-c1'),
  ];
}
const P = { since: '2026-11-01T00:00:00.000Z', until: '2026-11-08T00:00:00.000Z', offsetMinutes: 0, today: '2026-11-07' };

test('KPI 1, reports received: in the period, a duplicate counted once, near misses beside', () => {
  // inc-00001, 2, 4, 5, 7 (inc-00003 is a duplicate; inc-00006 was before the period): 5. Near misses: 2 and 7.
  const r = reportsReceived(handLog(), P);
  assert.deepEqual([r.value, r.numerator, r.nearMisses, r.duplicates], [5, 5, 2, 1]);
});

test('KPI 2, time to triage: median hours from report to the first triage, for reports first triaged in the period; still waiting beside', () => {
  // inc-00001 4 h, inc-00002 24 h, inc-00004 4 h (its regrade does not count), inc-00006 48 h: median of 4, 4, 24, 48 = 14.
  // Waiting at the end of the period: inc-00005 (60 h) and inc-00007 (28 h); the duplicate is not waiting.
  const r = timeToTriage(handLog(), P);
  assert.deepEqual([r.value, r.numerator, r.waiting, r.oldestHours], [14, 4, 2, 60]);
});

test('KPI 3, overdue actions: open actions from incidents past their due date, out of all open actions from incidents', () => {
  // Open from incidents: act-00001 (due 5 Nov: overdue), act-00002 (due 10 Nov), act-00005 (no date): 1 of 3 = 33%.
  // act-00003 is done; act-00004 answers an audit, not an incident.
  const r = overdueActions(handLog(), P);
  assert.deepEqual([r.value, r.numerator, r.denominator], [33, 1, 3]);
  assert.deepEqual(overdueActions(handLog(), { ...P, today: '2026-11-04' }).numerator, 0, 'due 5 Nov is not overdue on 4 Nov or on the day');
  assert.equal(overdueActions([], P).value, null, 'none open: no value');
});

test('KPI 4, risks reviewed on time: reviews due in the period done on or before the date, out of those due and decided', () => {
  // Due in the period: rsk-00001 on 2 Nov (reviewed 1 Nov: on time), rsk-00002 on 3 Nov (reviewed 5 Nov: late),
  // rsk-00003 on 4 Nov (never: missed). rsk-00004 is due today (7 Nov): not decided yet, left out.
  // rsk-00005 was closed before its date: left out. 1 of 3 = 33%.
  const r = risksReviewedOnTime(handLog(), P);
  assert.deepEqual([r.value, r.numerator, r.denominator, r.pending], [33, 1, 3, 1]);
  // On the site's own calendar: at UTC-5 the review at 1 Nov 10:00 UTC is still 1 Nov; a review at 3 Nov 02:00 UTC is 2 Nov there.
  const late = handLog().map((x) => (x.type === 'incidents.risk-reviewed' && x.subject === 'rsk-00002' ? { ...x, at: '2026-11-04T02:00:00.000Z' } : x));
  assert.equal(risksReviewedOnTime(late, { ...P, offsetMinutes: -300 }).numerator, 2, '4 Nov 02:00 UTC is 3 Nov at UTC-5: on time');
});

test('KPI 5, incidents with harm: the latest grade a person chose, out of every incident (not near misses) reported in the period', () => {
  // Incidents in the period, near misses and the duplicate left out: inc-00001 (low), inc-00004 (moderate after the regrade),
  // inc-00005 (not graded): 2 of 3 = 67%; one not graded, shown beside.
  const r = harmShare(handLog(), P);
  assert.deepEqual([r.value, r.numerator, r.denominator, r.ungraded], [67, 2, 3, 1]);
});

test('the five KPIs each have a written definition, what they count and leave out, and a source', () => {
  assert.deepEqual(KPIS.map((k) => k.id), ['inc-reports', 'inc-time-to-triage', 'inc-overdue-actions', 'inc-risks-reviewed', 'inc-harm-share']);
  for (const k of KPIS) {
    for (const key of ['name', 'unit', 'definition', 'counts', 'leavesOut', 'source']) assert.ok(typeof k[key] === 'string' && k[key].length > (key === 'unit' ? 0 : 5), `${k.id} has ${key}`);
    assert.match(k.source, /local definition|PMID|doi/);
  }
  assert.match(KPIS[0].definition + KPIS[0].note, /more reports can mean better reporting/i, 'KPI 1 never reads as "less safe"');
});
