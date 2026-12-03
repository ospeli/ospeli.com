// ospeli/ospeli#157: an agent's "today" or "minutes ago" is pinned when it proposes, not worked out
// again when a person accepts. Tests h2-1 and h2-2 are from the review (21 Nov). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand } from '../../web/app/core/commands.js';

const END = '2026-11-06T18:00:00.000Z'; // 14:00 at the example hospital (UTC-4)
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  // Loading ticks this test clock on by hours (to past midnight, site time); start the story at END,
  // 14:00 on 6 Nov, as the comments below say. Without this both days were 7 Nov and h2-1 proved nothing.
  t = Date.parse(END);
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}

test('h2-1: an agent meal count proposed without a date is recorded for the day it was proposed, not the day it is accepted', async () => {
  const { core, run, advance } = await site();
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a2': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'meals-bot', role: 'ward-nurse', wards: ['ward-a2'], days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'ward-nurse', agent: 'meals-bot' };
  // Proposed on 6 Nov (site time) for "today".
  const p = await run('ospeli_support_meals_record', { wardId: 'ward-a2', meal: 'breakfast', ordered: 19, delivered: 19, returned: 1 }, bot);
  assert.equal(p.status, 'proposed');
  // A person records 7 Nov's breakfast the next morning, then accepts the waiting proposal.
  advance(20 * 60); // 10:00 on 7 Nov, site time
  await run('ospeli_support_meals_record', { wardId: 'ward-a2', meal: 'breakfast', ordered: 18, delivered: 18, returned: 2 }, 'ward-nurse');
  const r = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'ward-nurse');
  const last = (await core.events({ type: 'support.meals-recorded' })).at(-1);
  assert.equal(last.data.date, '2026-11-06', `the proposal about 6 Nov was saved for ${last.data.date} (accept status ${r.status}, replaced=${r.result?.replaced}), overwriting the day a person had just recorded`);
});

test('#157: the meal proposal keeps its day in the stored input (so the card can show it) and two days are two targets', async () => {
  const { core, run, advance } = await site();
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a2': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'meals-bot', role: 'ward-nurse', wards: ['ward-a2'], days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'ward-nurse', agent: 'meals-bot' };
  const a = await run('ospeli_support_meals_record', { wardId: 'ward-a2', meal: 'breakfast', ordered: 19, delivered: 19, returned: 1 }, bot);
  assert.equal(a.proposal.input.date, '2026-11-06', 'the stored proposal names the day it is about');
  advance(20 * 60); // 7 Nov, site time
  // Breakfast for 7 Nov is a different meal record: not refused as the same target as 6 Nov's.
  const b = await run('ospeli_support_meals_record', { wardId: 'ward-a2', meal: 'breakfast', ordered: 18, delivered: 18, returned: 2 }, bot);
  assert.equal(b.status, 'proposed');
  assert.equal(b.proposal.input.date, '2026-11-07');
  assert.equal((await core.proposals()).filter((p) => p.status === 'pending').length, 2);
});

test('h2-2: an agent waste record with minutesAgo keeps the time the agent meant, however late it is accepted', async () => {
  const { core, run, advance } = await site();
  // Every ward: a building or a department is outside any ward, and only an agent allowed on every ward may propose there (#126, 3 Dec).
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true, 'ward-a2': true, 'ward-a3': true, 'ward-b1': true, 'ward-b2': true, 'ward-c1': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'waste-bot', role: 'estates-tech', wards: ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'], days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'estates-tech', agent: 'waste-bot' };
  const proposedAt = Date.parse(core.now());
  const p = await run('ospeli_facilities_waste_record', { placeId: 'bld-main-a', stream: 'sharps', outcome: 'missed', reason: 'did-not-come', minutesAgo: 30 }, bot);
  assert.equal(p.status, 'proposed');
  advance(10 * 60); // accepted ten hours later
  const r = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'estates-tech');
  assert.equal(r.status, 'accepted');
  const meant = proposedAt - 30 * MIN;
  const got = Date.parse(r.result.at);
  assert.ok(Math.abs(got - meant) < 5 * MIN, `the miss the agent saw 30 min before proposing was saved ${Math.round((got - meant) / MIN)} min later than that`);
});

test('#157: an agent outage start with startedMinutesAgo keeps the time the agent meant', async () => {
  const { core, run, advance } = await site();
  // Every ward: a building or a department is outside any ward, and only an agent allowed on every ward may propose there (#126, 3 Dec).
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true, 'ward-a2': true, 'ward-a3': true, 'ward-b1': true, 'ward-b2': true, 'ward-c1': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'power-bot', role: 'estates-tech', wards: ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'], days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'estates-tech', agent: 'power-bot' };
  const proposedAt = Date.parse(core.now());
  const p = await run('ospeli_facilities_outage_start', { utility: 'water', placeId: 'bld-main-a', cause: 'not-known', startedMinutesAgo: 60 }, bot);
  assert.equal(p.status, 'proposed', JSON.stringify(p));
  advance(3 * 60);
  const r = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'estates-tech');
  assert.equal(r.status, 'accepted', r.message);
  const got = Date.parse(r.result.startedAt);
  assert.ok(Math.abs(got - (proposedAt - 60 * MIN)) < 5 * MIN, `saved ${Math.round((got - (proposedAt - 60 * MIN)) / MIN)} min later than the agent meant`);
});

test('#157: a person\'s own waste record with minutesAgo is still timed from now', async () => {
  const { core, run } = await site();
  const before = Date.parse(core.now());
  const r = await run('ospeli_facilities_waste_record', { placeId: 'bld-main-a', stream: 'sharps', outcome: 'missed', reason: 'did-not-come', minutesAgo: 30 }, 'estates-tech');
  assert.equal(r.status, 'done');
  assert.ok(Math.abs(Date.parse(r.result?.at ?? r.at) - (before - 30 * MIN)) < 5 * MIN);
});
