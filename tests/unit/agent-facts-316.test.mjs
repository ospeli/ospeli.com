// Agents and physical facts, registry-wide (ospeli/ospeli#316, after the witness rule of #227;
// panel night list 28 Dec, item 6). A physical fact is something only a person who was there can
// know: a clean finished, goods or a patient delivered, a patient in a bed or gone, a reading taken.
// Every write an agent may still propose is named below, each with a one-line reason why it is not
// such a fact, or it carries the witness flag (people only). A new agent-proposable write fails this
// test until someone decides which it is. Reasons that begin "Open" are physical facts, or may be,
// left as proposals until a person decides: they are listed so the question cannot be forgotten.
// Then #316 itself: "delivered" and "clean finished" (ospeli_tasks_complete) are witness facts
// (settled by the panel record), so an agent's "done" is refused with a plain reason and nothing is
// queued, while a pick-up, a hand-back, a move to the front and a new request stay proposals.
// Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName, listCommands, describeCommand, CommandError } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

const MAP = 'a process map is a drawing of the work, not work done';
// Agent-proposable writes that do not record a physical fact. Taking one off means flagging it
// witness (people only) or saying here why not.
const NOT_A_FACT_SEEN = {
  ospeli_beds_allocate: 'holds a free bed for a waiting patient, a plan',
  ospeli_beds_cancel_allocation: 'releases a held bed, a decision',
  ospeli_beds_take_out_of_service: 'takes an empty bed out of use with a reason, a decision; the repair is a work order (people only)',
  ospeli_beds_return_to_service: 'a decision to use the bed again; the repair is the work order, which is people only',
  ospeli_workorders_report_fault: 'reports a fault, a request (#227)',
  ospeli_workorders_assign: 'gives a work order to a team, a decision',
  ospeli_maps_create: MAP,
  ospeli_maps_step_add: MAP,
  ospeli_maps_step_update: MAP,
  ospeli_maps_step_move: MAP,
  ospeli_maps_step_remove: MAP,
  ospeli_maps_try_suggestion: MAP,
  ospeli_maps_hide_suggestion: MAP,
  ospeli_maps_reset_proposed: MAP,
  ospeli_tasks_request: 'asks a team for a job, a request (#316: an agent may propose it)',
  ospeli_tasks_release: 'hands a started job back to the queue with a reason, a decision (#316: an agent may propose it)',
  ospeli_tasks_set_priority: 'moves a job in its team\'s queue, a decision (#316: an agent may propose it)',
  ospeli_tasks_cancel: 'cancels a job someone asked for, a decision',
  ospeli_stock_request: 'asks a store for stock, a request',
  ospeli_stock_request_cancel: 'cancels a request, a decision',
  ospeli_stock_write_off: 'a person decides stock is not fit to use (#227); the count that finds a difference is people only',
  ospeli_stock_hold: 'puts stock on hold while someone looks into it, a decision (#227)',
  ospeli_stock_out_start: 'declares a stock-out, a decision (#227)',
  ospeli_stock_out_end: 'closes a stock-out; the item back is shown by counts and receipts, which are people only (#227)',
  ospeli_slots_session_plan: 'plans a session, a plan',
  ospeli_slots_move: 'moves a booking, a plan',
  ospeli_slots_cancel: 'cancels a booking, a decision',
  ospeli_slots_reminder_record: 'a reply the patient gave by phone or message, not something seen',
  ospeli_codes_close: 'closes a code when the episode ends, record-keeping',
  ospeli_actions_create: 'raises an action, a plan',
  ospeli_actions_update: 'changes an action\'s wording, owner, place or check date, a plan',
  ospeli_actions_due_set: 'sets an action\'s due date, a plan',
  ospeli_actions_link: 'links an action to another record it answers, a plan',
  ospeli_experience_complaint_log: 'logs what someone said, not something seen',
  ospeli_experience_record_update: 'acknowledge, reply, owner and close are steps of a complaint: messages and decisions',
  ospeli_experience_action_set: 'agrees or closes an action on a complaint, a decision',
  ospeli_stores_order_remind: 'a reminder about a waiting order, a message',
  ospeli_facilities_outage_start: 'the building system shows the supply stopped (#227: judged not a witness fact)',
  ospeli_facilities_outage_end: 'the building system shows the supply back (#227: judged not a witness fact)',
  ospeli_transfers_request: 'books a journey, a request',
  ospeli_transfers_assign: 'gives a journey to a vehicle, a plan',
  ospeli_transfers_delay: 'marks a journey delayed with a reason, a decision',
  ospeli_transfers_cancel: 'cancels a journey before it departs, a decision',
  ospeli_transfers_vehicle_status: 'takes a vehicle off the road or back, a decision',
  ospeli_transfers_vehicle_crew: 'Open (#227): a crew\'s sign-on for the shift, a staffing declaration like ospeli_critcare_set_staffed, but only the crew knows it is on the vehicle',
  ospeli_diagnostics_request_record: 'records that a test was asked for, a request',
  ospeli_diagnostics_result_record: 'the lab\'s release time, held by the lab system (#227: judged not a witness fact)',
  ospeli_diagnostics_request_cancel: 'cancels a request not yet at the lab, a decision',
  ospeli_pharmacy_request_raise: 'asks the pharmacy for something, a request',
  ospeli_pharmacy_request_cancel: 'cancels a request not collected, a decision',
  ospeli_maternity_close: 'a closure to admissions is the unit\'s decision',
  ospeli_maternity_reopen: 'a reopening is the unit\'s decision',
  ospeli_critcare_set_staffed: 'staffing is a rota decision, not something seen at the bed',
  ospeli_critcare_close_bed: 'closes an empty bed with a reason, a decision',
  ospeli_critcare_reopen_bed: 'reopens a closed bed, a decision',
  ospeli_critcare_hold_bed: 'holds a bed for a patient on the way, a plan',
  ospeli_critcare_release_hold: 'releases a held bed, a decision',
  ospeli_critcare_end_referral: 'a referral ended without a bed here, the team\'s decision',
  ospeli_critcare_mark_ready: 'the clinical team\'s decision is recorded, not something seen',
  ospeli_critcare_withdraw_ready: 'the team changed its decision',
  ospeli_critcare_ward_bed_asked: 'a ward bed was asked for, a message between people',
  ospeli_critcare_ward_bed_offered: 'a ward offered a bed, a message between people',
  ospeli_community_missed_next_step: 'what happens next after a missed visit, a decision',
  ospeli_community_missed_next_step_undo: 'takes back a next step picked by mistake, a decision',
  ospeli_reporting_report_draft: 'marks a report ready for checking, a decision about a document',
};
// Writes flagged on some steps only: why the steps an agent may still propose are not facts seen.
const OTHER_STEPS = {
  ospeli_actions_status: 'in-progress and dropped are decisions; done is people only',
  ospeli_budgets_actual_record: 'spend imported from a sheet comes from a document; entered is people only',
  ospeli_codes_open: 'opening a code for a referral is record-keeping; a patient at the desk now is people only',
  ospeli_pharmacy_request_step: 'hold, resume and the queue moves are decisions; start and ready are people only',
  ospeli_publichealth_session_report: '"not held" with a reason is a record that it did not run; "held", with doses given, is people only',
  ospeli_slots_book: 'a booking is a plan; arrived now is people only',
  ospeli_slots_session_change: 'reduced and cancelled are decisions; held is people only',
  ospeli_stores_order_step: 'requested, approved, ordered and cancelled are decisions; delivered is people only',
  // Security read, 29 Dec: the three "Open" entries settled. The steps that record something seen are people only.
  ospeli_tasks_start: 'a pick-up is taking a job on (#316 keeps it a proposal); the clean of a bed, which marks the bed being cleaned, is people only',
  ospeli_codes_stage: 'a stage is a step of an episode, record-keeping; birthing-room and postnatal say where a patient is now and are people only',
  ospeli_maternity_counts_set: 'rooms and spaces open are a staffing declaration; spaces in use counts babies in the spaces now and is people only',
};
// Physical facts this item flags (people only); each matches a command or step already flagged.
const FLAGGED_BY_316 = {
  ospeli_tasks_complete: true, // clean finished, patient or goods delivered (settled, panel 28 Dec)
  ospeli_transfers_step: true, // arrived, departed, handed over; its undo is people only (#216)
  ospeli_critcare_admit: true, // a patient is in a unit bed, as ospeli_beds_admit
  ospeli_critcare_record_left: true, // a patient left the unit, as ospeli_beds_mark_vacated
  ospeli_publichealth_temperature_record: true, // a reading from a thermometer, as ospeli_stock_count
  ospeli_publichealth_session_report: { field: 'outcome', values: ['held'] }, // as ospeli_slots_session_change "held"
  // Security read, 29 Dec: the "Open" entries that record something seen.
  ospeli_tasks_start: { field: 'task kind', values: ['bed-clean'] }, // as ospeli_beds_start_clean
  ospeli_codes_stage: { field: 'stage', values: ['birthing-room', 'postnatal'] }, // where a patient is now
  ospeli_maternity_counts_set: { field: 'spacesInUse', values: ['sent'] }, // babies in the spaces now
};

