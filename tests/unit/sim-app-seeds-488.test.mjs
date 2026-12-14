// #488 fix item 4, the smaller set through the app: run.mjs --seeds writes one folder per seed and a
// summary with one line per seed and week, naming any measure where the lead's phone differs from the taps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { seedsSummary } from '../../tools/sim-clinic/clinic.mjs';

const m = (o = {}) => ({ seen: 10, missed: 1, left: 0, openAtClose: 1, medianWaitMin: 6, ...o });
const r = (seed, week, app = {}, extra = {}) => ({ seed, week, busy: false, tapModel: null, happened: m({ seen: 11 }), tapped: m(), app: m(app), gap: { seen: (app.seen ?? 10) - 11 }, stuck: [], ...extra });

test('the summary names the measures where the phone differs, and counts the weeks that match', () => {
  const w = seedsSummary([r(1, 0), r(1, 4, { seen: 4, openAtClose: 0 }), r(2, 1, {}, { busy: true, tapModel: 'late-in-rush', stuck: ['x'] })]);
  assert.match(w, /\| 1 \| 0 \| quiet, taps on time \| yes \|/);
  assert.match(w, /\| 1 \| 4 \| quiet, taps on time \| \*\*no\*\*: seen, open at close \|/);
  assert.match(w, /\| 2 \| 1 \| busy, late-in-rush \| yes \| 6 \/ 6 \| -1 \| 1 \|/);
  assert.match(w, /2 of 3 weeks: the lead's phone shows exactly what was tapped\./);
  assert.match(w, /2 seeds/);
  assert.match(w, /no figure here is to be quoted/);
  assert.doesNotMatch(w, /truth/i);
});

test('run.mjs refuses a seed range backwards or wider than 50', () => {
  for (const seeds of ['3-1', '1-51', 'x']) {
    const p = spawnSync(process.execPath, ['tools/sim-clinic/run.mjs', '--seeds', seeds, '--weeks', '0', '--out', '/tmp/never'], { encoding: 'utf8' });
    assert.equal(p.status, 2, seeds);
    assert.match(p.stderr, /--seeds <n-m, at most 50>/);
  }
});
