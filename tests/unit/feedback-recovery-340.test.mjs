// Pilot pack P10, ospeli/ospeli#340: service recovery.
// - A complaint cannot close without a follow-up date (today or later, site local) and the role that
//   follows it up (a role from the module's owner roles, never a person). The refusal is in plain
//   words and nothing is written to the log. A complaint withdrawn by the person has nothing to
//   follow up with them, so it closes as before.
// - "Sorted out on the spot" asks what was done; the answer is checked like a note and kept with it.
// - The same refusals hold for the command an agent or a dry run reaches (precheck).
// - Records closed before this change still read: the follow-up and what was done are null.
// Synthetic hospital only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import * as L from '../../web/app/modules/feedback/logic.js';
import * as pack from '../../web/app/modules/feedback/commands.js';

const END = '2026-11-16T15:00:00.000Z'; // Monday, 11:00 site time (four hours behind UTC)
const LOG = 'ospeli_experience_complaint_log';
const UPD = 'ospeli_experience_record_update';
const GET = 'ospeli_experience_record_get';
const human = (role) => ({ type: 'human', role });
const run = (core, name, input, role) => runCommand(core, name, input, human(role));
const code = (c, re) => (err) => err instanceof CommandError && err.code === c && (!re || re.test(err.message));
const REFUSED = /^Add a follow-up date and who follows it up before closing\b/;

