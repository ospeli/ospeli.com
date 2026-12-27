// ospeli/ospeli#387: the same visit walked on two phones that never swapped files. Each phone starts
// "Morning clinic visit" from the outpatient list, so each makes its own map. When one phone adds the
// other's walks file, Ospeli asks "Add these 2 walks to Morning clinic visit?" (the name and steps are
// the same); a person decides. Yes: one map with all 4 walks. Not now: nothing changes. Never two maps
// with the same name and steps. An action raised on a map's Result goes with the walks file, so the
// other phone sees it. Synthetic taps on clocks moved by hand; no real site, person or timing.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkFileFrom, addWalkFile, readWalkFile } from '../../web/app/core/walk-pool.js';
import { walkSourceId, stepIdOfSource } from '../../web/app/core/walk-actions.js';

const TITLE = 'Morning clinic visit';
async function phone(start, role = 'ops-manager') {
  let t = Date.parse(start);
  const human = { type: 'human', role };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  // A walk from the outpatient list: Arrived (one tap), three timed steps, Left (one tap).
  const walk = async (when, { mapId = null, title = TITLE } = {}) => {
    t = Date.parse(when);
    await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title, guidanceSeen: true, department: 'outpatients' });
    t += 30e3; await tap('ospeli_walks_step_start', { listStep: 1 });
    for (const n of [2, 3, 4]) { t += 90e3; await tap('ospeli_walks_step_start', { listStep: n }); t += 150e3; await tap('ospeli_walks_step_done'); }
    // "Left" is the list's 8 on every walk: walk 1's untapped list steps 5 to 7 stay on the map since #467 item 6 (#293), and do not happen on a repeat walk either.
    t += 30e3; await tap('ospeli_walks_step_start', { listStep: 8 });
    return (await tap('ospeli_walks_finish', mapId ? { leftover: 'did-not-happen' } : {})).mapId;
  };
  const maps = async () => (await core.getMeta('process-maps', null))?.maps || [];
  const named = async (title = TITLE) => (await maps()).filter((m) => m.title === title);
  const save = async () => JSON.stringify((await walkFileFrom(core, human)).file);
  const add = (text, opts) => addWalkFile(core, text, human, opts);
  const actions = async () => (await tap('ospeli_actions_list', { status: 'all', sourceKind: 'walk', format: 'detailed' })).actions;
  const tick = (sec) => { t += sec * 1000; };
  return { core, tap, tick, walk, maps, named, save, add, actions };
}
const stepNames = (m) => m.today.map((s) => s.name);
const sameNameAndSteps = (ms) => {
  const seen = new Set();
  for (const m of ms) { const k = `${m.title}|${stepNames(m).join('>')}`; if (seen.has(k)) return true; seen.add(k); }
  return false;
};

test('adding the other phone\'s file never makes two maps with the same name and steps', async () => {
  const A = await phone('2026-12-01T08:00:00.000Z');
  const mA = await A.walk('2026-12-01T09:00:00.000Z'); await A.walk('2026-12-01T10:30:00.000Z', { mapId: mA });
  const C = await phone('2026-12-01T08:00:00.000Z');
  const mC = await C.walk('2026-12-01T12:15:00.000Z'); await C.walk('2026-12-01T15:00:00.000Z', { mapId: mC });
  await A.add(await C.save());
  assert.equal(sameNameAndSteps(await A.maps()), false, `two "${TITLE}" maps on phone A`);
});

