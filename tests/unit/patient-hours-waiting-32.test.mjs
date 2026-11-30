// Issue #32 (ospeli/ospeli): "Discharges before noon" leaves the headline. The headline becomes
// patient-hours waiting for a bed, from the decision to admit to arrival in a ward bed, with patients
// still waiting at the end of the period counted up to then. Discharge timing stays as a diagnostic:
// no target, flagged diagnostic and contested, so an agent reading it is told not to act on it.
// Decision record: docs/decisions/2026-11-09-discharges-before-noon.md (private repo). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KPIS, kpiById, computeKpi, formatKpi, meetsTarget } from '../../web/app/core/kpi.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand } from '../../web/app/core/commands.js';

let seq = 0;
const ev = (at, type, subject, data = null) => ({ seq: ++seq, at: `2026-11-0${at}Z`, type, subject, actorRole: 'system', data });
const E = [
  ev('1T08:00:00.000', 'ae.decision-to-admit', 'enc-1'),
  ev('1T10:00:00.000', 'patient.admitted', 'enc-1', { bedId: 'b1' }),   // 2 h
  ev('1T11:00:00.000', 'patient.admitted', 'enc-2', { bedId: 'b2' }),   // elective: no decision to admit
  ev('1T12:00:00.000', 'ae.decision-to-admit', 'enc-3'),
  ev('1T18:00:00.000', 'patient.admitted', 'enc-3', { bedId: 'b3' }),   // 6 h
  ev('3T10:00:00.000', 'patient.discharged', 'enc-1', { bedId: 'b1' }), // 10:00, before noon
  ev('4T15:00:00.000', 'patient.discharged', 'enc-2', { bedId: 'b2' }), // 15:00
  ev('5T14:00:00.000', 'ae.decision-to-admit', 'enc-4'),
  ev('5T23:00:00.000', 'patient.admitted', 'enc-4', { bedId: 'b4' }),   // after the period: still waiting at 20:00, 6 h so far
];
const opts = { since: '2026-11-01T00:00:00.000Z', until: '2026-11-05T20:00:00.000Z', bedCount: 4, utcOffsetMinutes: 0 };

test('#32: patient-hours waiting for a bed equals a hand count, with a patient still waiting', () => {
  const r = computeKpi('patient-hours-waiting-bed', E, opts);
  assert.equal(r.value, 2 + 6 + 6, '2 h + 6 h + 6 h so far for the patient still waiting at the end');
  assert.equal(r.denominator, 3);
  assert.equal(r.waiting, 1, 'one patient still waiting at the end of the period');
  assert.equal(r.p90, 6, 'nearest rank of 2, 6, 6');
  assert.equal(r.overThreshold, null, 'no default threshold');
  assert.equal(computeKpi('patient-hours-waiting-bed', E, { ...opts, waitThresholdHours: 5 }).overThreshold, 2);
  assert.equal(computeKpi('patient-hours-waiting-bed', [], opts).value, null);
  assert.deepEqual(computeKpi('patient-hours-waiting-bed', [...E].reverse(), opts), r, 'order of recording does not matter');
  const k = kpiById('patient-hours-waiting-bed');
  assert.equal(k.owner, 'bed-manager');
  assert.equal(k.target, null, 'no default target');
  assert.match(k.source, /PMID 21067846/);
  assert.equal(formatKpi(k, 14), '14 h');
});

test('#32: discharges before noon is now discharge timing, a diagnostic with no target', () => {
  assert.equal(kpiById('discharges-before-noon'), null);
  const k = kpiById('discharge-timing');
  assert.ok(k);
  assert.equal(k.diagnostic, true);
  assert.equal(k.evidence, 'contested');
  assert.equal(k.target, null);
  assert.notEqual(k.owner, 'ward-nurse');
  assert.match(k.source, /^Local convention; .*includes early discharge; evidence for outcomes is mixed\. See decision record/);
  assert.equal(meetsTarget(k, 0), null);
  const r = computeKpi('discharge-timing', E, opts);
  assert.equal(r.value, 50, 'share before noon, the secondary figure');
  assert.equal(r.byHour.length, 24);
  assert.equal(r.byHour[10], 1);
  assert.equal(r.byHour[15], 1);
  assert.equal(computeKpi('discharge-timing', E, { ...opts, utcOffsetMinutes: -240 }).byHour[6], 1, 'local time');
  assert.equal(computeKpi('discharge-timing', E, { ...opts, bedCount: 0 }).value, null, 'off for a site without overnight beds');
  for (const x of KPIS.filter((x) => x.id !== 'discharge-timing')) assert.ok(!x.diagnostic, `${x.id} is a headline`);
});

test('#32: ospeli_kpi_get and ospeli_kpi_summary say which numbers are diagnostics and their evidence', async () => {
  const END = '2026-11-08T12:00:00.000Z';
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const coo = { type: 'human', role: 'coo' };
  const dt = await runCommand(core, 'ospeli_kpi_get', { id: 'discharge-timing' }, coo);
  assert.equal(dt.diagnostic, true);
  assert.equal(dt.evidence, 'contested');
  assert.equal(dt.definition.diagnostic, true);
  assert.equal(dt.byHour.length, 24);
  const ph = await runCommand(core, 'ospeli_kpi_get', { id: 'patient-hours-waiting-bed' }, coo);
  assert.equal(ph.diagnostic, false);
  assert.ok(ph.value > 0);
  assert.ok(typeof ph.p90 === 'number');
  const sum = await runCommand(core, 'ospeli_kpi_summary', {}, coo);
  assert.equal(sum.kpis.find((x) => x.id === 'discharge-timing').diagnostic, true);
  const list = await runCommand(core, 'ospeli_kpi_list', {}, coo);
  assert.ok(list.kpis.some((x) => x.id === 'discharge-timing' && x.diagnostic === true));
});

test('#32: the agent guide bars acting on a diagnostic and proposing a discharge', () => {
  const md = readFileSync(new URL('../../web/agents.md', import.meta.url), 'utf8');
  assert.match(md, /Do not propose actions whose aim is to change a diagnostic KPI\. Never propose a discharge or a discharge time for a patient\./);
});
