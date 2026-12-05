// The shared roster or shift object (core/rosters.js, core/roster-commands.js): staffing levels
// by role for a team at a place, shift by shift. Counts only, never people: no name, no staff id,
// no phone, no person's hours. Built 4 Dec 2026 (swarm lane B). Synthetic data only (the
// fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { listCommands, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { ROLES, validateEvent } from '../../web/app/core/model.js';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { OUTSIDE_WARDS } from '../../web/app/core/kit.js';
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

// Teams written the way a module pack would, with roles that exist in every build.
const NURSING = {
  id: 'test-ward-nursing', word: 'Ward nursing team', placeTypes: ['ward'],
  staffRoles: { 'registered-nurse': 'Registered nurse', 'care-assistant': 'Care assistant' },
  shifts: [{ id: 'day', word: 'Day', start: '07:00', end: '19:30' }, { id: 'night', word: 'Night', start: '19:00', end: '07:30' }],
  planRoles: ['ops-manager', 'bed-manager'], recordRoles: ['ward-nurse'],
};
const ED = {
  id: 'test-ed-team', word: 'Emergency department team', placeTypes: ['department'],
  staffRoles: { 'registered-nurse': 'Registered nurse', 'emergency-doctor': 'Emergency doctor' },
  shifts: [{ id: 'early', word: 'Early', start: '08:00', end: '16:00' }],
  planRoles: ['ops-manager'], recordRoles: ['ae-nic'],
};
const PACK = { id: 'testroster', SHIFT_TEAMS: [NURSING, ED] };
const LIST = rosterCommands([PACK]);
const CMDS = Object.fromEntries(LIST.map((c) => [c.name, c]));

// Run a command the way the command layer does for a person: schema first, then the role list, then the command.
async function run(core, name, input, role, { wards = null } = {}) {
  const c = CMDS[name];
  assert.ok(c, `command ${name} exists`);
  const errs = validate(c.input, input);
  if (errs.length) throw new CommandError('invalid-input', errs.join('; '));
  if (!c.roles.includes(role)) throw new CommandError('forbidden', `${role} cannot run ${name}`);
  return c.run(core, input, { actor: human(role), wards });
}
async function site() {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return { core, time };
}
const setTime = (time, iso) => { time.now = iso; };
const pattern = (core, over = {}, role = 'ops-manager') => run(core, 'ospeli_rosters_pattern_set', {
  team: NURSING.id, placeId: 'ward-a1', shift: 'day', roles: [{ staffRole: 'registered-nurse', needed: 4 }, { staffRole: 'care-assistant', needed: 2 }], ...over }, role);
const plan = (core, patternId, from = TODAY, to = TODAY, role = 'ops-manager') => run(core, 'ospeli_rosters_plan', { patternId, from, to }, role);
const record = (core, shiftId, roles, role = 'ward-nurse') => run(core, 'ospeli_rosters_record', { shiftId, roles }, role);
const late = (core, shiftId, over, role = 'ward-nurse') => run(core, 'ospeli_rosters_late_change', { shiftId, staffRole: 'registered-nurse', cover: 'own', change: -1, reason: 'Left the shift early', ...over }, role);
const derive = async (core) => rosters.deriveRosters(await core.events(), { packs: [PACK] });

t('a pack\'s teams are checked when they are added; a key that would hold a person is refused', () => {
  const team = (over) => ({ ...NURSING, id: 'x-team', ...over });
  const bad = (tm, why) => assert.throws(() => rosters.rosterCatalogue([{ id: 'm', SHIFT_TEAMS: [tm] }], ROLE_IDS), why);
  bad(team({ id: 'Bad Id' }), /id must be/);
  bad(team({ placeTypes: ['bed'] }), /place type/);
  bad(team({ staffRoles: {} }), /staffRoles/);
  bad(team({ planRoles: ['roster-wizard'] }), /unknown role/);
  bad(team({ recordRoles: [] }), /recordRoles/);
  bad(team({ shifts: [] }), /at least one/);
  bad(team({ shifts: [{ id: 'day', word: 'Day', start: '7am', end: '19:30' }] }), /HH:MM/);
  bad(team({ shifts: [{ id: 'day', word: 'Day', start: '07:00', end: '07:00' }] }), /the same/);
  for (const key of ['staffNames', 'names', 'staffIds', 'phone', 'employeeNumbers', 'nurseList']) {
    bad(team({ [key]: ['someone'] }), /never people/);
  }
  bad(team({ shifts: [{ id: 'day', word: 'Day', start: '07:00', end: '19:30', staffName: 'x' }] }), /unknown key/);
  assert.throws(() => rosters.rosterCatalogue([PACK, { id: 'other', SHIFT_TEAMS: [NURSING] }], ROLE_IDS), /already used/);
  const { teams } = rosters.rosterCatalogue([PACK], ROLE_IDS);
  assert.deepEqual([...teams.keys()], [NURSING.id, ED.id]);
});

