// Lane C (C3) tests for the shared action object (core/actions.js, core/action-commands.js), adding
// only what core-actions.test.mjs and action-adversarial.test.mjs do not already cover:
//   1. an offline reload (the browser closed and opened again on the same stored data) keeps every
//      action and its state, the numbering, the double-tap rule and the audit chain;
//   2. undo of each people-only step (done, "did it work"), and which role may undo whose;
//   3. every count the object exposes (open, overdue, done in a period, checked, worked, median),
//      recounted by hand from a small synthetic log;
//   4. the edges of a period and of the site's day.
// Tests named "DEFECT:" fail on purpose against the current code and stay red until it is fixed.
// Synthetic data only: the example site and invented record ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as actions from '../../web/app/core/actions.js';
import { actionCommands } from '../../web/app/core/action-commands.js';

const END = '2026-11-06T18:00:00.000Z'; // 14:00 on 6 Nov on the example site (UTC-4)
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'c3-bot') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;

const PACK = {
  id: 'c3actions',
  ACTION_SOURCES: [
    { kind: 'incident', roles: ['ops-manager', 'ward-nurse'], checkRoles: ['ops-manager'] },
    { kind: 'audit', roles: ['quality-lead'], idPattern: '^aud-[0-9]{3}$' },
  ],
};
const CMD_LIST = actionCommands([PACK]);
const CMDS = Object.fromEntries(CMD_LIST.map((c) => [c.name, c]));

