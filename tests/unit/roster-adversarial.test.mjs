// Adversarial tests for the shared roster or shift object (core/rosters.js, core/roster-commands.js).
// Written by a second agent (swarm 4 Dec, adv-roster) to try to break what the first one built:
// agents, role checks, overlap, midnight and clock changes, bad times, out-of-order and doubled
// events, replay, the measures from the log alone, export and import, markup in imported fields,
// and "measure flows, never people". Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { ROLES } from '../../web/app/core/model.js';
import * as rosters from '../../web/app/core/rosters.js';
import { rosterCommands } from '../../web/app/core/roster-commands.js';

const t = test;
const END = '2026-11-06T18:00:00.000Z'; // a Friday, 14:00 on the example site (UTC-4)
const TODAY = '2026-11-06';
const OFFSET = -240;
const ROLE_IDS = ROLES.map((r) => r.id);
const human = (role) => ({ type: 'human', role });
const agent = (role, name = 'roster-bot') => ({ type: 'agent', role, agent: name });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * 60e3).toISOString();

const NURSING = {
  id: 'adv-ward-nursing', word: 'Ward nursing team', placeTypes: ['ward'],
  staffRoles: { 'registered-nurse': 'Registered nurse', 'care-assistant': 'Care assistant' },
  shifts: [{ id: 'day', word: 'Day', start: '07:00', end: '19:30' }, { id: 'night', word: 'Night', start: '19:00', end: '07:30' }],
  planRoles: ['ops-manager', 'bed-manager'], recordRoles: ['ward-nurse'],
};
const ED = {
  id: 'adv-ed-team', word: 'Emergency department team', placeTypes: ['department'],
  staffRoles: { 'registered-nurse': 'Registered nurse', 'emergency-doctor': 'Emergency doctor' },
  shifts: [{ id: 'early', word: 'Early', start: '08:00', end: '16:00' }],
  planRoles: ['ops-manager'], recordRoles: ['ae-nic'],
};
const PACK = { id: 'advroster', SHIFT_TEAMS: [NURSING, ED] };
const LIST = rosterCommands([PACK]);
const CMDS = Object.fromEntries(LIST.map((c) => [c.name, c]));

async function run(core, name, input, role, { wards = null, actor = null } = {}) {
  const c = CMDS[name];
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
  if (!c.roles.includes(role)) throw new CommandError('forbidden', `${role} cannot run ${name}`);
  return c.run(core, input, { actor: actor || human(role), wards });
}
async function site() {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return { core, time };
}
const RN4CA2 = [{ staffRole: 'registered-nurse', needed: 4 }, { staffRole: 'care-assistant', needed: 2 }];
// A key given as undefined is left out (so { shift: undefined } means no default shift, not a bad one).
const pattern = (core, over = {}, role = 'ops-manager') => run(core, 'ospeli_rosters_pattern_set', Object.fromEntries(Object.entries({ team: NURSING.id, placeId: 'ward-a1', shift: 'day', roles: RN4CA2, ...over }).filter(([, v]) => v !== undefined)), role);
const edPattern = (core, role = 'ops-manager') => run(core, 'ospeli_rosters_pattern_set', { team: ED.id, placeId: 'dept-emergency', shift: 'early', roles: [{ staffRole: 'emergency-doctor', needed: 2 }] }, role);
const plan = (core, patternId, from = TODAY, to = TODAY, role = 'ops-manager') => run(core, 'ospeli_rosters_plan', { patternId, from, to }, role);
const record = (core, shiftId, roles, role = 'ward-nurse', opts) => run(core, 'ospeli_rosters_record', { shiftId, roles }, role, opts);
const late = (core, shiftId, over = {}, role = 'ward-nurse', opts) => run(core, 'ospeli_rosters_late_change', { shiftId, staffRole: 'registered-nurse', cover: 'own', change: -1, reason: 'Left the shift early', ...over }, role, opts);
const derive = async (core) => rosters.deriveRosters(await core.events(), { packs: [PACK] });
const FULL = [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'care-assistant', own: 2 }];

// ---------------------------------------------------------------- agents and roles