t('no team, no commands; the registry offers ospeli_rosters_* only when a module declares SHIFT_TEAMS, and no module writes them itself', () => {
  assert.deepEqual(rosterCommands([]), []);
  assert.deepEqual(rosterCommands([{ id: 'none' }]), []);
  const declared = MODULE_PACKS.flatMap((p) => p.SHIFT_TEAMS || []);
  rosters.rosterCatalogue(MODULE_PACKS, ROLE_IDS); // throws on a malformed team
  const offered = listCommands().filter((c) => c.name.startsWith('ospeli_rosters_')).map((c) => c.name);
  assert.deepEqual(offered, rosterCommands(MODULE_PACKS).map((c) => c.name));
  assert.equal(offered.length > 0, declared.length > 0);
  for (const p of MODULE_PACKS) {
    assert.notEqual(p.PREFIX, 'ospeli_rosters_', `${p.id}: ospeli_rosters_ belongs to the core`);
    assert.ok(!String(p.EVENT_PREFIX || '').startsWith('roster.'), `${p.id}: roster.* events belong to the core`);
    for (const c of p.COMMANDS || []) assert.ok(!c.name.startsWith('ospeli_rosters_'), `${p.id} writes no roster command of its own`);
  }
});

t('the roster commands follow the command rules every module command follows', () => {
  assert.deepEqual(LIST.map((c) => c.name), ['ospeli_rosters_teams', 'ospeli_rosters_patterns', 'ospeli_rosters_list', 'ospeli_rosters_get', 'ospeli_rosters_kpis',
    'ospeli_rosters_pattern_set', 'ospeli_rosters_plan', 'ospeli_rosters_record', 'ospeli_rosters_late_change', 'ospeli_rosters_take_back']);
  for (const c of LIST) {
    assert.match(c.name, /^ospeli_rosters_[a-z0-9]+(_[a-z0-9]+)*$/);
    assert.ok(c.roles.length && c.roles.every((r) => ROLE_IDS.includes(r)), `${c.name}: real roles`);
    assert.equal(c.input.additionalProperties, false, `${c.name}: refuses fields it does not know`);
    assert.equal(c.approval, c.kind === 'write');
    assert.ok(c.summary.length >= 30);
    const unbounded = Object.entries(c.input.properties || {}).filter(([, s]) => s.type === 'string' && !s.enum && !s.pattern && s.format !== 'date-time' && !(s.maxLength > 0));
    assert.deepEqual(unbounded.map(([k]) => k), [], `${c.name}: string inputs are bounded`);
    // No typed text anywhere, so no free-text check is needed.
    const typed = Object.entries(c.input.properties || {}).filter(([, s]) => s.type === 'string' && !s.enum && !s.pattern && s.format !== 'date-time');
    assert.deepEqual(typed, [], `${c.name}: takes no typed text`);
    for (const [k, s] of Object.entries(c.input.properties || {})) if (s.type === 'array' && s.items?.type === 'object') assert.equal(s.items.additionalProperties, false, `${c.name}.${k}: each item refuses fields it does not know`);
    if (c.kind === 'write') {
      assert.equal(typeof c.precheck, 'function', `${c.name}: has a precheck`);
      assert.equal(typeof c.wardOf, 'function', `${c.name}: names its ward for the agent gate`);
    }
  }
  // Recording a physical fact is for people only; planning may be proposed by an agent.
  assert.equal(CMDS.ospeli_rosters_record.witness, true); // people only by the witness rule (#227)
  assert.equal(CMDS.ospeli_rosters_late_change.witness, true);
  assert.equal(CMDS.ospeli_rosters_take_back.witness, true); // taking a record back is people only, like the record
  assert.equal(CMDS.ospeli_rosters_pattern_set.agents, undefined);
  assert.equal(CMDS.ospeli_rosters_plan.agents, undefined);
  for (const k of rosters.ROSTER_KPIS) {
    for (const key of ['id', 'name', 'unit', 'definition', 'source']) assert.ok(typeof k[key] === 'string' && k[key].trim(), `KPI ${k.id} has ${key}`);
    assert.match(k.source, /local definition/i, `${k.id}: its source is said plainly, never an invented citation`);
  }
});

