// ospeli/ospeli#245 (split from #213, "not proven" item 2): an off-list step marked after the visit
// got no note in the walk-by-walk table. A list step after the visit says "after the visit, not in
// the totals" beside its name (Copy as text, Share and on screen); the off-list row now says the same,
// its cell says how long after the visit it started, and the walk's totals leave it out.
// Synthetic repeat walk at no real site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultTable, rowCellWords } from '../../web/app/modules/result-data.js';
import { resultModel, summaryOf } from '../../web/app/modules/result-view.js';

const list = [{ id: 's1', name: 'Arrived', role: 'Patient' }, { id: 's2', name: 'Scan', role: 'Imaging staff' }];
const rec = (id, extra) => ({ id, startedAt: '2026-12-01T09:00:00Z', steps: [
  { stepId: 's1', waitSec: 60, workSec: 120 },
  { stepId: 's2', waitSec: 300, workSec: 240 },
  ...(extra ? [{ name: 'Courier booked', role: 'Porter', waitSec: 900, workSec: 60, afterVisit: true }] : [])] });
const records = [rec('w1', false), rec('w2', true)];
const m = { id: 'map-1', title: 'Outpatient CT' };
const rg = { walks: [{ usable: true }, { usable: true }] };
const model = resultModel({ m, rg, records, list, day: () => 'Tue 1 Dec', clock: () => '09:00' });

test('#245: the off-list row after the visit is marked and its cell says "after the visit"', () => {
  const rows = resultTable(list, records);
  const extra = rows.find((r) => r.kind === 'extra');
  assert.ok(extra, 'the off-list step has its own row');
  assert.equal(extra.afterVisit, true, 'the row knows it is after the visit');
  assert.equal(rowCellWords(extra, extra.cells[1]), '15 min after the visit · took 1 min');
});

test('#245: Copy as text says "after the visit, not in the totals" on the off-list row, as on a list step', () => {
  const text = summaryOf({ model, headLines: ['Outpatient CT'], headline: 'Headline', totals: [], read: 'read' });
  const line = text.split('\n').find((l) => l.startsWith('  + Courier booked'));
  assert.ok(line, `a line for the off-list step:\n${text}`);
  assert.match(line, /^ {2}\+ Courier booked \(Porter, not on the list, after the visit, not in the totals\): – \| 15 min after the visit · took 1 min$/);
});

test('#245: the off-list step after the visit is out of the walk\'s bar and totals', () => {
  const w2 = model.walks[1];
  assert.equal(w2.elapsed, 60 + 120 + 300 + 240, 'start to finish is the visit only');
  assert.equal(w2.wait, 360);
  assert.equal(w2.work, 360);
  assert.ok(!w2.items.some((x) => x.name === 'Courier booked'), 'not a segment of the bar');
  assert.match(w2.after, /Courier booked started 15 min after the visit ended and took 1 min\. Not in the bar or the totals\./);
  assert.equal(model.walks[0].elapsed, w2.elapsed, 'the walks agree without it');
});
