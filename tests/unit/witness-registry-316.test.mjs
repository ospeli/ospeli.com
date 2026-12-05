// The witness rule, registry-wide (ospeli/ospeli#316, after #227). Every write an agent may still
// propose is read here: if its name or its description says a physical fact was recorded (fixed,
// cleaned, delivered, collected, arrived, left, received, counted...), the registry must flag it
// people only (witness), or it is listed below as not a physical fact, with a one-line reason.
// A new command that trips the words fails this test until someone decides which it is.
// Then the #316 case itself: an agent's "done" on a shared task (a clean, a move, an IT report) is
// refused with detail.witness and nothing is queued, while a pick-up, a hand-back, a move to the
// front and a new request are still proposals for a person.
// Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, listCommands, CommandError } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

// Words that say a physical fact was recorded.
const PHYSICAL = /\b(fix(ed)?|repair(ed)?|clean(ed|s)? finished|finish(ed)?|deliver(ed)?|check(ed)?|receiv(e|ed)|collect(ed)?|arriv(e|ed|al)|depart(ed)?|handed[- ]over|count(ed)?|done|complete[ds]?|admit(ted)?|is now in|left|took|taken|back)\b/i;

// Agent-proposable writes whose words trip the list but which do not record a physical fact.
// Each is a decision, a request, a plan, a reply someone gave, or a step a site system holds.
// Taking one off this list means flagging it (witness) or saying why here.
const NOT_PHYSICAL = {
  ospeli_actions_create: 'raises an action (a plan); "done" is its own people-only status',
  ospeli_actions_link: 'links an action to another record ("the same fix" is the plan, not work done)',
  ospeli_actions_status: '"done" is refused to agents in its own check; in-progress and dropped are decisions',
  ospeli_actions_update: 'changes the wording or owner of an action, a plan',
  ospeli_beds_return_to_service: 'a decision to use the bed again; the repair is the work order, which is people only',
  ospeli_beds_flag_expected_discharge: 'a plan that the patient is expected to go home, not that they left',
  ospeli_beds_cancel_allocation: 'releases a held bed, a decision',
  ospeli_codes_close: 'closes a code when the episode ends, a record-keeping decision',
  ospeli_codes_open: 'opens a patient code for a referral, a record-keeping step',
  ospeli_codes_stage: 'the stage of an episode; arrived, called and finished are on the appointment (ospeli_slots_step, people only)',
  ospeli_community_missed_next_step: 'what happens next after a missed visit, a decision',
  ospeli_critcare_end_referral: 'a referral ended without a bed here, the team\'s decision',
  ospeli_critcare_mark_ready: 'the clinical team\'s decision is recorded, not a fact seen',
  ospeli_critcare_set_staffed: 'staffing is a rota decision, not a fact seen at the bed',
  ospeli_critcare_ward_bed_offered: 'a ward offered a bed, a message between people',
  ospeli_critcare_withdraw_ready: 'the team changed its decision',
  ospeli_diagnostics_request_cancel: 'cancels a request not yet at the lab, a decision',
  ospeli_diagnostics_request_record: 'records that a test was asked for, a request',
  ospeli_diagnostics_result_record: 'the lab\'s release time, held by the lab system (#227: judged not a witness fact)',
  ospeli_experience_action_set: 'agrees or closes an action on a complaint, a decision',
  ospeli_experience_complaint_log: 'logs feedback someone gave, not a fact seen',
  ospeli_experience_record_update: 'acknowledge, reply, owner, close: steps of a complaint, decisions and messages',
  ospeli_facilities_outage_end: 'the building system shows the supply back (#227: judged not a witness fact)',
  ospeli_facilities_outage_start: 'the building system shows the supply stopped (#227: judged not a witness fact)',
  ospeli_maps_create: 'a process map is a drawing of work, not work done',
  ospeli_maps_reset_proposed: 'a process map is a drawing of work, not work done',
  ospeli_maps_step_add: 'a process map is a drawing of work, not work done',
  ospeli_maps_step_update: 'a process map is a drawing of work, not work done',
  ospeli_maternity_close: 'a closure is the unit\'s decision',
  ospeli_maternity_counts_set: 'rooms and spaces open are a staffing decision the coordinator declares',
  ospeli_maternity_reopen: 'a reopening is the unit\'s decision',
  ospeli_pharmacy_request_cancel: 'cancels a request not collected, a decision',
  ospeli_pharmacy_request_raise: 'asks the pharmacy for something, a request',
  ospeli_slots_book: 'a booking, a plan',
  ospeli_slots_cancel: 'a cancellation, a decision',
  ospeli_slots_move: 'moves a booking, a plan',
  ospeli_slots_reminder_record: 'a reply the patient gave by phone or message, not a fact seen',
  ospeli_slots_session_plan: 'plans a session',
  ospeli_stock_hold: 'puts stock on hold while someone looks into it, a decision (#227)',
  ospeli_stock_out_end: 'the item is back in stock, which the counts and receipts (people only) show (#227)',
  ospeli_stock_out_start: 'declares a stock-out, a decision (#227)',
  ospeli_stock_request: 'asks a store for stock, a request',
  ospeli_stock_request_cancel: 'cancels a request, a decision',
  ospeli_stock_write_off: 'a person decides stock is not fit to use (#227)',
  ospeli_stores_order_remind: 'a reminder about a waiting order, a message',
  ospeli_tasks_cancel: 'cancels a task, a decision',
  ospeli_tasks_release: 'hands a job back to the queue, a decision (#316: an agent may propose it)',
  ospeli_tasks_request: 'asks a team for a job, a request (#316: an agent may propose it)',
  ospeli_tasks_set_priority: 'moves a job to the front or back of the queue (#316: an agent may propose it)',
  ospeli_tasks_start: 'takes a job on (a pick-up, #316: an agent may propose it); the job done is ospeli_tasks_complete, people only. A start that is itself a fact seen is for the founder (#227 item 1)',
  ospeli_transfers_assign: 'gives a journey to a vehicle, a plan',
  ospeli_transfers_cancel: 'cancels a journey before it departs, a decision',
  ospeli_transfers_delay: 'marks a journey delayed with a reason, a decision',
  ospeli_transfers_request: 'books a journey, a request',
  ospeli_transfers_vehicle_status: 'takes a vehicle off the road or back, a decision',
  ospeli_workorders_assign: 'gives a work order to a team, a decision',
  ospeli_workorders_report_fault: 'reports a fault, a request (#227)',
};

