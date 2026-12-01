// Audit 30 Nov: once a person marks "we changed how this works after walk 1", the Result tab's
// answer never mixes the sides (process.js -> changeHeadline). Now's "From your walks" line
// (home.js latestWalk) ignores the mark and names a longest wait across before and after walks
// together. Synthetic taps and step names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { latestWalk } from '../../web/app/modules/home.js';
import { changeHeadline } from '../../web/app/modules/result-data.js';
import { stepsInSeconds } from '../../web/app/core/walk.js';

const NAMES = [['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor']];

test('Now with a change marked says the after side, as the Result tab does', async () => {
  let t = Date.parse('2026-11-16T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, { type: 'human', role: 'ops-manager' });
  const step = async (wait, work) => { tick(wait); await tap('ospeli_walks_step_start'); tick(work); return tap('ospeli_walks_step_done'); };
  await tap('ospeli_walks_start', { title: 'Morning clinic visit', guidanceSeen: true });
  const w1 = [[120, 180], [300, 240], [1500, 540]]; // before the change: 25 min before the doctor
  for (let i = 0; i < 3; i++) { await step(...w1[i]); await tap('ospeli_walks_step_name', { name: NAMES[i][0], role: NAMES[i][1] }); }
  const { mapId } = await tap('ospeli_walks_finish');
  t = Date.parse('2026-11-18T14:00:00.000Z');
  await tap('ospeli_walks_start', { mapId, guidanceSeen: true });
  for (const [wait, work] of [[60, 240], [600, 300], [300, 480]]) await step(wait, work); // after: 10 min before the nurse
  await tap('ospeli_walks_finish');
  const m0 = await tap('ospeli_maps_get', { mapId });
  await tap('ospeli_maps_change_set', { mapId, afterWalk: 1, expectedRevision: m0.revision });
  const m = await tap('ospeli_maps_get', { mapId });
  assert.equal(m.changeAfterWalk, 1, 'setup: the change is marked');
  const records = m.walks || (await core.getMeta('process-maps', null)).maps.find((x) => x.id === mapId).walks;
  const split = changeHeadline({ list: m.today.steps, records, rg: m.range, afterWalk: 1 });
  assert.match(`${split.lead}${split.text}`, /^Longest wait after the change: 10 min before “Seen by a nurse”/, 'setup: the Result tab answer');
  const line = await latestWalk(tap);
  assert.match(line.text, /change/, `Now says "${line.text}"; Result says "${split.lead}${split.text}"`);
});

// ospeli/ospeli#212, crew: the exact words, and the cases the audit test leaves out.
async function mapOf(after, { mark = 1, pausedAfter = false } = {}) {
  let t = Date.parse('2026-11-16T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tick = (s) => { t += s * 1000; };
  const tap = (name, input = {}) => runCommand(core, name, input, { type: 'human', role: 'ops-manager' });
  const step = async (wait, work, pause = 0) => {
    tick(wait); if (pause) { await tap('ospeli_walks_pause'); tick(pause); await tap('ospeli_walks_resume'); }
    await tap('ospeli_walks_step_start'); tick(work); return tap('ospeli_walks_step_done');
  };
  await tap('ospeli_walks_start', { title: 'Morning clinic visit', guidanceSeen: true });
  for (const [i, w] of [[120, 180], [300, 240], [1500, 540]].entries()) { await step(...w); await tap('ospeli_walks_step_name', { name: NAMES[i][0], role: NAMES[i][1] }); }
  const { mapId } = await tap('ospeli_walks_finish');
  for (let k = 0; k < after.length; k++) {
    t = Date.parse(`2026-11-${18 + k}T14:00:00.000Z`);
    await tap('ospeli_walks_start', { mapId, guidanceSeen: true });
    for (const [j, w] of after[k].entries()) await step(w[0], w[1], pausedAfter && j === 1 ? 240 : 0);
    await tap('ospeli_walks_finish');
  }
  const m0 = await tap('ospeli_maps_get', { mapId });
  await tap('ospeli_maps_change_set', { mapId, afterWalk: mark, expectedRevision: m0.revision });
  const m = await tap('ospeli_maps_get', { mapId });
  const records = (await core.getMeta('process-maps', null)).maps.find((x) => x.id === mapId).walks;
  return { core, tap, m, records };
}
const AFTER = [[60, 240], [600, 300], [300, 480]];

test('#212: Now says the Result tab\'s own headline, word for word, and never walk 1\'s wait', async () => {
  for (const opts of [{}, { pausedAfter: true }]) {
    const { core, tap, m, records } = await mapOf([AFTER], opts);
    const split = changeHeadline({ list: m.today.steps, records, rg: m.range, afterWalk: 1 });
    const line = await latestWalk(tap, core);
    assert.equal(line.text, `${split.lead}${split.text}.`, JSON.stringify(opts));
    if (opts.pausedAfter) assert.match(line.text, /at least/, `setup: the after walk was paused during the wait: "${line.text}"`);
    assert.equal(line.sentence, `Morning clinic visit, 2 walks. ${split.lead}${split.text}.`);
    assert.doesNotMatch(line.text, /25 min|Seen by a doctor|moved/, `Now mixes the sides: "${line.text}"`);
  }
});

test('#212: two walks after the change: still the after side only, as the Result says it', async () => {
  const { core, tap, m, records } = await mapOf([AFTER, [[60, 200], [700, 300], [200, 400]]]);
  const split = changeHeadline({ list: m.today.steps, records, rg: m.range, afterWalk: 1 });
  const line = await latestWalk(tap, core);
  assert.equal(line.text, `${split.lead}${split.text}.`);
  assert.match(line.text, /^Longest wait after the change: /);
  assert.doesNotMatch(line.text, /25 min|Seen by a doctor/);
});

test('#212: a change marked after the last walk (no walk after it yet): one side only, never "after the change"', async () => {
  const { core, tap } = await mapOf([AFTER], { mark: 2 });
  const line = await latestWalk(tap, core);
  assert.doesNotMatch(line.text, /after the change/, `Now says "${line.text}"`);
  assert.match(line.text, /^Longest wait/, 'every walk is before the change, so the usual line is not mixed');
});

test('#212: without the walks\' records Now names no wait rather than mixing the sides', async () => {
  const { tap } = await mapOf([AFTER]);
  const line = await latestWalk(tap);
  assert.equal(line.text, 'A change was marked after walk 1. The map shows before and after.');
});