t('a pattern is set, changed in place, and the same pattern again writes nothing', async () => {
  const { core } = await site();
  const a = await pattern(core);
  assert.deepEqual([a.status, a.patternId, a.events.length], ['done', 'spat-00001', 1]);
  const same = await pattern(core);
  assert.deepEqual([same.patternId, same.events], ['spat-00001', []], 'nothing written twice');
  const changed = await pattern(core, { roles: [{ staffRole: 'registered-nurse', needed: 5 }, { staffRole: 'care-assistant', needed: 2 }] });
  assert.equal(changed.patternId, 'spat-00001', 'same team, place and times: the same pattern');
  const night = await pattern(core, { shift: 'night' });
  assert.equal(night.patternId, 'spat-00002');
  const d = await derive(core);
  assert.equal(d.patterns.get('spat-00001').roles[0].needed, 5);
  assert.deepEqual([d.patterns.get('spat-00002').start, d.patterns.get('spat-00002').end], ['19:00', '07:30']);
  await assert.rejects(pattern(core, { placeId: 'dept-emergency' }), code('invalid-input'), 'a ward team works on a ward');
  await assert.rejects(pattern(core, { placeId: 'ward-nowhere' }), code('not-found'));
  await assert.rejects(pattern(core, { roles: [{ staffRole: 'emergency-doctor', needed: 1 }] }), code('invalid-input'), 'a staff role of another team');
  await assert.rejects(pattern(core, { roles: [{ staffRole: 'registered-nurse', needed: 0 }] }), code('invalid-input'), 'nobody needed at all');
  await assert.rejects(pattern(core, { roles: [{ staffRole: 'registered-nurse', needed: 1 }, { staffRole: 'registered-nurse', needed: 2 }] }), code('invalid-input'));
  await assert.rejects(pattern(core, { shift: undefined, start: '07:00', end: '07:00' }), code('invalid-input'));
  await assert.rejects(pattern(core, { patternId: 'spat-00001', placeId: 'ward-a2' }), code('conflict'), 'a pattern keeps its place');
  await assert.rejects(pattern(core, {}, 'ward-nurse'), code('forbidden'), 'planning is for the planning roles');
  await assert.rejects(pattern(core, {}, 'bed-manager').then(() => run(core, 'ospeli_rosters_pattern_set', { team: ED.id, placeId: 'dept-emergency', shift: 'early', roles: [{ staffRole: 'emergency-doctor', needed: 2 }] }, 'bed-manager')), code('forbidden'), 'roles are per team');
});

t('planning a range: weekdays kept, bounded to 42 days, never in the past, and a plan sent twice writes nothing', async () => {
  const { core } = await site();
  const { patternId } = await pattern(core, { weekdays: [1, 2, 3, 4, 5] });
  const p = await plan(core, patternId, TODAY, '2026-11-12'); // Fri 6 to Thu 12: Fri, Mon, Tue, Wed, Thu
  assert.equal(p.planned, 5);
  assert.deepEqual(p.shiftIds, ['shift-00001', 'shift-00002', 'shift-00003', 'shift-00004', 'shift-00005']);
  const d = await derive(core);
  assert.deepEqual([...d.shifts.values()].map((s) => s.date), ['2026-11-06', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12']);
  const again = await plan(core, patternId, TODAY, '2026-11-12');
  assert.deepEqual([again.planned, again.alreadyPlanned, again.events], [0, 5, []]);
  const more = await plan(core, patternId, TODAY, '2026-11-13');
  assert.deepEqual([more.planned, more.shiftIds], [1, ['shift-00006']], 'only the new day');
  // 42 days is the most in one call.
  const { patternId: night } = await pattern(core, { shift: 'night' });
  await assert.rejects(plan(core, night, TODAY, rosters.addDays(TODAY, 42)), code('invalid-input'), '43 days refused');
  const full = await plan(core, night, TODAY, rosters.addDays(TODAY, 41));
  assert.equal(full.planned, 42);
  await assert.rejects(plan(core, night, '2026-11-05', TODAY), code('invalid-input'), 'not in the past');
  await assert.rejects(plan(core, night, '2026-11-10', TODAY), code('invalid-input'), 'to before from');
  await assert.rejects(plan(core, night, '2026-02-30', '2026-03-01'), code('invalid-input'), 'not a real date');
  await assert.rejects(plan(core, 'spat-09999'), code('not-found'));
  await assert.rejects(plan(core, night, TODAY, TODAY, 'ward-nurse'), code('forbidden'));
  // A changed pattern does not change shifts already planned.
  await pattern(core, { weekdays: [1, 2, 3, 4, 5], roles: [{ staffRole: 'registered-nurse', needed: 9 }] });
  assert.equal((await derive(core)).shifts.get('shift-00001').roles[0].needed, 4);
});

t('a night shift runs across midnight: its end is the next day, on the site\'s own clock', async () => {
  const { core } = await site();
  const { patternId } = await pattern(core, { shift: 'night' });
  const { shiftIds: [id] } = await plan(core, patternId);
  const s = (await derive(core)).shifts.get(id);
  assert.equal(s.overnight, true);
  assert.equal(s.startAt, at('2026-11-06', '19:00'));
  assert.equal(s.endAt, at('2026-11-07', '07:30'));
  assert.equal((Date.parse(s.endAt) - Date.parse(s.startAt)) / 60e3, 750);
  const m = rosters.shiftMoments('2026-11-06', '22:00', '06:00', OFFSET);
  assert.deepEqual([m.startAt, m.endAt, m.minutes], [at('2026-11-06', '22:00'), at('2026-11-07', '06:00'), 480]);
  // A shift is listed on the day it starts.
  const out = await run(core, 'ospeli_rosters_list', { from: '2026-11-07' }, 'coo');
  assert.equal(out.total, 0);
  const got = await run(core, 'ospeli_rosters_get', { shiftId: id }, 'coo');
  assert.deepEqual([got.shift.date, got.shift.overnight, got.shift.end], ['2026-11-06', true, '07:30']);
});

t('recording who is there: counts by cover type, from an hour before the start, and not covered is worked out', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core, { shift: 'night' });
  const { shiftIds: [id] } = await plan(core, patternId);
  const rows = [{ staffRole: 'registered-nurse', own: 2, staffPool: 1 }, { staffRole: 'care-assistant', own: 1, agency: 1 }];
  await assert.rejects(record(core, id, rows), code('conflict'), 'the shift has not started (14:00, starts 19:00)');
  setTime(time, at(TODAY, '18:05'));
  await assert.rejects(record(core, id, [rows[0]]), code('invalid-input'), 'every role of the shift');
  await assert.rejects(record(core, id, [...rows, { staffRole: 'emergency-doctor', own: 1 }]), code('invalid-input'));
  await assert.rejects(record(core, id, rows, 'ops-manager'), code('forbidden'), 'recording is for the recording roles');
  const r = await record(core, id, rows);
  assert.deepEqual([r.status, r.state, r.events.length], ['done', 'recorded', 1]);
  const { shift } = await run(core, 'ospeli_rosters_get', { shiftId: id }, 'coo');
  assert.deepEqual([shift.needed, shift.filled, shift.notCovered, shift.unfilledRole], [6, 5, 1, true]);
  const rn = shift.staffing.find((x) => x.staffRole === 'registered-nurse');
  assert.deepEqual([rn.needed, rn.filled, rn.notCovered, rn.own, rn.extraHours, rn.staffPool, rn.agency, rn.moved], [4, 3, 1, 2, 0, 1, 0, 0]);
});

