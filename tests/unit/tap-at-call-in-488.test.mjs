// #488 item 2, a second tap model: Arrived tapped only at call-in for one patient in five who is seen.
// Their tapped wait is 0, so the phone's middle wait falls below what happened. Synthetic data only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayStream, tapTimes, happenedOf, tappedOf, seedFor, BUSY, TAP_MODELS } from '../../tools/sim-clinic/stream.mjs';

test('sim #488: the at-call-in model taps some Arrived at the call-in, never a no-show or leaver, and opens a gap in the wait', () => {
  assert.ok(TAP_MODELS['at-call-in']);
  const all = []; const taps = new Map();
  for (let d = 0; d < 5; d += 1) {
    const s = dayStream(seedFor(1, 1, d, 1), BUSY);
    const t = tapTimes(s, 'at-call-in', 11 + d);
    for (const p of s) { const k = `${d}-${p.n}`; all.push({ ...p, n: k }); if (t.has(p.n)) taps.set(k, t.get(p.n)); }
  }
  const atCall = all.filter((p) => p.called != null && taps.get(p.n) === p.called && p.called > p.arrive);
  const seen = all.filter((p) => p.called != null).length;
  assert.ok(atCall.length > 0 && atCall.length < seen / 2, `${atCall.length} of ${seen}`);
  for (const p of all.filter((x) => x.called == null && x.arrive != null)) assert.equal(taps.get(p.n), p.arrive);
  assert.ok(tappedOf(all, taps).medianWaitMin < happenedOf(all).medianWaitMin);
  assert.throws(() => tapTimes(all, 'no-such-model'));
});
