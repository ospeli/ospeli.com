// ospeli/ospeli#446 point 4: the monthly report reads each split row's clinic days with the scaled
// rules (core/day-signal.js). Example Polyclinic's month (P21), clock 29 Jan 2027 (UTC-4); the walk
// map is made up here. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { monthReportData, clinicWaitWords } from '../../web/app/modules/monthly-report.js';

const END = '2027-01-29T14:20:00Z';
const OFF = -240;
const STEPS = [{ id: 's1', name: 'Registration', role: 'clerk' }, { id: 's2', name: 'Seen by a doctor', role: 'doctor' }];
const at = (d) => Date.parse(`${d}T04:00:00Z`);
function map(days, after) {
  const walks = days.map((d, i) => ({ id: `m-w${i + 1}@dev-1`, startedAt: `${d}T13:00:00.000Z`, finishedAt: `${d}T15:00:00.000Z`,
    steps: [{ stepId: 's1', waitSec: 300, workSec: 120 }, { stepId: 's2', waitSec: i < after ? 2400 : 900, workSec: 600 }] }));
  return { id: 'm', title: 'Clinic visit', today: STEPS, walks, walk: walks.at(-1), changeAfterWalk: after };
}

test('each split row carries its clinic days, counted per side, and its words never say "real change"', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  const [events, entities] = await Promise.all([core.events(), core.listEntities()]);
  const r = monthReportData(events, { month: '2027-01', entities, maps: [map(['2027-01-04', '2027-01-06', '2027-01-08', '2027-01-11', '2027-01-13'], 3)], now: END });
  const site = entities.find((e) => e.type === 'site');
  const w = r.clinicWait.windows[site.id];
  assert.equal(w.split, true);
  // The days the report counts: each site day with somebody called in, before the gap and after it.
  const count = (from, to) => { let n = 0; for (let d = from; d < to; d += 864e5) { const m = clinicMeasures(events, { from: d, to: d + 864e5, entities, offsetMinutes: OFF, lateStarts: false }); if (m.bySite[site.id]?.waitToBeSeenMedianSec != null) n++; } return n; };
  assert.equal(w.days.before, count(at('2027-01-01'), Date.parse(w.beforeTo)));
  assert.equal(w.days.after, count(Date.parse(w.afterFrom), Date.parse(r.to)));
  assert.ok(['signal', 'no-signal', 'too-few'].includes(w.days.verdict));
  const words = clinicWaitWords(r);
  assert.doesNotMatch(words, /real change|it worked/i);
  if (w.days.verdict === 'too-few') assert.doesNotMatch(words, /signal/);
});
