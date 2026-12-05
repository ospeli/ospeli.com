// Governance and accreditation, slice 1 (module governance, area C4): the pack, the logic, the
// commands without the screen, people-only "met", Undo of a person's own tap, actions from a gap on
// the shared action object, the three measures recounted from the log with hand-checked numbers,
// the guide and its switch, and the synthetic history. Synthetic data only; the standards are an
// invented example set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName, listCommands } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { roleById } from '../../web/app/core/model.js';
import { deriveDocuments } from '../../web/app/core/documents.js';
import { deriveActions } from '../../web/app/core/actions.js';
import * as pack from '../../web/app/modules/governance/commands.js';
import {
  STANDARDS, CHAPTERS, deriveStandards, undoFor, departmentOf, measuresFromLog, standardsMet, documentsPastReview, actionsOverdue, guideSuggestions, guideOn, UNDO_MINUTES,
} from '../../web/app/modules/governance/logic.js';
import { loadHospital } from './hospital-clock.mjs';

const END = '2026-11-20T18:00:00.000Z';
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const agent = (role) => ({ type: 'agent', agent: 'Helper', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

async function site({ modules = true } = {}) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END, modules });
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}
async function withAgent(core, role) {
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'Helper', role, wards, days: 30 }, human('coo'));
}

// ---- the pack ----
test('pack: roles, prefix, the shared objects it opts in to, and invented standards only', () => {
  assert.equal(pack.id, 'governance');
  assert.equal(pack.PREFIX, 'ospeli_governance_');
  assert.equal(pack.EVENT_PREFIX, 'governance.');
  assert.equal(roleById('document-owner').home, 'governance');
  assert.equal(roleById('quality-manager').home, 'governance');
  assert.ok(pack.DOCUMENT_KINDS.length >= 2, 'its own kinds of document');
  for (const k of pack.DOCUMENT_KINDS) assert.ok(!k.approveRoles.some((r) => k.editRoles.includes(r)), `${k.id}: the role that writes never approves`);
  assert.deepEqual(pack.ACTION_SOURCES.map((s) => s.kind), ['audit']);
  for (const c of pack.COMMANDS) assert.ok(c.name.startsWith(pack.PREFIX), c.name);
  // Invented example set: "Standard 1.1 Example" numbering, every title and chapter says Example.
  assert.equal(STANDARDS.length, 12);
  for (const s of STANDARDS) assert.match(s.title, new RegExp(`^Standard ${s.code.replace('.', '\\.')} Example: `), s.id);
  for (const c of CHAPTERS) assert.match(c.word, /^Chapter \d Example: /);
  // No accreditation body named anywhere in the set.
  assert.doesNotMatch(JSON.stringify({ STANDARDS, CHAPTERS }), /\b(JCI|Joint Commission|ISO|ACHS|CQC|Accreditation Canada|NABH)\b/);
  // Every write but the shared ones is the module's; the people-only ones are flagged.
  assert.equal(commandByName('ospeli_governance_assess').agents, false, 'status set by a person only');
  assert.equal(commandByName('ospeli_governance_undo').agents, false);
  assert.equal(commandByName('ospeli_governance_guide_set').agents, false);
  // The shared objects' commands are offered (no copies in the module).
  for (const n of ['ospeli_documents_list', 'ospeli_documents_version_draft', 'ospeli_documents_review_send', 'ospeli_documents_approve', 'ospeli_actions_create']) assert.ok(commandByName(n), n);
  assert.ok(!listCommands().some((c) => /^ospeli_governance_(action|document)/.test(c.name)), 'no module copy of a shared command');
});

