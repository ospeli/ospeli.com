// The shared controlled document (core/documents.js, core/document-commands.js): the register of
// policies, procedures, checklists, forms and guides that other modules point to. Metadata and an
// optional short summary only: no file, no clinical record. Synthetic data only.
//
// A test pack opts in to the register before the command layer is loaded, so these tests run the
// real command layer (agent gate, proposals, accept). Each test file runs in its own process, so
// no other test sees the extra pack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { ROLES } from '../../web/app/core/model.js';
import * as docs from '../../web/app/core/documents.js';
import { documentCommands } from '../../web/app/core/document-commands.js';

const PACK = { id: 'testdocs', DOCUMENT_KINDS: [{ id: 'test-ipc-guide', word: 'Infection prevention guide', editRoles: ['ward-nurse', 'ops-manager'], approveRoles: ['coo'] }] };
const ROLE_IDS = ROLES.map((r) => r.id);
// Nothing in the build opts in yet: the register's commands are not offered.
const offeredBefore = documentCommands(MODULE_PACKS).length;
MODULE_PACKS.push(PACK);
const { runCommand, listCommands, commandByName, CommandError } = await import('../../web/app/core/commands.js');

const END = '2026-11-06T18:00:00.000Z'; // Friday 14:00 on the example site (UTC-4)
const TODAY = '2026-11-06';
const human = (role) => ({ type: 'human', role });
const agent = (role = 'ops-manager', name = 'doc-bot') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const later = (time, days) => { time.now = new Date(Date.parse(time.now) + days * 864e5).toISOString(); };

