// Incidents, risk and actions (module incidents): commands without the screen, every refusal, agent
// proposals, attack tests, the guide switch, follow-up actions on the core action object, and the
// synthetic history. The KPIs are recomputed by hand in incidents-kpis.test.mjs. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { ROLES } from '../../web/app/core/model.js';
import { deriveIncidents, deriveRisks, KPI_FUNCTIONS } from '../../web/app/modules/incidents/logic.js';
import { deriveActions } from '../../web/app/core/actions.js';

const END = '2026-11-20T18:00:00.000Z'; // 14:00 at the example site
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'incident-helper') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;

async function site({ synthetic = true } = {}) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  if (synthetic) await loadSyntheticHospital(core, { end: END });
  else await loadSyntheticHospital(core, { end: END, modules: false });
  const run = (name, input, who = 'ops-manager') => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);
const REPORT = { type: 'elevator', nearMiss: false, placeId: 'ward-a1', when: 'now', immediate: ['out-of-use', 'told-lead'] };
const ourEvents = async (core) => (await core.events()).filter((e) => e.type.startsWith('incidents.'));

test('any role reports an incident from picks; the answer is a reference and the record holds no person', async () => {
  const { core, run } = await site({ synthetic: false });
  for (const role of ['porter', 'cleaner', 'ward-nurse', 'receptionist']) {
    const res = await run('ospeli_incidents_report', { ...REPORT, type: 'spill', placeId: 'dept-emergency', when: 'today' }, role);
    out('ospeli_incidents_report', res);
    assert.equal(res.status, 'done');
    assert.match(res.incidentId, /^inc-\d{5}$/);
  }
  const evs = await ourEvents(core);
  assert.equal(evs.length, 4);
  for (const e of evs) {
    assert.deepEqual(Object.keys(e.data).sort(), ['immediate', 'nearMiss', 'occurredAt', 'placeId', 'type'], 'picks, a place and a time only');
    assert.ok(e.data.occurredAt <= e.at, 'never in the future');
  }
  // The audit keeps ids and picks, never typed text.
  const audit = (await core.auditLog()).filter((a) => a.action === 'incidents.reported');
  assert.equal(audit.length, 4);
  assert.ok(audit.every((a) => !('note' in (a.detail || {}))));
});

test('a short note is checked: a name with a title, a phone number or an email is refused; a place is fine', async () => {
  const { core, run } = await site({ synthetic: false });
  for (const note of ['Mr Okafor left the door open', 'call 555-201-3344 about it', 'mail x.y@example.org']) {
    await assert.rejects(run('ospeli_incidents_report', { ...REPORT, note }, 'porter'), code('invalid-input'), note);
  }
  assert.equal((await ourEvents(core)).length, 0, 'nothing kept');
  const ok = await run('ospeli_incidents_report', { ...REPORT, note: 'Doors close on the second floor, stuck between floors' }, 'porter');
  assert.equal(ok.status, 'done');
  await assert.rejects(run('ospeli_incidents_report', { ...REPORT, note: 'x'.repeat(141) }, 'porter'), code('invalid-input'));
});

test('attack: unknown fields, made-up places and picks, a future time are refused and the id is not echoed', async () => {
  const { run } = await site({ synthetic: false });
  await assert.rejects(run('ospeli_incidents_report', { ...REPORT, staffName: 'someone' }, 'porter'), code('invalid-input'));
  await assert.rejects(run('ospeli_incidents_report', { ...REPORT, patientName: 'someone' }, 'porter'), code('invalid-input'));
  await assert.rejects(run('ospeli_incidents_report', { ...REPORT, type: 'medication-error' }, 'porter'), code('invalid-input'));
  await assert.rejects(run('ospeli_incidents_report', { ...REPORT, when: 'tomorrow' }, 'porter'), code('invalid-input'));
  await assert.rejects(run('ospeli_incidents_report', { ...REPORT, immediate: ['sacked-the-nurse'] }, 'porter'), code('invalid-input'));
  await assert.rejects(async () => {
    try { await run('ospeli_incidents_report', { ...REPORT, placeId: 'ward-made-up-zz' }, 'porter'); } catch (err) { assert.ok(!err.message.includes('ward-made-up-zz'), 'never echoes a made-up id'); throw err; }
  }, code('not-found'));
  // A bed is not a place to report: ward or department only (a bed may point to a patient).
  await assert.rejects(run('ospeli_incidents_report', { ...REPORT, placeId: 'bed-a1-01' }, 'porter'), (e) => e instanceof CommandError);
});

