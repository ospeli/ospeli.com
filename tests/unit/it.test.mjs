// D3 IT, digital and cyber operations, slice 1: report an IT problem in three picks (a task of the
// shared task object), the service desk queue with ages, security checks (people only) and their
// follow-up actions (the shared action object). KPIs recomputed by hand from the event log; attack
// tests for typed text, unknown fields, roles and agents. Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { ALL_ROLES } from '../../web/app/core/kit.js';
import { loadHospital } from './hospital-clock.mjs';
import * as pack from '../../web/app/modules/it/commands.js';
import {
  URGENCY, URGENT_DETAIL, kpiOpenReports, kpiMinutesToPickup, kpiHoursToFix, kpiUrgentPickedUpInTime, kpiGapsWithAction, guideSuggestions, deriveChecks,
} from '../../web/app/modules/it/logic.js';

const END = '2026-11-19T14:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const agent = (role) => ({ type: 'agent', agent: 'desk-helper', role });

async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  // The example hospital without the modules' synthetic history, so every count below starts from
  // nothing and is checked by hand. The IT history itself is tested in it-way-back-299.test.mjs.
  await loadHospital(core, { end: END, modules: false });
  return core;
}
async function agentsOn(core, role) {
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'desk-helper', role, wards, days: 30 }, human('coo'));
}
const rejects = async (p, code) => { await assert.rejects(p, (err) => { assert.equal(err.code, code, err.message); return true; }); };

test('the module is configuration on the shared core: six kinds of task for the IT service desk, actions from security checks', () => {
  assert.deepEqual(pack.TASK_TEAMS, { 'it-desk': 'IT service desk' });
  assert.deepEqual(pack.TASK_KINDS.map((k) => k.id), ['it-login', 'it-printer', 'it-network', 'it-device', 'it-app', 'it-suspicious']);
  for (const k of pack.TASK_KINDS) {
    assert.deepEqual(k.requestRoles, ALL_ROLES, `${k.id}: any member of staff may report`);
    assert.deepEqual(k.doRoles, ['it-desk', 'it-lead']);
    assert.deepEqual(k.details, URGENCY, `${k.id}: how urgent for work is a pick, never typed`);
  }
  assert.deepEqual(pack.ACTION_SOURCES, [{ kind: 'audit', roles: ['it-lead', 'it-desk'], checkRoles: ['it-lead'] }]);
  assert.deepEqual(pack.COMMANDS.map((c) => c.name), ['ospeli_it_desk', 'ospeli_it_check_record', 'ospeli_it_check_withdraw', 'ospeli_it_guide_set']);
  for (const n of ['ospeli_it_check_record', 'ospeli_it_check_withdraw', 'ospeli_it_guide_set']) assert.equal(commandByName(n).agents, false, `${n} is people only`);
  for (const k of pack.KPIS) assert.match(k.source, /local definition/, `${k.id}: no standard sets it, so it says so`);
});

test('any member of staff reports an IT problem with three picks; the desk sees it in its queue with its age, "cannot work at all" first', async () => {
  const core = await site();
  const a = await runCommand(core, 'ospeli_tasks_request', { kind: 'it-app', locationId: 'ward-a2', detail: 'Can wait' }, human('porter'));
  const b = await runCommand(core, 'ospeli_tasks_request', { kind: 'it-login', locationId: 'dept-imaging', detail: URGENT_DETAIL, priority: 'urgent' }, human('radiographer'));
  assert.equal(a.team, 'it-desk');
  const q = await runCommand(core, 'ospeli_tasks_list', { team: 'it-desk', state: 'open' }, human('it-desk'));
  assert.deepEqual(q.tasks.map((t) => t.id), [b.taskId, a.taskId], 'urgent first');
  assert.equal(q.counts.open, 2);
  assert.ok(q.tasks.every((t) => Number.isInteger(t.waitMinutes) && t.requestedAt));
  assert.equal(q.tasks[0].detail, URGENT_DETAIL);
  // The desk picks up and fixes; a ward nurse cannot.
  await rejects(runCommand(core, 'ospeli_tasks_start', { taskId: b.taskId }, human('ward-nurse')), 'forbidden');
  await runCommand(core, 'ospeli_tasks_start', { taskId: b.taskId, expectedState: 'requested' }, human('it-desk'));
  await runCommand(core, 'ospeli_tasks_complete', { taskId: b.taskId, expectedState: 'started' }, human('it-desk'));
  const d = await runCommand(core, 'ospeli_it_desk', { format: 'short' }, human('it-lead'));
  assert.deepEqual(d.queue, { open: 1, waiting: 1, cannotWork: 0 });
  assert.equal(d.kpis.find((k) => k.id === 'it-open-reports').value, 1);
});