t('an agent cannot record or change who is on a shift, under any recording role, through precheck or run', async () => {
  const { core, time } = await site();
  const { shiftIds: [id] } = await plan(core, (await pattern(core)).patternId);
  time.now = at(TODAY, '07:05');
  for (const role of ROLE_IDS) {
    await assert.rejects(CMDS.ospeli_rosters_record.precheck(core, { shiftId: id, roles: FULL }, { actor: agent(role) }), code('forbidden'), `record precheck as agent ${role}`);
    await assert.rejects(CMDS.ospeli_rosters_record.run(core, { shiftId: id, roles: FULL }, { actor: agent(role) }), code('forbidden'), `record run as agent ${role}`);
  }
  // An agent with no role at all is still an agent.
  await assert.rejects(CMDS.ospeli_rosters_record.run(core, { shiftId: id, roles: FULL }, { actor: { type: 'agent', agent: 'x' } }), code('forbidden'));
  assert.equal((await core.events({ type: 'roster.recorded' })).length, 0);
  await record(core, id, FULL);
  for (const role of ROLE_IDS) {
    await assert.rejects(CMDS.ospeli_rosters_late_change.run(core, { shiftId: id, staffRole: 'registered-nurse', cover: 'own', change: -1, reason: 'Did not arrive' }, { actor: agent(role) }), code('forbidden'), `late change as agent ${role}`);
  }
  assert.equal((await core.events({ type: 'roster.late-change' })).length, 0);
  // The command list tells the gate the same thing.
  assert.equal(CMDS.ospeli_rosters_record.witness, true); // people only by the witness rule (#227)
  assert.equal(CMDS.ospeli_rosters_late_change.witness, true);
  for (const c of LIST.filter((x) => x.kind === 'write')) assert.equal(c.approval, true, `${c.name}: a person approves`);
});

t('role checks hold per team, for every role of the site, on every write', async () => {
  const { core, time } = await site();
  const ward = await pattern(core);
  const ed = await edPattern(core);
  const { shiftIds: [ws] } = await plan(core, ward.patternId);
  const { shiftIds: [es] } = await plan(core, ed.patternId);
  time.now = at(TODAY, '08:05');
  for (const role of ROLE_IDS) {
    const canPlanWard = NURSING.planRoles.includes(role); const canPlanEd = ED.planRoles.includes(role);
    const canRecWard = NURSING.recordRoles.includes(role); const canRecEd = ED.recordRoles.includes(role);
    const check = async (p, allowed, what) => {
      if (allowed) return p.catch((e) => { if (e.code === 'forbidden') assert.fail(`${role} refused: ${what}`); });
      return assert.rejects(p, code('forbidden'), `${role} must not ${what}`);
    };
    // Through the command's own check (bypassing the union role list the layer checks first).
    const as = (name, input) => CMDS[name].precheck(core, input, { actor: human(role) });
    await check(as('ospeli_rosters_pattern_set', { team: NURSING.id, placeId: 'ward-a2', shift: 'day', roles: RN4CA2 }), canPlanWard, 'set a ward pattern');
    await check(as('ospeli_rosters_pattern_set', { team: ED.id, placeId: 'dept-emergency', shift: 'early', roles: [{ staffRole: 'registered-nurse', needed: 3 }] }), canPlanEd, 'set an ED pattern');
    await check(as('ospeli_rosters_plan', { patternId: ward.patternId, from: TODAY, to: '2026-11-08' }), canPlanWard, 'plan ward shifts');
    await check(as('ospeli_rosters_plan', { patternId: ed.patternId, from: TODAY, to: '2026-11-08' }), canPlanEd, 'plan ED shifts');
    await check(as('ospeli_rosters_record', { shiftId: ws, roles: FULL }), canRecWard, 'record a ward shift');
    await check(as('ospeli_rosters_record', { shiftId: es, roles: [{ staffRole: 'emergency-doctor', own: 2 }] }), canRecEd, 'record an ED shift');
  }
  // A ward nurse may record a ward shift but not the emergency department's, and the other way round.
  await assert.rejects(record(core, es, [{ staffRole: 'emergency-doctor', own: 2 }], 'ward-nurse'), code('forbidden'));
  await assert.rejects(record(core, ws, FULL, 'ae-nic'), code('forbidden'));
  await record(core, es, [{ staffRole: 'emergency-doctor', own: 2 }], 'ae-nic');
  await assert.rejects(late(core, es, { staffRole: 'emergency-doctor' }, 'ward-nurse'), code('forbidden'));
});

