// #189 item 2: a step marked on the walk as done again is shown in its own words with its own
// total, and the CSV says so. From a real walk through the commands, then the result's own model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { stepsInSeconds } from '../../web/app/core/walk.js';
import { recordFromSteps, walkItems, extrasOf, csvOf } from '../../web/app/modules/result-data.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

test('a list step timed twice on a first walk: the second time is "done again", with its own total, never merged', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true, department: 'outpatients' });
  // List steps 2 and 3: step 1, "Arrived", is a one-tap moment since 1 Dec 2026 (#199 point 1). The walk is joined at the desk.
  x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(120); await x.tap('ospeli_walks_step_done');
  x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: 3 }); x.tick(300); await x.tap('ospeli_walks_step_done');
  // Sent back to the desk: the desk step again, 4 min.
  x.tick(180); await x.tap('ospeli_walks_step_start', { listStep: 2, picked: true }); x.tick(240); await x.tap('ospeli_walks_step_done');
  x.tick(5);
  const { mapId } = await x.tap('ospeli_walks_finish');
  const m = await x.tap('ospeli_maps_get', { mapId });
  const list = stepsInSeconds(m.today.steps);
  const rec = recordFromSteps(list, m.walk);
  const items = walkItems(list, rec);
  assert.deepEqual(items.map((i) => [i.name, i.marked, i.workSec]), [['Checked in at reception', false, 120], ['Seen by a nurse', false, 300], ['Checked in at reception', true, 240]]);
  const e = extrasOf(list, [rec]);
  assert.equal(e.words, '1 step done again');
  assert.deepEqual(e.marked.map((k) => [k.name, k.walk, k.workSec]), [['Checked in at reception', 1, 240]]);
  assert.deepEqual([e.againSec, e.againTimes], [240, 1], 'its own total: the second time only');
  const csv = dropClosing(csvOf({ title: m.title, department: 'outpatients', list, records: [rec], dateOf: () => '2026-11-16' })).trim().split('\r\n');
  const col = csv[0].split(',').indexOf('"done again"');
  // First row: "Arrived", the list step not tapped (the walk was joined at the desk), kept on the map in its place since #467 item 6 (#293).
  assert.deepEqual(csv.slice(1).map((l) => l.split(',')[col]), ['"no"', '"no"', '"no"', '"yes"']);
});

test('no step done again: no total and no words', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true, department: 'outpatients' });
  x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(120); await x.tap('ospeli_walks_step_done'); x.tick(5);
  const { mapId } = await x.tap('ospeli_walks_finish');
  const m = await x.tap('ospeli_maps_get', { mapId });
  const list = stepsInSeconds(m.today.steps);
  const e = extrasOf(list, [recordFromSteps(list, m.walk)]);
  assert.deepEqual([e.words, e.againSec, e.againTimes, e.marked.length], ['', 0, 0, 0]);
});