async function run(core, name, input, role = 'ops-manager') {
  const c = CMDS[name];
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
  if (!c.roles.includes(role)) throw new CommandError('forbidden', `${role} cannot run ${name}`);
  if (c.check) c.check(input);
  return c.run(core, input, { actor: human(role), wards: null });
}
async function site(adapter = new MemoryAdapter()) {
  const time = { now: END };
  const core = await Core.open({ adapter, clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return { core, time, adapter };
}
const later = (time, hours) => { time.now = new Date(Date.parse(time.now) + hours * 3600e3).toISOString(); };
const create = (core, over = {}, role = 'ops-manager') => run(core, 'ospeli_actions_create', {
  title: 'Clear the corridor by the side rooms', ownerRole: 'ward-nurse', source: { kind: 'incident', id: 'inc-00001' }, ...over }, role);
const status = (core, actionId, s, role = 'ops-manager', extra = {}) => run(core, 'ospeli_actions_status', { actionId, status: s, ...extra }, role);
const actionEvents = (core) => core.events({ type: actions.ACTION_EVENT_TYPES });
const derive = async (core) => actions.deriveActions(await actionEvents(core));
const strip = (x) => JSON.parse(JSON.stringify(x));
const kpiValues = (out) => Object.fromEntries(out.kpis.map((k) => [k.id, k.value]));

// The stored data copied into a new adapter, as a browser's storage outlives the page: nothing is
// shared with the page that wrote it except what was stored.
function storedCopy(adapter) {
  const next = new MemoryAdapter();
  for (const [store, map] of Object.entries(adapter.data)) next.data[store] = new Map(structuredClone([...map]));
  return next;
}

// ---------------------------------------------------------------- 1. offline reload
test('C3 reload: closing and opening the app on the same stored data keeps every action, its state and its counts', async () => {
  const { core, time, adapter } = await site();
  // One action in each state, with every field set somewhere.
  await create(core, { dueDate: '2026-11-10', placeId: 'ward-a1', checkBy: '2026-11-20' }); // 1: done and checked
  await create(core, { source: { kind: 'incident', id: 'inc-00002' }, dueDate: '2026-11-07' }); // 2: in progress, then overdue
  await create(core, { source: { kind: 'incident', id: 'inc-00003' } }); // 3: dropped
  await create(core, { source: { kind: 'incident', id: 'inc-00004' }, ownerRole: 'porter' }); // 4: open, linked twice
  await create(core, { source: { kind: 'incident', id: 'inc-00005' }, checkBy: '2026-11-08' }); // 5: done, check due
  later(time, 2);
  await status(core, 'act-00002', 'in-progress', 'ward-nurse');
  await status(core, 'act-00001', 'done', 'ward-nurse');
  await run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'partly' });
  await status(core, 'act-00003', 'dropped', 'ops-manager', { reason: 'Done another way' });
  await run(core, 'ospeli_actions_link', { actionId: 'act-00004', source: { kind: 'incident', id: 'inc-00009' } });
  await run(core, 'ospeli_actions_due_set', { actionId: 'act-00004', dueDate: '2026-11-30' });
  await status(core, 'act-00005', 'done', 'ward-nurse');
  later(time, 48); // 8 Nov: act-00002 is overdue, act-00005's check is due
  const reads = async (c) => ({
    derived: strip((await derive(c)).all),
    list: await run(c, 'ospeli_actions_list', { status: 'all', limit: 500 }, 'coo'),
    kpis: await run(c, 'ospeli_actions_kpis', {}, 'coo'),
    get: await Promise.all(['act-00001', 'act-00002', 'act-00003', 'act-00004', 'act-00005'].map((actionId) => run(c, 'ospeli_actions_get', { actionId }, 'coo'))),
  });
  const before = await reads(core);
  const eventsBefore = strip(await actionEvents(core));

  // The page is closed and opened again, offline, on what was stored.
  const reopened = await Core.open({ adapter: storedCopy(adapter), clock: () => new Date(time.now) });
  const after = await reads(reopened);
  assert.deepEqual(after, before, 'every read answers the same after the reload');
  assert.deepEqual(strip(await actionEvents(reopened)), eventsBefore, 'the log is the same, event for event');
  const s = Object.fromEntries(after.derived.map((a) => [a.id, a]));
  assert.deepEqual(Object.values(s).map((a) => a.status), ['done', 'in-progress', 'dropped', 'open', 'done']);
  assert.equal(s['act-00001'].checkResult, 'partly');
  assert.equal(s['act-00003'].dropReason, 'Done another way');
  assert.deepEqual(s['act-00004'].sources.map((x) => x.id), ['inc-00004', 'inc-00009']);
  assert.deepEqual([after.list.counts.open, after.list.counts.inProgress, after.list.counts.overdue, after.list.counts.checkDue], [2, 1, 1, 1]);
  assert.equal((await reopened.verifyAudit()).ok, true, 'the audit chain still checks after the reload');

  // A tap sent again after the reload (the answer was lost when the page closed) writes nothing.
  const n = (await actionEvents(reopened)).length;
  assert.equal((await status(reopened, 'act-00005', 'done', 'ward-nurse')).events.length, 0);
  assert.equal((await run(reopened, 'ospeli_actions_check', { actionId: 'act-00001', result: 'partly' })).events.length, 0);
  assert.equal((await run(reopened, 'ospeli_actions_link', { actionId: 'act-00004', source: { kind: 'incident', id: 'inc-00009' } })).events.length, 0);
  await assert.rejects(create(reopened, { source: { kind: 'incident', id: 'inc-00004' }, ownerRole: 'porter' }), code('conflict'), 'the same action raised again is named, not duplicated');
  assert.equal((await actionEvents(reopened)).length, n);
  // Numbering carries on from the stored log, and the rules still hold on the reopened copy.
  assert.equal((await create(reopened, { source: { kind: 'incident', id: 'inc-00010' } })).actionId, 'act-00006');
  await assert.rejects(status(reopened, 'act-00001', 'open'), code('conflict'), 'a checked action stays done after a reload');
  await assert.rejects(CMDS.ospeli_actions_status.run(reopened, { actionId: 'act-00002', status: 'done' }, { actor: agent('ops-manager') }), code('forbidden'));
});

