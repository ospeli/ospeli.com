// Staffing and rosters (module staffing, area C1): the module's commands without the screen, every
// refusal, attack tests (a role outside the list, a made-up id, a person's details in a field, a
// field the command does not know), an agent's write waiting for a person, the guide and its switch,
// marking a gap covered on a counted shift through the shared roster, and the synthetic history.
// The measures are recomputed by hand in staffing-kpis.test.mjs. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/staffing/commands.js';
import { deriveStaffing, GAP_EVENT_TYPES, coverFromGaps, countInput } from '../../web/app/modules/staffing/logic.js';
import { ROSTER_EVENT_TYPES } from '../../web/app/core/rosters.js';

const END = '2026-11-06T18:00:00.000Z'; // Friday 14:00 at the example site (UTC-4)
const TODAY = '2026-11-06';
const TOMORROW = '2026-11-07';
const human = (role) => ({ type: 'human', role });
const agent = (role, name) => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
// "name" alone is a place's name in a read; a person's would need one of these keys.
const PERSON = /"(staffName|staffId|firstName|lastName|fullName|employee\w*|phone|mobile|email|person|who)"\s*:/i;

// A site with no module history, and Ward A1 and the emergency department planned by the unit
// manager through the shared roster commands, as a person would on screen.
async function site({ modules = false } = {}) {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules });
  const run = async (name, input, who) => {
    const out = await runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
    if (out.status !== 'proposed') assert.deepEqual(validate(commandByName(name).output, out), [], `${name}: answer matches its schema`);
    return out;
  };
  if (!modules) {
    for (const [team, placeId, shift, roles] of [
      ['ward-nursing', 'ward-a1', 'day', [{ staffRole: 'registered-nurse', needed: 4 }, { staffRole: 'nursing-assistant', needed: 2 }]],
      ['ward-nursing', 'ward-a1', 'night', [{ staffRole: 'registered-nurse', needed: 3 }, { staffRole: 'nursing-assistant', needed: 1 }]],
      ['ward-nursing', 'ward-b1', 'day', [{ staffRole: 'registered-nurse', needed: 4 }]],
      ['ed-nursing', 'dept-emergency', 'night', [{ staffRole: 'registered-nurse', needed: 6 }]],
    ]) {
      const { patternId } = await run('ospeli_rosters_pattern_set', { team, placeId, shift, roles }, 'unit-manager');
      await run('ospeli_rosters_plan', { patternId, from: TODAY, to: TOMORROW }, 'unit-manager');
    }
  }
  return { core, run, time };
}
const shiftOf = async (run, placeId, date, shift) => (await run('ospeli_staffing_gaps', { placeId }, 'staffing-coordinator')).shifts.find((s) => s.date === date && s.shift === shift);
const moduleEvents = async (core) => (await core.events()).filter((e) => GAP_EVENT_TYPES.includes(e.type));

test('the nurse in charge raises a gap on tomorrow night in one call; a double tap saves nothing; the gaps read shows it, by role, never a person', async () => {
  const { core, run } = await site();
  const night = await shiftOf(run, 'ward-a1', TOMORROW, 'night');
  assert.equal(night.state, 'planned');
  assert.equal(night.day, 'tomorrow');
  const a = await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'registered-nurse', count: 2 }, 'ward-nurse');
  assert.deepEqual([a.status, a.state, a.events.length], ['done', 'open', 1]);
  const again = await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'registered-nurse', count: 2 }, 'ward-nurse');
  assert.deepEqual([again.gapId, again.events.length], [a.gapId, 0], 'a double tap is already saved');
  const after = await shiftOf(run, 'ward-a1', TOMORROW, 'night');
  assert.equal(after.openGaps, 2);
  assert.equal(after.roles.find((r) => r.grade === 'registered-nurse').gaps[0].stateName, 'Open');
  const read = await run('ospeli_staffing_gaps', {}, 'ward-nurse');
  assert.equal(read.counts.openGaps, 2);
  assert.ok(read.units.some((u) => u.id === 'dept-emergency'), 'the emergency department is a unit too');
  assert.ok(!PERSON.test(JSON.stringify(read)), 'no person-like field in the answer');
  const [e] = await moduleEvents(core);
  assert.deepEqual([e.type, e.actorRole, Object.keys(e.data).sort()], ['staffing.gap-raised', 'ward-nurse', ['count', 'grade', 'shiftId']]);
  const audit = (await core.auditLog()).filter((x) => x.action === 'staffing.gap-raised');
  assert.equal(audit.length, 1, 'one audit entry');
});