t('a record sent twice: the same answers done and writes nothing; a different one is refused; two at once write one', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  setTime(time, at(TODAY, '07:10'));
  const rows = [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'care-assistant', own: 2 }];
  // Two taps at once: appendChecked replays the log for each, so only one record is written.
  const [a, b] = await Promise.all([record(core, id, rows), record(core, id, rows)]);
  assert.equal(a.events.length + b.events.length, 1);
  assert.equal((await core.events({ type: 'roster.recorded' })).length, 1);
  const again = await record(core, id, [{ staffRole: 'care-assistant', own: 2 }, { staffRole: 'registered-nurse', own: 4, staffPool: 0 }]);
  assert.deepEqual(again.events, [], 'the same counts in another order are the same record');
  await assert.rejects(record(core, id, [{ staffRole: 'registered-nurse', own: 3 }, { staffRole: 'care-assistant', own: 2 }]), code('conflict'), 'a change is a late change');
  // Two different records at once: one is written, the other refused.
  const { shiftIds: [id2] } = await plan(core, (await pattern(core, { placeId: 'ward-a2' })).patternId);
  const res = await Promise.allSettled([record(core, id2, rows), record(core, id2, [{ staffRole: 'registered-nurse', own: 1 }, { staffRole: 'care-assistant', own: 1 }])]);
  assert.deepEqual(res.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await core.events({ type: 'roster.recorded', subject: id2 })).length, 1);
});

