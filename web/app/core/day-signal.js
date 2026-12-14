// #446 point 4 (#411): the before-and-after of the pilot is every visit, read per clinic day. One value
// per clinic day (the median wait to be seen that day), in date order, across a change. Words only with
// 10 or more clinic days on each side. The rules scale with the number of days (Anhøj and Olesen 2014):
//  - a run: more days in a row on one side of the middle line than round(log2(n) + 3);
//  - crossings: fewer crossings of the middle line than the lower 5% of Binomial(n - 1, 1/2).
// The middle line is the median of all the days; days exactly on it are left out of both rules.
// Verdicts: 'signal' · 'no-signal' · 'too-few'. A signal is worth a closer look, never proof.
export const MIN_DAYS_A_SIDE = 10;

function median(xs) {
  const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
// The smallest c with P(X <= c) >= 0.05 for X ~ Binomial(trials, 1/2): fewer crossings than c is a signal.
export function crossingsMin(trials) {
  if (trials < 1) return 0;
  let p = 2 ** -trials; let cdf = p;
  for (let c = 0; c <= trials; c++) {
    if (cdf >= 0.05) return c;
    p = (p * (trials - c)) / (c + 1); cdf += p;
  }
  return trials;
}
export const runLimit = (n) => Math.round(Math.log2(n) + 3);

// values: numbers (days with no wait are left out by the caller), split: how many of them are before.
export function daySignal(values, split) {
  const before = split; const after = values.length - split;
  const base = { n: values.length, before, after };
  if (before < MIN_DAYS_A_SIDE || after < MIN_DAYS_A_SIDE) return { verdict: 'too-few', ...base };
  const mid = median(values);
  const sides = values.map((v) => (v > mid ? 1 : v < mid ? -1 : 0)).filter((x) => x !== 0);
  let longest = 0; let side = 0; let run = 0; let crossings = 0;
  for (let i = 0; i < sides.length; i++) {
    if (i && sides[i] !== sides[i - 1]) { crossings++; run = 0; }
    run++;
    if (run >= longest) { longest = run; side = sides[i]; } // a tie goes to the later run (after the change)
  }
  const n = sides.length;
  const limit = runLimit(n); const fewest = crossingsMin(n - 1);
  const signal = longest > limit || crossings < fewest;
  return { verdict: signal ? 'signal' : 'no-signal', ...base, middle: mid, longestRun: longest, runSide: side < 0 ? 'below' : 'above', runLimit: limit, crossings, crossingsMin: fewest };
}

export function daySignalWords(s) {
  if (!s || s.verdict === 'too-few') return null;
  if (s.verdict === 'no-signal') return `no signal over ${s.n} clinic days`;
  return s.longestRun > s.runLimit
    ? `a signal worth a closer look: ${s.longestRun} clinic days in a row ${s.runSide} the middle line`
    : `a signal worth a closer look: the days crossed the middle line only ${s.crossings} times in ${s.n}`;
}
