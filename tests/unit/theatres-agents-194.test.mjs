// Theatres: where an agent's proposal belongs (#194 item 2, brought onto module/theatres by the merge of main at 1886e5f).
// Since that change a proposal made through the shared slot and patient-code commands records the place the list or
// the case is held at, not the first ward the every-ward gate named. These tests check the same for the theatres:
// the shared commands (cancel a case, close a case code) and the theatres' own command (late start reason).
// Synthetic example hospital only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';

const OFFSET = -240;
const MIN = 60e3;
const TODAY = '2026-11-06';
const PLACE = 'dept-theatres';
const human = (role) => ({ type: 'human', role });
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * MIN).toISOString();
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

// A site with the example hospital's places, a list today at 08:00 in the theatres (not a ward), three cases,
// and an agent allowed on every ward with the theatre coordinator's role.
async function site() {
  const end = at(TODAY, '08:30');
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules: false });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  const plan = await run('ospeli_slots_session_plan', { sessionType: 'theatre-2', service: 'general-surgery', placeId: PLACE, date: TODAY, start: '08:00', minutes: 240, capacity: 4, runByRole: 'theatre-coordinator' }, 'theatre-coordinator');
  const cases = [];
  for (let i = 1; i <= 3; i++) {
    const { code } = await run('ospeli_codes_open', { kind: 'theatre-case', service: 'general-surgery', source: 'referral', placeId: PLACE, ...(i > 1 ? { again: true } : {}) }, 'theatre-coordinator');
    const { appointmentId } = await run('ospeli_slots_book', { sessionId: plan.sessionId, visitOrder: i, code, slotType: 'case', bookedFrom: 'referral' }, 'theatre-coordinator');
    cases.push({ code, appointmentId });
  }
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'theatre-bot', role: 'theatre-coordinator', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'theatre-coordinator', agent: 'theatre-bot' };
  assert.notEqual((await core.getEntity(PLACE))?.type, 'ward', 'the example theatres are not a ward');
  return { core, run, bot, sessionId: plan.sessionId, cases };
}

test('an agent\'s cancellation of a theatre case records the theatres\' own place, not a ward (#194 item 2)', async () => {
  const { run, bot, cases } = await site();
  const p = await run('ospeli_slots_cancel', { appointmentId: cases[2].appointmentId, by: 'site', reason: 'List ran out of time' }, bot);
  assert.equal(p.status, 'proposed');
  assert.deepEqual([p.proposal.placeId, p.proposal.wardId], [PLACE, null], 'the proposal names the theatres, and no ward');
  // The same in the list the theatre coordinator reads, and the answer matches its schema.
  const list = await run('ospeli_proposals_list', { status: 'pending' }, 'theatre-coordinator');
  out('ospeli_proposals_list', list);
  const mine = list.proposals.find((x) => x.id === p.proposal.id);
  assert.ok(mine, 'the coordinator sees the proposal');
  assert.deepEqual([mine.placeId, mine.wardId], [PLACE, null]);
  // A person still decides: accepted by the coordinator, the case is cancelled.
  await run('ospeli_proposals_accept', { id: p.proposal.id }, 'theatre-coordinator');
  const l = (await run('ospeli_theatres_today', {}, 'theatre-coordinator')).lists.find((x) => x.cases.some((c) => c.appointmentId === cases[2].appointmentId));
  assert.equal(l.cases.find((c) => c.appointmentId === cases[2].appointmentId).state, 'cancelled');
});

test('an agent\'s close of a theatre case code records the place the code is held at (#194 item 2)', async () => {
  const { run, bot } = await site();
  const { code } = await run('ospeli_codes_open', { kind: 'theatre-case', service: 'general-surgery', source: 'referral', placeId: PLACE, again: true }, 'theatre-coordinator');
  const reason = commandByName('ospeli_codes_close').input.properties.reason.enum[0];
  const c = await run('ospeli_codes_close', { code, reason }, bot);
  assert.equal(c.status, 'proposed');
  assert.deepEqual([c.proposal.placeId, c.proposal.wardId], [PLACE, null]);
});

test('an agent\'s late start reason (the theatres\' own command) records the list\'s place, not the first ward the gate named (#194 item 2)', async () => {
  const { core, run, bot, sessionId } = await site();
  const firstWard = (await core.listEntities('ward'))[0]?.id;
  const p = await run('ospeli_theatres_late_start_record', { sessionId, reason: 'Kit not ready' }, bot);
  assert.equal(p.status, 'proposed');
  assert.notEqual(p.proposal.wardId, firstWard, `the proposal is not filed under ward ${firstWard}, which has nothing to do with the theatres`);
  assert.deepEqual([p.proposal.placeId, p.proposal.wardId], [PLACE, null], 'the proposal names the theatres, and no ward');
});
