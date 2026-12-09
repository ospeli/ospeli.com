// ospeli/ospeli#327 (pilot pack P4): pool walks across phones. Each phone keeps its own walks; a walk
// file carries a phone's walked maps to another phone, and the walks from three phones combine into
// one map with each walk counted once. Ids are per phone (walk-001 and map-001 exist on every phone),
// so a walk is known across phones by a pooled id, never by its local id. Synthetic taps on clocks
// moved by hand; no real site, person or timing.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { WALKS_AIM, WALKS_AIM_UP_TO, timesOfDay, suggestWalks } from '../../web/app/core/walk.js';
import { walkFileFrom, addWalkFile, readWalkFile, poolWords, WALK_FILE_FORMAT, WALK_FILE_VERSION } from '../../web/app/core/walk-pool.js';

const human = { type: 'human', role: 'ops-manager' };
async function phone(start) {
  let t = Date.parse(start);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  const at = (iso) => { t = Date.parse(iso); };
  const step = async (wait, work) => { t += wait * 1000; await tap('ospeli_walks_step_start'); t += work * 1000; return tap('ospeli_walks_step_done'); };
  // A first walk makes a map; a repeat walk (mapId) is added to it.
  const walk = async ({ when, title = 'Clinic visit', mapId = null, times = [[120, 180], [600, 240], [300, 120]] }) => {
    at(when);
    await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title, guidanceSeen: true });
    const names = [['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor']];
    for (let i = 0; i < times.length; i++) { await step(...times[i]); if (!mapId) await tap('ospeli_walks_step_name', { name: names[i][0], role: names[i][1] }); }
    return (await tap('ospeli_walks_finish')).mapId;
  };
  const maps = async () => (await core.getMeta('process-maps', null))?.maps || [];
  const mapByTitle = async (title) => (await maps()).find((m) => m.title === title);
  const save = async () => JSON.stringify((await walkFileFrom(core, human)).file);
  const add = (text) => addWalkFile(core, text, human);
  return { core, tap, at, walk, maps, mapByTitle, save, add };
}
const recordIds = (m) => (m.walks || []).map((r) => r.id);