test('raise refusals: more than the shift needs, a counted or ended shift, a role outside the list or the team, a made-up shift or grade', async () => {
  const { run, time } = await site();
  const night = await shiftOf(run, 'ward-a1', TOMORROW, 'night');
  await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'registered-nurse', count: 2 }, 'ward-nurse');
  await assert.rejects(run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'registered-nurse', count: 2 }, 'staffing-coordinator'), (e) => code('invalid-input')(e) && /at most 1 more/.test(e.message));
  await assert.rejects(run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'midwife', count: 1 }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_staffing_gap_raise', { shiftId: 'shift-99999', grade: 'registered-nurse', count: 1 }, 'ward-nurse'), (e) => code('not-found')(e) && !e.message.includes('99999'));
  await assert.rejects(run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'registered-nurse', count: 1 }, 'porter'), code('forbidden'));
  const ed = await shiftOf(run, 'dept-emergency', TODAY, 'night');
  await assert.rejects(run('ospeli_staffing_gap_raise', { shiftId: ed.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse'), code('forbidden'), 'a ward nurse does not raise on the emergency department\'s roster');
  assert.equal((await run('ospeli_staffing_gap_raise', { shiftId: ed.shiftId, grade: 'registered-nurse', count: 1 }, 'ae-nic')).status, 'done');
  // Today's day shift, counted at its start: the count is the record, so a raise is refused.
  const day = await shiftOf(run, 'ward-a1', TODAY, 'day');
  await run('ospeli_rosters_record', { shiftId: day.shiftId, roles: [{ staffRole: 'registered-nurse', own: 3 }, { staffRole: 'nursing-assistant', own: 2 }] }, 'ward-nurse');
  await assert.rejects(run('ospeli_staffing_gap_raise', { shiftId: day.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse'), (e) => code('conflict')(e) && /ospeli_rosters_late_change/.test(e.message));
  time.now = '2026-11-08T12:00:00.000Z';
  await assert.rejects(run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'nursing-assistant', count: 1 }, 'ward-nurse'), (e) => code('conflict')(e) && /ended/.test(e.message));
});

test('attack: a field the command does not know, a person\'s details in any field, a typed grade, a cover kind not on the list: refused, nothing written', async () => {
  const { core, run } = await site();
  const night = await shiftOf(run, 'ward-a1', TOMORROW, 'night');
  const { gapId } = await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'nursing-assistant', count: 1 }, 'ward-nurse');
  const n0 = (await core.events()).length;
  const base = {
    ospeli_staffing_gap_raise: { shiftId: night.shiftId, grade: 'registered-nurse', count: 1 },
    ospeli_staffing_gap_cover: { gapId, cover: 'staffPool' },
    ospeli_staffing_gap_close: { gapId, reason: 'Raised in error' },
    ospeli_staffing_guide_set: { on: false },
  };
  for (const [name, input] of Object.entries(base)) {
    for (const k of ['name', 'staffName', 'staffId', 'phone', 'email', 'who', 'note', 'colour']) {
      await assert.rejects(run(name, { ...input, [k]: 'A. Person 0123 456 789' }, 'staffing-coordinator'), code('invalid-input'), `${name}: ${k}`);
    }
  }
  await assert.rejects(run('ospeli_staffing_gap_raise', { ...base.ospeli_staffing_gap_raise, grade: 'Nurse A. Person' }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_staffing_gap_cover', { gapId, cover: 'own' }, 'ward-nurse'), code('invalid-input'), 'own staff is not a way to cover a gap');
  await assert.rejects(run('ospeli_staffing_gap_cover', { gapId, cover: 'a friend' }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_staffing_gap_close', { gapId, reason: 'Off sick' }, 'ward-nurse'), code('invalid-input'), 'no reason about a person');
  await assert.rejects(run('ospeli_staffing_gap_cover', { gapId: 'gap-424242', cover: 'staffPool' }, 'ward-nurse'), code('not-found'));
  await assert.rejects(run('ospeli_staffing_guide_set', { on: false }, 'ward-nurse'), code('forbidden'));
  for (const c of pack.COMMANDS) assert.ok(validate(c.input, { ...(c.example.input || {}), colour: 'blue' }).some((e) => /colour is not allowed/.test(e)), `${c.name} refuses an unknown field`);
  assert.equal((await core.events()).length, n0, 'nothing written');
});

test('mark a gap covered: part then all, by a picked way; refused when covered, closed or counted; close with a reason', async () => {
  const { core, run } = await site();
  const night = await shiftOf(run, 'ward-a1', TOMORROW, 'night');
  const { gapId } = await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'registered-nurse', count: 2 }, 'ward-nurse');
  const one = await run('ospeli_staffing_gap_cover', { gapId, cover: 'staffPool' }, 'staffing-coordinator');
  assert.deepEqual([one.state, one.left], ['open', 1]);
  await assert.rejects(run('ospeli_staffing_gap_cover', { gapId, cover: 'agency', count: 2 }, 'ward-nurse'), (e) => code('invalid-input')(e) && /Only 1 left/.test(e.message));
  const two = await run('ospeli_staffing_gap_cover', { gapId, cover: 'extraHours' }, 'ward-nurse');
  assert.deepEqual([two.state, two.left], ['covered', 0]);
  const tap = await run('ospeli_staffing_gap_cover', { gapId, cover: 'extraHours' }, 'ward-nurse');
  assert.equal(tap.events.length, 0, 'a double tap is already saved');
  await assert.rejects(run('ospeli_staffing_gap_cover', { gapId, cover: 'agency' }, 'ward-nurse'), code('conflict'));
  await assert.rejects(run('ospeli_staffing_gap_close', { gapId, reason: 'No longer needed' }, 'ward-nurse'), code('conflict'));
  const g = (await shiftOf(run, 'ward-a1', TOMORROW, 'night')).roles.find((r) => r.grade === 'registered-nurse').gaps[0];
  assert.deepEqual(g.covers.map((x) => [x.coverWord, x.byRole]), [['Staff pool', 'staffing-coordinator'], ['Extra hours', 'ward-nurse']]);
  const { gapId: g2 } = await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'nursing-assistant', count: 1 }, 'ward-nurse');
  assert.equal((await run('ospeli_staffing_gap_close', { gapId: g2, reason: 'Raised in error' }, 'ward-nurse')).state, 'closed');
  assert.equal((await run('ospeli_staffing_gap_close', { gapId: g2, reason: 'Raised in error' }, 'ward-nurse')).events.length, 0);
  await assert.rejects(run('ospeli_staffing_gap_cover', { gapId: g2, cover: 'staffPool' }, 'ward-nurse'), code('conflict'));
  // Counted with the gap still open: the gap is overtaken by the count, and cover on it is refused.
  const { gapId: g3 } = await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'nursing-assistant', count: 1 }, 'ward-nurse');
  await core.appendEvent({ type: 'roster.recorded', subject: night.shiftId, actorRole: 'ward-nurse', at: '2026-11-07T23:10:00.000Z', data: { roles: [{ staffRole: 'registered-nurse', own: 1, staffPool: 1, extraHours: 1 }, { staffRole: 'nursing-assistant', own: 0 }] } });
  const st = deriveStaffing(await core.events());
  assert.equal(st.gaps.get(g3).covered, 0);
  await assert.rejects(run('ospeli_staffing_gap_cover', { gapId: g3, cover: 'staffPool' }, 'ward-nurse'), (e) => code('conflict')(e) && /late_change/.test(e.message));
});

