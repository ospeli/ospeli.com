// Incidents, risk and actions (module incidents): every KPI recomputed from a small hand-built event
// log, with the numbers worked out by hand in the comments. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KPIS, KPI_FUNCTIONS, guideSuggestions, deriveRisks, occurredFrom } from '../../web/app/modules/incidents/logic.js';

const OFF = -240; // the example site is UTC-4
const ev = (at, type, subject, data = null, actorRole = 'ward-nurse') => ({ at, type, subject, actorRole, data });
const rep = (at, id, data = {}) => ev(at, 'incidents.reported', id, { type: 'elevator', nearMiss: false, placeId: 'ward-a1', occurredAt: at, immediate: [], ...data });

// Period: 1 to 8 Nov 2026 (UTC times). Reports:
//   inc-00001  2 Nov 10:00  elevator, ward-a1, incident; reviewed 2 Nov 14:00 (4 h)
//   inc-00002  3 Nov 10:00  elevator, ward-a1, near miss; reviewed 4 Nov 10:00 (24 h)
//   inc-00003  4 Nov 10:00  elevator, ward-a1, near miss; closed as duplicate of inc-00002 -> not counted
//   inc-00004  5 Nov 10:00  stock-out, dept-emergency, incident; reviewed 5 Nov 11:00 (1 h), reviewed again later (first counts)
//   inc-00005  6 Nov 10:00  fall, ward-b1, near miss; not reviewed
//   inc-00006  31 Oct 10:00 before the period -> not counted
//   inc-00007  7 Nov 10:00  equipment, ward-a2, incident; closed "reported by mistake" -> not counted
// Counted in the period: 00001, 00002, 00004, 00005 = 4. Near misses: 00002, 00005 = 2 of 4 = 50 %.
// Hours to first review: 4, 24, 1 -> sorted 1, 4, 24 -> median 4. Not reviewed: 1 (00005).
const LOG = [
  rep('2026-10-31T10:00:00.000Z', 'inc-00006'),
  rep('2026-11-02T10:00:00.000Z', 'inc-00001'),
  ev('2026-11-02T14:00:00.000Z', 'incidents.reviewed', 'inc-00001', { impact: 'minor', factors: ['equipment'] }, 'ops-manager'),
  rep('2026-11-03T10:00:00.000Z', 'inc-00002', { nearMiss: true }),
  rep('2026-11-04T10:00:00.000Z', 'inc-00003', { nearMiss: true }),
  ev('2026-11-04T10:00:00.000Z', 'incidents.reviewed', 'inc-00002', { impact: 'none', factors: ['equipment'] }, 'ops-manager'),
  ev('2026-11-04T11:00:00.000Z', 'incidents.closed', 'inc-00003', { reason: 'duplicate', sameAs: 'inc-00002' }, 'ops-manager'),
  rep('2026-11-05T10:00:00.000Z', 'inc-00004', { type: 'stock-out', placeId: 'dept-emergency' }),
  ev('2026-11-05T11:00:00.000Z', 'incidents.reviewed', 'inc-00004', { impact: 'moderate', factors: ['supplies'] }, 'quality-lead'),
  ev('2026-11-06T11:00:00.000Z', 'incidents.reviewed', 'inc-00004', { impact: 'major', factors: ['supplies'] }, 'quality-lead'),
  rep('2026-11-06T10:00:00.000Z', 'inc-00005', { type: 'fall', placeId: 'ward-b1', nearMiss: true }),
  rep('2026-11-07T10:00:00.000Z', 'inc-00007', { type: 'equipment', placeId: 'ward-a2' }),
  ev('2026-11-07T10:30:00.000Z', 'incidents.closed', 'inc-00007', { reason: 'mistake' }, 'ops-manager'),
];
const PERIOD = { since: '2026-11-01T00:00:00.000Z', until: '2026-11-08T00:00:00.000Z' };

test('every KPI has a definition, a source and a calculation', () => {
  for (const k of KPIS) {
    assert.ok(k.definition.length > 40 && k.source.length >= 10, k.id);
    assert.equal(typeof KPI_FUNCTIONS[k.id], 'function', k.id);
  }
  assert.deepEqual(Object.keys(KPI_FUNCTIONS).sort(), KPIS.map((k) => k.id).sort());
});