test('attack: no typed text and no unknown field in a report; a printer already reported is named, not opened twice', async () => {
  const core = await site();
  await rejects(runCommand(core, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-a1', detail: 'Call Dr Example on 0700 900 123' }, human('ward-nurse')), 'invalid-input');
  await rejects(runCommand(core, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-a1', detail: 'Can wait', note: 'patient in bed 3' }, human('ward-nurse')), 'invalid-input');
  await rejects(runCommand(core, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-a1-bed-01', detail: 'Can wait' }, human('ward-nurse')), 'invalid-input');
  await rejects(runCommand(core, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-zz', detail: 'Can wait' }, human('ward-nurse')), 'not-found');
  const first = await runCommand(core, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-a1', detail: 'Can wait' }, human('ward-nurse'));
  await assert.rejects(runCommand(core, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-a1', detail: 'Can wait' }, human('cleaner')),
    (err) => err.code === 'conflict' && err.detail.existing === first.taskId);
  // A login is one person's problem: two at one ward are two jobs.
  await runCommand(core, 'ospeli_tasks_request', { kind: 'it-login', locationId: 'ward-a1', detail: 'Can wait' }, human('ward-nurse'));
  await runCommand(core, 'ospeli_tasks_request', { kind: 'it-login', locationId: 'ward-a1', detail: 'Can wait' }, human('ward-nurse'));
});

test('a security check is recorded by a person only, from picks; its follow-up is a shared action with the check as source', async () => {
  const core = await site();
  await rejects(runCommand(core, 'ospeli_it_check_record', { area: 'patching', result: 'gaps' }, human('ward-nurse')), 'forbidden');
  await rejects(runCommand(core, 'ospeli_it_check_record', { area: 'firewall-of-ward', result: 'gaps' }, human('it-lead')), 'invalid-input');
  await rejects(runCommand(core, 'ospeli_it_check_record', { area: 'patching', result: 'gaps', placeId: 'ward-zz' }, human('it-lead')), 'not-found');
  await rejects(runCommand(core, 'ospeli_it_check_record', { area: 'patching', result: 'gaps', comment: 'x' }, human('it-lead')), 'invalid-input');
  const c = await runCommand(core, 'ospeli_it_check_record', { area: 'patching', result: 'gaps', placeId: 'ward-a1' }, human('it-desk'));
  assert.equal(c.checkId, 'itc-00001');
  // The guide notices a check with gaps and no follow-up.
  let d = await runCommand(core, 'ospeli_it_desk', {}, human('it-lead'));
  assert.deepEqual(d.guide.suggestions.map((s) => [s.rule, s.refs]), [['gaps-no-action', ['itc-00001']]]);
  assert.equal(d.checks[0].basis.includes('ISO/IEC 27001:2022 Annex A 8.8'), true);
  // A title with a personal detail is refused; a short plain one is kept.
  await rejects(runCommand(core, 'ospeli_actions_create', { title: 'Ring 0700 900 123 about the PCs', ownerRole: 'it-desk', source: { kind: 'audit', id: c.checkId } }, human('it-lead')), 'invalid-input');
  await rejects(runCommand(core, 'ospeli_actions_create', { title: 'Patch the ward PCs', ownerRole: 'it-desk', source: { kind: 'audit', id: c.checkId } }, human('ward-nurse')), 'forbidden');
  const a = await runCommand(core, 'ospeli_actions_create', { title: 'Patch the ward PCs', ownerRole: 'it-desk', source: { kind: 'audit', id: c.checkId }, placeId: 'ward-a1' }, human('it-lead'));
  d = await runCommand(core, 'ospeli_it_desk', { format: 'short' }, human('it-lead'));
  assert.deepEqual(d.checks[0].actions, { open: 1, done: 0, dropped: 0 });
  assert.deepEqual(d.guide.suggestions, []);
  assert.equal(d.kpis.find((k) => k.id === 'it-gaps-with-action').value, 100);
  // Done by the desk; "did it work" by the lead.
  await runCommand(core, 'ospeli_actions_status', { actionId: a.actionId, status: 'done' }, human('it-desk'));
  await rejects(runCommand(core, 'ospeli_actions_check', { actionId: a.actionId, result: 'worked' }, human('it-desk')), 'forbidden');
  await runCommand(core, 'ospeli_actions_check', { actionId: a.actionId, result: 'worked' }, human('it-lead'));
});

test('agents: off by default; a check and the guide switch are refused; a follow-up an agent asks for waits for a person, with its source', async () => {
  const core = await site();
  const c = await runCommand(core, 'ospeli_it_check_record', { area: 'backups', result: 'gaps' }, human('it-lead'));
  await rejects(runCommand(core, 'ospeli_actions_create', { title: 'Run a test restore', ownerRole: 'it-desk', source: { kind: 'audit', id: c.checkId } }, agent('it-lead')), 'agents-off');
  await agentsOn(core, 'it-lead');
  await rejects(runCommand(core, 'ospeli_it_check_record', { area: 'backups', result: 'ok' }, agent('it-lead')), 'forbidden');
  await rejects(runCommand(core, 'ospeli_it_guide_set', { on: false }, agent('it-lead')), 'forbidden');
  const before = (await core.events()).length;
  const out = await runCommand(core, 'ospeli_actions_create', { title: 'Run a test restore', ownerRole: 'it-desk', source: { kind: 'audit', id: c.checkId } }, agent('it-lead'));
  assert.equal(out.status, 'proposed');
  assert.equal((await core.events()).filter((e) => e.type.startsWith('action.')).length, 0, 'nothing changes until a person says yes');
  assert.ok((await core.events()).length >= before);
  const list = await runCommand(core, 'ospeli_proposals_list', { status: 'pending' }, human('it-lead'));
  const p = list.proposals.find((x) => x.command === 'ospeli_actions_create');
  assert.deepEqual(p.input.source, { kind: 'audit', id: c.checkId }, 'the proposal names the check it answers');
  const yes = await runCommand(core, 'ospeli_proposals_accept', { id: p.id }, human('it-lead'));
  assert.equal(yes.status, 'accepted');
  const d = await runCommand(core, 'ospeli_it_desk', { format: 'short' }, human('it-lead'));
  assert.equal(d.checks[0].actions.open, 1);
});

test('the guide switch: people only, the lead only; off means no suggestions and everything else the same', async () => {
  const core = await site();
  await runCommand(core, 'ospeli_it_check_record', { area: 'leavers', result: 'gaps' }, human('it-lead'));
  await rejects(runCommand(core, 'ospeli_it_guide_set', { on: false }, human('it-desk')), 'forbidden');
  await rejects(runCommand(core, 'ospeli_it_guide_set', { on: true }, human('it-lead')), 'conflict');
  await runCommand(core, 'ospeli_it_guide_set', { on: false }, human('it-lead'));
  const d = await runCommand(core, 'ospeli_it_desk', { format: 'short' }, human('it-lead'));
  assert.equal(d.guide.on, false);
  assert.deepEqual(d.guide.suggestions, []);
  assert.equal(d.checks.length, 1);
  await runCommand(core, 'ospeli_tasks_request', { kind: 'it-device', locationId: 'ward-b1', detail: 'Can wait' }, human('ward-nurse'));
});

// ---- KPIs by hand, from a small event log ----
const T0 = Date.parse('2026-11-10T08:00:00.000Z');
const at = (min) => new Date(T0 + min * 60e3).toISOString();
const req = (id, min, kind, detail, place = 'ward-a1') => ({ type: 'task.requested', subject: id, actorRole: 'ward-nurse', at: at(min), data: { kind, locationId: place, toLocationId: null, priority: detail === URGENT_DETAIL ? 'urgent' : 'routine', detail } });
const step = (type, id, min, data = null) => ({ type, subject: id, actorRole: 'it-desk', at: at(min), data });
const EVENTS = [
  req('task-00001', 0, 'it-login', URGENT_DETAIL), step('task.started', 'task-00001', 10), step('task.completed', 'task-00001', 70),
  req('task-00002', 5, 'it-printer', 'Can wait'), step('task.started', 'task-00002', 125), step('task.completed', 'task-00002', 245),
  req('task-00003', 20, 'it-app', URGENT_DETAIL), step('task.started', 'task-00003', 80),                         // picked up late
  req('task-00004', 30, 'it-network', URGENT_DETAIL), step('task.cancelled', 'task-00004', 35, { reason: 'No longer needed' }),
  req('task-00005', 200, 'it-device', URGENT_DETAIL),                                                              // waiting past 30 min at 300
  req('task-00006', 290, 'it-device', URGENT_DETAIL),                                                              // waiting, inside the window at 300
  req('task-00007', 0, 'patient-move', null),                                                                      // not an IT kind
  { type: 'it.check-recorded', subject: 'itc-00001', actorRole: 'it-lead', at: at(1), data: { area: 'patching', result: 'gaps' } },
  { type: 'it.check-recorded', subject: 'itc-00002', actorRole: 'it-lead', at: at(2), data: { area: 'backups', result: 'gaps' } },
  { type: 'it.check-recorded', subject: 'itc-00003', actorRole: 'it-lead', at: at(3), data: { area: 'malware', result: 'ok' } },
  { type: 'it.check-recorded', subject: 'itc-00004', actorRole: 'it-lead', at: at(4), data: { area: 'not-an-area', result: 'gaps' } }, // malformed: left out
  { type: 'action.created', subject: 'act-00001', actorRole: 'it-lead', at: at(5), data: { title: 'Patch the ward PCs', ownerRole: 'it-desk', sourceKind: 'audit', sourceId: 'itc-00001' } },
  { type: 'action.created', subject: 'act-00002', actorRole: 'it-lead', at: at(6), data: { title: 'Test restore', ownerRole: 'it-desk', sourceKind: 'audit', sourceId: 'itc-00002' } },
  { type: 'action.status', subject: 'act-00002', actorRole: 'it-lead', at: at(7), data: { status: 'dropped', reason: 'Raised by mistake' } },
];
const NOW = at(300);

test('KPIs recomputed by hand from the event log', () => {
  // Open: task-00003 (started), 00005, 00006 (waiting). 00007 is not an IT kind.
  assert.deepEqual(kpiOpenReports(EVENTS), { value: 3, numerator: 3, denominator: null });
  // Picked up: 00001 after 10 min, 00002 after 120, 00003 after 60 -> median 60.
  assert.deepEqual(kpiMinutesToPickup(EVENTS, { now: NOW }), { value: 60, numerator: null, denominator: 3 });
  // Only pick-ups in [at(50), at(130)): 00002 (120) and 00003 (60) -> median 90.
  assert.equal(kpiMinutesToPickup(EVENTS, { since: at(50), until: at(130) }).value, 90);
  // Fixed: 00001 in 70 min, 00002 in 240 min -> median 155 min = 2.583 h -> 2.6.
  assert.deepEqual(kpiHoursToFix(EVENTS, {}), { value: 2.6, numerator: null, denominator: 2 });
  // "Cannot work at all": 00001 in time (10), 00003 late (60), 00004 cancelled before pick-up (left out),
  // 00005 waiting 100 min (late), 00006 waiting 10 min (left out) -> 1 of 3 = 33%.
  assert.deepEqual(kpiUrgentPickedUpInTime(EVENTS, { now: NOW }), { value: 33, numerator: 1, denominator: 3 });
  // Checks with gaps: itc-00001 (open action), itc-00002 (only a dropped action) -> 1 of 2 = 50%. The malformed check is left out.
  assert.deepEqual(kpiGapsWithAction(EVENTS, {}), { value: 50, numerator: 1, denominator: 2 });
  assert.deepEqual(deriveChecks(EVENTS).map((c) => c.id), ['itc-00001', 'itc-00002', 'itc-00003']);
  // Nothing in an empty period.
  assert.equal(kpiHoursToFix(EVENTS, { since: at(1000) }).value, null);
  assert.equal(kpiGapsWithAction(EVENTS, { since: at(1000) }).value, null);
});

test('guide rules by hand: an urgent report waiting too long, three of one problem at one place, a check with gaps and no follow-up', () => {
  const extra = [req('task-00008', 280, 'it-printer', 'Can wait', 'ward-b1'), req('task-00009', 285, 'it-printer', 'Can work, but slowly', 'ward-b1'), req('task-00010', 288, 'it-printer', URGENT_DETAIL, 'ward-b1')];
  const s = guideSuggestions([...EVENTS, ...extra], { now: NOW });
  assert.deepEqual(s.map((x) => [x.rule, x.refs]), [
    ['urgent-waiting', ['task-00005']],
    ['repeat-place', ['task-00008', 'task-00009', 'task-00010']],
    ['gaps-no-action', ['itc-00002']],
  ]);
  for (const x of s) assert.match(x.basis, /example setting, not a standard/);
  assert.deepEqual(guideSuggestions([...EVENTS, { type: 'it.guide-set', subject: 'it-guide', actorRole: 'it-lead', at: at(299), data: { on: false } }], { now: NOW }), []);
});