// Expert panel D1 and A4 (ospeli/ospeli#282): a wrong "covered" can be taken back by a person; an agent's
// take-back is a proposal; refused when there is nothing to take back or the shift is counted.
test('a cover marked by mistake is taken back: the gap is open again with 1 left, both entries stay, the measures as before; refusals', async () => {
  const { core, run } = await site();
  const night = await shiftOf(run, 'ward-a1', TOMORROW, 'night');
  const { gapId } = await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse');
  const k0 = (await run('ospeli_staffing_overview', {}, 'unit-manager')).kpis.map((k) => [k.id, k.value, k.numerator, k.denominator]);
  await assert.rejects(run('ospeli_staffing_gap_uncover', { gapId, reason: 'Marked covered by mistake' }, 'ward-nurse'), (e) => code('conflict')(e) && /nothing to take back/i.test(e.message));
  assert.equal((await run('ospeli_staffing_gap_cover', { gapId, cover: 'agency' }, 'ward-nurse')).state, 'covered');
  const back = await run('ospeli_staffing_gap_uncover', { gapId, reason: 'Marked covered by mistake' }, 'ward-nurse');
  assert.deepEqual([back.status, back.state, back.left, back.events.length], ['done', 'open', 1, 1]);
  const again = await run('ospeli_staffing_gap_uncover', { gapId, reason: 'Marked covered by mistake' }, 'ward-nurse');
  assert.equal(again.events.length, 0, 'a double tap is already saved');
  const evs = (await core.events()).filter((e) => e.subject === gapId).map((e) => [e.type, e.actorRole]);
  assert.deepEqual(evs, [['staffing.gap-raised', 'ward-nurse'], ['staffing.gap-covered', 'ward-nurse'], ['staffing.gap-cover-taken-back', 'ward-nurse']], 'both entries stay in the log, by role');
  const g = (await shiftOf(run, 'ward-a1', TOMORROW, 'night')).roles.find((r) => r.grade === 'registered-nurse').gaps.find((x) => x.gapId === gapId);
  assert.deepEqual([g.state, g.left, g.covers.length], ['open', 1, 0]);
  assert.deepEqual((await run('ospeli_staffing_overview', {}, 'unit-manager')).kpis.map((k) => [k.id, k.value, k.numerator, k.denominator]), k0, 'the measures are as before the mistake');
  await assert.rejects(run('ospeli_staffing_gap_uncover', { gapId, reason: 'she went home' }, 'ward-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_staffing_gap_uncover', { gapId, reason: 'Marked covered by mistake' }, 'porter'), code('forbidden'));
  // Now it can be closed as raised in error.
  assert.equal((await run('ospeli_staffing_gap_close', { gapId, reason: 'Raised in error' }, 'ward-nurse')).state, 'closed');
  // An agent's take-back is a proposal and changes nothing until a person accepts.
  const { gapId: g2 } = await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'nursing-assistant', count: 1 }, 'ward-nurse');
  await run('ospeli_staffing_gap_cover', { gapId: g2, cover: 'staffPool' }, 'staffing-coordinator');
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true } }, 'coo');
  await run('ospeli_agents_add', { name: 'roster-helper', role: 'staffing-coordinator', wards: ['ward-a1'], days: 30 }, 'coo');
  const p = await run('ospeli_staffing_gap_uncover', { gapId: g2, reason: 'Marked covered by mistake' }, agent('staffing-coordinator', 'roster-helper'));
  assert.equal(p.status, 'proposed');
  assert.equal(deriveStaffing(await core.events()).gaps.get(g2).covered, 1, 'nothing changed');
  // Once the shift is counted, the count is the record: refused.
  await core.appendEvent({ type: 'roster.recorded', subject: night.shiftId, actorRole: 'ward-nurse', at: '2026-11-07T23:10:00.000Z', data: { roles: [{ staffRole: 'registered-nurse', own: 3 }, { staffRole: 'nursing-assistant', own: 0, staffPool: 1 }] } });
  await assert.rejects(run('ospeli_staffing_gap_uncover', { gapId: g2, reason: 'Marked covered by mistake' }, 'ward-nurse'), (e) => code('conflict')(e) && /late_change/.test(e.message));
});

