// Security, 1 Dec (ospeli/ospeli#214): a vehicle's daily check, a generator test, a medical gas check
// and a fuel or stored water reading are something a person looked at, at the vehicle or the plant.
// An agent cannot have seen them, so these are people only, as the cleaning audit and the pharmacy
// check already are: an agent's call is refused, nothing is queued and nothing is written. A proposal
// queued before this change is out of date: Accept writes nothing. A person still records each one.
// Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';
import { CHECK_ITEMS } from '../../web/app/modules/transfers/logic.js';

const END = '2026-11-19T14:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const ALL_ITEMS = CHECK_ITEMS.map((x) => x.id);

async function site(name, role) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  // Allowed on every ward, so the only reason left to refuse is that a person must look.
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name, role, wards, days: 30 }, human('coo'));
  return { core, bot: { type: 'agent', role, agent: name } };
}

const CASES = [
  { label: 'a vehicle\'s daily check', command: 'ospeli_transfers_vehicle_check', role: 'fleet-supervisor', person: 'fleet-supervisor',
    input: { vehicleId: 'asset-vehicle-1', passed: ALL_ITEMS, failed: [] } },
  { label: 'a generator test', command: 'ospeli_facilities_check_record', role: 'estates-tech', person: 'estates-tech',
    input: { checkKind: 'generator-test', assetId: 'asset-generator-1', result: 'pass', runMinutes: 30 } },
  { label: 'a medical gas check', command: 'ospeli_facilities_check_record', role: 'estates-tech', person: 'estates-tech',
    input: { checkKind: 'gas-check', placeId: 'bld-main-plant', result: 'pass', levelBand: 'half' } },
  { label: 'a fuel level', command: 'ospeli_facilities_check_record', role: 'facilities-assistant', person: 'facilities-assistant',
    input: { checkKind: 'fuel-level', assetId: 'asset-generator-2', levelPct: 50 } },
  { label: 'a stored water level', command: 'ospeli_facilities_check_record', role: 'facilities-assistant', person: 'facilities-assistant',
    input: { checkKind: 'water-level', placeId: 'bld-main-plant', levelPct: 80 } },
];

for (const c of CASES) {
  test(`#214: an agent's ${c.label} is refused as people only; nothing is queued or written; a person still records it`, async () => {
    const { core, bot } = await site('check-bot', c.role);
    const pending0 = (await core.proposals()).filter((p) => p.status === 'pending').length;
    const events0 = (await core.events()).length;
    let err = null; let answer = null;
    try { answer = await runCommand(core, c.command, c.input, bot); } catch (e) { err = e; }
    assert.ok(err, `the agent's call was answered ${answer?.status}, not refused`);
    assert.equal(err.code, 'forbidden');
    assert.match(err.message, /People only/);
    assert.equal((await core.proposals()).filter((p) => p.status === 'pending').length, pending0, 'nothing queued');
    // The refusal itself is audited; no check event is written.
    const after = (await core.events()).slice(events0);
    assert.ok(!after.some((e) => /vehicle-checked|check-recorded/.test(e.type)), 'no check was recorded');
    assert.equal((await runCommand(core, c.command, c.input, human(c.person))).status, 'done', 'a person still records it');
  });

  test(`#214: ${c.label} queued by an agent before this change is out of date: Accept writes nothing`, async () => {
    const { core, bot } = await site('old-bot', c.role);
    const p = await core.propose(bot, c.command, c.input, {});
    const before = (await core.events()).filter((e) => /vehicle-checked|check-recorded/.test(e.type)).length;
    const res = await runCommand(core, 'ospeli_proposals_accept', { id: p.id }, human(c.person));
    assert.equal(res.status, 'expired', 'the agent\'s check is not recorded as the person\'s');
    assert.match(res.message, /people only/i);
    assert.equal((await core.events()).filter((e) => /vehicle-checked|check-recorded/.test(e.type)).length, before, 'nothing was written');
  });
}

test('#214: the command list marks both commands people only', () => {
  for (const name of ['ospeli_transfers_vehicle_check', 'ospeli_facilities_check_record']) {
    const c = commandByName(name);
    assert.equal(c.agents, false, name);
    assert.doesNotMatch(c.summary, /becomes a proposal/, name);
    assert.match(c.summary, /People only/, name);
  }
});
