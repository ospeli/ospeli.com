// The witness rule (ospeli/ospeli#227, six-person audit 2 Dec): a command, or a step of one, that
// records a physical fact (a patient arrived or left, a specimen taken or received, stock counted,
// handed over or received, a clean or a job done, a meal count, a waste collection) is recorded only
// by a person who was there. It says so with one registry flag (witness), and the core refuses an
// agent's call to it: forbidden, { peopleOnly: true }, nothing queued, also on a dry run. A proposal
// queued before the flag is out of date: Accept writes nothing.
// Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, listCommands, describeCommand } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

const END = '2026-11-19T14:00:00.000Z';
const human = (role) => ({ type: 'human', role });

// What the registry must mark. A command is taken off this list only by a person's decision.
const WITNESS_COMMANDS = [
  'ospeli_beds_admit', 'ospeli_beds_finish_clean',
  'ospeli_budgets_commitment_record', 'ospeli_beds_mark_vacated', 'ospeli_beds_start_clean',
  'ospeli_diagnostics_specimen_collect', 'ospeli_diagnostics_specimen_receive',
  'ospeli_experience_reply_date_set', 'ospeli_experience_update_given', // #221 items 4 and 5: agreed with, or given to, the person who complained
  'ospeli_experience_follow_up_done', // #350: the follow-up agreed at closing, done by a person
  'ospeli_facilities_waste_record',
  'ospeli_maternity_transfer_out', // A7 slice 3: a baby left the neonatal care spaces; a person who was there records it
  'ospeli_pharmacy_request_collect',
  'ospeli_pharmacy_script_hand_in', // pilot pack P20 (#357): handed in at the counter, seen by a person
  'ospeli_pharmacy_script_hand_over', // and handed over to the patient
  'ospeli_slots_step',
  'ospeli_stock_arrived', 'ospeli_stock_count', 'ospeli_stock_issue', 'ospeli_stock_receive', 'ospeli_stock_transfer',
  'ospeli_support_meals_record',
  'ospeli_transfers_step_undo', // #216: a person who was there knows the step did not happen
  'ospeli_workorders_complete', 'ospeli_workorders_start',
  // #316 (panel 28 Dec): a shared task done (clean finished, delivered), a journey step, a patient in or
  // out of a critical care bed, a cold-chain reading.
  'ospeli_tasks_complete', 'ospeli_transfers_step', 'ospeli_critcare_admit', 'ospeli_critcare_record_left', 'ospeli_publichealth_temperature_record',
];
const WITNESS_STEPS = {
  ospeli_budgets_actual_record: { field: 'source', values: ['entered'] },
  ospeli_pharmacy_request_step: { field: 'step', values: ['ready', 'start'] },
  ospeli_slots_book: { field: 'arrivedNow', values: [true] }, // #400, #402: a patient here now is marked Arrived at the tap
  ospeli_codes_open: { field: 'hereNow', values: [true] }, // #400: a code opened for a patient at the desk now
  ospeli_slots_session_change: { field: 'change', values: ['held'] },
  ospeli_stores_order_step: { field: 'step', values: ['delivered'] },
  ospeli_publichealth_session_report: { field: 'outcome', values: ['held'] }, // #316: a session that ran, doses given
  // Security read, 29 Dec (#316's open entries): the clean of a bed started, where a patient is now, babies in the spaces now.
  ospeli_tasks_start: { field: 'task kind', values: ['bed-clean'] },
  ospeli_codes_stage: { field: 'stage', values: ['birthing-room', 'postnatal'] },
  ospeli_maternity_counts_set: { field: 'spacesInUse', values: ['sent'] },
};
// The shared action object (core/action-commands.js, ospeli/ospeli#274) is offered once a module
// declares ACTION_SOURCES. Then marking an action done and recording whether it worked are on the rule.
if (listCommands().some((c) => c.name.startsWith('ospeli_actions_'))) {
  WITNESS_COMMANDS.push('ospeli_actions_check', 'ospeli_actions_check_correct');
  WITNESS_STEPS.ospeli_actions_status = { field: 'status', values: ['done'] };
}