// ---------------------------------------------------------------- overlap and doubling

t('overlapping patterns at one place are kept apart, and two plans at once never plan a day twice or reuse an id', async () => {
  const { core } = await site();
  const day = (await pattern(core)).patternId;
  const long = (await run(core, 'ospeli_rosters_pattern_set', { team: NURSING.id, placeId: 'ward-a1', start: '07:00', end: '21:00', roles: RN4CA2 }, 'ops-manager')).patternId;
  assert.notEqual(day, long, 'same start, other end: another pattern');
  const [a, b] = await Promise.all([plan(core, day, TODAY, '2026-11-10'), plan(core, day, '2026-11-08', '2026-11-12')]);
  assert.equal(a.planned + b.planned, 7, 'six-to-twelve is seven days, each once');
  await plan(core, long, TODAY, '2026-11-12');
  const evs = await core.events({ type: 'roster.planned' });
  assert.equal(new Set(evs.map((e) => e.subject)).size, evs.length, 'every shift id is used once');
  const d = await derive(core);
  assert.equal(d.shifts.size, 14);
  const keys = [...d.shifts.values()].map((s) => `${s.patternId}|${s.date}`);
  assert.equal(new Set(keys).size, keys.length);
});

t('filling a shift twice: a second imported record, a record of an unplanned shift, and a doubled plan are all ignored on replay', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  time.now = at(TODAY, '07:05');
  await record(core, id, FULL);
  await core.appendEvent({ type: 'roster.recorded', subject: id, actorRole: 'ward-nurse', at: at(TODAY, '07:06'), data: { roles: [{ staffRole: 'registered-nurse', own: 99 }, { staffRole: 'care-assistant', own: 99 }] } });
  await core.appendEvent({ type: 'roster.recorded', subject: 'shift-00099', actorRole: 'ward-nurse', at: at(TODAY, '07:06'), data: { roles: FULL } });
  await core.appendEvent({ type: 'roster.planned', subject: 'shift-00050', actorRole: 'ops-manager', at: at(TODAY, '07:07'), data: { patternId, date: TODAY, start: '07:00', end: '19:30', startAt: at(TODAY, '07:00'), endAt: at(TODAY, '19:30'), roles: RN4CA2 } });
  const d = await derive(core);
  assert.equal(d.shifts.size, 1, 'one shift per pattern and day');
  assert.equal(d.shifts.get(id).now['registered-nurse'].own, 4, 'the first record stands');
  assert.equal(d.shifts.has('shift-00099'), false);
  // The next id the commands hand out is past every id in the log, even ignored ones.
  const { shiftIds } = await plan(core, patternId, TODAY, '2026-11-07');
  assert.deepEqual(shiftIds, ['shift-00051']);
});

// ---------------------------------------------------------------- times

t('every start and end on the quarter hour gives a shift longer than nothing and shorter than a day', () => {
  const hhmm = [];
  for (let h = 0; h < 24; h++) for (const m of [0, 15, 30, 45]) hhmm.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
  for (const offset of [-600, -240, 0, 330, 840]) {
    for (const s of hhmm) for (const e of hhmm) {
      if (s === e) continue;
      const m = rosters.shiftMoments('2026-11-06', s, e, offset);
      assert.ok(m.minutes > 0 && m.minutes < 1440, `${s}-${e} at ${offset}: ${m.minutes}`);
      assert.equal(rosters.isOvernight(s, e), e < s);
      assert.equal(rosters.localDate(m.startAt, offset), '2026-11-06', 'listed on the day it starts');
    }
  }
});

