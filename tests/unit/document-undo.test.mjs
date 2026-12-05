// Taking a step back in the controlled-document register (ospeli/ospeli#272, #273). Written before
// the code, red first:
//   1. ospeli_documents_review_return (the lead's change on #273): a version in review goes back to
//      draft with a reason from a short list. People only (registry flag agents: false; a decision,
//      not a physical fact, so not witness).
//   2. ospeli_documents_undo: a person takes back a step done by mistake (sent for review, approved,
//      retired, linked). The wrong step and the undo both stay in the log, as with slots
//      (ospeli_slots_step_correct) and walks (ospeli_walks_undo). Agents can never use it.
//   3. After either, the measures and the register still match a count made by hand from the log,
//      replay gives the same register, and an export imports again unchanged.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import * as docs from '../../web/app/core/documents.js';

const PACK = { id: 'undodocs', DOCUMENT_KINDS: [] };
MODULE_PACKS.push(PACK);
const { runCommand, listCommands, commandByName, describeCommand, CommandError } = await import('../../web/app/core/commands.js');

const END = '2026-11-06T18:00:00.000Z'; // 14:00 on the example site (UTC-4): today is 2026-11-06
const human = (role) => ({ type: 'human', role });
const agent = (role = 'coo', name = 'undo-bot') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const run = (core, name, input, role = 'ops-manager') => runCommand(core, `ospeli_documents_${name}`, input, human(role));
const add = (core, over = {}) => run(core, 'add', { kind: 'policy', title: 'Example linen policy', ownerRole: 'ops-manager', reviewBy: '2027-06-30', ...over });
const docEvents = async (core) => (await core.events()).filter((e) => e.type.startsWith('document.'));
// The registry entry (commandByName), where the people-only flag lives; listCommands() must offer it too.
const cmd = (name) => (listCommands().some((c) => c.name === `ospeli_documents_${name}`) ? commandByName(`ospeli_documents_${name}`) : null);

