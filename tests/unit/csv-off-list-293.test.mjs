// ospeli/ospeli#293, lead read of 6 Dec: the CSV called a first walk's step that was not on the list
// ("Form printed", offList) a list step on walk 2, where it was not timed: on list "yes", status
// "not timed". The screen shows it as not on the list ("+") on walk 1 and not on walk 2 ("–"), and
// walk 2's list leaves it out. The CSV says the same: walk 1's row says on list "no"; walk 2 has no
// list-step row for it. A list step not timed on walk 1 keeps its "not timed" row. Made-up steps and times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvOf, CSV_HEAD } from '../../web/app/modules/result-data.js';

const list = [
  { id: 'm-s1', name: 'Checked in at reception', role: 'Reception' },
  { id: 'm-s2', name: 'Seen by a nurse', role: 'Nurse' },
  { id: 'm-s3', name: 'Seen by a doctor', role: 'Doctor' },
  { id: 'm-s4', name: 'Form printed', role: 'Reception', offList: true },
  { id: 'm-s6', name: 'Test or scan done', role: 'Not set', notTimed: true },
  { id: 'm-s5', name: 'Medicines collected', role: 'Pharmacy staff' },
];
const step = (stepId, w = 60, h = 90) => ({ stepId, waitSec: w, workSec: h });
const walk1 = { id: 'w1', startedAt: '2026-12-04T09:00:00Z', steps: ['m-s1', 'm-s2', 'm-s3', 'm-s4', 'm-s5'].map((id) => step(id)), notTimed: ['m-s6'] };
const walk2 = { id: 'w2', startedAt: '2026-12-05T09:00:00Z', steps: ['m-s1', 'm-s2', 'm-s3', 'm-s6', 'm-s5'].map((id) => step(id)) };
const rows = csvOf({ title: 'Outpatients visit', department: 'Outpatients', list, records: [walk1, walk2], dateOf: (iso) => iso.slice(0, 10) })
  .trim().split('\r\n').slice(1).map((l) => [...l.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"')));
const col = (name) => CSV_HEAD.indexOf(name);
const of = (walk, name) => rows.filter((r) => r[col('walk number')] === String(walk) && r[col('step')] === name);

test('CSV (#293): a step not on the list is never called a list step, on walk 1 or walk 2', () => {
  assert.deepEqual(of(1, 'Form printed').map((r) => [r[col('on list')], r[col('status')]]), [['no', 'timed']]);
  assert.deepEqual(of(2, 'Form printed').map((r) => [r[col('on list')], r[col('status')]]), [], 'walk 2 has a row calling "Form printed" a list step');
  for (const r of rows.filter((x) => x[col('step')] === 'Form printed')) assert.equal(r[col('on list')], 'no');
});

test('CSV (#293): a list step not timed on walk 1 keeps its row, on the list, "not timed"; timed on walk 2', () => {
  assert.deepEqual(of(1, 'Test or scan done').map((r) => [r[col('on list')], r[col('status')]]), [['yes', 'not timed']]);
  assert.deepEqual(of(2, 'Test or scan done').map((r) => [r[col('on list')], r[col('status')]]), [['yes', 'timed']]);
});

// Lead read, smaller point: Before and after said "did not happen" where the walk-by-walk table says
// "not timed". It now uses the table's words: "did not happen" only where it was marked so on the walk.
test('Before and after (#293): a list step not timed on the before side says "not timed", as the table does', async () => {
  const { compareModel } = await import('../../web/app/modules/result-data.js');
  const rg = { walks: [{ usable: true, complete: true }, { usable: true, complete: true }] };
  const c = compareModel({ list, records: [walk1, walk2], rg, afterWalk: 1 });
  const r = c.rows.find((x) => x.kind === 'step' && x.stepId === 'm-s6');
  assert.equal(r.beforeText, 'not timed');
  assert.equal(r.diff.text, 'not timed before the change');
  const marked = compareModel({ list, records: [{ ...walk1, didNotHappen: ['m-s6'] }, walk2], rg, afterWalk: 1 }).rows.find((x) => x.stepId === 'm-s6' && x.kind === 'step');
  assert.equal(marked.beforeText, 'did not happen');
});
