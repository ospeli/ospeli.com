// Pilot pack P19 (ospeli/ospeli#356): the one-page monthly report's data. A pure function,
// monthReportData(events, { month, entities, maps, ... }), returns the five parts as plain data:
// (1) the longest wait and where (the step, from the walks of that month), (2) before and after the
// change a person marked on a walk map (the dated walk chart's mark, P5), (3) patients seen and
// (4) left before being seen, per site and for both (P18 clinicMeasures, the same figures), and
// (5) the one action sentence a person typed, kept as an action on the shared action object
// (source: the monthly report). Example Polyclinic's month of example data (P21). Synthetic only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { runCommand } from '../../web/app/core/commands.js';
import { monthReportData, monthBounds, defaultMonth, reportSourceId, MONTH_REPORT_ACTIONS } from '../../web/app/modules/monthly-report.js';

const END = '2026-12-08T14:20:00Z'; // Tuesday 10:20 at the example site (UTC-4)
const ME = { type: 'human', role: 'outpatient-manager' };

async function month() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps')]);
  return { core, events, entities, maps: maps.maps };
}

test('month bounds are the site\'s own calendar month; the default is this month, or last month in its first week', () => {
  const b = monthBounds('2026-11', -240);
  assert.equal(b.from, '2026-11-01T04:00:00.000Z');
  assert.equal(b.to, '2026-12-01T04:00:00.000Z');
  assert.equal(b.label, 'November 2026');
  assert.equal(monthBounds('2026-12', 0).to, '2027-01-01T00:00:00.000Z');
  assert.equal(defaultMonth('2026-12-08T14:20:00Z', -240), '2026-12');
  assert.equal(defaultMonth('2026-12-03T14:20:00Z', -240), '2026-11');
  // Site time, not UTC: 02:00 UTC on 8 January is still 7 January at the site (the month before).
  assert.equal(defaultMonth('2027-01-08T02:00:00Z', -240), '2026-12');
  assert.equal(defaultMonth('2027-01-08T06:00:00Z', -240), '2027-01');
  assert.equal(monthBounds('nonsense', 0), null);
  assert.equal(reportSourceId('2026-11'), 'month-202611');
});

test('done_when data: a synthetic month gives all five parts, the measures the same as P18', async () => {
  const { events, entities, maps } = await month();
  for (const m of ['2026-11', '2026-12']) {
    const r = monthReportData(events, { month: m, entities, maps, now: END });
    const b = monthBounds(m, -240);
    // 1. The longest wait and where: a step on a walked map, with its time.
    assert.ok(r.longestWait, `${m}: a longest wait`);
    assert.equal(r.longestWait.step, 'Seen by a doctor', JSON.stringify(r.longestWait));
    assert.equal(r.longestWait.map, 'Clinic visit (Central)');
    assert.ok(r.longestWait.medianSec >= 60 && r.longestWait.walks >= 1 && r.longestWait.walks <= r.longestWait.ofWalks);
    assert.match(r.longestWait.words, /^\d+ min before “Seen by a doctor”/);
    // 2. Before and after the change marked on each map that has one.
    const central = r.beforeAfter.find((x) => x.map === 'Clinic visit (Central)');
    assert.ok(central, `${m}: Central has a change marked`);
    assert.ok(central.before.walks >= 4 && central.after.walks >= 1);
    assert.ok(central.after.medianSec < central.before.medianSec, 'shorter after the change');
    // 3 and 4. Per site and both, the same as the shared calculation for the same month.
    const want = clinicMeasures(events, { from: b.from, to: b.to, entities });
    assert.deepEqual(r.sites.map((s) => s.id), ['site-central', 'site-riverside']);
    for (const s of r.sites) {
      const w = want.bySite[s.id];
      assert.equal(s.seen, w.seen + w.noTimes, `${m} ${s.id}: seen`);
      assert.equal(s.leftUnseen, w.leftUnseen, `${m} ${s.id}: left unseen`);
      assert.ok(s.seen > 0 && s.leftUnseen > 0, `${m} ${s.id}: not empty`);
    }
    assert.equal(r.both.seen, want.both.seen + want.both.noTimes);
    assert.equal(r.both.leftUnseen, want.both.leftUnseen);
    assert.equal(r.both.seen, r.sites.reduce((n, s) => n + s.seen, 0));
    // 5. No sentence typed yet: the report is not ready to print.
    assert.equal(r.action, null);
    assert.equal(r.ready, false);
  }
  // December is the month so far on 8 December; November is over.
  assert.equal(monthReportData(events, { month: '2026-12', entities, maps, now: END }).partial, true);
  assert.equal(monthReportData(events, { month: '2026-11', entities, maps, now: END }).partial, false);
  // At Central the walks after the mark read a signal (the P5 chart's own end count, #446), and the
  // data carries the count and the caution beside it.
  const dec = monthReportData(events, { month: '2026-12', entities, maps, now: END });
  const central = dec.beforeAfter.find((x) => x.map === 'Clinic visit (Central)');
  assert.equal(central.verdict, 'signal');
  assert.ok(central.endCount >= 7, `${central.endCount}`);
  assert.match(central.caution, /does not say the change worked/);
  assert.doesNotMatch(central.verdictWords, /real change/i);
});

test('the action sentence: a person types it, it is kept as an action from the monthly report, and the report is then ready', async () => {
  const { core, entities, maps } = await month();
  const title = 'Open the second desk window at 08:15 on clinic mornings';
  await runCommand(core, 'ospeli_actions_create', { title, ownerRole: 'outpatient-manager', source: { kind: 'report', id: reportSourceId('2026-11') } }, ME);
  const events = await core.events();
  const nov = monthReportData(events, { month: '2026-11', entities, maps, now: END });
  assert.equal(nov.action.title, title);
  assert.equal(nov.action.ownerRole, 'outpatient-manager');
  assert.equal(nov.ready, true);
  // Another month's report has its own sentence.
  assert.equal(monthReportData(events, { month: '2026-12', entities, maps, now: END }).action, null);
  // Changed by a person: the report shows the new words.
  const id = nov.action.id;
  await runCommand(core, 'ospeli_actions_update', { actionId: id, title: 'Open the second desk window at 08:00' }, ME);
  assert.equal(monthReportData(await core.events(), { month: '2026-11', entities, maps, now: END }).action.title, 'Open the second desk window at 08:00');
  // A sentence that names a person is refused (actions say what, never who).
  await assert.rejects(runCommand(core, 'ospeli_actions_create', { title: 'Ask Dr Smith to start on time', ownerRole: 'outpatient-manager', source: { kind: 'report', id: reportSourceId('2026-12') } }, ME));
  // The front desk does not raise the report's action.
  await assert.rejects(runCommand(core, 'ospeli_actions_create', { title: 'Start on time', ownerRole: 'clinic-receptionist', source: { kind: 'report', id: reportSourceId('2026-12') } }, { type: 'human', role: 'clinic-receptionist' }), /cannot raise an action from monthly report/);
  assert.deepEqual(MONTH_REPORT_ACTIONS.ACTION_SOURCES[0].kind, 'report');
});

test('an empty month says so in every part, and never throws', () => {
  const r = monthReportData([], { month: '2026-11', entities: [{ id: 's', type: 'site', name: 'S', utcOffsetMinutes: 0 }], maps: [], now: END });
  assert.equal(r.longestWait, null);
  assert.deepEqual(r.beforeAfter, []);
  assert.equal(r.both.seen, 0);
  assert.equal(r.action, null);
  assert.equal(r.ready, false);
});
