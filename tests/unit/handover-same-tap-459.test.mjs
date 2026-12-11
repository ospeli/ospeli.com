// ospeli/ospeli#459 point 4 (security and audit, 10 Dec): two taps of "Give handover" by the same role
// at the same moment were both kept. The same-tap check read the last handover before the write, so
// both taps saw none. Fix: the check is made again inside appendChecked, on the log at the write.
// done_when (point 4): two `give` calls by one role in one Promise.all leave one handover.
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

test('#459 point 4: two taps by one role at the same moment leave one handover; the second answers again', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'hospital' });
  const give = () => runCommand(core, 'ospeli_handover_give', { department: 'outpatients' }, person('ops-manager'));
  const [a, b] = await Promise.all([give(), give()]);
  assert.equal(a.status, 'done'); assert.equal(b.status, 'done');
  const raw = await core.events({ type: HANDOVER_EVENT });
  assert.equal(raw.length, 1, 'one handover event written');
  assert.equal(deriveHandovers(raw).length, 1);
  assert.equal(a.id, b.id, 'both taps answer the same handover');
  assert.equal([a.again, b.again].filter(Boolean).length, 1, 'exactly one tap is the repeat');
  const audit = (await core.auditLog()).filter((e) => e.action === 'handover.given');
  assert.equal(audit.length, 1, 'one audit entry');
});

test('#459 point 4: two roles, or two departments, at the same moment are still both kept', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'hospital' });
  const [a, b, c] = await Promise.all([
    runCommand(core, 'ospeli_handover_give', { department: 'outpatients' }, person('ops-manager')),
    runCommand(core, 'ospeli_handover_give', { department: 'outpatients' }, person('ward-nurse')),
    runCommand(core, 'ospeli_handover_give', { department: 'wards' }, person('ops-manager')),
  ]);
  assert.equal(new Set([a.id, b.id, c.id]).size, 3);
  assert.equal((await core.events({ type: HANDOVER_EVENT })).length, 3);
});
