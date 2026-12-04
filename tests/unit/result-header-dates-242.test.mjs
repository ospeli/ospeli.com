// ospeli/ospeli#242 (item 4 of #192): the Result header's date range on a map with two or more walks.
// An imported or older walk record can have no start time. With no walk carrying one, the header's
// range was made from Math.min() of nothing (an Invalid Date), and Intl threw "Invalid time value".
// The header now gets its dates from walksDatesText, which says nothing when there is no date.
// Synthetic walks only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walksDatesText, recordFromSteps } from '../../web/app/modules/result-data.js';
import { resultModel } from '../../web/app/modules/result-view.js';

const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const list = [{ id: 's1', name: 'Arrived', role: 'Patient' }, { id: 's2', name: 'Registered', role: 'Reception' }];
const steps = [{ stepId: 's1', waitSec: 0, workSec: 0, moment: true }, { stepId: 's2', waitSec: 120, workSec: 60 }];

test('no walk of a two-walk map has a start time: the header has no date range, and does not throw', () => {
  const walks = [{ n: 1, id: 'walk-001' }, { n: 2, id: 'walk-002', startedAt: 'not a time' }];
  let text;
  assert.doesNotThrow(() => { text = walksDatesText(walks, fmt); });
  assert.equal(text, '');
  assert.doesNotThrow(() => walksDatesText(walks));
  assert.doesNotMatch(walksDatesText(walks), /Invalid|NaN/);
});

test('the Result model for that map builds, with no "Invalid Date" or "NaN" in a walk\'s time', () => {
  const records = [recordFromSteps(steps, { id: 'walk-001' }), recordFromSteps(steps, { id: 'walk-002' })];
  const rg = { count: 2, walks: [{ n: 1, id: 'walk-001', usable: true }, { n: 2, id: 'walk-002', usable: true }] };
  const day = (iso) => fmt.format(new Date(iso)); const clock = (iso) => new Date(iso).toISOString().slice(11, 16);
  let model;
  assert.doesNotThrow(() => { model = resultModel({ m: { id: 'map-001', title: 'Outpatient CT', today: { steps: list } }, rg, records, list, day, clock }); });
  assert.equal(model.walks.length, 2);
  for (const w of model.walks) { assert.equal(w.when, ''); assert.doesNotMatch(JSON.stringify(w.when), /Invalid|NaN/); }
  assert.equal(walksDatesText(rg.walks, fmt), '');
});

test('dates still read as a range, or one day, where walks have start times; a walk without one is left out', () => {
  const range = walksDatesText([{ startedAt: '2026-11-17T09:00:00Z' }, { startedAt: '2026-11-19T09:00:00Z' }], fmt);
  assert.equal(range, fmt.formatRange(new Date('2026-11-17T09:00:00Z'), new Date('2026-11-19T09:00:00Z')));
  assert.match(range, /17\s*–\s*19 Nov 2026/);
  assert.equal(walksDatesText([{ startedAt: '2026-11-17T09:00:00Z' }, {}, { startedAt: '2026-11-17T15:00:00Z' }], fmt), '17 Nov 2026');
  // A formatter with no formatRange (an older browser) falls back to "a to b".
  const old = { format: (d) => fmt.format(d) };
  assert.equal(walksDatesText([{ startedAt: '2026-11-17T09:00:00Z' }, { startedAt: '2026-11-19T09:00:00Z' }], old), '17 Nov 2026 to 19 Nov 2026');
});