test('the same report again within two minutes is one report (a double tap)', async () => {
  const { core, run, advance } = await site({ synthetic: false });
  const a = await run('ospeli_incidents_report', REPORT, 'porter');
  advance(1);
  const b = await run('ospeli_incidents_report', REPORT, 'porter');
  assert.equal(b.incidentId, a.incidentId);
  assert.deepEqual(b.events, []);
  advance(3);
  const c = await run('ospeli_incidents_report', REPORT, 'porter');
  assert.notEqual(c.incidentId, a.incidentId);
  assert.equal((await ourEvents(core)).length, 2);
});

test('only the leads review and close; a front-line role sees no list of other reports', async () => {
  const { run } = await site({ synthetic: false });
  const { incidentId } = await run('ospeli_incidents_report', REPORT, 'porter');
  await assert.rejects(run('ospeli_incidents_review', { incidentId, impact: 'minor', factors: ['equipment'] }, 'porter'), code('forbidden'));
  await assert.rejects(run('ospeli_incidents_list', {}, 'porter'), code('forbidden'));
  await assert.rejects(run('ospeli_incidents_close', { incidentId, reason: 'no-further-action' }, 'ward-nurse'), code('forbidden'));
  // Review needs at least one system factor; never a person.
  await assert.rejects(run('ospeli_incidents_review', { incidentId, impact: 'minor', factors: [] }, 'ops-manager'), code('invalid-input'));
  await assert.rejects(run('ospeli_incidents_review', { incidentId, impact: 'minor', factors: ['the-porter'] }, 'ops-manager'), code('invalid-input'));
  const r = await run('ospeli_incidents_review', { incidentId, impact: 'moderate', factors: ['equipment', 'process'] }, 'ops-manager');
  out('ospeli_incidents_review', r);
  assert.equal(r.state, 'reviewed');
  // "No further action" needs a review (done); "actions raised" needs an action.
  await assert.rejects(run('ospeli_incidents_close', { incidentId, reason: 'actions-raised' }, 'ops-manager'), code('conflict'));
  const list = await run('ospeli_incidents_list', {}, 'quality-lead');
  out('ospeli_incidents_list', list);
  const item = list.incidents.find((x) => x.id === incidentId);
  assert.equal(item.impact, 'moderate');
  assert.ok(!('reportedByRole' in item), 'a list never says who reported');
});

test('follow-up actions use the core action object: raise from an incident, then close it as "actions raised"', async () => {
  const { core, run } = await site({ synthetic: false });
  const { incidentId } = await run('ospeli_incidents_report', REPORT, 'porter');
  await run('ospeli_incidents_review', { incidentId, impact: 'major', factors: ['equipment'] }, 'ops-manager');
  const a = await run('ospeli_actions_create', { title: 'Service contract call-out for the ward elevator', ownerRole: 'estates-tech', source: { kind: 'incident', id: incidentId }, dueDate: '2026-11-27', placeId: 'ward-a1' }, 'ops-manager');
  assert.equal(a.status, 'done');
  const closed = await run('ospeli_incidents_close', { incidentId, reason: 'actions-raised' }, 'ops-manager');
  assert.equal(closed.state, 'closed');
  const one = await run('ospeli_incidents_list', { status: 'closed' }, 'ops-manager');
  assert.equal(one.incidents.find((x) => x.id === incidentId).actionsOpen, 1);
  // The owner role moves its action along on its phone.
  await run('ospeli_actions_status', { actionId: a.actionId, status: 'in-progress' }, 'estates-tech');
  await run('ospeli_actions_status', { actionId: a.actionId, status: 'done' }, 'estates-tech');
  assert.equal(deriveActions(await core.events()).byId.get(a.actionId).status, 'done');
  // A front-line role cannot raise an action from an incident.
  await assert.rejects(run('ospeli_actions_create', { title: 'Something to do at the place', ownerRole: 'porter', source: { kind: 'incident', id: incidentId } }, 'porter'), code('forbidden'));
});

