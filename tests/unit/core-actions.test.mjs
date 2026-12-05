// The shared action object (core/actions.js, core/action-commands.js): who does what by when, and
// did it work. Incidents, the monthly report, audits, walks and feedback all point to it.
// Commands are run without any screen. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { listCommands, CommandError } from '../../web/app/core/commands.js';
import { OUTSIDE_WARDS } from '../../web/app/core/kit.js';
import { validate } from '../../web/app/core/schema.js';
import { ROLES } from '../../web/app/core/model.js';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import * as actions from '../../web/app/core/actions.js';
import { actionCommands } from '../../web/app/core/action-commands.js';
import { WALK_ACTIONS } from '../../web/app/core/walk-actions.js';

const END = '2026-11-06T18:00:00.000Z'; // 14:00 on 6 Nov on the example site (UTC-4)
const TODAY = '2026-11-06';
const ROLE_IDS = ROLES.map((r) => r.id);
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'action-bot') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;

// Sources written the way a module pack would, with roles that exist in every build.
const PACK = {
  id: 'testactions',
  ACTION_SOURCES: [
    { kind: 'incident', roles: ['ops-manager', 'ward-nurse'], checkRoles: ['ops-manager'] },
    { kind: 'audit', roles: ['ops-manager'], idPattern: '^aud-[0-9]{3}$' },
  ],
};
const CMD_LIST = actionCommands([PACK]);
const CMDS = Object.fromEntries(CMD_LIST.map((c) => [c.name, c]));

// Run a command the way the command layer does for a person: schema, role list, typed-text check, run.
async function run(core, name, input, role = 'ops-manager') {
  const c = CMDS[name];
  assert.ok(c, `command ${name} exists`);
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
  if (!c.roles.includes(role)) throw new CommandError('forbidden', `${role} cannot run ${name}`);
  if (c.check) c.check(input);
  return c.run(core, input, { actor: human(role), wards: null });
}
// An agent's read: the command layer has already let it through for these wards.
const agentRead = (core, name, input, wards, role = 'ops-manager') => CMDS[name].run(core, input, { actor: agent(role), wards: new Set(wards) });

async function site() {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return { core, time };
}
const later = (time, hours) => { time.now = new Date(Date.parse(time.now) + hours * 3600e3).toISOString(); };
const create = (core, over = {}, role = 'ops-manager') => run(core, 'ospeli_actions_create', {
  title: 'Clear the corridor by the side rooms', ownerRole: 'ward-nurse', source: { kind: 'incident', id: 'inc-00001' }, ...over }, role);
const actionEvents = async (core) => core.events({ type: actions.ACTION_EVENT_TYPES });

test('a pack\'s action sources are checked when they are added, and joined when two modules share a kind', () => {
  const bad = (s, why) => assert.throws(() => actions.actionCatalogue([{ id: 'm', ACTION_SOURCES: [s] }], ROLE_IDS), why);
  bad({ kind: 'gossip', roles: ['ops-manager'] }, /kind must be one of/);
  bad({ kind: 'audit', roles: [] }, /roles is required/);
  bad({ kind: 'audit', roles: ['made-up-role'] }, /unknown role/);
  bad({ kind: 'audit', roles: ['ops-manager'], checkRoles: ['nobody'] }, /unknown role/);
  bad({ kind: 'audit', roles: ['ops-manager'], idPattern: 'aud-[0-9]+' }, /anchored/);
  const { sources } = actions.actionCatalogue([PACK, { id: 'other', ACTION_SOURCES: [{ kind: 'incident', roles: ['coo'] }] }], ROLE_IDS);
  assert.deepEqual(sources.get('incident').roles, ['ops-manager', 'ward-nurse', 'coo']);
  assert.deepEqual(sources.get('incident').modules, ['testactions', 'other']);
  assert.deepEqual(sources.get('audit').checkRoles, ['ops-manager'], 'checkRoles default to the roles');
});