test('reports made: duplicates, mistakes and reports outside the period are left out', () => {
  assert.deepEqual(KPI_FUNCTIONS['incidents-reported'](LOG, PERIOD), { value: 4, numerator: 4, denominator: null });
  // With no period: inc-00006 joins (5).
  assert.equal(KPI_FUNCTIONS['incidents-reported'](LOG, {}).value, 5);
});

test('near misses among reports: 2 of 4 = 50 %', () => {
  assert.deepEqual(KPI_FUNCTIONS['incidents-near-miss-share'](LOG, PERIOD), { value: 50, numerator: 2, denominator: 4 });
  assert.equal(KPI_FUNCTIONS['incidents-near-miss-share']([], PERIOD).value, null);
});

test('median hours from report to first review: 1, 4, 24 -> 4; one not reviewed', () => {
  assert.deepEqual(KPI_FUNCTIONS['incidents-median-hours-to-review'](LOG, PERIOD), { value: 4, numerator: 3, denominator: 4, notReviewed: 1 });
});

// Actions (core action object). Today 2026-11-10 on the site's calendar.
//   act-00001 from inc-00001, due 2026-11-05, open        -> overdue
//   act-00002 from inc-00004, due 2026-11-10, in progress -> due today: not overdue
//   act-00003 from rsk-00001 (kind other), due 2026-11-09 -> overdue
//   act-00004 from inc-00002, no due date                 -> never overdue
//   act-00005 from inc-00001, due 2026-11-01, done        -> not open
//   act-00006 from an audit (another source), due 2026-11-01, open -> not ours
// Ours open: 1, 2, 3, 4 = 4; overdue 1 and 3 = 2 -> 50 %.
const act = (id, sourceKind, sourceId, dueDate) => ev('2026-11-01T12:00:00.000Z', 'action.created', id, { title: 'Fix the thing at the place', ownerRole: 'ops-manager', sourceKind, sourceId, ...(dueDate ? { dueDate } : {}) }, 'ops-manager');
const ACTS = [
  act('act-00001', 'incident', 'inc-00001', '2026-11-05'),
  act('act-00002', 'incident', 'inc-00004', '2026-11-10'),
  ev('2026-11-02T12:00:00.000Z', 'action.status', 'act-00002', { status: 'in-progress' }, 'ops-manager'),
  act('act-00003', 'other', 'rsk-00001', '2026-11-09'),
  act('act-00004', 'incident', 'inc-00002', null),
  act('act-00005', 'incident', 'inc-00001', '2026-11-01'),
  ev('2026-11-03T12:00:00.000Z', 'action.status', 'act-00005', { status: 'done' }, 'ops-manager'),
  act('act-00006', 'audit', 'aud-00001', '2026-11-01'),
];
test('follow-up actions overdue: 2 of 4 open actions from incidents and risks = 50 %', () => {
  assert.deepEqual(KPI_FUNCTIONS['incidents-actions-overdue-share'](ACTS, { today: '2026-11-10' }), { value: 50, numerator: 2, denominator: 4 });
  assert.throws(() => KPI_FUNCTIONS['incidents-actions-overdue-share'](ACTS, {}));
});