// ---- logic, from a hand-built log ----
let seq = 0;
const e = (type, subject, at, data = null, role = 'quality-manager') => ({ seq: ++seq, type, subject, actorRole: role, at, data });
function handLog() {
  seq = 0;
  return [
    // Documents: doc-00001 approved, review by 2026-11-10 (past on 20 Nov); doc-00002 approved, review by 2027-05-01;
    // doc-00003 approved then retired (never counted); doc-00004 still a draft, review by 2026-11-01 (past).
    e('document.added', 'doc-00001', '2026-10-01T09:00:00.000Z', { kind: 'dept-policy', title: 'Example visiting times', ownerRole: 'document-owner', reviewBy: '2026-11-10', placeId: 'ward-a1' }, 'document-owner'),
    e('document.review-sent', 'doc-00001', '2026-10-01T09:10:00.000Z', { version: 1 }, 'document-owner'),
    e('document.approved', 'doc-00001', '2026-10-02T09:00:00.000Z', { version: 1 }),
    e('document.added', 'doc-00002', '2026-10-01T10:00:00.000Z', { kind: 'dept-procedure', title: 'Example lost property', ownerRole: 'document-owner', reviewBy: '2027-05-01', placeId: 'dept-outpatients' }, 'document-owner'),
    e('document.review-sent', 'doc-00002', '2026-10-01T10:10:00.000Z', { version: 1 }, 'document-owner'),
    e('document.approved', 'doc-00002', '2026-10-02T10:00:00.000Z', { version: 1 }),
    e('document.added', 'doc-00003', '2026-10-01T11:00:00.000Z', { kind: 'dept-policy', title: 'Example old routine', ownerRole: 'document-owner', reviewBy: '2026-10-05' }, 'document-owner'),
    e('document.retired', 'doc-00003', '2026-10-03T11:00:00.000Z', { reason: 'No longer needed' }),
    e('document.added', 'doc-00004', '2026-10-01T12:00:00.000Z', { kind: 'dept-policy', title: 'Example shared devices', ownerRole: 'document-owner', reviewBy: '2026-11-01' }, 'document-owner'),
    // Standards: 1.1 met then (later) not met; 1.2 met; 1.3 partly; 2.1 met, then that step undone; the rest not assessed.
    e('governance.assessed', 'std-0101', '2026-11-01T09:00:00.000Z', { status: 'met' }),
    e('governance.assessed', 'std-0102', '2026-11-01T09:01:00.000Z', { status: 'met' }),
    e('governance.assessed', 'std-0103', '2026-11-01T09:02:00.000Z', { status: 'partly' }),
    e('governance.assessed', 'std-0101', '2026-11-02T09:00:00.000Z', { status: 'not-met' }),
    e('governance.assessed', 'std-0201', '2026-11-02T09:05:00.000Z', { status: 'met' }), // seq 14
    e('governance.undone', 'std-0201', '2026-11-02T09:06:00.000Z', { seq: 14, undid: 'governance.assessed' }),
    e('governance.evidence-linked', 'std-0102', '2026-11-02T10:00:00.000Z', { documentId: 'doc-00001' }),
    e('governance.evidence-linked', 'std-0102', '2026-11-02T10:01:00.000Z', { documentId: 'doc-00002' }),
    e('governance.evidence-unlinked', 'std-0102', '2026-11-02T10:02:00.000Z', { documentId: 'doc-00002' }),
    e('governance.evidence-linked', 'std-0101', '2026-11-02T10:03:00.000Z', { documentId: 'doc-00002' }),
    e('governance.assessed', 'std-9999', '2026-11-02T10:04:00.000Z', { status: 'met' }), // not in the set: left out
    e('governance.assessed', 'std-0301', '2026-11-02T10:05:00.000Z', { status: 'excellent' }), // not on the scale: left out
    // Actions: two from 1.1 (one due 2026-11-15, overdue on 20 Nov; one due 2026-12-01), one from 1.3 done
    // (due 2026-11-01, not overdue: done), one from an incident (not a standard), overdue: not counted.
    e('action.created', 'act-00001', '2026-11-03T09:00:00.000Z', { title: 'Example draft the missing list', ownerRole: 'document-owner', sourceKind: 'audit', sourceId: 'std-0101', dueDate: '2026-11-15' }),
    e('action.created', 'act-00002', '2026-11-03T09:01:00.000Z', { title: 'Example name an owner role', ownerRole: 'document-owner', sourceKind: 'audit', sourceId: 'std-0101', dueDate: '2026-12-01' }),
    e('action.created', 'act-00003', '2026-10-20T09:00:00.000Z', { title: 'Example second approver', ownerRole: 'quality-manager', sourceKind: 'audit', sourceId: 'std-0103', dueDate: '2026-11-01' }),
    e('action.status', 'act-00003', '2026-10-30T09:00:00.000Z', { status: 'done' }),
    e('action.created', 'act-00004', '2026-11-03T09:02:00.000Z', { title: 'Example from an incident', ownerRole: 'ward-nurse', sourceKind: 'incident', sourceId: 'inc-00001', dueDate: '2026-11-04' }),
  ];
}
const TODAY = '2026-11-20';

