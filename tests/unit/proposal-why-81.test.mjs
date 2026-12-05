// ospeli/ospeli#81 point 1: an agent's proposal says why, and what made it (a rule, a model and its
// version). The person sees both before deciding; the trail keeps the source and the proposal id,
// never the reason's words. Older proposals without them still load and say so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core, checkProposalWhy, proposalWhy, PROPOSAL_REASON_MAX, NO_REASON } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, commandByName, describeCommand, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { buildOpenApi } from '../../tools/ospeli-server/openapi.mjs';
import { listCommands } from '../../web/app/core/commands.js';

const END = '2026-11-06T18:00:00.000Z';
const clockFrom = (iso) => { let t = Date.parse(iso); return () => new Date(t += 1000); };
const human = (role) => ({ type: 'human', role });
const agent = (role = 'bed-manager', name = 'flow-bot') => ({ type: 'agent', role, agent: name });
const invalid = (re) => (err) => err instanceof CommandError && err.code === 'invalid-input' && (!re || re.test(err.message));
const RULE = { kind: 'rule', ruleId: 'free-longest', version: '3' };
const WHY = 'Bed has been free longest';

async function setup() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: clockFrom(END) });
  await loadSyntheticHospital(core, { end: END });
  const all = await runCommand(core, 'ospeli_beds_board', {}, human('bed-manager'));
  const ward = all.wards.find((w) => w.counts.available >= 1).id;
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { [ward]: true } }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'flow-bot', role: 'bed-manager', wards: [ward], days: 30 }, human('coo'));
  const board = await runCommand(core, 'ospeli_beds_board', {}, agent());
  const bed = board.beds.find((b) => b.state === 'available');
  const wait = all.waiting.find((w) => !w.allocatedBed);
  return { core, pair: { bedId: bed.id, encounter: wait.encounter } };
}
const pending = async (core) => (await core.proposals()).filter((p) => p.status === 'pending').length;

test('#81: a reason and source are kept with the proposal, shown to people, and checked against the schema', async () => {
  const { core, pair } = await setup();
  const out = await runCommand(core, 'ospeli_beds_allocate', pair, agent(), { reason: `  ${WHY}  `, source: RULE });
  assert.equal(out.status, 'proposed');
  assert.equal(out.proposal.why, WHY, 'kept, trimmed');
  assert.deepEqual(out.proposal.source, RULE);
  const list = await runCommand(core, 'ospeli_proposals_list', { status: 'pending' }, human('bed-manager'));
  assert.equal(list.proposals[0].why, WHY);
  assert.deepEqual(list.proposals[0].source, RULE);
  assert.deepEqual(validate(commandByName('ospeli_proposals_list').output, list, 'output'), []);
  assert.match(describeCommand('ospeli_proposals_list').freeText, /reason an agent typed/, 'the list warns that why is text from an agent');
});

test('#81: the reason is bounded, must be plain text, and goes through the typed-text check', async () => {
  const { core, pair } = await setup();
  const send = (why) => runCommand(core, 'ospeli_beds_allocate', pair, agent(), why);
  await assert.rejects(send({ reason: 'x'.repeat(PROPOSAL_REASON_MAX + 1) }), invalid(/280/));
  await assert.rejects(send({ reason: '   ' }), invalid(/cannot be empty/));
  await assert.rejects(send({ reason: 42 }), invalid());
  await assert.rejects(send({ reason: 'Free <script>' }), invalid(/plain text/));
  await assert.rejects(send({ reason: 'Free\u0007bed' }), invalid(/plain text/));
  await assert.rejects(send({ reason: 'Call 07700 900123 about it' }), invalid(/reason looks like it holds/));
  await assert.rejects(send({ reason: 'Dr Placeholder asked for it' }), invalid(/reason looks like it names a person/));
  assert.equal(await pending(core), 0, 'nothing was queued');
  // Exactly at the limit is fine.
  const ok = await send({ reason: 'a'.repeat(PROPOSAL_REASON_MAX) });
  assert.equal(ok.proposal.why.length, PROPOSAL_REASON_MAX);
});

test('#81: a possible name asks first; reasonNotAName lets a plain sentence through', () => {
  const reason = 'Asked by Morgan for the side room';
  assert.throws(() => checkProposalWhy({ reason }), (err) => invalid(/reasonNotAName/)(err) && err.detail.confirm === 'notAName');
  assert.equal(checkProposalWhy({ reason, notAName: true }).why, reason);
  // A titled name is refused whatever the flag says.
  assert.throws(() => checkProposalWhy({ reason: 'Dr Placeholder asked for it', notAName: true }), invalid(/names a person/));
});