test('commands are offered only when a module declares a source, and follow the command rules', () => {
  assert.deepEqual(actionCommands([]), [], 'no source, no commands');
  // The core's process walk is a source too (core/walk-actions.js, #326), beside the modules' packs.
  const ACTION_PACKS = [...MODULE_PACKS, WALK_ACTIONS];
  const declared = ACTION_PACKS.some((p) => (p.ACTION_SOURCES || []).length);
  const offered = listCommands().filter((c) => c.name.startsWith('ospeli_actions_')).map((c) => c.name);
  assert.deepEqual(offered, declared ? actionCommands(ACTION_PACKS).map((c) => c.name) : []);
  for (const p of MODULE_PACKS) for (const c of p.COMMANDS || []) assert.ok(!c.name.startsWith('ospeli_actions_'), `${p.id} writes no action command of its own`);
  assert.deepEqual(CMD_LIST.map((c) => c.name).sort(), ['ospeli_actions_check', 'ospeli_actions_check_correct', 'ospeli_actions_create', 'ospeli_actions_due_set', 'ospeli_actions_get', 'ospeli_actions_kpis',
    'ospeli_actions_link', 'ospeli_actions_list', 'ospeli_actions_sources', 'ospeli_actions_status', 'ospeli_actions_update']);
  for (const c of CMD_LIST) {
    assert.equal(c.input.additionalProperties, false, `${c.name}: refuses fields it does not know`);
    assert.equal(c.approval, c.kind === 'write', `${c.name}: approval for writes only`);
    assert.ok(c.roles.length && c.roles.every((r) => ROLE_IDS.includes(r)));
    const unbounded = Object.entries(c.input.properties).filter(([, s]) => [].concat(s.type).includes('string') && !s.enum && !s.pattern && s.format !== 'date-time' && !(s.maxLength > 0));
    assert.deepEqual(unbounded.map(([k]) => k), [], `${c.name}: string inputs are bounded`);
    if (c.kind === 'write') {
      assert.equal(typeof c.precheck, 'function', `${c.name}: a write has a precheck`);
      assert.ok(c.wardOf, `${c.name}: every write says which ward it touches`);
    }
    if (c.input.properties.title) assert.equal(typeof c.check, 'function', `${c.name}: takes a title, so it is checked`);
  }
  assert.equal(CMDS.ospeli_actions_check.witness, true, 'did it work: people only, by the witness rule (#227)');
  assert.equal(CMDS.ospeli_actions_check_correct.witness, true, 'correcting did it work: people only, by the witness rule (#227, #274)');
  assert.ok(CMDS.ospeli_actions_list.freeText && CMDS.ospeli_actions_get.freeText, 'reads that return titles are marked freeText');
  assert.equal(CMDS.ospeli_actions_kpis.siteWide, true);
  // Each KPI has a written definition and names its source.
  for (const k of actions.ACTION_KPIS) for (const key of ['id', 'name', 'unit', 'definition', 'source']) assert.ok(typeof k[key] === 'string' && k[key].trim(), `${k.id}: ${key}`);
  assert.deepEqual(actions.ACTION_KPIS.map((k) => k.id), ['actions-open', 'actions-overdue', 'actions-median-days-to-done', 'actions-done-worked-share']);
  for (const k of actions.ACTION_KPIS) assert.match(k.source, /local definition/);
});