test('a duplicate points at the earlier report and is counted once', async () => {
  const { core, run, advance } = await site({ synthetic: false });
  const a = await run('ospeli_incidents_report', REPORT, 'porter');
  advance(10);
  const b = await run('ospeli_incidents_report', REPORT, 'cleaner');
  await assert.rejects(run('ospeli_incidents_close', { incidentId: b.incidentId, reason: 'duplicate' }, 'ops-manager'), code('invalid-input'));
  await assert.rejects(run('ospeli_incidents_close', { incidentId: b.incidentId, reason: 'duplicate', sameAs: b.incidentId }, 'ops-manager'), code('invalid-input'));
  await run('ospeli_incidents_close', { incidentId: b.incidentId, reason: 'duplicate', sameAs: a.incidentId }, 'ops-manager');
  assert.equal(KPI_FUNCTIONS['incidents-reported'](await core.events(), {}).value, 1);
  await assert.rejects(run('ospeli_incidents_review', { incidentId: b.incidentId, impact: 'minor', factors: ['equipment'] }, 'ops-manager'), code('conflict'));
});

test('risk register: add with likelihood and impact, review on time, close with a reason; titles are checked', async () => {
  const { core, run } = await site({ synthetic: false });
  const add = { title: 'Ward elevator breaks down at night', category: 'equipment', placeId: 'ward-a1', ownerRole: 'estates-tech', likelihood: 4, impact: 3, reviewBy: '2026-12-01' };
  await assert.rejects(run('ospeli_incidents_risk_add', add, 'porter'), code('forbidden'));
  await assert.rejects(run('ospeli_incidents_risk_add', { ...add, title: 'Dr Mensah keeps leaving it open' }, 'ops-manager'), code('invalid-input'));
  await assert.rejects(run('ospeli_incidents_risk_add', { ...add, likelihood: 6 }, 'ops-manager'), code('invalid-input'));
  await assert.rejects(run('ospeli_incidents_risk_add', { ...add, reviewBy: '2026-11-01' }, 'ops-manager'), code('invalid-input'));
  const r = await run('ospeli_incidents_risk_add', add, 'ops-manager');
  out('ospeli_incidents_risk_add', r);
  const list = await run('ospeli_incidents_risks', {}, 'quality-lead');
  out('ospeli_incidents_risks', list);
  const risk = list.risks.find((x) => x.id === r.riskId);
  assert.equal(risk.score, 12);
  assert.equal(risk.bandName, 'High');
  assert.match(list.matrix, /Example matrix, set locally/);
  await run('ospeli_incidents_risk_review', { riskId: r.riskId, likelihood: 2, impact: 3, reviewBy: '2026-12-20' }, 'quality-lead');
  assert.equal(deriveRisks(await core.events()).get(r.riskId).score, 6);
  // A risk action uses the core action object, source kind "other" with the risk's id.
  const act = await run('ospeli_actions_create', { title: 'Second elevator key held at the staff station', ownerRole: 'ward-nurse', source: { kind: 'other', id: r.riskId } }, 'ops-manager');
  assert.equal(act.status, 'done');
  await assert.rejects(run('ospeli_incidents_risk_close', { riskId: r.riskId }, 'ops-manager'), code('invalid-input'));
  await run('ospeli_incidents_risk_close', { riskId: r.riskId, reason: 'controlled' }, 'ops-manager');
  await assert.rejects(run('ospeli_incidents_risk_review', { riskId: r.riskId, likelihood: 2, impact: 3, reviewBy: '2026-12-30' }, 'ops-manager'), code('conflict'));
});