test('#81: reasonNotAName gets a plain sentence queued end to end', async () => {
  const { core, pair } = await setup();
  const reason = 'Asked by Morgan for the side room';
  await assert.rejects(runCommand(core, 'ospeli_beds_allocate', pair, agent(), { reason }), invalid(/reasonNotAName/));
  assert.equal(await pending(core), 0, 'nothing was queued before the agent confirmed');
  const out = await runCommand(core, 'ospeli_beds_allocate', pair, agent(), { reason, reasonNotAName: true, source: RULE });
  assert.equal(out.status, 'proposed');
  assert.equal(out.proposal.why, reason);
  assert.ok(!JSON.stringify(await core.auditLog()).includes('Morgan'), 'the reason\'s words never reach the trail');
});

test('#81: source is validated: known kinds, bounded strings, unknown keys refused', async () => {
  const { core, pair } = await setup();
  const send = (source) => runCommand(core, 'ospeli_beds_allocate', pair, agent(), { reason: WHY, source });
  await assert.rejects(send('rule'), invalid(/source must be an object/));
  await assert.rejects(send([]), invalid(/source must be an object/));
  await assert.rejects(send({ kind: 'oracle' }), invalid(/source.kind must be one of/));
  await assert.rejects(send({ kind: 'rule', ruleId: 'a', secret: 'x' }), invalid(/not known: secret/));
  await assert.rejects(send({ kind: 'rule' }), invalid(/ruleId/));
  await assert.rejects(send({ kind: 'model' }), invalid(/source.model/));
  await assert.rejects(send({ kind: 'model', model: 'bed ranker' }), invalid(/no spaces/));
  await assert.rejects(send({ kind: 'model', model: 'm', version: 'v'.repeat(41) }), invalid(/up to 40/));
  await assert.rejects(send({ kind: 'script', agentName: 7 }), invalid());
  assert.equal(await pending(core), 0, 'nothing was queued');
  for (const source of [{ kind: 'model', model: 'bed-ranker', version: '2026.11.3' }, { kind: 'script', agentName: 'night-helper' }, { kind: 'person-forwarded' }]) {
    assert.deepEqual(checkProposalWhy({ reason: WHY, source }).source, source);
  }
});

test('#81: a dry run checks the reason too, and a refusal leaves only fixed words in the trail', async () => {
  const { core, pair } = await setup();
  const secret = 'Call 07700 900123 about it';
  await assert.rejects(runCommand(core, 'ospeli_beds_allocate', pair, agent(), { dryRun: true, reason: secret }), invalid());
  await assert.rejects(runCommand(core, 'ospeli_beds_allocate', pair, agent(), { reason: WHY, source: { kind: 'nope' } }), invalid());
  const log = await core.auditLog();
  const refused = log.filter((e) => e.action === 'agent.refused');
  assert.ok(refused.some((e) => e.detail.reason === 'personal-detail'));
  assert.ok(refused.some((e) => e.detail.reason === 'source-invalid' && /source/.test(e.detail.why)));
  assert.ok(!JSON.stringify(log).includes('07700'), 'the typed reason never reaches the trail');
});

test('#81: the trail records the source and the proposal id, never the reason\'s words', async () => {
  const { core, pair } = await setup();
  const out = await runCommand(core, 'ospeli_beds_allocate', pair, agent(), { reason: WHY, source: RULE });
  const proposed = (await core.auditLog()).find((e) => e.action === 'agent.proposed');
  assert.equal(proposed.target, out.proposal.id);
  assert.equal(proposed.detail.reasonGiven, true);
  assert.deepEqual(proposed.detail.source, RULE);
  await runCommand(core, 'ospeli_proposals_decline', { id: out.proposal.id, reason: 'Not needed' }, human('bed-manager'));
  const declined = (await core.auditLog()).find((e) => e.action === 'agent.proposal-declined');
  assert.equal(declined.target, out.proposal.id, 'the decision names the proposal it was about');
  assert.deepEqual(declined.detail.source, RULE);
  assert.equal(declined.detail.reason, 'Not needed', 'the person\'s reason, not the agent\'s');
  const back = (await core.proposals()).find((p) => p.id === out.proposal.id);
  assert.equal(back.why, WHY, 'the agent\'s reason is still with the proposal after the decision');
  assert.ok(!JSON.stringify(await core.auditLog()).includes(WHY), 'the agent\'s words are not in the trail');
  assert.deepEqual(await core.verifyAudit(), { ok: true });
});