test('raise, move along, check: one record from the event log, and the audit keeps ids and picks only', async () => {
  const { core, time } = await site();
  const a = await create(core, { dueDate: '2026-11-20', placeId: 'ward-a1-bed-03', checkBy: '2026-12-04' });
  assert.deepEqual([a.status, a.actionId, a.state, a.events.length], ['done', 'act-00001', 'open', 1]);
  later(time, 2);
  await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'in-progress' }, 'ward-nurse');
  await run(core, 'ospeli_actions_link', { actionId: 'act-00001', source: { kind: 'audit', id: 'aud-007' } });
  await run(core, 'ospeli_actions_due_set', { actionId: 'act-00001', dueDate: '2026-11-25' });
  await run(core, 'ospeli_actions_update', { actionId: 'act-00001', ownerRole: 'bed-manager', title: 'Clear the corridor by side rooms 17 to 20' });
  later(time, 48);
  await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'done' }, 'bed-manager'); // the owner role moves it on
  const got = (await run(core, 'ospeli_actions_get', { actionId: 'act-00001' }, 'coo')).action;
  assert.equal(got.title, 'Clear the corridor by side rooms 17 to 20');
  assert.deepEqual([got.ownerRole, got.status, got.dueDate, got.placeId, got.wardId, got.checkBy, got.checkResult], ['bed-manager', 'done', '2026-11-25', 'ward-a1-bed-03', 'ward-a1', '2026-12-04', null]);
  assert.deepEqual(got.sources, [{ kind: 'incident', id: 'inc-00001' }, { kind: 'audit', id: 'aud-007' }]);
  assert.equal(got.daysOpen, 2.1);
  await run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'partly' });
  assert.equal((await run(core, 'ospeli_actions_get', { actionId: 'act-00001' })).action.checkResult, 'partly');
  // A checked action stays done.
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'open' }), code('conflict'));
  // The audit trail: one entry per write, no title anywhere.
  const audit = (await core.auditLog()).filter((x) => String(x.action).startsWith('action.'));
  assert.deepEqual(audit.map((x) => x.action), ['action.created', 'action.status', 'action.source-linked', 'action.due-set', 'action.updated', 'action.status', 'action.checked']);
  for (const x of audit) assert.ok(!/corridor/i.test(JSON.stringify(x)), `${x.action}: the audit never keeps the title`);
  assert.deepEqual(audit[4].detail.fields, ['title', 'ownerRole']);
  // The owner is a role, never a person: any other owner is refused by the schema.
  await assert.rejects(create(core, { ownerRole: 'Sister on A1' }), code('invalid-input'));
});

test('typed text: a title with a personal detail is refused, and a possible name is asked about once', async () => {
  const { core } = await site();
  await assert.rejects(create(core, { title: 'Dr Mensah to fix the call bells' }), (e) => code('invalid-input')(e) && /names a person|personal/i.test(e.message));
  await assert.rejects(create(core, { title: 'Call 0712 345 678 about the bells' }), code('invalid-input'));
  assert.equal((await actionEvents(core)).length, 0, 'nothing was kept');
  // The precheck an agent's proposal passes does the same check, so a name never waits in the queue.
  await assert.rejects(CMDS.ospeli_actions_create.precheck(core, { title: 'Dr Mensah to fix the call bells', ownerRole: 'ward-nurse', source: { kind: 'incident', id: 'inc-00001' } }, { actor: agent('ops-manager') }), code('invalid-input'));
  await assert.rejects(run(core, 'ospeli_actions_update', { actionId: 'act-00001', title: 'Ask Dr Mensah' }), code('invalid-input'));
  // A word that may be a name: asked once, in words about actions, and kept when the caller says it is not a name.
  await assert.rejects(create(core, { title: 'Ask Mensah about the bells' }), (e) => code('invalid-input')(e) && e.detail?.confirm === 'notAName' && /never who/.test(e.message) && !/map/i.test(e.message));
  assert.equal(await (await create(core, { title: 'Ask Mensah about the bells', notAName: true })).actionId, 'act-00001');
});

test('unknown fields, bad dates, bad source ids and a drop with no reason are refused', async () => {
  const { core } = await site();
  await assert.rejects(create(core, { assignee: 'someone' }), (e) => code('invalid-input')(e) && /assignee is not allowed/.test(e.message));
  await assert.rejects(create(core, { source: { kind: 'incident', id: 'inc-00001', who: 'x' } }), code('invalid-input'));
  await assert.rejects(create(core, { dueDate: '2026-02-30' }), code('invalid-input'));
  await assert.rejects(create(core, { dueDate: '2026-11-05' }), (e) => code('invalid-input')(e) && /before the day/.test(e.message));
  await assert.rejects(create(core, { dueDate: '2026-11-20', checkBy: '2026-11-10' }), code('invalid-input'));
  await assert.rejects(create(core, { source: { kind: 'audit', id: 'aud-12345' } }), (e) => code('invalid-input')(e) && /shape/.test(e.message));
  await assert.rejects(create(core, { source: { kind: 'incident', id: 'john-smith' } }), code('invalid-input'), 'a source id is a prefix and digits, never words');
  await assert.rejects(create(core, { source: { kind: 'walk', id: 'walk-1' } }), (e) => code('invalid-input')(e) && /must be one of: incident, audit/.test(e.message), 'walk is not a source on this site');
  await assert.rejects(create(core, { placeId: 'nowhere-1' }), code('not-found'));
  await assert.rejects(create(core, { source: { kind: 'audit', id: 'aud-001' } }, 'ward-nurse'), code('forbidden'), 'a ward nurse does not raise audit actions here');
  await create(core);
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'dropped' }), (e) => code('invalid-input')(e) && /reason/.test(e.message));
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'dropped', reason: 'Because I said so' }), code('invalid-input'));
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'in-progress', reason: 'No longer needed' }), code('invalid-input'));
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00099', status: 'in-progress' }), code('not-found'));
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'done' }, 'coo'), code('forbidden'), 'not a raising role and not the owner');
  const d = await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'dropped', reason: 'Done another way' });
  assert.equal(d.state, 'dropped');
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'done' }), code('conflict'), 'a dropped action is opened again first');
  await assert.rejects(run(core, 'ospeli_actions_due_set', { actionId: 'act-00001', dueDate: '2026-11-30' }), code('conflict'));
  await assert.rejects(run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'worked' }), code('conflict'), 'only a done action is checked');
  assert.equal((await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'open' })).state, 'open');
  const a = (await run(core, 'ospeli_actions_get', { actionId: 'act-00001' })).action;
  assert.deepEqual([a.status, a.dropReason], ['open', null]);
});