test('on a counted shift, a place short is marked covered through the shared roster (a late change, up); the gaps read and the fill rate follow', async () => {
  const { run } = await site();
  const day = await shiftOf(run, 'ward-a1', TODAY, 'day');
  await run('ospeli_rosters_record', { shiftId: day.shiftId, roles: [{ staffRole: 'registered-nurse', own: 3 }, { staffRole: 'nursing-assistant', own: 2 }] }, 'ward-nurse');
  let now = await shiftOf(run, 'ward-a1', TODAY, 'day');
  assert.deepEqual([now.state, now.notCovered, now.roles[0].notCovered], ['recorded', 1, 1]);
  assert.equal((await run('ospeli_staffing_gaps', { placeId: 'ward-a1' }, 'ward-nurse')).counts.shortNow, 1);
  const before = (await run('ospeli_staffing_overview', { days: 1 }, 'unit-manager')).kpis.find((k) => k.id === 'staffing-fill-rate');
  await run('ospeli_rosters_late_change', { shiftId: day.shiftId, staffRole: 'registered-nurse', cover: 'staffPool', change: 1, reason: 'Extra cover arranged' }, 'ward-nurse');
  now = await shiftOf(run, 'ward-a1', TODAY, 'day');
  assert.deepEqual([now.notCovered, now.roles[0].staffPool], [0, 1]);
  const after = (await run('ospeli_staffing_overview', { days: 1 }, 'unit-manager')).kpis.find((k) => k.id === 'staffing-fill-rate');
  assert.deepEqual([before.value, after.value], [83.3, 100], '5 of 6, then 6 of 6');
});

