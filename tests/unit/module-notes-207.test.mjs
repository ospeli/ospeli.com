// Expert panel, 29 Nov (ospeli/ospeli#207 items 3, 4, 5 and 7).
// 3: the diagnostics notes write down the FHIR mapping, and the screen and the notes use one word,
//    "released" (the stored event keeps its name, diagnostics.result-validated: renaming it would
//    change stored data).
// 4: the diagnostics notes say who the manual taps are for, so they are not read as double entry.
// 5: the pharmacy notes map a request to FHIR Task (Ospeli holds no medicine, so not
//    MedicationRequest) and name MedicationDispense.whenPrepared and whenHandedOver.
// 7: pharmacy rule 1 keeps its time as an example and points to the discharges-before-noon decision.
// Both notes are marked for a person to check before publishing, so they live in docs/modules/, not
// under web/ (security run, 30 Nov: under web/ they went out with the site). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { REQUIRED_STEPS, STAGES } from '../../web/app/modules/diagnostics/logic.js';
import { GUIDE_RULES, ruleLateRequests } from '../../web/app/modules/pharmacy/logic.js';

const notes = (m) => {
  const f = new URL(`../../docs/modules/${m}.md`, import.meta.url);
  assert.ok(existsSync(f), `docs/modules/${m}.md exists`);
  return readFileSync(f, 'utf8');
};
const CHECK = /to be checked by a person before publishing/i;

test('diagnostics notes: the FHIR mapping, marked for a person to check', () => {
  const t = notes('diagnostics');
  assert.match(t, CHECK);
  for (const s of ['ServiceRequest', 'Specimen.collection.collected[x]', 'Specimen.receivedTime', 'Specimen.status = unsatisfactory', 'Specimen.condition', 'DiagnosticReport.issued'])
    assert.ok(t.includes(s), `names ${s}`);
  assert.match(t, /FHIR[^.]*planned, not built/i, 'says FHIR export is planned, not built');
});

test('diagnostics: one word, "released", on the screen and in the notes; the stored event keeps its name', () => {
  const t = notes('diagnostics');
  assert.equal(STAGES.released, 'Result released');
  assert.ok(t.includes('Result released'));
  assert.ok(t.includes('`diagnostics.result-validated`'), 'names the stored event');
  assert.match(t, /not renamed[^.]*stored/i, 'says why the stored event is not renamed');
  for (const s of REQUIRED_STEPS) assert.doesNotMatch(s, /validat/i, `screen step words use "released": ${s}`);
});

test('diagnostics notes: who the manual taps are for', () => {
  const t = notes('diagnostics');
  assert.match(t, /no (?:such|laboratory) system/i);
  assert.match(t, /cannot see/i);
  assert.match(t, /double entry/i);
});

test('pharmacy notes: Task, not MedicationRequest; the nearest standard times', () => {
  const t = notes('pharmacy');
  assert.match(t, CHECK);
  assert.match(t, /`Task`/);
  assert.match(t, /not[^.]*`MedicationRequest`/);
  assert.ok(t.includes('MedicationDispense.whenPrepared') && t.includes('whenHandedOver'));
  assert.match(t, /FHIR[^.]*planned, not built/i);
});

test('pharmacy rule 1: the time is an example, and the discharges-before-noon decision is named', () => {
  const basis = GUIDE_RULES.find((r) => r.id === 'late-requests').basis;
  assert.match(basis, /example, not evidence/i);
  assert.match(basis, /Discharges before noon/);
  assert.match(basis, /9 Nov 2026/);
  const DAY = 864e5, now = Date.parse('2026-11-20T20:00:00.000Z');
  const all = new Map();
  for (let i = 0; i < 6; i += 1) all.set(`p${i}`, { id: `p${i}`, kind: 'discharge', planned: 'this-afternoon', wardId: 'ward-x', raisedAt: new Date(now - i * DAY - 3600e3).toISOString() });
  const [s] = ruleLateRequests(all, { nowMs: now });
  assert.ok(s, 'the rule fires on late requests');
  assert.match(s.why, /for example after the morning round/);
  assert.equal(s.basis, basis);
});
