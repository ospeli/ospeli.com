// Tests the C3 pass found missing for the shared roster or shift object (core/rosters.js,
// core/roster-commands.js; ospeli/ospeli#276). Swarm lane C, 4 Dec 2026. Synthetic data only:
// the fictional example hospital, staff roles by count, never a person.
//   1. An offline reload (the same storage opened again) keeps every pattern, shift and count.
//   2. Undo of each people-only command (record, late change).
//   3. Every count and coverage figure recounted by hand on a small synthetic log.
// No screen shows rosters yet (no module declares SHIFT_TEAMS), so there is no persona check.
// A test named "DEFECT" is a real gap and stays red until the code is fixed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as rosters from '../../web/app/core/rosters.js';
import { rosterCommands } from '../../web/app/core/roster-commands.js';

const t = test;
const END = '2026-11-06T18:00:00.000Z'; // a Friday, 14:00 on the example site (UTC-4)
const TODAY = '2026-11-06';
const OFFSET = -240;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * 60e3).toISOString();

const NURSING = {
  id: 'c3-ward-nursing', word: 'Ward nursing team', placeTypes: ['ward'],
  staffRoles: { 'registered-nurse': 'Registered nurse', 'care-assistant': 'Care assistant' },
  shifts: [{ id: 'day', word: 'Day', start: '07:00', end: '19:30' }, { id: 'night', word: 'Night', start: '19:00', end: '07:30' }],
  planRoles: ['ops-manager'], recordRoles: ['ward-nurse'],
};
const PACK = { id: 'c3roster', SHIFT_TEAMS: [NURSING] };
const LIST = rosterCommands([PACK]);
const CMDS = Object.fromEntries(LIST.map((c) => [c.name, c]));