test('agents: a gap raise or cover becomes a proposal and changes nothing until a person accepts; a ward switched off gets nothing; the guide is people only; reads see own wards', async () => {
  const { core, run } = await site();
  await run('ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true, 'ward-b1': false } }, 'coo');
  await run('ospeli_agents_add', { name: 'roster-helper', role: 'staffing-coordinator', wards: ['ward-a1', 'ward-b1'], days: 30 }, 'coo');
  const bot = agent('staffing-coordinator', 'roster-helper');
  const night = await shiftOf(run, 'ward-a1', TOMORROW, 'night');
  const n0 = (await moduleEvents(core)).length;
  const p = await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'registered-nurse', count: 1 }, bot);
  assert.equal(p.status, 'proposed');
  assert.equal((await moduleEvents(core)).length, n0, 'nothing changed');
  const b1 = await shiftOf(run, 'ward-b1', TOMORROW, 'day');
  await assert.rejects(run('ospeli_staffing_gap_raise', { shiftId: b1.shiftId, grade: 'registered-nurse', count: 1 }, bot), code('agents-off'));
  await assert.rejects(run('ospeli_staffing_guide_set', { on: false }, bot), code('forbidden'));
  await assert.rejects(run('ospeli_rosters_record', { shiftId: night.shiftId, roles: [{ staffRole: 'registered-nurse', own: 3 }, { staffRole: 'nursing-assistant', own: 1 }] }, bot), code('forbidden'), 'counting who is there is people only');
  await assert.rejects(run('ospeli_proposals_accept', { id: p.proposal.id }, 'porter'), code('forbidden'));
  const acc = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'ward-nurse');
  assert.equal(acc.status, 'accepted');
  const gapId = acc.result.gapId;
  assert.equal((await moduleEvents(core)).length, n0 + 1);
  const pc = await run('ospeli_staffing_gap_cover', { gapId, cover: 'agency' }, bot);
  assert.equal(pc.status, 'proposed');
  assert.equal((await run('ospeli_proposals_accept', { id: pc.proposal.id }, 'staffing-coordinator')).status, 'accepted');
  assert.equal(deriveStaffing(await core.events()).gaps.get(gapId).covered, 1);
  // Reads: only the agent's own wards; Ward B1 and the emergency department are left out and counted.
  const g = await run('ospeli_staffing_gaps', {}, bot);
  assert.deepEqual([...new Set(g.shifts.map((s) => s.placeId))], ['ward-a1']);
  assert.ok(g.omitted > 0);
  await assert.rejects(run('ospeli_staffing_gaps', { placeId: 'ward-b1' }, bot), code('agents-off'));
});

