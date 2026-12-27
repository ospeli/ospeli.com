// ospeli/ospeli#182 (walk-first night 2), the words still left in core/walk.js: a time across walks
// never reads "at least under 1 min" and an "at least" time rounds down (item 1); the guide never
// says "on all 1 walks" (item 3); the guide's titles say a time by the one rounding rule, not
// "12 min 30 s" or "1 h 05" (item 4); and the guide's advice names the button the person has,
// "Walk the next patient", not "Walk it again" (item 5). Words only. Synthetic numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtRange, walkRanges, suggestWalk, suggestWalks } from '../../web/app/core/walk.js';
import { setup } from './walk-177-helper.mjs';

test('item 1: a time across walks never reads "at least under 1 min"; an "at least" time rounds down', () => {
  // A floor under a minute says what was seen.
  assert.equal(fmtRange({ min: 40, max: 150, n: 2, minAtLeast: true, maxAtLeast: true }, { count: false }), 'under 1 min seen to at least 2 min');
  assert.equal(fmtRange({ min: 20, max: 50, n: 2, maxAtLeast: true }), 'under 1 min seen (the same on both walks)');
  assert.equal(fmtRange({ min: 30, max: 30, n: 1, maxAtLeast: true }), 'under 1 min seen (1 walk)');
  // 2 min 30 s seen is at least 2 min, not 3 (core/durations.js: floor rounds down).
  assert.equal(fmtRange({ min: 150, max: 150, n: 1, maxAtLeast: true }), 'at least 2 min (1 walk)');
  for (const r of [{ min: 10, max: 59, n: 2, minAtLeast: true, maxAtLeast: true }, { min: 0, max: 0, n: 3, minAtLeast: true, maxAtLeast: true }]) {
    assert.doesNotMatch(fmtRange(r), /at least under/);
  }
  // A time seen in full keeps its rounding.
  assert.equal(fmtRange({ min: 2460, max: 3480, n: 3 }), '41 to 58 min');
});

// Two walks of one step list; only walk 1 waited 30 s or more before a step.
const LIST = [{ id: 'm-s1', name: 'Checked in' }, { id: 'm-s2', name: 'Scan' }];
const W1 = { id: 'w1', startedAt: '2026-11-20T09:00:00Z', finishedAt: '2026-11-20T09:10:00Z', steps: [{ stepId: 'm-s1', waitSec: 20, workSec: 60 }, { stepId: 'm-s2', waitSec: 400, workSec: 60 }] };
const W2 = { id: 'w2', startedAt: '2026-11-21T14:00:00Z', finishedAt: '2026-11-21T14:10:00Z', steps: [{ stepId: 'm-s1', waitSec: 5, workSec: 60 }, { stepId: 'm-s2', waitSec: 10, workSec: 60 }] };

test('item 3: where the longest wait fell is counted from the walks where the step happened, never "on all 1 walks"', () => {
  const rg = walkRanges(LIST, [W1, W2]);
  const g = suggestWalks(LIST, rg).find((s) => s.id === 'walks-longest');
  assert.doesNotMatch(g.title, /all 1 walks/);
  assert.equal(g.title, 'The longest wait was before “Scan” on 1 of 2 walks');
  // Both walks: unchanged.
  const both = walkRanges(LIST, [W1, { ...W2, steps: [W2.steps[0], { ...W2.steps[1], waitSec: 300 }] }]);
  assert.equal(suggestWalks(LIST, both).find((s) => s.id === 'walks-longest').title, 'The longest wait was before “Scan” on both walks');
});

test('item 4: the guide\'s titles say a time by the one rounding rule ("13 min", "1 h 5 min"), not "12 min 30 s" or "1 h 05"', () => {
  const steps = [
    { id: 'a', name: 'Checked in', role: 'Reception', wait: 13, work: 1, waitSec: 750, workSec: 60, plannedWait: true },
    { id: 'b', name: 'Scan', role: 'Radiographer', wait: 70, work: 2, waitSec: 4200, workSec: 120, waitNotSeenSec: 3900, interruptions: 1, interruptedWaitSec: 3900 },
  ];
  const g = suggestWalk(steps);
  const title = (id) => g.find((s) => s.id === id)?.title;
  assert.equal(title('walk-planned'), '1 wait is marked planned or required: 13 min');
  assert.equal(title('walk-not-seen'), '1 h 5 min of this walk was not seen');
  assert.equal(title('walk-interrupted'), '1 interruption on this walk: 1 h 5 min stood still');
  for (const sg of g) assert.doesNotMatch(sg.title, /\d+ h \d\d\b(?! min)|\d+ min \d+ s/, `"${sg.title}"`);
});

test('item 5: the guide says "Walk the next patient", the button the person has, never "Walk it again"', () => {
  const steps = [{ id: 'a', name: 'Checked in', role: 'Reception', wait: 2, work: 1, waitSec: 120, workSec: 60 }, { id: 'b', name: 'Scan', role: 'Radiographer', wait: 5, work: 2, waitSec: 300, workSec: 120 }];
  const all = [...suggestWalk(steps), ...suggestWalk(steps, { clockMoved: true }), ...suggestWalks(LIST, walkRanges(LIST, [W1, W2]))];
  for (const sg of all) assert.doesNotMatch(sg.text, /walk it again/i, `"${sg.text}"`);
  assert.match(suggestWalk(steps, { clockMoved: true })[0].text, /Your steps are kept\. Walk the next patient to get times you can use\./);
  assert.match(suggestWalk(steps).find((s) => s.id.startsWith('walk-wait-')).text, /Then walk the next patient on another day or at another time before changing anything\./);
  assert.match(suggestWalks(LIST, walkRanges(LIST, [W1, W2])).find((s) => s.id === 'walks-more').text, /^Walk the next patient on another day or at another hour\./);
  // A department that follows something else says so, as the button does.
  assert.match(suggestWalk(steps, { clockMoved: true, department: 'laboratory' })[0].text, /Walk the next sample to get times you can use\./);
  assert.match(suggestWalks(LIST, walkRanges(LIST, [W1, W2]), { department: 'pharmacy' }).find((s) => s.id === 'walks-more').text, /^Walk the next prescription on another day/);
});

test('item 5, through the command: a map walked in the laboratory says "Walk the next sample"', async () => {
  const { tick, tap } = await setup();
  await tap('ospeli_walks_start', { title: 'Blood test', department: 'laboratory', guidanceSeen: true });
  tick(120); await tap('ospeli_walks_step_start');
  tick(-3600); tick(60); await tap('ospeli_walks_step_done');
  const out = await tap('ospeli_walks_finish');
  const sugg = (await tap('ospeli_maps_suggest', { mapId: out.mapId })).suggestions;
  assert.match(sugg.find((s) => s.id === 'walk-clock').text, /Walk the next sample to get times you can use\./);
});