t('late changes: up or down with a reason that fits, never below zero, a double tap writes nothing, and the window closes', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  await assert.rejects(late(core, id, {}), code('conflict'), 'not recorded yet');
  setTime(time, at(TODAY, '07:05'));
  await record(core, id, [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'care-assistant', own: 2 }]);
  setTime(time, at(TODAY, '10:00'));
  const down = await late(core, id, {});
  assert.equal(down.staffing.find((r) => r.staffRole === 'registered-nurse').filled, 3);
  const tap = await late(core, id, {});
  assert.deepEqual(tap.events, [], 'the same change within two minutes is a double tap');
  const twice = await late(core, id, { again: true });
  assert.equal(twice.events.length, 1);
  await assert.rejects(late(core, id, { reason: 'Extra cover arranged' }), code('invalid-input'), 'an "up" reason on a count down');
  await assert.rejects(late(core, id, { change: 1, reason: 'Did not arrive' }), code('invalid-input'));
  await assert.rejects(late(core, id, { change: 0 }), code('invalid-input'));
  await assert.rejects(late(core, id, { cover: 'agency' }), code('conflict'), 'no agency counted, so it cannot go down');
  const up = await late(core, id, { cover: 'staffPool', change: 1, reason: 'Extra cover arranged' });
  assert.equal(up.staffing.find((r) => r.staffRole === 'registered-nurse').staffPool, 1);
  await assert.rejects(late(core, id, { staffRole: 'emergency-doctor' }), code('invalid-input'));
  await assert.rejects(late(core, id, {}, 'coo'), code('forbidden'));
  setTime(time, at('2026-11-07', '08:00')); // the shift ended 19:30; 12 hours later is 07:30
  await assert.rejects(late(core, id, { cover: 'staffPool', change: 1, reason: 'Extra cover arranged' }), code('conflict'));
  const { shift } = await run(core, 'ospeli_rosters_get', { shiftId: id }, 'coo');
  assert.equal(shift.lateChanges, 3);
  assert.equal(shift.staffingAtStart.find((r) => r.staffRole === 'registered-nurse').filled, 4, 'the start count is kept as it was');
  assert.deepEqual(shift.changes.map((c) => c.byRole), ['ward-nurse', 'ward-nurse', 'ward-nurse'], 'a role, never a person');
});

t('a key that looks like a name, a staff id or a phone is refused on every write, and dropped from an imported event', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  setTime(time, at(TODAY, '07:05'));
  const KEYS = ['name', 'staffName', 'staffId', 'employeeNumber', 'phone', 'mobile', 'email', 'nurseName', 'hours', 'who', 'note'];
  const base = {
    ospeli_rosters_pattern_set: { team: NURSING.id, placeId: 'ward-a1', shift: 'day', roles: [{ staffRole: 'registered-nurse', needed: 4 }] },
    ospeli_rosters_plan: { patternId, from: TODAY, to: TODAY },
    ospeli_rosters_record: { shiftId: id, roles: [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'care-assistant', own: 2 }] },
    ospeli_rosters_late_change: { shiftId: id, staffRole: 'registered-nurse', cover: 'own', change: -1, reason: 'Did not arrive' },
  };
  const role = { ospeli_rosters_pattern_set: 'ops-manager', ospeli_rosters_plan: 'ops-manager', ospeli_rosters_record: 'ward-nurse', ospeli_rosters_late_change: 'ward-nurse' };
  const before = (await core.events()).length;
  for (const [name, input] of Object.entries(base)) {
    for (const k of KEYS) {
      await assert.rejects(run(core, name, { ...input, [k]: 'A. Person 0123 456 789' }, role[name]), code('invalid-input'), `${name}: ${k} at the top`);
      if (input.roles) {
        await assert.rejects(run(core, name, { ...input, roles: input.roles.map((r, i) => (i ? r : { ...r, [k]: 'A. Person' })) }, role[name]), code('invalid-input'), `${name}: ${k} in a role`);
      }
    }
    // A role id is a pick: a name or a number in its place is refused too.
    if (input.roles) await assert.rejects(run(core, name, { ...input, roles: [{ ...input.roles[0], staffRole: 'Nurse A. Person' }] }, role[name]), code('invalid-input'));
  }
  assert.equal((await core.events()).length, before, 'nothing written');
  // An imported event that carries a name or a staff number: only the known fields are kept.
  await core.appendEvent({ type: 'roster.recorded', subject: id, actorRole: 'ward-nurse', at: at(TODAY, '07:06'),
    data: { roles: [{ staffRole: 'registered-nurse', own: 4, staffName: 'A. Person', staffId: 'E1234' }, { staffRole: 'care-assistant', own: 2, phone: '0123 456' }], names: ['A. Person'] } });
  const s = (await derive(core)).shifts.get(id);
  assert.equal(s.state, 'recorded');
  const text = JSON.stringify(s);
  for (const leak of ['A. Person', 'E1234', '0123', 'staffName', 'staffId', 'phone', 'names']) assert.ok(!text.includes(leak), `${leak} is not kept`);
  const read = JSON.stringify(await run(core, 'ospeli_rosters_get', { shiftId: id }, 'coo'));
  assert.ok(!read.includes('A. Person') && !read.includes('E1234'));
});

t('an unknown field is refused on every command, read or write', async () => {
  for (const c of LIST) {
    const errs = validate(c.input, { ...(c.example?.input || {}), colour: 'blue' });
    assert.ok(errs.some((e) => /colour is not allowed/.test(e)), `${c.name}: refuses a field it does not know`);
  }
});