test('two fresh phones each walk Morning clinic visit and swap files: asked once, then one map with all 4 walks', async () => {
  const A = await phone('2026-12-01T08:00:00.000Z');
  const mA = await A.walk('2026-12-01T09:00:00.000Z'); await A.walk('2026-12-01T10:30:00.000Z', { mapId: mA });
  const C = await phone('2026-12-01T08:00:00.000Z');
  const mC = await C.walk('2026-12-01T12:15:00.000Z'); await C.walk('2026-12-01T15:00:00.000Z', { mapId: mC });
  // The list steps walk 1 never tapped stay on the map in their place since #467 item 6 (#293).
  assert.deepEqual(stepNames((await A.named())[0]), ['Arrived', 'Checked in at reception', 'Seen by a nurse', 'Seen by a doctor', 'Test or scan done', 'Medicines collected', 'Next visit booked', 'Left']);
  const fileA = await A.save(); const fileC = await C.save();

  // A adds C's file: the name and steps are the same, so Ospeli asks; nothing is added yet.
  const before = JSON.stringify(await A.maps());
  const ask = await A.add(fileC);
  assert.equal(ask.ok, true);
  assert.equal(ask.ask.length, 1);
  assert.equal(ask.ask[0].question, 'Add these 2 walks to Morning clinic visit?');
  assert.equal(ask.words, 'Add these 2 walks to Morning clinic visit?');
  assert.equal(JSON.stringify(await A.maps()), before, 'asking changes nothing');
  // The person says yes.
  const yes = await A.add(fileC, { join: { [ask.ask[0].pool]: true } });
  assert.equal(yes.ok, true, yes.words);
  assert.equal(yes.words, '2 new walks, 0 already here.');
  const onA = await A.named();
  assert.equal(onA.length, 1, 'one Morning clinic visit map, not two');
  assert.equal(onA[0].id, mA);
  assert.equal(onA[0].walks.length, 4);
  assert.equal(new Set(onA[0].walks.map((r) => r.id)).size, 4, 'each walk once');
  const got = await A.tap('ospeli_maps_get', { mapId: mA });
  assert.equal(got.range.count, 4, 'the Result reads all 4 walks');
  assert.ok(onA[0].walks.every((w) => w.steps.every((s) => s.stepId == null || onA[0].today.some((x) => x.id === s.stepId))), 'C\'s walks point at A\'s steps');
  assert.equal(sameNameAndSteps(await A.maps()), false);

  // C adds A's file and is asked the same; yes: C also has one map with 4 walks.
  const askC = await C.add(fileA);
  assert.equal(askC.ask[0].question, 'Add these 2 walks to Morning clinic visit?');
  await C.add(fileA, { join: { [askC.ask[0].pool]: true } });
  assert.equal((await C.named()).length, 1);
  assert.equal((await C.named())[0].walks.length, 4);

  // Once joined, the files match with no question: adding again adds nothing and says so.
  const again = await A.add(fileC);
  assert.equal(again.ask, undefined, 'not asked twice');
  assert.equal(again.words, '0 new walks, 2 already here. Nothing was changed.');
  const back = await A.add(await C.save());
  assert.equal(back.ask, undefined);
  assert.equal(back.words, '0 new walks, 4 already here. Nothing was changed.');
  assert.equal(sameNameAndSteps(await A.maps()), false);
  assert.equal(sameNameAndSteps(await C.maps()), false);
  // A third fresh phone given C's joined file, then A's file, still ends with one map.
  const D = await phone('2026-12-02T08:00:00.000Z');
  assert.equal((await D.add(await C.save())).words, '4 new walks, 0 already here. 1 map added.');
  const dA = await D.add(fileA);
  assert.equal(dA.ask, undefined, 'A\'s map is known through C\'s joined file');
  assert.equal(dA.words, '0 new walks, 2 already here. Nothing was changed.');
  assert.equal((await D.named()).length, 1);
  // The audit says a map was joined, with counts only.
  const log = (await A.core.auditLog()).filter((e) => e.action === 'walks.imported');
  assert.deepEqual(log[0].detail, { maps: 1, newMaps: 0, added: 2, already: 0, full: 0, joined: 1 });
});

test('"Not now" changes nothing, and a same-named map with other steps is not asked about', async () => {
  const A = await phone('2026-12-01T08:00:00.000Z');
  await A.walk('2026-12-01T09:00:00.000Z');
  const C = await phone('2026-12-01T08:00:00.000Z');
  await C.walk('2026-12-01T12:00:00.000Z');
  const ask = await A.add(await C.save());
  const before = JSON.stringify(await A.maps());
  const no = await A.add(await C.save(), { join: { [ask.ask[0].pool]: false } });
  assert.equal(no.ok, true);
  assert.equal(no.words, '0 new walks, 0 already here. 1 walk not added, as you chose. Nothing was changed.');
  assert.equal(JSON.stringify(await A.maps()), before);

  // Same name, other steps: a different process, so it is added as its own map (as before #387).
  const E = await phone('2026-12-01T08:00:00.000Z');
  await E.tap('ospeli_walks_start', { title: TITLE, guidanceSeen: true });
  E.tick(60); await E.tap('ospeli_walks_step_start'); E.tick(120); await E.tap('ospeli_walks_step_done');
  await E.tap('ospeli_walks_step_name', { name: 'Paid at the till', role: 'Reception' });
  await E.tap('ospeli_walks_finish');
  const other = await A.add(await E.save());
  assert.equal(other.ask, undefined);
  assert.equal(other.words, '1 new walk, 0 already here. 1 map added.');
  assert.equal(sameNameAndSteps(await A.maps()), false);
});