const raw = () => listCommands().map((c) => commandByName(c.name)).filter(Boolean);
const proposable = () => raw().filter((c) => c.kind === 'write' && c.agents !== false && c.witness !== true);
const words = (c) => `${c.name.replace(/^ospeli_/, '').replace(/_/g, ' ')} ${c.summary || ''}`;
// A command flagged only on some steps passes when the words that trip are about those steps:
// its other steps must be decisions, and it says which in WHY_OTHER_STEPS.
const WHY_OTHER_STEPS = {
  ospeli_pharmacy_request_step: 'hold, check and the rest are decisions or a pharmacist\'s check recorded on screen; start and ready are people only',
  ospeli_slots_session_change: '"reduced" and "cancelled" are decisions; "held" is people only',
  ospeli_stores_order_step: 'requested, approved, ordered and cancelled are decisions; delivered is people only',
};

test('#316: every agent-proposable write whose words record a physical fact is people only, or says why not', () => {
  const list = proposable();
  assert.ok(list.length > 20, `only ${list.length} proposable writes found: the registry did not load`);
  const open = [];
  for (const c of list) {
    if (!PHYSICAL.test(words(c))) continue;
    if (c.witness) { if (!WHY_OTHER_STEPS[c.name]) open.push(`${c.name} (flagged on ${c.witness.field} ${c.witness.values.join(', ')} only: say why its other steps are not physical facts)`); continue; }
    if (!NOT_PHYSICAL[c.name]) open.push(`${c.name}: "${words(c).slice(0, 140)}"`);
  }
  assert.deepEqual(open, [], `agents may propose these, and their words say a physical fact was recorded. Flag each witness, or list it in NOT_PHYSICAL with a reason:\n${open.join('\n')}`);
});

test('#316: the not-physical list names only commands that exist, that agents may propose, and are not flagged', () => {
  const byName = new Map(raw().map((c) => [c.name, c]));
  for (const name of [...Object.keys(NOT_PHYSICAL), ...Object.keys(WHY_OTHER_STEPS)]) {
    const c = byName.get(name);
    if (!c) continue; // a command of a module that is not on this branch yet
    assert.equal(c.kind, 'write', name);
    assert.notEqual(c.agents, false, `${name} is people only already: take it off the list`);
    if (NOT_PHYSICAL[name]) assert.ok(!c.witness, `${name} is flagged witness: take it off NOT_PHYSICAL`);
  }
});

