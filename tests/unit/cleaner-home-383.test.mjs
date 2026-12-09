// ospeli/ospeli#383 (hospitality re-review, 6 Dec): a cleaner at Example Polyclinic has a role home,
// "My team's jobs" (the cleaning board), with a short menu of 3 pages or fewer; and the polyclinic's
// task board leaves out the bed turnaround and transport measures (no beds, no transport team's
// moves to measure there). Example General Hospital is as before. Synthetic example sites only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ROLE_HOME } from '../../web/app/modules/departments.js';
import { roleHome, coldOpenHash } from '../../web/app/modules/role-home.js';

const END = '2026-11-10T14:00:00.000Z'; // a Tuesday, 10:00 at the example sites
const BED = 'support-bed-turnaround';
const TRANSPORT = 'porter-request-to-done';

test('done_when 1 (rules): the cleaner at Example Polyclinic opens on the cleaning board, with 3 pages or fewer', () => {
  const r = roleHome('polyclinic', 'cleaner');
  assert.ok(r, 'the cleaner has a role home at the polyclinic');
  assert.equal(r.first, 'support', 'first screen: Cleaning and transport (My team\'s jobs), not Now');
  assert.match(r.firstName, /My team's jobs/);
  assert.ok(r.menu.length >= 1 && r.menu.length <= 3, `the cleaner's menu has ${r.menu.length} pages: ${r.menu}`);
  assert.ok(ROLE_HOME.polyclinic.cleaner.menu.length <= 3, 'the setting itself is short');
  assert.equal(r.menu[0], 'support');
  for (const id of ['beds', 'maternity', 'critical-care', 'clinics', 'transfers']) assert.ok(!r.menu.includes(id), `no ${id} in the cleaner's menu`);
  for (const hash of ['', '#', '#/']) assert.equal(coldOpenHash('polyclinic', 'cleaner', hash), '#/support');
  assert.equal(coldOpenHash('polyclinic', 'cleaner', '#/home'), null, 'an address naming Now is kept');
  // The hospital is as before: the cleaner there has no role home.
  assert.equal(roleHome('hospital', 'cleaner'), null);
  assert.equal(coldOpenHash('hospital', 'cleaner', ''), null);
});

async function overview(example) {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, ...(example ? { example } : {}) });
  return runCommand(core, 'ospeli_support_overview', { format: 'short' }, { type: 'human', role: 'ops-manager' });
}

test('done_when 2 (data): at Example Polyclinic the task board\'s measures have no bed turnaround or transport measure', async () => {
  const ov = await overview('polyclinic');
  assert.ok(Array.isArray(ov.taskKpis) && ov.taskKpis.length >= 1, `taskKpis: ${ov.taskKpis}`);
  assert.ok(!ov.taskKpis.includes(BED), 'no bed turnaround on the polyclinic board');
  assert.ok(!ov.taskKpis.includes(TRANSPORT), 'no transport measure on the polyclinic board');
  assert.ok(ov.taskKpis.includes('cleanliness-audit-score'), 'the cleaning audit stays');
});

test('Example General Hospital keeps all three job measures on the task board', async () => {
  const ov = await overview(null);
  assert.deepEqual(ov.taskKpis, [BED, TRANSPORT, 'cleanliness-audit-score']);
});