test('an action made on phone A shows on phone B after B adds A\'s file, on B\'s own copy of the step', async () => {
  const A = await phone('2026-12-01T08:00:00.000Z');
  const mA = await A.walk('2026-12-01T09:00:00.000Z');
  const step = (await A.named())[0].today[2]; // Seen by a nurse
  const made = await A.tap('ospeli_actions_create', { title: 'Call the next patient as the room frees', ownerRole: 'ops-manager', source: { kind: 'walk', id: walkSourceId(step.id) }, checkBy: '2026-12-15' });
  await A.tap('ospeli_actions_status', { actionId: made.actionId, status: 'in-progress', expectedState: 'open' });
  assert.equal(mA, 'map-001');

  // Phone B already has a map of its own (map-001), so A's map takes another id there.
  const B = await phone('2026-12-02T08:00:00.000Z');
  const own = await B.walk('2026-12-02T09:00:00.000Z', { title: 'Pharmacy collection' });
  const ownAction = await B.tap('ospeli_actions_create', { title: 'Open a second counter', ownerRole: 'ops-manager', source: { kind: 'walk', id: walkSourceId(`${own}-s2`) } });
  const res = await B.add(await A.save());
  assert.equal(res.words, '1 new walk, 0 already here. 1 map added. 1 action added.');
  const visit = (await B.named())[0];
  assert.notEqual(visit.id, own);
  const mine = (await B.actions()).filter((a) => a.id !== ownAction.actionId);
  assert.equal(mine.length, 1);
  const [got] = mine;
  assert.equal(got.title, 'Call the next patient as the room frees');
  assert.equal(got.ownerRole, 'ops-manager');
  assert.equal(got.status, 'in-progress');
  assert.equal(got.checkBy, '2026-12-15');
  const onStep = stepIdOfSource(got.sources[0].id);
  assert.equal(visit.today.find((s) => s.id === onStep)?.name, 'Seen by a nurse', 'the action sits on B\'s copy of the step');
  assert.ok(!(await B.maps()).find((m) => m.id === own).today.some((s) => s.id === onStep), 'not on B\'s other map');
  // B's own map's steps were not claimed by A's map: B's own action stays on B's own map only.
  assert.ok(!visit.today.some((s) => s.id === `${own}-s2`));
  // Adding A's file again adds no second copy.
  assert.equal((await B.add(await A.save())).words, '0 new walks, 1 already here. Nothing was changed.');
  assert.equal((await B.actions()).length, 2);

  // A joined phone gets it too: C walked its own map, joins A's walks and sees A's action.
  const C = await phone('2026-12-02T08:00:00.000Z');
  await C.walk('2026-12-02T11:00:00.000Z');
  const fileA = await A.save();
  const ask = await C.add(fileA);
  const joined = await C.add(fileA, { join: { [ask.ask[0].pool]: true } });
  assert.equal(joined.words, '1 new walk, 0 already here. 1 action added.');
  const [onC] = await C.actions();
  assert.equal((await C.named())[0].today.find((s) => s.id === stepIdOfSource(onC.sources[0].id))?.name, 'Seen by a nurse');

  // Done on A later: B catches up when it adds A's next file.
  await A.tap('ospeli_actions_status', { actionId: made.actionId, status: 'done', expectedState: 'in-progress' });
  await B.add(await A.save());
  assert.equal((await B.actions()).find((a) => a.title.startsWith('Call the next')).status, 'done');
});

test('a walk file\'s actions are checked like the rest of the file', async () => {
  const A = await phone('2026-12-01T08:00:00.000Z');
  const mA = await A.walk('2026-12-01T09:00:00.000Z');
  await A.tap('ospeli_actions_create', { title: 'Call the next patient', ownerRole: 'ops-manager', source: { kind: 'walk', id: walkSourceId(`${mA}-s3`) }, dueDate: '2026-12-10' });
  const good = JSON.parse(await A.save());
  assert.equal(good.maps[0].actions.length, 1);
  assert.equal(readWalkFile(JSON.stringify(good)).error, undefined, 'a due date is not a personal detail here');
  const bad = (a) => JSON.stringify({ ...good, maps: [{ ...good.maps[0], actions: [{ ...good.maps[0].actions[0], ...a }] }] });
  assert.match(readWalkFile(bad({ status: 'nonsense' })).error, /damaged/);
  assert.match(readWalkFile(bad({ step: 'Seen by a nurse' })).error, /damaged/);
  assert.match(readWalkFile(bad({ title: 'Call 0123 456 789' })).error, /personal details/);
});