async function run(core, name, input, role) {
  const c = CMDS[name];
  assert.ok(c, `command ${name} exists`);
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
  if (!c.roles.includes(role)) throw new CommandError('forbidden', `${role} cannot run ${name}`);
  return c.run(core, input, { actor: human(role) });
}
async function site(adapter = new MemoryAdapter()) {
  const time = { now: END };
  const core = await Core.open({ adapter, clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return { core, time, adapter };
}
const DAY_ROLES = [{ staffRole: 'registered-nurse', needed: 4 }, { staffRole: 'care-assistant', needed: 2 }];
const NIGHT_ROLES = [{ staffRole: 'registered-nurse', needed: 3 }, { staffRole: 'care-assistant', needed: 1 }];
const pattern = (core, over = {}) => run(core, 'ospeli_rosters_pattern_set', { team: NURSING.id, placeId: 'ward-a1', shift: 'day', roles: DAY_ROLES, ...over }, 'ops-manager');
const plan = (core, patternId, from = TODAY, to = TODAY) => run(core, 'ospeli_rosters_plan', { patternId, from, to }, 'ops-manager');
const record = (core, shiftId, roles) => run(core, 'ospeli_rosters_record', { shiftId, roles }, 'ward-nurse');
const late = (core, shiftId, over = {}) => run(core, 'ospeli_rosters_late_change', { shiftId, staffRole: 'registered-nurse', cover: 'own', change: -1, reason: 'Did not arrive', ...over }, 'ward-nurse');
const get = async (core, shiftId) => (await run(core, 'ospeli_rosters_get', { shiftId }, 'coo')).shift;
const rosterEventCount = async (core) => (await core.events({ type: rosters.ROSTER_EVENT_TYPES })).length;
const plain = (x) => JSON.parse(JSON.stringify(x));

// ---------------------------------------------------------------- 1. offline reload

t('offline reload: the same storage opened again keeps every pattern, shift, count and late change', async () => {
  const { core, time, adapter } = await site();
  const day = (await pattern(core)).patternId;
  const night = (await pattern(core, { shift: 'night', roles: NIGHT_ROLES })).patternId;
  await plan(core, day, TODAY, '2026-11-08');
  await plan(core, night, TODAY, '2026-11-07');
  time.now = at(TODAY, '07:05');
  await record(core, 'shift-00001', [{ staffRole: 'registered-nurse', own: 3, staffPool: 1 }, { staffRole: 'care-assistant', own: 1, agency: 1 }]);
  time.now = at(TODAY, '09:00');
  await late(core, 'shift-00001', {});
  time.now = at(TODAY, '12:00');
  const before = {
    patterns: plain((await run(core, 'ospeli_rosters_patterns', {}, 'coo')).patterns),
    list: plain(await run(core, 'ospeli_rosters_list', {}, 'coo')),
    shift: plain(await get(core, 'shift-00001')),
    kpis: plain((await run(core, 'ospeli_rosters_kpis', { from: TODAY, to: '2026-11-08' }, 'coo')).values),
    events: await rosterEventCount(core),
  };
  assert.equal(before.list.total, 5, '3 day shifts and 2 night shifts planned');

  // The page is reloaded with no network: a new Core over the same storage.
  const again = await Core.open({ adapter, clock: () => new Date(time.now) });
  assert.deepEqual(plain((await run(again, 'ospeli_rosters_patterns', {}, 'coo')).patterns), before.patterns);
  assert.deepEqual(plain(await run(again, 'ospeli_rosters_list', {}, 'coo')), before.list);
  assert.deepEqual(plain(await get(again, 'shift-00001')), before.shift);
  assert.deepEqual(plain((await run(again, 'ospeli_rosters_kpis', { from: TODAY, to: '2026-11-08' }, 'coo')).values), before.kpis);
  assert.equal(await rosterEventCount(again), before.events);

  // After the reload the same taps still write nothing, and new work never reuses an id.
  assert.deepEqual((await record(again, 'shift-00001', [{ staffRole: 'registered-nurse', own: 3, staffPool: 1 }, { staffRole: 'care-assistant', own: 1, agency: 1 }])).events, [], 'the same record after a reload is done, not twice');
  time.now = at(TODAY, '12:00');
  assert.equal((await plan(again, day, TODAY, '2026-11-08')).planned, 0, 'the same plan after a reload writes nothing');
  const more = await plan(again, day, '2026-11-09', '2026-11-09');
  assert.deepEqual(more.shiftIds, ['shift-00006'], 'the next id carries on from the stored log');
  time.now = at(TODAY, '12:01');
  const first = await late(again, 'shift-00001', { cover: 'agency', staffRole: 'care-assistant', reason: 'Left the shift early' });
  assert.equal(first.events.length, 1);
  const third = await Core.open({ adapter, clock: () => new Date(time.now) });
  assert.deepEqual((await late(third, 'shift-00001', { cover: 'agency', staffRole: 'care-assistant', reason: 'Left the shift early' })).events, [], 'a double tap across a reload is still a double tap');
  assert.equal((await get(third, 'shift-00001')).lateChanges, 2);
});

t('offline: the roster files are in the app\'s offline cache', () => {
  const sw = readFileSync(new URL('../../web/app/sw.js', import.meta.url), 'utf8');
  for (const f of ['core/rosters.js', 'core/roster-commands.js']) assert.ok(sw.includes(`'${f}'`), `${f} is precached, so a reload offline can load it`);
});

// ---------------------------------------------------------------- 2. undo of each people-only command

t('undo of a late change down: the opposite change, "Counted in error", puts the count back as it was at the start', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  time.now = at(TODAY, '07:05');
  await record(core, id, [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'care-assistant', own: 2 }]);
  time.now = at(TODAY, '08:00');
  await late(core, id, {});
  assert.equal((await get(core, id)).unfilledRole, true);
  time.now = at(TODAY, '08:01'); // within two minutes: an undo is not a double tap
  const undo = await late(core, id, { change: 1, reason: 'Counted in error' });
  assert.equal(undo.events.length, 1, 'the undo is written');
  const s = await get(core, id);
  assert.deepEqual(s.staffing, s.staffingAtStart, 'back to the count at the start');
  assert.deepEqual([s.filled, s.notCovered, s.unfilledRole, s.lateChanges], [6, 0, false, 2]);
  assert.deepEqual(s.changes.map((c) => [c.change, c.reason, c.byRole]), [[-1, 'Did not arrive', 'ward-nurse'], [1, 'Counted in error', 'ward-nurse']], 'the mistake and its undo both stay in the record, by role');
  const k = (await run(core, 'ospeli_rosters_kpis', { from: TODAY, to: TODAY }, 'coo')).values;
  assert.deepEqual([k.fillRate, k.fillRateAtStart, k.unfilledShifts], [100, 100, 0], 'the measures are as if the mistake had not been made');
  assert.equal(k.lateChanges, 2, 'by its definition each entry counts, the undo too');
});