t('agents: recording and late changes are refused as people only; planning may be proposed and is checked first', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  const { shiftIds: [id] } = await plan(core, patternId);
  setTime(time, at(TODAY, '07:05'));
  const rows = [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'care-assistant', own: 2 }];
  const peopleOnly = (err) => err instanceof CommandError && err.code === 'forbidden' && err.detail?.peopleOnly === true && /People only/.test(err.message);
  await assert.rejects(CMDS.ospeli_rosters_record.precheck(core, { shiftId: id, roles: rows }, { actor: agent('ward-nurse') }), peopleOnly);
  // Even if an agent's call reached run (a proposal queued before the rule), nothing is written.
  await assert.rejects(CMDS.ospeli_rosters_record.run(core, { shiftId: id, roles: rows }, { actor: agent('ward-nurse') }), peopleOnly);
  assert.equal((await core.events({ type: 'roster.recorded' })).length, 0);
  await record(core, id, rows);
  await assert.rejects(CMDS.ospeli_rosters_late_change.precheck(core, { shiftId: id, staffRole: 'registered-nurse', cover: 'own', change: -1, reason: 'Did not arrive' }, { actor: agent('ward-nurse') }), peopleOnly);
  // Planning: the agent's proposal passes the same checks a person's step would.
  await CMDS.ospeli_rosters_plan.precheck(core, { patternId, from: TODAY, to: '2026-11-20' }, { actor: agent('ops-manager') });
  await CMDS.ospeli_rosters_pattern_set.precheck(core, { team: NURSING.id, placeId: 'ward-a2', shift: 'night', roles: [{ staffRole: 'registered-nurse', needed: 3 }] }, { actor: agent('ops-manager') });
  await assert.rejects(CMDS.ospeli_rosters_plan.precheck(core, { patternId, from: TODAY, to: '2027-01-30' }, { actor: agent('ops-manager') }), code('invalid-input'), 'the 42-day bound holds for a proposal');
  await assert.rejects(CMDS.ospeli_rosters_plan.precheck(core, { patternId, from: TODAY, to: TODAY }, { actor: agent('ward-nurse') }), code('forbidden'));
  // The ward an agent's write touches, for the gate: a ward is itself; a department is outside the wards.
  assert.equal(await CMDS.ospeli_rosters_pattern_set.wardOf(core, { placeId: 'ward-a2' }), 'ward-a2');
  assert.equal(await CMDS.ospeli_rosters_pattern_set.wardOf(core, { placeId: 'dept-emergency' }), OUTSIDE_WARDS);
  assert.equal(await CMDS.ospeli_rosters_pattern_set.wardOf(core, { placeId: 'ward-nowhere' }), null);
  assert.equal(await CMDS.ospeli_rosters_plan.wardOf(core, { patternId }), 'ward-a1');
  assert.equal(await CMDS.ospeli_rosters_get.wardOf(core, { shiftId: id }), 'ward-a1');
});

t('ward filtering: an agent\'s reads show only its wards, say how many were left out, and places outside a ward only to an agent on every ward', async () => {
  const { core } = await site();
  for (const w of ['ward-a1', 'ward-a2', 'ward-b1']) await plan(core, (await pattern(core, { placeId: w })).patternId);
  const ed = await run(core, 'ospeli_rosters_pattern_set', { team: ED.id, placeId: 'dept-emergency', shift: 'early', roles: [{ staffRole: 'emergency-doctor', needed: 2 }] }, 'ops-manager');
  await plan(core, ed.patternId, '2026-11-07', '2026-11-07');
  const person = await run(core, 'ospeli_rosters_list', {}, 'coo');
  assert.equal(person.total, 4);
  assert.equal(person.omitted, undefined, 'a person\'s answer is unchanged');
  const mine = await run(core, 'ospeli_rosters_list', {}, 'coo', { wards: new Set(['ward-a1']) });
  assert.deepEqual(mine.shifts.map((s) => s.placeId), ['ward-a1']);
  assert.equal(mine.omitted, 3, 'two other wards and the emergency department');
  const narrowed = await run(core, 'ospeli_rosters_list', { team: NURSING.id }, 'coo', { wards: new Set(['ward-a1']) });
  assert.equal(narrowed.omitted, undefined, 'with a filter, words only');
  assert.match(narrowed.note, /left out/);
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  const every = await run(core, 'ospeli_rosters_list', {}, 'coo', { wards: new Set(wards) });
  assert.equal(every.total, 4, 'an agent on every ward also sees the department');
  await assert.rejects(run(core, 'ospeli_rosters_get', { shiftId: 'shift-00002' }, 'coo', { wards: new Set(['ward-a1']) }), code('not-found'));
  const pats = await run(core, 'ospeli_rosters_patterns', {}, 'coo', { wards: new Set(['ward-a1']) });
  assert.deepEqual([pats.total, pats.omitted], [1, 3]);
  const k = await run(core, 'ospeli_rosters_kpis', { to: '2026-11-07' }, 'coo', { wards: new Set(['ward-a1']) });
  assert.deepEqual([k.values.shifts, k.omitted], [1, 3]);
  assert.equal(await CMDS.ospeli_rosters_list.wardOf(core, { placeId: 'ward-b1' }), 'ward-b1');
  assert.equal(await CMDS.ospeli_rosters_list.wardOf(core, { placeId: 'dept-emergency' }), OUTSIDE_WARDS);
  assert.equal(await CMDS.ospeli_rosters_list.wardOf(core, {}), null);
});