const raw = () => listCommands().map((c) => commandByName(c.name)).filter(Boolean);
// What an agent may call and have queued for a person: a write that is not people only as a whole.
const proposable = () => raw().filter((c) => c.kind === 'write' && c.agents !== false && c.witness !== true);

test('#316: every write an agent may propose is a fact seen flagged people only, or is listed with a one-line reason', () => {
  const list = proposable();
  assert.ok(list.length > 40, `only ${list.length} agent-proposable writes found: the registry did not load`);
  const open = [];
  for (const c of list) {
    if (c.witness) { if (!OTHER_STEPS[c.name]) open.push(`${c.name}: people only on ${c.witness.field} ${c.witness.values.join(', ')}; say in OTHER_STEPS why its other steps are not facts seen`); continue; }
    if (!NOT_A_FACT_SEEN[c.name]) open.push(`${c.name}: "${(c.summary || '').slice(0, 120)}"`);
  }
  assert.deepEqual(open, [], `An agent may propose these writes and nobody has said whether they record a physical fact. Flag each witness (people only) or list it in NOT_A_FACT_SEEN with a one-line reason:\n${open.join('\n')}`);
});

test('#316: each reason is one line, and the lists name only writes an agent may still propose', () => {
  const byName = new Map(raw().map((c) => [c.name, c]));
  for (const [name, why] of [...Object.entries(NOT_A_FACT_SEEN), ...Object.entries(OTHER_STEPS)]) {
    assert.ok(typeof why === 'string' && why.trim().length >= 10 && why.length <= 200 && !/\n/.test(why), `${name}: the reason must be one line`);
    const c = byName.get(name);
    assert.ok(c, `${name} is not a command: take it off the list`);
    assert.equal(c.kind, 'write', name);
    assert.notEqual(c.agents, false, `${name} is people only already: take it off the list`);
    assert.notEqual(c.witness, true, `${name} is flagged witness as a whole: take it off the list`);
    if (NOT_A_FACT_SEEN[name]) assert.ok(!c.witness, `${name} is flagged on some steps: say why its other steps are not facts seen in OTHER_STEPS instead`);
    else assert.ok(c.witness, `${name} is not flagged on any step: list it in NOT_A_FACT_SEEN instead`);
  }
});

