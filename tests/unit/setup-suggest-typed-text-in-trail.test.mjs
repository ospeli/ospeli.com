// Security read, 7 Dec (h1). ospeli_setup_suggest (new since 05eeed8) takes `department` and `role`
// as free strings (maxLength 40, no pattern, no enum, no typed-text check). An agent's read stores
// its input in the audit trail (auditInput keeps every non-id field as typed), so an agent can write
// a phone number or a person's name into the chained, permanent trail. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand } from '../../web/app/core/commands.js';

const END = '2026-11-08T12:00:00.000Z';
const coo = { type: 'human', role: 'coo' };

test('an agent cannot write typed text (a phone number, a name) into the audit trail through ospeli_setup_suggest', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const every = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_add', { name: 'site-helper', role: 'bed-manager', wards: ['ward-a1'], days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(every.map((w) => [w, true])) }, coo);
  const bot = { type: 'agent', role: 'bed-manager', agent: 'site-helper' };
  const typed = 'Dr Example Person 07700 900123'; // synthetic
  let refused = null;
  try { await runCommand(core, 'ospeli_setup_suggest', { place: 'polyclinic', department: typed }, bot); } catch (err) { refused = err; }
  const trail = JSON.stringify(await core.auditLog());
  assert.ok(!trail.includes('07700 900123'), `the agent's typed text reached the audit trail (refused: ${refused?.code ?? 'no'})`);
});