async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadSyntheticHospital(core, { end: END });
  t += 60e3;
  return core;
}
async function repliedComplaint(core) {
  const { recordId } = await run(core, LOG, { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting' }, 'receptionist');
  await run(core, UPD, { recordId, step: 'reply', channel: 'letter' }, 'patient-liaison');
  return recordId;
}
const count = async (core) => (await core.events()).length;

test('#340 closing a complaint with no follow-up date or no owner role is refused in plain words; nothing is written', async () => {
  const core = await site();
  const id = await repliedComplaint(core);
  const n = await count(core);
  for (const extra of [{}, { followUpDate: '2026-11-20' }, { followUpRole: 'ward-nurse' }]) {
    await assert.rejects(run(core, UPD, { recordId: id, step: 'close', outcome: 'resolved', ...extra }, 'patient-liaison'), code('invalid-input', REFUSED), JSON.stringify(extra));
  }
  assert.equal(await count(core), n, 'nothing written to the log');
  assert.equal((await run(core, GET, { recordId: id }, 'patient-liaison')).record.stage, 'replied');
});

test('#340 the follow-up date is today or later, a real date; the role is one of the module\'s roles', async () => {
  const core = await site();
  const id = await repliedComplaint(core);
  const n = await count(core);
  await assert.rejects(run(core, UPD, { recordId: id, step: 'close', outcome: 'resolved', followUpDate: '2026-11-15', followUpRole: 'ward-nurse' }, 'patient-liaison'), code('invalid-input', /today or later/));
  await assert.rejects(run(core, UPD, { recordId: id, step: 'close', outcome: 'resolved', followUpDate: '2026-02-30', followUpRole: 'ward-nurse' }, 'patient-liaison'), code('invalid-input'));
  await assert.rejects(run(core, UPD, { recordId: id, step: 'close', outcome: 'resolved', followUpDate: '2026-11-20', followUpRole: 'Dr Someone' }, 'patient-liaison'), (e) => e instanceof CommandError);
  // Follow-up belongs to closing only.
  await assert.rejects(run(core, UPD, { recordId: id, step: 'set-owner', ownerRole: 'quality-lead', followUpRole: 'ward-nurse' }, 'patient-liaison'), code('invalid-input', /leave it out/));
  assert.equal(await count(core), n);
});

test('#340 with a follow-up date and a role the complaint closes, and the event carries both (a role, never a name)', async () => {
  const core = await site();
  const id = await repliedComplaint(core);
  // Today (site local) is allowed.
  const out = await run(core, UPD, { recordId: id, step: 'close', outcome: 'partly-resolved', followUpDate: '2026-11-16', followUpRole: 'ward-nurse' }, 'patient-liaison');
  assert.equal(out.stage, 'closed');
  const ev = (await core.events()).filter((e) => e.subject === id).at(-1);
  assert.equal(ev.type, L.EVENT.closed);
  assert.deepEqual(ev.data, { outcome: 'partly-resolved', followUpDate: '2026-11-16', followUpRole: 'ward-nurse' });
  assert.ok(L.OWNER_ROLES.includes(ev.data.followUpRole));
  const g = await run(core, GET, { recordId: id }, 'quality-lead');
  assert.equal(g.record.followUpDate, '2026-11-16');
  assert.equal(g.record.followUpRole, 'ward-nurse');
  assert.equal(g.record.followUpName, 'Ward or department lead');
});

test('#340 a complaint withdrawn by the person closes without a follow-up, as before', async () => {
  const core = await site();
  const { recordId } = await run(core, LOG, { kind: 'complaint', channel: 'phone', serviceId: 'dept-outpatients', theme: 'billing' }, 'receptionist');
  await run(core, UPD, { recordId, step: 'close', outcome: 'withdrawn' }, 'patient-liaison');
  const g = await run(core, GET, { recordId }, 'patient-liaison');
  assert.equal(g.record.stage, 'closed');
  assert.equal(g.record.followUpDate, null);
});

test('#340 "Sorted out on the spot" asks what was done; the answer is checked and kept with it', async () => {
  const core = await site();
  const base = { kind: 'concern', channel: 'in-person', serviceId: 'dept-emergency', theme: 'environment', resolvedNow: true };
  const n = await count(core);
  await assert.rejects(run(core, LOG, base, 'receptionist'), code('invalid-input', /^What was done\? Add a few words/));
  await assert.rejects(run(core, LOG, { ...base, whatWasDone: 'Rang 0123 456 7890 for them' }, 'receptionist'), code('invalid-input', /Take out the phone number/));
  await assert.rejects(run(core, LOG, { kind: 'concern', channel: 'in-person', serviceId: 'dept-emergency', theme: 'waiting', whatWasDone: 'Moved to a quieter bay' }, 'receptionist'), code('invalid-input', /only with "Sorted out on the spot"/));
  assert.equal(await count(core), n, 'nothing written');
  const out = await run(core, LOG, { ...base, whatWasDone: 'Spill cleaned and the seats wiped down' }, 'receptionist');
  assert.equal(out.stage, 'closed');
  const ev = (await core.events()).filter((e) => e.subject === out.recordId && e.type === L.EVENT.closed)[0];
  assert.deepEqual(ev.data, { outcome: 'resolved', onTheSpot: true, whatWasDone: 'Spill cleaned and the seats wiped down' });
  const g = await run(core, GET, { recordId: out.recordId }, 'patient-liaison');
  assert.equal(g.record.whatWasDone, 'Spill cleaned and the seats wiped down');
  assert.equal(g.record.onTheSpot, true);
});

test('#340 the command an agent or a dry run reaches refuses the same way', async () => {
  const core = await site();
  const id = await repliedComplaint(core);
  const upd = pack.COMMANDS.find((c) => c.name === UPD);
  const log = pack.COMMANDS.find((c) => c.name === LOG);
  await assert.rejects(upd.precheck(core, { recordId: id, step: 'close', outcome: 'resolved' }, { actor: human('patient-liaison') }), code('invalid-input', REFUSED));
  await assert.rejects(log.precheck(core, { kind: 'concern', channel: 'in-person', serviceId: 'dept-emergency', theme: 'waiting', resolvedNow: true }, { actor: { type: 'agent', role: 'receptionist', agent: 'desk-bot' } }), code('invalid-input', /^What was done\?/));
  // The schema an agent reads names both fields.
  assert.ok(upd.input.properties.followUpDate && upd.input.properties.followUpRole);
  assert.deepEqual(upd.input.properties.followUpRole.enum, L.OWNER_ROLES);
  assert.ok(log.input.properties.whatWasDone);
});

test('#340 records closed before this change still read: follow-up and what was done are null', async () => {
  const E = (type, subject, at, data, role = 'patient-liaison') => ({ type, subject, at, actorRole: role, data });
  const recs = L.deriveRecords([
    E(L.EVENT.logged, 'fb-00001', '2026-11-02T10:00:00.000Z', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting' }),
    E(L.EVENT.replied, 'fb-00001', '2026-11-05T10:00:00.000Z', { channel: 'letter' }),
    E(L.EVENT.closed, 'fb-00001', '2026-11-06T10:00:00.000Z', { outcome: 'resolved' }),
    E(L.EVENT.logged, 'fb-00002', '2026-11-02T11:00:00.000Z', { kind: 'concern', channel: 'in-person', serviceId: 'dept-emergency', theme: 'waiting' }),
    E(L.EVENT.closed, 'fb-00002', '2026-11-02T11:01:00.000Z', { outcome: 'resolved', onTheSpot: true }),
  ]);
  const a = recs.get('fb-00001'); const b = recs.get('fb-00002');
  // Additive only: the fields are absent on an older record, read as null ("not recorded").
  assert.equal(a.stage, 'closed'); assert.equal(a.followUpDate ?? null, null); assert.equal(a.followUpRole ?? null, null);
  assert.equal(b.stage, 'closed'); assert.equal(b.onTheSpot, true); assert.equal(b.whatWasDone ?? null, null);
});
