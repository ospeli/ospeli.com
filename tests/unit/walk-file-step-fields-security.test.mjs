// Security read of postpilot/next-candidate (29 Dec 2026), point 1: a walk file's steps carry the
// new tap fields (startSec, endSec, notedAtSec, unsure; #124 items 4 and 5, #223 item 1). Each is
// checked like waitSec, and a step keeps only the fields Ospeli writes, so a field added by hand is
// neither stored nor passed on. Synthetic only.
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
  return { core, tap, walk, wait: (sec) => { t += sec * 1000; } };
}
async function fileFromA() {
  const A = await phone('2026-12-01T09:00:00.000Z');
  await A.walk();
  return (await walkFileFrom(A.core, human)).file;
}
const stepOf = (f) => f.maps[0].walks[0].steps[1];
const DAMAGED = /This walk file is damaged \(map 1, walk 1, its steps\)\. Save it again on the phone it came from\./;

test('the walk made here carries the new step fields, and a file with them is read', async () => {
  const f = await fileFromA();
  const s = stepOf(f);
  assert.equal(typeof s.startSec, 'number');
  assert.equal(typeof s.endSec, 'number');
  assert.deepEqual(s.notedAtSec?.length, 1);
  assert.equal(s.notedInWait, 1);
  assert.equal(s.unsure, true);
  const r = readWalkFile(JSON.stringify(f));
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(r.file.maps[0].walks[0].steps[1], s);
});

for (const [what, change] of [
  ['a text startSec', (s) => { s.startSec = '60'; }],
  ['a negative endSec', (s) => { s.endSec = -1; }],
  ['a part-second startSec', (s) => { s.startSec = 1.5; }],
  ['a start after its end', (s) => { s.startSec = s.endSec + 1; }],
  ['an object notedAtSec', (s) => { s.notedAtSec = { a: 1 }; }],
  ['notedAtSec longer than notedInWait', (s) => { s.notedAtSec = [...s.notedAtSec, 40]; }],
  ['notedAtSec with text in it', (s) => { s.notedAtSec = ['30']; }],
  ['notedAtSec with no notedInWait', (s) => { delete s.notedInWait; }],
  ['more notes than a wait holds', (s) => { s.notedAtSec = Array.from({ length: 10 }, (_, i) => i); s.notedInWait = 10; }],
  ['a text unsure', (s) => { s.unsure = 'yes'; }],
]) {
  test(`a walk file step with ${what} is refused with the damaged-file words, and nothing is added`, async () => {
    const f = await fileFromA();
    change(stepOf(f));
    const r = readWalkFile(JSON.stringify(f));
    assert.match(r.error || '', DAMAGED);
    const B = await phone('2026-12-02T08:00:00.000Z');
    const add = await addWalkFile(B.core, JSON.stringify(f), human);
    assert.equal(add.ok, false);
    assert.equal(((await B.core.getMeta('process-maps', null))?.maps || []).length, 0);
  });
}

test('a step field Ospeli does not write is left out: not stored here, not passed on in the next file', async () => {
  const f = await fileFromA();
  const sent = Object.keys(stepOf(f)).sort();
  stepOf(f).patientRef = 'placeholder';
  stepOf(f).__proto__x = 1;
  const r = readWalkFile(JSON.stringify(f));
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(Object.keys(r.file.maps[0].walks[0].steps[1]).sort(), sent);
  const B = await phone('2026-12-02T08:00:00.000Z');
  assert.equal((await addWalkFile(B.core, JSON.stringify(f), human)).ok, true);
  const again = (await walkFileFrom(B.core, human)).file;
  assert.equal(JSON.stringify(again).includes('patientRef'), false);
  assert.equal(JSON.stringify(again).includes('__proto__x'), false);
  assert.equal(stepOf(again).unsure, true);
});

test('the same file added to a map already here keeps only the known step fields', async () => {
  const A = await phone('2026-12-01T09:00:00.000Z');
  const mapId = await A.walk();
  const first = (await walkFileFrom(A.core, human)).file;
  // A repeat walk of the same map: the file then has a walk that is new to a phone with the first.
  await A.tap('ospeli_walks_start', { mapId, guidanceSeen: true });
  for (let i = 0; i < 2; i += 1) { A.wait(30); await A.tap('ospeli_walks_step_start'); A.wait(60); await A.tap('ospeli_walks_step_done'); }
  await A.tap('ospeli_walks_finish');
  const f = (await walkFileFrom(A.core, human)).file;
  assert.equal(f.maps[0].walks.length, 2);
  for (const w of f.maps[0].walks) for (const s of w.steps) s.patientRef = 'placeholder';
  const B = await phone('2026-12-02T08:00:00.000Z');
  assert.equal((await addWalkFile(B.core, JSON.stringify(first), human)).ok, true);
  const r = await addWalkFile(B.core, JSON.stringify(f), human);
  assert.equal(r.ok, true, r.words);
  assert.equal(r.added, 1, r.words);
  assert.equal(JSON.stringify(await B.core.getMeta('process-maps', null)).includes('patientRef'), false);
});