t('across midnight at the end of a month, a year and a leap day', () => {
  const m1 = rosters.shiftMoments('2026-12-31', '19:00', '07:30', OFFSET);
  assert.deepEqual([m1.startAt, m1.endAt], [at('2026-12-31', '19:00'), at('2027-01-01', '07:30')]);
  const m2 = rosters.shiftMoments('2028-02-28', '22:00', '06:00', OFFSET);
  assert.equal(m2.endAt, at('2028-02-29', '06:00'));
  const m3 = rosters.shiftMoments('2027-02-28', '22:00', '06:00', OFFSET);
  assert.equal(m3.endAt, at('2027-03-01', '06:00'));
  assert.equal(rosters.validDate('2027-02-29'), false);
  assert.equal(rosters.validDate('2028-02-29'), true);
  assert.equal(rosters.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(rosters.weekdayOf('2026-11-09'), 1, 'a Monday');
  assert.equal(rosters.weekdayOf('2026-11-08'), 7, 'a Sunday');
});

t('a clock change: the moments a shift was planned with are kept in its event, whatever the site offset is later', async () => {
  // The site keeps one UTC offset (utcOffsetMinutes). A site whose clocks change sets its offset; a
  // shift already planned keeps the moments worked out when it was planned, so its length and its
  // place in a period never move under it.
  const { core } = await site();
  const { patternId } = await pattern(core, { shift: 'night' });
  const { shiftIds: [id] } = await plan(core, patternId);
  const before = (await derive(core)).shifts.get(id);
  const siteEnt = (await core.listEntities('site'))[0];
  await core.putEntity({ ...siteEnt, utcOffsetMinutes: OFFSET + 60 }, 'ops-manager');
  const after = (await derive(core)).shifts.get(id);
  assert.deepEqual([after.startAt, after.endAt], [before.startAt, before.endAt]);
  // A new plan uses the new offset: the 7th's night starts an hour earlier in UTC, still 12.5 hours long.
  await plan(core, patternId, '2026-11-07', '2026-11-07');
  const next = [...(await derive(core)).shifts.values()].find((s) => s.date === '2026-11-07');
  assert.equal(Date.parse(next.startAt), Date.parse(at('2026-11-07', '19:00')) - 3600e3);
  assert.equal((Date.parse(next.endAt) - Date.parse(next.startAt)) / 60e3, 750);
});

t('end before start, no length and too long: refused by the command and ignored when imported', async () => {
  const { core } = await site();
  await assert.rejects(pattern(core, { shift: undefined, start: '07:00', end: '07:00' }), code('invalid-input'), 'no length');
  await assert.rejects(pattern(core, { shift: 'day', start: '19:30' }), code('invalid-input'), 'a start moved onto the end');
  await assert.rejects(pattern(core, { shift: undefined, start: '24:00', end: '07:00' }), code('invalid-input'));
  await assert.rejects(pattern(core, { shift: undefined, start: '07:00' }), code('invalid-input'), 'no end');
  await assert.rejects(pattern(core, { roles: [{ staffRole: 'registered-nurse', needed: -1 }] }), code('invalid-input'));
  await assert.rejects(pattern(core, { roles: [{ staffRole: 'registered-nurse', needed: 1.5 }] }), code('invalid-input'));
  await assert.rejects(pattern(core, { weekdays: [] }), code('invalid-input'));
  await assert.rejects(pattern(core, { weekdays: [0] }), code('invalid-input'));
  await assert.rejects(pattern(core, { weekdays: [8] }), code('invalid-input'));
  const { patternId } = await pattern(core);
  const imp = (subject, over) => core.appendEvent({ type: 'roster.planned', subject, actorRole: 'ops-manager', at: END,
    data: { patternId, date: '2026-11-20', start: '07:00', end: '19:30', startAt: at('2026-11-20', '07:00'), endAt: at('2026-11-20', '19:30'), roles: RN4CA2, ...over } });
  await imp('shift-00101', { endAt: at('2026-11-20', '06:00') }); // ends before it starts
  await imp('shift-00102', { endAt: at('2026-11-20', '07:00') }); // no length
  await imp('shift-00103', { endAt: at('2026-11-22', '07:00') }); // two days long
  await imp('shift-00104', { roles: [{ staffRole: 'registered-nurse', needed: -2 }] });
  await imp('shift-00105', { date: '2026-02-30' });
  await core.appendEvent({ type: 'roster.pattern-set', subject: 'spat-00077', actorRole: 'ops-manager', at: END, data: { team: NURSING.id, placeId: 'ward-a2', start: '08:00', end: '08:00', roles: RN4CA2 } });
  const d = await derive(core);
  assert.equal(d.shifts.size, 0);
  assert.equal(d.patterns.has('spat-00077'), false);
});

// ---------------------------------------------------------------- out of order

t('out of order: a late change before the record, a record before the plan, and a change below zero are ignored on replay', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  await core.appendEvent({ type: 'roster.late-change', subject: id, actorRole: 'ward-nurse', at: END, data: { staffRole: 'registered-nurse', cover: 'own', change: 5, reason: 'Extra cover arranged' } });
  await core.appendEvent({ type: 'roster.recorded', subject: 'shift-00002', actorRole: 'ward-nurse', at: END, data: { roles: FULL } });
  await plan(core, patternId, TODAY, '2026-11-07'); // shift-00002 is planned only now
  time.now = at(TODAY, '07:05');
  await record(core, id, FULL);
  await core.appendEvent({ type: 'roster.late-change', subject: id, actorRole: 'ward-nurse', at: at(TODAY, '08:00'), data: { staffRole: 'registered-nurse', cover: 'agency', change: -1, reason: 'Did not arrive' } });
  const d = await derive(core);
  assert.equal(d.shifts.get(id).now['registered-nurse'].own, 4, 'the early change did not count');
  assert.equal(d.shifts.get(id).changes.length, 0);
  assert.equal(d.shifts.get('shift-00002').state, 'planned', 'the early record did not count');
  // The commands agree with the replay.
  await assert.rejects(late(core, 'shift-00002'), code('conflict'));
  await assert.rejects(late(core, id, { cover: 'agency' }), code('conflict'));
});

