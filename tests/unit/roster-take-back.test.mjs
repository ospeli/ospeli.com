// Taking back a roster record made by mistake (ospeli/ospeli#276, core/roster-2). Synthetic data
// only: the fictional example hospital, staff roles by count, never a person.
//   - people only (witness): an agent is refused, also on precheck, and nothing is written
//   - both events stay in the log; the shift is planned again and leaves the measures
//   - the measures are the same read live and recounted from the raw log alone
//   - sent again, it answers done and writes nothing
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { CommandError } from '../../web/app/core/commands.js';
import * as rosters from '../../web/app/core/rosters.js';
import { rosterCommands } from '../../web/app/core/roster-commands.js';

const END = '2026-11-06T18:00:00.000Z';
const TODAY = '2026-11-06';
const OFFSET = -240;
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * 60e3).toISOString();
const human = (role) => ({ type: 'human', role });
const agent = (role) => ({ type: 'agent', role, agent: 'roster-bot' });
const NURSING = {
  id: 'tb-ward-nursing', word: 'Ward nursing team', placeTypes: ['ward'],
  staffRoles: { 'registered-nurse': 'Registered nurse', 'care-assistant': 'Care assistant' },
  shifts: [{ id: 'day', word: 'Day', start: '07:00', end: '19:30' }],
  planRoles: ['ops-manager'], recordRoles: ['ward-nurse'],
};
const PACK = { id: 'tbroster', SHIFT_TEAMS: [NURSING] };
const CMDS = Object.fromEntries(rosterCommands([PACK]).map((c) => [c.name, c]));
const run = (core, verb, input, role = 'ward-nurse') => CMDS[`ospeli_rosters_${verb}`].run(core, input, { actor: human(role) });

async function site() {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  const { patternId } = await run(core, 'pattern_set', { team: NURSING.id, placeId: 'ward-a1', shift: 'day', roles: [{ staffRole: 'registered-nurse', needed: 4 }, { staffRole: 'care-assistant', needed: 2 }] }, 'ops-manager');
  const { shiftIds } = await run(core, 'plan', { patternId, from: TODAY, to: '2026-11-07' }, 'ops-manager');
  time.now = at(TODAY, '07:05');
  return { core, time, ids: shiftIds };
}
const WRONG = [{ staffRole: 'registered-nurse', own: 1 }, { staffRole: 'care-assistant', own: 0 }];
const RIGHT = [{ staffRole: 'registered-nurse', own: 3, agency: 1 }, { staffRole: 'care-assistant', own: 2 }];
const rosterEvents = (core) => core.events({ type: rosters.ROSTER_EVENT_TYPES });

test('an agent cannot take back a record, whatever its role; nothing is written', async () => {
  const { core, ids: [id] } = await site();
  await run(core, 'record', { shiftId: id, roles: WRONG });
  const before = (await rosterEvents(core)).length;
  for (const role of ['ward-nurse', 'ops-manager', 'coo']) {
    const refused = (e) => e instanceof CommandError && e.code === 'forbidden' && e.detail?.witness === true;
    await assert.rejects(CMDS.ospeli_rosters_take_back.precheck(core, { shiftId: id }, { actor: agent(role) }), refused, `precheck as agent ${role}`);
    await assert.rejects(CMDS.ospeli_rosters_take_back.run(core, { shiftId: id }, { actor: agent(role) }), refused, `run as agent ${role}`);
  }
  assert.equal((await rosterEvents(core)).length, before);
  assert.equal(CMDS.ospeli_rosters_take_back.witness, true);
});

test('a role outside the team\'s record roles cannot take back; a shift never recorded has nothing to take back', async () => {
  const { core, ids: [id, other] } = await site();
  await run(core, 'record', { shiftId: id, roles: WRONG });
  await assert.rejects(run(core, 'take_back', { shiftId: id }, 'ops-manager'), (e) => e.code === 'forbidden');
  await assert.rejects(run(core, 'take_back', { shiftId: other }), (e) => e.code === 'conflict');
});

