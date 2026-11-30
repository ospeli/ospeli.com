// Security and audit, 30 Nov (night 9). On 30 Nov the cleaning audit became people only ("an audit
// is something a person looked at", #209 item 5), and so did three steps of a feedback record (#208
// item 5). A proposal an agent queued before that change still waited for a person, and one tap on
// "Accept" recorded the agent's audit, or closed the complaint, as the person's own. The rule a
// command has today must hold for a proposal queued under yesterday's rule: such a proposal is
// out of date, nothing is written, and the person is told to do it themselves on screen.
// The older proposal is put in the queue the way the core queues one (core.propose), which is how a
// device that was upgraded overnight would hold it. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

const END = '2026-11-06T18:00:00.000Z';
const human = (role) => ({ type: 'human', role });

async function site(name, role) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name, role, wards, days: 30 }, human('coo'));
  return core;
}

test('a proposal for a command that has since become people only is out of date: accepting it writes nothing', async () => {
  const core = await site('audit-bot', 'support-supervisor');
  const bot = { type: 'agent', role: 'support-supervisor', agent: 'audit-bot' };
  const input = { locationId: 'ward-a1', riskCategory: 'high', passed: ['floor'], failed: ['bins'] };
  const p = await core.propose(bot, 'ospeli_support_audit_record', input, { wardId: 'ward-a1' });
  const events = (await core.events()).length;
  const out = await runCommand(core, 'ospeli_proposals_accept', { id: p.id }, human('support-supervisor'));
  assert.equal(out.status, 'expired', 'the agent\'s audit is not recorded as the person\'s');
  assert.match(out.message, /people only/i);
  assert.equal((await core.events()).length, events, 'nothing was written');
  assert.equal((await core.proposals()).find((x) => x.id === p.id).status, 'expired', 'it does not stay in the queue');
});

test('the same for a step that has since become people only: an agent\'s "close" is not accepted', async () => {
  const core = await site('feedback-bot', 'patient-liaison');
  const bot = { type: 'agent', role: 'patient-liaison', agent: 'feedback-bot' };
  const made = await runCommand(core, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting' }, human('receptionist'));
  const p = await core.propose(bot, 'ospeli_experience_record_update', { recordId: made.recordId, step: 'close', outcome: 'withdrawn' }, {});
  const out = await runCommand(core, 'ospeli_proposals_accept', { id: p.id }, human('patient-liaison'));
  assert.equal(out.status, 'expired');
  assert.match(out.message, /people only/i);
  assert.notEqual((await runCommand(core, 'ospeli_experience_record_get', { recordId: made.recordId }, human('patient-liaison'))).record.stage, 'closed');
  // A step an agent may still propose is accepted as before.
  const ok = await runCommand(core, 'ospeli_experience_record_update', { recordId: made.recordId, step: 'acknowledge', channel: 'email' }, bot);
  assert.equal((await runCommand(core, 'ospeli_proposals_accept', { id: ok.proposal.id }, human('patient-liaison'))).status, 'accepted');
});