t('a late change naming a built-in object key (constructor, toString) is ignored and changes nothing outside the roster', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  time.now = at(TODAY, '07:05');
  await record(core, id, FULL);
  for (const staffRole of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
    await core.appendEvent({ type: 'roster.late-change', subject: id, actorRole: 'ward-nurse', at: at(TODAY, '08:00'), data: { staffRole, cover: 'own', change: 1, reason: 'Arrived late' } });
  }
  const d = await derive(core);
  const s = d.shifts.get(id);
  assert.equal(s.changes.length, 0, 'no change for a staff role the shift does not have');
  assert.equal(Object.hasOwn(Object, 'own'), false, 'the global Object is untouched');
  assert.equal(Object.hasOwn(Function.prototype, 'own'), false);
  const k = rosters.rosterKpis(d, { until: '2027-01-01T00:00:00.000Z' });
  assert.equal(k.lateChanges, 0);
  // And a planned shift whose role is such a key can be recorded like any other on replay.
  await core.appendEvent({ type: 'roster.planned', subject: 'shift-00200', actorRole: 'ops-manager', at: END, data: { patternId, date: '2026-11-21', start: '07:00', end: '19:30', startAt: at('2026-11-21', '07:00'), endAt: at('2026-11-21', '19:30'), roles: [{ staffRole: 'constructor', needed: 1 }] } });
  await core.appendEvent({ type: 'roster.recorded', subject: 'shift-00200', actorRole: 'ward-nurse', at: at('2026-11-21', '07:00'), data: { roles: [{ staffRole: 'constructor', own: 1 }] } });
  const s2 = (await derive(core)).shifts.get('shift-00200');
  assert.equal(s2.state, 'recorded');
  assert.equal(s2.now.constructor.own, 1);
});

// ---------------------------------------------------------------- replay and measures

