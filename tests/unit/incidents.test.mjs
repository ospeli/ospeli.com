// Incidents, risk and actions (module incidents, area C2): its commands without the screen. Report
// by any role, the note checks and attack tests, the double tap, who may do what, a duplicate
// counted once, the risk register on a locally set example matrix, follow-up actions on the shared
// action object, agents (a report and a first response are people only by the witness rule; the
// rest waits for a person), the guide and its switch, and the synthetic history. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName, describeCommand } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/incidents/commands.js';
import { deriveIncidents, deriveRisks, matrixOf, bandOf, ruleCluster, ruleTriageWaiting, ruleRiskReviewDue, DEFAULT_MATRIX } from '../../web/app/modules/incidents/logic.js';

const NOW = '2026-11-06T18:00:00.000Z';
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

async function site({ modules = false, end = NOW } = {}) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; }, now: () => new Date(t).toISOString() };
}
const REPORT = { type: 'equipment', nearMiss: true, placeId: 'ward-a1', immediate: ['equipment-out'] };
const report = (s, extra = {}, who = 'staff') => s.run('ospeli_incidents_report', { ...REPORT, occurredAt: new Date(Date.parse(s.now()) - 30 * MIN).toISOString(), ...extra }, who);

test('the pack: id, prefixes, the roles it added, and the people-only steps flagged in the registry', () => {
  assert.equal(pack.id, 'incidents');
  assert.equal(pack.PREFIX, 'ospeli_incidents_');
  assert.equal(pack.EVENT_PREFIX, 'incidents.');
  for (const c of pack.COMMANDS) assert.ok(c.name.startsWith(pack.PREFIX));
  // The witness rule (#227): a report and a first response are physical facts a person saw.
  assert.equal(commandByName('ospeli_incidents_report').witness, true);
  assert.equal(commandByName('ospeli_incidents_respond').witness, true);
  assert.equal(describeCommand('ospeli_incidents_report').agentsMayCall, false);
  // A grade, the matrix and the guide switch are a person's choice.
  for (const n of ['ospeli_incidents_triage', 'ospeli_incidents_matrix_set', 'ospeli_incidents_guide_set']) assert.equal(commandByName(n).agents, false, n);
  // The shared action commands are published now that a module raises actions from incidents.
  for (const n of ['ospeli_actions_create', 'ospeli_actions_list', 'ospeli_actions_status', 'ospeli_actions_check']) assert.ok(commandByName(n), n);
  assert.deepEqual(pack.ACTION_SOURCES.map((s) => s.kind), ['incident']);
});

test('any role reports from a phone: a reference back, the report on the queue, the place and both times kept', async () => {
  const s = await site();
  for (const role of ['staff', 'porter', 'cleaner', 'ward-nurse', 'pharmacist']) {
    const r = await report(s, { placeId: 'ward-a2', type: 'delay' }, role);
    assert.equal(r.status, 'done');
    assert.match(r.incidentId, /^inc-\d{5}$/);
    out('ospeli_incidents_report', r);
    s.advance(5);
  }
  const q = await s.run('ospeli_incidents_queue', {}, 'safety-lead');
  out('ospeli_incidents_queue', q);
  assert.equal(q.total, 5);
  const one = q.incidents[0];
  assert.equal(one.state, 'new');
  assert.equal(one.placeId, 'ward-a2');
  assert.ok(one.reportedAt > one.occurredAt, 'event time and report time both kept');
  // The audit keeps ids and picks, never the note.
  await report(s, { note: 'Elevator stuck between floors two and three', type: 'estate' });
  const audit = await s.core.db.getAll('audit');
  assert.ok(!JSON.stringify(audit).includes('Elevator stuck'), 'the note is not in the audit trail');
});