test('the guide suggests "gaps tomorrow night" with its basis; switched off there are no suggestions and everything else is the same', async () => {
  const { run } = await site();
  const night = await shiftOf(run, 'ward-a1', TOMORROW, 'night');
  await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'registered-nurse', count: 2 }, 'ward-nurse');
  await run('ospeli_staffing_gap_raise', { shiftId: night.shiftId, grade: 'nursing-assistant', count: 1 }, 'ward-nurse');
  const on = await run('ospeli_staffing_overview', {}, 'unit-manager');
  assert.ok(on.guide.on);
  const s = on.guide.suggestions.find((x) => x.rule === 'gaps-soon');
  assert.equal(s.text, '3 gaps open on Ward A1 (acute medicine), tomorrow night shift: 2 registered nurses, 1 nursing assistant.');
  assert.match(s.basis, /example setting, not a standard/i);
  assert.ok(on.guide.suggestions.some((x) => x.rule === 'not-counted'), 'today\'s day shift started hours ago and is not counted');
  await run('ospeli_staffing_guide_set', { on: false }, 'unit-manager');
  await assert.rejects(run('ospeli_staffing_guide_set', { on: false }, 'staffing-coordinator'), code('conflict'));
  const off = await run('ospeli_staffing_overview', {}, 'unit-manager');
  assert.deepEqual([off.guide.on, off.guide.suggestions], [false, []]);
  assert.deepEqual(off.kpis, on.kpis, 'the measures are the same with the guide off');
  assert.deepEqual((await run('ospeli_staffing_gaps', {}, 'ward-nurse')).guide.suggestions, []);
  assert.equal((await run('ospeli_staffing_gap_cover', { gapId: 'gap-00001', cover: 'staffPool' }, 'ward-nurse')).status, 'done', 'gaps work the same with the guide off');
});

test('the week read: seven days by default, shifts in start order with places by role', async () => {
  const { run } = await site();
  const w = await run('ospeli_staffing_week', { placeId: 'ward-a1' }, 'porter');
  assert.deepEqual([w.from, w.to, w.shifts.length], [TODAY, '2026-11-12', 4]);
  assert.deepEqual(w.shifts.map((s) => `${s.date} ${s.shift}`), ['2026-11-06 day', '2026-11-06 night', '2026-11-07 day', '2026-11-07 night']);
  assert.deepEqual(w.shifts[0].roles.map((r) => [r.gradeWord, r.needed]), [['Registered nurse', 4], ['Nursing assistant', 2]]);
  await assert.rejects(run('ospeli_staffing_week', { placeId: 'ward-zz' }, 'porter'), code('not-found'));
});

