// One rounding rule and one tie rule for a walk's figures (ospeli/ospeli#329, pilot pack P6). Every
// screen that shows a walk figure (the walk itself, the Result's headline, bar chart, step table and
// Copy as text, Edit map, the guide, Now) says it through these functions, so one step never reads
// "2 min 31 s" in one place and "3 min" in another, and a tie never names different steps.
//
// ROUNDING (local rule, an example setting and not a standard; it keeps #228's rule for a wait):
//   one step's time on one walk (the wait before it, its hands-on time, a part of a wait):
//     under 5 minutes, minutes and seconds: "45 s", "2 min 31 s", "4 min";
//     from 5 minutes, whole minutes: "27 min", "1 h 2 min".
//   A walk's totals (start to finish, waiting in all) and times across walks stay in whole minutes,
//   or seconds under a minute (minWords; #189, #218).
//   floor: round down, for a time that is the least it can have been ("at least").
//
// TIE (local rule): when two or more steps tie for the longest wait, every tied step is named, in
//   walk order (core/walk.js longestWaits keeps that order), joined by "and". When each is a plain
//   wait before a step with the same time, the time is said once: "3 min 20 s before “A” and “B”";
//   otherwise each is said in full.
// Pure functions, no imports.

export const SECONDS_UNDER = 300;

// The rounding rule above in a reader's words, said once in "How to read this" and Copy as text
// (ospeli/ospeli#391: they said "whole minutes" beside figures like "2 min 31 s").
export const ROUNDING_WORDS = 'One step\'s time on one walk (its wait, its hands-on) is in minutes and seconds under 5 minutes and rounded to the minute from 5 minutes. Totals and times across walks are rounded to the minute, or in seconds under a minute. Local rule, not a standard.';

// Whole minutes: "under 1 min", "27 min", "1 h 49 min", "2 h".
export function minWords(sec, { floor = false } = {}) {
  sec = Math.max(0, +sec || 0);
  if (sec < 60) return 'under 1 min';
  const m = floor ? Math.floor(sec / 60) : Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60); const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

// One step's time on one walk, by the one rounding rule above.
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
