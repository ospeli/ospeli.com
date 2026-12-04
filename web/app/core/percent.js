// A share shown as a rounded percent, kept true at both ends (ospeli/ospeli#192).
// Plain rounding says "100%" for 249 of 250 and "0%" for 1 of 400. Here, while some are missing
// the figure is never 100, and while some are there it is never 0: it takes the nearest value that
// stays true (99 and 1 for whole percents, 99.9 and 0.1 with one decimal). The same rule as
// shareShort in modules/result-words.js and the stores fill rate.

// value: the percent (0 to 100), or null. numerator and denominator, when known, decide "all" and
// "none"; without them the unrounded value decides. decimals: 0 or 1. Returns a number or null.
export function roundPercent(value, numerator, denominator, decimals = 0) {
  if (value == null || !Number.isFinite(+value)) return null;
  const f = 10 ** decimals; const step = 1 / f;
  const r = Math.round(+value * f) / f;
  const known = numerator != null && denominator != null;
  const notAll = known ? numerator < denominator : +value < 100;
  const some = known ? numerator > 0 : +value > 0;
  if (r >= 100 && notAll) return Math.round((100 - step) * f) / f;
  if (r <= 0 && some) return step;
  return r;
}

// numerator of denominator as a rounded percent; null when the denominator is 0 or missing.
export const percentOf = (numerator, denominator, decimals = 0) =>
  (denominator ? roundPercent((100 * numerator) / denominator, numerator, denominator, decimals) : null);
