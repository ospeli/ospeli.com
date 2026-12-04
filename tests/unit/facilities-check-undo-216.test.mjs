// ospeli/ospeli#216 point 2 (Critic, 1 Dec): a fuel level saved at 60 % by a slip stayed as the
// newest reading until someone logged another; there was no Undo after a reading. A person can now
// undo a check for a few minutes (ospeli_facilities_check_undo, people only). The undo is an event of
// its own, facilities.check-undone; the check stays in the log as it was (append-only). The newest
// reading, the guide, the schedule and the measures read the log without the undone check.
// Fictional data only (the example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, CommandError, commandByName, describeCommand } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { deriveChecks, latestReadings, plannedChecksDone, CHECK_UNDO_MINUTES, CHECK_UNDO_REASONS } from '../../web/app/modules/facilities/logic.js';

const END = '2026-11-19T14:00:00.000Z';
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'fac-bot') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const UNDO = 'ospeli_facilities_check_undo';

async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);
const reading = async (run, targetId) => (await run('ospeli_facilities_overview', {}, 'facilities-manager')).readings.find((r) => r.checkKind === 'fuel-level' && r.targetId === targetId);

test('the undo command: people only, run by those who record checks, a reason picked from a list, a few minutes only', () => {
  const c = commandByName(UNDO);
  assert.ok(c, `${UNDO} exists`);
  assert.equal(c.kind, 'write');
  assert.equal(c.agents, false, 'people only: an agent cannot undo a check, nor propose one');
  assert.deepEqual([...c.roles].sort(), ['estates-tech', 'facilities-assistant', 'facilities-manager']);
  assert.equal(c.input.additionalProperties, false);
  assert.deepEqual(c.input.required, ['checkId', 'reason']);
  assert.deepEqual(c.input.properties.reason.enum, CHECK_UNDO_REASONS);
  assert.equal(CHECK_UNDO_MINUTES, 5);
  assert.equal(describeCommand(UNDO).agentsMayCall, false);
});

test('a fuel level saved by a slip is undone: the newest reading is the one before, both events stay in the log, the audit has a row', async () => {
  const { core, run, advance } = await site();
  const before = await reading(run, 'asset-generator-1');
  const saved = await run('ospeli_facilities_check_record', { checkKind: 'fuel-level', assetId: 'asset-generator-1', levelPct: 60 }, 'facilities-assistant');
  assert.equal((await reading(run, 'asset-generator-1')).levelPct, 60, 'the slip is the newest reading');
  advance(2);
  const undone = await run(UNDO, { checkId: saved.checkId, reason: 'Wrong reading picked' }, 'facilities-assistant');
  out(UNDO, undone);
  assert.equal(undone.status, 'done');
  assert.equal(undone.checkId, saved.checkId);
  const after = await reading(run, 'asset-generator-1');
  assert.deepEqual([after.levelPct, after.at, after.below], [before.levelPct, before.at, before.below], 'the newest reading is the one before the slip');
  // The low-fuel suggestion follows the reading again.
  const ov = await run('ospeli_facilities_overview', {}, 'facilities-manager');
  assert.ok(ov.guide.suggestions.some((s) => s.rule === 'low-level' && /Standby generator 1/.test(s.text)), 'the low-fuel suggestion is back');
  // Append-only: the check is still in the log, followed by the undo, by role and never by person.
  const evs = await core.events({ subject: saved.checkId });
  assert.deepEqual(evs.map((e) => e.type), ['facilities.check-recorded', 'facilities.check-undone']);
  assert.equal(evs[1].actorRole, 'facilities-assistant');
  assert.deepEqual(evs[1].data, { reason: 'Wrong reading picked' });
  assert.equal(evs[0].data.levelPct, 60, 'the check itself is not edited');
  assert.equal((await core.auditLog()).filter((e) => e.action === 'facilities.check-undone').length, 1);
  assert.deepEqual(await core.verifyAudit(), { ok: true });
  // The log list still shows it, marked undone; the reads of the newest reading do not use it.
  const log = await run('ospeli_facilities_log_list', { kind: 'checks', checkKind: 'fuel-level', limit: 5 }, 'facilities-manager');
  out('ospeli_facilities_log_list', log);
  const row = log.entries.find((x) => x.id === saved.checkId);
  assert.ok(row, 'the undone check is still listed');
  assert.equal(row.undone, true);
  assert.match(row.words, /undone/);
  // Nothing left to undo; the right reading can be saved at once (not refused as a double tap).
  await assert.rejects(run(UNDO, { checkId: saved.checkId, reason: 'Tapped by mistake' }, 'facilities-assistant'), code('conflict'), 'a second undo');
  const right = await run('ospeli_facilities_check_record', { checkKind: 'fuel-level', assetId: 'asset-generator-1', levelPct: 60 }, 'facilities-assistant');
  assert.notEqual(right.checkId, saved.checkId, 'a new id: an id is never used twice');
  assert.equal((await reading(run, 'asset-generator-1')).levelPct, 60);
});

