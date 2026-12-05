// The roster or shift object under the rules now on main (swarm 4 Dec, lane B):
//  - the witness rule (ospeli/ospeli#227): who is there at the start of a shift (record), and a change
//    to that count afterwards (late_change), are physical facts a person who was there saw. They carry
//    the one registry flag (witness: true), and the core refuses an agent's call and queues nothing.
//    Setting a pattern and planning shifts are planning: an agent may propose, a person decides.
//  - the upgrade path (ospeli/ospeli#226): the roster events are new event types at the same export
//    version, so an older export still imports, every roster read runs on it, and an export holding
//    roster events (with staffRole and staffPool keys) imports again unchanged.
// A test pack adds its teams before the command layer loads, so the real registry and gate are used.
// Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { Core, EXPORT_VERSION } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { ROSTER_EVENT_TYPES } from '../../web/app/core/rosters.js';

const NURSING = {
  id: 'test-ward-nursing', word: 'Ward nursing team', placeTypes: ['ward'],
  staffRoles: { 'registered-nurse': 'Registered nurse', 'care-assistant': 'Care assistant' },
  shifts: [{ id: 'day', word: 'Day', start: '07:00', end: '19:30' }],
  planRoles: ['ops-manager', 'bed-manager'], recordRoles: ['ward-nurse'],
};
MODULE_PACKS.push({ id: 'testroster-227', SHIFT_TEAMS: [NURSING] });
const { runCommand, listCommands, commandByName, describeCommand, CommandError, WITNESS_WORDS } = await import('../../web/app/core/commands.js');

const END = '2026-11-06T18:00:00.000Z'; // a Friday, 14:00 on the example site (UTC-4)
const TODAY = '2026-11-06';
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) + 240 * 60e3).toISOString();
const human = (role) => ({ type: 'human', role });
const ROSTER = () => listCommands().filter((c) => c.name.startsWith('ospeli_rosters_')).map((c) => c.name);

// The decision per command (listed in the branch's issue). Changed only by a person's decision.
const WITNESS = ['ospeli_rosters_late_change', 'ospeli_rosters_record', 'ospeli_rosters_take_back'];
const AGENT_MAY_PROPOSE = ['ospeli_rosters_pattern_set', 'ospeli_rosters_plan'];

async function site() {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  const run = (name, input, role) => runCommand(core, `ospeli_rosters_${name}`, input, human(role));
  const { patternId } = await run('pattern_set', { team: NURSING.id, placeId: 'ward-a1', shift: 'day', roles: [{ staffRole: 'registered-nurse', needed: 4 }, { staffRole: 'care-assistant', needed: 2 }] }, 'ops-manager');
  const { shiftIds } = await run('plan', { patternId, from: TODAY, to: TODAY }, 'ops-manager');
  time.now = at(TODAY, '07:05');
  return { core, time, run, patternId, shiftId: shiftIds[0] };
}
const ROWS = [{ staffRole: 'registered-nurse', own: 3, staffPool: 1 }, { staffRole: 'care-assistant', own: 2 }];

test('#227: record and late change carry the witness flag; planning does not', () => {
  const names = ROSTER();
  assert.ok(names.length > 0, 'the roster commands are offered once a team is added');
  assert.deepEqual(names.filter((n) => commandByName(n).witness).sort(), WITNESS);
  for (const name of WITNESS) {
    assert.equal(commandByName(name).witness, true, name);
    assert.equal(commandByName(name).agents, undefined, `${name}: people only by the witness flag, not agents: false`);
    const d = describeCommand(name);
    assert.equal(d.agentsMayCall, false, name);
    assert.match(d.agentBehaviour, /people only: a person who was there records this/, name);
  }
  for (const name of AGENT_MAY_PROPOSE) assert.equal(describeCommand(name).agentsMayCall, true, name);
  assert.deepEqual(names.filter((n) => commandByName(n).kind === 'write').sort(), [...WITNESS, ...AGENT_MAY_PROPOSE].sort(), 'every write is decided');
});