test('the synthetic history: every roster and gap event fits the record, a week planned ahead, open gaps tomorrow night, a few shifts not counted; no person anywhere', () => {
  const { events } = generateHospital({ end: END });
  const mine = events.filter((e) => ROSTER_EVENT_TYPES.includes(e.type) || e.type.startsWith('staffing.'));
  const st = deriveStaffing(mine);
  const count = (t) => mine.filter((e) => e.type === t).length;
  assert.equal(st.shifts.size, count('roster.planned'), 'every planned shift is kept');
  assert.equal([...st.shifts.values()].filter((s) => s.state === 'recorded').length, count('roster.recorded'), 'every count is kept');
  assert.equal(st.gaps.size, count('staffing.gap-raised'), 'every gap is kept');
  assert.equal([...st.gaps.values()].reduce((n, g) => n + g.covers.length, 0), count('staffing.gap-covered'), 'every cover is kept');
  assert.equal([...st.shifts.values()].reduce((n, s) => n + s.changes.length, 0), count('roster.late-change'), 'every late change is kept');
  assert.equal(new Set([...st.shifts.values()].map((s) => s.placeId)).size, 7, 'six wards and the emergency department');
  assert.ok([...st.shifts.values()].some((s) => s.date === '2026-11-13'), 'planned a week ahead');
  const tomorrowNight = [...st.shifts.values()].filter((s) => s.date === TOMORROW && s.start === '19:00');
  assert.ok([...st.gaps.values()].filter((g) => tomorrowNight.some((s) => s.id === g.shiftId) && !g.coveredAt).length >= 5, 'open gaps tomorrow night');
  const notCounted = [...st.shifts.values()].filter((s) => s.state === 'planned' && Date.parse(s.endAt) < Date.parse(END)).length;
  assert.ok(notCounted > 0 && notCounted < 40, `a few shifts never counted (${notCounted})`);
  assert.ok(!PERSON.test(JSON.stringify(mine)), 'no person-like key');
  for (const e of mine) assert.ok(!/staff/i.test(Object.keys(e.data || {}).filter((k) => k !== 'roles' && k !== 'staffRole').join()), `${e.type}: no staff-like key`);
  // The same seed gives the same history.
  assert.equal(JSON.stringify(generateHospital({ end: END }).events.filter((e) => e.type.startsWith('staffing.'))), JSON.stringify(mine.filter((e) => e.type.startsWith('staffing.'))));
});

test('the example hospital: the gaps, week and overview reads work for every role, and a device with no roster history shows an honest empty answer', async () => {
  const { run } = await site({ modules: true });
  const g = await run('ospeli_staffing_gaps', {}, 'ward-nurse');
  assert.ok(g.counts.openGaps > 0 && g.units.length === 7);
  const o = await run('ospeli_staffing_overview', { days: 28 }, 'coo');
  assert.equal(o.byUnit.length, 7);
  for (const k of o.kpis) assert.ok(k.value != null && k.source && k.definition && k.leavesOut, `${k.id} has a value, a definition and a source`);
  const empty = await (async () => {
    const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
    await loadSyntheticHospital(core, { end: END, modules: false });
    return runCommand(core, 'ospeli_staffing_overview', {}, human('unit-manager'));
  })();
  assert.deepEqual([empty.byUnit, empty.kpis.map((k) => k.value)], [[], [null, 0, null, null]]);
});

