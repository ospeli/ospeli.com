// The dated walk chart (pilot pack P5, ospeli/ospeli#328): each walk's start-to-finish total by
// date, the change a person marked ("we changed something here", ospeli_maps_change_set), and the
// plain run-chart rules that say whether the walks after it moved. Pure functions: nothing here
// reads the page or changes a number; times are said with result-words.js, never rounded here.
//
// The rules (standard run-chart rules, said in plain words on the page):
//   middle line: the median of the walks before the mark;
//   shift: 6 or more walks in a row after the mark all above it or all below it (a walk on the
//     line neither breaks the run nor counts towards it);
//   trend: 5 or more walks in a row after the mark all going up or all going down (a walk the
//     same as the one before neither breaks nor counts);
//   baseline: at least 6 walks before the mark, so the middle line is not one or two walks' times
//     (ospeli/ospeli#367); with fewer, the rules are not read and the words say how many are needed;
//   anything less: "Not a real change yet".
// Time of day (ospeli/ospeli#390): each walk's time of day is core/walk.js timeOfDayAt (the walk
// aim's rule). When no time of day is shared by the walks before the mark and the walks after it,
// the words add that before and after were walked at different times of day; a mixed spread is not flagged.
import { minWords } from './result-words.js';
import { timeOfDayAt, timeOfDayPhrase, listWords, TIMES_OF_DAY } from '../core/walk.js';

export const SHIFT_RUN = 6;
export const TREND_RUN = 5;
export const BEFORE_MIN = 6;

const msOf = (at) => (typeof at === 'number' ? at : Date.parse(at));

export function median(vals) {
  if (!vals.length) return null;
  const v = [...vals].sort((a, b) => a - b); const k = Math.floor(v.length / 2);
  return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2;
}

// The longest run of after-walks on one side of the line. idx: positions in the chart's points.
function longestShift(points, idx, mid) {
  let best = { run: [], dir: null }; let run = []; let side = 0;
  for (const i of idx) {
    const s = Math.sign(points[i].sec - mid);
    // A walk on the line is skipped: it is not part of the run it sits in, and does not end it.
    if (!s) continue;
    if (s !== side) { run = []; side = s; }
    run.push(i);
    if (run.length > best.run.length) best = { run: [...run], dir: s > 0 ? 'up' : 'down' };
  }
  return { ...best, size: best.run.length };
}

// The longest run of after-walks all going one way.
function longestTrend(points, idx) {
  let best = { run: [], dir: null, size: 0 }; let run = []; let dir = 0; let size = 0;
  for (const i of idx) {
    if (!run.length) { run = [i]; size = 1; dir = 0; continue; }
    const d = Math.sign(points[i].sec - points[run[run.length - 1]].sec);
    if (!d) { run.push(i); continue; }
    if (dir && d !== dir) {
      // A new run starts at the last walk of the old one (the turn), and the walks the same as it.
      let k = run.length - 1; while (k > 0 && points[run[k - 1]].sec === points[run[k]].sec) k -= 1;
      run = run.slice(k); size = 1;
    }
    dir = d; run.push(i); size += 1;
    if (size > best.size) best = { run: [...run], dir: d > 0 ? 'up' : 'down', size };
  }
  return best;
}

