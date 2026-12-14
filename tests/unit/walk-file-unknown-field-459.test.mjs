// ospeli/ospeli#459 point 1 (security read, 10 Dec 2026; copied from docs/audit/2026-12-10-failing-tests/).
// Audit (security and audit night): a walk file's free text is read only for numbers, emails and
// dates (personalDetailIn), never for a titled name (personNameIn), while the same words typed on the
// phone are refused (checkTypedText) and the core import gate refuses them (findIdentifierValues).
// An action title from the file becomes an action.created event, so the phone's own backup then
// fails the import gate. Synthetic only: "Dr Example" is a made-up placeholder.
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
  const step = async (wait, work) => { t += wait * 1000; await tap('ospeli_walks_step_start'); t += work * 1000; return tap('ospeli_walks_step_done'); };
  const walk = async () => {
    await tap('ospeli_walks_start', { title: 'Clinic visit', guidanceSeen: true });
    const names = [['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse']];
    for (const [n, r] of names) { await step(60, 120); await tap('ospeli_walks_step_name', { name: n, role: r }); }
    return (await tap('ospeli_walks_finish')).mapId;
  };
  return { core, tap, walk };
}

async function craftedFile() {
  const A = await phone('2026-12-01T09:00:00.000Z');
  await A.walk();
  const f = (await walkFileFrom(A.core, human)).file;
  const m = f.maps[0];
  m.today[1].name = 'Seen by Dr Example';
  m.actions = [{ step: m.today[0].id, title: 'Ask Dr Example to sign the form', status: 'open', ownerRole: 'ops-manager', createdByRole: 'ops-manager', createdAt: '2026-12-01T10:00:00.000Z' }];
  return JSON.stringify(f);
}

test('a walk file map with a field Ospeli does not write (patientName) is refused, not stored and passed on', async () => {
  const A = await phone('2026-12-01T09:00:00.000Z');
  await A.walk();
  const f = (await walkFileFrom(A.core, human)).file;
  f.maps[0].patientName = 'Jane Placeholder';
  const text = JSON.stringify(f);
  const B = await phone('2026-12-02T08:00:00.000Z');
  const r = await addWalkFile(B.core, text, human);
  const stored = (await B.core.getMeta('process-maps', null))?.maps || [];
  assert.equal(stored.some((m) => Object.hasOwn(m, 'patientName')), false, `the field was stored on this phone (add said: ${r.words})`);
});

test('every field Ospeli writes survives the trip, and the next file this phone saves has no unknown field', async () => {
  const A = await phone('2026-12-01T09:00:00.000Z');
  await A.walk();
  const f = (await walkFileFrom(A.core, human)).file;
  const sent = Object.keys(f.maps[0]).sort();
  f.maps[0].patientName = 'Jane Placeholder';
  const r = readWalkFile(JSON.stringify(f));
  assert.deepEqual(Object.keys(r.file.maps[0]).sort(), sent, 'the known fields are kept, the unknown one left out');
  const B = await phone('2026-12-02T08:00:00.000Z');
  await addWalkFile(B.core, JSON.stringify(f), human);
  const again = (await walkFileFrom(B.core, human)).file;
  assert.equal(JSON.stringify(again).includes('patientName'), false);
  assert.equal(again.maps[0].walks.length, f.maps[0].walks.length);
});

test('batch 23 (#459 with #445): a walk file keeps the change mark and its moved date', async () => {
  const A = await phone('2026-12-01T09:00:00.000Z');
  await A.walk();
  const f = (await walkFileFrom(A.core, human)).file;
  Object.assign(f.maps[0], { changeAfterWalk: 1, changeMovedAt: '2026-12-02T10:00:00.000Z', changeCleared: { afterWalk: 1, at: '2026-12-02T09:00:00.000Z' } });
  const back = readWalkFile(JSON.stringify(f));
  const m = (back.file || back).maps[0];
  assert.equal(m.changeAfterWalk, 1);
  assert.equal(m.changeMovedAt, '2026-12-02T10:00:00.000Z');
  assert.deepEqual(m.changeCleared, { afterWalk: 1, at: '2026-12-02T09:00:00.000Z' });
});
