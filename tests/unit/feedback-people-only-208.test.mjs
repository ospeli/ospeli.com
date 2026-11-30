// Issue #208 item 5, first part (Expert panel, 29 Nov): an agent cannot know that a record went to
// clinical review, came back, or is finished. Those three steps of ospeli_experience_record_update
// (clinical-review, clinical-return, close) are people only: an agent's call is refused with the
// core's "People only" words and nothing is queued. The other steps still wait as proposals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

const END = '2026-11-06T18:00:00.000Z';
const UPD = 'ospeli_experience_record_update';
const human = (role) => ({ type: 'human', role });
const bot = { type: 'agent', role: 'patient-liaison', agent: 'feedback-bot' };
const run = (core, name, input, role) => runCommand(core, name, input, human(role));
const code = (c, re) => (err) => err instanceof CommandError && err.code === c && (!re || re.test(err.message));

async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadHospital(core, { end: END });
  t += 60e3;
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run(core, 'ospeli_agents_add', { name: 'feedback-bot', role: 'patient-liaison', wards, days: 30 }, 'coo');
  return core;
}
const pending = async (core) => (await core.proposals()).filter((p) => p.status === 'pending').length;

test('#208: an agent cannot mark a record as passed to clinical review, back from it, or closed; nothing is queued', async () => {
  const core = await site();
  const made = await run(core, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting' }, 'receptionist');
  const id = made.recordId;
  const n = (await core.events()).length;
  const p0 = await pending(core);
  await assert.rejects(runCommand(core, UPD, { recordId: id, step: 'clinical-review' }, bot), code('forbidden', /People only/));
  await assert.rejects(runCommand(core, UPD, { recordId: id, step: 'close', outcome: 'withdrawn' }, bot), code('forbidden', /People only/));
  // A person passes it on; the agent cannot say it came back.
  await run(core, UPD, { recordId: id, step: 'clinical-review' }, 'patient-liaison');
  await assert.rejects(runCommand(core, UPD, { recordId: id, step: 'clinical-return' }, bot), code('forbidden', /People only/));
  assert.equal(await pending(core), p0, 'nothing queued for a person');
  assert.equal((await core.events()).length, n + 1, 'only the person\'s step was written');
  // The other steps still wait as a proposal.
  const p = await runCommand(core, UPD, { recordId: id, step: 'acknowledge', channel: 'email' }, bot);
  assert.equal(p.status, 'proposed');
  // People still do all three.
  await run(core, UPD, { recordId: id, step: 'clinical-return' }, 'patient-liaison');
  await run(core, 'ospeli_proposals_decline', { id: p.proposal.id, reason: 'Not needed' }, 'patient-liaison');
  await run(core, UPD, { recordId: id, step: 'close', outcome: 'withdrawn' }, 'patient-liaison');
  assert.equal((await run(core, 'ospeli_experience_record_get', { recordId: id }, 'patient-liaison')).record.stage, 'closed');
});

test('#208: the command list tells agents which steps are people only', async () => {
  const { readFileSync } = await import('node:fs');
  const cmds = JSON.parse(readFileSync(new URL('../../web/app/api/commands.json', import.meta.url), 'utf8')).commands;
  const upd = cmds.find((c) => c.name === UPD);
  assert.match(upd.summary, /clinical-review, clinical-return and close are people only/);
});