test('logic: standards derived from the log (latest status, undo, links, unknowns left out)', () => {
  const stds = deriveStandards(handLog().filter((x) => x.type.startsWith('governance.')));
  assert.equal(stds.size, 12);
  assert.equal(stds.get('std-0101').status, 'not-met');
  assert.deepEqual(stds.get('std-0101').history.map((h) => h.status), ['met', 'not-met']);
  assert.equal(stds.get('std-0201').status, null, 'the undone step is not counted');
  assert.equal(stds.get('std-0301').status, null, 'a status off the scale is left out');
  assert.deepEqual(stds.get('std-0102').evidence, ['doc-00001']);
  assert.deepEqual(stds.get('std-0101').evidence, ['doc-00002']);
  assert.ok(!stds.has('std-9999'));
});

test('measures recounted from the log, hand-checked: documents past review, standards met %, actions overdue', () => {
  const m = measuresFromLog(handLog(), { today: TODAY });
  // doc-00001 (2026-11-10) and doc-00004 (2026-11-01) are past on 20 Nov; doc-00002 is in date; doc-00003 retired.
  assert.deepEqual(m['gov-documents-past-review'], { value: 2, n: 3 });
  // Met: 1.2 only. Assessed: 1.1 (not met), 1.2 (met), 1.3 (partly) = 3. 9 not assessed.
  assert.deepEqual(m['gov-standards-met'], { value: 1 / 3, met: 1, partly: 1, notMet: 1, assessed: 3, notAssessed: 9, total: 12 });
  // Open from a standard: act-00001 (overdue), act-00002 (not yet due). act-00003 done; act-00004 from an incident.
  assert.deepEqual(m['gov-actions-overdue'], { value: 1, open: 2 });
  // On 5 Nov nothing from a standard was overdue yet, and only doc-00004 (review by 1 Nov) was past review.
  const early = measuresFromLog(handLog(), { today: '2026-11-05' });
  assert.deepEqual([early['gov-documents-past-review'].value, early['gov-actions-overdue'].value], [1, 0]);
  // Before 2 Nov: 1.1 still met, 1.2 met, 1.3 partly: 2 of 3.
  assert.equal(measuresFromLog(handLog(), { today: TODAY, until: '2026-11-02T00:00:00.000Z' })['gov-standards-met'].value, 2 / 3);
  // The pieces agree with the whole.
  const L = handLog();
  assert.equal(documentsPastReview(deriveDocuments(L.filter((x) => x.type.startsWith('document.'))), TODAY).value, 2);
  assert.equal(standardsMet(deriveStandards(L)).met, 1);
  assert.equal(actionsOverdue(deriveActions(L).all, TODAY).value, 1);
  assert.equal(standardsMet(deriveStandards([])).value, null, 'nothing assessed: no figure');
});

test('logic: Undo is for the role\'s own latest step, within the time, with nothing later on the standard', () => {
  const L = handLog();
  const at = (m) => new Date(Date.parse('2026-11-02T10:03:00.000Z') + m * MIN).toISOString();
  assert.equal(undoFor(L, 'std-0101', 'quality-manager', at(1))?.seq, 19, 'the link just made');
  assert.equal(undoFor(L, 'std-0101', 'document-owner', at(1)), null, 'another role\'s tap is not yours to undo');
  assert.equal(undoFor(L, 'std-0101', 'quality-manager', at(UNDO_MINUTES + 1)), null, 'too late');
  assert.equal(undoFor(L, 'std-0201', 'quality-manager', at(1)), null, 'already undone, and nothing else there');
});

test('logic: department of a place (department, ward, bed; none for the whole site)', () => {
  const ents = new Map([['dept-medicine', { id: 'dept-medicine', type: 'department', name: 'Medicine', parentId: 'bld' }], ['bld', { id: 'bld', type: 'building' }],
    ['ward-a1', { id: 'ward-a1', type: 'ward', parentId: 'dept-medicine' }], ['bed-1', { id: 'bed-1', type: 'bed', parentId: 'ward-a1' }]]);
  assert.equal(departmentOf('dept-medicine', ents).id, 'dept-medicine');
  assert.equal(departmentOf('ward-a1', ents).id, 'dept-medicine');
  assert.equal(departmentOf('bed-1', ents).id, 'dept-medicine');
  assert.equal(departmentOf('bld', ents), null);
  assert.equal(departmentOf(null, ents), null);
});