test('#316: the shared task "done" and the journey and unit steps that record a fact seen are flagged witness', () => {
  for (const name of ['ospeli_tasks_complete', 'ospeli_critcare_admit', 'ospeli_critcare_record_left', 'ospeli_transfers_step', 'ospeli_transfers_vehicle_crew']) {
    assert.equal(commandByName(name).witness, true, name);
  }
});

// The #316 done-when, on the kinds of shared task this branch has (a clean, a patient move).
const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });
async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  return { core, wards };
}

test('#316: an agent\'s "done" on a shared task is refused (witness) and nothing is queued; a pick-up, a hand-back, a move to the front and a request are still proposals', async () => {
  const { core, wards } = await site();
  const move = await runCommand(core, 'ospeli_tasks_request', { kind: 'patient-move', locationId: 'ward-a1-bed-04', toLocationId: 'dept-imaging', detail: 'Wheelchair' }, human('ward-nurse'));
  const room = await runCommand(core, 'ospeli_tasks_request', { kind: 'room-clean', locationId: 'ward-a3', detail: 'Spill' }, human('ward-nurse'));
  for (const [role, taskId] of [['porter', move.taskId], ['cleaner', room.taskId], ['support-supervisor', move.taskId]]) {
    const agent = `done-bot-${role}`;
    await runCommand(core, 'ospeli_agents_add', { name: agent, role, wards, days: 30 }, human('coo'));
    const bot = { type: 'agent', role, agent };
    for (const opts of [{}, { dryRun: true }]) {
      const before = (await core.proposals()).length;
      await assert.rejects(runCommand(core, 'ospeli_tasks_complete', { taskId }, bot, opts), (err) => err instanceof CommandError
        && err.code === 'forbidden' && err.detail?.witness === true && err.detail?.peopleOnly === true && /a person who was there records this/.test(err.message));
      assert.equal((await core.proposals()).length, before, `${role}: a proposal was queued`);
    }
  }
  // What an agent may still propose: a pick-up, a move to the front, a new request; and a hand-back.
  const bot = { type: 'agent', role: 'porter', agent: 'done-bot-porter' };
  assert.equal((await runCommand(core, 'ospeli_tasks_start', { taskId: move.taskId }, bot)).status, 'proposed');
  const lead = { type: 'agent', role: 'support-supervisor', agent: 'done-bot-support-supervisor' };
  assert.equal((await runCommand(core, 'ospeli_tasks_set_priority', { taskId: room.taskId, priority: 'urgent' }, lead)).status, 'proposed');
  await runCommand(core, 'ospeli_agents_add', { name: 'ask-bot', role: 'ward-nurse', wards, days: 30 }, human('coo'));
  assert.equal((await runCommand(core, 'ospeli_tasks_request', { kind: 'room-clean', locationId: 'ward-b2', detail: 'Spill' }, { type: 'agent', role: 'ward-nurse', agent: 'ask-bot' })).status, 'proposed');
  await runCommand(core, 'ospeli_tasks_start', { taskId: move.taskId }, human('porter'));
  assert.equal((await runCommand(core, 'ospeli_tasks_release', { taskId: move.taskId, reason: commandByName('ospeli_tasks_release').input.properties.reason.enum[0] }, bot)).status, 'proposed');
});

test('#316: an agent\'s "done" queued before the rule is out of date at Accept and writes nothing', async () => {
  const { core } = await site();
  const { taskId } = await runCommand(core, 'ospeli_tasks_request', { kind: 'room-clean', locationId: 'ward-a3', detail: 'Spill' }, human('ward-nurse'));
  const p = await core.propose({ type: 'agent', role: 'cleaner', agent: 'old-bot' }, 'ospeli_tasks_complete', { taskId }, {});
  const before = (await core.events()).length;
  const res = await runCommand(core, 'ospeli_proposals_accept', { id: p.id }, human('cleaner'));
  assert.equal(res.status, 'expired');
  const after = (await core.events()).slice(before);
  assert.ok(after.every((e) => e.type.startsWith('proposal.') || e.type.startsWith('agent.')), after.map((e) => e.type).join(', '));
});
