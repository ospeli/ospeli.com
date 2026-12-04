// Security and audit, 3 Dec (night 10): the second half of ospeli/ospeli#174 in its smallest form.
// Copy to tests/unit/ in ospeli.com to run. FAILS on ospeli.com main (3 Dec).
// Two Cores over one storage stand for two tabs. One imports a file; the other, which has not yet
// heard about it (in a browser: a change already on its way when the import started), writes one
// change. The storage accepts the entry because its number is free, but it was built on the trail
// that the import replaced, so the trail now fails its own check.
// Wanted: the storage refuses an entry that was not built on the store's present last entry (in the
// same transaction as the write), the core reads the tail again and builds the entry on the new trail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

const END = '2026-11-06T18:00:00.000Z';
const coo = { type: 'human', role: 'coo' };

test('#174: a change from a tab that has not heard of an import is built on the new trail, not the replaced one', async () => {
  let t = Date.parse(END);
  const adapter = new MemoryAdapter();
  const clock = () => new Date(t += 1000);
  const a = await Core.open({ adapter, clock });
  await loadHospital(a, { end: END });
  const file = await a.exportData();
  // More history after the export, so the trail on the device is longer than the one in the file.
  for (let i = 0; i < 6; i += 1) await runCommand(a, 'ospeli_agents_set_access', { allowed: i % 2 === 0 }, coo);
  const b = await Core.open({ adapter, clock }); // the second tab, up to date as of now
  await a.importData(file, 'coo');
  // The second tab's change, made on what it last saw.
  await runCommand(b, 'ospeli_agents_set_access', { allowed: true }, coo);
  const check = await a.verifyAudit();
  assert.equal(check.ok, true, `the trail fails its own check: ${JSON.stringify(check)}`);
});