// A small seeded random walk of commands, the same every run.
function rng(seed) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; }; }
async function randomWalk(seed) {
  const r = rng(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const { core, time } = await site();
  const pats = [];
  for (const w of ['ward-a1', 'ward-a2', 'ward-b1']) for (const sh of ['day', 'night']) {
    pats.push((await pattern(core, { placeId: w, shift: sh, roles: [{ staffRole: 'registered-nurse', needed: 1 + Math.floor(r() * 5) }, { staffRole: 'care-assistant', needed: Math.floor(r() * 3) }] })).patternId);
  }
  for (const p of pats) await plan(core, p, TODAY, '2026-11-12');
  const ids = [...(await derive(core)).shifts.keys()];
  let clock = Date.parse(at(TODAY, '06:30'));
  for (let i = 0; i < 60; i++) {
    clock += Math.floor(r() * 90) * 60e3;
    time.now = new Date(clock).toISOString();
    const id = pick(ids);
    try {
      if (r() < 0.5) {
        await record(core, id, ['registered-nurse', 'care-assistant'].map((staffRole) => ({ staffRole, own: Math.floor(r() * 4), staffPool: Math.floor(r() * 2), agency: Math.floor(r() * 2) })));
      } else {
        const up = r() < 0.5;
        await late(core, id, { staffRole: pick(['registered-nurse', 'care-assistant']), cover: pick(rosters.COVER_KEYS), change: up ? 1 : -1, reason: up ? 'Arrived late' : 'Did not arrive', again: true });
      }
    } catch (e) { if (!(e instanceof CommandError)) throw e; }
  }
  return { core, time };
}

t('replay equals live: every shift read through the commands matches a fresh replay of the log and of a copy of it', async () => {
  const { core } = await randomWalk(42);
  const evs = await core.events();
  const live = rosters.deriveRosters(evs, { packs: [PACK] });
  const copy = rosters.deriveRosters(JSON.parse(JSON.stringify(evs)), { packs: [PACK] });
  const plain = (d) => JSON.parse(JSON.stringify({ p: [...d.patterns.values()], s: [...d.shifts.values()] }));
  assert.deepEqual(plain(copy), plain(live));
  assert.ok([...live.shifts.values()].some((s) => s.state === 'recorded') && [...live.shifts.values()].some((s) => s.changes.length));
  // Each prefix of the log replays without throwing, and the state only moves forward.
  let lastRecorded = 0;
  for (let n = 0; n <= evs.length; n += 7) {
    const recd = [...rosters.deriveRosters(evs.slice(0, n), { packs: [PACK] }).shifts.values()].filter((s) => s.state === 'recorded').length;
    assert.ok(recd >= lastRecorded); lastRecorded = recd;
  }
  const list = await run(core, 'ospeli_rosters_list', { limit: 500 }, 'coo');
  assert.equal(list.total, live.shifts.size);
  for (const out of list.shifts) {
    const s = live.shifts.get(out.id);
    const rows = rosters.staffingOf(s);
    assert.equal(out.needed, s.roles.reduce((n, x) => n + x.needed, 0));
    assert.equal(out.filled, s.state === 'recorded' ? rows.reduce((n, x) => n + x.filled, 0) : null);
    assert.equal(out.unfilledRole, s.state === 'recorded' && rows.some((x) => x.filled < x.needed));
  }
});

t('the measures recomputed from the raw log alone, with an independent reading, over a random walk', async () => {
  for (const seed of [1, 7, 99]) {
    const { core } = await randomWalk(seed);
    const evs = await core.events();
    // Independent reading: first plan per pattern and day, first record per shift, changes after a record that stay at or above zero.
    const planned = new Map(); const seenDay = new Set(); const counts = new Map(); const nChanges = new Map();
    for (const e of evs) {
      if (e.type === 'roster.planned' && !planned.has(e.subject) && !seenDay.has(`${e.data.patternId}|${e.data.date}`)) { planned.set(e.subject, e.data); seenDay.add(`${e.data.patternId}|${e.data.date}`); }
      if (e.type === 'roster.recorded' && planned.has(e.subject) && !counts.has(e.subject)) counts.set(e.subject, Object.fromEntries(e.data.roles.map((x) => [x.staffRole, { own: 0, extraHours: 0, staffPool: 0, agency: 0, moved: 0, ...x }])));
      if (e.type === 'roster.late-change' && counts.has(e.subject)) {
        const c = counts.get(e.subject)[e.data.staffRole];
        if (c[e.data.cover] + e.data.change >= 0) { c[e.data.cover] += e.data.change; nChanges.set(e.subject, (nChanges.get(e.subject) || 0) + 1); }
      }
    }
    const from = TODAY; const to = '2026-11-10';
    const lo = at(from, '00:00'); const hi = at('2026-11-11', '00:00');
    let shifts = 0; let rec = 0; let need = 0; let fill = 0; let ppl = 0; let pa = 0; let unf = 0; let ch = 0;
    for (const [id, p] of planned) {
      if (!(p.startAt >= lo && p.startAt < hi)) continue;
      shifts++;
      if (!counts.has(id)) continue;
      rec++; let short = false;
      for (const role of p.roles) {
        const c = counts.get(id)[role.staffRole];
        const f = c.own + c.extraHours + c.staffPool + c.agency + c.moved;
        need += role.needed; fill += Math.min(f, role.needed); ppl += f; pa += c.staffPool + c.agency;
        if (f < role.needed) short = true;
      }
      if (short) unf++;
      ch += nChanges.get(id) || 0;
    }
    const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
    const k = await run(core, 'ospeli_rosters_kpis', { from, to }, 'coo');
    const v = Object.fromEntries(k.kpis.map((x) => [x.id, x.value]));
    assert.deepEqual([k.values.shifts, k.values.recorded], [shifts, rec], `seed ${seed}`);
    assert.ok(rec > 0, `seed ${seed}: something recorded`);
    assert.equal(v['roster-fill-rate'], pct(fill, need), `seed ${seed}: fill rate`);
    assert.equal(v['roster-unfilled-shifts'], unf, `seed ${seed}: unfilled shifts`);
    assert.equal(v['roster-staff-pool-agency-share'], pct(pa, ppl), `seed ${seed}: pool or agency share`);
    assert.equal(v['roster-late-changes'], pct(ch, rec), `seed ${seed}: late changes`);
    assert.ok(v['roster-fill-rate'] == null || (v['roster-fill-rate'] >= 0 && v['roster-fill-rate'] <= 100), 'a fill rate is never over 100');
  }
});

t('a measure never reads better because a shift was not recorded, and a period with nothing recorded has no figure', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  await plan(core, patternId, TODAY, '2026-11-08');
  time.now = at('2026-11-08', '20:00');
  const k = await run(core, 'ospeli_rosters_kpis', { from: TODAY, to: '2026-11-08' }, 'coo');
  assert.deepEqual([k.values.recorded, k.values.notRecorded, k.values.fillRate, k.values.unfilledShare], [0, 3, null, null]);
  for (const x of k.kpis.filter((y) => y.unit === '%')) assert.equal(x.value, null, `${x.id}: no figure from no data`);
});

