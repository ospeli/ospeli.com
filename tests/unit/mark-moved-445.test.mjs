// #445 point 5 (a mark is a record): moving the change mark once a walk after it exists is kept as a
// date and said on the Result, in Copy as text and in the CSV ("Mark moved on ..."). A move before any
// after walk is a correction and is not kept; removing the mark removes it. Synthetic walks only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { changeLine, csvOf, CSV_HEAD } from '../../web/app/modules/result-data.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const human = { type: 'human', role: 'outpatient-manager' };
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out, 'output'), []);

async function setup() {
  let t = Date.parse('2026-11-16T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  const walk = async (mapId = null) => {
    await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title: 'Morning clinic visit', guidanceSeen: true });
    for (const [i, [name, role]] of [['Arrived', 'Patient'], ['Seen by nurse', 'Clinic nurse'], ['Left', 'Patient']].entries()) {
      tick(60 + i * 120); await tap('ospeli_walks_step_start'); tick(120); await tap('ospeli_walks_step_done');
      if (!mapId) await tap('ospeli_walks_step_name', { name, role });
    }
    tick(10);
    return (await tap('ospeli_walks_finish')).mapId;
  };
  return { tap, walk, tick, now: () => t };
}
const get = (x, mapId) => x.tap('ospeli_maps_get', { mapId, format: 'short' });
const mark = async (x, mapId, afterWalk) => { const m = await get(x, mapId); return x.tap('ospeli_maps_change_set', { mapId, afterWalk, expectedRevision: m.revision }); };

test('moving the mark once an after walk exists keeps the day; ospeli_maps_get returns it; removing the mark removes it', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId); await x.walk(mapId);
  await mark(x, mapId, 1);
  let m = await get(x, mapId);
  assert.equal(m.changeMovedAt, undefined, 'a first mark is not a move');
  x.tick(86400 * 3);
  await mark(x, mapId, 2);
  m = await get(x, mapId);
  ok('ospeli_maps_get', m);
  assert.equal(m.changeAfterWalk, 2);
  assert.equal(m.changeMovedAt, new Date(x.now()).toISOString(), 'walks 2 and 3 were after the old mark, so the move is kept with its time');
  await mark(x, mapId, 0);
  m = await get(x, mapId);
  assert.equal(m.changeAfterWalk, null); assert.equal(m.changeMovedAt, undefined, 'removing the mark removes the move');
  assert.ok(commandByName('ospeli_maps_get').output.properties.changeMovedAt, 'ospeli_maps_get says it can return the move');
});

test('the screen moves a mark as Remove then a new mark: that counts as a move once a walk after the mark existed', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId); await x.walk(mapId);
  await mark(x, mapId, 1);
  await mark(x, mapId, 0);
  assert.equal((await get(x, mapId)).changeMovedAt, undefined, 'no mark, nothing said');
  await mark(x, mapId, 2);
  const m = await get(x, mapId);
  assert.equal(m.changeAfterWalk, 2); assert.equal(m.changeMovedAt, new Date(x.now()).toISOString());
  await mark(x, mapId, 0); await mark(x, mapId, 2);
  assert.equal((await get(x, mapId)).changeMovedAt, undefined, 'removed and put back on the same walk: not a move');
});

test('a move before any walk after the mark is a correction and is not kept', async () => {
  const x = await setup();
  const mapId = await x.walk(); await x.walk(mapId);
  await mark(x, mapId, 2); // the next walk will be the first after
  await mark(x, mapId, 1);
  const m = await get(x, mapId);
  assert.equal(m.changeAfterWalk, 1); assert.equal(m.changeMovedAt, undefined);
});

test('the Result line and the CSV say the mark was moved and when; nothing when it was not', () => {
  assert.equal(changeLine(2, 4, 'Thu 19 Nov'), 'Change marked after walk 2: walks 1 and 2 are before it, walks 3 and 4 after. Mark moved on Thu 19 Nov, after a walk after it had been made.');
  assert.doesNotMatch(changeLine(2, 4), /moved/);
  const col = CSV_HEAD.indexOf('change mark moved on');
  assert.ok(col > CSV_HEAD.indexOf('before or after the change'), 'the column sits beside before or after');
  const list = [{ id: 's1', name: 'Arrived', role: 'Patient' }];
  const rec = (start) => ({ startedAt: start, steps: [{ stepId: 's1', name: 'Arrived', role: 'Patient', startedAt: start + 60000, endedAt: start + 120000 }] });
  const records = [rec(Date.parse('2026-11-16T09:00:00Z')), rec(Date.parse('2026-11-17T09:00:00Z'))];
  const dateOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const rows = (o) => dropClosing(csvOf({ title: 'Morning clinic visit', list, records, dateOf, afterWalk: 1, ...o })).trim().split('\r\n').slice(1).map((l) => l.split(',').map((c) => c.replace(/^"|"$/g, '')));
  assert.ok(rows({ movedAt: '2026-11-19T10:00:00.000Z' }).every((r) => r[col] === '2026-11-19'), 'every row carries the day');
  assert.ok(rows({}).every((r) => r[col] === ''), 'empty when the mark was never moved');
});
