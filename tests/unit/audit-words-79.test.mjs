// Issue ospeli/ospeli#79: the words about the audit trail say what the check proves and no more.
// Part 1 (13 Nov) removed "so edits show up", "Intact", "append-only" and friends; scripts/check.py
// guards those. This file holds the sentences that still said a little more than the code does
// (4 Dec): each test first shows what the code actually does, then checks the words say that.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { trailMark, checkTrailMark } from '../../web/app/core/audit.js';
import { runCommand } from '../../web/app/core/commands.js';
import { loadHospital } from './hospital-clock.mjs';

const END = '2026-11-08T12:00:00.000Z';
const read = (p) => readFileSync(new URL(`../../web/${p}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const dataPage = read('app/modules/data.js');
const agentsPage = read('app/modules/agents.js');
const frontPage = read('index.html') + read('areas/index.html') + read('privacy/index.html'); // the overview moved here, 25 Dec 2026

async function hospital() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  return core;
}

test('#79: the self-check does not cover the event log, and the Data page says so', async () => {
  const core = await hospital();
  const [first] = await core.db.getAll('events');
  await core.db.put('events', { ...first, subject: 'changed-on-purpose' });
  const res = await core.auditCheck();
  assert.equal(res.ok, true, 'an edited event leaves the audit self-check passing');
  assert.ok(/event log, which this self-check does not cover/.test(dataPage),
    'the Data page must say the self-check does not cover the event log');
});

test('#79: a trail mark covers only the entries up to the mark, and the Data page says so', async () => {
  const core = await hospital();
  for (let i = 0; i < 4; i += 1) await core.record('coo', 'role.changed', null, { to: 'coo' });
  const log = await core.auditLog();
  const mark = trailMark(log.slice(0, log.length - 2));
  const shortened = log.slice(0, log.length - 1); // the newest entry removed: after the mark
  assert.equal((await checkTrailMark(shortened, mark)).result, 'same', 'removing entries after the mark is not seen');
  assert.ok(!/shows a rewritten or shortened history/.test(dataPage),
    'the Data page must not say a mark shows any rewritten or shortened history');
  assert.ok(/only for the entries up to that mark/.test(dataPage), 'say the mark covers only entries up to it');
  assert.ok(/says nothing about entries added after it, or about the event log/.test(dataPage), 'say what the mark does not cover');
});

test('#79: a refusal repeated within a minute is not its own row, and the Agents page says so', async () => {
  const core = await hospital();
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, { type: 'human', role: 'coo' });
  const before = (await core.auditLog()).filter((e) => e.action === 'agent.refused').length;
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(runCommand(core, 'ospeli_beds_board', {}, { type: 'agent', role: 'bed-manager', agent: 'not-listed-bot' }));
  }
  const rows = (await core.auditLog()).filter((e) => e.action === 'agent.refused').length - before;
  assert.equal(rows, 1, 'three tries within a minute make one row');
  assert.doesNotMatch(agentsPage, /Each try is in the audit trail\./, 'repeats within a minute are not each a row');
  assert.doesNotMatch(agentsPage, /Every agent read, suggestion and refused call is in the audit trail/, 'repeats within a minute are not each a row');
  assert.ok(/The same refusal again within a minute is not a new row: it is counted, and the count goes on the next row for it\./.test(agentsPage), 'the Agents page must say how repeats are counted');
});

test('#79: the front page does not say the record proves what changed', () => {
  assert.ok(!/prove what changed/.test(frontPage), 'the record does not prove what changed');
  assert.ok(/It catches accidental damage\. It cannot prove that nobody changed the record on purpose\./.test(frontPage), 'Data and privacy says what the check does and does not show');
});