// Risks. Review dates and what happened (site calendar, UTC-4):
//   rsk-00001 added 1 Nov, review by 2026-11-05; reviewed 2026-11-04 (met), next 2026-11-07;
//             not reviewed by today 2026-11-10 -> 2026-11-07 passed, not met.
//   rsk-00002 added 1 Nov, review by 2026-11-06; reviewed 2026-11-08 (late: not met), next 2026-11-20 (outside the period).
//   rsk-00003 added 1 Nov, review by 2026-11-09; closed 2026-11-02 before its date -> left out.
//   rsk-00004 added 1 Nov, review by 2026-11-12 (still to come: left out in the 1 to 15 Nov period).
// Period 1 to 15 Nov (site dates): dues 11-05 met, 11-07 missed, 11-06 missed, (11-09 closed), (11-12 to come) -> 1 of 3 = 33 %.
const risk = (id, reviewBy) => ev('2026-11-01T12:00:00.000Z', 'incidents.risk-added', id, { title: 'Elevator to the wards breaks down', category: 'equipment', placeId: null, ownerRole: 'ops-manager', likelihood: 3, impact: 4, reviewBy }, 'ops-manager');
const RISKS = [
  risk('rsk-00001', '2026-11-05'),
  risk('rsk-00002', '2026-11-06'),
  risk('rsk-00003', '2026-11-09'),
  risk('rsk-00004', '2026-11-12'),
  ev('2026-11-02T12:00:00.000Z', 'incidents.risk-closed', 'rsk-00003', { reason: 'gone' }, 'ops-manager'),
  ev('2026-11-04T12:00:00.000Z', 'incidents.risk-reviewed', 'rsk-00001', { likelihood: 2, impact: 4, reviewBy: '2026-11-07' }, 'ops-manager'),
  // 02:00 UTC on 9 Nov is 22:00 on 8 Nov at the site: the site's date counts.
  ev('2026-11-09T02:00:00.000Z', 'incidents.risk-reviewed', 'rsk-00002', { likelihood: 3, impact: 3, reviewBy: '2026-11-20' }, 'ops-manager'),
];
test('risk reviews on time: 1 of 3 decided review dates = 33 %, by the site\'s own calendar', () => {
  const r = KPI_FUNCTIONS['incidents-risks-reviewed-on-time'](RISKS, { since: '2026-11-01T04:00:00.000Z', until: '2026-11-15T05:00:00.000Z', today: '2026-11-10', offsetMinutes: OFF });
  assert.deepEqual(r, { value: 33, numerator: 1, denominator: 3 });
  const risks = deriveRisks(RISKS, { offsetMinutes: OFF });
  assert.equal(risks.get('rsk-00002').dues[0].metOn, '2026-11-08');
  assert.equal(risks.get('rsk-00001').score, 8);
});

test('guide: the third report of one kind at one place in 30 days is named, once, with its references', () => {
  const now = '2026-11-08T12:00:00.000Z';
  // inc-00006 (31 Oct, also elevator at ward-a1) is inside 30 days too: leave it out here so the count is three.
  const three = [...LOG.filter((e) => e.subject !== 'inc-00006'), rep('2026-11-07T09:00:00.000Z', 'inc-00008')];
  // ward-a1 elevator: 00001, 00002 (00003 is a duplicate and not counted) + 00008 = 3.
  const s = guideSuggestions(three, { now, offsetMinutes: OFF, placeName: (id) => (id === 'ward-a1' ? 'Ward A1' : id) });
  const rep3 = s.filter((x) => x.rule === 'repeat');
  assert.equal(rep3.length, 1);
  assert.deepEqual(rep3[0].ids, ['inc-00001', 'inc-00002', 'inc-00008']);
  assert.match(rep3[0].text, /third elevator report at Ward A1 in 30 days/);
  assert.match(rep3[0].basis, /Example setting, not a standard/);
  // Two only: nothing.
  assert.equal(guideSuggestions(LOG.filter((e) => e.subject !== 'inc-00006'), { now, offsetMinutes: OFF }).filter((x) => x.rule === 'repeat').length, 0);
});

test('guide: a risk past its review date, and a moderate or major report with no action after 7 days', () => {
  const s = guideSuggestions([...LOG, ...RISKS], { now: '2026-11-14T12:00:00.000Z', offsetMinutes: OFF });
  assert.deepEqual(s.filter((x) => x.rule === 'risk-review-due').map((x) => x.ids[0]).sort(), ['rsk-00001', 'rsk-00004']);
  // inc-00004 was first reviewed on 5 Nov (major on its second review): 9 days, no action -> suggested.
  assert.deepEqual(s.filter((x) => x.rule === 'no-action').map((x) => x.ids[0]), ['inc-00004']);
  // With an action raised from it, nothing.
  const withAct = guideSuggestions([...LOG, ...RISKS, ...ACTS], { now: '2026-11-14T12:00:00.000Z', offsetMinutes: OFF });
  assert.equal(withAct.filter((x) => x.rule === 'no-action').length, 0);
});

test('when it happened, from a pick: never in the future, on the site\'s own calendar', () => {
  const now = '2026-11-10T18:00:00.000Z'; // 14:00 on 10 Nov at the site
  assert.equal(occurredFrom('now', now, OFF), now);
  assert.equal(occurredFrom('today', now, OFF), '2026-11-10T11:00:00.000Z'); // half-way from 04:00 UTC (site midnight) to 18:00
  assert.equal(occurredFrom('yesterday', now, OFF), '2026-11-09T16:00:00.000Z'); // midday on 9 Nov at the site
});