test('refusals: a time in the future or too long ago, an unknown place or pick, a field it does not know', async () => {
  const s = await site();
  await assert.rejects(report(s, { occurredAt: new Date(Date.parse(s.now()) + 60 * MIN).toISOString() }), code('invalid-input'));
  await assert.rejects(report(s, { occurredAt: '2026-01-01T00:00:00.000Z' }), code('invalid-input'));
  await assert.rejects(report(s, { placeId: 'ward-zz9' }), code('not-found'));
  await assert.rejects(report(s, { placeId: 'asset-a1-suction-1' }), code('not-found'));
  await assert.rejects(report(s, { type: 'blame' }), code('invalid-input'));
  await assert.rejects(report(s, { immediate: ['sacked-someone'] }), code('invalid-input'));
  await assert.rejects(report(s, { who: 'Nurse Smith' }), code('invalid-input'));
  await assert.rejects(report(s, { staffName: 'x' }), code('invalid-input'));
  await assert.rejects(report(s, { note: 'x'.repeat(141) }), code('invalid-input'));
});

test('attack: a note naming or identifying a person is refused and nothing is saved', async () => {
  const s = await site();
  const n = await s.core.eventCount();
  for (const note of ['Nurse Smith dropped it, call 555 0101', 'Dr Mensah left the door open', 'email jo@example.org', 'MRN 12345678 patient was moved', 'born 12/03/1950']) {
    await assert.rejects(report(s, { note }), (err) => err instanceof CommandError, note);
  }
  assert.equal(await s.core.eventCount(), n, 'nothing saved');
  // Markup is kept as text, never run (the screen sets text, never HTML).
  const r = await report(s, { note: '<img src=x onerror=alert(1)> by the elevator' });
  const q = await s.run('ospeli_incidents_queue', {}, 'safety-lead');
  assert.equal(q.incidents.find((i) => i.id === r.incidentId).note, '<img src=x onerror=alert(1)> by the elevator');
});

test('a double tap saves once: the same report again within two minutes names the first; "again" saves a second', async () => {
  const s = await site();
  const at = new Date(Date.parse(s.now()) - 10 * MIN).toISOString();
  const a = await report(s, { occurredAt: at });
  await assert.rejects(report(s, { occurredAt: at }), (err) => code('conflict')(err) && err.detail.existing === a.incidentId && err.detail.alreadySaved === true);
  const b = await report(s, { occurredAt: at, again: true });
  assert.notEqual(a.incidentId, b.incidentId);
  // A different role tapping the same thing is a separate report.
  const c = await report(s, { occurredAt: at }, 'porter');
  assert.notEqual(c.incidentId, a.incidentId);
});