test('a double tap writes once: two creates at the same moment, and the same step sent twice', async () => {
  const { core } = await site();
  const both = await Promise.allSettled([create(core), create(core)]);
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const refused = both.find((r) => r.status === 'rejected').reason;
  assert.ok(code('conflict')(refused) && refused.detail.existing === 'act-00001', 'the second names the first');
  assert.equal((await actionEvents(core)).filter((e) => e.type === 'action.created').length, 1);
  // Same title for another record is another action.
  assert.equal((await create(core, { source: { kind: 'incident', id: 'inc-00002' } })).actionId, 'act-00002');
  const step = () => run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'in-progress' }, 'ward-nurse');
  const [s1, s2] = await Promise.all([step(), step()]);
  assert.deepEqual([s1.events.length + s2.events.length, s1.state, s2.state], [1, 'in-progress', 'in-progress']);
  assert.equal((await run(core, 'ospeli_actions_due_set', { actionId: 'act-00001', dueDate: '2026-11-30' })).events.length, 1);
  assert.equal((await run(core, 'ospeli_actions_due_set', { actionId: 'act-00001', dueDate: '2026-11-30' })).events.length, 0);
  assert.equal((await run(core, 'ospeli_actions_link', { actionId: 'act-00001', source: { kind: 'audit', id: 'aud-001' } })).events.length, 1);
  assert.equal((await run(core, 'ospeli_actions_link', { actionId: 'act-00001', source: { kind: 'audit', id: 'aud-001' } })).events.length, 0);
  assert.equal((await run(core, 'ospeli_actions_update', { actionId: 'act-00001', ownerRole: 'ward-nurse' })).events.length, 0, 'the same owner again changes nothing');
  await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'done' });
  const [c1, c2] = await Promise.all([run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'worked' }), run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'worked' })]);
  assert.equal(c1.events.length + c2.events.length, 1);
  await assert.rejects(run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'did-not' }), code('conflict'), 'a check is recorded once');
  // A stale screen: the action moved on since it was read.
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00002', status: 'in-progress', expectedState: 'in-progress' }), code('conflict'));
});