test('#227: the core refuses an agent\'s record or late change, also on a dry run, and queues nothing; planning is queued', async () => {
  const { core, run, patternId, shiftId } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'roster-bot', role: 'ward-nurse', wards, days: 30 }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'plan-bot', role: 'ops-manager', wards, days: 30 }, human('coo'));
  const bot = { type: 'agent', role: 'ward-nurse', agent: 'roster-bot' };
  const calls = [
    ['ospeli_rosters_record', { shiftId, roles: ROWS }],
    ['ospeli_rosters_late_change', { shiftId, staffRole: 'registered-nurse', cover: 'own', change: -1, reason: 'Did not arrive' }],
    ['ospeli_rosters_take_back', { shiftId }],
  ];
  for (const [name, input] of calls) {
    for (const opts of [{}, { dryRun: true }]) {
      const before = (await core.proposals()).length;
      await assert.rejects(runCommand(core, name, input, bot, opts), (e) => e instanceof CommandError && e.code === 'forbidden'
        && e.detail?.peopleOnly === true && e.detail?.witness === true && e.message.includes('a person who was there records this'), `${name}${opts.dryRun ? ' (dry run)' : ''}`);
      assert.equal((await core.proposals()).length, before, `${name}: nothing queued`);
    }
    if (name === 'ospeli_rosters_record') await run('record', { shiftId, roles: ROWS }, 'ward-nurse'); // so the late change is otherwise allowed
  }
  assert.equal((await core.events({ type: 'roster.late-change' })).length, 0);
  assert.equal((await core.events({ type: 'roster.record-taken-back' })).length, 0);
  // Planning is still an agent's proposal for a person.
  const p = await runCommand(core, 'ospeli_rosters_plan', { patternId, from: '2026-11-07', to: '2026-11-08' }, { type: 'agent', role: 'ops-manager', agent: 'plan-bot' });
  assert.equal(p.status, 'proposed');
  // The commands' own second lock speaks the same words.
  await assert.rejects(commandByName('ospeli_rosters_record').run(core, { shiftId, roles: ROWS }, { actor: bot }),
    (e) => e.detail?.witness === true && e.message.includes(WITNESS_WORDS.replace(/^p/, 'P')));
});

test('#226: the frozen v1 sample imports with the roster offered; every roster read runs on it', async () => {
  const file = JSON.parse(readFileSync(new URL('../fixtures/export-v1.json', import.meta.url), 'utf8'));
  assert.equal(file.version, 1);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  assert.deepEqual(await core.validateImport(file), []);
  await core.importData(file, 'ops-manager');
  const reads = ROSTER().filter((n) => commandByName(n).kind === 'read');
  assert.ok(reads.length >= 4);
  for (const name of reads) {
    const c = commandByName(name);
    try { await runCommand(core, name, structuredClone(c.example.input), human(c.roles[0])); } catch (err) {
      assert.ok(err instanceof CommandError, `${name} crashed on the v1 sample: ${err.stack}`);
    }
  }
});

test('#226: an export holding every roster event type imports again at the same version, unchanged', async () => {
  const { core, run, shiftId } = await site();
  await run('record', { shiftId, roles: ROWS }, 'ward-nurse');
  await run('late_change', { shiftId, staffRole: 'registered-nurse', cover: 'own', change: -1, reason: 'Did not arrive' }, 'ward-nurse');
  await run('take_back', { shiftId }, 'ward-nurse');
  await run('record', { shiftId, roles: ROWS }, 'ward-nurse');
  const out = await core.exportData();
  assert.equal(out.version, EXPORT_VERSION, 'the roster does not move the export version, so no upgrade step is needed');
  assert.deepEqual([...new Set(out.events.map((e) => e.type).filter((t) => t.startsWith('roster.')))].sort(), [...ROSTER_EVENT_TYPES].sort());
  const copy = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  assert.deepEqual(await copy.validateImport(structuredClone(out)), [], 'staffRole and staffPool are the roster\'s own keys, not identifiers');
  await copy.importData(structuredClone(out), 'ops-manager');
  assert.deepEqual(await copy.events({ type: ROSTER_EVENT_TYPES }), await core.events({ type: ROSTER_EVENT_TYPES }));
});
