// #488 (SIM-1 layer 1 cannot fail): each results file keeps two columns, what happened (the stream:
// every patient seen, forgotten or not, and their real wait) and what was tapped; week 1 runs a busy
// clinic with the desk tapping Arrived late in the rush, and the file reports the gap between the
// lead's phone and what happened. Red if the tap model is on and the reported gap is 0.
// Synthetic data only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dayStream, happenedOf, tappedOf, tapTimes, seedFor, BUSY } from '../../tools/sim-clinic/stream.mjs';
import { runWeek, weekWords, planFor } from '../../tools/sim-clinic/clinic.mjs';

test('sim #488: a forgotten row counts as seen in what happened, not in what was tapped; on-time taps keep the waits', () => {
  const all = [];
  for (let d = 0; d < 5; d += 1) all.push(...dayStream(seedFor(1, 1, d, 1)).map((p) => ({ ...p, n: `${d}-${p.n}` })));
  const h = happenedOf(all); const t = tappedOf(all, tapTimes(all, null));
  const open = all.filter((p) => p.outcome === 'open').length;
  assert.ok(open > 0, 'the week has a forgotten row');
  assert.equal(h.seen, t.seen + open);
  assert.equal(t.medianWaitMin, (() => { const w = all.filter((p) => p.outcome === 'seen').map((p) => p.called - p.arrive).sort((a, b) => a - b); return w.length % 2 ? w[(w.length - 1) / 2] : (w[w.length / 2 - 1] + w[w.length / 2]) / 2; })());
});

test('sim #488: the late-in-rush tap model moves Arrived taps later, never past the call-in, and only in the rush', () => {
  const s = dayStream(seedFor(1, 1, 0, 1), BUSY);
  const taps = tapTimes(s, 'late-in-rush', 7);
  let moved = 0;
  for (const p of s) {
    if (p.arrive == null) continue;
    const a = taps.get(p.n);
    assert.ok(a >= p.arrive);
    if (p.called != null) assert.ok(a <= p.called, `P${p.n} tapped after the call-in`);
    if (p.left != null) assert.ok(a <= p.left);
    if (p.arrive >= 9 * 60 + 30) assert.equal(a, p.arrive, 'after the rush the tap is on time');
    if (a > p.arrive) moved += 1;
  }
  assert.ok(moved > 0);
});

test('sim #488: week 1 is a busy clinic with late Arrived taps, and its file reports the gap from what happened', { timeout: 120000 }, async () => {
  const plan = planFor(1);
  assert.equal(plan.tapModel, 'late-in-rush');
  assert.ok(plan.busy);
  const r = await runWeek({ seed: 1, week: 1, plan });
  for (const k of ['seen', 'missed', 'left', 'openAtClose', 'medianWaitMin']) assert.equal(r.app[k], r.tapped[k], `the phone shows what was tapped: ${k}`);
  assert.ok(r.happened.medianWaitMin > r.app.medianWaitMin, 'late taps hide part of the wait');
  assert.notEqual(r.gap.medianWaitMin, 0, 'the tap model is on, so the gap cannot be 0');
  assert.equal(r.gap.medianWaitMin, r.app.medianWaitMin - r.happened.medianWaitMin);
  const words = weekWords(r);
  assert.match(words, /What happened/);
  assert.match(words, /What was tapped/);
  assert.match(words, /Arrived late in the rush/);
  assert.doesNotMatch(words, /truth/i);
});

test('sim #488: "matches the truth" is said nowhere in the tool', async () => {
  const dir = new URL('../../tools/sim-clinic/', import.meta.url);
  for (const f of await readdir(dir)) assert.doesNotMatch(await readFile(new URL(f, dir), 'utf8'), /matches the truth/i, f);
});
