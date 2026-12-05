// The controlled document register under the rules now on main (swarm 4 Dec, lane B):
//  - the witness rule (ospeli/ospeli#227) is for physical facts a person who was there saw. No
//    document command records one: sending for review, approving, retiring and linking are people-only
//    DECISIONS (agents: false, "refused: people only"), not observations, so none carries the witness
//    flag. Adding, drafting a version and setting a review date stay open to an agent's proposal.
//  - the upgrade path (ospeli/ospeli#226): the document events are new event types at the same export
//    version, so an older export still imports, every document read runs on it, and an export holding
//    document events imports again unchanged.
// A test pack opts in before the command layer loads, so the real registry and gate are used.
// Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { Core, EXPORT_VERSION } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { DOCUMENT_EVENT_TYPES } from '../../web/app/core/documents.js';

MODULE_PACKS.push({ id: 'testdocs-227', DOCUMENT_KINDS: [] });
const { runCommand, listCommands, commandByName, describeCommand, CommandError } = await import('../../web/app/core/commands.js');

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const DOC = () => listCommands().filter((c) => c.name.startsWith('ospeli_documents_')).map((c) => c.name);

// The decision per command (listed in the branch's issue). Changed only by a person's decision.
// review_return and undo added 4 Dec (core/document-2, #272 #273): taking a step back is a decision too.
const PEOPLE_ONLY_DECISIONS = ['ospeli_documents_approve', 'ospeli_documents_link', 'ospeli_documents_retire', 'ospeli_documents_review_return', 'ospeli_documents_review_send', 'ospeli_documents_undo'];
const AGENT_MAY_PROPOSE = ['ospeli_documents_add', 'ospeli_documents_review_date_set', 'ospeli_documents_version_draft'];

test('#227: no document command carries the witness flag; the people-only ones are decisions, refused as people only', () => {
  assert.ok(DOC().length > 0, 'the register is offered once a module opts in');
  for (const name of DOC()) assert.equal(commandByName(name).witness, undefined, `${name}: records no physical fact`);
  for (const name of PEOPLE_ONLY_DECISIONS) {
    const d = describeCommand(name);
    assert.equal(d.agentsMayCall, false, name);
    assert.equal(d.agentBehaviour, 'refused: people only', name);
  }
  for (const name of AGENT_MAY_PROPOSE) {
    const d = describeCommand(name);
    assert.equal(d.agentsMayCall, true, name);
    assert.match(d.agentBehaviour, /proposal for a person/, name);
  }
  assert.deepEqual(DOC().filter((n) => commandByName(n).kind === 'write').sort(), [...PEOPLE_ONLY_DECISIONS, ...AGENT_MAY_PROPOSE].sort(), 'every write is decided');
});

test('#226: the frozen v1 sample imports with the register offered; every document read runs on it', async () => {
  const file = JSON.parse(readFileSync(new URL('../fixtures/export-v1.json', import.meta.url), 'utf8'));
  assert.equal(file.version, 1);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  assert.deepEqual(await core.validateImport(file), []);
  await core.importData(file, 'ops-manager');
  const reads = DOC().filter((n) => commandByName(n).kind === 'read');
  assert.ok(reads.length >= 3);
  for (const name of reads) {
    const c = commandByName(name);
    try { await runCommand(core, name, structuredClone(c.example.input), human(c.roles[0])); } catch (err) {
      assert.ok(err instanceof CommandError, `${name} crashed on the v1 sample: ${err.stack}`);
    }
  }
  const list = await runCommand(core, 'ospeli_documents_list', { status: 'all' }, human('ops-manager'));
  assert.equal(list.total, 0, 'an old file holds no documents');
});

test('#226: an export holding every document event type imports again at the same version, unchanged', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  const run = (name, input, role = 'ops-manager') => runCommand(core, `ospeli_documents_${name}`, input, human(role));
  const { documentId } = await run('add', { kind: 'policy', title: 'Hand hygiene audit', ownerRole: 'ops-manager', reviewBy: '2027-06-30' });
  await run('review_send', { documentId, version: 1 });
  await run('approve', { documentId, version: 1 }, 'coo');
  await run('version_draft', { documentId });
  await run('review_send', { documentId, version: 2 });
  await run('approve', { documentId, version: 2 }, 'coo'); // supersedes version 1
  await run('review_date_set', { documentId, reviewBy: '2027-12-31' });
  await run('link', { documentId, placeId: 'ward-a1' });
  await run('version_draft', { documentId });
  await run('review_send', { documentId, version: 3 });
  await run('review_return', { documentId, version: 3, reason: 'Changes needed' }, 'coo');
  await run('link', { documentId, placeId: 'ward-b1' });
  await run('undo', { documentId, undo: 'linked', placeId: 'ward-b1' });
  await run('retire', { documentId, reason: 'No longer needed' }, 'coo');
  const out = await core.exportData();
  assert.equal(out.version, EXPORT_VERSION, 'the register does not move the export version, so no upgrade step is needed');
  assert.deepEqual([...new Set(out.events.map((e) => e.type).filter((t) => t.startsWith('document.')))].sort(), [...DOCUMENT_EVENT_TYPES].sort());
  const copy = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  assert.deepEqual(await copy.validateImport(structuredClone(out)), []);
  await copy.importData(structuredClone(out), 'ops-manager');
  const got = await runCommand(copy, 'ospeli_documents_get', { documentId }, human('ops-manager'));
  assert.equal(got.document?.status ?? got.status, 'retired');
});
