// The dated walk chart (pilot pack P5, ospeli/ospeli#328): each walk's start-to-finish total by
// date, the change a person marked ("we changed something here", ospeli_maps_change_set), and the
// plain run-chart rules that say whether the walks after it moved. Pure functions: nothing here
// reads the page or changes a number; times are said with result-words.js, never rounded here.
//
// The rule (ospeli/ospeli#446; decision record 2026-12-09-before-and-after-a-change, points 3 and 4).
// The fixed run-chart rules once used here ("6 in a row on one side of a frozen middle line", "5 in
// a row going the same way") said a change happened in 12 to 28% of charts where nothing changed,
// so they are gone, and the chart reads its walks with the same end count as the before-and-after
// table:
//   middle line: the median of the walks before the mark (drawn, never a verdict of its own);
//   too few: under SIDE_MIN walks on either side of the mark; the words say how many more each side needs;
//   end count: when one side holds the longest walk and the other the shortest, the walks of the
//     longer side above every walk of the shorter side plus the walks of the shorter side below
//     every walk of the longer side; END_COUNT or more is "a signal worth a closer look", with the
//     count said; anything less is "no clear difference". Never a verdict that a change was made real, never "it worked".
// Tested on made-up walks with nothing changed: 3 to 6% false signals from 5 and 5 to 40 and 40.
// Time of day (ospeli/ospeli#390): each walk's time of day is core/walk.js timeOfDayAt (the walk
// aim's rule). When no time of day is shared by the walks before the mark and the walks after it,
// the words add that before and after were walked at different times of day; a mixed spread is not flagged.
import { minWords } from './result-words.js';
import { timeOfDayAt, timeOfDayPhrase, listWords, TIMES_OF_DAY } from '../core/walk.js';

export const SIDE_MIN = 5;
export const END_COUNT = 7;
// Said beside every verdict, in the data as on the page (#446 point 6, #445 point 7).
export const CAUTION = 'It does not say the change worked: walks are a few visits, not every visit, and people decide what it means.';

const msOf = (at) => (typeof at === 'number' ? at : Date.parse(at));

export function median(vals) {
  if (!vals.length) return null;
  const v = [...vals].sort((a, b) => a - b); const k = Math.floor(v.length / 2);
  return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2;
}

// The end count of two sides of values. Returns { count, dir, outside } where dir is 'down' (the
// after side is the shorter one), 'up', or null (one side holds both the longest and the shortest,
// or they tie at an end: no count); outside: the positions in each side that were counted.
export function endCount(before, after) {
  const none = { count: 0, dir: null, outside: { before: [], after: [] } };
  if (!before.length || !after.length) return none;
  const [hiB, loB, hiA, loA] = [Math.max(...before), Math.min(...before), Math.max(...after), Math.min(...after)];
  const dir = hiB > hiA && loB > loA ? 'down' : hiA > hiB && loA > loB ? 'up' : null;
  if (!dir) return none;
  const [hi, lo] = dir === 'down' ? [before, after] : [after, before];
  const top = Math.max(...lo); const bottom = Math.min(...hi);
  const hiOut = hi.map((v, i) => (v > top ? i : -1)).filter((i) => i >= 0);
  const loOut = lo.map((v, i) => (v < bottom ? i : -1)).filter((i) => i >= 0);
  const outside = dir === 'down' ? { before: hiOut, after: loOut } : { before: loOut, after: hiOut };
  return { count: hiOut.length + loOut.length, dir, outside };
}

