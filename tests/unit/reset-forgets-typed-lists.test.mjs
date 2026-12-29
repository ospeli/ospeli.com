// Site faults, 28 Dec 2026: "Reset device data" ("Delete all Ospeli data on this device?") left two
// things on the phone: the list of weekly files added from other phones (week-pool.js WEEK_FILES_KEY)
// and the staff numbers typed per role under a walk's result (result-pace.js 'pace-staff'). Both
// point at maps and phones that the reset took away. Synthetic data only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { WEEK_FILES_KEY } from '../../web/app/core/week-pool.js';

test('Reset device data takes the weekly files list and the typed staff numbers too', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-12-28T15:00:00Z') });
  await core.setMeta(WEEK_FILES_KEY, [{ tag: 'phone-a', sites: ['site-1'], roles: ['clinic-receptionist'], savedAt: '2026-12-27T20:00:00Z' }]);
  await core.setMeta('pace-staff', { 'map-1': { 'clinic-receptionist': 2 } });
  await core.reset('outpatient-manager');
  assert.equal(await core.getMeta(WEEK_FILES_KEY, null), null, 'weekly files list gone');
  assert.equal(await core.getMeta('pace-staff', null), null, 'typed staff numbers gone');
});