test('C3 reload: a step written on one page is seen by a second page opened on the same storage, and its double tap writes once', async () => {
  const { core, time, adapter } = await site();
  await create(core);
  const second = await Core.open({ adapter, clock: () => new Date(time.now) }); // another tab, same storage
  later(time, 1);
  const a = await status(core, 'act-00001', 'done', 'ward-nurse');
  const b = await status(second, 'act-00001', 'done', 'ward-nurse');
  assert.deepEqual([a.events.length, b.events.length], [1, 0], 'the second tab sees the first tab\'s done and writes nothing');
  assert.equal((await derive(second)).byId.get('act-00001').status, 'done');
  assert.equal((await create(second, { source: { kind: 'incident', id: 'inc-00002' } })).actionId, 'act-00002');
});

// ---------------------------------------------------------------- 2. undo of the people-only steps
test('C3 undo "done": the roles that raise from the source may reopen anyone\'s done; others may not; the log keeps both', async () => {
  const { core, time } = await site();
  await create(core, { ownerRole: 'porter', dueDate: '2026-11-08' }); // incident: raised by ops-manager or ward-nurse
  later(time, 1);
  await status(core, 'act-00001', 'done', 'porter'); // the owner may mark it done
  // Who may NOT take the done back: a role that is neither a raiser of the source nor anything else.
  for (const role of ['quality-lead', 'coo', 'bed-manager']) {
    await assert.rejects(status(core, 'act-00001', 'open', role), code('forbidden'), `${role} may not reopen`);
  }
  // A raiser may take back another role's done.
  later(time, 1);
  const n = (await actionEvents(core)).length;
  const out = await status(core, 'act-00001', 'open', 'ward-nurse');
  assert.equal(out.state, 'open');
  assert.equal((await status(core, 'act-00001', 'open', 'ops-manager')).events.length, 0, 'reopening twice writes once');
  assert.equal((await actionEvents(core)).length, n + 1);
  const a = (await derive(core)).byId.get('act-00001');
  assert.deepEqual([a.status, a.doneAt, a.doneByRole], ['open', null, null]);
  // Nothing is erased: the done and the undo both stay in the log, with their roles, and in the audit.
  const steps = (await actionEvents(core)).filter((e) => e.type === 'action.status').map((e) => [e.data.status, e.actorRole]);
  assert.deepEqual(steps, [['done', 'porter'], ['open', 'ward-nurse']]);
  const audit = (await core.auditLog()).filter((e) => e.action === 'action.status');
  assert.deepEqual(audit.map((e) => [e.detail.status, e.detail.from]), [['done', 'open'], ['open', 'done']]);
  // The counts follow the undo: open again, and once the due date passes, overdue again.
  later(time, 72);
  const k = kpiValues(await run(core, 'ospeli_actions_kpis', {}, 'coo'));
  assert.deepEqual([k['actions-open'], k['actions-overdue'], k['actions-median-days-to-done']], [1, 1, null]);
  // An agent may PROPOSE the reopen (it is not a witnessed step) but may never put "done" back.
  await CMDS.ospeli_actions_status.precheck(core, { actionId: 'act-00001', status: 'in-progress' }, { actor: agent('ops-manager') });
  await assert.rejects(CMDS.ospeli_actions_status.precheck(core, { actionId: 'act-00001', status: 'done' }, { actor: agent('ops-manager') }), (e) => code('forbidden')(e) && e.detail?.peopleOnly);
  // An agent's proposal to reopen a done action passes the precheck; a person decides.
  await status(core, 'act-00001', 'done', 'ops-manager');
  await CMDS.ospeli_actions_status.precheck(core, { actionId: 'act-00001', status: 'open' }, { actor: agent('ops-manager') });
  await assert.rejects(CMDS.ospeli_actions_status.precheck(core, { actionId: 'act-00001', status: 'open' }, { actor: agent('porter') }), code('forbidden'), 'an agent acting as the owner may not reopen either');
});