test('guide: three fixed rules, bounded, each with its basis', () => {
  const L = handLog();
  const g = guideSuggestions({ stds: deriveStandards(L), docs: deriveDocuments(L.filter((x) => x.type.startsWith('document.'))), actions: deriveActions(L).all, today: TODAY });
  // No evidence: 10 standards (all but 1.1 and 1.2); listed 5, counted 10.
  assert.equal(g.counts['gap-no-evidence'], 10);
  assert.equal(g.suggestions.filter((s) => s.rule === 'gap-no-evidence').length, 5);
  // Partly or not met with no open action: 1.3 (its one action is done). 1.1 has open actions.
  assert.deepEqual(g.suggestions.filter((s) => s.rule === 'gap-no-action').map((s) => s.standardId), ['std-0103']);
  // Past review with no new version started: doc-00001 (doc-00004 is still a draft: its review is under way).
  assert.deepEqual(g.suggestions.filter((s) => s.rule === 'past-review-no-draft').map((s) => s.documentId), ['doc-00001']);
  for (const s of g.suggestions) assert.equal(s.basis, 'example setting, not a standard');
});

// ---- commands on the example hospital ----
test('the register, by department: owner role, review date, past review and in review; schema-valid', async () => {
  const { run } = await site();
  const r = await run('ospeli_governance_register', {}, 'document-owner');
  out('ospeli_governance_register', r);
  assert.ok(r.departments.length >= 3, 'documents in several departments');
  const docs = r.departments.flatMap((d) => d.documents);
  assert.ok(docs.length >= 10);
  assert.ok(docs.some((d) => d.pastReview), 'some past review');
  assert.ok(docs.some((d) => d.status === 'review'), 'some in review');
  for (const d of docs) { assert.ok(d.ownerRoleName); assert.ok(d.reviewBy); }
  for (const g of r.departments) assert.equal(g.counts.documents, g.documents.length);
  // Past review first inside each department.
  for (const g of r.departments) { const i = g.documents.findIndex((d) => !d.pastReview); assert.ok(i === -1 || g.documents.slice(i).every((d) => !d.pastReview)); }
  // One department; past review only; mine.
  const dept = r.departments.find((g) => g.departmentId)?.departmentId;
  const one = await run('ospeli_governance_register', { departmentId: dept }, 'ward-nurse');
  assert.deepEqual(one.departments.map((g) => g.departmentId), [dept]);
  const past = await run('ospeli_governance_register', { show: 'past-review' }, 'ward-nurse');
  assert.ok(past.departments.flatMap((g) => g.documents).every((d) => d.pastReview));
  const mine = await run('ospeli_governance_register', { show: 'mine' }, 'document-owner');
  assert.ok(mine.departments.flatMap((g) => g.documents).every((d) => d.ownerRole === 'document-owner'));
  await assert.rejects(run('ospeli_governance_register', { departmentId: 'dept-nowhere' }, 'ward-nurse'), code('not-found'));
  await assert.rejects(run('ospeli_governance_register', { colour: 'red' }, 'ward-nurse'), code('invalid-input'));
});