// ---------------------------------------------------------------- export and import

t('export and import: a site with a roster comes back whole, with the same shifts and the same measures', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  await plan(core, patternId, TODAY, '2026-11-08');
  time.now = at(TODAY, '07:05');
  await record(core, 'shift-00001', [{ staffRole: 'registered-nurse', own: 2, staffPool: 1, agency: 1 }, { staffRole: 'care-assistant', own: 1, moved: 1 }]);
  time.now = at(TODAY, '09:00');
  await late(core, 'shift-00001', { cover: 'staffPool', reason: 'Did not arrive' });
  const file = JSON.parse(JSON.stringify(await core.exportData()));
  const errs = await core.validateImport(file);
  assert.deepEqual(errs, [], 'a file this build wrote is accepted by this build');
  const other = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await other.importData(file, 'ops-manager');
  const a = await derive(core); const b = await derive(other);
  assert.deepEqual(JSON.parse(JSON.stringify([...b.shifts.values()])), JSON.parse(JSON.stringify([...a.shifts.values()])));
  const ka = await run(core, 'ospeli_rosters_kpis', { from: TODAY, to: '2026-11-08' }, 'coo');
  const kb = await run(other, 'ospeli_rosters_kpis', { from: TODAY, to: '2026-11-08' }, 'coo');
  assert.deepEqual(kb.values, ka.values);
  // Still refused: a person's name riding along in a roster event's data.
  const bad = JSON.parse(JSON.stringify(file));
  bad.events.find((e) => e.type === 'roster.recorded').data.roles[0].staffName = 'Ward Placeholder';
  assert.ok((await core.validateImport(bad)).length > 0, 'a staffName key is still refused');
  const bad2 = JSON.parse(JSON.stringify(file));
  bad2.events.find((e) => e.type === 'roster.recorded').data.staffId = 'E1234';
  assert.ok((await core.validateImport(bad2)).length > 0, 'a staffId key is still refused');
  const bad3 = JSON.parse(JSON.stringify(file));
  bad3.events.find((e) => e.type === 'roster.recorded').data.roles[0].staffRole = 'Dr Jane Placeholder';
  assert.ok((await core.validateImport(bad3)).length > 0, 'a name in a staff role value is still refused');
});

// ---------------------------------------------------------------- markup and people