test('C3 undo "done": a raiser of an audit may not reopen an incident action, and an incident raiser may not reopen an audit action', async () => {
  const { core, time } = await site();
  await create(core); // incident
  await create(core, { source: { kind: 'audit', id: 'aud-001' }, title: 'Label the spill kits' }, 'quality-lead');
  later(time, 1);
  await status(core, 'act-00001', 'done', 'ward-nurse');
  await status(core, 'act-00002', 'done', 'quality-lead');
  await assert.rejects(status(core, 'act-00001', 'open', 'quality-lead'), code('forbidden'));
  await assert.rejects(status(core, 'act-00002', 'open', 'ops-manager'), code('forbidden'));
  await assert.rejects(status(core, 'act-00002', 'open', 'ward-nurse'), code('forbidden'), 'the owner (ward-nurse) of an audit action may not reopen it');
  assert.equal((await status(core, 'act-00002', 'open', 'quality-lead')).state, 'open');
});

test('C3 undo "did it work": once checked, no role can reopen the action, and a second, different result is refused', async () => {
  const { core, time } = await site();
  await create(core);
  later(time, 1);
  await status(core, 'act-00001', 'done', 'ward-nurse');
  await run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'worked' });
  const n = (await actionEvents(core)).length;
  for (const role of ['ops-manager', 'ward-nurse']) await assert.rejects(status(core, 'act-00001', 'open', role), code('conflict'));
  await assert.rejects(run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'did-not' }, 'ops-manager'), code('conflict'));
  // Only the check roles record a check at all: a raiser that is not a check role is refused.
  await create(core, { source: { kind: 'incident', id: 'inc-00002' } });
  await status(core, 'act-00002', 'done', 'ward-nurse');
  await assert.rejects(run(core, 'ospeli_actions_check', { actionId: 'act-00002', result: 'worked' }, 'ward-nurse'), code('forbidden'));
  assert.equal((await actionEvents(core)).length, n + 2);
});

test('DEFECT: the owner role that marked an action done by mistake cannot take its own tap back', async () => {
  // The owner may mark its action done (doRoles), but reopening uses editRoles only, so a porter who
  // tapped "done" on the wrong action must find a manager to undo it. Every other people-only tap in
  // the product offers the person who tapped a way back (walks, clinics, jobs). Expected: the role
  // that marked it done may reopen it while it is not yet checked.
  const { core, time } = await site();
  await create(core, { ownerRole: 'porter' });
  later(time, 1);
  await status(core, 'act-00001', 'done', 'porter');
  later(time, 0.01);
  const out = await status(core, 'act-00001', 'open', 'porter');
  assert.equal(out.state, 'open');
});

test('DEFECT: a "did it work" result recorded by mistake can never be corrected, so the worked share stays wrong', async () => {
  // A check is recorded once and the action stays done for good. A check role that taps "worked"
  // instead of "did not work" has no way back: no undo, no correction, and reopening is refused. The
  // "Done actions checked as worked" KPI then counts the wrong answer for ever. Expected: a check
  // role may correct the result (the wrong one and the correction both stay in the log).
  const { core, time } = await site();
  await create(core);
  later(time, 1);
  await status(core, 'act-00001', 'done', 'ward-nurse');
  await run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'worked' });
  later(time, 0.01);
  const corrector = CMD_LIST.find((c) => c.kind === 'write' && /undo|correct|uncheck/.test(c.name));
  if (corrector) {
    await run(core, corrector.name, { actionId: 'act-00001', result: 'did-not' });
  } else {
    await run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'did-not' }, 'ops-manager');
  }
  assert.equal((await derive(core)).byId.get('act-00001').checkResult, 'did-not');
  assert.equal(kpiValues(await run(core, 'ospeli_actions_kpis', {}, 'coo'))['actions-done-worked-share'], 0);
});

