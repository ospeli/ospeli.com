// ospeli/ospeli#259 point 2: the map's Download CSV says what the Result table says. A call logged on
// walk 1 as only a call, message or form is left out of later walks' lists; the table says "not on this
// walk" in walk 2's column, and so does the CSV's status, not "not timed". A list step walk 2 did
// leave untimed still says "not timed".
// Synthetic only: made-up lab steps, made-up seconds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvOf, CSV_HEAD } from '../../web/app/modules/result-data.js';

const list = [
  { id: 'a', name: 'Received in lab', role: 'Lab reception' },
  { id: 'c', name: 'Clinic phoned asking about sample', role: 'Lab reception', msg: true, inWait: true, typed: true },
  { id: 'b', name: 'Booked in', role: 'Lab reception' },
  { id: 'd', name: 'Tested', role: 'Lab scientist' },
];
const one = { id: 'w1', startedAt: '2026-11-16T09:00:00.000Z', finishedAt: '2026-11-16T09:10:00.000Z', steps: [
  { stepId: 'a', waitSec: 0, workSec: 30 }, { stepId: 'c', waitSec: 40, workSec: 20, inWait: true }, { stepId: 'b', waitSec: 30, workSec: 60 }, { stepId: 'd', waitSec: 30, workSec: 60 }], didNotHappen: [] };
const two = { id: 'w2', startedAt: '2026-11-16T10:00:00.000Z', finishedAt: '2026-11-16T10:10:00.000Z', steps: [
  { stepId: 'a', waitSec: 0, workSec: 30 }, { stepId: 'b', waitSec: 50, workSec: 60 }], didNotHappen: [], stoppedEarly: true, notTimed: ['d'] };

const statusOf = (body, walk, step) => {
  const rows = body.trim().split('\r\n').map((l) => l.split('","').map((c) => c.replace(/^"|"$/g, '')));
  const at = (k) => CSV_HEAD.indexOf(k);
  return rows.find((r) => r[at('walk number')] === String(walk) && r[at('step')] === step)?.[at('status')];
};

test('#259 point 2: the CSV says "not on this walk" for walk 1\'s call in walk 2, as the table does', () => {
  const body = csvOf({ title: 'Lab sample', department: 'Lab', list, records: [one, two], dateOf: (s) => s.slice(0, 10) });
  assert.equal(statusOf(body, 1, 'Clinic phoned asking about sample'), 'timed');
  assert.equal(statusOf(body, 2, 'Clinic phoned asking about sample'), 'not on this walk');
  assert.equal(statusOf(body, 2, 'Tested'), 'not timed', 'a list step walk 2 left untimed');
  // A call whose own wait a person marked planned stays a step on every list (#246 point 2): "not timed" as before.
  const planned = list.map((s) => (s.id === 'c' ? { ...s, plannedWait: true } : s));
  assert.equal(statusOf(csvOf({ title: 'Lab sample', department: 'Lab', list: planned, records: [one, two], dateOf: (s) => s.slice(0, 10) }), 2, 'Clinic phoned asking about sample'), 'not timed');
});