test('an agent may only suggest: its writes wait as proposals and change nothing until a person accepts', async () => {
  const { core, run } = await site({ synthetic: false });
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'].map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'incident-helper', role: 'ops-manager', wards: ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'], days: 30 }, 'coo');
  const { incidentId } = await run('ospeli_incidents_report', REPORT, 'porter');
  const before = (await ourEvents(core)).length;
  const p = await run('ospeli_incidents_review', { incidentId, impact: 'minor', factors: ['equipment'] }, agent('ops-manager'));
  assert.equal(p.status, 'proposed');
  assert.equal((await ourEvents(core)).length, before, 'nothing recorded yet');
  const yes = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'ops-manager');
  assert.equal(yes.status, 'accepted');
  assert.equal(deriveIncidents(await core.events()).get(incidentId).status, 'reviewed');
  // The guide switch is for people only.
  await assert.rejects(run('ospeli_incidents_guide_set', { on: false }, agent('ops-manager')), (e) => e instanceof CommandError);
});

test('the guide switch: off hides suggestions, and everything else works the same', async () => {
  const { run } = await site();
  const on = await run('ospeli_incidents_overview', {}, 'ops-manager');
  out('ospeli_incidents_overview', on);
  assert.equal(on.guideOn, true);
  assert.ok(on.suggestions.length >= 1, 'the example history has a suggestion');
  assert.ok(on.suggestions.some((s) => s.rule === 'repeat' && /third|fourth|fifth/.test(s.text)));
  await assert.rejects(run('ospeli_incidents_guide_set', { on: false }, 'porter'), code('forbidden'));
  await run('ospeli_incidents_guide_set', { on: false }, 'quality-lead');
  const off = await run('ospeli_incidents_overview', {}, 'ops-manager');
  assert.equal(off.guideOn, false);
  assert.deepEqual(off.suggestions, []);
  assert.deepEqual(off.kpis.map((k) => k.value), on.kpis.map((k) => k.value), 'the measures are the same with the guide off');
  const r = await run('ospeli_incidents_report', REPORT, 'porter');
  assert.equal(r.status, 'done');
});

test('overview KPIs match the hand-checked functions on the example history', async () => {
  const { core, run } = await site();
  const o = await run('ospeli_incidents_overview', { days: 30 }, 'coo');
  const evs = await core.events();
  const since = new Date(Date.parse(END) - 30 * 864e5).toISOString();
  const k = (id) => o.kpis.find((x) => x.id === id);
  assert.equal(k('incidents-reported').value, KPI_FUNCTIONS['incidents-reported'](evs, { since, until: END }).value);
  assert.ok(k('incidents-reported').value >= 20, 'a month of example reports');
  assert.ok(k('incidents-actions-overdue-share').numerator >= 1, 'some example actions are overdue');
  for (const x of o.kpis) assert.ok(x.definition && x.source, x.id);
});

test('the example history: operational picks only, every reference valid, no person anywhere', () => {
  const h = generateHospital({ end: END });
  const mine = h.events.filter((e) => e.type.startsWith('incidents.'));
  assert.ok(mine.length > 30);
  const inc = deriveIncidents(h.events);
  assert.equal(mine.filter((e) => e.type === 'incidents.reported').length, inc.size, 'every report reads back');
  assert.ok([...inc.values()].filter((x) => x.nearMiss).length > [...inc.values()].filter((x) => !x.nearMiss).length / 3, 'plenty of near misses');
  assert.ok([...inc.values()].some((x) => x.status === 'new'), 'some wait for review');
  const ROLE_IDS = ROLES.map((r) => r.id);
  for (const e of mine) assert.ok(ROLE_IDS.includes(e.actorRole));
  const text = JSON.stringify(mine);
  assert.ok(!/patient(Name|Id)|staff|name"/i.test(text));
  const acts = deriveActions(h.events).all;
  assert.ok(acts.length >= 3, 'example actions from incidents and risks');
  assert.ok(acts.every((a) => a.sources.every((s) => (s.kind === 'incident' ? inc.has(s.id) : true))));
  assert.ok(deriveRisks(h.events).size >= 4, 'a few example risks');
});
