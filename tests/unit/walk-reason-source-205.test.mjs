// #205 (decision record 2026-11-29): a wait reason is the observer's impression, stored with the
// list it came from (id and version) and where it came from (reasonSource), until a person marks it
// "Checked with the team" after the walk (people only, audited). The result, the CSV and agents all
// carry it; agents are told not to count or rank reasons. A wait marked planned is never asked about.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { runCommand, describeCommand } from '../../web/app/core/commands.js';
import { WAIT_REASONS, WAIT_REASON_LIST, stepReasonSaid, stepsInSeconds } from '../../web/app/core/walk.js';
import { csvOf, recordFromSteps, walkItems, CSV_HEAD, resultTable } from '../../web/app/modules/result-data.js';

const agent = { type: 'agent', role: 'outpatient-manager', agent: 'walk-helper' };
const ops = { type: 'human', role: 'ops-manager' };
// A listed agent with access on: a refusal is then the command's own, not "agents are off".
async function agentOn(x) {
  await runCommand(x.core, 'ospeli_agents_add', { name: 'walk-helper', role: 'outpatient-manager', days: 30 }, ops);
  await runCommand(x.core, 'ospeli_agents_set_access', { allowed: true }, ops);
}

// One walk: a 10 min wait before the second step, given a reason; then finished.
async function walkWithReason(reason = 'room-equipment') {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true });
  x.tick(60); await x.tap('ospeli_walks_step_start'); x.tick(60); await x.tap('ospeli_walks_step_done');
  await x.tap('ospeli_walks_step_name', { name: 'Checked in at reception', role: 'Reception' });
  x.tick(600); await x.tap('ospeli_walks_step_start');
  const during = (await x.tap('ospeli_walks_reason', { of: 'wait', reason })).walk;
  x.tick(60); await x.tap('ospeli_walks_step_done');
  await x.tap('ospeli_walks_step_name', { name: 'Seen by a nurse', role: 'Nurse' });
  const out = await x.tap('ospeli_walks_finish');
  return { x, mapId: out.mapId, during };
}
const stored = async (x, mapId) => (await x.core.getMeta('process-maps', null)).maps.find((m) => m.id === mapId);

test('item 4: the list is versioned, renames "Staff busy elsewhere", adds supplies, power or system, and every chip has a one-line meaning', () => {
  assert.deepEqual(WAIT_REASON_LIST, { id: 'ospeli-wait-reasons', version: 2 });
  assert.equal(WAIT_REASONS.find((r) => r.id === 'staff-busy').text, 'Staff with other patients or tasks');
  assert.ok(WAIT_REASONS.some((r) => r.text === 'Supplies, power or system not available'));
  assert.ok(WAIT_REASONS.length <= 8, 'still one screen');
  for (const r of WAIT_REASONS) assert.ok(typeof r.def === 'string' && r.def.length > 10 && !r.def.includes('\n'), r.id);
});

test('item 2: a reason saved carries the list id and version and observer-impression, on the walk, the map and the record', async () => {
  const { x, mapId, during } = await walkWithReason();
  const map = await x.tap('ospeli_maps_get', { mapId });
  const step = map.today.steps[1];
  assert.deepEqual([step.waitReason, step.reasonList, step.reasonListVersion, step.waitReasonSource], ['room-equipment', 'ospeli-wait-reasons', 2, 'observer-impression']);
  const rec = (await stored(x, mapId)).walks[0].steps[1];
  assert.deepEqual([rec.waitReason, rec.reasonList, rec.reasonListVersion, rec.waitReasonSource], ['room-equipment', 'ospeli-wait-reasons', 2, 'observer-impression']);
  const w = (await x.tap('ospeli_walks_get', { walkId: map.walk.id })).walk;
  assert.equal(w.steps[1].waitReasonSource, 'observer-impression');
  assert.equal(w.steps[1].reasonListVersion, 2);
  assert.equal('waitReasonSource' in w.steps[0], false, 'no reason, no source');
});

test('item 2: an old walk (no version, no source) reads in its own words as the observer\'s impression', () => {
  assert.equal(stepReasonSaid({ waitReason: 'staff-busy' }), 'Observer\'s impression: Staff busy elsewhere');
  assert.equal(stepReasonSaid({ waitReason: 'staff-busy', reasonListVersion: 2, waitReasonSource: 'observer-impression' }), 'Observer\'s impression: Staff with other patients or tasks');
  assert.equal(stepReasonSaid({ waitReason: 'room-equipment', reasonListVersion: 2, waitReasonSource: 'checked-with-team' }), 'Checked with the team: Room or equipment');
});