test('agents: may propose a new action or a change; marking done and "did it work" are refused as people only', async () => {
  const { core } = await site();
  await create(core, { placeId: 'ward-a1' });
  const pre = (name, input) => CMDS[name].precheck(core, input, { actor: agent('ops-manager'), wards: new Set(['ward-a1']) });
  // These pass the precheck, so the command layer queues them as proposals for a person.
  await pre('ospeli_actions_create', { title: 'Label the oxygen points', ownerRole: 'ward-nurse', source: { kind: 'incident', id: 'inc-00003' }, placeId: 'ward-a1' });
  await pre('ospeli_actions_status', { actionId: 'act-00001', status: 'in-progress' });
  await pre('ospeli_actions_status', { actionId: 'act-00001', status: 'dropped', reason: 'No longer needed' });
  await pre('ospeli_actions_update', { actionId: 'act-00001', ownerRole: 'bed-manager' });
  await pre('ospeli_actions_due_set', { actionId: 'act-00001', dueDate: '2026-11-30' });
  // Done: refused as a people-only step (the command layer records it as such, and an old
  // proposal for it expires at Accept).
  await assert.rejects(pre('ospeli_actions_status', { actionId: 'act-00001', status: 'done' }), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true);
  // Did it work: the whole command is people only, and its own decision refuses an agent too.
  assert.equal(CMDS.ospeli_actions_check.witness, true);
  await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'done' });
  await assert.rejects(pre('ospeli_actions_check', { actionId: 'act-00001', result: 'worked' }), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true);
  await assert.rejects(CMDS.ospeli_actions_check.run(core, { actionId: 'act-00001', result: 'worked' }, { actor: agent('ops-manager') }), code('forbidden'));
  assert.equal((await actionEvents(core)).filter((e) => e.type === 'action.checked').length, 0);
  // A snapshot keeps the status the agent saw, so Accept refuses if it moved on.
  assert.deepEqual(await CMDS.ospeli_actions_status.snapshot(core, { actionId: 'act-00001', status: 'open' }), { seenState: 'done' });
});

test('wardOf on every write: a ward action names its ward, a department one is outside the wards, a site-wide one names every ward', async () => {
  const { core } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  const wardOf = (name, input) => CMDS[name].wardOf(core, input);
  const src = { kind: 'incident', id: 'inc-00001' };
  assert.equal(await wardOf('ospeli_actions_create', { title: 'x', ownerRole: 'ward-nurse', source: src, placeId: 'ward-b1-bed-02' }), 'ward-b1');
  assert.equal(await wardOf('ospeli_actions_create', { title: 'x', ownerRole: 'ward-nurse', source: src, placeId: 'dept-imaging' }), OUTSIDE_WARDS);
  assert.deepEqual(await wardOf('ospeli_actions_create', { title: 'x', ownerRole: 'ward-nurse', source: src }), wards);
  await create(core, { placeId: 'ward-a2' });
  await create(core, { placeId: 'dept-imaging', source: { kind: 'incident', id: 'inc-00002' } });
  for (const c of CMD_LIST.filter((x) => x.kind === 'write' && x.name !== 'ospeli_actions_create')) {
    assert.equal(await c.wardOf(core, { actionId: 'act-00001' }), 'ward-a2', c.name);
    assert.equal(await c.wardOf(core, { actionId: 'act-00002' }), OUTSIDE_WARDS, c.name);
  }
  // Moving an action names both ends.
  assert.deepEqual(await wardOf('ospeli_actions_update', { actionId: 'act-00001', placeId: 'ward-c1' }), ['ward-a2', 'ward-c1']);
  assert.equal(await CMDS.ospeli_actions_get.wardOf(core, { actionId: 'act-00001' }), 'ward-a2');
});

test('reads: an agent sees only the actions on its wards, with what was left out counted; limit, total, truncated and short', async () => {
  const { core } = await site();
  await create(core, { placeId: 'ward-a1', title: 'Fix the bay 2 curtain rail' });
  await create(core, { placeId: 'ward-a1-bed-04', title: 'Replace the bed 4 call bell' });
  await create(core, { placeId: 'ward-b2', title: 'Move the hoist charger' });
  await create(core, { placeId: 'dept-imaging', title: 'Signpost the waiting area' });
  await create(core, { title: 'Agree one discharge checklist' }); // site-wide
  const all = await run(core, 'ospeli_actions_list', {}, 'coo');
  assert.deepEqual([all.total, all.truncated, all.counts.open], [5, false, 5]);
  const mine = await agentRead(core, 'ospeli_actions_list', {}, ['ward-a1']);
  assert.deepEqual(mine.actions.map((a) => a.id), ['act-00001', 'act-00002']);
  assert.deepEqual([mine.total, mine.omitted], [2, 3]);
  assert.match(mine.note, /3 actions left out/);
  // With a narrowing filter: words only, never the number.
  const narrowed = await agentRead(core, 'ospeli_actions_list', { ownerRole: 'ward-nurse' }, ['ward-a1']);
  assert.equal(narrowed.omitted, undefined);
  assert.match(narrowed.note, /Some actions left out/);
  const byWard = await run(core, 'ospeli_actions_list', { placeId: 'ward-a1' });
  assert.deepEqual(byWard.actions.map((a) => a.id), ['act-00001', 'act-00002'], 'a ward matches its beds');
  const cut = await run(core, 'ospeli_actions_list', { limit: 2, format: 'short' });
  assert.deepEqual([cut.actions.length, cut.total, cut.truncated], [2, 5, true]);
  assert.deepEqual(Object.keys(cut.actions[0]).sort(), ['checkResult', 'createdAt', 'dueDate', 'id', 'overdue', 'ownerRole', 'placeId', 'sources', 'status', 'title']);
  assert.equal((await run(core, 'ospeli_actions_list', { sourceKind: 'incident', sourceId: 'inc-00001' })).total, 5);
  assert.equal((await run(core, 'ospeli_actions_list', { sourceKind: 'audit' })).total, 0);
  await assert.rejects(run(core, 'ospeli_actions_list', { placeId: 'nowhere-1' }), code('not-found'));
  // A person's answer carries no omitted count.
  assert.equal(all.omitted, undefined);
});

