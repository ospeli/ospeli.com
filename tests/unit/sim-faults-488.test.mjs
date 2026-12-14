// #488 fix item 8: week 4 brings a desk phone clock an hour fast for a day, a phone that dies at
// 10:00 one day, and a weekly file that never comes. "What was tapped" honours the dead phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planFor, runWeek, weekWords, SITES } from '../../tools/sim-clinic/clinic.mjs';
import { dayStream, seedFor, tapTimes, tappedOf, cutAt } from '../../tools/sim-clinic/stream.mjs';

test('cutAt: nothing after the stop is on the phone; a row arrived but not called in stays open', () => {
  const s = dayStream(seedFor(1, 4, 3, 1));
  const taps = tapTimes(s, null, 1);
  const cut = cutAt(s, taps, 10 * 60);
  assert.equal(cutAt(s, taps, Infinity), s);
  for (let i = 0; i < s.length; i += 1) {
    const p = s[i]; const c = cut[i];
    if (p.arrive != null && p.arrive >= 600) assert.equal(c.outcome, 'untapped', `P${p.n}`);
    if (p.outcome === 'seen' && p.arrive < 600 && p.called >= 600) assert.equal(c.outcome, 'open', `P${p.n}`);
    if (p.outcome === 'seen' && p.called < 600) assert.equal(c.outcome, 'seen', `P${p.n}`);
    if (p.outcome === 'no-show') assert.equal(c.outcome, 'untapped', 'the 12:30 no-show taps are lost');
  }
  assert.ok(tappedOf(cut, taps).seen < tappedOf(s, taps).seen);
});

test('week 4 plans the three faults', () => {
  const p = planFor(4);
  assert.deepEqual(p.clockOut, { site: 1, day: 1, minutes: 60 });
  assert.deepEqual(p.dies, { site: 1, day: 3, at: 600 });
  assert.deepEqual(p.missingFile, { site: 2 });
  for (const w of [0, 1, 2, 3]) { const q = planFor(w); assert.equal(q.clockOut, undefined); assert.equal(q.dies, undefined); assert.equal(q.missingFile, undefined); }
});

test('week 4: the lead\'s phone equals the main site\'s taps, the missing file is the gap, and the file says each fault', { timeout: 180000 }, async () => {
  const r = await runWeek({ seed: 1, week: 4, plan: planFor(4) });
  const main = r.days.filter((d) => d.site === SITES[0].name);
  const sum = (k) => main.reduce((a, d) => a + d.tapped[k], 0);
  assert.equal(r.app.seen, sum('seen'), 'the phone has the main site only, as tapped (the dead phone included)');
  assert.equal(r.app.openAtClose, sum('openAtClose'));
  assert.ok(r.app.seen < r.tapped.seen && r.tapped.seen < r.happened.seen);
  const thu = main.find((d) => d.day === 'Thu');
  assert.ok(thu.tapped.seen < thu.happened.seen - 3, 'the phone that died lost the rest of Thursday');
  assert.deepEqual(r.stuck, [], 'a fast clock refused no tap');
  const w = weekWords(r);
  assert.match(w, /clock was 60 min fast all day/);
  assert.match(w, /died at 10:00/);
  assert.match(w, /weekly file never came/);
});
