// Audit (security and audit night): ospeli_pharmacy_counter (P20, #357) is a read agents may call,
// and it has no ward gate (no wardOf, no siteWide). An agent listed for one ward reads the whole
// site's outpatient counter, patient codes included, though a counter is in no ward (#26, #126) and
// the Clinic queue, which shows the same patient codes, refuses that agent (wardOf: every ward or
// outside). Synthetic example data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand } from '../../web/app/core/commands.js';

const END = '2026-11-08T12:00:00.000Z';
const coo = { type: 'human', role: 'coo' };
const tech = { type: 'human', role: 'pharmacy-technician' };
const bot = { type: 'agent', role: 'pharmacy-technician', agent: 'counter-helper' };

test('an agent allowed on one ward cannot read the site-wide pharmacy counter with its patient codes', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  assert.ok(wards.length > 1, 'the example hospital has several wards');
  await runCommand(core, 'ospeli_agents_add', { name: 'counter-helper', role: 'pharmacy-technician', wards: [wards[0]], days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { [wards[0]]: true } }, coo);
  const site = (await core.listEntities('site'))[0].id;
  const code = (await core.events({ type: 'code.opened' }))[0]?.subject;
  assert.ok(code, 'a patient code exists in the example');
  await runCommand(core, 'ospeli_pharmacy_script_hand_in', { siteId: site, code }, tech);

  // The Clinic queue (same kind of data: patient codes at a site-wide service) refuses this agent.
  await assert.rejects(runCommand(core, 'ospeli_clinics_queue', {}, bot), 'the clinic queue is refused to a one-ward agent');

  let out = null; let err = null;
  try { out = await runCommand(core, 'ospeli_pharmacy_counter', { siteId: site }, bot); } catch (e) { err = e; }
  assert.equal(out, null, `a one-ward agent read the counter: ${JSON.stringify(out?.waiting?.map((w) => w.code))}`);
  assert.ok(err);
});
