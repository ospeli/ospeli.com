// Issue #32 (ospeli/ospeli), item 1: discharge timing leaves out deaths, transfers out and
// self-discharges. That needs a record of how the patient left on patient.discharged
// (data.disposition, FHIR R4 Encounter.hospitalization.dischargeDisposition codes), emitted by the
// generator and accepted, optionally, by ospeli_beds_mark_vacated. The field is new and optional:
// older events without it are still counted, and the number of those is given. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kpiById, computeKpi, DISCHARGE_DISPOSITIONS, NOT_COUNTED_AS_DISCHARGE } from '../../web/app/core/kpi.js';
import { generateHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';

const FHIR_CODES = ['home', 'alt-home', 'other-hcf', 'hosp', 'long', 'aadvice', 'exp', 'psy', 'rehab', 'snf', 'oth'];

let seq = 0;
const dis = (hhmm, enc, disposition) => ({ seq: ++seq, at: `2026-11-02T${hhmm}:00.000Z`, type: 'patient.discharged', subject: enc, actorRole: 'system',
  data: { bedId: `b-${enc}`, ...(disposition ? { disposition } : {}) } });
const E = [
  dis('09:00', 'enc-1', 'home'),
  dis('10:00', 'enc-2', 'exp'),        // died: left out
  dis('11:00', 'enc-3', 'other-hcf'),  // transfer out: left out
  dis('11:30', 'enc-4', 'aadvice'),    // self-discharge: left out
  dis('14:00', 'enc-5', 'snf'),        // to a nursing home: a discharge
  dis('15:00', 'enc-6'),               // not recorded: still counted
];
const opts = { since: '2026-11-01T00:00:00.000Z', until: '2026-11-03T00:00:00.000Z', bedCount: 6, utcOffsetMinutes: 0 };

test('#32: discharge timing leaves out deaths, transfers out and self-discharges', () => {
  const r = computeKpi('discharge-timing', E, opts);
  assert.equal(r.denominator, 3, 'home, nursing home and one not recorded');
  assert.equal(r.numerator, 1, 'only the 09:00 discharge home is before noon');
  assert.equal(r.leftOut, 3);
  assert.equal(r.notRecorded, 1);
  assert.equal(r.byHour.reduce((a, b) => a + b, 0), 3);
  assert.equal(r.byHour[10], 0, 'the death at 10:00 is not in the hourly count');
  assert.deepEqual(Object.keys(DISCHARGE_DISPOSITIONS).sort(), [...FHIR_CODES].sort(), 'the FHIR R4 discharge-disposition codes');
  for (const c of ['exp', 'aadvice', 'other-hcf']) assert.ok(NOT_COUNTED_AS_DISCHARGE.includes(c), c);
  for (const c of ['home', 'alt-home', 'snf', 'long', 'hosp', 'oth']) assert.ok(!NOT_COUNTED_AS_DISCHARGE.includes(c), c);
  assert.doesNotMatch(kpiById('discharge-timing').exclusions, /for now they are counted/);
});

test('#32: the generator records how each patient left, mostly home', () => {
  const g = generateHospital({ end: '2026-11-08T12:00:00.000Z' });
  const out = g.events.filter((e) => e.type === 'patient.discharged');
  assert.ok(out.length > 100);
  for (const e of out) assert.ok(FHIR_CODES.includes(e.data.disposition), `${e.subject}: ${e.data.disposition}`);
  const home = out.filter((e) => e.data.disposition === 'home').length / out.length;
  assert.ok(home > 0.7 && home < 0.95, `home share ${home}`);
  assert.ok(out.some((e) => NOT_COUNTED_AS_DISCHARGE.includes(e.data.disposition)), 'some are left out of discharge timing');
});

test('#32: marking a bed vacated can record how the patient left; ospeli_kpi_get gives the counts', async () => {
  const END = '2026-11-08T12:00:00.000Z';
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const nurse = { type: 'human', role: 'ward-nurse' };
  const board = await runCommand(core, 'ospeli_beds_board', {}, { type: 'human', role: 'bed-manager' });
  const [b1, b2, b3] = board.beds.filter((b) => b.state === 'occupied' || b.state === 'expected-discharge');
  await assert.rejects(runCommand(core, 'ospeli_beds_mark_vacated', { bedId: b1.id, disposition: 'gone' }, nurse), (e) => e instanceof CommandError);
  await runCommand(core, 'ospeli_beds_mark_vacated', { bedId: b1.id, disposition: 'exp' }, nurse);
  await runCommand(core, 'ospeli_beds_mark_vacated', { bedId: b2.id }, nurse);
  await runCommand(core, 'ospeli_beds_mark_vacated', { bedId: b3.id, disposition: 'home' }, nurse);
  const ev = (await core.events()).filter((e) => e.type === 'patient.discharged').slice(-3);
  assert.deepEqual(ev.map((e) => e.data.disposition), ['exp', undefined, 'home']);
  const res = await runCommand(core, 'ospeli_kpi_get', { id: 'discharge-timing' }, { type: 'human', role: 'coo' });
  assert.ok(res.leftOut >= 1);
  assert.equal(res.notRecorded, 1, 'only the one vacated without a disposition');
  assert.deepEqual(validate(commandByName('ospeli_kpi_get').output, res, 'output'), []);
  assert.ok(commandByName('ospeli_beds_mark_vacated').input.properties.disposition, 'the input lists disposition');
  assert.ok(!commandByName('ospeli_beds_mark_vacated').input.required.includes('disposition'), 'disposition stays optional');
});