t('lists: limit, total and truncated; short format; filters by state and unfilled', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  await plan(core, patternId, TODAY, '2026-11-15');
  setTime(time, at(TODAY, '07:05'));
  await record(core, 'shift-00001', [{ staffRole: 'registered-nurse', own: 3 }, { staffRole: 'care-assistant', own: 2 }]);
  const cut = await run(core, 'ospeli_rosters_list', { limit: 3 }, 'coo');
  assert.deepEqual([cut.shifts.length, cut.total, cut.truncated], [3, 10, true]);
  assert.deepEqual(cut.counts, { planned: 9, recorded: 1, unfilled: 1 });
  const short = await run(core, 'ospeli_rosters_list', { format: 'short', state: 'recorded' }, 'coo');
  assert.deepEqual(Object.keys(short.shifts[0]).sort(), ['date', 'end', 'filled', 'id', 'needed', 'notCovered', 'placeId', 'placeName', 'start', 'state', 'team', 'unfilledRole']);
  assert.equal((await run(core, 'ospeli_rosters_list', { unfilled: true }, 'coo')).total, 1);
  assert.equal((await run(core, 'ospeli_rosters_list', { state: 'planned', from: '2026-11-10', to: '2026-11-11' }, 'coo')).total, 2);
  const teams = await run(core, 'ospeli_rosters_teams', {}, 'coo');
  assert.deepEqual(teams.coverTypes.map((c) => c.word), ['Own staff', 'Extra hours', 'Staff pool', 'Agency', 'Moved from another area', 'Not covered']);
  assert.equal(teams.teams[0].shifts.find((s) => s.id === 'night').overnight, true);
});

