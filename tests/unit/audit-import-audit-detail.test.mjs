// Audit (security and audit night): the import gate reads entities and events for personal details,
// but never the audit entries in the file (their target, detail or at). The trail's check codes have
// no secret, so a person can write a name, phone or record number into an entry and work the codes out
// again; the file passes and the text is stored. Since #406 this is also a way in for a file NOT
// marked synthetic (a site's own backup). Synthetic only: the values below are placeholders.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { canonical, sha256, GENESIS, verifyChain } from '../../web/app/core/audit.js';

async function ownPhone() {
  let t = Date.parse('2026-11-10T07:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await writeOwnSetup(core, ownDefaults(), { run: (name, input) => runCommand(core, name, input, { type: 'human', role: 'outpatient-manager' }) });
  return core;
}
const body = (e) => ({ seq: e.seq, at: e.at, actorRole: e.actorRole, actorType: e.actorType, agent: e.agent, via: e.via, device: e.device, action: e.action, target: e.target, detail: e.detail, prev: e.prev });
async function rehash(trail) {
  for (let i = 0; i < trail.length; i++) {
    trail[i].prev = i ? trail[i - 1].hash : GENESIS;
    trail[i].hash = await sha256(canonical(body(trail[i])));
  }
  return trail;
}

test('an own backup with a phone number and a titled name written into an audit entry is refused', async () => {
  const src = await ownPhone();
  await src.recordExport('outpatient-manager');
  const file = JSON.parse(JSON.stringify(await src.exportData()));
  assert.equal(file.synthetic, false, 'precondition: an own backup, not marked synthetic');
  file.audit[0].target = 'Dr Example';
  file.audit[0].detail = { ...(file.audit[0].detail || {}), note: 'call back on 555 0100 0199, MRN 1234567' };
  await rehash(file.audit);
  assert.deepEqual(await verifyChain(file.audit), { ok: true }, 'precondition: the re-coded trail self-checks');
  const fresh = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-11-11T07:00:00.000Z') });
  const errs = await fresh.validateImport(structuredClone(file));
  assert.ok(errs.length >= 1, 'validateImport should refuse personal details in the audit trail, as it does in events and entities');
});

test('control: the same note in an event is refused', async () => {
  const src = await ownPhone();
  await src.recordExport('outpatient-manager');
  const file = JSON.parse(JSON.stringify(await src.exportData()));
  const ev = file.events[0];
  ev.data = { ...(ev.data || {}), note: 'call back on 555 0100 0199, MRN 1234567' };
  const fresh = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-11-11T07:00:00.000Z') });
  const errs = await fresh.validateImport(structuredClone(file));
  assert.match(errs[0] || '', /personal details/);
});
