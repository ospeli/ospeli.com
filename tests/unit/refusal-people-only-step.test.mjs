// Security and audit, 30 Nov (night 9): when an agent calls a step of a command that only people may
// take (close a complaint, mark it as passed to clinical review, leave a feedback card, approve a
// purchase), the call is refused, and the audit trail must say why in true words. It read "The bed,
// patient, work order, map, task or record was not in a state that allows this", which is what a
// refusal about the record's state says: a manager reading the trail could not tell an agent that
// tried to approve its own purchase from one that asked about a closed record. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const forbidden = (err) => err instanceof CommandError && err.code === 'forbidden';
const PEOPLE = 'This step is for people only.';

async function site(agents) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  for (const [name, role] of agents) await runCommand(core, 'ospeli_agents_add', { name, role, wards, days: 30 }, human('coo'));
  return core;
}
const lastRefusal = async (core) => (await core.auditLog()).filter((e) => e.action === 'agent.refused').at(-1);

test('an agent refused a people-only step of a feedback record: the trail says "people only", not "not in a state that allows this"', async () => {
  const core = await site([['feedback-bot', 'patient-liaison']]);
  const bot = { type: 'agent', role: 'patient-liaison', agent: 'feedback-bot' };
  const made = await runCommand(core, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting' }, human('receptionist'));
  for (const input of [{ recordId: made.recordId, step: 'close', outcome: 'withdrawn' }, { recordId: made.recordId, step: 'clinical-review' }]) {
    await assert.rejects(runCommand(core, 'ospeli_experience_record_update', input, bot), forbidden);
    const row = await lastRefusal(core);
    assert.equal(row.detail.command, 'ospeli_experience_record_update');
    assert.equal(row.detail.why, PEOPLE, `step ${input.step}: the trail says ${JSON.stringify(row.detail.why)}`);
    assert.equal(row.detail.reason, 'people-only-step');
  }
  // A feedback card is left by a patient on screen: the same true words.
  await assert.rejects(runCommand(core, 'ospeli_experience_complaint_log', { kind: 'card', channel: 'card', serviceId: 'dept-outpatients', rating: 4 }, bot), forbidden);
  assert.equal((await lastRefusal(core)).detail.why, PEOPLE);
});

test('an agent that tries to approve a purchase: the trail says "people only"', async () => {
  const core = await site([['stores-bot', 'ops-manager']]);
  const bot = { type: 'agent', role: 'ops-manager', agent: 'stores-bot' };
  await assert.rejects(runCommand(core, 'ospeli_stores_order_step', { step: 'approved', orderId: 'ord-00001' }, bot), forbidden);
  const row = await lastRefusal(core);
  assert.equal(row.detail.why, PEOPLE, `the trail says ${JSON.stringify(row.detail.why)}`);
});

test('a refusal about the record itself keeps its own words, and nothing typed reaches the trail', async () => {
  const core = await site([['feedback-bot', 'patient-liaison']]);
  const bot = { type: 'agent', role: 'patient-liaison', agent: 'feedback-bot' };
  await assert.rejects(runCommand(core, 'ospeli_experience_record_update', { recordId: 'fb-99999', step: 'acknowledge', channel: 'email' }, bot));
  const row = await lastRefusal(core);
  assert.notEqual(row.detail.why, PEOPLE);
  assert.equal(row.detail.reason, 'target');
});

// Over the site server's API the refusal carries a "fix" line for the agent. A refusal from a
// command's own check went to the catch-all line ("whoami shows what this key may do") whatever it
// was about: a people-only step, an id that does not exist, a record that moved on.
test('site server: the fix line of a refused proposal fits the refusal', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const emit = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
  const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ospeli-audit-fixline-'));
  const t = { now: Date.parse('2026-11-08T12:00:00.000Z') };
  const site = await startServer({ file: join(dir, 'site.db'), port: 0, end: '2026-11-08T12:00:00.000Z', clock: () => new Date(t.now += 1000) });
  try {
    // A key made at test time, for a bot working for the Operations manager (role 5 on the list), every unit.
    for (const line of ['setup agent', 'stores-helper', '5', 'all']) await site.consoleLine(line);
    const key = /osk_[0-9a-f]{8}_[A-Za-z0-9_-]{32}/.exec(await site.consoleLine(''))[0];
    await site.consoleLine('start agents');
    const post = async (name, input) => { const r = await fetch(`${site.url}/api/v1/commands/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ input }) }); return { status: r.status, json: await r.json() }; };
    const own = await post('ospeli_stores_order_step', { step: 'approved', orderId: 'ord-00001' });
    assert.equal(own.status, 403);
    assert.match(own.json.error.fix, /person/i, `fix: ${own.json.error.fix}`);
    assert.doesNotMatch(own.json.error.fix, /whoami/);
    const missing = await post('ospeli_stores_order_step', { step: 'cancelled', orderId: 'ord-99999', reason: 'No longer needed' });
    assert.equal(missing.status, 404, JSON.stringify(missing.json.error));
    assert.equal(missing.json.error.fix, 'Use an id from the message, or list first.');
  } finally { await site.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); }
});
