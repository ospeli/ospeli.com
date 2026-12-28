// ospeli/ospeli#467 item 4: a reason given for the wait under way ("Mark a moment" → a reason chip,
// ospeli_walks_reason of "open") on a walk that is then finished while still waiting is kept with
// that last, unfinished wait: the Result's walk line, Copy as text and the CSV say it in plain
// words, and it travels in a walk file to another phone. A reason id not on the list is refused in a
// walk file. Synthetic taps on a clock moved by hand; a fictional imaging visit.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkFileFrom, addWalkFile, readWalkFile } from '../../web/app/core/walk-pool.js';
import { walkRecords } from '../../web/app/core/walk.js';
import { csvOf, finishWaitReasonOf, recordFromSteps } from '../../web/app/modules/result-data.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const human = { type: 'human', role: 'ops-manager' };
const WORDS = 'Reason noted on the wait when the walk was finished: Room or equipment';
async function phone(start = '2026-12-10T14:00:00.000Z') {
  let t = Date.parse(start);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  const map = async () => (await core.getMeta('process-maps', null)).maps[0];
  return { core, tick, tap, map };
}
// A first imaging walk: steps 1 to 4 timed, then a wait with a reason, then Finish while waiting.
async function walkFinishedWaiting(x, reason = 'room-equipment') {
  await x.tap('ospeli_walks_start', { title: 'Outpatient CT', department: 'imaging', guidanceSeen: true });
  x.tick(20); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  for (const n of [2, 3, 4]) { x.tick(40); await x.tap('ospeli_walks_step_start', { listStep: n }); x.tick(60); await x.tap('ospeli_walks_step_done'); }
  x.tick(200);
  await x.tap('ospeli_walks_wait_note');
  if (reason) await x.tap('ospeli_walks_reason', { of: 'open', reason });
  x.tick(100);
  return (await x.tap('ospeli_walks_finish')).mapId;
}
const csvFor = (m, records) => dropClosing(csvOf({ title: m.title, department: 'Imaging', deptId: 'imaging', list: m.today, records, dateOf: (s) => s.slice(0, 10) }));

test('#467 item 4: a reason given for the wait under way when the walk is finished is kept with that wait and said on the Result and in the CSV', async () => {
  const x = await phone();
  await walkFinishedWaiting(x);
  const m = await x.map();
  const [rec] = walkRecords(m);
  // The Result of one walk reads the map's steps and the walk's own record.
  const one = recordFromSteps(m.today.map((s) => ({ ...s, wait: s.waitSec, work: s.workSec })), m.walk, rec);
  assert.equal(finishWaitReasonOf(one), WORDS);
  assert.equal(finishWaitReasonOf(rec), WORDS);
  // No step carries it as the reason for its own wait.
  assert.ok(rec.steps.every((s) => !s.waitReason), 'no timed step is given the reason');
  const csv = csvFor(m, [rec]).trimEnd().split('\r\n');
  const last = csv.at(-1);
  assert.match(last, /^"Outpatient CT","Imaging","1","2026-12-10","","Wait under way when the walk was finished",.*"not timed \(the walk was finished during this wait\)".*"Room or equipment"/);
  assert.equal(csv.filter((l) => l.includes('Room or equipment')).length, 1, 'said once');
});

test('#467 item 4: the reason travels in a walk file to another phone and reads the same there', async () => {
  const A = await phone();
  await walkFinishedWaiting(A);
  const file = JSON.stringify((await walkFileFrom(A.core, human)).file);
  const B = await phone('2026-12-11T09:00:00.000Z');
  const added = await addWalkFile(B.core, file, human);
  assert.equal(added.ok, true, added.words);
  const m = await B.map();
  const [rec] = walkRecords(m);
  assert.equal(finishWaitReasonOf(rec), WORDS);
  assert.ok(csvFor(m, [rec]).includes('"Room or equipment"'));
  // A file whose reason is not on the list is refused, in plain words; so is one that is not text.
  for (const bad of ['the porter', 7, { id: 'room-equipment' }]) {
    const f = JSON.parse(file); f.maps[0].walks[0].finishWaitReason = bad;
    assert.match(readWalkFile(JSON.stringify(f)).error || '', /^This walk file is damaged \(map 1, walk 1, its reason\)/, `refused: ${JSON.stringify(bad)}`);
  }
});

test('#467 item 4: a walk finished while waiting with no reason given says nothing more', async () => {
  const x = await phone();
  await walkFinishedWaiting(x, null);
  const m = await x.map();
  const [rec] = walkRecords(m);
  assert.equal(finishWaitReasonOf(rec), null);
  assert.equal(rec.finishWaitReason, undefined);
  assert.doesNotMatch(csvFor(m, [rec]), /walk was finished/);
});
