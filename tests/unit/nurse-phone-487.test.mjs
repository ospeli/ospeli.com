// #487 (SIM-1 layer 2 week 2): a phone whose role never combines (the clinic nurse) is not told to add
// the other phones' clinic taps; it is told the site lead's phone does. Every other role keeps the
// invitation word for word. Made-up site names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clinicScope, combinesFiles } from '../../web/app/core/clinic-pool.js';
const entities = [{ id: 's1', type: 'site', name: 'Main site' }, { id: 's2', type: 'site', name: 'Second site' }];
test('#487: only the clinic nurse is a role that does not combine', () => {
  assert.equal(combinesFiles('clinic-nurse'), false);
  for (const r of ['outpatient-manager', 'clinic-receptionist', 'booking-clerk', 'ops-manager', undefined]) assert.equal(combinesFiles(r), true, String(r));
});
test('#487: the scope words on a nurse phone name the site lead and drop the Data page invitation', () => {
  const lead = clinicScope({ entities, events: [] });
  const nurse = clinicScope({ entities, events: [], combines: false });
  assert.equal(lead.words, 'This phone only: it holds no clinic taps yet. To count both sites, add the other phones’ clinic taps on the Data page.');
  assert.equal(nurse.words, 'This phone only: it holds no clinic taps yet. Only the site lead’s phone adds the other phones’ files, to count both sites.');
  assert.equal(nurse.kind, 'phone');
});