test('#316: the physical facts this item found are people only, and commands.json says so', () => {
  for (const [name, w] of Object.entries(FLAGGED_BY_316)) {
    const own = commandByName(name).witness;
    assert.deepEqual(own === true ? own : { field: own?.field, values: own?.values }, w, name);
    const d = describeCommand(name);
    if (w === true) {
      assert.equal(d.agentsMayCall, false, name);
      assert.match(d.agentBehaviour, /people only: a person who was there records this/, name);
    } else assert.deepEqual(d.witnessSteps.values, w.values, name);
    // The summary an agent reads must not still promise a proposal for what is refused.
    if (w === true) assert.doesNotMatch(d.summary, /agent's call becomes a proposal|an agent may propose/i, `${name}: its summary still says an agent may propose it`);
  }
});

// The #316 done-when, on the shared task kinds this build has (a room clean, a patient move, an
// item run, an equipment move) and on the clean of a vacated bed.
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
const bot = async (core, wards, role) => {
  const agent = `done-bot-${role}`;
  await runCommand(core, 'ospeli_agents_add', { name: agent, role, wards, days: 30 }, human('coo'));
  return { type: 'agent', role, agent };
};

test('#316: an agent\'s "done" on a shared task is refused with a plain reason, on a call and a dry run, and nothing is queued', async () => {
  const { core, wards } = await site();
  const jobs = [];
  for (const [kind, extra] of [['room-clean', {}], ['patient-move', { toLocationId: 'dept-imaging' }], ['item-run', { toLocationId: 'dept-imaging' }], ['equipment-move', { toLocationId: 'dept-imaging' }]]) {
    const k = commandByName('ospeli_tasks_request').input.properties;
    assert.ok(k.kind.enum.includes(kind), `${kind} is a task kind in this build`);
    const kinds = await runCommand(core, 'ospeli_tasks_kinds', {}, human('ward-nurse'));
    const def = kinds.kinds.find((x) => x.id === kind);
    const input = { kind, locationId: 'ward-a3', ...(def.needsTo ? extra : {}), ...(def.details?.length ? { detail: def.details[0] } : {}) };
    jobs.push((await runCommand(core, 'ospeli_tasks_request', input, human('ward-nurse'))).taskId);
  }
  const bed = (await runCommand(core, 'ospeli_beds_board', {}, human('bed-manager'))).beds.find((b) => b.state === 'occupied');
  await runCommand(core, 'ospeli_beds_mark_vacated', { bedId: bed.id }, human('ward-nurse'));
  jobs.push(`clean-${bed.id}`);
  const roles = commandByName('ospeli_tasks_complete').roles;
  for (const role of roles) {
    const who = await bot(core, wards, role);
    for (const taskId of jobs) {
      for (const opts of [{}, { dryRun: true }]) {
        const before = (await core.proposals()).length;
        const events = await core.eventCount();
        await assert.rejects(runCommand(core, 'ospeli_tasks_complete', { taskId }, who, opts), (err) => err instanceof CommandError
          && err.code === 'forbidden' && err.detail?.witness === true && err.detail?.peopleOnly === true
          && /^People only: a person who was there records this\. An agent cannot have seen it/.test(err.message), `${role} on ${taskId}`);
        assert.equal((await core.proposals()).length, before, `${role} on ${taskId}: a proposal was queued`);
        assert.equal(await core.eventCount(), events, `${role} on ${taskId}: something was written`);
      }
    }
  }
  // A person who did the job still marks it done.
  assert.equal((await runCommand(core, 'ospeli_tasks_complete', { taskId: jobs[0] }, human('cleaner'))).status, 'done');
});

test('#316: a pick-up, a hand-back, a move to the front and a new request are still proposals for a person', async () => {
  const { core, wards } = await site();
  const move = await runCommand(core, 'ospeli_tasks_request', { kind: 'patient-move', locationId: 'ward-a1', toLocationId: 'dept-imaging', detail: (await runCommand(core, 'ospeli_tasks_kinds', {}, human('ward-nurse'))).kinds.find((k) => k.id === 'patient-move').details?.[0] }, human('ward-nurse'));
  const porter = await bot(core, wards, 'porter');
  assert.equal((await runCommand(core, 'ospeli_tasks_start', { taskId: move.taskId }, porter)).status, 'proposed');
  const lead = await bot(core, wards, 'support-supervisor');
  assert.equal((await runCommand(core, 'ospeli_tasks_set_priority', { taskId: move.taskId, priority: 'urgent' }, lead)).status, 'proposed');
  const nurse = await bot(core, wards, 'ward-nurse');
  assert.equal((await runCommand(core, 'ospeli_tasks_request', { kind: 'room-clean', locationId: 'ward-b2', detail: 'Spill' }, nurse)).status, 'proposed');
  await runCommand(core, 'ospeli_tasks_start', { taskId: move.taskId }, human('porter'));
  const reason = commandByName('ospeli_tasks_release').input.properties.reason.enum[0];
  assert.equal((await runCommand(core, 'ospeli_tasks_release', { taskId: move.taskId, reason }, porter)).status, 'proposed');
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
  const open = await runCommand(core, 'ospeli_tasks_list', { state: 'open', limit: 500 }, human('cleaner'));
  assert.ok(open.tasks.some((t) => t.id === taskId), 'the task is still open');
});

// Security read, 29 Dec: the steps of the three "Open" entries that record something seen are refused
// to an agent with a plain reason, and nothing is queued; their other steps are still proposals.
const refusedSeen = (err) => err instanceof CommandError && err.code === 'forbidden' && err.detail?.witness === true && err.detail?.peopleOnly === true
  && /^People only: a person who was there records this\. An agent cannot have seen it/.test(err.message);
async function noneQueued(core, call) {
  const before = (await core.proposals()).length; const events = await core.eventCount();
  await assert.rejects(call(), refusedSeen);
  assert.equal((await core.proposals()).length, before, 'a proposal was queued');
  assert.equal(await core.eventCount(), events, 'something was written');
}

test('security read: an agent cannot start the clean of a vacated bed; a person can, and a pick-up is still a proposal', async () => {
  const { core, wards } = await site();
  const bed = (await runCommand(core, 'ospeli_beds_board', {}, human('bed-manager'))).beds.find((b) => b.state === 'occupied');
  await runCommand(core, 'ospeli_beds_mark_vacated', { bedId: bed.id }, human('ward-nurse'));
  const cleaner = await bot(core, wards, 'cleaner');
  for (const opts of [{}, { dryRun: true }]) await noneQueued(core, () => runCommand(core, 'ospeli_tasks_start', { taskId: `clean-${bed.id}` }, cleaner, opts));
  assert.match(describeCommand('ospeli_tasks_start').witnessSteps.note, /task kind bed-clean/);
  const { taskId } = await runCommand(core, 'ospeli_tasks_request', { kind: 'room-clean', locationId: 'ward-a3', detail: 'Spill' }, human('ward-nurse'));
  assert.equal((await runCommand(core, 'ospeli_tasks_start', { taskId }, cleaner)).status, 'proposed');
  assert.equal((await runCommand(core, 'ospeli_tasks_start', { taskId: `clean-${bed.id}` }, human('cleaner'))).status, 'done');
  // Queued before the rule: out of date at Accept.
  const bed2 = (await runCommand(core, 'ospeli_beds_board', {}, human('bed-manager'))).beds.find((b) => b.state === 'occupied');
  await runCommand(core, 'ospeli_beds_mark_vacated', { bedId: bed2.id }, human('ward-nurse'));
  const p = await core.propose({ type: 'agent', role: 'cleaner', agent: 'old-bot' }, 'ospeli_tasks_start', { taskId: `clean-${bed2.id}` }, {});
  assert.equal((await runCommand(core, 'ospeli_proposals_accept', { id: p.id }, human('cleaner'))).status, 'expired');
});

test('security read: an agent cannot say a maternity patient is in a birthing room or a postnatal bed, nor how many spaces are in use', async () => {
  const { core, wards } = await site();
  const at = await runCommand(core, 'ospeli_codes_open', { kind: 'maternity-stay', service: 'maternity-care', source: 'walk-in' }, human('midwife-in-charge'));
  assert.equal(at.stage, 'assessment');
  const mw = await bot(core, wards, 'midwife-in-charge');
  for (const stage of ['birthing-room', 'postnatal']) await noneQueued(core, () => runCommand(core, 'ospeli_codes_stage', { code: at.code, stage }, mw));
  assert.equal((await runCommand(core, 'ospeli_codes_stage', { code: at.code, stage: 'ready-home' }, mw)).status, 'proposed');
  await noneQueued(core, () => runCommand(core, 'ospeli_maternity_counts_set', { spacesInUse: 3 }, mw));
  await noneQueued(core, () => runCommand(core, 'ospeli_maternity_counts_set', { roomsOpen: 4, spacesInUse: 3 }, mw));
  assert.equal((await runCommand(core, 'ospeli_maternity_counts_set', { roomsOpen: 4 }, mw)).status, 'proposed');
  assert.equal((await runCommand(core, 'ospeli_maternity_counts_set', { spacesInUse: 3 }, human('midwife-in-charge'))).status, 'done');
});