// ---------------------------------------------------------------- 3 and 4. every count, by hand, and the edges
// A small synthetic log on the example site (UTC-4). "now" is 14:00 on 6 Nov, today 2026-11-06.
// The period below is 10 Oct to 20 Oct on the site's calendar: [2026-10-10T04:00Z, 2026-10-20T04:00Z).
const SINCE = '2026-10-10T04:00:00.000Z';
const UNTIL = '2026-10-20T04:00:00.000Z';
function smallLog() {
  const ev = (type, subject, at, data, role = 'ops-manager') => ({ type, subject, actorRole: role, at, data });
  const made = (id, at, extra = {}) => ev('action.created', id, at, { title: `Item ${id}`, ownerRole: 'ward-nurse', sourceKind: 'incident', sourceId: `inc-${id.slice(-5)}`, ...extra });
  const st = (id, at, s, extra = {}) => ev('action.status', id, at, { status: s, ...extra });
  return [
    made('act-00001', '2026-10-01T12:00:00.000Z'), st('act-00001', SINCE, 'done'), // done exactly at the start: IN; 8 d 16 h
    made('act-00002', '2026-10-02T12:00:00.000Z'), st('act-00002', UNTIL, 'done'), // done exactly at the end: OUT; 17 d 16 h
    made('act-00003', '2026-10-03T12:00:00.000Z'), st('act-00003', '2026-10-10T03:59:59.999Z', 'done'), // 1 ms before: OUT; 6 d 16 h less 1 ms
    made('act-00004', '2026-10-04T12:00:00.000Z'), st('act-00004', '2026-10-12T12:00:00.000Z', 'done'), // done in the period...
    st('act-00004', '2026-10-13T12:00:00.000Z', 'open'), st('act-00004', '2026-10-25T12:00:00.000Z', 'done'), // ...reopened, done after it: OUT; 21 d
    made('act-00005', '2026-10-05T12:00:00.000Z'), st('act-00005', '2026-10-15T12:00:00.000Z', 'done'), // IN; 10 d
    ev('action.checked', 'act-00005', '2026-10-30T12:00:00.000Z', { result: 'worked' }), // checked after the period: still its done counts
    made('act-00006', '2026-10-06T12:00:00.000Z'), st('act-00006', '2026-10-15T12:00:00.000Z', 'dropped', { reason: 'No longer needed' }), // in no count
    made('act-00007', '2026-10-20T12:00:00.000Z', { dueDate: '2026-11-05' }), // open, overdue
    made('act-00008', '2026-10-21T12:00:00.000Z', { dueDate: '2026-11-06' }), st('act-00008', '2026-10-22T12:00:00.000Z', 'in-progress'), // due today: not overdue
    made('act-00009', '2026-10-22T12:00:00.000Z'), // open, no due date: never overdue
    made('act-00010', '2026-10-28T12:00:00.000Z', { dueDate: '2026-11-01' }), st('act-00010', '2026-11-02T12:00:00.000Z', 'done'), // done late: not overdue; 5 d
    ev('action.checked', 'act-00010', '2026-11-03T12:00:00.000Z', { result: 'partly' }),
    made('act-00011', '2026-10-11T12:00:00.000Z'), st('act-00011', '2026-10-12T12:00:00.000Z', 'dropped', { reason: 'Raised by mistake' }), // dropped in the period: OUT
  ];
}
// Counted by hand from the list above (no code):
//   open now: 7, 8, 9 = 3.  in progress: 8 = 1.  overdue on 6 Nov: 7 (due 5 Nov) = 1.
//   done, all time: 1 (8.667 d), 2 (17.667), 3 (6.667), 4 (21), 5 (10), 10 (5) = 6.
//     sorted 5, 6.667, 8.667, 10, 17.667, 21: median (8.667 + 10) / 2 = 9.333 -> 9.3.
//     checked: 5 and 10 = 2; worked: 5 = 1; share 1/6 = 16.7 % -> 17.
//   done in [10 Oct, 20 Oct): 1 and 5 = 2 (not 2: at the end; not 3: 1 ms early; not 4: done again later).
//     median (8.667 + 10) / 2 = 9.3; checked 1, worked 1; share 1/2 = 50 % (not yet checked counts below the line).
const BY_HAND_ALL = { kpis: { 'actions-open': 3, 'actions-overdue': 1, 'actions-median-days-to-done': 9.3, 'actions-done-worked-share': 17 }, counts: { done: 6, checked: 2, worked: 1 } };
const BY_HAND_PERIOD = { kpis: { 'actions-open': 3, 'actions-overdue': 1, 'actions-median-days-to-done': 9.3, 'actions-done-worked-share': 50 }, counts: { done: 2, checked: 1, worked: 1 } };

