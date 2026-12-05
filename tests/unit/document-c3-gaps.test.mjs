// Lane C tests for the shared controlled document (ospeli/ospeli#272), written after reading
// core-documents, document-adversarial and document-witness-227. Only what those leave out:
//   1. an offline reload (the app opened again on the same storage) keeps every document, its
//      state, a waiting agent proposal and the next id;
//   2. Undo of each people-only command (send for review, approve, retire, link). No document
//      command takes any of them back today, so these tests are RED on purpose and named for it;
//   3. every count the register exposes (list counts, total, omitted, the three measures with their
//      n and stillInReview) checked against numbers counted BY HAND from a small written log.
// No screen shows documents yet (no module declares DOCUMENT_KINDS and no page reads
// ospeli_documents_*), so there is no persona check at 360x640 or 390x844 in this file.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import * as docs from '../../web/app/core/documents.js';

const PACK = { id: 'c3docs', DOCUMENT_KINDS: [] };
MODULE_PACKS.push(PACK);
const { runCommand, listCommands, commandByName, CommandError } = await import('../../web/app/core/commands.js');

const END = '2026-11-06T18:00:00.000Z'; // Friday 14:00 on the example site (UTC-4): today is 2026-11-06
const human = (role) => ({ type: 'human', role });
const agent = (role = 'coo', name = 'c3-bot') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const run = (core, name, input, role = 'ops-manager') => runCommand(core, `ospeli_documents_${name}`, input, human(role));
const add = (core, over = {}) => run(core, 'add', { kind: 'policy', title: 'Example linen policy', ownerRole: 'ops-manager', reviewBy: '2027-06-30', ...over });
const docEvents = async (core) => (await core.events()).filter((e) => e.type.startsWith('document.'));
async function approved(core, over = {}) {
  const { documentId } = await add(core, over);
  await run(core, 'review_send', { documentId, version: 1 });
  await run(core, 'approve', { documentId, version: 1 }, 'coo');
  return documentId;
}
async function site(adapter = new MemoryAdapter()) {
  const time = { now: END };
  const core = await Core.open({ adapter, clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return { core, time, adapter };
}
async function agentsOn(core, wards, role = 'coo', name = 'c3-bot') {
  const all = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(all.map((id) => [id, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name, role, wards: wards ?? all, days: 30 }, human('coo'));
}

// ---- 1. offline reload ----

test('offline reload: every document, its versions and state, the measures, a waiting proposal and the next id survive opening the app again', async () => {
  const { core, time, adapter } = await site();
  await agentsOn(core);
  const draft = (await add(core, { title: 'Example draft form', kind: 'form' })).documentId;
  const review = (await add(core, { title: 'Example checklist in review', kind: 'checklist', placeId: 'ward-a1' })).documentId;
  await run(core, 'review_send', { documentId: review, version: 1 });
  const two = await approved(core, { title: 'Example sharps procedure', kind: 'procedure', reference: 'SHP-004' });
  await run(core, 'version_draft', { documentId: two, summary: 'Example second version' });
  await run(core, 'link', { documentId: two, moduleId: 'c3docs' });
  await run(core, 'link', { documentId: two, placeId: 'ward-b1' });
  await run(core, 'review_date_set', { documentId: two, reviewBy: '2027-02-28' });
  const gone = await approved(core, { title: 'Example retired guide', kind: 'guide' });
  await run(core, 'retire', { documentId: gone, reason: 'Merged into another document' }, 'coo');
  const p = await runCommand(core, 'ospeli_documents_review_date_set', { documentId: draft, reviewBy: '2027-04-30' }, agent());
  assert.equal(p.status, 'proposed');

  const read = async (c) => ({
    all: await run(c, 'list', { status: 'all', limit: 500 }),
    gets: await Promise.all([draft, review, two, gone].map((id) => run(c, 'get', { documentId: id }))),
    measures: await run(c, 'measures', {}, 'coo'),
    pending: (await runCommand(c, 'ospeli_proposals_list', { status: 'pending' }, human('coo'))).proposals.map((x) => x.id),
  });
  const before = await read(core);
  const eventsBefore = await docEvents(core);

  // The tab closes with no network; the app opens again on the same storage.
  const again = await Core.open({ adapter, clock: () => new Date(time.now) });
  const after = await read(again);
  assert.deepEqual(after, before, 'the register, every version, the counts and the measures read the same after the reload');
  assert.deepEqual(await docEvents(again), eventsBefore, 'not one document event lost, doubled or reordered');
  assert.deepEqual(after.gets.map((g) => [g.document.status, g.document.inForceVersion, g.document.version]),
    [['draft', null, 1], ['review', null, 1], ['draft', 1, 2], ['retired', null, 1]]);
  assert.deepEqual(after.gets[2].document.links, [{ moduleId: 'c3docs' }, { placeId: 'ward-b1' }]);
  assert.equal(after.gets[3].document.retireReason, 'Merged into another document');
  assert.deepEqual(await again.verifyAudit(), { ok: true }, 'the audit chain still holds after the reload');

  // After the reload: a double tap still writes once, the waiting proposal is accepted once, and no id is reused.
  const n = (await docEvents(again)).length;
  assert.deepEqual((await run(again, 'review_send', { documentId: review, version: 1 })).events, [], 'the same send again writes nothing');
  assert.deepEqual(after.pending, [p.proposal.id]);
  assert.equal((await runCommand(again, 'ospeli_proposals_accept', { id: p.proposal.id }, human('coo'))).status, 'accepted');
  assert.equal((await docEvents(again)).length, n + 1);
  assert.equal((await run(again, 'get', { documentId: draft })).document.reviewBy, '2027-04-30');
  await assert.rejects(runCommand(again, 'ospeli_proposals_accept', { id: p.proposal.id }, human('coo')), (e) => e instanceof CommandError, 'an accepted proposal cannot run twice');
  assert.equal((await add(again, { title: 'Example new policy after reload' })).documentId, 'doc-00005');
});

test('offline reload in the middle: a write made, the app closed, the same write sent again after reopening answers done and writes nothing', async () => {
  const { core, time, adapter } = await site();
  const id = (await add(core)).documentId;
  await run(core, 'review_send', { documentId: id, version: 1 });
  await run(core, 'approve', { documentId: id, version: 1 }, 'coo');
  await run(core, 'link', { documentId: id, placeId: 'ward-a1' });
  const n = (await docEvents(core)).length;
  const again = await Core.open({ adapter, clock: () => new Date(time.now) });
  // A resend after a lost answer: the person did not see "done" before the tab closed.
  assert.deepEqual((await run(again, 'approve', { documentId: id, version: 1 }, 'coo')).events, []);
  assert.deepEqual((await run(again, 'link', { documentId: id, placeId: 'ward-a1' })).events, []);
  assert.deepEqual((await run(again, 'review_date_set', { documentId: id, reviewBy: '2027-06-30' })).events, []);
  assert.equal((await docEvents(again)).length, n);
  assert.equal((await run(again, 'get', { documentId: id })).document.inForceVersion, 1);
});

// ---- 2. undo of each people-only command (RED: no document command takes any of them back) ----
//
// A person taps the wrong document, the wrong version or the wrong place. Elsewhere in Ospeli a
// mistaken step can be taken back by a person, with the wrong step and the undo both kept in the
// log (slots: ospeli_slots_step_correct with { undo }; walks: ospeli_walks_undo). The register has
// no such command, so each mistake below is permanent. These tests look for any people-only
// ospeli_documents_* write whose input takes `undo` naming the step; the lead may choose another
// shape, and then only undoFor() needs changing.
// listCommands() gives the published description (agentsMayCall, not the registry's `agents` flag),
// so the command found there is read back from the registry itself (commandByName) for the checks.
function undoFor(step) {
  const c = listCommands().find((x) => x.name.startsWith('ospeli_documents_') && x.kind === 'write' && x.input?.properties?.undo?.enum?.includes(step));
  return c ? commandByName(c.name) : null;
}
async function undo(core, step, input, role) {
  const c = undoFor(step);
  assert.ok(c, `no document command takes back "${step}": a person who did it by mistake cannot put it right (#272)`);
  assert.equal(c.agents, false, `undoing "${step}" is for people only`);
  const fields = Object.keys(c.input.properties);
  const sent = Object.fromEntries(Object.entries({ ...input, undo: step }).filter(([k]) => fields.includes(k)));
  // An agent is refused and nothing is written.
  const n = (await docEvents(core)).length;
  await assert.rejects(runCommand(core, c.name, sent, agent('coo')), (e) => e instanceof CommandError);
  assert.equal((await docEvents(core)).length, n);
  return runCommand(core, c.name, sent, human(role));
}

test('RED undo-review-sent: a draft sent for review by mistake can go back to draft', async () => {
  const { core } = await site();
  await agentsOn(core);
  const id = await approved(core);
  await run(core, 'version_draft', { documentId: id, summary: 'Example half-written change' });
  await run(core, 'review_send', { documentId: id, version: 2 });
  // Why it matters: while v2 waits in review nothing else can move. It can only be approved.
  await assert.rejects(run(core, 'version_draft', { documentId: id }), code('conflict'));
  const sent = (await docEvents(core)).length;
  await undo(core, 'review-sent', { documentId: id, version: 2 }, 'ops-manager');
  const got = (await run(core, 'get', { documentId: id })).document;
  assert.deepEqual(got.versions.map((v) => [v.version, v.status]), [[1, 'approved'], [2, 'draft']]);
  assert.equal(got.inForceVersion, 1);
  assert.ok((await docEvents(core)).length > sent, 'the wrong step stays in the log; the undo is a new event');
  assert.ok((await docEvents(core)).some((e) => e.type === 'document.review-sent' && e.data.version === 2));
});

test('RED undo-approved: a version approved by mistake can be taken back, and the version before is in force again', async () => {
  const { core } = await site();
  await agentsOn(core);
  const id = await approved(core);
  await run(core, 'version_draft', { documentId: id, summary: 'Example change not yet agreed' });
  await run(core, 'review_send', { documentId: id, version: 2 });
  const ap = await run(core, 'approve', { documentId: id, version: 2 }, 'coo');
  assert.equal(ap.superseded, 1, 'the slip retired version 1');
  await undo(core, 'approved', { documentId: id, version: 2 }, 'coo');
  const got = (await run(core, 'get', { documentId: id })).document;
  assert.equal(got.inForceVersion, 1, 'version 1 is in force again');
  assert.deepEqual(got.versions.map((v) => [v.version, v.status, v.supersededBy]), [[1, 'approved', null], [2, 'review', null]]);
  // Replay agrees with the answer.
  const d = docs.deriveDocuments(await docEvents(core)).get(id);
  assert.equal(d.inForce, 1);
});

test('RED undo-retired: a document retired by mistake can be brought back with its history and the version in force', async () => {
  const { core } = await site();
  await agentsOn(core);
  const id = await approved(core, { reference: 'LIN-007' });
  await run(core, 'retire', { documentId: id, reason: 'No longer needed' }, 'coo');
  // Why it matters: today the only way back is a new document with a new id and no history.
  await assert.rejects(run(core, 'version_draft', { documentId: id }), code('conflict'));
  await undo(core, 'retired', { documentId: id }, 'coo');
  const got = (await run(core, 'get', { documentId: id })).document;
  assert.equal(got.status, 'approved');
  assert.equal(got.inForceVersion, 1);
  assert.equal(got.retiredAt, null);
  assert.equal((await run(core, 'version_draft', { documentId: id })).version, 2, 'drafting works again');
});

test('RED undo-linked: a link to the wrong place or module can be removed', async () => {
  const { core } = await site();
  await agentsOn(core);
  const id = await approved(core);
  await run(core, 'link', { documentId: id, placeId: 'ward-b1' });
  await run(core, 'link', { documentId: id, moduleId: 'c3docs' });
  // Why it matters: a wrong place makes the document show up for that ward, and links are capped at 12.
  assert.equal((await run(core, 'list', { locationId: 'ward-b1' })).total, 1);
  await undo(core, 'linked', { documentId: id, placeId: 'ward-b1' }, 'ops-manager');
  const got = (await run(core, 'get', { documentId: id })).document;
  assert.deepEqual(got.links, [{ moduleId: 'c3docs' }]);
  assert.equal((await run(core, 'list', { locationId: 'ward-b1' })).total, 0);
});

// ---- 3. every count, counted by hand from a small written log ----
//
// Today on the site is 2026-11-06 (UTC-4). The log, and what a person counts from it:
//   doc-00001 policy, ward-a1, review by 2027-01-31: v1 sent 28 Oct 12:00, approved 31 Oct 12:00 (3 days);
//             v2 drafted, sent 3 Nov 12:00, approved 5 Nov 12:00 (2 days), v1 superseded.  -> approved, in date
//   doc-00002 procedure, review by 2026-11-01: v1 sent 29 Oct 12:00, approved 30 Oct 00:00 (0.5 days). -> approved, PAST review
//   doc-00003 checklist, review by 2026-11-06 (due today, not past): v1 sent, still in review.          -> review
//   doc-00004 form, review by 2026-11-03, then re-dated to 2026-12-15; linked to ward-a1; never sent.   -> draft, not past
//   doc-00005 guide, review by 2026-10-01: v1 sent 2 Oct 00:00, approved 3 Oct 00:00 (1 day), retired.  -> retired
//   doc-00006 policy, review by 2027-03-01: v1 sent, then retired while in review.                       -> retired
// Not retired: 1, 2, 3, 4 = 4.  Retired: 5, 6 = 2.  Past review: 2 = 1.  Approved and in date: 1 = 1 (share 1/4).
// In review: 3 = 1.  Draft: 4 = 1.  Days in review: 3, 2, 0.5, 1 -> sorted 0.5, 1, 2, 3 -> median 1.5, n 4.
// Still in review: 3 only (6 was retired) = 1.  Approved since 1 Nov: doc-00001 v2 only -> n 1, median 2.
const T = (s) => `${s}:00.000Z`;
const ev = (type, subject, at, data) => ({ type, subject, actorRole: 'coo', at: T(at), data });
const add6 = (id, kind, title, reviewBy, at, more = {}) => ev('document.added', id, at, { kind, title, ownerRole: 'ops-manager', reviewBy, ...more });
const HAND_LOG = [
  add6('doc-00001', 'policy', 'Example linen policy', '2027-01-31', '2026-10-27T12:00', { placeId: 'ward-a1' }),
  ev('document.review-sent', 'doc-00001', '2026-10-28T12:00', { version: 1 }),
  ev('document.approved', 'doc-00001', '2026-10-31T12:00', { version: 1 }),
  add6('doc-00002', 'procedure', 'Example spill procedure', '2026-11-01', '2026-10-28T09:00'),
  ev('document.review-sent', 'doc-00002', '2026-10-29T12:00', { version: 1 }),
  ev('document.approved', 'doc-00002', '2026-10-30T00:00', { version: 1 }),
  add6('doc-00003', 'checklist', 'Example handover checklist', '2026-11-06', '2026-10-30T09:00'),
  ev('document.review-sent', 'doc-00003', '2026-11-01T12:00', { version: 1 }),
  add6('doc-00004', 'form', 'Example key log form', '2026-11-03', '2026-10-30T10:00'),
  ev('document.review-date-set', 'doc-00004', '2026-11-02T10:00', { reviewBy: '2026-12-15' }),
  ev('document.linked', 'doc-00004', '2026-11-02T11:00', { placeId: 'ward-a1' }),
  add6('doc-00005', 'guide', 'Example visiting guide', '2026-10-01', '2026-10-01T09:00'),
  ev('document.review-sent', 'doc-00005', '2026-10-02T00:00', { version: 1 }),
  ev('document.approved', 'doc-00005', '2026-10-03T00:00', { version: 1 }),
  ev('document.retired', 'doc-00005', '2026-10-20T09:00', { reason: 'No longer needed' }),
  add6('doc-00006', 'policy', 'Example parking policy', '2027-03-01', '2026-10-21T09:00'),
  ev('document.review-sent', 'doc-00006', '2026-10-22T09:00', { version: 1 }),
  ev('document.retired', 'doc-00006', '2026-10-23T09:00', { reason: 'Added in error' }),
  ev('document.version-drafted', 'doc-00001', '2026-11-02T12:00', { version: 2 }),
  ev('document.review-sent', 'doc-00001', '2026-11-03T12:00', { version: 2 }),
  ev('document.superseded', 'doc-00001', '2026-11-05T12:00', { version: 1, by: 2 }),
  ev('document.approved', 'doc-00001', '2026-11-05T12:00', { version: 2 }),
];

async function handSite() {
  const s = await site();
  await s.core.appendEvents(HAND_LOG, 'coo', 'C3 hand-counted document log');
  return s;
}

test('hand count: the register list counts and totals match what a person counts from the written log', async () => {
  const { core } = await handSite();
  const cur = await run(core, 'list', {});
  assert.deepEqual(cur.counts, { current: 4, pastReview: 1, approvedInDate: 1, review: 1, draft: 1, retired: 2 });
  assert.equal(cur.total, 4);
  assert.equal(cur.documents[0].id, 'doc-00002', 'past review first');
  assert.deepEqual(cur.documents.map((d) => d.id), ['doc-00002', 'doc-00003', 'doc-00004', 'doc-00001'], 'then the soonest review date');
  assert.equal((await run(core, 'list', { status: 'all' })).total, 6);
  assert.equal((await run(core, 'list', { status: 'retired' })).total, 2);
  assert.equal((await run(core, 'list', { status: 'approved' })).total, 2);
  assert.equal((await run(core, 'list', { status: 'review' })).total, 1);
  assert.equal((await run(core, 'list', { status: 'draft' })).total, 1);
  assert.equal((await run(core, 'list', { pastReview: true })).total, 1);
  assert.equal((await run(core, 'list', { pastReview: false })).total, 3);
  // A place filter: doc-00001 is placed on ward-a1, doc-00004 is linked to it.
  const a1 = await run(core, 'list', { locationId: 'ward-a1' });
  assert.equal(a1.total, 2);
  assert.deepEqual(a1.counts, { current: 2, pastReview: 0, approvedInDate: 1, review: 0, draft: 1, retired: 0 });
  const pol = await run(core, 'list', { kind: 'policy', status: 'all' });
  assert.deepEqual(pol.counts, { current: 1, pastReview: 0, approvedInDate: 1, review: 0, draft: 0, retired: 1 });
  // Per document: versions and the version in force.
  const one = (await run(core, 'get', { documentId: 'doc-00001' })).document;
  assert.deepEqual(one.versions.map((v) => [v.version, v.status, v.supersededBy]), [[1, 'retired', 2], [2, 'approved', null]]);
  assert.equal(one.inForceVersion, 2);
  assert.deepEqual(one.links, []);
});

test('hand count: the three measures, their n and still-in-review match the written log; so do the pure functions', async () => {
  const { core } = await handSite();
  const out = await run(core, 'measures', {}, 'coo');
  assert.equal(out.today, '2026-11-06');
  const by = Object.fromEntries(out.measures.map((m) => [m.id, m]));
  assert.equal(by['documents-past-review'].value, 1); assert.equal(by['documents-past-review'].n, 4);
  assert.equal(by['documents-approved-in-date'].value, 0.25); assert.equal(by['documents-approved-in-date'].n, 4);
  assert.equal(by['documents-days-in-review'].value, 1.5);
  assert.equal(by['documents-days-in-review'].n, 4);
  assert.equal(by['documents-days-in-review'].stillInReview, 1);
  const since = await run(core, 'measures', { since: '2026-11-01T00:00:00.000Z' }, 'coo');
  const d2 = since.measures.find((m) => m.id === 'documents-days-in-review');
  assert.equal(d2.n, 1); assert.equal(d2.value, 2);
  // Same numbers with no command layer and no clock.
  const d = docs.deriveDocuments(HAND_LOG);
  assert.deepEqual(docs.pastReviewCount(d, { today: '2026-11-06' }), { n: 4, pastReview: 1 });
  assert.deepEqual(docs.approvedInDateShare(d, { today: '2026-11-06' }), { n: 4, approvedInDate: 1, share: 0.25 });
  assert.deepEqual(docs.daysInReview(d, { until: END }), { n: 4, medianDays: 1.5, stillInReview: 1 });
  // The day after doc-00003 is due, it is past review too: 2 of 4.
  assert.deepEqual(docs.pastReviewCount(d, { today: '2026-11-07' }), { n: 4, pastReview: 2 });
  // A kind picked: policies only (doc-00001 live, doc-00006 retired).
  assert.deepEqual(docs.approvedInDateShare(d, { today: '2026-11-06', pick: (x) => x.kind === 'policy' }), { n: 1, approvedInDate: 1, share: 1 });
});

test('hand count: an agent on ward A1 only gets counts for what it may see, and the rest is counted as omitted', async () => {
  const { core } = await handSite();
  await agentsOn(core, ['ward-a1'], 'ops-manager', 'a1-bot');
  const seen = await runCommand(core, 'ospeli_documents_list', {}, agent('ops-manager', 'a1-bot'));
  // It sees doc-00001 (placed on ward-a1). doc-00002, 3 and 4 have no place: whole site, so omitted.
  assert.deepEqual(seen.documents.map((d) => d.id), ['doc-00001']);
  assert.equal(seen.total, 1);
  assert.deepEqual(seen.counts, { current: 1, pastReview: 0, approvedInDate: 1, review: 0, draft: 0, retired: 0 });
  assert.equal(seen.omitted, 3);
});