t('undo of a late change up: the opposite change, "Counted in error", takes the extra cover off again', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  time.now = at(TODAY, '07:05');
  await record(core, id, [{ staffRole: 'registered-nurse', own: 3 }, { staffRole: 'care-assistant', own: 2 }]);
  time.now = at(TODAY, '09:00');
  await late(core, id, { cover: 'agency', change: 1, reason: 'Extra cover arranged' });
  let s = await get(core, id);
  assert.deepEqual([s.filled, s.unfilledRole], [6, false]);
  time.now = at(TODAY, '09:01');
  await late(core, id, { cover: 'agency', change: -1, reason: 'Counted in error' });
  s = await get(core, id);
  assert.deepEqual(s.staffing, s.staffingAtStart);
  assert.deepEqual([s.filled, s.notCovered, s.unfilledRole], [5, 1, true]);
  const k = (await run(core, 'ospeli_rosters_kpis', { from: TODAY, to: TODAY }, 'coo')).values;
  assert.deepEqual([k.staffPoolOrAgency, k.people], [0, 5], 'the agency person taken off again is not counted');
});

t('DEFECT: a late change made again after its undo, within two minutes, is dropped as a double tap', async () => {
  // A nurse taps "-1 Did not arrive", undoes it, then finds the person really did not arrive and
  // taps it again. The last change was the undo, so this tap is not a repeat of the last one; the
  // double-tap check looks back past the undo and drops it, answering done.
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  time.now = at(TODAY, '07:05');
  await record(core, id, [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'care-assistant', own: 2 }]);
  time.now = at(TODAY, '08:00');
  await late(core, id, {});
  time.now = at(TODAY, '08:00');
  await late(core, id, { change: 1, reason: 'Counted in error' });
  time.now = at(TODAY, '08:01');
  const redo = await late(core, id, {});
  const rn = (await get(core, id)).staffing.find((r) => r.staffRole === 'registered-nurse');
  assert.equal(redo.events.length, 1, 'the change made again after its undo is written');
  assert.equal(rn.filled, 3, 'the registered nurse who did not arrive is not counted');
});

t('DEFECT: a record made on the wrong shift cannot be undone by the person who made it', async () => {
  // Two wards' day shifts start at the same time. The nurse records ward A2's count on ward A1's
  // shift by mistake. The record is refused a second time ("use a late change"), and late changes
  // can only bring the counts to zero: the shift stays "recorded" with nobody there, and is counted
  // as a shift with a role short and in the fill rate. Other steps marked by mistake (a clinic
  // arrival, a laboratory result) offer an undo; a record of who is there should too.
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  time.now = at(TODAY, '07:05');
  await record(core, id, [{ staffRole: 'registered-nurse', own: 1 }, { staffRole: 'care-assistant', own: 0 }]);
  await assert.rejects(record(core, id, [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'care-assistant', own: 2 }]), code('conflict'));
  const takeBack = LIST.find((c) => c.kind === 'write' && /undo|unrecord|take_back|withdraw|correct/.test(c.name));
  assert.ok(takeBack, 'a people-only roster command takes back a record made by mistake (the shift goes back to planned)');
  assert.equal(takeBack.witness, true, 'taking back a record is for people only, like the record itself');
  await takeBack.run(core, { shiftId: id }, { actor: human('ward-nurse') });
  const s = await get(core, id);
  assert.equal(s.state, 'planned', 'the shift is planned again and out of the recorded measures');
  await record(core, id, [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'care-assistant', own: 2 }]);
  assert.equal((await get(core, id)).filled, 6);
});

