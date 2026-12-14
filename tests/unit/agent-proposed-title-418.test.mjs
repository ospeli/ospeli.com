// Security read, 7 Dec (h1). core/action-commands.js says "The audit trail keeps ids and picks only,
// never the title", and a person's ospeli_actions_create keeps the title out of the trail. An
// agent's proposal of the same command is audited by Core.propose as "agent.proposed" with the
// whole input, so the title (typed text, and with notAName: true text the agent itself said is not
// a name) goes into the chained, permanent trail. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName } from '../../web/app/core/commands.js';

const END = '2026-11-08T12:00:00.000Z';
const coo = { type: 'human', role: 'coo' };

test('an agent\'s proposed action keeps its typed title out of the audit trail, as a person\'s does', { skip: !commandByName('ospeli_actions_create') }, async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const every = (await core.listEntities('ward')).map((w) => w.id);
  const role = commandByName('ospeli_actions_create').roles[0];
  await runCommand(core, 'ospeli_agents_add', { name: 'site-helper', role, wards: every, days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(every.map((w) => [w, true])) }, coo);
  const bot = { type: 'agent', role, agent: 'site-helper' };
  // Synthetic words the name check asks about; the agent says "not a name" and they pass.
  const title = 'Ask Example Placeholder to move the drip stands';
  const input = { ...structuredClone(commandByName('ospeli_actions_create').example.input), title, notAName: true };
  const out = await runCommand(core, 'ospeli_actions_create', input, bot);
  assert.equal(out.status, 'proposed');
  const hits = (await core.auditLog()).filter((e) => JSON.stringify(e.detail ?? {}).includes('Example Placeholder'));
  assert.deepEqual(hits.map((e) => e.action), [], 'the agent\'s typed title is in the audit trail');
});

test('#418 item 1: trailInput keeps ids, picks, times and numbers, and writes typed text as "(text)"', async () => {
  const { trailInput } = await import('../../web/app/core/commands.js');
  const cmd = { input: { properties: { wardId: { type: 'string', pattern: '^[a-z0-9-]+$' }, kind: { type: 'string', enum: ['a', 'b'] }, at: { type: 'string', format: 'date-time' }, title: { type: 'string' }, n: { type: 'integer' } } } };
  assert.deepEqual(trailInput(cmd, { wardId: 'ward-a1', kind: 'a', at: '2026-11-08T10:00:00Z', title: 'Ask someone', n: 3, extra: 'typed' }),
    { wardId: 'ward-a1', kind: 'a', at: '2026-11-08T10:00:00Z', title: '(text)', n: 3, extra: '(text)' });
});
