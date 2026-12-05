// The decision line, checked from the data (ospeli/ospeli#58 point 5; spec section 4.5).
// A command a helper might one day run by itself (class "rule", or a "model" helper) fails
// closed: when its target is linked to a patient or is a critical asset or space, or when
// Ospeli cannot tell, the answer is "a person decides". Nothing in the registry runs alone in
// version 1, and only a rule may ever run alone (founder, 11 Nov).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { deriveBoard } from '../../web/app/core/beds.js';
import { deriveWorkOrders } from '../../web/app/core/workorders.js';
import { listCommands, commandByName } from '../../web/app/core/commands.js';
import { DECISION_CLASSES, LINE_QUESTIONS, declaredClass, decisionLine, registryProblems } from '../../web/app/core/decision-line.js';

const END = '2026-11-08T12:00:00.000Z';
async function setup() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const board = deriveBoard(await core.listEntities('bed'), await core.events());
  const beds = [...board.beds.values()];
  return { core, beds };
}
// Commands as a helper job would declare them. Only the class differs.
const ruleCmd = { name: 'test_rule_job', kind: 'write', decision: 'rule', input: { type: 'object', properties: {} } };
const modelCmd = { ...ruleCmd, name: 'test_model_job', decision: 'model' };

test('the seven questions and the four classes are the ones in the spec', () => {
  assert.deepEqual(DECISION_CLASSES, ['rule', 'model', 'person', 'never']);
  assert.deepEqual(LINE_QUESTIONS.map((q) => q.id), ['patient', 'undo', 'people', 'money', 'outside', 'safety', 'waiting']);
  assert.equal(declaredClass({}), 'person', 'no class declared means a person decides');
  assert.equal(declaredClass({ decision: 'agent' }), 'person', 'an unknown class means a person decides');
  assert.equal(declaredClass({ decision: 'rule', agents: false }), 'never', 'a people-only command never runs for a helper');
});

test('a rule on a bed with a patient in it fails closed: a person decides', async () => {
  const { core, beds } = await setup();
  const withPatient = beds.find((b) => b.encounter);
  assert.ok(withPatient, 'the example hospital has a bed with a patient');
  const line = await decisionLine(core, ruleCmd, { bedId: withPatient.id });
  assert.equal(line.alone, false);
  assert.equal(line.decision, 'person');
  assert.ok(line.why.includes('patient'));
  // A patient named in the input itself, whatever the target.
  const named = await decisionLine(core, ruleCmd, { forEncounter: withPatient.encounter });
  assert.equal(named.alone, false);
  assert.ok(named.why.includes('patient'));
});

test('a rule on a critical asset, on equipment in a critical space, or on its work order fails closed', async () => {
  const { core } = await setup();
  const events = await core.events();
  const orders = [...deriveWorkOrders(events, END).values()];
  const wo = orders.find((w) => w.state !== 'completed') || orders[0];
  assert.ok(wo, 'the example hospital has a work order');
  const asset = await core.getEntity(wo.assetId);

  // Untagged: a rule on this asset may run alone (so the test can tell the gate from "always no").
  const before = await decisionLine(core, ruleCmd, { assetId: asset.id });
  assert.equal(before.alone, true, `untagged asset: ${JSON.stringify(before)}`);

  // The site tags the asset critical.
  await core.putEntity({ ...asset, critical: true }, 'estates-tech');
  for (const input of [{ assetId: asset.id }, { workOrderId: wo.id }]) {
    const line = await decisionLine(core, ruleCmd, input);
    assert.equal(line.alone, false, JSON.stringify(input));
    assert.ok(line.why.includes('critical'), JSON.stringify(input));
  }
  await core.putEntity({ ...asset }, 'estates-tech');

  // The site tags the space the asset is in critical: equipment inside it is critical too.
  const place = await core.getEntity(asset.parentId);
  await core.putEntity({ ...place, critical: true }, 'estates-tech');
  const inside = await decisionLine(core, ruleCmd, { assetId: asset.id });
  assert.equal(inside.alone, false);
  assert.ok(inside.why.includes('critical'));
});

test('a rule on an empty, untagged bed may run alone; a model helper may not (version 1)', async () => {
  const { core, beds } = await setup();
  const empty = beds.find((b) => !b.encounter && b.state === 'available');
  assert.ok(empty, 'the example hospital has an empty bed');
  const rule = await decisionLine(core, ruleCmd, { bedId: empty.id });
  assert.equal(rule.alone, true, JSON.stringify(rule));
  assert.equal(rule.decision, 'rule');
  const model = await decisionLine(core, modelCmd, { bedId: empty.id });
  assert.equal(model.alone, false);
  assert.equal(model.decision, 'person');
  assert.ok(model.why.includes('model'));
});

test('fails closed when Ospeli cannot tell: an unknown target, a lookup that breaks, an effect it cannot undo', async () => {
  const { core, beds } = await setup();
  const unknown = await decisionLine(core, ruleCmd, { bedId: 'ward-zz-bed-99' });
  assert.equal(unknown.alone, false);
  assert.ok(unknown.why.includes('unknown'));
  const unknownWo = await decisionLine(core, ruleCmd, { workOrderId: 'wo-99999' });
  assert.equal(unknownWo.alone, false);

  const broken = Object.create(core);
  broken.getEntity = async () => { throw new Error('store unavailable'); };
  const empty = beds.find((b) => !b.encounter && b.state === 'available');
  const failed = await decisionLine(broken, ruleCmd, { bedId: empty.id });
  assert.equal(failed.alone, false);
  assert.ok(failed.why.includes('unknown'));

  // The command itself says yes to a question: outside the site, cannot be undone, a witness step.
  for (const flag of [{ outside: true }, { undo: false }, { witness: true }]) {
    const line = await decisionLine(core, { ...ruleCmd, ...flag }, { bedId: empty.id });
    assert.equal(line.alone, false, JSON.stringify(flag));
  }
  // A people-only command is never a helper's.
  const never = await decisionLine(core, { ...ruleCmd, agents: false }, { bedId: empty.id });
  assert.equal(never.decision, 'never');
  assert.equal(never.alone, false);
});

test('release check: nothing in the registry runs alone in version 1', async () => {
  const all = listCommands().map((d) => commandByName(d.name));
  assert.ok(all.length > 30);
  assert.deepEqual(registryProblems(all), []);
  for (const c of all) assert.ok(['person', 'never'].includes(declaredClass(c)), `${c.name} is declared ${declaredClass(c)}`);
  // The check itself catches a rule without its seven answers, a rule that answers yes, and a model job.
  assert.equal(registryProblems([{ ...ruleCmd }]).length, 1);
  const yes = Object.fromEntries(LINE_QUESTIONS.map((q) => [q.id, false]));
  assert.equal(registryProblems([{ ...ruleCmd, line: { ...yes } }]).length, 0);
  assert.equal(registryProblems([{ ...ruleCmd, line: { ...yes, waiting: true } }]).length, 1);
  assert.equal(registryProblems([{ ...ruleCmd, line: { ...yes }, agents: false }]).length, 1);
});
