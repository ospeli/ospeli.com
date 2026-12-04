// Issue #33, second pass: a facilities manager keeps two clocks apart. The response clock runs from
// the fault report until someone starts the job (workorder.started); the fix (rectification) clock runs
// until the job is closed. Each has its own example target, and neither is presented as a standard.
// The discharge timing definition says whose clock "before 12:00" is read on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KPIS, kpiById, computeKpi, WORK_ORDER_SLA_HOURS, WORK_ORDER_RESPONSE_HOURS } from '../../web/app/core/kpi.js';
import { commandByName } from '../../web/app/core/commands.js';

const at = (h, m = 0) => new Date(Date.UTC(2026, 10, 10, h, m)).toISOString();
let seq = 0;
const ev = (t, type, subject, data = null, actorRole = 'estates-tech') => ({ seq: ++seq, at: t, type, subject, actorRole, data });

test('#33: a late-responses KPI with its own response targets, named apart from the fix clock', () => {
  const k = kpiById('late-responses');
  assert.ok(k, 'there is a late responses KPI');
  assert.equal(k.name, 'Late responses (work orders)');
  assert.match(k.numerator, /response target/);
  assert.match(k.numerator, /starts the job/);
  assert.match(k.numerator, /not a fix clock/i);
  assert.match(k.source, /Ospeli's own example setting, not a standard/);
  assert.equal(k.owner, 'estates-tech');
  assert.equal(k.target, 0);
  assert.ok(WORK_ORDER_RESPONSE_HOURS, 'response targets are exported');
  for (const p of ['urgent', 'high', 'routine']) {
    assert.ok(WORK_ORDER_RESPONSE_HOURS[p] > 0, `${p} has a response target`);
    assert.ok(WORK_ORDER_RESPONSE_HOURS[p] < WORK_ORDER_SLA_HOURS[p], `${p}: someone attends before it must be fixed`);
  }
  const late = kpiById('overdue-work-orders');
  assert.doesNotMatch(late.source, /not measured yet/, 'the fix KPI points to the response KPI now');
  assert.match(late.source, /Late responses/);
  assert.match(late.source, /Ospeli's own example setting, not a standard/);
  assert.ok(KPIS.every((x) => !/^General\b/.test(x.source)));
});

test('#33: the response clock stops when someone starts the job; the fix clock does not', () => {
  const u = WORK_ORDER_RESPONSE_HOURS.urgent;
  const events = [
    ev(at(8), 'asset.fault-reported', 'asset-a', { workOrder: 'wo-1', priority: 'urgent' }, 'ward-nurse'),
    ev(at(8), 'asset.fault-reported', 'asset-b', { workOrder: 'wo-2', priority: 'urgent' }, 'ward-nurse'),
    ev(at(8), 'asset.fault-reported', 'asset-c', { workOrder: 'wo-3', priority: 'urgent' }, 'ward-nurse'),
    ev(at(8), 'asset.fault-reported', 'asset-d', { workOrder: 'wo-4', priority: 'urgent' }, 'ward-nurse'),
    ev(at(8, 10), 'workorder.assigned', 'wo-1', { trade: 'estates' }), // assigning is not attending
    ev(at(8, 20), 'workorder.started', 'wo-2'),
    ev(at(8, 30), 'workorder.started', 'wo-3'),
    ev(at(8, 40), 'workorder.assigned', 'wo-3', { trade: 'biomed' }), // handed on after someone attended: still responded
    ev(at(8, 50), 'workorder.completed', 'wo-4', { outcome: 'fixed' }),
  ];
  const until = at(8 + u, 30);
  const r = computeKpi('late-responses', events, { since: at(0), until });
  assert.equal(r.value, 1, 'only wo-1: assigned but nobody started it within the response target');
  assert.equal(computeKpi('late-responses', events, { since: at(0), until: at(8, 5) }).value, 0, 'nothing late before the target');
  // The fix clock at the urgent fix target: wo-1, wo-2 and wo-3 are all still open, so all three are late to fix.
  const fixUntil = at(8 + WORK_ORDER_SLA_HOURS.urgent, 30);
  assert.equal(computeKpi('overdue-work-orders', events, { since: at(0), until: fixUntil }).value, 3, 'starting a job does not stop the fix clock');
  assert.equal(computeKpi('late-responses', events, { since: at(0), until: fixUntil }).value, 1);
});

test('#33: the priority input no longer calls the fix target a response time', () => {
  const d = commandByName('ospeli_workorders_report_fault').input.properties.priority.description;
  assert.doesNotMatch(d, /its own response time \(/);
  assert.match(d, /response target/);
  assert.match(d, /fix target/);
});

test('#33: discharge timing says whose clock: site time, a fixed offset that does not follow daylight saving', () => {
  const k = kpiById('discharge-timing');
  assert.match(k.numerator, /site time/);
  assert.match(k.numerator, /does not follow daylight saving/);
});