// ---------------------------------------------------------------- 3. every figure recounted by hand

// The small synthetic log (ward A1, a fictional example ward; staff roles by count only):
//   S1 day 6th (shift-00001): needs RN 4, CA 2. Recorded 07:00: RN own 3 + pool 1 = 4; CA own 1 + agency 2 = 3.
//      10:00 late change RN own -1 (Left the shift early). Now RN 3/4, CA 3/2.
//   S2 day 7th (shift-00002): needs RN 4, CA 2. Recorded 07:00 on the 7th: RN agency 2; CA 0. Now RN 2/4, CA 0/2.
//   S3 night 6th (shift-00003): needs RN 3, CA 1. Recorded 19:00: RN own 2 + extra hours 1 = 3; CA moved 1.
//      20:00 late change RN agency +1 (Extra cover arranged). Now RN 4/3, CA 1/1.
//   S4 night 7th (shift-00004): needs RN 3, CA 1. Never recorded; it has started by 20:00 on the 7th.
async function smallLog() {
  const { core, time } = await site();
  const day = (await pattern(core)).patternId;
  const night = (await pattern(core, { shift: 'night', roles: NIGHT_ROLES })).patternId;
  assert.deepEqual((await plan(core, day, TODAY, '2026-11-07')).shiftIds, ['shift-00001', 'shift-00002']);
  assert.deepEqual((await plan(core, night, TODAY, '2026-11-07')).shiftIds, ['shift-00003', 'shift-00004']);
  time.now = at(TODAY, '07:00');
  await record(core, 'shift-00001', [{ staffRole: 'registered-nurse', own: 3, staffPool: 1 }, { staffRole: 'care-assistant', own: 1, agency: 2 }]);
  time.now = at(TODAY, '10:00');
  await late(core, 'shift-00001', { reason: 'Left the shift early' });
  time.now = at(TODAY, '19:00');
  await record(core, 'shift-00003', [{ staffRole: 'registered-nurse', own: 2, extraHours: 1 }, { staffRole: 'care-assistant', moved: 1 }]);
  time.now = at(TODAY, '20:00');
  await late(core, 'shift-00003', { cover: 'agency', change: 1, reason: 'Extra cover arranged' });
  time.now = at('2026-11-07', '07:00');
  await record(core, 'shift-00002', [{ staffRole: 'registered-nurse', agency: 2 }, { staffRole: 'care-assistant' }]);
  time.now = at('2026-11-07', '20:00');
  return { core, time };
}

t('by hand: each shift\'s needed, filled, not covered, short role and late changes, at the start and now', async () => {
  const { core } = await smallLog();
  const want = {
    // id: [needed, filled now, not covered now, a role short, late changes, filled at the start]
    'shift-00001': [6, 6, 1, true, 1, 7], // RN 3 + CA 3 there; RN 1 short; CA over by 1 does not cover the RN gap
    'shift-00002': [6, 2, 4, true, 0, 2], // RN 2 short, CA 2 short
    'shift-00003': [4, 5, 0, false, 1, 4], // RN 4 of 3, CA 1 of 1
    'shift-00004': [4, null, null, false, 0, null], // planned, not recorded
  };
  for (const [id, [needed, filled, notCovered, short, changes, atStart]] of Object.entries(want)) {
    const s = await get(core, id);
    assert.deepEqual([s.needed, s.filled, s.notCovered, s.unfilledRole, s.lateChanges], [needed, filled, notCovered, short, changes], id);
    const startSum = s.staffingAtStart.every((r) => r.filled == null) ? null : s.staffingAtStart.reduce((n, r) => n + r.filled, 0);
    assert.equal(startSum, atStart, `${id}: filled at the start`);
  }
  // Role by role, every cover type, on S1 now: RN own 2 + pool 1; CA own 1 + agency 2.
  const s1 = await get(core, 'shift-00001');
  const row = (s, r) => { const x = s.staffing.find((y) => y.staffRole === r); return [x.needed, x.filled, x.notCovered, x.own, x.extraHours, x.staffPool, x.agency, x.moved]; };
  assert.deepEqual(row(s1, 'registered-nurse'), [4, 3, 1, 2, 0, 1, 0, 0]);
  assert.deepEqual(row(s1, 'care-assistant'), [2, 3, 0, 1, 0, 0, 2, 0]);
  const s3 = await get(core, 'shift-00003');
  assert.deepEqual(row(s3, 'registered-nurse'), [3, 4, 0, 2, 1, 0, 1, 0]);
  assert.deepEqual(row(s3, 'care-assistant'), [1, 1, 0, 0, 0, 0, 0, 1]);
  const s2 = await get(core, 'shift-00002');
  assert.deepEqual(row(s2, 'registered-nurse'), [4, 2, 2, 0, 0, 0, 2, 0]);
  assert.deepEqual(row(s2, 'care-assistant'), [2, 0, 2, 0, 0, 0, 0, 0]);
  const s4 = await get(core, 'shift-00004');
  assert.deepEqual(row(s4, 'registered-nurse'), [3, null, null, null, null, null, null, null], 'not recorded: no figure, never a zero');
});

