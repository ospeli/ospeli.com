// #488 item 6: leavers found at call-in. The desk taps Left before being seen only when it next calls a
// name after the patient left, or at the 12:30 close. The count of leavers stays right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWeek, weekWords } from '../../tools/sim-clinic/clinic.mjs';
import { dayStream, seedFor, leftTimes, leaversOf, cutAt, tapTimes, TAP_MODELS, CLOSE, BUSY } from '../../tools/sim-clinic/stream.mjs';

test('leftTimes: on time by default; found at the next call-in or the close, never before leaving', () => {
  assert.ok(TAP_MODELS['leavers-at-call-in']);
  let found = 0; let atClose = 0;
  for (let d = 0; d < 20; d += 1) {
    const s = dayStream(seedFor(3, 1, d % 5, 1 + (d % 2)), BUSY);
    const calls = s.filter((p) => p.called != null).map((p) => p.called);
    const plain = leftTimes(s, null); const model = leftTimes(s, 'leavers-at-call-in');
    for (const p of s.filter((x) => x.outcome === 'left')) {
      assert.equal(plain.get(p.n), p.left);
      const t = model.get(p.n);
      assert.ok(t >= p.left, `P${p.n} found before leaving`);
      if (t === CLOSE) { atClose += 1; assert.ok(!calls.some((c) => c >= p.left && c < CLOSE)); } else { found += 1; assert.ok(calls.includes(t)); }
    }
    const lv = leaversOf(s, model);
    assert.equal(lv.left, s.filter((x) => x.outcome === 'left').length);
  }
  assert.ok(found > 0, 'some leavers found at a call-in');
  void atClose;
});

test('cutAt: a leaver found after the phone died stays open', () => {
  const s = dayStream(seedFor(3, 1, 0, 1), BUSY);
  const l = s.find((p) => p.outcome === 'left');
  assert.ok(l, 'the busy morning has a leaver');
  const leftAt = new Map([[l.n, l.left + 30]]);
  const cut = cutAt(s, tapTimes(s, null), l.left + 1, leftAt);
  assert.equal(cut.find((p) => p.n === l.n).outcome, 'open');
});

test('a week with leavers found at call-in: the phone equals the taps and the file says it', { timeout: 180000 }, async () => {
  const r = await runWeek({ seed: 3, week: 1, plan: { busy: true, tapModel: 'leavers-at-call-in' } });
  assert.deepEqual(r.stuck, [], 'every Left tap was taken, however late');
  assert.equal(r.app.left, r.tapped.left);
  assert.equal(r.app.left, r.happened.left);
  assert.equal(r.app.seen, r.tapped.seen);
  assert.ok(r.leavers.left > 0);
  assert.ok(r.leavers.onListMedianMin > 0);
  assert.match(weekWords(r), /found gone only at the 12:30 close/);
});
