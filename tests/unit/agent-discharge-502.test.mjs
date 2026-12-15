// ospeli/ospeli#502 (Critic, 15 Dec 2026): agents.md rule 8 says an agent never proposes a discharge or
// a discharge time, but the command list offered "expected discharge today" to agents and the app queued
// it. Flagging it, and taking the flag off, are now people only: refused to every agent, nothing queued.
// Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, describeCommand } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

const END = '2026-12-15T14:00:00.000Z';
const FLAG = 'ospeli_beds_flag_expected_discharge';
const CANCEL = 'ospeli_beds_cancel_expected_discharge';
const human = (role) => ({ type: 'human', role });
const read = (p) => readFileSync(new URL(`../../web/${p}`, import.meta.url), 'utf8');

async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  for (const role of commandByName(FLAG).roles) await runCommand(core, 'ospeli_agents_add', { name: `a-${role}`, role, wards, days: 30 }, human('coo'));
  const bedIn = async (state) => (await runCommand(core, 'ospeli_beds_board', {}, human('bed-manager'))).beds.find((b) => b.state === state);
  return { core, bedIn };
}

test('#502: an agent allowed on every ward is refused both commands with "forbidden", also on a dry run, and nothing is queued or written', async () => {
  const { core, bedIn } = await site();
  const occupied = await bedIn('occupied');
  const flagged = await bedIn('expected-discharge');
  assert.ok(occupied && flagged, 'the example has a bed to flag and a flagged bed');
  const before = (await core.events()).length;
  for (const role of commandByName(FLAG).roles) {
    for (const [name, input] of [[FLAG, { bedId: occupied.id }], [FLAG, { bedId: occupied.id, expectedAt: '2026-12-15T15:00:00.000Z' }], [CANCEL, { bedId: flagged.id }]]) {
      for (const opts of [{}, { dryRun: true }]) {
        const got = await runCommand(core, name, input, { type: 'agent', agent: `a-${role}`, role }, opts).then((r) => r.status, (e) => e.code);
        assert.equal(got, 'forbidden', `${name} as ${role}${opts.dryRun ? ' (dry run)' : ''}`);
      }
    }
  }
  assert.equal((await core.proposals()).length, 0, 'nothing is queued');
  assert.equal((await core.events()).length, before, 'nothing is written');
});

test('#502: a person still flags and takes the flag off', async () => {
  const { core, bedIn } = await site();
  const bed = await bedIn('occupied');
  assert.equal((await runCommand(core, FLAG, { bedId: bed.id }, human('ward-nurse'))).state, 'expected-discharge');
  assert.equal((await runCommand(core, CANCEL, { bedId: bed.id }, human('ward-nurse'))).state, 'occupied');
});

test('#502: a proposal queued before the rule is out of date at Accept and changes no bed', async () => {
  const { core, bedIn } = await site();
  const bed = await bedIn('occupied');
  const p = await core.propose({ type: 'agent', role: 'ward-nurse', agent: 'old-bot' }, FLAG, { bedId: bed.id }, {});
  const before = (await core.events()).length;
  const res = await runCommand(core, 'ospeli_proposals_accept', { id: p.id }, human('ward-nurse'));
  assert.equal(res.status, 'expired');
  assert.match(res.message, /people only/i);
  assert.equal((await core.events()).slice(before).filter((e) => e.type.startsWith('bed.')).length, 0);
});

test('#502: the public files agree: both are people only in commands.json and the command list, and rule 8 says so', () => {
  const list = JSON.parse(read('app/api/commands.json')).commands;
  const readme = read('app/api/README.md').split('\n');
  for (const name of [FLAG, CANCEL]) {
    assert.equal(describeCommand(name).agentsMayCall, false, name);
    assert.equal(list.find((c) => c.name === name).agentsMayCall, false, `${name} in commands.json`);
    assert.match(readme.find((l) => l.includes(`\`${name}\``)), /\| people only \|/, `${name} in the README`);
  }
  const rule = read('agents.md').split('\n').find((l) => l.startsWith('8. '));
  assert.match(rule, /Never propose a discharge or a discharge time for a patient\./);
  assert.match(rule, /flagging an expected discharge, or taking the flag off, is people only/i);
});
