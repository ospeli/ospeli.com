// ospeli/ospeli#293 (design audit 10 Dec 2026): one number per list step. core/walk-order.js listNumber
// is the one place a step's number is worked out; the Result's items (walkItems) and the CSV's
// "step order" use it, so a list step that did not happen never renumbers the steps after it.
// Synthetic imaging list and times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listNumber, listNumberWord } from '../../web/app/core/walk-order.js';
import { walkItems, csvOf } from '../../web/app/modules/result-data.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const NAMES = ['Arrived', 'Registered', 'Safety questions', 'Cannula or prep', 'Scan', 'Recovery', 'Left'];
const list = NAMES.map((name, i) => ({ id: `m-s${i + 1}`, name, role: 'Imaging staff' }));
const ids = list.map((s) => s.id);

test('listNumber: a list step keeps its place on the list; a step not on the list has none', () => {
  assert.equal(listNumber({ listStep: 5 }), 5, 'a repeat walk\'s step, as the walk shows it');
  assert.equal(listNumber({ n: 4, listStep: 5 }), 5, 'never the order it happened in');
  assert.equal(listNumber({ stepId: 'm-s7' }, ids), 7, 'a record\'s step, by the saved list');
  assert.equal(listNumber({ stepId: null, name: 'Form printed' }, ids), null);
  assert.equal(listNumber({ n: 3 }), null);
  assert.equal(listNumberWord(5), '5');
  assert.equal(listNumberWord(null), '+');
});

// Walk 2: steps 4 and 6 did not happen; a step not on the list after Scan.
const W2 = { id: 'w2', startedAt: '2026-12-09T11:30:00Z', finishedAt: '2026-12-09T11:50:00Z', didNotHappen: ['m-s4', 'm-s6'],
  steps: [{ stepId: 'm-s1', waitSec: 0, workSec: 0, moment: true }, { stepId: 'm-s2', waitSec: 60, workSec: 90 }, { stepId: 'm-s3', waitSec: 60, workSec: 90 },
    { stepId: 'm-s5', waitSec: 97, workSec: 500 }, { stepId: null, name: 'Form printed', role: 'Reception', waitSec: 20, workSec: 40 }, { stepId: 'm-s7', waitSec: 30, workSec: 0, moment: true }] };

test('the Result\'s items number each step by the list, "+" for a step not on the list', () => {
  assert.deepEqual(walkItems(list, W2).map((x) => [x.num, x.name]), [['1', 'Arrived'], ['2', 'Registered'], ['3', 'Safety questions'], ['5', 'Scan'], ['+', 'Form printed'], ['7', 'Left']]);
});

test('CSV "step order": the list number, the steps that did not happen in their place, "not on the list" for a step that is not', () => {
  const csv = dropClosing(csvOf({ title: 'Outpatient CT', department: 'Imaging', list, records: [W2], dateOf: (iso) => iso.slice(0, 10) }));
  const lines = csv.trimEnd().split('\r\n').map((l) => l.match(/"(?:[^"]|"")*"/g).map((f) => f.slice(1, -1)));
  const col = (n) => lines[0].indexOf(n);
  assert.deepEqual(lines.slice(1).map((l) => [l[col('step order')], l[col('step')], l[col('status')]]), [
    ['1', 'Arrived', 'timed'], ['2', 'Registered', 'timed'], ['3', 'Safety questions', 'timed'], ['4', 'Cannula or prep', 'did not happen'],
    ['5', 'Scan', 'timed'], ['not on the list', 'Form printed', 'timed'], ['6', 'Recovery', 'did not happen'], ['7', 'Left', 'timed']]);
});