test('assess: people only; quality manager only; the same status twice writes once; the checklist and the measure change', async () => {
  const { core, run } = await site();
  const before = await run('ospeli_governance_measures', {}, 'quality-manager');
  out('ospeli_governance_measures', before);
  const s = (await run('ospeli_governance_standards', {}, 'quality-manager')).standards.find((x) => x.status === null);
  assert.ok(s, 'a standard not assessed yet');
  const r = await run('ospeli_governance_assess', { standardId: s.id, status: 'met' }, 'quality-manager');
  out('ospeli_governance_assess', r);
  assert.equal(r.events.length, 1);
  const again = await run('ospeli_governance_assess', { standardId: s.id, status: 'met' }, 'quality-manager');
  assert.deepEqual(again.events, [], 'a double tap writes nothing');
  const after = await run('ospeli_governance_measures', {}, 'quality-manager');
  const met = (m) => m.measures.find((x) => x.id === 'gov-standards-met');
  assert.equal(met(after).met, met(before).met + 1);
  assert.equal(met(after).assessed, met(before).assessed + 1);
  // Refusals: another role, a made-up standard, a status off the scale, an unknown field.
  await assert.rejects(run('ospeli_governance_assess', { standardId: s.id, status: 'met' }, 'document-owner'), code('forbidden'));
  await assert.rejects(run('ospeli_governance_assess', { standardId: 'std-9999', status: 'met' }, 'quality-manager'), code('invalid-input'), 'not in the set');
  await assert.rejects(run('ospeli_governance_assess', { standardId: s.id, status: 'excellent' }, 'quality-manager'), code('invalid-input'));
  await assert.rejects(run('ospeli_governance_assess', { standardId: s.id, status: 'met', note: 'x' }, 'quality-manager'), code('invalid-input'));
  // An agent: refused, nothing queued (people only), even for the quality manager's own agent.
  await withAgent(core, 'quality-manager');
  const n = (await core.events({ type: ['governance.assessed'] })).length;
  await assert.rejects(runCommand(core, 'ospeli_governance_assess', { standardId: s.id, status: 'not-met' }, agent('quality-manager')), code('forbidden'));
  assert.equal((await core.events({ type: ['governance.assessed'] })).length, n);
  assert.equal((await core.proposals()).filter((p) => p.command === 'ospeli_governance_assess').length, 0);
});

test('evidence: link and unlink a document; an agent\'s link waits for a person', async () => {
  const { core, run } = await site();
  const reg = await run('ospeli_governance_register', {}, 'quality-manager');
  const doc = reg.departments.flatMap((g) => g.documents).find((d) => d.status === 'approved');
  const s = (await run('ospeli_governance_standards', { gapsOnly: true }, 'quality-manager')).standards[0];
  assert.equal(s.evidence.length, 0);
  await run('ospeli_governance_evidence_link', { standardId: s.id, documentId: doc.id, linked: true }, 'quality-manager');
  let got = (await run('ospeli_governance_standards', { standardId: s.id }, 'ward-nurse')).standards[0];
  out('ospeli_governance_standards', await run('ospeli_governance_standards', { standardId: s.id }, 'ward-nurse'));
  assert.deepEqual(got.evidence.map((x) => x.documentId), [doc.id]);
  assert.equal(got.evidence[0].title, doc.title);
  assert.deepEqual((await run('ospeli_governance_evidence_link', { standardId: s.id, documentId: doc.id, linked: true }, 'quality-manager')).events, [], 'linked already');
  await run('ospeli_governance_evidence_link', { standardId: s.id, documentId: doc.id, linked: false }, 'document-owner');
  got = (await run('ospeli_governance_standards', { standardId: s.id }, 'ward-nurse')).standards[0];
  assert.equal(got.evidence.length, 0);
  await assert.rejects(run('ospeli_governance_evidence_link', { standardId: s.id, documentId: 'doc-99999', linked: true }, 'quality-manager'), code('not-found'));
  await assert.rejects(run('ospeli_governance_evidence_link', { standardId: s.id, documentId: doc.id, linked: true }, 'ward-nurse'), code('forbidden'));
  // An agent proposes; nothing changes until a person accepts.
  await withAgent(core, 'quality-manager');
  const p = await runCommand(core, 'ospeli_governance_evidence_link', { standardId: s.id, documentId: doc.id, linked: true }, agent('quality-manager'));
  assert.equal(p.status, 'proposed');
  assert.equal((await run('ospeli_governance_standards', { standardId: s.id }, 'ward-nurse')).standards[0].evidence.length, 0);
  await runCommand(core, 'ospeli_proposals_accept', { id: p.proposal.id }, human('quality-manager'));
  assert.equal((await run('ospeli_governance_standards', { standardId: s.id }, 'ward-nurse')).standards[0].evidence.length, 1);
});

