// One rounding rule and one tie rule for a walk's figures (ospeli/ospeli#329, pilot pack P6). Every
// screen that shows a walk figure (the walk itself, the Result's headline, bar chart, step table and
// Copy as text, Edit map, the guide, Now) says it through these functions, so one step never reads
// "2 min 31 s" in one place and "3 min" in another, and a tie never names different steps.
//
// ROUNDING (local rule, an example setting and not a standard; it extends #228's rule for a wait):
//   a time on one walk: one step's time (the wait before it, its hands-on time, a part of a wait)
//   and the walk's totals (start to finish, waiting in all, hands-on), and the lowest to highest of
//   those across walks: under 10 minutes, minutes and seconds: "45 s", "1 min 37 s", "9 min 59 s";
//   from 10 minutes, whole minutes: "27 min", "1 h 2 min". One rule for the wait and the start to
//   finish beside it, so they reconcile on one line (#430, design audit 10 Dec 2026: "at least 1 min
//   waiting" beside "3 min start to finish" for a walk that waited 1 min 37 s).
//   floor: round down, for a time that is the least it can have been ("at least").
//   minWords (whole minutes) stays for medians and times across visits outside a walk's result.
//
// TIE (local rule): when two or more steps tie for the longest wait, every tied step is named, in
//   walk order (core/walk.js longestWaits keeps that order), joined by "and". When each is a plain
//   wait before a step with the same time, the time is said once: "3 min 20 s before “A” and “B”";
//   otherwise each is said in full.
// Pure functions, no imports.

export const SECONDS_UNDER = 600;

// The rounding rule above in a reader's words, said once in "How to read this" and Copy as text
// (ospeli/ospeli#391: they said "whole minutes" beside figures like "2 min 31 s").
export const ROUNDING_WORDS = 'A time on one walk (a step\'s wait or hands-on, or the walk\'s start to finish, waiting and hands-on), and the range of those times across walks, is in minutes and seconds under 10 minutes and rounded to the minute from 10 minutes. Local rule, not a standard.';

// Whole minutes: "under 1 min", "27 min", "1 h 49 min", "2 h".
export function minWords(sec, { floor = false } = {}) {
  sec = Math.max(0, +sec || 0);
  if (sec < 60) return 'under 1 min';
  const m = floor ? Math.floor(sec / 60) : Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60); const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

// A time on one walk (a step's time or the walk's total), by the one rounding rule above.
export function stepTime(sec, { floor = false } = {}) {
  sec = Math.max(0, +sec || 0);
  if (sec >= SECONDS_UNDER) return minWords(sec, { floor });
  const s = floor ? Math.floor(sec) : Math.round(sec);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60); const r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

// The tied longest waits in words, by the one tie rule above. parts: one per tied step, in walk
// order: { time, place ("before “Scan”" or "after “X”"), rest (anything said after it), plain }.
export function tiedWords(parts) {
  const short = parts.length > 1 && parts.every((p) => p.plain !== false && !p.rest && p.time === parts[0].time && /^before “/.test(p.place));
  if (short) return `${parts[0].time} before ${parts.map((p) => p.place.slice('before '.length)).join(' and ')}`;
  return parts.map((p) => `${p.time} ${p.place}${p.rest || ''}`).join(' and ');
}

// PERCENT (ospeli/ospeli#192): a share shown as a whole percent stays true at both ends. Plain rounding
// says "100%" for 249 of 250 and "0%" for 1 of 400; here some missing is at most 99, and some there is
// at least 1 (shareShort in modules/result-words.js and the stores fill rate keep to the same idea).
// value: the unrounded percent, 0 to 100, or null.
export function roundPercent(value) {
  if (value == null) return null;
  const r = Math.round(value);
  return r >= 100 && value < 100 ? 99 : r <= 0 && value > 0 ? 1 : r;
}
// n of d as that percent; null when there is nothing to divide by.
export const percentOf = (n, d) => (d ? roundPercent((100 * n) / d) : null);

// A clock reading for a running walk: "m:ss", or "h:mm:ss" from an hour (the walk screen and the walk
// ribbon; core/walk.js re-exports it).
export function fmtClock(sec) {
  sec = Math.max(0, Math.floor(+sec || 0));
  const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const s = sec % 60;
  const two = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

// A step's name on a button that adds its own "starts", "done" or "carries on" (site faults, 28 Dec):
// a step named for its end ("Test or scan done") read "Test or scan done starts". The button drops a
// trailing "done" from the name; the step keeps its name everywhere else. Here, not in core/walk.js,
// so the walk ribbon reads it before the walk's own code is loaded (as fmtClock).
export const stepOnButton = (name) => String(name).replace(/\s+done$/i, '');
