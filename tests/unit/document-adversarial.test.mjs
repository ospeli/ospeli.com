// Adversarial tests for the shared controlled document (core/documents.js, core/document-commands.js).
// Written by a second agent to try to break the register: agents approving without a person,
// role checks, version numbering, review dates, retiring then editing, superseding chains and
// cycles, missing and oversized fields, markup in titles, replay against live state, export and
// import, and the measures worked out again from the log. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import * as docs from '../../web/app/core/documents.js';

const PACK = { id: 'advdocs', DOCUMENT_KINDS: [{ id: 'adv-ward-guide', word: 'Ward guide', editRoles: ['ward-nurse'], approveRoles: ['coo'] }] };
MODULE_PACKS.push(PACK);
const { runCommand, CommandError } = await import('../../web/app/core/commands.js');

const END = '2026-11-06T18:00:00.000Z'; // 14:00 on the example site (UTC-4)
const human = (role) => ({ type: 'human', role });
const agent = (role = 'coo', name = 'adv-bot') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const later = (time, days) => { time.now = new Date(Date.parse(time.now) + days * 864e5).toISOString(); };

async function site() {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return { core, time };
}
const run = (core, name, input, role = 'ops-manager') => runCommand(core, `ospeli_documents_${name}`, input, human(role));
const add = (core, over = {}, role = 'ops-manager') => run(core, 'add', { kind: 'policy', title: 'Example linen policy', ownerRole: 'ops-manager', reviewBy: '2027-06-30', ...over }, role);
async function approved(core, over = {}) {
  const { documentId } = await add(core, over);
  await run(core, 'review_send', { documentId, version: 1 });
  await run(core, 'approve', { documentId, version: 1 }, 'coo');
  return documentId;
}
const docEvents = async (core) => (await core.events()).filter((e) => e.type.startsWith('document.'));
async function agentsOnAll(core, role = 'coo', name = 'adv-bot') {
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((id) => [id, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name, role, wards, days: 30 }, human('coo'));
}
const at = (h) => new Date(Date.parse('2026-11-06T00:00:00.000Z') + h * 3600e3).toISOString();
const e = (type, subject, data, h, actorRole = 'coo') => ({ type, subject, actorRole, at: at(h), data });
const addEv = (id, h = 0, over = {}) => e('document.added', id, { kind: 'policy', title: `Example ${id}`, ownerRole: 'coo', reviewBy: '2027-01-01', ...over }, h);

// ---- agents never approve, publish or retire without a person ----

test('an agent cannot approve, send for review, retire or link, in any role, and nothing is written', async () => {
  const { core } = await site();
  await agentsOnAll(core, 'coo');
  const id = (await add(core)).documentId;
  await run(core, 'review_send', { documentId: id, version: 1 });
  const n = (await docEvents(core)).length;
  for (const [verb, input] of [['approve', { documentId: id, version: 1 }], ['retire', { documentId: id, reason: 'No longer needed' }],
    ['review_send', { documentId: id, version: 1 }], ['link', { documentId: id, moduleId: 'advdocs' }]]) {
    await assert.rejects(runCommand(core, `ospeli_documents_${verb}`, input, agent('coo')), code('forbidden'), `${verb}: people only`);
  }
  assert.equal((await docEvents(core)).length, n);
  const got = (await run(core, 'get', { documentId: id })).document;
  assert.equal(got.status, 'review'); assert.equal(got.inForceVersion, null);
});

test('an agent cannot accept its own proposal: a person decides', async () => {
  const { core } = await site();
  await agentsOnAll(core, 'coo');
  const p = await runCommand(core, 'ospeli_documents_add', { kind: 'guide', title: 'Example visiting guide', ownerRole: 'coo', reviewBy: '2027-06-30' }, agent('coo'));
  assert.equal(p.status, 'proposed');
  await assert.rejects(runCommand(core, 'ospeli_proposals_accept', { id: p.proposal.id }, agent('coo')), (err) => err instanceof CommandError);
  assert.equal((await docEvents(core)).length, 0);
});

