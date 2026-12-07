// Pilot pack P22 (ospeli/ospeli#359): on a first visit the example's events are stored only once the
// first screen is painted (storeAfter), so the storing does not hold up the first screen on a slow
// phone. Readers get the whole log as made at once; nothing is stored before the gate opens; a write
// that must wait for the storage opens the gate itself (no wait on the first screen); and the end
// result is the same as a load in one go. Synthetic data only (Example Polyclinic).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, startSyntheticHospital, finishSyntheticHospital } from '../../web/app/core/generator.js';

const END = '2026-12-01T10:00:00.000Z';
const clock = () => new Date('2026-12-01T10:20:00.000Z');
const tick = () => new Promise((r) => setTimeout(r, 5));

async function inOneGo() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  return core;
}
async function gated() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await startSyntheticHospital(core, { example: 'polyclinic' });
  let open;
  const painted = new Promise((r) => { open = r; });
  core.beginHistory(() => finishSyntheticHospital(core, { end: END, example: 'polyclinic', storeAfter: painted }));
  return { core, open };
}

test('first visit: the first screen reads the whole log as made, and nothing is stored until it is painted', async () => {
  const full = await inOneGo();
  const { core, open } = await gated();
  const read = await core.events(); // a first screen's read: the whole log, at once
  assert.deepEqual(read, await full.events(), 'the first screen reads every event, as a load in one go');
  for (let i = 0; i < 5; i++) await tick();
  assert.equal((await core.db.getAll('events')).length, 0, 'nothing stored while the first screen is drawn');
  let stored = false;
  core.historyStored().then(() => { stored = true; });
  await tick();
  assert.equal(stored, false, 'not stored before the first screen is painted');
  open();
  await core.historyStored();
  assert.deepEqual(await core.db.getAll('events'), await full.db.getAll('events'), 'then every event is stored, the same as a load in one go');
  for (let i = 0; i < 200 && (await core.getMeta('setup')) !== 'done'; i++) await tick();
  assert.equal(await core.getMeta('setup'), 'done');
  assert.deepEqual((await core.auditLog()).map((a) => a.action), (await full.auditLog()).map((a) => a.action));
  assert.equal((await core.verifyAudit()).ok, true);
});

test('first visit: a person\'s event before the first screen is painted begins the storing and comes after every example event', async () => {
  const { core } = await gated(); // the gate is never opened here: the write must not wait for it
  await core.historyReady();
  const rec = await core.appendEvent({ type: 'feedback.logged', subject: 'fb-test-1', actorRole: 'receptionist', data: { kind: 'card' } });
  const all = await core.db.getAll('events');
  assert.equal(all[all.length - 1].seq, rec.seq, 'the person\'s event is the last one');
  assert.equal(all.length, rec.seq, 'every example event is stored before it');
});
