// Audit (security and audit night): ospeli_handover_give picks its id (ho-0000N) from a read made
// before the write, then appends with core.appendEvent (not appendChecked), so two handovers given
// at the same moment (two tabs, or the outpatients desk and the wards desk on one device) both take
// the same id. deriveHandovers keeps only the first event with an id, so the second handover is
// silently lost: its department reads "no handover recorded yet" though a person tapped it.
// Fixed clock; synthetic example data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { deriveHandovers, HANDOVER_EVENT } from '../../web/app/core/handover.js';

const END = '2026-12-04T19:00:00.000Z';
const person = (role) => ({ type: 'human', role });

test('two handovers given at the same moment are both kept, with different ids', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'hospital' });
  const [a, b] = await Promise.all([
    runCommand(core, 'ospeli_handover_give', { department: 'outpatients' }, person('ops-manager')),
    runCommand(core, 'ospeli_handover_give', { department: 'wards' }, person('ward-nurse')),
  ]);
  assert.equal(a.status, 'done'); assert.equal(b.status, 'done');
  const raw = await core.events({ type: HANDOVER_EVENT });
  assert.equal(raw.length, 2, 'two handover events written');
  assert.notEqual(a.id, b.id, 'two handovers, two ids');
  const kept = deriveHandovers(raw);
  assert.equal(kept.length, 2, 'both handovers are read back');
  const now = await runCommand(core, 'ospeli_handover_now', { department: 'wards' }, person('ward-nurse'));
  assert.notEqual(now.last, null, 'the wards handover a person tapped is found');
});
