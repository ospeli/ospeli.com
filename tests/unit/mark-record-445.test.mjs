// #445 point 5 (the mark is a record): with ospeli_maps_change_set a person may also give what changed
// (one pick from a fixed list, no free text), the step they expect to change and the direction expected.
// The date and the person's role are kept with the mark. ospeli_maps_get returns the record; the Result's
// change line, Copy as text and the Result CSV say it in plain words. Old calls without the picks, and
// maps stored before the record existed, still work. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { changeLine, csvOf, CSV_HEAD, markWords, CHANGE_WHAT, CHANGE_EXPECT } from '../../web/app/modules/result-data.js';
import { CHANGE_WHAT as CORE_WHAT, CHANGE_EXPECT as CORE_EXPECT } from '../../web/app/core/core-process.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const human = { type: 'human', role: 'outpatient-manager' };
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);

async function setup() {
  let t = Date.parse('2026-12-14T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}, who = human) => runCommand(core, name, input, who);
  const walk = async (mapId = null) => {
    await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title: 'Morning clinic visit', guidanceSeen: true });
    for (const [i, [name, role]] of [['Booked in', 'Receptionist'], ['Seen by nurse', 'Clinic nurse'], ['Left', 'Patient']].entries()) {
      tick(60 + i * 120); await tap('ospeli_walks_step_start'); tick(120); await tap('ospeli_walks_step_done');
      if (!mapId) await tap('ospeli_walks_step_name', { name, role });
    }
    tick(10);
    return (await tap('ospeli_walks_finish')).mapId;
  };
  return { core, tap, walk, tick, now: () => t };
}
const get = (x, mapId) => x.tap('ospeli_maps_get', { mapId, format: 'detailed' });

test('the mark keeps its date, the role, what changed, the step and the direction expected', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId);
  let m = await get(x, mapId);
  const seen = m.today.steps.find((s) => s.name === 'Seen by nurse').id;
  await x.tap('ospeli_maps_change_set', { mapId, afterWalk: 2, what: 'step-order', stepId: seen, expect: 'shorter', expectedRevision: m.revision });
  m = await get(x, mapId);
  ok('ospeli_maps_get', m);
  assert.deepEqual(m.changeMark, { at: new Date(x.now()).toISOString(), role: 'outpatient-manager', roleName: 'Outpatient manager', what: 'step-order', stepId: seen, expect: 'shorter' });
});

test('old calls with the walk number only still work; the date and role are kept', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId);
  await x.tap('ospeli_maps_change_set', { mapId, afterWalk: 1 });
  const m = await get(x, mapId);
  ok('ospeli_maps_get', m);
  assert.equal(m.changeAfterWalk, 1);
  assert.deepEqual(m.changeMark, { at: new Date(x.now()).toISOString(), role: 'outpatient-manager', roleName: 'Outpatient manager' });
});

test('a map stored before the record existed loads fine with no record', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId);
  await x.core.updateMeta('process-maps', (raw) => ({ ...raw, maps: raw.maps.map((mp) => ({ ...mp, changeAfterWalk: 1 })) }));
  const m = await get(x, mapId);
  ok('ospeli_maps_get', m);
  assert.equal(m.changeAfterWalk, 1); assert.equal(m.changeMark, undefined);
});

test('the picks are a fixed list: typed words and unknown steps are refused', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId);
  await assert.rejects(() => x.tap('ospeli_maps_change_set', { mapId, afterWalk: 1, what: 'we moved the desk' }));
  await assert.rejects(() => x.tap('ospeli_maps_change_set', { mapId, afterWalk: 1, expect: 'much better' }));
  await assert.rejects(() => x.tap('ospeli_maps_change_set', { mapId, afterWalk: 1, stepId: 'map-999-s1' }));
  const cmd = commandByName('ospeli_maps_change_set');
  const p = cmd.input.properties;
  assert.deepEqual(p.what.enum, ['staffing', 'room-layout', 'step-order', 'equipment', 'booking-times', 'other']);
  assert.deepEqual(p.expect.enum, ['shorter', 'longer', 'not-sure']);
  for (const w of ['Staffing', 'Room or layout', 'Order of steps', 'Equipment', 'Booking times', 'Something else']) assert.match(p.what.description, new RegExp(w), `the schema names ${w} for agents`);
  assert.deepEqual(Object.values(CHANGE_WHAT), ['Staffing', 'Room or layout', 'Order of steps', 'Equipment', 'Booking times', 'Something else']);
  assert.deepEqual(CHANGE_WHAT, CORE_WHAT, 'the screen and the command hold the same list'); assert.deepEqual(CHANGE_EXPECT, CORE_EXPECT);
  assert.ok(!cmd.input.required.includes('what') && !cmd.input.required.includes('expect') && !cmd.input.required.includes('stepId'), 'all optional');
});