test('taking back keeps both events, puts the shift back to planned, and the measures recount from the log', async () => {
  const { core, time, ids: [id] } = await site();
  await run(core, 'record', { shiftId: id, roles: WRONG });
  time.now = at(TODAY, '08:00');
  await run(core, 'late_change', { shiftId: id, staffRole: 'registered-nurse', cover: 'own', change: -1, reason: 'Did not arrive' });
  const kpis = async () => (await run(core, 'kpis', { from: TODAY, to: TODAY }, 'coo')).values;
  const wrong = await kpis();
  assert.equal(wrong.recorded, 1);
  assert.equal(wrong.lateChanges, 1);

  const out = await run(core, 'take_back', { shiftId: id });
  assert.equal(out.status, 'done');
  assert.equal(out.state, 'planned');
  assert.equal(out.events.length, 1);
  const back = (await run(core, 'get', { shiftId: id }, 'coo')).shift;
  assert.equal(back.state, 'planned');
  assert.equal(back.filled, null);
  assert.equal(back.lateChanges, 0);
  assert.equal(back.takenBack, 1);
  const mid = await kpis();
  assert.equal(mid.recorded, 0, 'the taken-back shift is out of the recorded measures');
  assert.equal(mid.fillRate, null);
  assert.equal(mid.lateChanges, 0, 'its late changes leave with it');
  assert.equal(mid.notRecorded, 1, 'it has started, so it counts as not recorded until a person records it again');

  // Sent again: done, nothing written.
  const again = await run(core, 'take_back', { shiftId: id });
  assert.equal(again.events.length, 0);

  await run(core, 'record', { shiftId: id, roles: RIGHT });
  const evs = await rosterEvents(core);
  assert.deepEqual(evs.filter((e) => e.subject === id).map((e) => e.type), ['roster.planned', 'roster.recorded', 'roster.late-change', 'roster.record-taken-back', 'roster.recorded'], 'both records, the change and the take-back all stay in the log');
  const live = await kpis();
  assert.equal(live.fillRate, 100);
  assert.equal(live.staffPoolAgencyShare, Math.round((1 / 6) * 1000) / 10);
  assert.equal(live.lateChanges, 0);

  // The same figures from the raw log alone, read by deriveRosters and rosterKpis only.
  const d = rosters.deriveRosters(evs.map((e) => structuredClone(e)), { packs: [PACK] });
  const since = rosters.shiftMoments(TODAY, '00:00', '23:59', OFFSET).startAt;
  const until = rosters.shiftMoments('2026-11-07', '00:00', '23:59', OFFSET).startAt;
  const fromLog = rosters.rosterKpis(d, { since, until, now: at(TODAY, '08:00') });
  for (const k of ['recorded', 'needed', 'filled', 'fillRate', 'unfilledShifts', 'people', 'staffPoolOrAgency', 'staffPoolAgencyShare', 'lateChanges', 'notRecorded']) assert.equal(fromLog[k], live[k], k);
  assert.deepEqual(d.shifts.get(id).takenBack.map((x) => x.byRole), ['ward-nurse'], 'the role that took it back, never a person');
});

test('a take-back in an imported log for a shift not recorded is ignored on replay', () => {
  const evs = [
    { type: 'roster.pattern-set', subject: 'spat-00001', actorRole: 'ops-manager', at: END, data: { team: NURSING.id, placeId: 'ward-a1', start: '07:00', end: '19:30', weekdays: [1, 2, 3, 4, 5, 6, 7], roles: [{ staffRole: 'registered-nurse', needed: 2 }] } },
    { type: 'roster.planned', subject: 'shift-00001', actorRole: 'ops-manager', at: END, data: { patternId: 'spat-00001', date: TODAY, start: '07:00', end: '19:30', startAt: at(TODAY, '07:00'), endAt: at(TODAY, '19:30'), roles: [{ staffRole: 'registered-nurse', needed: 2 }] } },
    { type: 'roster.record-taken-back', subject: 'shift-00001', actorRole: 'ward-nurse', at: END, data: null },
    { type: 'roster.record-taken-back', subject: 'shift-09999', actorRole: 'ward-nurse', at: END, data: null },
  ];
  const s = rosters.deriveRosters(evs, { packs: [PACK] }).shifts.get('shift-00001');
  assert.equal(s.state, 'planned');
  assert.deepEqual(s.takenBack, []);
});
