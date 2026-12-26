// ospeli/ospeli#331 (pilot pack P8): hands-on time is split into the part that moves the visit on and
// "forms, searching or similar". The person walking marks each step that had hands-on time with one
// tap; nothing is guessed, so a step nobody marked stays unmarked. The Result shows both totals per
// walk. A walk saved before the split (no mark on any step) reads "not recorded" for both, never zero.
// The mark is an optional field: old walks and maps load, finish and show as before. Synthetic walks;
// the clock is moved by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { EXPORT_VERSION } from '../../web/app/core/core.js';
import { UPGRADE_STEPS } from '../../web/app/core/migrate.js';
import { stepsInSeconds, recordFromMap } from '../../web/app/core/walk.js';
import { walkItems, recordFromSteps } from '../../web/app/modules/result-data.js';
import { handsOnSplit, handsOnWords } from '../../web/app/modules/result-hands-on.js';

const start = async () => { const x = await setup(); await x.tap('ospeli_walks_start', { guidanceSeen: true }); return x; };
// One step: wait, then hands-on, then done.
const step = async (x, wait, work) => { x.tick(wait); await x.tap('ospeli_walks_step_start'); x.tick(work); return (await x.tap('ospeli_walks_step_done')).walk; };
const mapOf = async (x, mapId) => (await x.core.getMeta('process-maps', null)).maps.find((m) => m.id === mapId);
// What the Result reads for one walk: its items from the walk's record (the one-walk map's own steps).
const itemsOf = (m, rec = recordFromSteps(stepsInSeconds(m.today), m.walk)) => walkItems(m.today, rec);

test('one tap marks the step that just ended; the default is unset, and the mark can be changed or taken away', async () => {
  const x = await start();
  let w = await step(x, 30, 240);
  assert.equal(w.steps[0].handsOn, undefined, 'nothing is guessed: a step ends unmarked');
  w = (await x.tap('ospeli_walks_hands_on', { kind: 'helps' })).walk;
  assert.equal(w.steps[0].handsOn, 'helps');
  w = (await x.tap('ospeli_walks_hands_on', { kind: 'other' })).walk;
  assert.equal(w.steps[0].handsOn, 'other', 'a second tap on the other word changes it');
  w = (await x.tap('ospeli_walks_hands_on', { kind: null })).walk;
  assert.equal(w.steps[0].handsOn, undefined, 'null takes the mark away: unmarked again');
  const audit = (await x.core.auditLog()).filter((e) => e.action === 'walk.hands-on-marked');
  assert.equal(audit.length, 3, 'each tap is audited (ids and the word only)');
});

test('the Result shows both totals: helps the patient and other work, from the marked steps', async () => {
  const x = await start();
  await step(x, 30, 240); await x.tap('ospeli_walks_hands_on', { kind: 'helps' });
  await step(x, 60, 90); await x.tap('ospeli_walks_hands_on', { kind: 'other' });
  await step(x, 20, 300); await x.tap('ospeli_walks_hands_on', { kind: 'helps' });
  await step(x, 10, 45); await x.tap('ospeli_walks_hands_on', { kind: 'other' });
  const done = await x.tap('ospeli_walks_finish');
  const m = await mapOf(x, done.mapId);
  assert.deepEqual(m.today.map((s) => s.handsOn), ['helps', 'other', 'helps', 'other'], 'the map keeps each step\'s mark');
  const split = handsOnSplit(itemsOf(m));
  assert.deepEqual(split, { recorded: true, helpsSec: 540, otherSec: 135, notMarkedSec: 0 });
  const words = handsOnWords(split);
  assert.equal(words, 'Hands-on: moves the visit on 9 min · forms, searching or similar 2 min 15 s', 'minutes and seconds under 10 minutes, as every Result time (result-data.js secWords, #430)');
  // The first walk's record (made again when the map is walked a second time) keeps the marks too.
  assert.deepEqual(recordFromMap(m).steps.map((s) => s.handsOn), ['helps', 'other', 'helps', 'other']);
});

test('a step nobody marked is said apart, never counted in either total', async () => {
  const x = await start();
  await step(x, 30, 120); await x.tap('ospeli_walks_hands_on', { kind: 'helps' });
  await step(x, 30, 60);
  const done = await x.tap('ospeli_walks_finish');
  const split = handsOnSplit(itemsOf(await mapOf(x, done.mapId)));
  assert.deepEqual(split, { recorded: true, helpsSec: 120, otherSec: 0, notMarkedSec: 60 });
  assert.equal(handsOnWords(split), 'Hands-on: moves the visit on 2 min · forms, searching or similar 0 s · not marked 1 min');
});

test('an old walk (saved before the split, no mark on any step) reads "not recorded" for both, never zero', async () => {
  const x = await start();
  await step(x, 30, 240); await step(x, 60, 90);
  const done = await x.tap('ospeli_walks_finish');
  const m = await mapOf(x, done.mapId);
  assert.ok(m.today.every((s) => !('handsOn' in s)), 'no field is written for a step nobody marked');
  const split = handsOnSplit(itemsOf(m));
  assert.equal(split.recorded, false);
  const words = handsOnWords(split);
  assert.equal(words, 'Moves the visit on · forms, searching or similar: not recorded');
  assert.doesNotMatch(words, /\b0 s\b|\b0 min\b/);
  // A map stored in the old shape, read by hand as a stored record would be.
  const old = { id: 'map-009', today: [{ id: 'map-009-s1', name: 'Registered', role: 'Reception', wait: 1, work: 4, waitSec: 60, workSec: 240, msg: false, par: false }],
    walk: { id: 'walk-009', startedAt: '2026-11-01T09:00:00.000Z', finishedAt: '2026-11-01T09:05:00.000Z', guidanceSeen: true } };
  assert.equal(handsOnWords(handsOnSplit(walkItems(old.today, recordFromMap(old)))), words);
});

test('a moment has no hands-on time and cannot be marked; a step marked, interrupted and carried on keeps its mark', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true, department: 'imaging', title: 'Outpatient CT' });
  x.tick(10); await x.tap('ospeli_walks_step_start', { listStep: 1 });
  await assert.rejects(x.tap('ospeli_walks_hands_on', { kind: 'helps' }), /moment/i);
  x.tick(60); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(60);
  await x.tap('ospeli_walks_step_done', { interrupted: true });
  await x.tap('ospeli_walks_hands_on', { kind: 'other' });
  x.tick(30); await x.tap('ospeli_walks_step_start', { resume: true }); x.tick(30);
  const w = (await x.tap('ospeli_walks_step_done')).walk;
  assert.equal(w.steps[1].handsOn, 'other', 'carrying on is the same step: the mark stays');
  await assert.rejects(x.tap('ospeli_walks_hands_on', { kind: 'patient' }), 'only the two words are accepted');
});

test('the export format is unchanged: no upgrade step, and a device with marked walks still exports and imports (#226)', async () => {
  assert.deepEqual(Object.keys(UPGRADE_STEPS), [], 'an optional field needs no new export version');
  const x = await start();
  await x.core.setMeta('synthetic', true);
  await step(x, 30, 240); await x.tap('ospeli_walks_hands_on', { kind: 'helps' });
  await x.tap('ospeli_walks_finish');
  const file = await x.core.exportData();
  assert.equal(file.version, EXPORT_VERSION);
  const y = await setup();
  assert.deepEqual(await y.core.validateImport(file), []);
});