test('moving the mark with the same picks keeps the first date and role, with the move said', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId); await x.walk(mapId);
  await x.tap('ospeli_maps_change_set', { mapId, afterWalk: 1, what: 'staffing' });
  const first = new Date(x.now()).toISOString();
  x.tick(86400 * 2);
  await x.tap('ospeli_maps_change_set', { mapId, afterWalk: 2, what: 'staffing' }, { type: 'human', role: 'clinic-coordinator' });
  const m = await get(x, mapId);
  assert.equal(m.changeMark.at, first); assert.equal(m.changeMark.role, 'outpatient-manager');
  assert.equal(m.changeMark.what, 'staffing');
  assert.equal(m.changeMovedAt, new Date(x.now()).toISOString());
});

test('new picks on a move are the mover\'s, dated at the move, never credited to the first person (lead read)', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId); await x.walk(mapId);
  await x.tap('ospeli_maps_change_set', { mapId, afterWalk: 1, what: 'staffing' });
  x.tick(86400 * 2);
  await x.tap('ospeli_maps_change_set', { mapId, afterWalk: 2, what: 'equipment' }, { type: 'human', role: 'clinic-coordinator' });
  const m = await get(x, mapId);
  assert.equal(m.changeMark.at, new Date(x.now()).toISOString()); assert.equal(m.changeMark.role, 'clinic-coordinator');
  assert.equal(m.changeMark.what, 'equipment');
});

test('an old mark with no record gets no made-up record when it is moved (lead read)', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId); await x.walk(mapId);
  await x.core.updateMeta('process-maps', (raw) => ({ ...raw, maps: raw.maps.map((mp) => ({ ...mp, changeAfterWalk: 1 })) }));
  x.tick(86400);
  await x.tap('ospeli_maps_change_set', { mapId, afterWalk: 2, what: 'staffing' }, { type: 'human', role: 'clinic-coordinator' });
  const m = await get(x, mapId);
  assert.equal(m.changeAfterWalk, 2); assert.equal(m.changeMark, undefined);
  assert.equal(m.changeMovedAt, new Date(x.now()).toISOString());
});

test('a picked step later taken off the map is named as such, not as the walk (lead read)', () => {
  const w = markWords({ at: '2026-12-14T09:00:00.000Z', stepId: 'gone', expect: 'shorter' }, [{ id: 'a', name: 'Booked in' }], () => '14 Dec');
  assert.equal(w, 'Change marked 14 Dec; expected a step no longer on the map to be shorter.');
});

test('the change line, the CSV and the words say the record in plain words', () => {
  const list = [{ id: 's1', name: 'Booked in', role: 'Receptionist' }, { id: 's2', name: 'Seen by nurse', role: 'Clinic nurse' }];
  const day = (iso) => (iso.startsWith('2026-12-17') ? '17 Dec' : iso);
  const mark = { at: '2026-12-17T10:00:00.000Z', role: 'outpatient-manager', roleName: 'Outpatient manager', what: 'step-order', stepId: 's2', expect: 'shorter' };
  const w = markWords(mark, list, day);
  assert.equal(w, 'Change marked 17 Dec by Outpatient manager: Order of steps; expected Seen by nurse to be shorter.');
  assert.equal(markWords({ at: mark.at, role: 'outpatient-manager', roleName: 'Outpatient manager' }, list, day), 'Change marked 17 Dec by Outpatient manager.');
  assert.equal(markWords({ ...mark, stepId: undefined, expect: 'longer' }, list, day), 'Change marked 17 Dec by Outpatient manager: Order of steps; expected the walk to be longer.');
  assert.equal(markWords({ ...mark, what: undefined, expect: 'not-sure' }, list, day), 'Change marked 17 Dec by Outpatient manager; expected Seen by nurse to change, not sure which way.');
  assert.equal(markWords(null, list, day), '');
  for (const s of [w, markWords({ ...mark, expect: 'longer' }, list, day)]) assert.doesNotMatch(s, /work(ed|s)|better|improv/i, 'never says a change worked');
  assert.equal(changeLine(2, 4), 'Change marked after walk 2: walks 1 and 2 are before it, walks 3 and 4 after.', 'the walk line is unchanged; the record is its own line');
  const col = CSV_HEAD.indexOf('change mark');
  assert.ok(col > CSV_HEAD.indexOf('change mark moved on'), 'the column sits beside the move');
  const rec = (start) => ({ startedAt: start, steps: [{ stepId: 's1', name: 'Booked in', role: 'Receptionist', startedAt: start + 60000, endedAt: start + 120000 }] });
  const records = [rec(Date.parse('2026-12-14T09:00:00Z')), rec(Date.parse('2026-12-18T09:00:00Z'))];
  const dateOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const rows = (o) => dropClosing(csvOf({ title: 'Morning clinic visit', list, records, dateOf, afterWalk: 1, ...o })).trim().split('\r\n').slice(1).map((l) => l.match(/"(?:[^"]|"")*"/g).map((c) => c.slice(1, -1)));
  assert.ok(rows({ mark }).every((r) => r[col] === 'Change marked 2026-12-17 by Outpatient manager: Order of steps; expected Seen by nurse to be shorter.'), 'every row carries the record');
  assert.ok(rows({}).every((r) => r[col] === ''), 'empty with no record');
});