test('roles: only the safety lead triages; a charge nurse records a first response; others see no reports, only a count', async () => {
  const s = await site();
  const { incidentId } = await report(s);
  await assert.rejects(s.run('ospeli_incidents_triage', { incidentId, step: 'grade', grade: 'none', response: 'no-further' }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(s.run('ospeli_incidents_respond', { incidentId, done: ['area-safe'] }, 'porter'), code('forbidden'));
  const r = await s.run('ospeli_incidents_respond', { incidentId, done: ['area-safe', 'in-charge-told'] }, 'ward-nurse');
  assert.equal(r.status, 'done');
  const again = await s.run('ospeli_incidents_respond', { incidentId, done: ['area-safe', 'in-charge-told'] }, 'ward-nurse');
  assert.deepEqual(again.events, [], 'the same response again writes nothing');
  const t = await s.run('ospeli_incidents_triage', { incidentId, step: 'grade', grade: 'low', response: 'local-review', factors: ['equipment', 'process'] }, 'safety-lead');
  assert.equal(t.state, 'triaged');
  // A regrade needs a reason picked from the list; the same grade again changes nothing.
  await assert.rejects(s.run('ospeli_incidents_triage', { incidentId, step: 'grade', grade: 'moderate', response: 'local-review' }, 'safety-lead'), code('invalid-input'));
  await s.run('ospeli_incidents_triage', { incidentId, step: 'grade', grade: 'moderate', response: 'after-action', reason: 'new-facts' }, 'safety-lead');
  // No grade is ever suggested: the factor list is about systems, never a person.
  const factors = commandByName('ospeli_incidents_triage').input.properties.factors.items.enum;
  assert.ok(!factors.some((f) => /\bstaff\b|person|nurse|doctor|who/.test(f)), 'system factors only');
  // A staff member sees no reports, only that they were received.
  const mine = await s.run('ospeli_incidents_queue', {}, 'staff');
  assert.deepEqual([mine.incidents.length, mine.seeAll], [0, false]);
  assert.ok(mine.received >= 1);
  const lead = await s.run('ospeli_incidents_queue', { state: 'all' }, 'safety-lead');
  const inc = lead.incidents.find((i) => i.id === incidentId);
  assert.deepEqual([inc.grade, inc.response, inc.responses.length, inc.grades.length], ['moderate', 'after-action', 1, 2]);
  // Close needs a reason; a closed report takes no more response.
  await s.run('ospeli_incidents_triage', { incidentId, step: 'close', closeReason: 'review-done' }, 'safety-lead');
  await assert.rejects(s.run('ospeli_incidents_respond', { incidentId, done: ['area-safe'] }, 'ward-nurse'), code('conflict'));
});

test('a duplicate is counted once: it points at the earlier report and leaves the measure and the queue', async () => {
  const s = await site();
  const a = await report(s);
  s.advance(10);
  const b = await report(s, { type: 'equipment' }, 'porter');
  await assert.rejects(s.run('ospeli_incidents_triage', { incidentId: a.incidentId, step: 'duplicate', duplicateOf: b.incidentId }, 'safety-lead'), code('invalid-input'), 'points at the earlier one only');
  await assert.rejects(s.run('ospeli_incidents_triage', { incidentId: b.incidentId, step: 'duplicate', duplicateOf: 'inc-99999' }, 'safety-lead'), code('not-found'));
  await s.run('ospeli_incidents_triage', { incidentId: b.incidentId, step: 'duplicate', duplicateOf: a.incidentId }, 'safety-lead');
  const q = await s.run('ospeli_incidents_queue', {}, 'safety-lead');
  assert.deepEqual(q.incidents.map((i) => i.id), [a.incidentId]);
  const m = await s.run('ospeli_incidents_measures', { days: 7 }, 'safety-lead');
  out('ospeli_incidents_measures', m);
  const k1 = m.kpis.find((k) => k.id === 'inc-reports');
  assert.deepEqual([k1.value, k1.duplicates], [1, 1]);
  await assert.rejects(s.run('ospeli_incidents_triage', { incidentId: b.incidentId, step: 'duplicate', duplicateOf: a.incidentId }, 'safety-lead'), code('conflict'));
});

test('risk register: likelihood and impact on the site\'s example matrix, shown beside the score; review dates; the matrix set locally', async () => {
  const s = await site();
  assert.deepEqual(DEFAULT_MATRIX, { moderate: 4, high: 8, veryHigh: 15 });
  assert.deepEqual([bandOf(3, DEFAULT_MATRIX), bandOf(4, DEFAULT_MATRIX), bandOf(12, DEFAULT_MATRIX), bandOf(25, DEFAULT_MATRIX)], ['low', 'moderate', 'high', 'very-high']);
  const r = await s.run('ospeli_incidents_risk_add', { category: 'estate', placeId: null, title: 'Only one elevator serves the theatres', ownerRole: 'facilities-manager', likelihood: 3, impact: 4, reviewBy: '2026-12-01' }, 'safety-lead');
  assert.match(r.riskId, /^rsk-\d{5}$/);
  await assert.rejects(s.run('ospeli_incidents_risk_add', { category: 'estate', title: 'Mr Jones keeps the elevator key', ownerRole: 'facilities-manager', likelihood: 3, impact: 4, reviewBy: '2026-12-01' }, 'safety-lead'), (err) => err instanceof CommandError);
  await assert.rejects(s.run('ospeli_incidents_risk_add', { category: 'estate', title: 'Elevator', ownerRole: 'facilities-manager', likelihood: 6, impact: 4, reviewBy: '2026-12-01' }, 'safety-lead'), code('invalid-input'));
  await assert.rejects(s.run('ospeli_incidents_risk_add', { category: 'estate', title: 'Only one elevator', ownerRole: 'facilities-manager', likelihood: 3, impact: 4, reviewBy: '2026-02-30' }, 'safety-lead'), code('invalid-input'));
  await assert.rejects(s.run('ospeli_incidents_risk_add', { category: 'estate', title: 'Only one elevator', ownerRole: 'facilities-manager', likelihood: 3, impact: 4, reviewBy: '2026-12-01' }, 'porter'), code('forbidden'));
  let reg = await s.run('ospeli_incidents_risks', {}, 'quality-lead');
  out('ospeli_incidents_risks', reg);
  let one = reg.risks.find((x) => x.id === r.riskId);
  assert.deepEqual([one.likelihood, one.impact, one.score, one.band], [3, 4, 12, 'high']);
  assert.match(reg.matrix.label, /example matrix, set locally/i);
  // The site sets its own bands (people only): 12 is now moderate.
  await assert.rejects(s.run('ospeli_incidents_matrix_set', { moderate: 8, high: 6, veryHigh: 20 }, 'safety-lead'), code('invalid-input'), 'bands go up');
  await s.run('ospeli_incidents_matrix_set', { moderate: 6, high: 14, veryHigh: 20 }, 'safety-lead');
  reg = await s.run('ospeli_incidents_risks', {}, 'quality-lead');
  assert.equal(reg.risks.find((x) => x.id === r.riskId).band, 'moderate');
  // Review: rescored, a new date; then closed with a reason.
  await s.run('ospeli_incidents_risk_review', { riskId: r.riskId, step: 'review', likelihood: 2, impact: 4, reviewBy: '2027-01-15' }, 'safety-lead');
  reg = await s.run('ospeli_incidents_risks', {}, 'quality-lead');
  one = reg.risks.find((x) => x.id === r.riskId);
  assert.deepEqual([one.score, one.reviewBy, one.reviews], [8, '2027-01-15', 1]);
  await s.run('ospeli_incidents_risk_review', { riskId: r.riskId, step: 'close', closeReason: 'controlled' }, 'safety-lead');
  assert.equal((await s.run('ospeli_incidents_risks', {}, 'quality-lead')).risks.some((x) => x.id === r.riskId), false, 'closed risks leave the open register');
  const events = await s.core.events({ type: ['incidents.risk-added', 'incidents.risk-reviewed', 'incidents.risk-closed', 'incidents.matrix-set'] });
  assert.equal(deriveRisks(events, matrixOf(events)).byId.get(r.riskId).closeReason, 'controlled');
});

test('follow-up actions on the shared action object: raised from an incident, owned by a role, done by a person, checked', async () => {
  const s = await site();
  const { incidentId } = await report(s, { nearMiss: false });
  await s.run('ospeli_incidents_triage', { incidentId, step: 'grade', grade: 'low', response: 'local-review' }, 'safety-lead');
  const a = await s.run('ospeli_actions_create', { title: 'Replace the worn suction tubing on the cart', ownerRole: 'ward-nurse', source: { kind: 'incident', id: incidentId }, dueDate: '2026-11-20', placeId: 'ward-a1' }, 'safety-lead');
  await assert.rejects(s.run('ospeli_actions_create', { title: 'Another action here', ownerRole: 'ward-nurse', source: { kind: 'incident', id: incidentId } }, 'porter'), code('forbidden'));
  await s.run('ospeli_actions_status', { actionId: a.actionId, status: 'done' }, 'ward-nurse');
  await s.run('ospeli_actions_check', { actionId: a.actionId, result: 'worked' }, 'safety-lead');
  const list = await s.run('ospeli_actions_list', { sourceKind: 'incident', sourceId: incidentId, status: 'all' }, 'safety-lead');
  assert.deepEqual(list.actions.map((x) => [x.status, x.checkResult]), [['done', 'worked']]);
  // The queue counts the incident's actions.
  const q = await s.run('ospeli_incidents_queue', { state: 'all' }, 'safety-lead');
  assert.deepEqual(q.incidents.find((i) => i.id === incidentId).actions, { open: 0, done: 1 });
});

test('agents: a report and a first response are refused (people only, nothing queued); triage and switches are people only; a risk waits for a person', async () => {
  const s = await site();
  const wards = (await s.core.listEntities('ward')).map((w) => w.id);
  await s.run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await s.run('ospeli_agents_add', { name: 'safety-bot', role: 'safety-lead', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'safety-lead', agent: 'safety-bot' };
  const { incidentId } = await report(s);
  const n = await s.core.eventCount();
  await assert.rejects(report(s, {}, bot), (err) => code('forbidden')(err) && err.detail?.witness === true);
  await assert.rejects(s.run('ospeli_incidents_respond', { incidentId, done: ['area-safe'] }, bot), (err) => code('forbidden')(err) && err.detail?.witness === true);
  await assert.rejects(s.run('ospeli_incidents_triage', { incidentId, step: 'grade', grade: 'none', response: 'no-further' }, bot), (err) => err instanceof CommandError);
  await assert.rejects(s.run('ospeli_incidents_guide_set', { on: false }, bot), (err) => err instanceof CommandError);
  await assert.rejects(s.run('ospeli_incidents_matrix_set', { moderate: 5, high: 10, veryHigh: 20 }, bot), (err) => err instanceof CommandError);
  const pending = await s.run('ospeli_proposals_list', { status: 'pending' }, 'safety-lead');
  assert.equal(pending.proposals.length, 0, 'nothing queued');
  const p = await s.run('ospeli_incidents_risk_add', { category: 'supplies', title: 'Single supplier for dressing packs', ownerRole: 'supply-manager', likelihood: 2, impact: 3, reviewBy: '2026-12-15' }, bot);
  assert.equal(p.status, 'proposed');
  const pa = await s.run('ospeli_actions_create', { title: 'Check the spare elevator key is in the box', ownerRole: 'facilities-manager', source: { kind: 'incident', id: incidentId } }, bot);
  assert.equal(pa.status, 'proposed');
  assert.equal(await s.core.eventCount(), n, 'nothing written until a person accepts');
  await s.run('ospeli_proposals_accept', { id: p.proposal.id }, 'safety-lead');
  assert.equal((await s.run('ospeli_incidents_risks', {}, 'safety-lead')).risks.length, 1);
  // An agent reads only its wards' reports.
  await s.run('ospeli_agents_add', { name: 'a1-bot', role: 'safety-lead', wards: ['ward-a2'], days: 30 }, 'coo');
  const seen = await s.run('ospeli_incidents_queue', {}, { type: 'agent', role: 'safety-lead', agent: 'a1-bot' });
  assert.equal(seen.incidents.some((i) => i.placeId === 'ward-a1'), false);
});

test('the guide: a cluster of three of a type in one place, reports waiting for triage, risks past review; one switch, the page works the same without it', async () => {
  const s = await site();
  for (let i = 0; i < 3; i += 1) { await report(s, { again: true }); s.advance(60); }
  let m = await s.run('ospeli_incidents_measures', {}, 'safety-lead');
  const ids = m.guide.suggestions.map((x) => x.rule);
  assert.ok(ids.includes('cluster'), 'three equipment reports on ward A1 within 30 days');
  for (const r of m.guide.rules) assert.match(r.basis, /example setting, not a standard/i);
  await assert.rejects(s.run('ospeli_incidents_guide_set', { on: false }, 'ward-nurse'), code('forbidden'));
  await s.run('ospeli_incidents_guide_set', { on: false }, 'safety-lead');
  m = await s.run('ospeli_incidents_measures', {}, 'safety-lead');
  assert.deepEqual([m.guide.on, m.guide.suggestions.length], [false, 0]);
  assert.equal(m.kpis.find((k) => k.id === 'inc-reports').value, 3, 'the measures work the same with the guide off');
  await report(s, { type: 'security' }); // and reporting does too
  await s.run('ospeli_incidents_guide_set', { on: true }, 'safety-lead');
  // The rules themselves, on hand-built records.
  const at = (h) => new Date(Date.parse('2026-11-06T00:00:00Z') - h * 3600e3).toISOString();
  const inc = (id, h, type = 'fall', placeId = 'ward-b1', extra = {}) => ({ id, type, placeId, reportedAt: at(h), state: 'new', duplicateOf: null, ...extra });
  assert.deepEqual(ruleCluster([inc('inc-00001', 10), inc('inc-00002', 100), inc('inc-00003', 800)], '2026-11-06T00:00:00Z'), null, 'the third was over 30 days ago (800 hours)');
  assert.deepEqual(ruleCluster([inc('inc-00001', 10), inc('inc-00002', 100), inc('inc-00003', 200)], '2026-11-06T00:00:00Z')[0].refs, ['inc-00001', 'inc-00002', 'inc-00003']);
  assert.equal(ruleCluster([inc('inc-00001', 10), inc('inc-00002', 100), inc('inc-00003', 200, 'fall', 'ward-b1', { duplicateOf: 'inc-00001', state: 'duplicate' })], '2026-11-06T00:00:00Z'), null, 'a duplicate counted once');
  assert.deepEqual(ruleTriageWaiting([inc('inc-00001', 50), inc('inc-00002', 10)], '2026-11-06T00:00:00Z').refs, ['inc-00001']);
  assert.deepEqual(ruleRiskReviewDue([{ id: 'rsk-00001', reviewBy: '2026-11-05', closedAt: null }, { id: 'rsk-00002', reviewBy: '2026-11-06', closedAt: null }], '2026-11-06').refs, ['rsk-00001']);
});

test('synthetic history: incidents, near misses, a cluster, some waiting, risks and actions; it replays cleanly with no names', async () => {
  const h = generateHospital({ end: NOW });
  const mine = h.events.filter((e) => e.type.startsWith('incidents.'));
  const { all } = deriveIncidents(mine);
  assert.ok(all.length >= 25, `${all.length} reports`);
  assert.ok(all.filter((i) => i.nearMiss).length > all.filter((i) => !i.nearMiss).length, 'more near misses than incidents');
  assert.ok(all.some((i) => i.state === 'new'), 'a few waiting for triage');
  assert.ok(all.some((i) => i.state === 'duplicate'), 'a duplicate');
  assert.ok(all.every((i) => i.reportedAt <= NOW && i.occurredAt <= i.reportedAt));
  assert.ok(ruleCluster(all, NOW), 'the cluster rule fires on the example hospital');
  assert.ok(deriveRisks(mine, matrixOf(mine)).all.length >= 4, 'risks on the register');
  const actions = h.events.filter((e) => e.type === 'action.created');
  assert.ok(actions.length >= 5 && actions.every((e) => e.data.sourceKind === 'incident'), 'actions from incidents');
  for (const e of mine) assert.ok(!/\b(Mr|Mrs|Ms|Dr|Nurse)\.? [A-Z]/.test(JSON.stringify(e.data)), 'no names');
  // Through the commands, the example hospital reads back without error.
  const s = await site({ modules: true });
  const q = await s.run('ospeli_incidents_queue', { limit: 500 }, 'safety-lead');
  assert.ok(q.total > 0);
  const m = await s.run('ospeli_incidents_measures', { days: 30 }, 'safety-lead');
  for (const k of m.kpis) assert.ok(k.value === null || Number.isFinite(k.value), k.id);
  const al = await s.run('ospeli_actions_list', { sourceKind: 'incident', overdue: true }, 'safety-lead');
  assert.ok(al.total >= 1, 'at least one overdue action');
});