test('refusals: after the few minutes, a check this role may not record, an unknown id, a typed reason, and every agent', async () => {
  const { core, run, advance } = await site();
  const fuel = await run('ospeli_facilities_check_record', { checkKind: 'fuel-level', assetId: 'asset-generator-2', levelPct: 40 }, 'estates-tech');
  advance(CHECK_UNDO_MINUTES);
  await assert.rejects(run(UNDO, { checkId: fuel.checkId, reason: 'Tapped by mistake' }, 'estates-tech'), (e) => code('conflict')(e) && /5 minutes/.test(e.message), 'past the time: log a new reading instead');
  const gen = await run('ospeli_facilities_check_record', { checkKind: 'generator-test', assetId: 'asset-generator-1', result: 'pass', runMinutes: 30, load: 'off-load' }, 'estates-tech');
  await assert.rejects(run(UNDO, { checkId: gen.checkId, reason: 'Tapped by mistake' }, 'facilities-assistant'), code('forbidden'), 'the assistant does not record generator tests, so cannot undo one');
  await assert.rejects(run(UNDO, { checkId: gen.checkId, reason: 'Tapped by mistake' }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run(UNDO, { checkId: 'chk-99999', reason: 'Tapped by mistake' }, 'estates-tech'), code('not-found'));
  await assert.rejects(run(UNDO, { checkId: gen.checkId, reason: 'Because Dr Placeholder said so' }, 'estates-tech'), code('invalid-input'), 'the reason is a pick, never typed');
  await assert.rejects(run(UNDO, { checkId: 'out-00001', reason: 'Tapped by mistake' }, 'estates-tech'), code('invalid-input'), 'a check id only');
  // Agents: refused, nothing queued, nothing written, even with agent access on for every ward.
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true, 'ward-a2': true, 'ward-a3': true, 'ward-b1': true, 'ward-b2': true, 'ward-c1': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'fac-bot', role: 'estates-tech', wards: ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'], days: 30 }, 'coo');
  const n = await core.eventCount();
  const pending = (await core.proposals()).filter((x) => x.status === 'pending').length;
  await assert.rejects(run(UNDO, { checkId: gen.checkId, reason: 'Tapped by mistake' }, agent('estates-tech')), (e) => code('forbidden')(e) && /People only/.test(e.message));
  assert.equal(await core.eventCount(), n, 'nothing written');
  assert.equal((await core.proposals()).filter((x) => x.status === 'pending').length, pending, 'nothing queued');
  // The person still can, within the time.
  assert.equal((await run(UNDO, { checkId: gen.checkId, reason: 'Wrong place or generator' }, 'facilities-manager')).status, 'done');
});

test('the measures follow the undo: an undone generator test does not fill its week; an undo with no check before it changes nothing', () => {
  const at = (h) => new Date(Date.parse('2026-11-16T00:00:00.000Z') + h * 36e5).toISOString(); // Mon 16 Nov
  const ev = (type, subject, h, data = {}) => ({ type, subject, at: at(h), actorRole: 'estates-tech', data });
  const test1 = ev('facilities.check-recorded', 'chk-00001', 10, { checkKind: 'generator-test', assetId: 'asset-generator-1', result: 'pass', runMinutes: 30 });
  const fuel70 = ev('facilities.check-recorded', 'chk-00002', 11, { checkKind: 'fuel-level', assetId: 'asset-generator-1', levelPct: 70 });
  const fuel60 = ev('facilities.check-recorded', 'chk-00003', 12, { checkKind: 'fuel-level', assetId: 'asset-generator-1', levelPct: 60 });
  const targets = [{ checkKind: 'generator-test', targetId: 'asset-generator-1', everyDays: 7 }];
  const span = { since: at(1), until: at(24 * 8), targets }; // the week of Mon 16 Nov settles inside it
  assert.equal(plannedChecksDone(deriveChecks([test1]), span).numerator, 1, 'the test fills its week');
  const undoTest = ev('facilities.check-undone', 'chk-00001', 10.05, { reason: 'Tapped by mistake' });
  const r = plannedChecksDone(deriveChecks([test1, undoTest]), span);
  assert.deepEqual([r.numerator, r.missed.length], [0, 1], 'undone: the week is missed, not done');
  const undoFuel = ev('facilities.check-undone', 'chk-00003', 12.05, { reason: 'Wrong reading picked' });
  assert.equal(latestReadings(deriveChecks([fuel70, fuel60])).at(-1).levelPct, 60);
  assert.equal(latestReadings(deriveChecks([fuel70, fuel60, undoFuel])).at(-1).levelPct, 70, 'the newest reading follows the undo');
  // An undo that comes before its check, or names no check, changes nothing (an edited import).
  const early = ev('facilities.check-undone', 'chk-00003', 11.5, { reason: 'Tapped by mistake' });
  assert.equal(deriveChecks([fuel70, early, fuel60]).length, 2);
  assert.equal(deriveChecks([fuel70, fuel60, ev('facilities.check-undone', 'chk-00009', 13, {})]).length, 2);
  // With the undone ones asked for, the check is there, marked.
  const all = deriveChecks([fuel70, fuel60, undoFuel], { withUndone: true });
  assert.deepEqual(all.map((c) => [c.id, Boolean(c.undone)]), [['chk-00002', false], ['chk-00003', true]]);
});