t('markup in an imported roster event never reaches a list, a shift or a measure', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  time.now = at(TODAY, '07:05');
  await record(core, id, FULL);
  const X = '<img src=x onerror=alert(1)>';
  const add = (type, subject, data) => core.appendEvent({ type, subject, actorRole: 'ward-nurse', at: at(TODAY, '08:00'), data });
  await add('roster.late-change', id, { staffRole: 'registered-nurse', cover: 'own', change: -1, reason: X });
  await add('roster.late-change', id, { staffRole: X, cover: 'own', change: -1, reason: 'Did not arrive' });
  await add('roster.late-change', id, { staffRole: 'registered-nurse', cover: X, change: -1, reason: 'Did not arrive' });
  await add('roster.pattern-set', 'spat-00050', { team: X, placeId: 'ward-a2', start: '07:00', end: '19:00', roles: RN4CA2 });
  await add('roster.pattern-set', 'spat-00051', { team: NURSING.id, placeId: X, start: '07:00', end: '19:00', roles: RN4CA2 });
  await add('roster.pattern-set', 'spat-00052', { team: NURSING.id, placeId: 'ward-a2', start: X, end: '19:00', roles: RN4CA2 });
  await add('roster.planned', 'shift-00060', { patternId, date: '2026-11-25', start: '07:00', end: '19:30', startAt: at('2026-11-25', '07:00'), endAt: at('2026-11-25', '19:30'), roles: [{ staffRole: X, needed: 1 }] });
  const outs = [
    await run(core, 'ospeli_rosters_list', { format: 'detailed' }, 'coo'),
    await run(core, 'ospeli_rosters_get', { shiftId: id }, 'coo'),
    await run(core, 'ospeli_rosters_patterns', {}, 'coo'),
    await run(core, 'ospeli_rosters_kpis', {}, 'coo'),
  ];
  for (const o of outs) assert.ok(!JSON.stringify(o).includes('<img'), 'no markup in any answer');
});

t('measure flows, never people: no answer names, ranks or scores a person, and every "by" is an app role', async () => {
  const { core } = await randomWalk(5);
  const PERSON = /name|person|people|staffId|employee|phone|email|who|rank|score|best|worst|top|performance/i;
  const walk = (v, path, hits) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, hits));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
      // A place's name (a ward), a state's name, a team's word and a staff role's word are allowed; nothing else.
      // A measure's own name, and "people" as a head count (a number), are allowed too.
      const allowed = ['placeName', 'stateName', 'staffRoleWord', 'teamWord'].includes(k) || (k === 'name' && /\.kpis\[\d+\]$/.test(path)) || (k === 'people' && Number.isInteger(x));
      if (PERSON.test(k) && !allowed) hits.push(`${path}.${k}`);
      if (/ByRole$|^byRole$/.test(k) && x != null) assert.ok(ROLE_IDS.includes(x), `${path}.${k} is an app role`);
      walk(x, `${path}.${k}`, hits);
    }
  };
  const hits = [];
  walk(await run(core, 'ospeli_rosters_list', { format: 'detailed', limit: 500 }, 'coo'), 'list', hits);
  for (const s of (await run(core, 'ospeli_rosters_list', { state: 'recorded', limit: 500 }, 'coo')).shifts.slice(0, 10)) walk(await run(core, 'ospeli_rosters_get', { shiftId: s.id }, 'coo'), 'get', hits);
  walk(await run(core, 'ospeli_rosters_patterns', {}, 'coo'), 'patterns', hits);
  walk(await run(core, 'ospeli_rosters_kpis', {}, 'coo'), 'kpis', hits);
  walk(await run(core, 'ospeli_rosters_teams', {}, 'coo'), 'teams', hits);
  assert.deepEqual(hits, []);
  // No measure is per person or per role-holder: each is over places and staff roles.
  for (const k of rosters.ROSTER_KPIS) assert.doesNotMatch(`${k.name} ${k.definition}`, /per (person|nurse|member|staff)|each (person|nurse|member)|rank/i);
  // No input on any command can carry a person: every string is a pick or a pattern.
  for (const c of LIST) for (const [k, s] of Object.entries(c.input.properties || {})) {
    if (s.type === 'string') assert.ok(s.enum || s.pattern || s.format, `${c.name}.${k} is a pick, never typed text`);
  }
});
