// ospeli/ospeli#228 (six-person audit, 2 Dec 2026): one rounding rule for a wait everywhere on the
// Result. A step's row said "wait 2 min" while the headline said "Longest wait: 1 min 31 s" for the
// same wait. The rule is result-words.js waitWords: seconds under 5 minutes, whole minutes from 5
// minutes up. Synthetic walks made with the core's own functions; made-up step names and times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newWalk, stepStart, stepDone, nameLast, recordFromWalk, mapStepsFromWalk, stepsInSeconds, longestWaits, walkRanges } from '../../web/app/core/walk.js';
import { recordFromSteps, walkItems, resultTable, rowCellWords, cellWords, walksLongest, stepSpans } from '../../web/app/modules/result-data.js';
import { longestOneWalk, longestWalks, waitWords, waitAmount, longestAmount, rangeWords } from '../../web/app/modules/result-words.js';
import { longestLine } from '../../web/app/modules/result-view.js';

const T0 = Date.parse('2026-12-02T09:00:00Z');
const at = (sec) => new Date(T0 + sec * 1000).toISOString();
const NAMES = [['Arrived', 'Patient'], ['Registered', 'Reception'], ['Seen', 'Nurse'], ['Left', 'Patient']];
function walkOf(steps, { start = 0, plan = null, id = 'walk-001' } = {}) {
  const w = newWalk({ id, title: 'Clinic visit', at: at(start), role: 'ops-manager', ...(plan ? { plan, repeatOf: 'map-001', walkNo: 2 } : {}) });
  let t = start;
  steps.forEach(([wait, work], i) => { t += wait; stepStart(w, at(t)); t += work; stepDone(w, at(t)); if (!plan) nameLast(w, { name: NAMES[i][0], role: NAMES[i][1] }); });
  return { w, finishedAt: at(t) };
}
// The longest wait is 91 s, before "Seen"; another wait of 75 s, before "Registered", is not the longest.
const ONE = [[0, 60], [75, 120], [91, 240], [30, 30]];
const words91 = '1 min 31 s';

test('#228: the rule itself: seconds under 10 minutes (#430, was 5), whole minutes from 10 minutes up', () => {
  assert.deepEqual([45, 91, 150, 299, 300, 330, 599, 600, 630, 3700].map((s) => waitWords(s)), ['45 s', words91, '2 min 30 s', '4 min 59 s', '5 min', '5 min 30 s', '9 min 59 s', '10 min', '11 min', '1 h 2 min']);
});

test('#228: a 91 s wait reads the same in its row, the headline, the line under the bar and Copy as text', () => {
  const { w, finishedAt } = walkOf(ONE);
  const steps = mapStepsFromWalk({ ...w, finishedAt }, 'map-001');
  const inSec = stepsInSeconds(steps);
  const rec = recordFromSteps(inSec, { id: 'walk-001', startedAt: at(0), finishedAt });
  // The headline.
  const head = longestOneWalk(longestWaits(inSec));
  assert.equal(head.text, `${words91} before “Seen”`);
  // The table row (the same words go into Copy as text), with or without the longest mark on it.
  const rows = resultTable(steps, [rec]);
  const seen = rows.find((r) => r.name === 'Seen');
  assert.equal(rowCellWords(seen, seen.cells[0]), `wait ${words91} · 4 min`);
  assert.equal(cellWords({ ...seen.cells[0], longest: true }), `wait ${words91} · 4 min`);
  // A wait that is not the longest follows the same rule.
  const reg = rows.find((r) => r.name === 'Registered');
  assert.equal(rowCellWords(reg, reg.cells[0]), 'wait 1 min 15 s · 2 min');
  // The line under the walk's bar.
  assert.equal(longestLine(walkItems(steps, rec), [2]), `Longest wait: ${words91} before “Seen”`);
  // The step's row in Edit map: longest or not, the same words.
  const s = inSec.find((x) => x.name === 'Seen');
  assert.equal(longestAmount(s), words91);
  assert.equal(waitAmount(s), words91);
  assert.equal(waitAmount(inSec.find((x) => x.name === 'Registered')), '1 min 15 s');
});

test('#228: two walks: a step\'s wait across the walks reads in the headline\'s words', () => {
  const first = walkOf([[0, 60], [40, 120], [91, 240], [30, 30]]);
  const steps = mapStepsFromWalk({ ...first.w, finishedAt: first.finishedAt }, 'map-001');
  const list = steps.map(({ id, name, role }) => ({ id, name, role }));
  const second = walkOf([[0, 60], [40, 120], [95, 240], [30, 30]], { start: 86400, plan: list, id: 'walk-002' });
  const records = [recordFromWalk(first.w, { finishedAt: first.finishedAt, mapId: 'map-001' }), recordFromWalk(second.w, { finishedAt: second.finishedAt, mapId: 'map-001' })];
  const rg = walkRanges(list, records);
  const head = longestWalks(walksLongest(list, records, rg));
  assert.equal(head.text, '1 min 31 s to 1 min 35 s before “Seen”, on both walks');
  // Edit map's step row reads the same span with the same rule (process.js waitOf: rangeWords fine).
  const sp = stepSpans(list, records).get(list[2].id);
  assert.equal(rangeWords(sp.wait, { fine: true }), '1 min 31 s to 1 min 35 s');
  // Each walk's cell.
  const row = resultTable(list, records).find((r) => r.name === 'Seen');
  assert.deepEqual(row.cells.map((c) => rowCellWords(row, c)), [`wait ${words91} · 4 min`, 'wait 1 min 35 s · 4 min']);
});
