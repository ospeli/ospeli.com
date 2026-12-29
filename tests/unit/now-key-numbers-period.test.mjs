// Night list 2 item 2 (29 Dec): Now's line over Key numbers read "Last 7 days" above every tile, but
// bed occupancy, open work orders and late work orders are each counted at one moment (their own
// definitions say "at the time shown"). The line names those tiles, as the bed board's line does
// since 70f1527a, and says the others cover the last 7 days.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyNumbersPeriod } from '../../web/app/modules/home.js';
import { KPIS } from '../../web/app/core/kpi.js';

const all = KPIS.map((k) => k.id);

test('night list 2 item 2: the line names each tile counted at one moment', () => {
  assert.equal(keyNumbersPeriod(all),
    'Bed occupancy, open work orders and late work orders are counts now; the others cover the last 7 days. '
    + 'All are calculated from the event log. Tap a number to see how it is defined.');
});

test('night list 2 item 2: the order of the tiles (owner first) does not change the line', () => {
  const ownerFirst = ['open-work-orders', 'overdue-work-orders', ...all.filter((id) => !/work-orders/.test(id))];
  assert.equal(keyNumbersPeriod(ownerFirst), keyNumbersPeriod(all));
});

test('night list 2 item 2: one such tile reads "is a count now"; none keeps the 7-day line', () => {
  assert.match(keyNumbersPeriod(['occupancy', 'alos']), /^Bed occupancy is a count now; the others cover the last 7 days\./);
  assert.match(keyNumbersPeriod(['alos', 'bed-turnaround']), /^Last 7 days, calculated from the event log\./);
});
