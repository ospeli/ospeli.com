// ospeli/ospeli#124 item 5 (panel night list, 28 Dec 2026, item 9): the map's CSV adds, after its
// existing columns and in their order, each step's start and end as seconds from the walk's start,
// "time unsure", when each note was made (seconds into the wait) and whether the walk's clock moved.
// A closing row says what every time is: "Each time is the moment the observer tapped." Offsets
// only: no clock time beyond the walk's date, which the file already had, and no words.
// A record saved before these fields leaves the new cells empty. Synthetic walks; made-up names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newWalk, stepStart, stepDone, nameLast, noteWait, setUnsure, recordFromWalk, mapStepsFromWalk, stepsInSeconds, recordFromMap, dropStaleSeconds } from '../../web/app/core/walk.js';
import { csvOf, CSV_HEAD, recordFromSteps, CSV_CLOSING } from '../../web/app/modules/result-data.js';

const T0 = Date.parse('2026-12-28T09:00:00Z');
const at = (sec) => new Date(T0 + sec * 1000).toISOString();
const NAMES = [['Checked in', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor']];
function walkOf(steps, { unsure = [] } = {}) {
  const w = newWalk({ id: 'walk-001', title: 'Visit', at: at(0), role: 'ops-manager' });
  let t = 0;
  steps.forEach(([wait, work, notes = []], i) => {
    for (const n of notes) noteWait(w, at(t + n));
    t += wait; stepStart(w, at(t)); t += work; stepDone(w, at(t));
    nameLast(w, { name: NAMES[i][0], role: NAMES[i][1] });
    if (unsure.includes(i)) setUnsure(w, { on: true });
  });
  return { w, finishedAt: at(t) };
}
const ONE = [[60, 120], [600, 240, [240, 500]], [300, 180]];
// The columns the file had before (#219, #430, #445 …): they keep their names and their order.
const BEFORE = ['map', 'department', 'walk number', 'walk date', 'step order', 'step', 'role', 'on list', 'wait seconds', 'hands-on seconds', 'not-seen seconds', 'interrupted count', 'stood still seconds (not in wait seconds)', 'done again', 'status', 'walk usable', 'before or after the change', 'change mark moved on', 'change mark', 'walk waiting in all seconds (waits plus stood still)', 'walk waiting in all as the Result says it', 'after the visit', 'moment', 'noted during the wait', 'only a call, message or form', 'name from', 'role from', 'wait reason (recorded on the walk)', 'last stop reason (recorded on the walk)', 'step name typed'];
const ADDED = ['step start (seconds from walk start)', 'step end (seconds from walk start)', 'time unsure', 'noted at (seconds into the wait)', 'clock moved'];
const parse = (text) => text.trimEnd().split('\r\n').map((l) => l.slice(1, -1).split('","'));
const csv = (records, list) => csvOf({ title: 'Visit', department: 'Outpatients', list, records, dateOf: (iso) => iso.slice(0, 10) });

test('#124 item 5: the new columns come after every existing one, which keep their order', () => {
  assert.deepEqual(CSV_HEAD.slice(0, BEFORE.length), BEFORE);
  assert.deepEqual(CSV_HEAD.slice(BEFORE.length), ADDED);
});

test('#124 item 5: each step\'s start and end in seconds from the walk start, time unsure, noted at and clock moved', () => {
  const { w, finishedAt } = walkOf(ONE, { unsure: [1] });
  const rec = recordFromWalk(w, { finishedAt, mapId: 'map-001' });
  assert.deepEqual(rec.steps.map((s) => [s.startSec, s.endSec]), [[60, 180], [780, 1020], [1320, 1500]], 'the record keeps the offsets');
  const list = mapStepsFromWalk({ ...w, finishedAt }, 'map-001');
  const rows = parse(csv([rec], list));
  const col = (name) => CSV_HEAD.indexOf(name);
  const body = rows.slice(1, -1);
  assert.equal(body.length, 3);
  assert.deepEqual(body.map((r) => r[col('step start (seconds from walk start)')]), ['60', '780', '1320']);
  assert.deepEqual(body.map((r) => r[col('step end (seconds from walk start)')]), ['180', '1020', '1500']);
  assert.deepEqual(body.map((r) => r[col('time unsure')]), ['no', 'yes', 'no']);
  assert.deepEqual(body.map((r) => r[col('noted at (seconds into the wait)')]), ['', '240; 500', '']);
  assert.deepEqual(body.map((r) => r[col('clock moved')]), ['no', 'no', 'no']);
  assert.deepEqual(body.map((r) => r.length), [CSV_HEAD.length, CSV_HEAD.length, CSV_HEAD.length]);
  // No clock time anywhere in the rows: the walk's date only, as before.
  assert.doesNotMatch(body.flat().join(' '), /\d{1,2}:\d{2}/);
});

test('#124 item 5: the closing row says what every time is', () => {
  const { w, finishedAt } = walkOf(ONE);
  const rec = recordFromWalk(w, { finishedAt, mapId: 'map-001' });
  const text = csv([rec], mapStepsFromWalk({ ...w, finishedAt }, 'map-001'));
  assert.equal(CSV_CLOSING, 'Each time is the moment the observer tapped.');
  assert.ok(text.endsWith('"Each time is the moment the observer tapped."\r\n'), text.slice(-80));
  assert.equal(parse(text).at(-1).length, 1, 'one cell, so no spreadsheet reads it as a step');
});

test('#124 item 5: a one-walk map\'s file reads the map\'s steps; a time changed by hand leaves its offsets empty', () => {
  const { w, finishedAt } = walkOf(ONE, { unsure: [2] });
  const steps = mapStepsFromWalk({ ...w, finishedAt }, 'map-001');
  steps[0].wait = 3; // changed by hand on the map
  dropStaleSeconds(steps);
  assert.equal(steps[0].startSec, undefined, 'its offsets go with its seconds');
  const rec = recordFromSteps(stepsInSeconds(steps), { id: 'walk-001', startedAt: at(0), finishedAt });
  const rows = parse(csv([rec], steps)).slice(1, -1);
  const col = (name) => CSV_HEAD.indexOf(name);
  assert.deepEqual(rows.map((r) => r[col('step start (seconds from walk start)')]), ['', '780', '1320']);
  assert.deepEqual(rows.map((r) => r[col('time unsure')]), ['no', 'no', 'yes']);
});

test('#124 item 5: an older record (before these fields) leaves the new cells empty, and a clock that moved back says so', () => {
  const { w, finishedAt } = walkOf(ONE);
  const steps = mapStepsFromWalk({ ...w, finishedAt }, 'map-001');
  const bare = steps.map(({ startSec, endSec, notedAtSec, unsure, ...s }) => s);
  const old = { ...recordFromMap({ walk: { id: 'walk-001', startedAt: at(0), finishedAt, guidanceSeen: true }, today: bare }), clockMoved: true };
  const rows = parse(csv([old], bare)).slice(1, -1);
  const col = (name) => CSV_HEAD.indexOf(name);
  assert.deepEqual(rows.map((r) => [r[col('step start (seconds from walk start)')], r[col('step end (seconds from walk start)')], r[col('noted at (seconds into the wait)')]]), [['', '', ''], ['', '', 'not recorded'], ['', '', '']], 'a count with no offsets says so');
  assert.deepEqual(rows.map((r) => r[col('time unsure')]), ['no', 'no', 'no']);
  assert.deepEqual(rows.map((r) => r[col('clock moved')]), ['yes', 'yes', 'yes']);
});

test('#124 item 5: a list step not timed on a walk has empty new cells except the walk\'s clock', () => {
  const { w, finishedAt } = walkOf(ONE);
  const list = mapStepsFromWalk({ ...w, finishedAt }, 'map-001');
  const rec = recordFromWalk(w, { finishedAt, mapId: 'map-001' });
  const missing = { ...rec, steps: rec.steps.filter((s, i) => i !== 1) };
  const rows = parse(csv([missing], list)).slice(1, -1);
  const tail = rows[1].slice(BEFORE.length);
  assert.equal(rows[1][CSV_HEAD.indexOf('status')], 'not timed');
  assert.deepEqual(tail, ['', '', '', '', 'no']);
});