test('Undo: a person\'s own tap, within the time; never another role\'s, never late, never an agent', async () => {
  const { core, run, advance } = await site();
  const s = (await run('ospeli_governance_standards', {}, 'quality-manager')).standards.find((x) => x.status === null);
  await run('ospeli_governance_assess', { standardId: s.id, status: 'partly' }, 'quality-manager');
  const read = async (role) => (await run('ospeli_governance_standards', { standardId: s.id }, role)).standards[0];
  const u = (await read('quality-manager')).undo;
  assert.ok(u?.seq, 'Undo offered to the role that tapped');
  assert.equal((await read('document-owner')).undo, null, 'not offered to another role');
  await assert.rejects(run('ospeli_governance_undo', { seq: u.seq }, 'document-owner'), code('forbidden'));
  await withAgent(core, 'quality-manager');
  await assert.rejects(runCommand(core, 'ospeli_governance_undo', { seq: u.seq }, agent('quality-manager')), code('forbidden'));
  const r = await run('ospeli_governance_undo', { seq: u.seq }, 'quality-manager');
  out('ospeli_governance_undo', r);
  assert.equal((await read('quality-manager')).status, null, 'back to not assessed');
  await assert.rejects(run('ospeli_governance_undo', { seq: u.seq }, 'quality-manager'), code('conflict'), 'already undone');
  // Too late: past the time, Undo is refused and not offered.
  await run('ospeli_governance_assess', { standardId: s.id, status: 'met' }, 'quality-manager');
  const u2 = (await read('quality-manager')).undo;
  advance(UNDO_MINUTES + 1);
  assert.equal((await read('quality-manager')).undo, null);
  await assert.rejects(run('ospeli_governance_undo', { seq: u2.seq }, 'quality-manager'), code('conflict'));
  // Something later on the same standard: the earlier step cannot be undone.
  await run('ospeli_governance_assess', { standardId: s.id, status: 'partly' }, 'quality-manager');
  const doc = (await run('ospeli_governance_register', {}, 'quality-manager')).departments.flatMap((g) => g.documents)[0];
  const u3 = (await read('quality-manager')).undo;
  await run('ospeli_governance_evidence_link', { standardId: s.id, documentId: doc.id, linked: true }, 'quality-manager');
  await assert.rejects(run('ospeli_governance_undo', { seq: u3.seq }, 'quality-manager'), code('conflict'));
  await assert.rejects(run('ospeli_governance_undo', { seq: 1 }, 'quality-manager'), code('not-found'), 'not a step of this page');
});

test('actions from a gap: the shared action command, shown on the standard; overdue counted', async () => {
  const { run } = await site();
  const s = (await run('ospeli_governance_standards', {}, 'quality-manager')).standards.find((x) => !x.actions.length);
  const before = (await run('ospeli_governance_measures', {}, 'quality-manager')).measures.find((m) => m.id === 'gov-actions-overdue');
  const a = await run('ospeli_actions_create', { title: 'Example write the missing routine', ownerRole: 'document-owner', source: { kind: 'audit', id: s.id }, dueDate: '2026-11-25' }, 'quality-manager');
  const got = (await run('ospeli_governance_standards', { standardId: s.id }, 'quality-manager')).standards[0];
  assert.deepEqual(got.actions.map((x) => x.id), [a.actionId]);
  assert.equal(got.actions[0].ownerRoleName, 'Document owner');
  const after = (await run('ospeli_governance_measures', {}, 'quality-manager')).measures.find((m) => m.id === 'gov-actions-overdue');
  assert.equal(after.open, before.open + 1);
  assert.equal(after.value, before.value, 'not overdue yet');
  // A name in the title is refused by the shared object; nothing raised.
  await assert.rejects(run('ospeli_actions_create', { title: 'Call Dr Example on 555 0100', ownerRole: 'document-owner', source: { kind: 'audit', id: s.id } }, 'quality-manager'), code('invalid-input'));
});