t('the four measures, each recomputed here from the event log alone', async () => {
  const { core, time } = await site();
  const day = (await pattern(core)).patternId;
  const night = (await pattern(core, { shift: 'night' })).patternId;
  const b1 = (await pattern(core, { placeId: 'ward-b1', roles: [{ staffRole: 'registered-nurse', needed: 3 }] })).patternId;
  await plan(core, day, TODAY, '2026-11-08');
  await plan(core, night, TODAY, '2026-11-07');
  await plan(core, b1, TODAY, '2026-11-07');
  const d0 = await derive(core);
  const id = (p, date) => [...d0.shifts.values()].find((s) => s.patternId === p && s.date === date).id;
  const go = async (iso, fn) => { setTime(time, iso); await fn(); };
  await go(at(TODAY, '07:00'), () => record(core, id(day, TODAY), [{ staffRole: 'registered-nurse', own: 3, staffPool: 1 }, { staffRole: 'care-assistant', own: 1, agency: 2 }]));
  await go(at(TODAY, '07:01'), () => record(core, id(b1, TODAY), [{ staffRole: 'registered-nurse', own: 2 }]));
  await go(at(TODAY, '11:00'), () => late(core, id(day, TODAY), {}));
  await go(at(TODAY, '12:00'), () => late(core, id(b1, TODAY), { cover: 'moved', change: 1, reason: 'Moved in from another area' }));
  await go(at(TODAY, '19:00'), () => record(core, id(night, TODAY), [{ staffRole: 'registered-nurse', own: 4, extraHours: 1 }, { staffRole: 'care-assistant', own: 2 }]));
  await go(at('2026-11-07', '07:00'), () => record(core, id(day, '2026-11-07'), [{ staffRole: 'registered-nurse', agency: 4 }, { staffRole: 'care-assistant', own: 2 }]));
  await go(at('2026-11-07', '07:30'), () => late(core, id(day, '2026-11-07'), { cover: 'agency', reason: 'Did not arrive' }));
  // Left unrecorded: ward-b1 on the 7th and the night of the 7th (both started by 20:00), and the day shift on the 8th (outside the period).
  setTime(time, at('2026-11-07', '20:00'));

  // ---- from the log alone ----
  const evs = await core.events();
  const planned = new Map(); const counts = new Map(); const lateN = new Map();
  for (const e of evs) {
    if (e.type === 'roster.planned') planned.set(e.subject, e.data);
    if (e.type === 'roster.recorded') counts.set(e.subject, Object.fromEntries(e.data.roles.map((r) => [r.staffRole, { ...r }])));
    if (e.type === 'roster.late-change') { counts.get(e.subject)[e.data.staffRole][e.data.cover] += e.data.change; lateN.set(e.subject, (lateN.get(e.subject) || 0) + 1); }
  }
  const lo = at(TODAY, '00:00'); const hi = at('2026-11-08', '00:00');
  const inP = [...planned.entries()].filter(([, p]) => p.startAt >= lo && p.startAt < hi);
  const rec = inP.filter(([s]) => counts.has(s));
  let need = 0; let fill = 0; let ppl = 0; let ba = 0; let unf = 0; let ch = 0;
  for (const [s, p] of rec) {
    let short = false;
    for (const r of p.roles) {
      const c = counts.get(s)[r.staffRole];
      const f = (c.own || 0) + (c.extraHours || 0) + (c.staffPool || 0) + (c.agency || 0) + (c.moved || 0);
      need += r.needed; fill += Math.min(f, r.needed); ppl += f; ba += (c.staffPool || 0) + (c.agency || 0);
      if (f < r.needed) short = true;
    }
    if (short) unf++;
    ch += lateN.get(s) || 0;
  }
  const pct = (a, b) => Math.round((a / b) * 1000) / 10;

  const k = await run(core, 'ospeli_rosters_kpis', { from: TODAY, to: '2026-11-07' }, 'coo');
  const v = (kid) => k.kpis.find((x) => x.id === kid).value;
  assert.equal(k.values.shifts, inP.length);
  assert.equal(k.values.recorded, rec.length);
  assert.equal(k.values.recorded, 4);
  assert.equal(k.values.notRecorded, 2, 'ward B1 on the 7th and the night of the 7th started and were never recorded');
  assert.equal(v('roster-fill-rate'), pct(fill, need));
  assert.equal(v('roster-unfilled-shifts'), unf);
  assert.equal(v('roster-staff-pool-agency-share'), pct(ba, ppl));
  assert.equal(v('roster-late-changes'), pct(ch, rec.length));
  // And by hand, so the recomputation itself is checked: needed 6+3+6+6 = 21.
  assert.equal(need, 21);
  assert.equal(fill, 5 + 3 + 6 + 5); // day 6th: RN 3 after the change + CA 2 (of 3 there, 2 needed); B1: 3; night: 6 of 7; day 7th: 3 + 2
  assert.equal(unf, 2);
  assert.equal(ba, 1 + 2 + 3);
  assert.equal(ch, 3);
  assert.equal(k.values.fillRateAtStart, pct(6 + 2 + 6 + 6, 21), 'before late changes');
  for (const x of k.kpis) assert.match(x.source, /Local definition/);
  // A filter by place.
  const kb = await run(core, 'ospeli_rosters_kpis', { from: TODAY, to: '2026-11-07', placeId: 'ward-b1' }, 'coo');
  assert.deepEqual([kb.values.shifts, kb.values.recorded, kb.values.fillRate], [2, 1, 100]);
  await assert.rejects(run(core, 'ospeli_rosters_kpis', { from: '2025-01-01', to: '2026-11-07' }, 'coo'), code('invalid-input'), 'a period is bounded');
});

t('every roster event the commands write is a valid event by a real role, and nothing in it is a person', async () => {
  const { core, time } = await site();
  const { patternId } = await pattern(core);
  await plan(core, patternId);
  setTime(time, at(TODAY, '07:05'));
  await record(core, 'shift-00001', [{ staffRole: 'registered-nurse', own: 4 }, { staffRole: 'care-assistant', own: 2 }]);
  await late(core, 'shift-00001', {});
  const evs = (await core.events()).filter((e) => e.type.startsWith('roster.'));
  assert.deepEqual(evs.map((e) => e.type), ['roster.pattern-set', 'roster.planned', 'roster.recorded', 'roster.late-change']);
  for (const e of evs) {
    assert.deepEqual(validateEvent(e), []);
    const keys = JSON.stringify(e.data).match(/"([A-Za-z]+)":/g).map((x) => x.slice(1, -2));
    for (const k of keys) assert.ok(['team', 'placeId', 'start', 'end', 'weekdays', 'roles', 'staffRole', 'needed', 'patternId', 'date', 'startAt', 'endAt', 'own', 'extraHours', 'staffPool', 'agency', 'moved', 'cover', 'change', 'reason'].includes(k), `${e.type}: ${k} is a known field`);
  }
});