const raw = () => listCommands().map((c) => commandByName(c.name));
const flaggedWhole = () => raw().filter((c) => c.witness === true).map((c) => c.name).sort();
const flaggedSteps = () => Object.fromEntries(raw().filter((c) => c.witness && c.witness !== true)
  .map((c) => [c.name, { field: c.witness.field, values: [...c.witness.values].sort() }]));

// Every call the rule covers: each whole command with its example input, and each witness step.
// A step told by something other than one input field (witness.read) is its example's own input.
const calls = () => [
  ...flaggedWhole().map((name) => ({ name, input: { ...commandByName(name).example.input } })),
  ...Object.entries(flaggedSteps()).flatMap(([name, w]) => (commandByName(name).witness.read ? [{ name, input: { ...commandByName(name).example.input } }]
    : w.values.map((v) => ({ name, input: { ...commandByName(name).example.input, [w.field]: v } })))),
];

async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  return { core, wards };
}

test('#227: the registry lists the witness commands and steps, and the list is not empty', () => {
  assert.ok(flaggedWhole().length + Object.keys(flaggedSteps()).length > 0, 'no command carries the witness flag');
  assert.deepEqual(flaggedWhole(), [...WITNESS_COMMANDS].sort());
  assert.deepEqual(flaggedSteps(), WITNESS_STEPS);
});

test('#227: commands.json shows "people only: a person who was there records this"', () => {
  for (const name of WITNESS_COMMANDS) {
    const d = describeCommand(name);
    assert.equal(d.agentsMayCall, false, name);
    assert.match(d.agentBehaviour, /people only: a person who was there records this/, name);
  }
  for (const [name, w] of Object.entries(WITNESS_STEPS)) {
    const d = describeCommand(name);
    assert.deepEqual([d.witnessSteps?.field, [...(d.witnessSteps?.values || [])].sort()], [w.field, w.values], name);
    assert.match(d.witnessSteps.note, /people only: a person who was there records this/, name);
  }
});

test('#227: no witness command or step accepts an agent call or queues a proposal, even on a dry run', async () => {
  const { core, wards } = await site();
  const list = calls();
  assert.ok(list.length > 0, 'nothing to check');
  let n = 0;
  for (const { name, input } of list) {
    const cmd = commandByName(name);
    for (const role of cmd.roles) {
      const agent = `witness-bot-${n++}`;
      await runCommand(core, 'ospeli_agents_add', { name: agent, role, wards, days: 30 }, human('coo'));
      const bot = { type: 'agent', role, agent };
      for (const opts of [{}, { dryRun: true }]) {
        const pending0 = (await core.proposals()).length;
        let err = null; let answer = null;
        try { answer = await runCommand(core, name, input, bot, opts); } catch (e) { err = e; }
        const what = `${name} ${JSON.stringify(input)} as ${role}${opts.dryRun ? ' (dry run)' : ''}`;
        assert.ok(err, `${what} was answered ${answer?.status}, not refused`);
        assert.equal(err.code, 'forbidden', `${what}: ${err.message}`);
        assert.equal(err.detail?.peopleOnly, true, what);
        assert.match(err.message, /a person who was there records this/, what);
        assert.equal((await core.proposals()).length, pending0, `${what}: a proposal was queued`);
      }
    }
  }
});

test('#227: a witness proposal queued before the rule is out of date at Accept and writes nothing', async () => {
  const { core } = await site();
  assert.ok(calls().length > 0, 'nothing to check');
  for (const { name, input } of calls()) {
    const cmd = commandByName(name);
    const role = cmd.roles[0];
    const p = await core.propose({ type: 'agent', role, agent: 'old-bot' }, name, input, {});
    const before = (await core.events()).length;
    let res = null; let err = null;
    for (const person of cmd.roles) {
      try { res = await runCommand(core, 'ospeli_proposals_accept', { id: p.id }, human(person)); break; } catch (e) { err = e; }
    }
    assert.ok(res, `${name}: no role could decide (${err?.message})`);
    assert.equal(res.status, 'expired', `${name} ${JSON.stringify(input)} was ${res.status}`);
    assert.match(res.message, /people only/i);
    const after = (await core.events()).slice(before);
    assert.ok(after.every((e) => e.type.startsWith('proposal.') || e.type.startsWith('agent.')), `${name}: wrote ${after.map((e) => e.type).join(', ')}`);
  }
});
