// Panel night list 2 (29 Dec 2026), item 5: a map's own steps in a walk file ("today" and
// "proposed") carry the same tap fields as a walk's steps (startSec, endSec, notedAtSec, unsure;
// #124 items 4 and 5, #223 item 1). Each is checked as commit 9b88ff98 checks a walk's step, and a
// map step keeps only the fields Ospeli writes, so a field added by hand is neither stored nor
// passed on. Synthetic only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkFileFrom, addWalkFile, readWalkFile } from '../../web/app/core/walk-pool.js';

const human = { type: 'human', role: 'ops-manager' };
async function phone(start) {
  let t = Date.parse(start);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  const walk = async () => {
    await tap('ospeli_walks_start', { title: 'Clinic visit', guidanceSeen: true });
    t += 60_000; await tap('ospeli_walks_step_start'); t += 120_000; await tap('ospeli_walks_step_done');
    await tap('ospeli_walks_step_name', { name: 'Checked in at reception', role: 'Reception' });
    t += 30_000; await tap('ospeli_walks_wait_note'); t += 30_000;
    await tap('ospeli_walks_step_start'); t += 120_000; await tap('ospeli_walks_step_done');
    await tap('ospeli_walks_step_name', { name: 'Seen by a nurse', role: 'Nurse' });
    await tap('ospeli_walks_step_unsure', { unsure: true });
    return (await tap('ospeli_walks_finish')).mapId;
  };
  return { core, tap, walk };
}
async function fileFromA() {
  const A = await phone('2026-12-01T09:00:00.000Z');
  await A.walk();
  return (await walkFileFrom(A.core, human)).file;
}
const DAMAGED = /This walk file is damaged \(map 1, its steps\)\. Save it again on the phone it came from\./;
const storedMaps = async (core) => (await core.getMeta('process-maps', null))?.maps || [];

test('a map\'s own steps carry the tap fields, and a file with them is read as it was written', async () => {
  const f = await fileFromA();
  for (const v of ['today', 'proposed']) {
    const s = f.maps[0][v][1];
    assert.equal(Number.isInteger(s.startSec), true, v);
    assert.equal(Number.isInteger(s.endSec), true, v);
    assert.equal(s.notedAtSec?.length, 1, v);
    assert.equal(s.unsure, true, v);
  }
  const r = readWalkFile(JSON.stringify(f));
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(r.file.maps[0].today, f.maps[0].today);
  assert.deepEqual(r.file.maps[0].proposed, f.maps[0].proposed);
});

for (const v of ['today', 'proposed']) {
  for (const [what, change] of [
    ['a text startSec', (s) => { s.startSec = '60'; }],
    ['a negative endSec', (s) => { s.endSec = -1; }],
    ['a part-second startSec', (s) => { s.startSec = 1.5; }],
    ['a start after its end', (s) => { s.startSec = s.endSec + 1; }],
    ['an object notedAtSec', (s) => { s.notedAtSec = { a: 1 }; }],
    ['notedAtSec longer than notedInWait', (s) => { s.notedAtSec = [...s.notedAtSec, 40]; }],
    ['notedAtSec with no notedInWait', (s) => { delete s.notedInWait; }],
    ['more notes than a wait holds', (s) => { s.notedAtSec = Array.from({ length: 10 }, (_, i) => i); s.notedInWait = 10; }],
    ['a text unsure', (s) => { s.unsure = 'yes'; }],
  ]) {
    test(`a map's ${v} step with ${what} is refused with the damaged-file words, and nothing is added`, async () => {
      const f = await fileFromA();
      change(f.maps[0][v][1]);
      assert.match(readWalkFile(JSON.stringify(f)).error || '', DAMAGED);
      const B = await phone('2026-12-02T08:00:00.000Z');
      const add = await addWalkFile(B.core, JSON.stringify(f), human);
      assert.equal(add.ok, false);
      assert.equal((await storedMaps(B.core)).length, 0);
    });
  }
}

test('a proposed step that is not a step (not an object, or no id) is refused', async () => {
  for (const bad of [7, null, 'step', { name: 'Seen by a nurse' }]) {
    const f = await fileFromA();
    f.maps[0].proposed[0] = bad;
    assert.match(readWalkFile(JSON.stringify(f)).error || '', DAMAGED, JSON.stringify(bad));
  }
});

test('the night list file: a bad startSec on a today step is refused; an extra field on a proposed step is left out', async () => {
  const bad = await fileFromA();
  bad.maps[0].today[0].startSec = 'nine';
  assert.match(readWalkFile(JSON.stringify(bad)).error || '', DAMAGED);

  const f = await fileFromA();
  const sentToday = f.maps[0].today.map((s) => Object.keys(s).sort());
  const sentProposed = f.maps[0].proposed.map((s) => Object.keys(s).sort());
  f.maps[0].proposed[1].patientRef = 'placeholder';
  f.maps[0].today[0].bedLabel = 'placeholder';
  const r = readWalkFile(JSON.stringify(f));
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(r.file.maps[0].today.map((s) => Object.keys(s).sort()), sentToday);
  assert.deepEqual(r.file.maps[0].proposed.map((s) => Object.keys(s).sort()), sentProposed);

  const B = await phone('2026-12-02T08:00:00.000Z');
  const add = await addWalkFile(B.core, JSON.stringify(f), human);
  assert.equal(add.ok, true, add.words);
  const kept = JSON.stringify(await storedMaps(B.core));
  assert.equal(kept.includes('patientRef'), false);
  assert.equal(kept.includes('bedLabel'), false);
  const again = (await walkFileFrom(B.core, human)).file;
  assert.equal(JSON.stringify(again).includes('patientRef'), false);
  assert.equal(JSON.stringify(again).includes('bedLabel'), false);
  // The fields Ospeli writes go on as they came.
  assert.equal(again.maps[0].proposed[1].unsure, true);
  assert.equal(again.maps[0].today[1].notedAtSec.length, 1);
});

test('a step whose times were changed by hand (edited, plannedWait, no seconds) is read and kept as written', async () => {
  const A = await phone('2026-12-01T09:00:00.000Z');
  const mapId = await A.walk();
  const map = (await storedMaps(A.core)).find((m) => m.id === mapId);
  await A.tap('ospeli_maps_step_update', { mapId, version: 'today', stepId: map.today[1].id, wait: 9, plannedWait: true, expectedRevision: map.revision });
  const f = (await walkFileFrom(A.core, human)).file;
  const s = f.maps[0].today[1];
  assert.equal(s.edited, true);
  assert.equal(s.plannedWait, true);
  assert.equal(s.startSec, undefined);
  const r = readWalkFile(JSON.stringify(f));
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(r.file.maps[0].today, f.maps[0].today);
  assert.deepEqual(r.file.maps[0].proposed, f.maps[0].proposed);
});