t('by hand: the list counts (planned, recorded, a role short) and every filter agree with the log', async () => {
  const { core } = await smallLog();
  const list = (input = {}) => run(core, 'ospeli_rosters_list', input, 'coo');
  const all = await list();
  assert.deepEqual(all.counts, { planned: 1, recorded: 3, unfilled: 2 });
  assert.equal(all.total, 4);
  assert.deepEqual(all.shifts.map((s) => s.id), ['shift-00001', 'shift-00003', 'shift-00002', 'shift-00004'], 'in start order: day 6th, night 6th, day 7th, night 7th');
  assert.deepEqual((await list({ unfilled: true })).shifts.map((s) => s.id), ['shift-00001', 'shift-00002']);
  assert.deepEqual((await list({ unfilled: false })).counts, { planned: 1, recorded: 1, unfilled: 0 });
  assert.deepEqual((await list({ state: 'planned' })).shifts.map((s) => s.id), ['shift-00004']);
  assert.deepEqual((await list({ state: 'recorded' })).counts, { planned: 0, recorded: 3, unfilled: 2 });
  assert.deepEqual((await list({ from: '2026-11-07' })).counts, { planned: 1, recorded: 1, unfilled: 1 });
  assert.deepEqual((await list({ to: TODAY })).counts, { planned: 0, recorded: 2, unfilled: 1 });
  assert.deepEqual((await list({ placeId: 'ward-b1' })).counts, { planned: 0, recorded: 0, unfilled: 0 }, 'nothing at another ward');
  const short = await list({ format: 'short' });
  assert.deepEqual(short.shifts.map((s) => [s.id, s.needed, s.filled, s.notCovered]), [['shift-00001', 6, 6, 1], ['shift-00003', 4, 5, 0], ['shift-00002', 6, 2, 4], ['shift-00004', 4, null, null]]);
});

