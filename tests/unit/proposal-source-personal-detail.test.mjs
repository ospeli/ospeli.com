// Security read, 7 Dec (h1), issue #81. The agent's `source` (what made the proposal) is free text in
// four fields (ruleId, model, version, agentName: up to 64/80/40/60 letters, digits and . _ : + -).
// Unlike `reason`, it is never checked for personal details, and unlike `reason` it IS written into
// the chained audit trail (agent.proposed, agent.proposal-*) and shown on the proposals card
// ("From: ..."). So an agent can put a phone or record number, or a dotted name, into the permanent
// trail. Synthetic data only (a reserved-range example number).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core, checkProposalWhy } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName } from '../../web/app/core/commands.js';

const END = '2026-11-08T12:00:00.000Z';
const coo = { type: 'human', role: 'coo' };
const PHONE = '447700900123'; // synthetic, reserved for drama

test('checkProposalWhy refuses a phone number in source, as it does in reason', () => {
  assert.throws(() => checkProposalWhy({ reason: `Call ${PHONE}` }), /phone|number|personal/i, 'reason is checked');
  assert.throws(() => checkProposalWhy({ source: { kind: 'script', agentName: PHONE } }), (e) => e.code === 'invalid-input', 'source.agentName holding a phone number was accepted');
});

test('an agent cannot put a phone number into the audit trail through source', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const every = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_add', { name: 'site-helper', role: 'bed-manager', wards: every, days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(every.map((w) => [w, true])) }, coo);
  const bot = { type: 'agent', role: 'bed-manager', agent: 'site-helper' };
  const input = structuredClone(commandByName('ospeli_beds_take_out_of_service').example.input);
  const board = await runCommand(core, 'ospeli_beds_board', { wardId: 'ward-a1' }, { type: 'human', role: 'bed-manager' });
  const bed = (board.beds || board.wards?.[0]?.beds || []).find((b) => b.state === 'available' || b.state === 'free')?.id ?? input.bedId;
  try { await runCommand(core, 'ospeli_beds_take_out_of_service', { ...input, bedId: bed }, bot, { reason: 'Bed fault reported', source: { kind: 'script', agentName: PHONE } }); } catch { /* a refusal is fine */ }
  const hits = (await core.auditLog()).filter((e) => JSON.stringify(e).includes(PHONE)).map((e) => e.action);
  assert.deepEqual(hits, [], 'a phone number sent as source.agentName is in the audit trail');
});

test('source: a titled name or a record number is refused; ordinary rule, model and dated version names still pass', () => {
  const src = (agentName) => checkProposalWhy({ reason: 'Bed has been free longest', source: { kind: 'script', agentName } });
  for (const bad of ['dr.j.smith', 'mr-john-smith', 'mrn-1234567', '0770-090-0123']) assert.throws(() => src(bad), (e) => e.code === 'invalid-input' && !e.message.includes(bad), `${bad} was accepted, or repeated in the answer`);
  for (const good of ['1.2', '2026-12-07', '2026.11.3', 'model-20261201', 'bed-ranker', 'longest-free-bed', 'v2:rule+a']) assert.equal(src(good).source.agentName, good);
});