test('KPIs: each is recomputed from the event log by hand and matches the command', async () => {
  // A hand-written log on the example site: times and outcomes chosen so each KPI has one answer.
  const { core } = await site();
  const at = (d, h = 12) => new Date(Date.parse(`${d}T00:00:00.000Z`) + (h + 4) * 3600e3).toISOString(); // local hour on the site
  const ev = (type, subject, t, data, role = 'ops-manager') => ({ type, subject, actorRole: role, at: t, data });
  const src = (n) => ({ sourceKind: 'incident', sourceId: `inc-0000${n}` });
  const log = [
    ev('action.created', 'act-00001', at('2026-10-01'), { title: 'One', ownerRole: 'ward-nurse', dueDate: '2026-10-10', ...src(1) }),
    ev('action.status', 'act-00001', at('2026-10-03'), { status: 'done' }), // 2 days
    ev('action.checked', 'act-00001', at('2026-10-20'), { result: 'worked' }),
    ev('action.created', 'act-00002', at('2026-10-02'), { title: 'Two', ownerRole: 'ward-nurse', ...src(2) }),
    ev('action.status', 'act-00002', at('2026-10-04'), { status: 'in-progress' }),
    ev('action.status', 'act-00002', at('2026-10-12'), { status: 'done' }), // 10 days
    ev('action.checked', 'act-00002', at('2026-10-30'), { result: 'did-not' }),
    ev('action.created', 'act-00003', at('2026-10-05'), { title: 'Three', ownerRole: 'bed-manager', dueDate: '2026-11-01', ...src(3) }), // open, overdue
    ev('action.created', 'act-00004', at('2026-10-06'), { title: 'Four', ownerRole: 'bed-manager', dueDate: '2026-11-06', ...src(4) }), // due today: not overdue
    ev('action.status', 'act-00004', at('2026-10-07'), { status: 'in-progress' }),
    ev('action.created', 'act-00005', at('2026-10-06'), { title: 'Five', ownerRole: 'bed-manager', dueDate: '2026-10-08', ...src(5) }),
    ev('action.status', 'act-00005', at('2026-10-09'), { status: 'dropped', reason: 'No longer needed' }), // dropped: in no KPI
    ev('action.created', 'act-00006', at('2026-10-10'), { title: 'Six', ownerRole: 'ward-nurse', ...src(6) }),
    ev('action.status', 'act-00006', at('2026-10-11', 0), { status: 'done' }), // 0.5 days, then opened again and done later
    ev('action.status', 'act-00006', at('2026-10-12'), { status: 'open' }),
    ev('action.status', 'act-00006', at('2026-10-16'), { status: 'done' }), // 6 days: the last done counts
    ev('action.created', 'act-00007', at('2026-10-20'), { title: 'Seven', ownerRole: 'ward-nurse', dueDate: '2026-11-05', ...src(7) }), // overdue by a day
    ev('action.checked', 'act-00007', at('2026-10-21'), { result: 'worked' }), // ignored: not done
  ];
  await core.appendEvents(log, 'system', 'hand-built action history');
  const events = await actionEvents(core);
  // By hand, from the list above: open 3, 4, 7 (3); overdue 3 and 7 (2); done 1 (2 d), 2 (10 d), 6 (6 d):
  // median 6; worked 1 of 3 done = 33 %.
  const expected = { 'actions-open': 3, 'actions-overdue': 2, 'actions-median-days-to-done': 6, 'actions-done-worked-share': 33 };
  // Recomputed straight from the raw log, without the derive function.
  const last = new Map();
  for (const e of events) {
    const x = last.get(e.subject) || {};
    if (e.type === 'action.created') last.set(e.subject, { created: Date.parse(e.at), status: 'open', due: e.data.dueDate ?? null });
    if (e.type === 'action.status') last.set(e.subject, { ...x, status: e.data.status, done: e.data.status === 'done' ? Date.parse(e.at) : null });
    if (e.type === 'action.checked' && x.status === 'done') last.set(e.subject, { ...x, result: e.data.result });
  }
  const rows = [...last.values()];
  const open = rows.filter((r) => r.status === 'open' || r.status === 'in-progress');
  const done = rows.filter((r) => r.status === 'done');
  const days = done.map((r) => (r.done - r.created) / 864e5).sort((p, q) => p - q);
  const byHand = {
    'actions-open': open.length,
    'actions-overdue': open.filter((r) => r.due && r.due < TODAY).length,
    'actions-median-days-to-done': days[Math.floor(days.length / 2)],
    'actions-done-worked-share': Math.round((100 * done.filter((r) => r.result === 'worked').length) / done.length),
  };
  assert.deepEqual(byHand, expected);
  const pure = actions.actionKpis(actions.deriveActions(events).all, { today: TODAY });
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((k) => [k, pure[k]])), expected);
  assert.deepEqual(pure.counts, { done: 3, checked: 2, worked: 1 });
  const out = await run(core, 'ospeli_actions_kpis', {}, 'coo');
  assert.deepEqual(Object.fromEntries(out.kpis.map((k) => [k.id, k.value])), expected);
  for (const k of out.kpis) assert.ok(k.definition && k.source);
  // A period: only actions marked done in it.
  const oct10to20 = await run(core, 'ospeli_actions_kpis', { since: '2026-10-10T00:00:00.000Z', until: '2026-10-20T00:00:00.000Z' }, 'coo');
  const v = Object.fromEntries(oct10to20.kpis.map((k) => [k.id, k.value]));
  assert.deepEqual([v['actions-median-days-to-done'], v['actions-done-worked-share'], v['actions-open']], [8, 0, 3], 'actions 2 and 6: median of 10 and 6 days; open is a count at now');
  // The list agrees with the KPIs.
  const list = await run(core, 'ospeli_actions_list', {}, 'coo');
  assert.deepEqual([list.counts.open, list.counts.overdue], [3, 2]);
  assert.deepEqual((await run(core, 'ospeli_actions_list', { overdue: true })).actions.map((a) => a.id), ['act-00003', 'act-00007']);
  // No done action: the done-based KPIs say null, not 0.
  assert.deepEqual(actions.actionKpis([], { today: TODAY })['actions-done-worked-share'], null);
});

test('the reader ignores events that are not the right shape (an edited import)', () => {
  const t = '2026-11-01T12:00:00.000Z';
  const { all } = actions.deriveActions([
    { type: 'action.created', subject: 'act-1', at: t, data: { title: 'bad id' } },
    { type: 'action.created', subject: 'act-00001', at: t, actorRole: 'ops-manager', data: { title: 'ok', ownerRole: 'ward-nurse', sourceKind: 'incident', sourceId: 'Mr Someone', placeId: 'Bed of Mr X', dueDate: 'soon' } },
    { type: 'action.status', subject: 'act-00001', at: t, data: { status: 'finished' } },
    { type: 'action.checked', subject: 'act-00001', at: t, data: { result: 'worked' } },
    { type: 'action.created', subject: 'act-00001', at: t, data: { title: 'twice' } },
  ]);
  assert.equal(all.length, 1);
  assert.deepEqual([all[0].title, all[0].sources, all[0].placeId, all[0].dueDate, all[0].status, all[0].checkResult], ['ok', [], null, null, 'open', null]);
  assert.equal(actions.nextActionId([{ type: 'action.created', subject: 'act-00041' }]), 'act-00042');
});