test('#81: a write without a reason is still queued in this release, and says so', async () => {
  const { core, pair } = await setup();
  const out = await runCommand(core, 'ospeli_beds_allocate', pair, agent());
  assert.equal(out.status, 'proposed');
  assert.equal('why' in out.proposal, false, 'nothing is stored for a reason not sent');
  assert.equal((await core.auditLog()).find((e) => e.action === 'agent.proposed').detail.reasonGiven, false);
  assert.equal(proposalWhy(out.proposal).why, NO_REASON);
  assert.match(NO_REASON, /^No reason given \(older proposal/);
  // The rule a later release switches on: refused, saying what to send.
  assert.throws(() => checkProposalWhy({}, { required: true }), invalid(/needs a reason.*"reason": "Bed has been free longest"/));
});

test('#81: an older proposal without why or source still loads, lists, decides and shows "No reason given (older proposal…)"', async () => {
  const { core, pair } = await setup();
  const out = await runCommand(core, 'ospeli_beds_allocate', pair, agent(), { reason: WHY, source: RULE });
  // As stored before #81: no why, no source.
  await core.updateMeta('agent-proposals', (list) => list.map(({ why, source, ...p }) => p), []);
  const list = await runCommand(core, 'ospeli_proposals_list', { status: 'pending' }, human('bed-manager'));
  assert.equal(list.proposals.length, 1);
  assert.equal('why' in list.proposals[0], false);
  assert.deepEqual(validate(commandByName('ospeli_proposals_list').output, list, 'output'), []);
  assert.deepEqual(proposalWhy(list.proposals[0]), { why: NO_REASON, from: null });
  assert.match(proposalWhy(list.proposals[0]).why, /^No reason given \(older proposal/);
  const done = await runCommand(core, 'ospeli_proposals_accept', { id: out.proposal.id }, human('bed-manager'));
  assert.equal(done.status, 'accepted');
  assert.equal('source' in (await core.auditLog()).at(-1).detail, false);
});

test('#81: the card words: "Why: …" and "From: rule … / model … version …"', () => {
  assert.deepEqual(proposalWhy({ why: WHY, source: RULE }), { why: `Why: ${WHY}`, from: 'From: rule free-longest version 3' });
  assert.equal(proposalWhy({ why: WHY, source: { kind: 'model', model: 'bed-ranker', version: '1.2' } }).from, 'From: model bed-ranker version 1.2');
  assert.equal(proposalWhy({ why: WHY, source: { kind: 'script', agentName: 'night-helper' } }).from, 'From: script night-helper');
  assert.equal(proposalWhy({ why: WHY, source: { kind: 'person-forwarded' } }).from, 'From: a person\'s request, passed on by the agent');
  assert.equal(proposalWhy({ why: WHY }).from, null);
  // The card draws these lines for every proposal, before Accept and Decline.
  const src = readFileSync(new URL('../../web/app/modules/proposals.js', import.meta.url), 'utf8');
  const item = src.slice(src.indexOf("h('li', { class: 'proposal-item'"));
  assert.ok(item.indexOf('proposalWhy(p).why') > 0 && item.indexOf('proposalWhy(p).why') < item.indexOf('proposal-yes'), 'the reason is drawn above Accept');
  assert.ok(item.indexOf('proposalWhy(p).from') > 0 && item.indexOf('proposalWhy(p).from') < item.indexOf('proposal-yes'), 'the source is drawn above Accept');
});

test('#81: the OpenAPI body of an agent write takes reason, source and reasonNotAName; a read and a people-only command do not', () => {
  const api = buildOpenApi(listCommands());
  const body = (name) => api.paths[`/api/v1/commands/${name}`].post.requestBody.content['application/json'].schema;
  const w = body('ospeli_beds_allocate');
  assert.equal(w.additionalProperties, false);
  assert.equal(w.properties.reason.maxLength, PROPOSAL_REASON_MAX);
  assert.equal(w.properties.source.additionalProperties, false);
  assert.deepEqual(w.properties.source.properties.kind.enum, ['rule', 'model', 'script', 'person-forwarded']);
  assert.ok(Object.values(w.properties.source.properties).filter((p) => p.type === 'string' && !p.enum).every((p) => p.maxLength && p.pattern));
  assert.equal(w.properties.reasonNotAName.type, 'boolean');
  assert.equal(body('ospeli_beds_find_free').properties.reason, undefined);
  assert.equal(body('ospeli_proposals_accept').properties.reason, undefined);
});
