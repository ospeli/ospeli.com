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

test('control: the same titled name typed as an action title on the phone is refused', async () => {
  const B = await phone('2026-12-02T08:00:00.000Z');
  await assert.rejects(B.tap('ospeli_actions_create', { title: 'Ask Dr Example to sign the form', ownerRole: 'ops-manager', source: { kind: 'walk', id: 'x' } }), /names a person/);
});

test('a walk file with a titled name in a step name or action title is refused', async () => {
  const text = await craftedFile();
  const r = readWalkFile(text);
  assert.ok(r.error, 'readWalkFile should refuse a titled person name, as the core import gate and the typed-text check do');
});

test('such a walk file changes nothing on this phone: no action is made from it', async () => {
  const text = await craftedFile();
  const B = await phone('2026-12-02T08:00:00.000Z');
  await B.walk();
  const before = (await B.core.events({ type: 'action.created' })).length;
  const added = await addWalkFile(B.core, text, human);
  assert.equal(added.ok, false, added.words);
  assert.match(added.words, /Nothing was changed/);
  assert.equal((await B.core.events({ type: 'action.created' })).length, before);
});

