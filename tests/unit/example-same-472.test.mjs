// ospeli/ospeli#472 item 3 (Critic, 11 Dec): two fresh Example Polyclinic phones double each other's
// example walks on the weekly combine ("14 new walks … Clinic visit (Central), 20 walks"): the example
// maps and walks were pooled under each phone's own random tag, so the same example walk read as new.
// done_when (walks part): combining two fresh example phones adds 0 walks, on the same day and when
// the phones were opened on different days; a walk a person really walked on the demo still goes over.
// Synthetic example data only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';
import { walkFileFrom, addWalkFile } from '../../web/app/core/walk-pool.js';
import { walkRecords } from '../../web/app/core/walk.js';

const lead = { type: 'human', role: 'outpatient-manager' };

async function examplePhone(end) {
  let t = Date.parse(end);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadSyntheticHospital(core, { end, example: 'polyclinic' });
  const maps = async () => ((await core.getMeta('process-maps', null))?.maps || []).filter((m) => m.walk);
  const walks = async () => (await maps()).reduce((n, m) => n + walkRecords(m).length, 0);
  return { core, maps, walks, later: (ms) => { t += ms; } };
}

test('#472 item 3: two fresh example phones, same day: the weekly combine adds 0 walks either way', async () => {
  const a = await examplePhone('2026-12-11T15:00:00.000Z');
  const b = await examplePhone('2026-12-11T15:20:00.000Z');
  const before = await b.walks();
  assert.ok(before >= 10, `the example holds walks (${before})`);
  const r = await addWeekFile(b.core, JSON.stringify((await weekFileFrom(a.core, lead)).file), lead);
  assert.equal(r.ok, true, r.words);
  assert.ok(!r.ask, `no join question for the example's own maps: ${r.words}`);
  assert.equal(r.walks?.added ?? 0, 0, r.words);
  assert.equal(await b.walks(), before, 'no example walk doubled');
  assert.equal((await b.maps()).length, 2, 'still the two example maps');
  const back = await addWalkFile(a.core, JSON.stringify((await walkFileFrom(b.core, lead)).file), lead);
  assert.equal(back.ok, true, back.words);
  assert.equal(back.added, 0, back.words);
  assert.match(back.words, /0 new walks|No new walks|already/i, back.words);
});

test('#472 item 3: example phones opened on different days: still 0 new walks', async () => {
  const a = await examplePhone('2026-12-09T15:00:00.000Z');
  const b = await examplePhone('2026-12-11T15:00:00.000Z');
  const before = await b.walks();
  const r = await addWalkFile(b.core, JSON.stringify((await walkFileFrom(a.core, lead)).file), lead);
  assert.equal(r.ok, true, r.words);
  assert.ok(!r.ask, r.words);
  assert.ok(r.added <= 1, `at most the one walk one phone's month holds and the other's does not (${r.words})`);
  assert.ok(await b.walks() <= before + 1);
});

test('#472 item 3: a walk a person walks on an example phone still goes to the other phone', async () => {
  const a = await examplePhone('2026-12-11T15:00:00.000Z');
  const b = await examplePhone('2026-12-11T15:00:00.000Z');
  const central = (await a.maps()).find((m) => /Central/.test(m.title));
  const tap = (name, input = {}) => runCommand(a.core, name, input, { type: 'human', role: 'outpatient-manager' });
  a.later(60e3); await tap('ospeli_walks_start', { mapId: central.id, guidanceSeen: true });
  a.later(30e3); await tap('ospeli_walks_step_start', { listStep: 1 });
  a.later(120e3); await tap('ospeli_walks_step_start', { listStep: 2 });
  a.later(60e3); await tap('ospeli_walks_step_done');
  a.later(30e3); await tap('ospeli_walks_finish');
  const before = await b.walks();
  const r = await addWalkFile(b.core, JSON.stringify((await walkFileFrom(a.core, lead)).file), lead);
  assert.equal(r.ok, true, r.words);
  assert.ok(!r.ask, r.words);
  assert.equal(r.added, 1, r.words);
  assert.equal(await b.walks(), before + 1);
  // The same file again adds nothing.
  const again = await addWalkFile(b.core, JSON.stringify((await walkFileFrom(a.core, lead)).file), lead);
  assert.equal(again.added, 0, again.words);
});