test('a proposal is checked again when a person accepts: the date has passed, the document retired, or the person lacks the role', async () => {
  const { core, time } = await site();
  await agentsOnAll(core, 'coo');
  const id = await approved(core);
  const date = await runCommand(core, 'ospeli_documents_review_date_set', { documentId: id, reviewBy: '2026-11-08' }, agent('coo'));
  const draft = await runCommand(core, 'ospeli_documents_version_draft', { documentId: id }, agent('coo'));
  // Refused (an error) or closed as out of date (status expired): either way nothing runs.
  const notRun = async (id, role) => {
    let out = null;
    try { out = await runCommand(core, 'ospeli_proposals_accept', { id }, human(role)); } catch (err) { assert.ok(err instanceof CommandError); return; }
    assert.equal(out.status, 'expired');
  };
  later(time, 3); // 9 Nov: the proposed date is in the past
  await notRun(date.proposal.id, 'coo');
  // A ward nurse cannot edit a policy, so cannot make a policy proposal count by accepting it.
  await notRun(draft.proposal.id, 'ward-nurse');
  await run(core, 'retire', { documentId: id, reason: 'No longer needed' }, 'coo');
  await notRun(draft.proposal.id, 'coo');
  assert.deepEqual((await docEvents(core)).map((x) => x.type), ['document.added', 'document.review-sent', 'document.approved', 'document.retired']);
});

// ---- roles ----