// points: [{ at (ISO or ms), sec, ...anything }]; markerAt: the time of the mark (a walk at it or
// later is after it), or null when no change is marked.
// Returns { points (date order, each with side), median, before, after, verdict, dir, run }:
// verdict 'shift' | 'trend' | 'none' (6 or more after, no rule met) | 'not-yet' (too few after) |
// 'few-before' (fewer than BEFORE_MIN walks before the mark) | 'no-mark' | 'no-before'; run: the positions of the walks that met the rule.
export function runChart(points, markerAt = null) {
  const mark = markerAt == null ? null : msOf(markerAt);
  const pts = points.map((p) => ({ ...p, ms: msOf(p.at), timeOfDay: timeOfDayAt(p.at) })).sort((a, b) => a.ms - b.ms)
    .map((p) => ({ ...p, side: mark == null || p.ms < mark ? 'before' : 'after' }));
  const before = pts.filter((p) => p.side === 'before');
  const idx = pts.map((p, i) => (p.side === 'after' ? i : -1)).filter((i) => i >= 0);
  const times = (side) => TIMES_OF_DAY.filter((x) => pts.some((p) => p.side === side && p.timeOfDay === x));
  const timesBefore = times('before'); const timesAfter = times('after');
  const timesDiffer = mark != null && timesBefore.length > 0 && timesAfter.length > 0 && !timesBefore.some((x) => timesAfter.includes(x));
  const out = { points: pts, median: median((before.length ? before : pts).map((p) => p.sec)), before: before.length, after: idx.length, verdict: null, dir: null, run: [],
    timesBefore, timesAfter, timesDiffer };
  if (mark == null) return { ...out, verdict: 'no-mark' };
  if (!before.length) return { ...out, verdict: 'no-before' };
  if (before.length < BEFORE_MIN) return { ...out, verdict: 'few-before' };
  const shift = longestShift(pts, idx, out.median);
  if (shift.size >= SHIFT_RUN) return { ...out, verdict: 'shift', dir: shift.dir, run: shift.run };
  const trend = longestTrend(pts, idx);
  if (trend.size >= TREND_RUN) return { ...out, verdict: 'trend', dir: trend.dir, run: trend.run };
  const off = idx.filter((i) => pts[i].sec !== out.median).length;
  return { ...out, verdict: off >= SHIFT_RUN ? 'none' : 'not-yet' };
}

const walksN = (n) => `${n} ${n === 1 ? 'walk' : 'walks'}`;
export const RULE_WORDS = `A real change needs ${SHIFT_RUN} in a row on one side of the middle line, or ${TREND_RUN} in a row going the same way.`;
// The middle line, said once: "the middle line (31 min, the median of the 4 walks before the mark)".
export const middleWords = (c) => `the middle line (${minWords(c.median)}, the median of the ${walksN(c.before)} ${c.verdict === 'no-mark' ? 'so far' : 'before the mark'})`;

// The time-of-day line, or '' when before and after share a time of day (or one side has no walk).
export const timeOfDayWords = (c) => (!c.timesDiffer ? '' : `Before and after were walked at different times of day: the walks before the mark ${listWords(c.timesBefore.map(timeOfDayPhrase))}, the walks after it ${listWords(c.timesAfter.map(timeOfDayPhrase))}. The difference may be the time of day.`);

// The verdict in plain words. Ospeli says what the rule shows; a person decides what it means.
export function runWords(c) {
  const t = timeOfDayWords(c);
  return t ? `${verdictWords(c)} ${t}` : verdictWords(c);
}
function verdictWords(c) {
  if (c.verdict === 'no-mark') return `No change marked. Mark a change when you change the way this works; the walks after it are then read against ${middleWords(c)}.`;
  if (c.verdict === 'no-before') return 'There is no walk before the mark, so there is no middle line to read the later walks against.';
  if (c.verdict === 'few-before') return `Not a real change yet: only ${walksN(c.before)} before the mark. The middle line needs at least ${walksN(BEFORE_MIN)} before the mark to be steady enough to read the later walks against.`;
  if (c.verdict === 'shift') return `A real change: the ${walksN(c.run.length)} after the mark all took ${c.dir === 'down' ? 'less' : 'more'} time than ${middleWords(c)}.`;
  if (c.verdict === 'trend') return `A real change: the ${walksN(c.run.length)} after the mark took ${c.dir === 'up' ? 'longer' : 'less time'} each time.`;
  if (c.verdict === 'none') return `Not a real change yet: the ${walksN(c.after)} after the mark are on both sides of ${middleWords(c)}. ${RULE_WORDS}`;
  return `Not a real change yet: ${c.after ? walksN(c.after) : 'no walk yet'} after the mark. ${RULE_WORDS}`;
}
