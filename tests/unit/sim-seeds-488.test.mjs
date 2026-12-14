// #488 fix item 4: seeds 1 to 30 for the stream-only measures, quiet and busy, every tap model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sweep, sweepWords, morning, MODELS } from '../../tools/sim-clinic/seeds.mjs';
import { dayStream, seedFor } from '../../tools/sim-clinic/stream.mjs';

const rows = sweep({ from: 1, to: 30 });
const row = (clinic, model) => rows.find((r) => r.clinic === clinic && r.model === model);

test('30 seeds x 5 days x 2 sites, for both clinics and every tap model', () => {
  assert.equal(rows.length, 2 * MODELS.length);
  for (const r of rows) assert.equal(r.mornings, 300);
});

test('taps on time and nothing forgotten: what was tapped is what happened, every morning', () => {
  for (const clinic of [{}, { seeMinutes: [12, 24] }]) {
    for (let seed = 1; seed <= 30; seed += 1) {
      const s = seedFor(seed, 0, 2, 1);
      const m = morning(dayStream(s, { ...clinic, forgetShare: 0 }), null, s);
      assert.equal(m.gap, 0, `seed ${seed}`);
      assert.equal(m.longTapped, m.longHappened, `seed ${seed}`);
    }
  }
});

test('a late-tap model on the busy clinic shows a gap, and hides some long waits', () => {
  for (const model of ['late-in-rush', 'at-call-in']) {
    const r = row('busy', model);
    assert.ok(r.medianGap < 0, `${model}: median gap ${r.medianGap}`);
    assert.ok(r.offBy2 > r.mornings / 3, `${model}: ${r.offBy2} mornings off by more than 2 min`);
    assert.ok(r.longTapped < r.longHappened, `${model}: long waits ${r.longTapped} of ${r.longHappened}`);
  }
});

test('the busy clinic is busy: its median wait is far above the quiet one', () => {
  assert.ok(row('busy', 'on time').happened >= 3 * row('quiet', 'on time').happened);
});

test('the words say what was tapped and what happened, never "truth", and warn against quoting', () => {
  const w = sweepWords(rows, 1, 30);
  assert.match(w, /what happened/i); assert.match(w, /what was tapped/i);
  assert.doesNotMatch(w, /truth/i);
  assert.match(w, /no figure here is to be quoted/);
});