test('the document owner\'s review with the shared document commands; the quality manager approves; past review falls', async () => {
  const { run } = await site();
  const past = (await run('ospeli_governance_register', { show: 'mine' }, 'document-owner')).departments.flatMap((g) => g.documents).find((d) => d.pastReview && d.status === 'approved');
  assert.ok(past, 'a document of mine past review');
  const m0 = (await run('ospeli_governance_measures', {}, 'document-owner')).measures.find((m) => m.id === 'gov-documents-past-review').value;
  const v = await run('ospeli_documents_version_draft', { documentId: past.id, expectedVersion: past.version }, 'document-owner');
  await run('ospeli_documents_review_date_set', { documentId: past.id, reviewBy: '2027-11-20' }, 'document-owner');
  await run('ospeli_documents_review_send', { documentId: past.id, version: v.version }, 'document-owner');
  await assert.rejects(run('ospeli_documents_approve', { documentId: past.id, version: v.version }, 'document-owner'), code('forbidden'), 'the writer never approves');
  await run('ospeli_documents_approve', { documentId: past.id, version: v.version }, 'quality-manager');
  const m1 = (await run('ospeli_governance_measures', {}, 'document-owner')).measures.find((m) => m.id === 'gov-documents-past-review').value;
  assert.equal(m1, m0 - 1);
});

test('measures command equals the recount from the raw log', async () => {
  const { core, run } = await site();
  const m = await run('ospeli_governance_measures', {}, 'ward-nurse');
  const all = await core.events();
  const re = measuresFromLog(all, { today: m.today });
  for (const k of m.measures) {
    const want = re[k.id];
    assert.equal(k.value, want.value, k.id);
    assert.ok(k.definition && k.source, `${k.id}: defined and sourced`);
  }
});

test('guide: suggestions wait for a person; switched off, none, and everything else works the same', async () => {
  const { core, run } = await site();
  let m = await run('ospeli_governance_measures', {}, 'quality-manager');
  assert.equal(m.guide.on, true);
  assert.ok(m.guide.suggestions.length > 0);
  await assert.rejects(run('ospeli_governance_guide_set', { on: false }, 'document-owner'), code('forbidden'));
  await run('ospeli_governance_guide_set', { on: false }, 'quality-manager');
  m = await run('ospeli_governance_measures', {}, 'quality-manager');
  assert.equal(m.guide.on, false);
  assert.deepEqual(m.guide.suggestions, []);
  assert.equal(guideOn(await core.events({ type: ['governance.guide-set'] })), false);
  const s = (await run('ospeli_governance_standards', {}, 'quality-manager')).standards[0];
  await run('ospeli_governance_assess', { standardId: s.id, status: 'not-met' }, 'quality-manager');
  await assert.rejects(run('ospeli_governance_guide_set', { on: false }, 'quality-manager'), code('conflict'), 'already off');
});

test('synthetic history: replays cleanly, inside the window, own kinds only; an older device with none shows an honest empty state', async () => {
  const h = generateHospital({ end: END });
  const mine = h.events.filter((x) => x.type.startsWith('governance.') || x.type.startsWith('document.') || x.type.startsWith('action.'));
  assert.ok(mine.length > 30);
  const kinds = new Set(h.events.filter((x) => x.type === 'document.added').map((x) => x.data.kind));
  assert.deepEqual([...kinds].sort(), ['dept-policy', 'dept-procedure']);
  for (const x of h.events.filter((y) => y.type === 'action.created')) assert.match(x.data.sourceId, /^std-\d{4}$/);
  const docs = deriveDocuments(h.events.filter((x) => x.type.startsWith('document.')));
  assert.equal(docs.size, h.events.filter((x) => x.type === 'document.added').length, 'every document replays');
  for (const d of docs.values()) assert.ok(d.versions.every((v) => v.status !== 'draft' || v.version === d.versions.length));
  const m = measuresFromLog(h.events, { today: END.slice(0, 10) });
  assert.ok(m['gov-documents-past-review'].value >= 2 && m['gov-documents-past-review'].value < m['gov-documents-past-review'].n);
  assert.ok(m['gov-standards-met'].notAssessed >= 1 && m['gov-standards-met'].met >= 1);
  assert.ok(m['gov-actions-overdue'].value >= 1);
  // No person's name, phone or email in any typed text of the seed.
  for (const x of mine) assert.doesNotMatch(JSON.stringify(x.data || {}), /\b(Dr|Mr|Mrs|Ms)\.? [A-Z]|@|\d{3}[ -]\d{4}/);
  // Without module history: empty, honestly.
  const { run } = await site({ modules: false });
  const r = await run('ospeli_governance_register', {}, 'document-owner');
  assert.deepEqual(r.departments, []);
  const s = await run('ospeli_governance_measures', {}, 'document-owner');
  assert.equal(s.measures.find((k) => k.id === 'gov-standards-met').value, null);
});