t('by hand: the four measures and every figure under them, for the two days and for each day', async () => {
  const { core } = await smallLog();
  const kpis = (from, to) => run(core, 'ospeli_rosters_kpis', { from, to }, 'coo');
  const both = await kpis(TODAY, '2026-11-07');
  // needed 6 + 6 + 4 = 16 on recorded shifts. Filled up to need: S1 3 + 2, S2 2 + 0, S3 3 + 1 = 11.
  // At the start, up to need: S1 4 + 2, S2 2 + 0, S3 3 + 1 = 12. People: 6 + 2 + 5 = 13.
  // Pool or agency: S1 1 + 2, S2 2, S3 1 = 6. Short: S1, S2. Late changes: 2 on 3 recorded shifts.
  assert.deepEqual(plain(both.values), {
    shifts: 4, recorded: 3, notRecorded: 1,
    needed: 16, filled: 11, fillRate: 68.8, fillRateAtStart: 75,
    unfilledShifts: 2, unfilledShare: 66.7,
    people: 13, staffPoolOrAgency: 6, staffPoolAgencyShare: 46.2,
    lateChanges: 2, lateChangesPer100: 66.7,
  });
  const v = Object.fromEntries(both.kpis.map((k) => [k.id, k.value]));
  assert.deepEqual(v, { 'roster-fill-rate': 68.8, 'roster-unfilled-shifts': 2, 'roster-staff-pool-agency-share': 46.2, 'roster-late-changes': 66.7 });

  // The 6th alone: S1 and S3. Needed 10, filled 5 + 4 = 9, at the start 6 + 4 = 10, people 11, pool or agency 4.
  const sixth = await kpis(TODAY, TODAY);
  assert.deepEqual(plain(sixth.values), {
    shifts: 2, recorded: 2, notRecorded: 0,
    needed: 10, filled: 9, fillRate: 90, fillRateAtStart: 100,
    unfilledShifts: 1, unfilledShare: 50,
    people: 11, staffPoolOrAgency: 4, staffPoolAgencyShare: 36.4,
    lateChanges: 2, lateChangesPer100: 100,
  });
  // The 7th alone: S2 recorded, S4 started and never recorded.
  const seventh = await kpis('2026-11-07', '2026-11-07');
  assert.deepEqual(plain(seventh.values), {
    shifts: 2, recorded: 1, notRecorded: 1,
    needed: 6, filled: 2, fillRate: 33.3, fillRateAtStart: 33.3,
    unfilledShifts: 1, unfilledShare: 100,
    people: 2, staffPoolOrAgency: 2, staffPoolAgencyShare: 100,
    lateChanges: 0, lateChangesPer100: 0,
  });
  // The two days are the sum of the days.
  for (const k of ['shifts', 'recorded', 'notRecorded', 'needed', 'filled', 'unfilledShifts', 'people', 'staffPoolOrAgency', 'lateChanges']) {
    assert.equal(both.values[k], sixth.values[k] + seventh.values[k], `${k}: the period is the sum of its days`);
  }
});

t('by hand: the same figures from the raw event log alone, through the pure functions with no commands', async () => {
  const { core } = await smallLog();
  const evs = (await core.events()).filter((e) => rosters.ROSTER_EVENT_TYPES.includes(e.type));
  assert.deepEqual(evs.map((e) => e.type), [
    'roster.pattern-set', 'roster.pattern-set', 'roster.planned', 'roster.planned', 'roster.planned', 'roster.planned',
    'roster.recorded', 'roster.late-change', 'roster.recorded', 'roster.late-change', 'roster.recorded',
  ], 'the small log is 11 roster events');
  const d = rosters.deriveRosters(evs, { packs: [PACK] });
  assert.equal(d.patterns.size, 2);
  assert.equal(d.shifts.size, 4);
  const k = rosters.rosterKpis(d, { since: at(TODAY, '00:00'), until: at('2026-11-08', '00:00'), now: at('2026-11-07', '20:00') });
  assert.deepEqual([k.needed, k.filled, k.fillRate, k.people, k.staffPoolOrAgency, k.unfilledShifts, k.lateChanges, k.notRecorded], [16, 11, 68.8, 13, 6, 2, 2, 1]);
  // Before the night of the 7th starts (19:00), it is not yet counted as not recorded.
  assert.equal(rosters.rosterKpis(d, { since: at(TODAY, '00:00'), until: at('2026-11-08', '00:00'), now: at('2026-11-07', '18:59') }).notRecorded, 0);
  // With no "now" given, not recorded has no figure.
  assert.equal(rosters.rosterKpis(d, { since: at(TODAY, '00:00'), until: at('2026-11-08', '00:00') }).notRecorded, null);
  // hasUnfilledRole and staffingOf by hand on S1.
  const s1 = d.shifts.get('shift-00001');
  assert.equal(rosters.hasUnfilledRole(s1), true);
  assert.deepEqual(rosters.staffingOf(s1, 'atStart').map((r) => [r.staffRole, r.filled, r.notCovered]), [['registered-nurse', 4, 0], ['care-assistant', 3, 0]]);
  assert.deepEqual(rosters.staffingOf(s1, 'now').map((r) => [r.staffRole, r.filled, r.notCovered]), [['registered-nurse', 3, 1], ['care-assistant', 3, 0]]);
});
