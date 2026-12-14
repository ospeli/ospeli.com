// ospeli/ospeli#446 point 4 (#411): the every-visit before-and-after, read per clinic day, with rules
// that scale with the number of days. done_when: 10 clinic days before and 10 after from one spread
// read "signal" in fewer than 8% of 1,000 runs (fixed seed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daySignal, daySignalWords, crossingsMin, runLimit } from '../../web/app/core/day-signal.js';

const rng = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const rate = (b, a, shift, seed) => {
  const r = rng(seed); let s = 0;
  for (let i = 0; i < 1000; i++) {
    const v = Array.from({ length: b + a }, (_, k) => (k < b ? 0 : -shift) + 600 + 900 * r());
    if (daySignal(v, b).verdict === 'signal') s++;
  }
  return s / 1000;
};

test('nothing changed: "signal" in fewer than 8% of 1,000 runs at 10 and 10, 10 and 20, 20 and 20 days', () => {
  for (const [b, a] of [[10, 10], [10, 20], [20, 20]]) assert.ok(rate(b, a, 0, 11) < 0.08, `${b} and ${a}: ${rate(b, a, 0, 11)}`);
});

test('a large cut in every day\'s wait is seen more often than not at 20 and 20 days', () => {
  assert.ok(rate(20, 20, 540, 5) > 0.5);
});

test('under 10 clinic days on a side: too few, and no words', () => {
  const s = daySignal(Array.from({ length: 19 }, (_, i) => i), 9);
  assert.equal(s.verdict, 'too-few'); assert.equal(daySignalWords(s), null);
});

test('a run below the middle line after the change reads as a signal, never "real change"', () => {
  const v = [...Array.from({ length: 10 }, (_, i) => 1500 + (i % 3) * 60), ...Array.from({ length: 10 }, (_, i) => 900 + (i % 3) * 60)];
  const s = daySignal(v, 10);
  assert.equal(s.verdict, 'signal'); assert.equal(s.runSide, 'below');
  const w = daySignalWords(s);
  assert.match(w, /10 clinic days in a row below the middle line/);
  assert.doesNotMatch(w, /real change|it worked/i);
});

test('the scaled limits: run limit round(log2(n) + 3), crossings from Binomial(n - 1, 1/2)', () => {
  assert.equal(runLimit(20), 7); assert.equal(runLimit(40), 8);
  assert.equal(crossingsMin(19), 6); assert.equal(crossingsMin(39), 14); // Anhøj's table: 20 points, 6; 40 points, 14
});