test('roles are checked per kind, not just per command: a role allowed for one kind is refused for another', async () => {
  const { core } = await site();
  // ward-nurse may edit ward guides (the pack) but not policies.
  await assert.rejects(add(core, {}, 'ward-nurse'), code('forbidden'));
  const g = await add(core, { kind: 'adv-ward-guide', title: 'Example ward guide' }, 'ward-nurse');
  await run(core, 'review_send', { documentId: g.documentId, version: 1 }, 'ward-nurse');
  // ops-manager approves policies but not ward guides; the ward nurse who wrote it cannot approve it.
  await assert.rejects(run(core, 'approve', { documentId: g.documentId, version: 1 }, 'ops-manager'), code('forbidden'));
  await assert.rejects(run(core, 'approve', { documentId: g.documentId, version: 1 }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run(core, 'retire', { documentId: g.documentId, reason: 'Other' }, 'ward-nurse'), code('forbidden'));
  assert.equal((await run(core, 'approve', { documentId: g.documentId, version: 1 }, 'coo')).documentStatus, 'approved');
  // A policy cannot be touched by a ward nurse at all.
  const p = await approved(core);
  for (const [verb, input] of [['version_draft', { documentId: p }], ['review_date_set', { documentId: p, reviewBy: '2027-01-01' }], ['link', { documentId: p, moduleId: 'advdocs' }]]) {
    await assert.rejects(run(core, verb, input, 'ward-nurse'), code('forbidden'), `${verb} on a policy by a ward nurse`);
  }
});

// ---- version numbering ----

test('version numbers never skip, repeat or go backwards, even with two drafts started at once', async () => {
  const { core } = await site();
  const id = await approved(core);
  const [x, y] = await Promise.allSettled([run(core, 'version_draft', { documentId: id }), run(core, 'version_draft', { documentId: id })]);
  assert.deepEqual([x.status, y.status].sort(), ['fulfilled', 'rejected'], 'one draft only');
  assert.equal((await docEvents(core)).filter((v) => v.type === 'document.version-drafted').length, 1);
  await run(core, 'review_send', { documentId: id, version: 2 });
  await run(core, 'approve', { documentId: id, version: 2 }, 'coo');
  assert.equal((await run(core, 'version_draft', { documentId: id, expectedVersion: 2 })).version, 3);
  await assert.rejects(run(core, 'version_draft', { documentId: id, expectedVersion: 1 }), code('conflict'));
  await assert.rejects(run(core, 'review_send', { documentId: id, version: 1 }), code('conflict'), 'an old version cannot go back to review');
  await assert.rejects(run(core, 'approve', { documentId: id, version: 1 }, 'coo'), code('conflict'), 'a superseded version cannot come back into force');
  await assert.rejects(run(core, 'review_send', { documentId: id, version: 4 }), code('not-found'));
  await assert.rejects(run(core, 'review_send', { documentId: id, version: 0 }), code('invalid-input'));
  await assert.rejects(run(core, 'review_send', { documentId: id, version: 1.5 }), code('invalid-input'));
  await assert.rejects(run(core, 'review_send', { documentId: id, version: '3' }), code('invalid-input'));
  const got = (await run(core, 'get', { documentId: id })).document;
  assert.deepEqual(got.versions.map((v) => v.version), [1, 2, 3]);
  assert.equal(got.inForceVersion, 2);
});

test('replay: imported version numbers that skip, repeat, go backwards or are not numbers are ignored', () => {
  const d = docs.deriveDocuments([
    addEv('doc-00001'),
    e('document.review-sent', 'doc-00001', { version: 1 }, 1),
    e('document.approved', 'doc-00001', { version: 1 }, 2),
    e('document.version-drafted', 'doc-00001', { version: 3 }, 3), // skips 2
    e('document.version-drafted', 'doc-00001', { version: 1 }, 4), // backwards
    e('document.version-drafted', 'doc-00001', { version: '2' }, 5), // a string
    e('document.version-drafted', 'doc-00001', { version: 2 }, 6), // right
    e('document.version-drafted', 'doc-00001', { version: 2 }, 7), // again
    e('document.review-sent', 'doc-00001', { version: 2 }, 8),
    e('document.approved', 'doc-00001', { version: 2 }, 9),
    e('document.approved', 'doc-00001', { version: 1 }, 10), // the old one again
  ]).get('doc-00001');
  assert.deepEqual(d.versions.map((v) => [v.version, v.status]), [[1, 'retired'], [2, 'approved']]);
  assert.equal(d.inForce, 2);
});

// ---- superseding chains and cycles ----

test('replay: a superseding chain keeps exactly one version in force, and a cycle or self-reference is ignored', () => {
  const evs = [addEv('doc-00001')];
  let h = 1;
  for (let v = 1; v <= 4; v++) {
    if (v > 1) evs.push(e('document.version-drafted', 'doc-00001', { version: v }, h++));
    evs.push(e('document.review-sent', 'doc-00001', { version: v }, h++));
    if (v > 1) evs.push(e('document.superseded', 'doc-00001', { version: v - 1, by: v }, h++));
    evs.push(e('document.approved', 'doc-00001', { version: v }, h++));
  }
  evs.push(e('document.superseded', 'doc-00001', { version: 4, by: 4 }, h++)); // itself
  evs.push(e('document.superseded', 'doc-00001', { version: 4, by: 2 }, h++)); // backwards: a cycle
  const d = docs.deriveDocuments(evs).get('doc-00001');
  assert.deepEqual(d.versions.map((v) => [v.version, v.status, v.supersededBy]), [[1, 'retired', 2], [2, 'retired', 3], [3, 'retired', 4], [4, 'approved', null]]);
  assert.equal(d.inForce, 4);
});

test('replay: a stray "superseded" that no approval follows cannot leave a document with nothing in force and stuck', () => {
  // A superseded event naming a version that does not exist, or one that was never approved,
  // retires nothing: only an approval puts a newer version in force (and retires the old one).
  for (const by of [2, 99]) {
    const evs = [addEv('doc-00001'), e('document.review-sent', 'doc-00001', { version: 1 }, 1), e('document.approved', 'doc-00001', { version: 1 }, 2)];
    if (by === 2) evs.push(e('document.version-drafted', 'doc-00001', { version: 2 }, 3));
    evs.push(e('document.superseded', 'doc-00001', { version: 1, by }, 4));
    const d = docs.deriveDocuments(evs).get('doc-00001');
    assert.equal(d.inForce, 1, `superseded by ${by}: version 1 is still in force`);
    assert.equal(d.versions[0].status, 'approved');
    assert.equal(docs.approvedInDate(d, '2026-11-06'), true);
  }
});

// ---- review dates ----

test('review dates: the site\'s own calendar decides today; due today is not past; a retired document is never past', async () => {
  const { core, time } = await site();
  // 01:30 UTC on 7 Nov is still 6 Nov on the site (UTC-4).
  time.now = '2026-11-07T01:30:00.000Z';
  const id = (await add(core, { reviewBy: '2026-11-06' })).documentId;
  await run(core, 'review_send', { documentId: id, version: 1 });
  assert.equal((await run(core, 'approve', { documentId: id, version: 1 }, 'coo')).documentStatus, 'approved', 'due today on the site: still approvable');
  let got = (await run(core, 'get', { documentId: id })).document;
  assert.equal(got.pastReview, false); assert.equal(got.approvedInDate, true);
  time.now = '2026-11-07T04:30:00.000Z'; // 00:30 on 7 Nov on the site
  got = (await run(core, 'get', { documentId: id })).document;
  assert.equal(got.pastReview, true); assert.equal(got.approvedInDate, false);
  await assert.rejects(run(core, 'review_date_set', { documentId: id, reviewBy: '2026-11-06' }), code('invalid-input'), 'yesterday on the site');
  for (const bad of ['2026-13-01', '2026-11-31', '26-11-30', '2026-11-30T00:00', '', 20271130]) {
    await assert.rejects(run(core, 'review_date_set', { documentId: id, reviewBy: bad }), code('invalid-input'), `reviewBy ${JSON.stringify(bad)}`);
  }
  await run(core, 'retire', { documentId: id, reason: 'No longer needed' }, 'coo');
  got = (await run(core, 'get', { documentId: id })).document;
  assert.equal(got.pastReview, false);
  assert.equal((await run(core, 'list', { pastReview: true, status: 'all' })).total, 0);
});

// ---- retiring then editing ----

test('a retired document cannot be edited, sent, approved, re-dated or linked; nothing is written', async () => {
  const { core } = await site();
  const id = await approved(core);
  await run(core, 'version_draft', { documentId: id });
  await run(core, 'review_send', { documentId: id, version: 2 });
  await run(core, 'retire', { documentId: id, reason: 'Replaced by another document' }, 'coo');
  const n = (await docEvents(core)).length;
  await assert.rejects(run(core, 'version_draft', { documentId: id }), code('conflict'));
  await assert.rejects(run(core, 'review_send', { documentId: id, version: 2 }), code('conflict'));
  await assert.rejects(run(core, 'approve', { documentId: id, version: 2 }, 'coo'), code('conflict'));
  await assert.rejects(run(core, 'approve', { documentId: id, version: 1 }, 'coo'), code('conflict'));
  await assert.rejects(run(core, 'review_date_set', { documentId: id, reviewBy: '2027-12-31' }), code('conflict'));
  await assert.rejects(run(core, 'link', { documentId: id, moduleId: 'advdocs' }), code('conflict'));
  assert.equal((await docEvents(core)).length, n);
  // And a log that tries it anyway changes nothing.
  const evs = [...(await docEvents(core)),
    e('document.version-drafted', id, { version: 3 }, 30), e('document.review-date-set', id, { reviewBy: '2030-01-01' }, 31),
    e('document.linked', id, { moduleId: 'advdocs' }, 32), e('document.approved', id, { version: 2 }, 33), e('document.retired', id, { reason: 'Other' }, 34)];
  const d = docs.deriveDocuments(evs).get(id);
  assert.equal(d.versions.length, 2); assert.equal(d.reviewBy, '2027-06-30'); assert.equal(d.links.length, 0);
  assert.equal(d.inForce, null); assert.equal(d.retireReason, 'Replaced by another document');
  assert.ok(d.versions.every((v) => v.status === 'retired'));
});

// ---- missing and oversized fields, markup ----

test('missing, oversized and wrong-typed fields are refused before anything is written', async () => {
  const { core } = await site();
  const base = { kind: 'policy', title: 'Example linen policy', ownerRole: 'ops-manager', reviewBy: '2027-06-30' };
  for (const k of Object.keys(base)) {
    const input = { ...base }; delete input[k];
    await assert.rejects(run(core, 'add', input), code('invalid-input'), `missing ${k}`);
  }
  for (const [k, v] of [['title', 'x'.repeat(121)], ['title', ''], ['title', 42], ['title', null], ['summary', ''], ['summary', 'y'.repeat(281)],
    ['reference', 'A'.repeat(33)], ['reference', 'ab-1'], ['reference', 'A-B-C-D-E'], ['placeId', 'ward-does-not-exist'], ['kind', '__proto__'], ['ownerRole', 'system']]) {
    await assert.rejects(run(core, 'add', { ...base, [k]: v }), (err) => err instanceof CommandError, `${k} = ${String(v).slice(0, 20)}`);
  }
  assert.equal((await docEvents(core)).length, 0);
  assert.equal((await add(core, { title: 'x'.repeat(120) })).status, 'done', 'exactly 120 characters is fine');
});

test('markup in a title is kept as plain text, never cut or turned into anything; the audit never holds it', async () => {
  const { core } = await site();
  const title = '<img src=x onerror=alert(1)> rota & <b>keys</b>';
  const { documentId } = await add(core, { title, notAName: true });
  const got = (await run(core, 'get', { documentId })).document;
  assert.equal(got.title, title);
  assert.equal(typeof got.title, 'string');
  const audit = JSON.stringify(await core.auditLog());
  assert.ok(!audit.includes('onerror'));
});

// ---- replay equals live state; export and import ----

async function busySite() {
  const { core, time } = await site();
  const a = await approved(core, { title: 'Example sharps policy', reference: 'SHP-001', placeId: 'ward-a1' });
  await run(core, 'version_draft', { documentId: a, summary: 'Bins on every ward' });
  await run(core, 'review_send', { documentId: a, version: 2 });
  later(time, 2);
  await run(core, 'approve', { documentId: a, version: 2 }, 'coo');
  const b = (await add(core, { kind: 'checklist', title: 'Example store room checklist', reviewBy: '2026-11-10' })).documentId;
  await run(core, 'link', { documentId: b, moduleId: 'advdocs' });
  const c = await approved(core, { kind: 'form', title: 'Example key request form' });
  await run(core, 'retire', { documentId: c, reason: 'Added in error' }, 'coo');
  const g = (await add(core, { kind: 'adv-ward-guide', title: 'Example ward guide' }, 'ward-nurse')).documentId;
  await run(core, 'review_send', { documentId: g, version: 1 }, 'ward-nurse');
  later(time, 10);
  return { core, time, ids: [a, b, c, g] };
}

test('replaying the log gives exactly what the commands answer, and a second replay or a doubled log changes nothing', async () => {
  const { core, ids } = await busySite();
  const evs = await docEvents(core);
  const once = docs.deriveDocuments(evs);
  assert.deepEqual(docs.deriveDocuments(evs), once);
  assert.deepEqual(docs.deriveDocuments([...evs, ...evs]), once, 'every event sent twice changes nothing');
  for (const id of ids) {
    const live = (await run(core, 'get', { documentId: id })).document;
    const d = once.get(id);
    assert.equal(live.inForceVersion, d.inForce, id);
    assert.equal(live.status, docs.documentStatus(d), id);
    assert.equal(live.reviewBy, d.reviewBy, id);
    assert.deepEqual(live.versions.map((v) => [v.version, v.status, v.supersededBy]), d.versions.map((v) => [v.version, v.status, v.supersededBy]), id);
  }
});

test('export and import round trip: the register, the measures and the next id are the same on the new device', async () => {
  const { core, time, ids } = await busySite();
  const file = JSON.parse(JSON.stringify(await core.exportData()));
  const other = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await other.importData(file, 'coo');
  const mine = (x) => x.filter((ev) => ev.type.startsWith('document.'));
  assert.deepEqual(docs.deriveDocuments(mine(await other.events())), docs.deriveDocuments(mine(await core.events())));
  for (const id of ids) assert.deepEqual((await run(other, 'get', { documentId: id })).document, (await run(core, 'get', { documentId: id })).document, id);
  assert.deepEqual((await run(other, 'measures', {}, 'coo')).measures, (await run(core, 'measures', {}, 'coo')).measures);
  assert.equal((await add(other, { title: 'Example new policy' })).documentId, 'doc-00005', 'no id is reused after an import');
});

test('an export from an unknown version, or with an unknown document event, does not bend the register', async () => {
  const { core, time } = await busySite();
  const file = JSON.parse(JSON.stringify(await core.exportData()));
  const other = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  // Main's upgrade path (#226) words these refusals plainly: a newer file says to update Ospeli.
  await assert.rejects(other.importData({ ...file, version: 2 }, 'coo'), /import refused: This file was made by a newer version of Ospeli/);
  await assert.rejects(other.importData({ ...file, version: '1' }, 'coo'), /import refused: This file has no export version this app can read/);
  assert.equal((await other.events()).length, 0, 'a refused file changes nothing');
  // Event types the register does not know (a later build's) are skipped by the replay.
  const evs = [...(await docEvents(core)), e('document.deleted', 'doc-00001', {}, 400), e('document.approved-v2', 'doc-00002', { version: 1 }, 401),
    e('document.added', 'doc-00099', { kind: 'policy', title: 'Example', ownerRole: 'coo', reviewBy: '2027-01-01', version: 7 }, 402)];
  const d = docs.deriveDocuments(evs);
  assert.equal(d.get('doc-00001').inForce, 2);
  assert.equal(docs.documentStatus(d.get('doc-00002')), 'draft');
  assert.deepEqual(d.get('doc-00099').versions.map((v) => v.version), [1], 'a version in an adding is ignored: every document starts at 1');
});

// ---- measures recomputed from the raw log ----

test('documents past review and approved in date, recomputed by hand from the raw log, match the measures', async () => {
  const { core } = await busySite();
  const out = await run(core, 'measures', {}, 'coo');
  const by = Object.fromEntries(out.measures.map((m) => [m.id, m]));
  // By hand: replay only added, review-date-set, approved and retired.
  const raw = new Map();
  for (const ev of await core.events()) {
    const x = ev.data || {};
    if (ev.type === 'document.added') raw.set(ev.subject, { reviewBy: x.reviewBy, retired: false, inForce: false });
    const r = raw.get(ev.subject);
    if (!r) continue;
    if (ev.type === 'document.review-date-set') r.reviewBy = x.reviewBy;
    if (ev.type === 'document.approved') r.inForce = true;
    if (ev.type === 'document.retired') r.retired = true;
  }
  const live = [...raw.values()].filter((r) => !r.retired);
  assert.equal(out.today, '2026-11-18');
  assert.equal(by['documents-past-review'].value, live.filter((r) => r.reviewBy < out.today).length);
  assert.equal(by['documents-past-review'].value, 1, 'the checklist due 10 Nov');
  assert.equal(by['documents-past-review'].n, 3);
  assert.equal(by['documents-approved-in-date'].value, live.filter((r) => r.inForce && r.reviewBy >= out.today).length / live.length);
  assert.equal(by['documents-days-in-review'].stillInReview, 1, 'the ward guide');
  assert.equal(by['documents-days-in-review'].n, 3, 'v1 and v2 of the sharps policy, and the retired form still counts its approval');
  assert.equal(by['documents-days-in-review'].value, 0);
});