test('walks from 3 phone exports combine into one map, with no duplicates', async () => {
  // Phone A walks the clinic visit first (09:00) and again (10:30), then saves its walks file.
  const A = await phone('2026-12-01T09:00:00.000Z');
  const mapA = await A.walk({ when: '2026-12-01T09:00:00.000Z' });
  await A.walk({ when: '2026-12-01T10:30:00.000Z', mapId: mapA });
  const fileA = await A.save();

  // Phone B adds A's file, walks the same map at midday and saves its own file: A's two walks are in it again.
  const B = await phone('2026-12-02T08:00:00.000Z');
  const inB = await B.add(fileA);
  assert.equal(inB.ok, true, inB.words);
  assert.equal(inB.words, '2 new walks, 0 already here. 1 map added.');
  const mapB = (await B.mapByTitle('Clinic visit')).id;
  await B.walk({ when: '2026-12-02T12:15:00.000Z', mapId: mapB });
  // B's own walk is walk-001 on B, the same local id as A's first walk: A's walk is still on the map.
  assert.equal((await B.mapByTitle('Clinic visit')).walks.length, 3, 'a walk on B with the same local id as one of A\'s does not replace it');
  const fileB = await B.save();

  // Phone C first walks a different process of its own (its map-001), then adds A's file and walks the clinic visit twice.
  const C = await phone('2026-12-03T08:00:00.000Z');
  await C.walk({ when: '2026-12-03T08:00:00.000Z', title: 'Pharmacy collection', times: [[60, 60], [240, 120]] });
  assert.equal((await C.add(fileA)).words, '2 new walks, 0 already here. 1 map added.');
  const mapC = (await C.mapByTitle('Clinic visit')).id;
  assert.notEqual(mapC, (await C.mapByTitle('Pharmacy collection')).id, 'the added map takes a free id on this phone');
  await C.walk({ when: '2026-12-03T15:00:00.000Z', mapId: mapC });
  await C.walk({ when: '2026-12-04T18:30:00.000Z', mapId: mapC });
  const fileC = await C.save();

  // A fresh phone adds all three files.
  const D = await phone('2026-12-05T08:00:00.000Z');
  assert.equal((await D.add(fileB)).words, '3 new walks, 0 already here. 1 map added.');
  assert.equal((await D.add(fileA)).words, '0 new walks, 2 already here. Nothing was changed.');
  // C's file: the clinic visit (A's two again, C's two) and C's own pharmacy map with one walk.
  assert.equal((await D.add(fileC)).words, '3 new walks, 2 already here. 1 map added.');
  // Adding the same file again adds nothing, and says so.
  const again = await D.add(fileB);
  assert.equal(again.ok, true);
  assert.equal(again.added, 0); assert.equal(again.already, 3);
  assert.equal(again.words, '0 new walks, 3 already here. Nothing was changed.');

  const maps = await D.maps();
  assert.deepEqual(maps.map((m) => m.title).sort(), ['Clinic visit', 'Pharmacy collection'], 'one clinic visit map, not one per phone');
  const visit = await D.mapByTitle('Clinic visit');
  const ids = recordIds(visit);
  assert.equal(ids.length, 5, 'A\'s 2 walks, B\'s 1 and C\'s 2: each walk once');
  assert.equal(new Set(ids).size, 5, 'no walk twice');
  // The map and the Result read the five walks.
  const got = await D.tap('ospeli_maps_get', { mapId: visit.id });
  assert.equal(got.range.count, 5);
  assert.deepEqual(got.range.walks.map((w) => w.startedAt.slice(0, 16)),
    ['2026-12-01T09:00', '2026-12-01T10:30', '2026-12-02T12:15', '2026-12-03T15:00', '2026-12-04T18:30']);
  assert.equal((await D.tap('ospeli_maps_list')).maps.find((m) => m.id === visit.id).walkCount, 5);

  // D walks the map too, and the pooled file goes back to A: A gets the four it does not have, and knows its own two.
  const dMap = visit.id;
  await D.walk({ when: '2026-12-05T13:00:00.000Z', mapId: dMap });
  assert.equal((await D.mapByTitle('Clinic visit')).walks.length, 6);
  const back = await A.add(await D.save());
  assert.equal(back.words, '5 new walks, 2 already here. 1 map added.', 'B\'s, C\'s two, D\'s and C\'s pharmacy walk');
  const aVisit = (await A.maps()).filter((m) => m.title === 'Clinic visit');
  assert.equal(aVisit.length, 1, 'A\'s own map is found again, not added a second time');
  assert.equal(aVisit[0].id, mapA);
  assert.equal(aVisit[0].walks.length, 6);
  // Each import is in the audit trail by role, with counts only.
  const log = await D.core.auditLog();
  const imports = log.filter((e) => e.action === 'walks.imported');
  assert.equal(imports.length, 4);
  assert.deepEqual(imports.map((e) => e.detail), [{ maps: 1, newMaps: 1, added: 3, already: 0, full: 0 }, { maps: 1, newMaps: 0, added: 0, already: 2, full: 0 }, { maps: 2, newMaps: 1, added: 3, already: 2, full: 0 }, { maps: 1, newMaps: 0, added: 0, already: 3, full: 0 }]);
  assert.equal(log.filter((e) => e.action === 'walks.exported').length, 1);
});

test('a walk file never changes the walks already on the phone, and its own words are plain', async () => {
  const A = await phone('2026-12-01T09:00:00.000Z');
  const mapA = await A.walk({ when: '2026-12-01T09:00:00.000Z' });
  const file = JSON.parse(await A.save());
  // Someone else's copy of the map has a different step name and a changed time: the phone's own map stays as it is.
  file.maps[0].title = 'Renamed elsewhere';
  file.maps[0].today[0].name = 'Changed elsewhere';
  file.maps[0].walks[0].steps[0].waitSec = 9999;
  const before = JSON.stringify(await A.maps());
  const res = await A.add(JSON.stringify(file));
  assert.equal(res.words, '0 new walks, 1 already here. Nothing was changed.');
  assert.equal(JSON.stringify(await A.maps()), before, 'nothing on the phone was overwritten');
  assert.equal(mapA, (await A.maps())[0].id);
  assert.equal(poolWords({ added: 3, already: 1, newMaps: 0, full: 0 }), '3 new walks, 1 already here.');
  assert.equal(poolWords({ added: 1, already: 0, newMaps: 0, full: 2 }), '1 new walk, 0 already here. 2 not added: a map holds at most 20 walks.');
});