async function loaded() {
  const s = await site();
  await s.core.appendEvents(smallLog(), 'system', 'C3 hand-built action log');
  return s;
}

test('C3 counts: every count the object exposes, recounted by hand from a small log, matches the pure function, the KPI command and the list', async () => {
  const { core } = await loaded();
  const all = (await derive(core)).all;
  const pure = actions.actionKpis(all, { today: '2026-11-06' });
  assert.deepEqual({ kpis: Object.fromEntries(actions.ACTION_KPIS.map((k) => [k.id, pure[k.id]])), counts: pure.counts }, BY_HAND_ALL);
  const cmd = await run(core, 'ospeli_actions_kpis', {}, 'coo');
  assert.deepEqual({ kpis: kpiValues(cmd), counts: cmd.counts }, BY_HAND_ALL);
  const period = await run(core, 'ospeli_actions_kpis', { since: SINCE, until: UNTIL }, 'coo');
  assert.deepEqual({ kpis: kpiValues(period), counts: period.counts }, BY_HAND_PERIOD);
  // The list's counts (no period: they are counts at now) agree, and so do its filters.
  const list = await run(core, 'ospeli_actions_list', { status: 'all', limit: 500 }, 'coo');
  assert.deepEqual(list.counts, { open: 3, inProgress: 1, overdue: 1, checkDue: 0 });
  const ids = async (input) => (await run(core, 'ospeli_actions_list', { limit: 500, ...input }, 'coo')).actions.map((a) => a.id).sort();
  assert.deepEqual(await ids({}), ['act-00007', 'act-00008', 'act-00009']);
  assert.deepEqual(await ids({ overdue: true }), ['act-00007']);
  assert.deepEqual(await ids({ status: 'done' }), ['act-00001', 'act-00002', 'act-00003', 'act-00004', 'act-00005', 'act-00010']);
  assert.deepEqual(await ids({ status: 'dropped' }), ['act-00006', 'act-00011']);
  assert.equal(list.total, 11);
});

test('C3 period edges: start is in, end is out, a time with an offset is the same moment, and an empty or backwards period counts nothing', async () => {
  const { core } = await loaded();
  const k = async (input) => { const out = await run(core, 'ospeli_actions_kpis', input, 'coo'); return { ...kpiValues(out), done: out.counts.done }; };
  // Only "since": from the start, open-ended. Done at or after 10 Oct 00:00 local: 1, 2, 4 (last done 25 Oct), 5, 10 = 5.
  assert.equal((await k({ since: SINCE })).done, 5);
  // Only "until": everything before. Done before 20 Oct 00:00 local: 1, 3, 5 = 3 (2 is exactly at the end).
  assert.equal((await k({ until: UNTIL })).done, 3);
  // The same moment written with the site's offset counts the same.
  assert.deepEqual(await k({ since: '2026-10-10T00:00:00-04:00', until: '2026-10-20T00:00:00-04:00' }), await k({ since: SINCE, until: UNTIL }));
  // A period one millisecond wide at exactly act-00001's done holds just that action.
  const one = await k({ since: SINCE, until: '2026-10-10T04:00:00.001Z' });
  assert.deepEqual([one.done, one['actions-median-days-to-done'], one['actions-done-worked-share']], [1, 8.7, 0]);
  // Empty (since = until) and backwards periods: nothing done, the done-based KPIs are null (not 0),
  // and open and overdue, which are counts at now, do not change.
  for (const input of [{ since: SINCE, until: SINCE }, { since: UNTIL, until: SINCE }]) {
    const v = await k(input);
    assert.deepEqual([v.done, v['actions-median-days-to-done'], v['actions-done-worked-share'], v['actions-open'], v['actions-overdue']], [0, null, null, 3, 1], JSON.stringify(input));
  }
  // A period before anything happened, and one after: nothing.
  assert.equal((await k({ until: '2026-01-01T00:00:00.000Z' })).done, 0);
  assert.equal((await k({ since: '2027-01-01T00:00:00.000Z' })).done, 0);
});