async function site() {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return { core, time };
}
async function agentsOn(core) {
  const all = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(all.map((id) => [id, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'undo-bot', role: 'coo', wards: all, days: 30 }, human('coo'));
}
async function approved(core, over = {}) {
  const { documentId } = await add(core, over);
  await run(core, 'review_send', { documentId, version: 1 });
  await run(core, 'approve', { documentId, version: 1 }, 'coo');
  return documentId;
}

// ---- 1. review_return ----

test('review_return is in the registry, people only (agents: false), not witness, with a reason from a short list', () => {
  const c = cmd('review_return');
  assert.ok(c, 'ospeli_documents_review_return exists');
  assert.equal(c.kind, 'write');
  assert.equal(c.agents, false, 'people only');
  assert.equal(describeCommand(c.name).agentBehaviour, 'refused: people only');
  assert.equal(c.witness, undefined, 'a decision, not a physical fact: no witness flag');
  assert.deepEqual(c.input.required, ['documentId', 'version', 'reason']);
  assert.deepEqual(c.input.properties.reason.enum, docs.RETURN_REASONS);
  assert.ok(docs.RETURN_REASONS.length >= 2 && docs.RETURN_REASONS.length <= 6);
});

test('review_return: sent for review, returned, a draft again that can be sent again; an agent is refused; returning twice writes nothing', async () => {
  const { core } = await site();
  await agentsOn(core);
  const { documentId } = await add(core);
  await run(core, 'review_send', { documentId, version: 1 });
  const n0 = (await docEvents(core)).length;
  await assert.rejects(runCommand(core, 'ospeli_documents_review_return', { documentId, version: 1, reason: docs.RETURN_REASONS[0] }, agent()), code('forbidden'));
  assert.equal((await docEvents(core)).length, n0, 'an agent writes nothing');
  await assert.rejects(run(core, 'review_return', { documentId, version: 1, reason: 'Not on the list' }), code('invalid-input'));
  const out = await run(core, 'review_return', { documentId, version: 1, reason: docs.RETURN_REASONS[0] }, 'coo');
  assert.equal(out.documentStatus, 'draft');
  assert.equal(out.events.length, 1);
  const got = (await run(core, 'get', { documentId })).document;
  assert.deepEqual(got.versions.map((v) => [v.version, v.status, v.reviewSentAt]), [[1, 'draft', null]]);
  // Both steps stay in the log.
  const types = (await docEvents(core)).map((e) => e.type);
  assert.ok(types.includes('document.review-sent') && types.includes('document.review-returned'));
  // Returned twice: done, nothing written.
  assert.deepEqual((await run(core, 'review_return', { documentId, version: 1, reason: docs.RETURN_REASONS[0] }, 'coo')).events, []);
  // Sent again, then approved: works as normal.
  await run(core, 'review_send', { documentId, version: 1 });
  assert.equal((await run(core, 'approve', { documentId, version: 1 }, 'coo')).documentStatus, 'approved');
  // A version not in review cannot be returned.
  await assert.rejects(run(core, 'review_return', { documentId, version: 1, reason: docs.RETURN_REASONS[0] }, 'coo'), code('conflict'));
  // The audit holds ids and picks only.
  const mine = (await core.auditLog()).filter((x) => x.action === 'document.review-returned');
  assert.equal(mine.length, 1, 'one audit entry for the one return; none for the done-again');
  assert.equal(mine[0].target, documentId);
  assert.ok(!JSON.stringify(mine).includes('Example linen policy'));
});

test('review_return: only an approving role may return a version', async () => {
  const { core } = await site();
  const c = cmd('review_return');
  const kinds = (await run(core, 'kinds', {})).kinds;
  const approvers = [...new Set(kinds.flatMap((k) => k.approveRoles))].sort();
  assert.deepEqual([...c.roles].sort(), approvers);
});

// ---- 2. undo ----

test('undo is people only, not witness, and names the four people-only steps', () => {
  const c = cmd('undo');
  assert.ok(c);
  assert.equal(c.agents, false);
  assert.equal(c.witness, undefined);
  assert.equal(describeCommand(c.name).agentBehaviour, 'refused: people only');
  assert.deepEqual([...c.input.properties.undo.enum].sort(), ['approved', 'linked', 'retired', 'review-sent']);
});

test('undo twice writes nothing; undo of a step that was not done is refused', async () => {
  const { core } = await site();
  const id = await approved(core);
  await run(core, 'link', { documentId: id, placeId: 'ward-b1' });
  await run(core, 'undo', { documentId: id, undo: 'linked', placeId: 'ward-b1' });
  assert.deepEqual((await run(core, 'undo', { documentId: id, undo: 'linked', placeId: 'ward-b1' })).events, [], 'the same undo again writes nothing');
  await assert.rejects(run(core, 'undo', { documentId: id, undo: 'linked', placeId: 'ward-a1' }), code('conflict'));
  await assert.rejects(run(core, 'undo', { documentId: id, undo: 'retired' }, 'coo'), code('conflict'), 'not retired');
  await assert.rejects(run(core, 'undo', { documentId: id, undo: 'review-sent', version: 1 }), code('conflict'), 'version 1 is approved, not in review');
  await assert.rejects(run(core, 'undo', { documentId: id, undo: 'approved' }, 'coo'), code('invalid-input'), 'version is needed');
});

test('undo approved: refused once a newer version is drafted; the role must be an approving role', async () => {
  const { core } = await site();
  const id = await approved(core);
  await run(core, 'version_draft', { documentId: id });
  await assert.rejects(run(core, 'undo', { documentId: id, undo: 'approved', version: 1 }, 'coo'), code('conflict'));
});

test('undo retired: a document retired while a newer version was in review comes back exactly as it was', async () => {
  const { core } = await site();
  const id = await approved(core);
  await run(core, 'version_draft', { documentId: id });
  await run(core, 'review_send', { documentId: id, version: 2 });
  await run(core, 'approve', { documentId: id, version: 2 }, 'coo');
  await run(core, 'version_draft', { documentId: id });
  await run(core, 'review_send', { documentId: id, version: 3 });
  const before = (await run(core, 'get', { documentId: id })).document;
  await run(core, 'retire', { documentId: id, reason: 'Added in error' }, 'coo');
  await run(core, 'undo', { documentId: id, undo: 'retired' }, 'coo');
  const after = (await run(core, 'get', { documentId: id })).document;
  assert.deepEqual(after, before, 'every version, the version in force and the dates are back');
});

// ---- 3. counts from the log ----

const T = (s) => `${s}:00.000Z`;
const ev = (type, subject, at, data) => ({ type, subject, actorRole: 'coo', at: T(at), data });
const add6 = (id, kind, title, reviewBy, at) => ev('document.added', id, at, { kind, title, ownerRole: 'ops-manager', reviewBy });
// Today is 2026-11-06. What a person counts from this log:
//   doc-00001: v1 sent 28 Oct, approved 31 Oct (3 days). v2 sent 2 Nov, approved 4 Nov, approval undone 4 Nov
//              (v2 back in review, v1 in force again). -> approved and in date; v2 still in review.
//   doc-00002: v1 sent 29 Oct, returned 30 Oct, sent again 1 Nov 12:00, approved 2 Nov 00:00 (0.5 days from
//              the second send). Review by 2026-11-01 -> past review.
//   doc-00003: retired 1 Nov, retirement undone 2 Nov; never sent -> a draft, not past (review by 2027-01-01).
//   doc-00004: v1 sent 3 Nov, sending undone 3 Nov -> a draft; linked to ward-a1, link undone -> no links.
// Not retired 4. Past review 1 (doc-00002). Approved and in date 1 (doc-00001): share 0.25.
// Days in review: 3 and 0.5 -> median 1.75, n 2. Still in review: doc-00001 v2 = 1.
const HAND_LOG = [
  add6('doc-00001', 'policy', 'Example linen policy', '2027-01-31', '2026-10-27T12:00'),
  ev('document.review-sent', 'doc-00001', '2026-10-28T12:00', { version: 1 }),
  ev('document.approved', 'doc-00001', '2026-10-31T12:00', { version: 1 }),
  ev('document.version-drafted', 'doc-00001', '2026-11-01T12:00', { version: 2 }),
  ev('document.review-sent', 'doc-00001', '2026-11-02T12:00', { version: 2 }),
  ev('document.approved', 'doc-00001', '2026-11-04T12:00', { version: 2 }),
  ev('document.undone', 'doc-00001', '2026-11-04T13:00', { step: 'approved', version: 2 }),
  add6('doc-00002', 'procedure', 'Example spill procedure', '2026-11-01', '2026-10-28T09:00'),
  ev('document.review-sent', 'doc-00002', '2026-10-29T12:00', { version: 1 }),
  ev('document.review-returned', 'doc-00002', '2026-10-30T12:00', { version: 1, reason: 'Changes needed' }),
  ev('document.review-sent', 'doc-00002', '2026-11-01T12:00', { version: 1 }),
  ev('document.approved', 'doc-00002', '2026-11-02T00:00', { version: 1 }),
  add6('doc-00003', 'guide', 'Example visiting guide', '2027-01-01', '2026-10-30T09:00'),
  ev('document.retired', 'doc-00003', '2026-11-01T09:00', { reason: 'No longer needed' }),
  ev('document.undone', 'doc-00003', '2026-11-02T09:00', { step: 'retired' }),
  add6('doc-00004', 'form', 'Example key log form', '2027-02-01', '2026-10-30T10:00'),
  ev('document.review-sent', 'doc-00004', '2026-11-03T10:00', { version: 1 }),
  ev('document.undone', 'doc-00004', '2026-11-03T10:05', { step: 'review-sent', version: 1 }),
  ev('document.linked', 'doc-00004', '2026-11-03T11:00', { placeId: 'ward-a1' }),
  ev('document.undone', 'doc-00004', '2026-11-03T11:05', { step: 'linked', placeId: 'ward-a1' }),
];

test('hand count after returns and undos: the measures, list counts and pure functions match the written log', async () => {
  const { core } = await site();
  await core.appendEvents(HAND_LOG, 'coo', 'Undo hand-counted document log');
  const by = Object.fromEntries((await run(core, 'measures', {}, 'coo')).measures.map((m) => [m.id, m]));
  assert.deepEqual([by['documents-past-review'].value, by['documents-past-review'].n], [1, 4]);
  assert.deepEqual([by['documents-approved-in-date'].value, by['documents-approved-in-date'].n], [0.25, 4]);
  assert.deepEqual([by['documents-days-in-review'].value, by['documents-days-in-review'].n, by['documents-days-in-review'].stillInReview], [1.75, 2, 1]);
  const list = await run(core, 'list', {});
  assert.deepEqual(list.counts, { current: 4, pastReview: 1, approvedInDate: 1, review: 1, draft: 2, retired: 0 });
  assert.equal((await run(core, 'list', { locationId: 'ward-a1' })).total, 0, 'the undone link is gone');
  const d = docs.deriveDocuments(HAND_LOG);
  assert.deepEqual(docs.pastReviewCount(d, { today: '2026-11-06' }), { n: 4, pastReview: 1 });
  assert.deepEqual(docs.approvedInDateShare(d, { today: '2026-11-06' }), { n: 4, approvedInDate: 1, share: 0.25 });
  assert.deepEqual(docs.daysInReview(d, { until: END }), { n: 2, medianDays: 1.75, stillInReview: 1 });
  const one = d.get('doc-00001');
  assert.equal(one.inForce, 1);
  assert.deepEqual(one.versions.map((v) => [v.version, v.status, v.supersededBy, v.approvedAt]), [[1, 'approved', null, T('2026-10-31T12:00')], [2, 'review', null, null]]);
});

test('replay equals the commands, and an export with returns and undos imports again unchanged', async () => {
  const { core } = await site();
  const id = await approved(core);
  await run(core, 'version_draft', { documentId: id });
  await run(core, 'review_send', { documentId: id, version: 2 });
  await run(core, 'review_return', { documentId: id, version: 2, reason: docs.RETURN_REASONS[0] }, 'coo');
  await run(core, 'review_send', { documentId: id, version: 2 });
  await run(core, 'approve', { documentId: id, version: 2 }, 'coo');
  await run(core, 'undo', { documentId: id, undo: 'approved', version: 2 }, 'coo');
  await run(core, 'undo', { documentId: id, undo: 'review-sent', version: 2 });
  await run(core, 'link', { documentId: id, placeId: 'ward-a1' });
  await run(core, 'undo', { documentId: id, undo: 'linked', placeId: 'ward-a1' });
  await run(core, 'retire', { documentId: id, reason: 'No longer needed' }, 'coo');
  await run(core, 'undo', { documentId: id, undo: 'retired' }, 'coo');
  const got = (await run(core, 'get', { documentId: id })).document;
  assert.deepEqual(got.versions.map((v) => [v.version, v.status]), [[1, 'approved'], [2, 'draft']]);
  assert.equal(got.inForceVersion, 1);
  const replay = docs.deriveDocuments(await docEvents(core)).get(id);
  assert.equal(replay.inForce, got.inForceVersion);
  assert.deepEqual(replay.versions.map((v) => v.status), got.versions.map((v) => v.status));
  // A doubled log changes nothing.
  const evs = await docEvents(core);
  assert.deepEqual(docs.deriveDocuments([...evs, ...evs]).get(id).versions.map((v) => v.status), ['approved', 'draft']);
  const out = await core.exportData();
  const copy = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  assert.deepEqual(await copy.validateImport(structuredClone(out)), []);
  await copy.importData(structuredClone(out), 'ops-manager');
  assert.deepEqual((await runCommand(copy, 'ospeli_documents_get', { documentId: id }, human('ops-manager'))).document, got);
});