test('a malformed or wrong-version walk file is refused in plain words and changes nothing', async () => {
  const A = await phone('2026-12-01T09:00:00.000Z');
  await A.walk({ when: '2026-12-01T09:00:00.000Z' });
  const good = JSON.parse(await A.save());
  assert.equal(good.format, WALK_FILE_FORMAT); assert.equal(good.version, WALK_FILE_VERSION);
  const B = await phone('2026-12-02T09:00:00.000Z');
  await B.walk({ when: '2026-12-02T09:00:00.000Z', title: 'Own walk' });
  const before = JSON.stringify(await B.maps());
  const cases = [
    ['not a file at all', 'hello', /^Walks not added\. Nothing was changed\. This is not an Ospeli walk file\.$/],
    ['a full data export', JSON.stringify({ format: 'ospeli-export', version: 3, entities: [], events: [], audit: [] }), /This is a full data export, not a walk file\. Use Import above for it\./],
    ['a newer version', JSON.stringify({ ...good, version: WALK_FILE_VERSION + 1 }), /This walk file is from a newer Ospeli\. Update this phone, then try again\./],
    ['an unknown version', JSON.stringify({ ...good, version: 'x' }), /This walk file's version cannot be read\./],
    ['no maps list', JSON.stringify({ ...good, maps: 'none' }), /This walk file is damaged/],
    ['a walk with no steps list', JSON.stringify({ ...good, maps: [{ ...good.maps[0], walks: [{ ...good.maps[0].walks[0], steps: null }] }] }), /This walk file is damaged/],
    ['a negative time', JSON.stringify({ ...good, maps: [{ ...good.maps[0], walks: [{ ...good.maps[0].walks[0], steps: [{ ...good.maps[0].walks[0].steps[0], waitSec: -5 }] }] }] }), /This walk file is damaged/],
    ['a walk with no pooled id', JSON.stringify({ ...good, maps: [{ ...good.maps[0], walks: [{ ...good.maps[0].walks[0], id: 'walk-001' }] }] }), /This walk file is damaged/],
    ['a personal detail', JSON.stringify({ ...good, maps: [{ ...good.maps[0], title: 'Call 0123 456 789' }] }), /looks like personal details/],
  ];
  for (const [what, text, want] of cases) {
    const res = await B.add(text);
    assert.equal(res.ok, false, what);
    assert.match(res.words, /^Walks not added\. Nothing was changed\. /, what);
    assert.match(res.words, want, what);
    assert.doesNotMatch(res.words, /JSON|Unexpected token|undefined|TypeError/, `${what}: no engine words`);
  }
  assert.equal(JSON.stringify(await B.maps()), before, 'B\'s walks are as they were');
  assert.equal(readWalkFile(JSON.stringify(good)).error, undefined);
});

test('the walk aim is 8 to 10 walks, spread across the times of day', async () => {
  assert.equal(WALKS_AIM, 8); assert.equal(WALKS_AIM_UP_TO, 10);
  const rec = (h) => ({ startedAt: `2026-12-01T${String(h).padStart(2, '0')}:10:00.000Z` });
  assert.deepEqual(timesOfDay([]), { walked: [], missing: ['morning', 'midday', 'afternoon', 'evening'] });
  assert.deepEqual(timesOfDay([rec(9), rec(10)]), { walked: ['morning'], missing: ['midday', 'afternoon', 'evening'] });
  assert.deepEqual(timesOfDay([rec(7), rec(12), rec(15), rec(19)]), { walked: ['morning', 'midday', 'afternoon', 'evening'], missing: [] });
  // Before 11:00 is morning, 11:00 to 13:59 midday, 14:00 to 16:59 afternoon, 17:00 on evening.
  assert.deepEqual(timesOfDay([rec(10), rec(11), rec(13), rec(14), rec(16), rec(17), rec(23), rec(3)]).walked, ['morning', 'midday', 'afternoon', 'evening']);
  // The map's range carries the aim and the times of day still to walk.
  const A = await phone('2026-12-01T09:00:00.000Z');
  const mapId = await A.walk({ when: '2026-12-01T09:00:00.000Z' });
  await A.walk({ when: '2026-12-01T12:00:00.000Z', mapId });
  const m = await A.tap('ospeli_maps_get', { mapId });
  assert.equal(m.range.aim, 8); assert.equal(m.range.aimUpTo, 10);
  assert.deepEqual(m.range.times, { walked: ['morning', 'midday'], missing: ['afternoon', 'evening'] });
  const more = suggestWalks([], m.range).find((s) => s.id === 'walks-more');
  assert.equal(more.title, '2 of 8 to 10 walks so far');
  assert.match(more.text, /Still to walk: afternoon and evening\./);
});