test('C3 day edge: an action due today becomes overdue at midnight on the site\'s calendar, not at midnight UTC', async () => {
  const { core, time } = await loaded();
  const overdue = async () => {
    const k = kpiValues(await run(core, 'ospeli_actions_kpis', {}, 'coo'));
    const list = await run(core, 'ospeli_actions_list', { status: 'all', limit: 500 }, 'coo');
    assert.equal(list.counts.overdue, k['actions-overdue'], 'the list and the KPI agree');
    const flag = list.actions.find((a) => a.id === 'act-00008').overdue;
    return [k['actions-overdue'], flag];
  };
  time.now = '2026-11-07T00:00:00.000Z'; // 20:00 on 6 Nov on the site: midnight UTC has passed
  assert.deepEqual(await overdue(), [1, false], 'still 6 Nov on the site: act-00008 is due today, not overdue');
  time.now = '2026-11-07T03:59:59.999Z'; // 23:59:59.999 on 6 Nov
  assert.deepEqual(await overdue(), [1, false]);
  time.now = '2026-11-07T04:00:00.000Z'; // midnight starting 7 Nov on the site
  assert.deepEqual(await overdue(), [2, true]);
  // The day edge for the period too: done at 23:59 local on the last day is in a period that ends at
  // the next local midnight, and done at that midnight is not.
  const p = await run(core, 'ospeli_actions_kpis', { since: '2026-10-19T00:00:00-04:00', until: '2026-10-20T00:00:00-04:00' }, 'coo');
  assert.equal(p.counts.done, 0, 'act-00002 was done at 00:00 on 20 Oct local: outside 19 Oct');
  const q = await run(core, 'ospeli_actions_kpis', { since: '2026-10-20T00:00:00-04:00', until: '2026-10-21T00:00:00-04:00' }, 'coo');
  assert.equal(q.counts.done, 1, 'and inside 20 Oct');
});

test('C3 counts move with the steps: an undo of done takes an action out of its period, and a drop takes it out of open and overdue', async () => {
  const { core, time } = await loaded();
  time.now = '2026-11-06T18:00:00.000Z';
  // act-00005 (done 15 Oct, checked) cannot be reopened; act-00001 (done 10 Oct, not checked) can.
  await status(core, 'act-00001', 'open', 'ops-manager');
  let p = await run(core, 'ospeli_actions_kpis', { since: SINCE, until: UNTIL }, 'coo');
  assert.deepEqual([p.counts.done, kpiValues(p)['actions-median-days-to-done'], kpiValues(p)['actions-open']], [1, 10, 4]);
  // Done again now: it counts in today's period, not in 10 to 20 Oct.
  await status(core, 'act-00001', 'done', 'ward-nurse');
  p = await run(core, 'ospeli_actions_kpis', { since: SINCE, until: UNTIL }, 'coo');
  assert.equal(p.counts.done, 1);
  const today = await run(core, 'ospeli_actions_kpis', { since: '2026-11-06T00:00:00-04:00', until: '2026-11-07T00:00:00-04:00' }, 'coo');
  assert.equal(today.counts.done, 1);
  // Dropping the overdue action takes it out of open and overdue.
  await status(core, 'act-00007', 'dropped', 'ops-manager', { reason: 'Done another way' });
  const k = kpiValues(await run(core, 'ospeli_actions_kpis', {}, 'coo'));
  assert.deepEqual([k['actions-open'], k['actions-overdue']], [2, 0]);
});