// Expert panel D5 (ospeli/ospeli#282): counting who is there on screen keeps where cover came from.
// The count sheet starts with each staff role's covered gaps as "of these, from cover", which the
// person can change; own staff is the rest. The staff pool or agency share then matches a recount
// from the log (the covers marked on the gaps and the totals counted), not 0.
test('a screen count keeps the covered gaps\' sources, so the staff pool or agency share matches a recount from the log', async () => {
  const { core, run } = await site();
  const day = await shiftOf(run, 'ward-a1', TODAY, 'day');
  assert.ok(day.started && day.state === 'planned', 'the day shift is running and not counted');
  const rn = await run('ospeli_staffing_gap_raise', { shiftId: day.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse');
  await run('ospeli_staffing_gap_cover', { gapId: rn.gapId, cover: 'staffPool' }, 'staffing-coordinator');
  const na = await run('ospeli_staffing_gap_raise', { shiftId: day.shiftId, grade: 'nursing-assistant', count: 1 }, 'ward-nurse');
  await run('ospeli_staffing_gap_cover', { gapId: na.gapId, cover: 'agency' }, 'staffing-coordinator');
  // A cover taken back is not carried into the count.
  const back = await run('ospeli_staffing_gap_raise', { shiftId: day.shiftId, grade: 'registered-nurse', count: 1 }, 'staffing-coordinator'); // not the same tap twice
  await run('ospeli_staffing_gap_cover', { gapId: back.gapId, cover: 'agency' }, 'staffing-coordinator');
  await run('ospeli_staffing_gap_uncover', { gapId: back.gapId, reason: 'The cover fell through' }, 'staffing-coordinator');
  const s = await shiftOf(run, 'ward-a1', TODAY, 'day');
  const roleOf = (g) => s.roles.find((r) => r.grade === g);
  assert.deepEqual(coverFromGaps(roleOf('registered-nurse')), { staffPool: 1, extraHours: 0, agency: 0, moved: 0 });
  assert.deepEqual(coverFromGaps(roleOf('nursing-assistant')), { staffPool: 0, extraHours: 0, agency: 1, moved: 0 });
  // The nurse in charge picks only the totals on the sheet; the sources come from the gaps.
  const input = countInput(s.roles, { 'registered-nurse': { total: 4 }, 'nursing-assistant': { total: 2 } });
  assert.deepEqual(input, [
    { staffRole: 'registered-nurse', own: 3, staffPool: 1, extraHours: 0, agency: 0, moved: 0 },
    { staffRole: 'nursing-assistant', own: 1, staffPool: 0, extraHours: 0, agency: 1, moved: 0 }]);
  // A source the person changes on the sheet wins; more from cover than counted is refused before saving.
  assert.deepEqual(countInput(s.roles, { 'registered-nurse': { total: 4, staffPool: 0, extraHours: 2 }, 'nursing-assistant': { total: 2 } })[0],
    { staffRole: 'registered-nurse', own: 2, staffPool: 0, extraHours: 2, agency: 0, moved: 0 });
  assert.equal(countInput(s.roles, { 'registered-nurse': { total: 0 }, 'nursing-assistant': { total: 2 } }), null, 'more from cover than counted');
  assert.equal(countInput(s.roles, { 'registered-nurse': { total: 4 } }), null, 'a role with no number');
  await run('ospeli_rosters_record', { shiftId: day.shiftId, roles: input }, 'ward-nurse');
  // Recount from the log: the people counted, and those from the staff pool or agency as the gaps said.
  const events = await core.events();
  const rec = events.find((e) => e.type === 'roster.recorded' && e.subject === day.shiftId);
  assert.deepEqual(rec.data.roles.find((r) => r.staffRole === 'registered-nurse'), input[0], 'stored with its sources, not all own');
  let people = 0; let poolAgency = 0;
  for (const e of events.filter((x) => x.type === 'roster.recorded')) {
    for (const r of e.data.roles) { people += ['own', 'staffPool', 'extraHours', 'agency', 'moved'].reduce((n, k) => n + (r[k] || 0), 0); poolAgency += (r.staffPool || 0) + (r.agency || 0); }
  }
  for (const e of events.filter((x) => x.type === 'roster.late-change')) { people += e.data.change; if (['staffPool', 'agency'].includes(e.data.cover)) poolAgency += e.data.change; }
  const live = new Set(events.filter((e) => e.type === 'staffing.gap-covered' && ['staffPool', 'agency'].includes(e.data.cover)).map((e) => e.subject));
  for (const e of events.filter((x) => x.type === 'staffing.gap-cover-taken-back')) live.delete(e.subject);
  assert.equal(poolAgency, live.size, 'every staff pool or agency cover still standing on a gap is in the count');
  const k = await run('ospeli_rosters_kpis', { from: TODAY, to: TODAY }, 'unit-manager');
  const share = Math.round((poolAgency / people) * 1000) / 10;
  assert.ok(share > 0);
  assert.equal(k.values.staffPoolAgencyShare, share, 'ospeli_rosters_kpis matches the recount');
  assert.equal(k.kpis.find((x) => x.id === 'roster-staff-pool-agency-share').value, share);
});