// points: [{ at (ISO or ms), sec, ...anything }]; markerAt: the time of the mark (a walk at it or
// later is after it), or null when no change is marked.
// Returns { points (date order, each with side), median, before, after, verdict, dir, count, run, caution }:
// verdict 'signal' (END_COUNT or more outside) | 'no-signal' | 'too-few' (under SIDE_MIN on a side) |
// 'no-mark' | 'no-before'; count: the end count; run: the positions of the walks counted, when a signal.
export function runChart(points, markerAt = null) {
  const mark = markerAt == null ? null : msOf(markerAt);
  const pts = points.map((p) => ({ ...p, ms: msOf(p.at), timeOfDay: timeOfDayAt(p.at) })).sort((a, b) => a.ms - b.ms)
    .map((p) => ({ ...p, side: mark == null || p.ms < mark ? 'before' : 'after' }));
  const bIdx = pts.map((p, i) => (p.side === 'before' ? i : -1)).filter((i) => i >= 0);
  const aIdx = pts.map((p, i) => (p.side === 'after' ? i : -1)).filter((i) => i >= 0);
  const times = (side) => TIMES_OF_DAY.filter((x) => pts.some((p) => p.side === side && p.timeOfDay === x));
  const timesBefore = times('before'); const timesAfter = times('after');
  const timesDiffer = mark != null && timesBefore.length > 0 && timesAfter.length > 0 && !timesBefore.some((x) => timesAfter.includes(x));
  const out = { points: pts, median: median((bIdx.length ? bIdx : pts.map((_, i) => i)).map((i) => pts[i].sec)), before: bIdx.length, after: aIdx.length,
    verdict: null, dir: null, count: 0, run: [], caution: CAUTION, timesBefore, timesAfter, timesDiffer };
  if (mark == null) return { ...out, verdict: 'no-mark' };
  if (!bIdx.length) return { ...out, verdict: 'no-before' };
  if (bIdx.length < SIDE_MIN || aIdx.length < SIDE_MIN) return { ...out, verdict: 'too-few' };
  const e = endCount(bIdx.map((i) => pts[i].sec), aIdx.map((i) => pts[i].sec));
  if (e.count >= END_COUNT) {
    const run = [...e.outside.before.map((k) => bIdx[k]), ...e.outside.after.map((k) => aIdx[k])].sort((a, b) => a - b);
    return { ...out, verdict: 'signal', dir: e.dir, count: e.count, run };
  }
  return { ...out, verdict: 'no-signal', dir: e.dir, count: e.count };
}

const walksN = (n) => `${n} ${n === 1 ? 'walk' : 'walks'}`;
// One side has both the longest and the shortest walk: no walk counts as outside, and "0 of the n walks
// sit outside the other side's range" would not be true as written (#481 item 2). The chart, the
// before-and-after table and an action's before and after all say this.
export const NEITHER_APART = `one side has both the longest and the shortest walk, so neither side sits apart; a signal needs ${END_COUNT} walks outside the other side's range`;
export const RULE_WORDS = `From ${SIDE_MIN} walks on each side of the mark, ${END_COUNT} or more walks outside the other side's range is a signal worth a closer look.`;
// The middle line, said once: "the middle line (31 min, the median of the 4 walks before the mark)".
export const middleWords = (c) => `the middle line (${minWords(c.median)}, the median of the ${walksN(c.before)} ${c.verdict === 'no-mark' ? 'so far' : 'before the mark'})`;

// The time-of-day line, or '' when before and after share a time of day (or one side has no walk).
export const timeOfDayWords = (c) => (!c.timesDiffer ? '' : `Before and after were walked at different times of day: the walks before the mark ${listWords(c.timesBefore.map(timeOfDayPhrase))}, the walks after it ${listWords(c.timesAfter.map(timeOfDayPhrase))}. The difference may be the time of day.`);

// The verdict in plain words. Ospeli says what the rule shows; a person decides what it means.
export function runWords(c) {
  const t = timeOfDayWords(c);
  return t ? `${verdictWords(c)} ${t}` : verdictWords(c);
}
// "2 more before the mark and 3 more after it", "1 more after the mark".
function needWords(c) {
  const b = Math.max(0, SIDE_MIN - c.before); const a = Math.max(0, SIDE_MIN - c.after);
  if (b && a) return `${b} more before the mark and ${a} more after it`;
  return b ? `${b} more before the mark` : `${a} more after the mark`;
}
function verdictWords(c) {
  const n = c.before + c.after;
  if (c.verdict === 'no-mark') return `No change marked. Mark a change when you change the way this works; from ${walksN(SIDE_MIN)} on each side of it the chart says whether the two sides sit apart.`;
  if (c.verdict === 'no-before') return 'There is no walk before the mark, so there is nothing to read the later walks against.';
  if (c.verdict === 'too-few') return `Too few walks to compare: ${needWords(c)}. ${RULE_WORDS}`;
  if (c.verdict === 'signal' && c.count === n) return `A signal worth a closer look: every walk after the mark took ${c.dir === 'down' ? 'less' : 'more'} time than every walk before it. ${CAUTION}`;
  if (c.verdict === 'signal') return `A signal worth a closer look: ${c.count} of the ${n} walks sit outside the other side's range; the walks after the mark took ${c.dir === 'down' ? 'less' : 'more'} time. ${CAUTION}`;
  if (!c.dir) return `No clear difference: ${NEITHER_APART}.`;
  return `No clear difference: ${c.count} of the ${n} walks sit outside the other side's range; a signal needs ${END_COUNT}.`;
}