test('item 1: "Checked with the team" is people only, changes the source, is audited, and can be taken back', async () => {
  const { x, mapId } = await walkWithReason();
  await agentOn(x);
  await assert.rejects(runCommand(x.core, 'ospeli_maps_walk_reason_check', { mapId, walk: 1, step: 2, checked: true }, agent), (e) => e.code === 'forbidden' && !/Agent access is off/.test(e.message));
  assert.equal((await stored(x, mapId)).walks[0].steps[1].waitReasonSource, 'observer-impression', 'nothing changed or proposed');
  assert.equal(describeCommand('ospeli_maps_walk_reason_check').agentsMayCall, false);
  await assert.rejects(x.tap('ospeli_maps_walk_reason_check', { mapId, walk: 1, step: 1, checked: true }), /no wait reason/);
  await x.tap('ospeli_maps_walk_reason_check', { mapId, walk: 1, step: 2, of: 'wait', checked: true });
  const m = await stored(x, mapId);
  assert.equal(m.walks[0].steps[1].waitReasonSource, 'checked-with-team');
  assert.equal(m.today[1].waitReasonSource, 'checked-with-team', 'a one-walk map shows its own steps');
  const a = (await x.core.auditLog()).find((e) => e.action === 'map.reason-checked');
  assert.ok(a, 'in the audit trail');
  assert.deepEqual([a.detail.walk, a.detail.step, a.detail.of], [1, 2, 'wait']);
  // The result says it.
  const map = await x.tap('ospeli_maps_get', { mapId });
  const list = stepsInSeconds(map.today.steps);
  const rec = recordFromSteps(list, map.walk);
  assert.equal(resultTable(list, [rec]).find((r) => r.stepId === list[1].id).cells[0].reason, 'Checked with the team: Room or equipment');
  await x.tap('ospeli_maps_walk_reason_check', { mapId, walk: 1, step: 2, checked: false });
  assert.equal((await stored(x, mapId)).walks[0].steps[1].waitReasonSource, 'observer-impression');
  assert.ok((await x.core.auditLog()).some((e) => e.action === 'map.reason-unchecked'));
});

test('items 1 and 2: the CSV has the reason in words with whose it is, its source, and the list and version', async () => {
  const { x, mapId } = await walkWithReason('staff-busy');
  const map = await x.tap('ospeli_maps_get', { mapId });
  const list = stepsInSeconds(map.today.steps);
  const rec = recordFromSteps(list, map.walk);
  const rows = csvOf({ title: map.title, department: '', list, records: [rec], dateOf: () => '2026-11-16' }).trim().split('\r\n');
  const head = rows[0].split(',').map((c) => c.replace(/"/g, ''));
  for (const c of ['wait reason', 'wait reason source', 'last stop reason source', 'reason list and version']) assert.ok(CSV_HEAD.includes(c) && head.includes(c), c);
  assert.match(rows[2], /"Observer's impression: Staff with other patients or tasks","observer-impression","","","ospeli-wait-reasons v2"/);
  assert.equal(walkItems(list, rec)[1].reason, 'observer\'s impression: Staff with other patients or tasks');
});

test('item 3: agents read the source and the list version, and every reason description says not to count or rank', async () => {
  const { x, mapId } = await walkWithReason();
  await agentOn(x);
  const map = await runCommand(x.core, 'ospeli_maps_get', { mapId }, agent);
  assert.equal(map.today.steps[1].waitReasonSource, 'observer-impression');
  assert.equal(map.today.steps[1].reasonListVersion, 2);
  assert.equal(map.range.count, 1, 'the number of walks is beside it');
  const got = await runCommand(x.core, 'ospeli_walks_get', {}, agent);
  assert.deepEqual(got.waitReasonList, { id: 'ospeli-wait-reasons', version: 2 });
  const no = /Do not count, rank or total reasons/;
  assert.match(describeCommand('ospeli_walks_get').output.properties.waitReasons.description, no);
  assert.match(describeCommand('ospeli_walks_reason').summary, no);
  const mapStep = describeCommand('ospeli_maps_get').output.properties.today.properties.steps.items.properties;
  assert.match(mapStep.waitReasonSource.description, no);
  assert.match(mapStep.waitReason.description, no);
});

test('item 4: a wait marked planned or required on the map is never asked about on a repeat walk', async () => {
  const { x, mapId } = await walkWithReason();
  let map = await x.tap('ospeli_maps_get', { mapId });
  await x.tap('ospeli_maps_step_update', { mapId, version: 'today', stepId: map.today.steps[1].id, plannedWait: true, expectedRevision: map.revision });
  await x.tap('ospeli_walks_start', { mapId, guidanceSeen: true });
  x.tick(60); await x.tap('ospeli_walks_step_start'); x.tick(60); await x.tap('ospeli_walks_step_done');
  x.tick(900); const w = (await x.tap('ospeli_walks_step_start')).walk;
  assert.equal(w.running?.name, 'Seen by a nurse');
  assert.equal(w.askReason, null, 'a 15 min wait marked planned is not asked about');
  // The same wait not marked planned is asked about.
  map = await x.tap('ospeli_maps_get', { mapId });
  await x.tap('ospeli_walks_discard');
  await x.tap('ospeli_maps_step_update', { mapId, version: 'today', stepId: map.today.steps[1].id, plannedWait: false, expectedRevision: map.revision });
  await x.tap('ospeli_walks_start', { mapId, guidanceSeen: true });
  x.tick(60); await x.tap('ospeli_walks_step_start'); x.tick(60); await x.tap('ospeli_walks_step_done');
  x.tick(900); const w2 = (await x.tap('ospeli_walks_step_start')).walk;
  assert.equal(w2.askReason?.of, 'wait');
});