async function site() {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return { core, time };
}
const run = (core, name, input, role = 'ops-manager') => runCommand(core, `ospeli_documents_${name}`, input, human(role));
const add = (core, over = {}, role = 'ops-manager') => run(core, 'add', { kind: 'policy', title: 'Hand hygiene audit', ownerRole: 'ops-manager', reviewBy: '2027-06-30', ...over }, role);
async function approved(core, over = {}) {
  const { documentId } = await add(core, over);
  await run(core, 'review_send', { documentId, version: 1 });
  await run(core, 'approve', { documentId, version: 1 }, 'coo');
  return documentId;
}
const docEvents = async (core) => (await core.events()).filter((e) => e.type.startsWith('document.'));
async function agentsOn(core, wards, role = 'ops-manager', name = 'doc-bot') {
  const all = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(all.map((id) => [id, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name, role, wards, days: 30 }, human('coo'));
}

test('the register is offered only once a module opts in, and a module\'s kinds are checked', () => {
  // Offered exactly when a module in the build opts in (C4 governance is the first, 4 Dec); none otherwise.
  const optedIn = MODULE_PACKS.some((p) => p.DOCUMENT_KINDS != null);
  assert.equal(offeredBefore > 0, optedIn, optedIn ? 'a module opts in: the ospeli_documents_* commands are offered' : 'no module opts in: no ospeli_documents_* command');
  assert.deepEqual(documentCommands([]), []);
  const names = listCommands().filter((c) => c.name.startsWith('ospeli_documents_')).map((c) => c.name);
  assert.deepEqual(names, documentCommands(MODULE_PACKS).map((c) => c.name));
  assert.ok(names.includes('ospeli_documents_approve') && names.includes('ospeli_documents_add'));
  const { kinds } = docs.documentCatalogue([PACK], ROLE_IDS);
  assert.deepEqual([...kinds.keys()], ['policy', 'procedure', 'checklist', 'form', 'guide', 'test-ipc-guide']);
  const bad = (k, why) => assert.throws(() => docs.documentCatalogue([{ id: 'm', DOCUMENT_KINDS: [k] }], ROLE_IDS), why);
  const kind = (over) => ({ id: 'x-kind', word: 'X', editRoles: ['coo'], approveRoles: ['coo'], ...over });
  bad(kind({ id: 'Bad Id' }), /id must be/);
  bad(kind({ id: 'policy' }), /already used/);
  bad(kind({ word: '' }), /word is required/);
  bad(kind({ approveRoles: [] }), /approveRoles is required/);
  bad(kind({ editRoles: ['made-up-role'] }), /unknown role/);
  assert.throws(() => docs.documentCatalogue([{ id: 'm', DOCUMENT_KINDS: {} }], ROLE_IDS), /must be a list/);
  assert.deepEqual(docs.documentCatalogue([{ id: 'm', DOCUMENT_KINDS: [] }], ROLE_IDS).optedIn, ['m'], 'an empty list opts in with the core kinds');
});

test('every command follows the command rules: bounded inputs, a precheck on writes, a check on typed text, people-only approve and retire', () => {
  for (const fresh of documentCommands(MODULE_PACKS)) {
    const c = commandByName(fresh.name);
    assert.ok(c, `${fresh.name} is in the registry`);
    assert.equal(c.input.additionalProperties, false, `${c.name}: refuses unknown fields`);
    assert.equal(c.approval, c.kind === 'write');
    const unbounded = Object.entries(c.input.properties).filter(([, s]) => s.type === 'string' && !s.enum && !s.pattern && s.format !== 'date-time' && !(s.maxLength > 0));
    assert.deepEqual(unbounded, [], `${c.name}: string inputs are bounded`);
    if (c.kind === 'write') assert.equal(typeof c.precheck, 'function', `${c.name}: has a precheck`);
    const typed = Object.entries(c.input.properties).filter(([, s]) => s.type === 'string' && !s.enum && !s.pattern && s.format !== 'date-time');
    if (c.kind === 'write' && typed.length) assert.equal(typeof c.check, 'function', `${c.name}: typed text is checked`);
  }
  assert.equal(commandByName('ospeli_documents_add').input.properties.summary.maxLength, 280);
  for (const n of ['approve', 'retire']) assert.equal(commandByName(`ospeli_documents_${n}`).agents, false, `${n} is for people only`);
  for (const n of ['add', 'version_draft', 'review_date_set']) {
    const c = commandByName(`ospeli_documents_${n}`);
    assert.notEqual(c.agents, false, `${n}: an agent may propose it`);
    assert.equal(typeof c.wardOf, 'function', `${n}: names its ward for the agent gate`);
  }
  for (const n of ['list', 'get']) assert.equal(commandByName(`ospeli_documents_${n}`).freeText, true, `${n} returns typed titles, marked as data`);
});

test('add, send for review, approve, new version: approving v2 supersedes v1 with its own event; one version in force', async () => {
  const { core } = await site();
  const a = await add(core, { reference: 'IPC-012', summary: 'How often hand hygiene is audited on each ward', placeId: 'ward-a1' });
  assert.equal(a.status, 'done'); assert.equal(a.documentId, 'doc-00001'); assert.equal(a.version, 1); assert.equal(a.documentStatus, 'draft');
  assert.equal((await run(core, 'review_send', { documentId: a.documentId, version: 1 })).documentStatus, 'review');
  await assert.rejects(run(core, 'version_draft', { documentId: a.documentId }), code('conflict'), 'no new draft while version 1 is in review');
  const ap1 = await run(core, 'approve', { documentId: a.documentId, version: 1 }, 'coo');
  assert.equal(ap1.superseded, null);
  const v2 = await run(core, 'version_draft', { documentId: a.documentId, summary: 'Monthly audit on every ward' });
  assert.equal(v2.version, 2);
  await assert.rejects(run(core, 'version_draft', { documentId: a.documentId }), code('conflict'), 'one open draft at a time');
  let got = (await run(core, 'get', { documentId: a.documentId })).document;
  assert.equal(got.inForceVersion, 1, 'version 1 stays in force while version 2 is drafted');
  assert.equal(got.status, 'draft');
  await assert.rejects(run(core, 'approve', { documentId: a.documentId, version: 2 }, 'coo'), code('conflict'), 'a draft is sent for review before approval');
  await run(core, 'review_send', { documentId: a.documentId, version: 2 });
  const ap2 = await run(core, 'approve', { documentId: a.documentId, version: 2 }, 'coo');
  assert.equal(ap2.superseded, 1);
  const types = (await docEvents(core)).map((e) => e.type);
  assert.deepEqual(types.slice(-2), ['document.superseded', 'document.approved']);
  got = (await run(core, 'get', { documentId: a.documentId })).document;
  assert.equal(got.inForceVersion, 2);
  assert.deepEqual(got.versions.map((v) => [v.version, v.status, v.supersededBy]), [[1, 'retired', 2], [2, 'approved', null]]);
  assert.equal(got.versions.filter((v) => v.status === 'approved').length, 1, 'only one approved version');
  assert.equal(got.title, 'Hand hygiene audit'); assert.equal(got.reference, 'IPC-012'); assert.equal(got.summary, 'Monthly audit on every ward');
  assert.equal(got.wardId, 'ward-a1');
  // Retire: every version retired, none in force, and the same retire again writes nothing.
  await assert.rejects(run(core, 'retire', { documentId: a.documentId, reason: 'No longer needed' }, 'ward-nurse'), code('forbidden'));
  await run(core, 'retire', { documentId: a.documentId, reason: 'No longer needed' }, 'coo');
  const n = (await docEvents(core)).length;
  assert.deepEqual((await run(core, 'retire', { documentId: a.documentId, reason: 'No longer needed' }, 'coo')).events, []);
  assert.equal((await docEvents(core)).length, n);
  got = (await run(core, 'get', { documentId: a.documentId })).document;
  assert.equal(got.status, 'retired'); assert.equal(got.inForceVersion, null);
  await assert.rejects(run(core, 'version_draft', { documentId: a.documentId }), code('conflict'));
});

test('one audit entry per write, with ids and picks only: never the title, summary or code typed in', async () => {
  const { core } = await site();
  const before = (await core.auditLog()).length;
  const id = await approved(core, { title: 'Sharps disposal checklist', kind: 'checklist', summary: 'Bins on every ward', reference: 'SHP-004' });
  await run(core, 'review_date_set', { documentId: id, reviewBy: '2027-01-31' });
  await run(core, 'link', { documentId: id, moduleId: 'facilities' });
  const mine = (await core.auditLog()).slice(before).filter((x) => String(x.action).startsWith('document.'));
  assert.deepEqual(mine.map((x) => x.action), ['document.added', 'document.review-sent', 'document.approved', 'document.review-date-set', 'document.linked']);
  const text = JSON.stringify(mine);
  for (const typed of ['Sharps', 'Bins on every ward', 'SHP-004']) assert.ok(!text.includes(typed), `the audit trail does not hold "${typed}"`);
  for (const x of mine) assert.equal(x.target, id);
});

test('two approvals of the same version at once: one is written, both answer done (appendChecked)', async () => {
  const { core } = await site();
  const { documentId } = await add(core);
  await run(core, 'review_send', { documentId, version: 1 });
  const auditBefore = (await core.auditLog()).length;
  const [x, y] = await Promise.all([run(core, 'approve', { documentId, version: 1 }, 'coo'), run(core, 'approve', { documentId, version: 1 }, 'coo')]);
  assert.equal(x.status, 'done'); assert.equal(y.status, 'done');
  assert.equal((await docEvents(core)).filter((e) => e.type === 'document.approved').length, 1);
  assert.equal([x.events.length, y.events.length].sort().join(), '0,1');
  assert.equal((await core.auditLog()).slice(auditBefore).filter((e) => e.action === 'document.approved').length, 1);
  // A version approved after its review date passed is refused until a person sets a new date.
  const late = await add(core, { title: 'Ward key holding procedure', kind: 'procedure', reviewBy: TODAY });
  await run(core, 'review_send', { documentId: late.documentId, version: 1 });
  await assert.rejects(run(core, 'review_date_set', { documentId: late.documentId, reviewBy: '2026-11-05' }), code('invalid-input'), 'a review date in the past is refused');
});

test('approval after the review date has passed waits for a new date', async () => {
  const { core, time } = await site();
  const { documentId } = await add(core, { reviewBy: '2026-11-10' });
  await run(core, 'review_send', { documentId, version: 1 });
  later(time, 7);
  await assert.rejects(run(core, 'approve', { documentId, version: 1 }, 'coo'), code('conflict'));
  await run(core, 'review_date_set', { documentId, reviewBy: '2027-11-10' });
  assert.equal((await run(core, 'approve', { documentId, version: 1 }, 'coo')).documentStatus, 'approved');
});

test('typed text that names a person or holds a personal detail is refused, and nothing is written', async () => {
  const { core } = await site();
  await assert.rejects(add(core, { title: 'Dr Smith hand hygiene rules' }), code('invalid-input'));
  await assert.rejects(add(core, { summary: 'Call 0123 456 7890 for questions' }), code('invalid-input'));
  await assert.rejects(add(core, { title: '   ' }), code('invalid-input'));
  await assert.rejects(add(core, { summary: 'x'.repeat(281) }), code('invalid-input'), 'a summary is 280 characters at most');
  await assert.rejects(add(core, { reference: 'ipc 012 by jane' }), code('invalid-input'), 'a document code is capitals and digits only');
  const { documentId } = await add(core);
  await run(core, 'review_send', { documentId, version: 1 });
  await run(core, 'approve', { documentId, version: 1 }, 'coo');
  await assert.rejects(run(core, 'version_draft', { documentId, title: 'Mr Jones version' }), code('invalid-input'));
  assert.deepEqual((await docEvents(core)).map((e) => e.type), ['document.added', 'document.review-sent', 'document.approved']);
  assert.ok(!JSON.stringify(await core.events()).includes('Smith'));
});

test('unknown fields, a made-up kind or owner role, and a bad date are refused by the schema', async () => {
  const { core } = await site();
  await assert.rejects(add(core, { fileUrl: 'https://example.invalid/x.pdf' }), code('invalid-input'));
  await assert.rejects(add(core, { owner: 'someone' }), code('invalid-input'));
  await assert.rejects(add(core, { kind: 'clinical-note' }), code('invalid-input'));
  await assert.rejects(add(core, { ownerRole: 'jane' }), code('invalid-input'));
  await assert.rejects(add(core, { reviewBy: '2027-02-30' }), code('invalid-input'));
  await assert.rejects(run(core, 'get', { documentId: 'doc-00001', extra: 1 }), code('invalid-input'));
  await assert.rejects(run(core, 'get', { documentId: 'doc-00001' }), code('not-found'));
  assert.equal((await docEvents(core)).length, 0);
});

test('agents: approve and retire are refused; add, new draft and review date wait for a person', async () => {
  const { core } = await site();
  await agentsOn(core, (await core.listEntities('ward')).map((w) => w.id), 'coo');
  const id = await approved(core);
  await run(core, 'version_draft', { documentId: id });
  await run(core, 'review_send', { documentId: id, version: 2 });
  const n = (await docEvents(core)).length;
  // TODO(#227): these move onto the witness rule when fix/227-2 lands; the refusal stays.
  await assert.rejects(runCommand(core, 'ospeli_documents_approve', { documentId: id, version: 2 }, agent('coo')), (e) => code('forbidden')(e) && /People only/.test(e.message));
  await assert.rejects(runCommand(core, 'ospeli_documents_retire', { documentId: id, reason: 'No longer needed' }, agent('coo')), code('forbidden'));
  await assert.rejects(runCommand(core, 'ospeli_documents_review_send', { documentId: id, version: 2 }, agent('coo')), code('forbidden'));
  const p = await runCommand(core, 'ospeli_documents_review_date_set', { documentId: id, reviewBy: '2027-03-31' }, agent('coo'));
  assert.equal(p.status, 'proposed');
  const q = await runCommand(core, 'ospeli_documents_add', { kind: 'guide', title: 'Visiting hours guide', ownerRole: 'ops-manager', reviewBy: '2027-06-30' }, agent('coo'));
  assert.equal(q.status, 'proposed');
  assert.equal((await docEvents(core)).length, n, 'nothing changes until a person accepts');
  const yes = await runCommand(core, 'ospeli_proposals_accept', { id: q.proposal.id }, human('coo'));
  assert.equal(yes.status, 'accepted');
  assert.equal((await docEvents(core)).at(-1).type, 'document.added');
  assert.equal((await docEvents(core)).at(-1).actorRole, 'coo');
  // A proposal with a personal detail never waits in the queue.
  await assert.rejects(runCommand(core, 'ospeli_documents_add', { kind: 'guide', title: 'Ms Patel visiting guide', ownerRole: 'coo', reviewBy: '2027-06-30' }, agent('coo')), code('invalid-input'));
});

test('agents see and touch only their wards: a site-wide document needs an agent on every ward', async () => {
  const { core } = await site();
  const a1 = (await add(core, { title: 'Ward A1 fire drill', kind: 'procedure', placeId: 'ward-a1' })).documentId;
  const b1 = (await add(core, { title: 'Ward B1 fire drill', kind: 'procedure', placeId: 'ward-b1' })).documentId;
  const site1 = (await add(core, { title: 'Site fire policy' })).documentId;
  const bed = (await add(core, { title: 'Bed rail check', kind: 'checklist', placeId: 'ward-a1-bed-01' })).documentId;
  await agentsOn(core, ['ward-a1'], 'ops-manager');
  const seen = await runCommand(core, 'ospeli_documents_list', {}, agent());
  assert.deepEqual(seen.documents.map((d) => d.id).sort(), [a1, bed].sort());
  assert.equal(seen.omitted, 2, 'the rest are counted, never named');
  assert.equal((await runCommand(core, 'ospeli_documents_list', {}, human('ops-manager'))).total, 4, 'a person sees the whole register');
  await assert.rejects(runCommand(core, 'ospeli_documents_get', { documentId: b1 }, agent()), (e) => e.code === 'forbidden' || e.code === 'agents-off');
  await assert.rejects(runCommand(core, 'ospeli_documents_get', { documentId: site1 }, agent()), (e) => e.code === 'agents-off');
  assert.equal((await runCommand(core, 'ospeli_documents_get', { documentId: a1 }, agent())).document.id, a1);
  await assert.rejects(runCommand(core, 'ospeli_documents_add', { kind: 'policy', title: 'B1 sharps policy', ownerRole: 'ops-manager', reviewBy: '2027-06-30', placeId: 'ward-b1' }, agent()), (e) => e.code === 'forbidden' || e.code === 'agents-off');
  await assert.rejects(runCommand(core, 'ospeli_documents_add', { kind: 'policy', title: 'Whole site sharps policy', ownerRole: 'ops-manager', reviewBy: '2027-06-30' }, agent()), code('agents-off'));
  await assert.rejects(runCommand(core, 'ospeli_documents_measures', {}, agent()), code('forbidden'), 'site-wide measures need an agent on every ward');
  const ok = await runCommand(core, 'ospeli_documents_add', { kind: 'policy', title: 'A1 sharps policy', ownerRole: 'ops-manager', reviewBy: '2027-06-30', placeId: 'ward-a1' }, agent());
  assert.equal(ok.status, 'proposed');
  // An agent on every ward sees the site-wide document too.
  await runCommand(core, 'ospeli_agents_add', { name: 'all-wards', role: 'ops-manager', wards: (await core.listEntities('ward')).map((w) => w.id), days: 30 }, human('coo'));
  assert.equal((await runCommand(core, 'ospeli_documents_list', {}, agent('ops-manager', 'all-wards'))).total, 4);
});

test('list: limit, total, truncated, short format and filters', async () => {
  const { core } = await site();
  for (let i = 1; i <= 5; i++) await add(core, { title: `Example guide ${i}`, kind: 'guide', reviewBy: `2027-0${i}-15` });
  const cut = await run(core, 'list', { limit: 2, format: 'short' });
  assert.equal(cut.total, 5); assert.equal(cut.truncated, true); assert.equal(cut.documents.length, 2);
  assert.deepEqual(Object.keys(cut.documents[0]).sort(), ['id', 'inForceVersion', 'kind', 'ownerRole', 'pastReview', 'reference', 'reviewBy', 'status', 'title', 'version'].sort());
  assert.equal(cut.documents[0].reviewBy, '2027-01-15', 'soonest review first');
  assert.equal((await run(core, 'list', { kind: 'policy' })).total, 0);
  assert.equal((await run(core, 'list', { status: 'draft' })).total, 5);
  assert.equal((await run(core, 'list', { ownerRole: 'coo' })).total, 0);
});

// The three measures, worked out again here straight from the raw event log, without documents.js.
function recompute(events, today, until) {
  const d = new Map();
  for (const e of events) {
    const x = e.data || {};
    if (e.type === 'document.added') d.set(e.subject, { reviewBy: x.reviewBy, retired: false, inForce: null, sent: {}, approvedAt: {} });
    const r = d.get(e.subject);
    if (!r) continue;
    if (e.type === 'document.review-date-set') r.reviewBy = x.reviewBy;
    if (e.type === 'document.retired') { r.retired = true; r.inForce = null; }
    if (e.type === 'document.review-sent') r.sent[x.version] = e.at;
    if (e.type === 'document.approved') { r.inForce = x.version; r.approvedAt[x.version] = e.at; }
  }
  const live = [...d.values()].filter((r) => !r.retired);
  const past = live.filter((r) => r.reviewBy < today).length;
  const inDate = live.filter((r) => r.inForce != null && r.reviewBy >= today).length;
  const days = [];
  let stillInReview = 0;
  for (const r of d.values()) {
    for (const [v, at] of Object.entries(r.sent)) {
      if (r.approvedAt[v]) { if (r.approvedAt[v] < until) days.push((Date.parse(r.approvedAt[v]) - Date.parse(at)) / 864e5); } else if (!r.retired) stillInReview++;
    }
  }
  days.sort((a, b) => a - b);
  const m = days.length ? (days.length % 2 ? days[(days.length - 1) / 2] : (days[days.length / 2 - 1] + days[days.length / 2]) / 2) : null;
  return { past, share: live.length ? inDate / live.length : null, n: live.length, median: m, nDays: days.length, stillInReview };
}

test('measures: past review, approved and in date, median days in review; each recomputed from the event log', async () => {
  const { core, time } = await site();
  const ids = [];
  for (const [i, reviewBy] of ['2026-11-20', '2026-12-31', '2027-03-01', '2026-11-08', '2027-05-05'].entries()) ids.push((await add(core, { title: `Example procedure ${i + 1}`, kind: 'procedure', reviewBy })).documentId);
  // 1: two days in review; 2: five days; 3: one day, then a v2 sent and still in review; 4: left as a draft; 5: in review then retired.
  for (const [i, days] of [[0, 2], [1, 5], [2, 1]]) {
    await run(core, 'review_send', { documentId: ids[i], version: 1 });
    later(time, days);
    await run(core, 'approve', { documentId: ids[i], version: 1 }, 'coo');
    time.now = END;
  }
  await run(core, 'version_draft', { documentId: ids[2] });
  await run(core, 'review_send', { documentId: ids[2], version: 2 });
  await run(core, 'review_send', { documentId: ids[4], version: 1 });
  await run(core, 'retire', { documentId: ids[4], reason: 'Added in error' }, 'coo');
  later(time, 15); // 21 Nov: document 1 (20 Nov) and document 4 (8 Nov) are past review
  const out = await run(core, 'measures', {}, 'coo');
  const by = Object.fromEntries(out.measures.map((m) => [m.id, m]));
  for (const m of out.measures) for (const k of ['definition', 'source']) assert.ok(m[k].length >= 10, `${m.id} has a written ${k}`);
  const today = out.today;
  assert.equal(today, '2026-11-21');
  const want = recompute(await core.events(), today, out.asOf);
  assert.equal(by['documents-past-review'].value, want.past); assert.equal(want.past, 2);
  assert.equal(by['documents-past-review'].n, want.n);
  assert.equal(by['documents-approved-in-date'].value, want.share); assert.equal(want.share, 2 / 4);
  assert.equal(by['documents-days-in-review'].value, want.median); assert.equal(want.median, 2);
  assert.equal(by['documents-days-in-review'].n, want.nDays);
  assert.equal(by['documents-days-in-review'].stillInReview, want.stillInReview); assert.equal(want.stillInReview, 1);
  // The pure functions answer the same with no clock of their own.
  const d = docs.deriveDocuments(await core.events());
  assert.equal(docs.pastReviewCount(d, { today }).pastReview, 2);
  assert.equal(docs.approvedInDateShare(d, { today }).share, 0.5);
  assert.equal(docs.daysInReview(d, { until: out.asOf }).medianDays, 2);
  assert.throws(() => docs.daysInReview(d, {}), /until is required/);
  for (const k of docs.DOCUMENT_KPIS) for (const f of ['id', 'name', 'unit', 'definition', 'source']) assert.ok(k[f], `${k.id}: ${f}`);
});

test('a bad import cannot bend the register: events that do not fit are ignored', () => {
  const at = (h) => `2026-11-06T${String(h).padStart(2, '0')}:00:00.000Z`;
  const e = (type, subject, data, h) => ({ type, subject, actorRole: 'coo', at: at(h), data });
  const d = docs.deriveDocuments([
    e('document.added', 'doc-00001', { kind: 'policy', title: 'Example policy', ownerRole: 'coo', reviewBy: '2027-01-01', placeId: 'Some words here', reference: 'not a code' }, 1),
    e('document.added', 'doc-00001', { kind: 'policy', title: 'Second add', ownerRole: 'coo', reviewBy: '2027-01-01' }, 2),
    e('document.approved', 'doc-00001', { version: 1 }, 3), // never sent for review
    e('document.version-drafted', 'doc-00001', { version: 2 }, 4), // version 1 not approved
    e('document.added', 'not-an-id', { kind: 'policy', title: 'X', ownerRole: 'coo' }, 5),
    e('document.added', 'doc-00002', { kind: 'policy', title: 'y'.repeat(500), ownerRole: 'coo' }, 6),
  ]);
  assert.equal(d.size, 1);
  const x = d.get('doc-00001');
  assert.equal(x.versions.length, 1); assert.equal(x.versions[0].status, 'draft'); assert.equal(x.versions[0].title, 'Example policy');
  assert.equal(x.placeId, null); assert.equal(x.versions[0].reference, null);
});
