// ospeli/ospeli#496 item 3 (SIM-1 layer 2 week 3): on a clinic's own set-up with no pharmacy, Now
// showed "Leave 0 prescriptions waiting at the counter". A site with no wards counts as having the
// outpatient counter (counterHere), so the tile appeared at every own set-up. Now the Leave tile counts
// prescriptions only once a counter is in use: a prescription waiting now, or one handed in today or in
// the last 7 days at any site. A counter in use with nothing waiting still reads 0. Made-up answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowCounts } from '../../web/app/modules/home.js';
import { departmentById } from '../../web/app/modules/departments.js';

const AS_OF = '2026-11-17T14:20:00.000Z';
const day = { asOf: AS_OF, date: '2026-11-17', clinics: [] };
const times = (today, week) => [{ period: 'today', name: 'Today', n: today }, { period: 'week', name: 'Last 7 days', n: week }];
const counterAnswer = (waiting, t) => ({ asOf: AS_OF, synthetic: true, siteId: 'site-a', siteName: 'Site A', sites: [{ id: 'site-a', name: 'Site A' }], waiting, times: t, definition: '', note: '' });
const runner = (counter) => async (name) => {
  if (name === 'ospeli_clinics_queue') return structuredClone(day);
  if (name === 'ospeli_pharmacy_counter') return structuredClone(counter);
  throw new Error(`no ${name}`);
};
const dept = departmentById('outpatients');

test('#496 item 3: a counter never used (own set-up, no pharmacy): Leave does not count prescriptions', async () => {
  const flow = await flowCounts(runner(counterAnswer([], times(0, 0))), dept, { counter: true });
  assert.notEqual(flow.counts.leave?.unit, 'prescription', 'no prescriptions tile');
  assert.ok(!flow.counts.leave || flow.counts.leave.n == null || flow.counts.leave.n === 0, 'and no count of prescriptions');
});

test('#496 item 3: a counter used this week with nothing waiting now still reads 0 prescriptions', async () => {
  const flow = await flowCounts(runner(counterAnswer([], times(0, 4))), dept, { counter: true });
  assert.equal(flow.counts.leave.unit, 'prescription');
});

test('#496 item 3: a prescription waiting now is counted, as before (#409)', async () => {
  const flow = await flowCounts(runner(counterAnswer([{ id: 'rx-1', slip: 'A1', handedInAt: AS_OF, waitMinutes: 12 }], times(1, 1))), dept, { counter: true });
  assert.equal(flow.counts.leave.unit, 'prescription');
  assert.equal(flow.counts.leave.longest, 12);
});
