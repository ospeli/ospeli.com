// #81 point 1 (an agent's proposal says why and what made it) beside the rules now on main
// (swarm 4 Dec, lane B):
//  - the witness rule (ospeli/ospeli#227): no reason makes a witness command an agent's to propose.
//    The people-only refusal comes first, even when the reason itself would be refused, and the
//    agent's words never reach the trail. This branch adds no command, so it flags none.
//  - the upgrade path (ospeli/ospeli#226): the reason lives with the proposal (not exported); the
//    trail gains reasonGiven and source on agent.proposed at the same export version, so an export
//    holding them imports again and the frozen v1 sample (no such keys) still imports.
// Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core, EXPORT_VERSION } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';

const END = '2026-11-06T18:00:00.000Z';
const clockFrom = (iso) => { let t = Date.parse(iso); return () => new Date(t += 1000); };
const human = (role) => ({ type: 'human', role });
const agent = { type: 'agent', role: 'bed-manager', agent: 'flow-bot' };
const RULE = { kind: 'rule', ruleId: 'free-longest', version: '3' };
const WORDS = 'Patient has gone home, saw it on the ward';

async function setup() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: clockFrom(END) });
  await loadSyntheticHospital(core, { end: END });
  const board = await runCommand(core, 'ospeli_beds_board', {}, human('bed-manager'));
  const bed = board.beds.find((b) => b.state === 'occupied');
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { [bed.wardId]: true } }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'flow-bot', role: 'bed-manager', wards: [bed.wardId], days: 30 }, human('coo'));
  return { core, bed, board };
}

test('#227 with #81: a witness command is refused to an agent even with a reason and a source, and the words are not kept', async () => {
  const { core, bed } = await setup();
  for (const why of [{ reason: WORDS, source: RULE }, { reason: '', source: { kind: 'nonsense' } }]) {
    for (const dryRun of [false, true]) {
      const before = (await core.proposals()).length;
      await assert.rejects(runCommand(core, 'ospeli_beds_mark_vacated', { bedId: bed.id }, agent, { ...why, ...(dryRun ? { dryRun } : {}) }),
        (e) => e instanceof CommandError && e.code === 'forbidden' && e.detail?.witness === true && /a person who was there records this/.test(e.message),
        `refused as people only first (${JSON.stringify(why)}${dryRun ? ', dry run' : ''})`);
      assert.equal((await core.proposals()).length, before, 'nothing queued');
    }
  }
  const trail = JSON.stringify(await core.db.getAll('audit'));
  assert.ok(!trail.includes('saw it on the ward'), 'the agent\'s words never reach the trail');
  assert.equal((await core.db.getAll('audit')).filter((a) => a.action === 'agent.proposed').length, 0);
});

test('#226 with #81: an export holding reasonGiven and source in the trail imports again; the v1 sample still imports', async () => {
  const { core, board } = await setup();
  const ward = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(ward.map((w) => [w, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'flow-bot', role: 'bed-manager', wards: ward, days: 30 }, human('coo'));
  const free = board.beds.find((b) => b.state === 'available');
  const wait = board.waiting.find((w) => !w.allocatedBed);
  const out = await runCommand(core, 'ospeli_beds_allocate', { bedId: free.id, encounter: wait.encounter }, agent, { reason: 'Bed has been free longest', source: RULE });
  assert.equal(out.status, 'proposed');
  const file = await core.exportData();
  assert.equal(file.version, EXPORT_VERSION, 'the reason does not move the export version, so no upgrade step is needed');
  const entry = file.audit.find((a) => a.action === 'agent.proposed');
  assert.equal(entry.detail.reasonGiven, true);
  assert.deepEqual(entry.detail.source, RULE);
  const copy = await Core.open({ adapter: new MemoryAdapter(), clock: clockFrom(END) });
  assert.deepEqual(await copy.validateImport(structuredClone(file)), []);
  await copy.importData(structuredClone(file), 'ops-manager');
  assert.deepEqual((await copy.db.getAll('audit')).find((a) => a.action === 'agent.proposed'), entry, 'the trail entry is kept as it was');

  const v1 = JSON.parse(readFileSync(new URL('../fixtures/export-v1.json', import.meta.url), 'utf8'));
  const fresh = await Core.open({ adapter: new MemoryAdapter(), clock: clockFrom(END) });
  assert.deepEqual(await fresh.validateImport(v1), []);
  await fresh.importData(v1, 'ops-manager');
  assert.equal((await fresh.proposals()).length, 0, 'an imported file brings no proposal, so none lacks a reason');
});
