// Audit (security and audit night): practice mode (#343) says "export, import and reset wait until you
// leave practice", and the weekly file and clinic taps file both refuse in practice. The walks file
// does not: in practice it saves practice walks into a real file another phone takes as real, and it
// adds a file's walks to practice only, says "1 new walk", and they are gone when practice ends.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkFileFrom, addWalkFile } from '../../web/app/core/walk-pool.js';
import { addWeekFile } from '../../web/app/core/week-pool.js';

const human = { type: 'human', role: 'ops-manager' };
async function phone(start) {
  let t = Date.parse(start);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  const step = async (wait, work) => { t += wait * 1000; await tap('ospeli_walks_step_start'); t += work * 1000; return tap('ospeli_walks_step_done'); };
  const walk = async () => {
    await tap('ospeli_walks_start', { title: 'Clinic visit', guidanceSeen: true });
    for (const [n, r] of [['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse']]) { await step(60, 120); await tap('ospeli_walks_step_name', { name: n, role: r }); }
    return (await tap('ospeli_walks_finish')).mapId;
  };
  const walks = async () => ((await core.getMeta('process-maps', null))?.maps || []).reduce((k, m) => k + (m.walks?.length || 0), 0);
  return { core, walk, walks };
}

test('control: in practice, the weekly file refuses to add', async () => {
  const A = await phone('2026-12-01T09:00:00.000Z');
  await A.walk();
  const text = JSON.stringify((await walkFileFrom(A.core, human)).file);
  const B = await phone('2026-12-02T08:00:00.000Z');
  await B.core.startPractice();
  const r = await addWeekFile(B.core, text, human);
  assert.equal(r.ok, false);
  assert.match(r.words, /Practice is on/);
});

test('in practice, adding a walks file is refused (not added to practice and lost when it ends)', async () => {
  const A = await phone('2026-12-01T09:00:00.000Z');
  await A.walk();
  const text = JSON.stringify((await walkFileFrom(A.core, human)).file);
  const B = await phone('2026-12-02T08:00:00.000Z');
  await B.core.startPractice();
  const r = await addWalkFile(B.core, text, human);
  await B.core.endPractice();
  const kept = await B.walks();
  assert.ok(r.ok === false || kept === 1, `in practice the add said "${r.words}" (ok ${r.ok}); after practice ended this phone holds ${kept} walks`);
});

test('in practice, saving a walks file is refused (practice walks never leave the phone as real)', async () => {
  const B = await phone('2026-12-02T08:00:00.000Z');
  await B.core.startPractice();
  await B.walk();
  let file = null;
  try { file = (await walkFileFrom(B.core, human)).file; } catch { /* refused: what is wanted */ }
  const walks = file ? file.maps.reduce((k, m) => k + m.walks.length, 0) : 0;
  assert.equal(walks, 0, `a walks file saved in practice carries ${walks} practice walk(s)`);
});
