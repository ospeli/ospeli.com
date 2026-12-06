// The two take-backs lane C asked for on ospeli/ospeli#274 (tests/unit/action-gaps-c3.test.mjs):
//   1. the role that marked an action done by mistake may open it again itself (until it is checked);
//   2. a wrong "did it work" answer is corrected with ospeli_actions_check_correct.
// Both are people only. Nothing is erased: the wrong step and the take-back both stay in the log and
// in the audit, and every count is worked out again from the log.
// Synthetic data only: the example site and invented record ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { CommandError, isWitness } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as actions from '../../web/app/core/actions.js';
import { actionCommands } from '../../web/app/core/action-commands.js';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const agent = (role) => ({ type: 'agent', role, agent: 'takeback-bot' });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const PACK = { id: 'takeback', ACTION_SOURCES: [{ kind: 'incident', roles: ['ops-manager', 'ward-nurse'], checkRoles: ['ops-manager', 'quality-lead'] }] };
const CMDS = Object.fromEntries(actionCommands([PACK]).map((c) => [c.name, c]));

async function run(core, name, input, role = 'ops-manager') {
  const c = CMDS[name];
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
  if (!c.roles.includes(role)) throw new CommandError('forbidden', `${role} cannot run ${name}`);
  return c.run(core, input, { actor: human(role), wards: null });
}
async function site() {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  await run(core, 'ospeli_actions_create', { title: 'Clear the corridor by the side rooms', ownerRole: 'porter', source: { kind: 'incident', id: 'inc-00001' } });
  time.now = new Date(Date.parse(END) + 3600e3).toISOString();
  return { core, time };
}
const log = async (core) => core.events({ type: actions.ACTION_EVENT_TYPES });
const derived = async (core) => actions.deriveActions(await log(core)).byId.get('act-00001');
const kpi = async (core, id) => (await run(core, 'ospeli_actions_kpis', {}, 'coo')).kpis.find((k) => k.id === id).value;

test('#274 take-back of done: the role that tapped done may open it again; an agent may not use that path; the log keeps both', async () => {
  const { core } = await site();
  await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'done' }, 'porter');
  assert.equal(await kpi(core, 'actions-open'), 0);
  // An agent acting as the role that tapped done is refused, people only, and nothing is queued.
  await assert.rejects(CMDS.ospeli_actions_status.precheck(core, { actionId: 'act-00001', status: 'open' }, { actor: agent('porter') }), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true);
  await assert.rejects(CMDS.ospeli_actions_status.run(core, { actionId: 'act-00001', status: 'open' }, { actor: agent('porter') }), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true);
  // Another owner-like role that did not tap done still may not.
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'open' }, 'coo'), code('forbidden'));
  assert.equal((await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'open' }, 'porter')).state, 'open');
  assert.equal((await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'open' }, 'porter')).events.length, 0, 'a double tap writes once');
  const a = await derived(core);
  assert.deepEqual([a.status, a.doneAt, a.doneByRole], ['open', null, null]);
  assert.deepEqual((await log(core)).filter((e) => e.type === 'action.status').map((e) => [e.data.status, e.actorRole]), [['done', 'porter'], ['open', 'porter']]);
  assert.equal(await kpi(core, 'actions-open'), 1, 'counted open again, from the log');
  assert.equal(await kpi(core, 'actions-median-days-to-done'), null);
  // Once checked, no take-back of done, by anyone.
  await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'done' }, 'porter');
  await run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'worked' });
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'open' }, 'porter'), code('conflict'));
});

test('#274 correct "did it work": people only by the witness flag, check roles only, only after a check, both answers kept, the share recounted', async () => {
  const { core } = await site();
  const c = CMDS.ospeli_actions_check_correct;
  assert.ok(c, 'the command exists');
  assert.equal(c.witness, true, 'people only by the one registry flag (#227)');
  assert.equal(isWitness(c, { actionId: 'act-00001', result: 'did-not' }), true);
  assert.equal(c.agents, undefined);
  await run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'done' }, 'porter');
  await assert.rejects(run(core, 'ospeli_actions_check_correct', { actionId: 'act-00001', result: 'did-not' }), code('conflict'), 'nothing to correct before a check');
  await run(core, 'ospeli_actions_check', { actionId: 'act-00001', result: 'worked' });
  assert.equal(await kpi(core, 'actions-done-worked-share'), 100);
  // Second lock: an agent is refused even when the core's gate is bypassed.
  await assert.rejects(c.precheck(core, { actionId: 'act-00001', result: 'did-not' }, { actor: agent('ops-manager') }), (e) => code('forbidden')(e) && e.detail?.peopleOnly === true);
  await assert.rejects(c.run(core, { actionId: 'act-00001', result: 'did-not' }, { actor: agent('ops-manager') }), code('forbidden'));
  // A role that cannot check cannot correct.
  await assert.rejects(c.run(core, { actionId: 'act-00001', result: 'did-not' }, { actor: human('ward-nurse') }), code('forbidden'));
  // Another check role may correct (a manager putting right a colleague's tap).
  const out = await run(core, 'ospeli_actions_check_correct', { actionId: 'act-00001', result: 'did-not' }, 'quality-lead');
  assert.deepEqual([out.state, out.checkResult, out.events.length], ['done', 'did-not', 1]);
  assert.equal((await run(core, 'ospeli_actions_check_correct', { actionId: 'act-00001', result: 'did-not' })).events.length, 0, 'a double tap writes once');
  assert.equal((await derived(core)).checkResult, 'did-not');
  assert.equal(await kpi(core, 'actions-done-worked-share'), 0, 'recounted from the log');
  // Both answers stay, with their roles, in the log and the audit.
  const evs = (await log(core)).filter((e) => e.type.startsWith('action.check'));
  assert.deepEqual(evs.map((e) => [e.type, e.data.result, e.actorRole]), [['action.checked', 'worked', 'ops-manager'], ['action.check-corrected', 'did-not', 'quality-lead']]);
  const audit = (await core.auditLog()).filter((e) => e.action.startsWith('action.check'));
  assert.deepEqual(audit.map((e) => [e.action, e.detail.result, e.detail.from ?? null]), [['action.checked', 'worked', null], ['action.check-corrected', 'did-not', 'worked']]);
  // Still checked: the action stays done.
  await assert.rejects(run(core, 'ospeli_actions_status', { actionId: 'act-00001', status: 'open' }), code('conflict'));
  // A correction in an edited log on an action never checked is ignored when the log is read.
  const d = actions.deriveActions([
    { type: 'action.created', subject: 'act-00009', actorRole: 'ops-manager', at: END, data: { title: 'Item', ownerRole: 'porter', sourceKind: 'incident', sourceId: 'inc-00009' } },
    { type: 'action.status', subject: 'act-00009', actorRole: 'porter', at: END, data: { status: 'done' } },
    { type: 'action.check-corrected', subject: 'act-00009', actorRole: 'ops-manager', at: END, data: { result: 'worked' } },
  ]);
  assert.equal(d.byId.get('act-00009').checkResult, null);
});
