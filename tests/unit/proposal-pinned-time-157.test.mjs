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

// Since #227 a meal count and a waste collection are people only (a person who was there records
// them), so an agent can no longer propose either; the pinned time is still covered by the outage
// start below. A proposal queued before the rule is out of date at Accept: it cannot overwrite a day
// or a time a person recorded.
test('h2-1 (#227): an agent meal count is refused; one queued before the rule expires at Accept and does not overwrite the day a person recorded', async () => {
  const { core, run, advance } = await site();
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a2': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'meals-bot', role: 'ward-nurse', wards: ['ward-a2'], days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'ward-nurse', agent: 'meals-bot' };
  const input = { wardId: 'ward-a2', meal: 'breakfast', ordered: 19, delivered: 19, returned: 1 };
  await assert.rejects(run('ospeli_support_meals_record', input, bot), (e) => e.code === 'forbidden' && e.detail?.peopleOnly === true);
  assert.equal((await core.proposals()).length, 0, 'nothing queued');
  // An older proposal, queued on 6 Nov before the rule, for "today".
  const p = await core.propose(bot, 'ospeli_support_meals_record', { ...input, date: '2026-11-06' }, {});
  advance(20 * 60); // 10:00 on 7 Nov, site time
  await run('ospeli_support_meals_record', { wardId: 'ward-a2', meal: 'breakfast', ordered: 18, delivered: 18, returned: 2 }, 'ward-nurse');
  const n = await core.eventCount();
  const r = await run('ospeli_proposals_accept', { id: p.id }, 'ward-nurse');
  assert.equal(r.status, 'expired');
  assert.equal(await core.eventCount(), n, 'nothing was written');
  assert.equal((await core.events({ type: 'support.meals-recorded' })).at(-1).data.date, '2026-11-07', 'the day a person recorded stands');
});

test('#157 (#227): no meal proposal is queued for either day; a person records both days, each as its own record', async () => {
  const { core, run, advance } = await site();
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a2': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'meals-bot', role: 'ward-nurse', wards: ['ward-a2'], days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'ward-nurse', agent: 'meals-bot' };
  await assert.rejects(run('ospeli_support_meals_record', { wardId: 'ward-a2', meal: 'breakfast', ordered: 19, delivered: 19, returned: 1 }, bot), (e) => e.code === 'forbidden');
  await run('ospeli_support_meals_record', { wardId: 'ward-a2', meal: 'breakfast', ordered: 19, delivered: 19, returned: 1 }, 'ward-nurse');
  advance(20 * 60); // 7 Nov, site time
  await assert.rejects(run('ospeli_support_meals_record', { wardId: 'ward-a2', meal: 'breakfast', ordered: 18, delivered: 18, returned: 2 }, bot), (e) => e.code === 'forbidden');
  await run('ospeli_support_meals_record', { wardId: 'ward-a2', meal: 'breakfast', ordered: 18, delivered: 18, returned: 2 }, 'ward-nurse');
  assert.equal((await core.proposals()).length, 0);
  const days = (await core.events({ type: 'support.meals-recorded' })).slice(-2).map((e) => e.data.date);
  assert.deepEqual(days, ['2026-11-06', '2026-11-07']);
});

test('h2-2 (#227): an agent waste record is refused; one queued before the rule expires at Accept and writes nothing', async () => {
  const { core, run, advance } = await site();
  // Every ward: so the only reason left to refuse is that a person must have been there.
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true, 'ward-a2': true, 'ward-a3': true, 'ward-b1': true, 'ward-b2': true, 'ward-c1': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'waste-bot', role: 'estates-tech', wards: ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'], days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'estates-tech', agent: 'waste-bot' };
  const input = { placeId: 'bld-main-a', stream: 'sharps', outcome: 'missed', reason: 'did-not-come', minutesAgo: 30 };
  await assert.rejects(run('ospeli_facilities_waste_record', input, bot), (e) => e.code === 'forbidden' && e.detail?.peopleOnly === true);
  const p = await core.propose(bot, 'ospeli_facilities_waste_record', input, {});
  advance(10 * 60); // looked at ten hours later
  const n = await core.eventCount();
  const r = await run('ospeli_proposals_accept', { id: p.id }, 'estates-tech');
  assert.equal(r.status, 'expired');
  assert.equal(await core.eventCount(), n, 'nothing was written');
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
