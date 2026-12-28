// The words of a walked map's result (walk-first week, crew night 2): whole minutes, "at least"
// only where that walk was paused during that time, "the same" only within 10%, and the walk
// counts said as "1 of 2 walks", never "all 1 walks". Pure functions over the numbers the core
// gives (core/walk.js); nothing here changes a number, it only says it.
import { MIN_LONGEST_WAIT_SEC, waitPlace, longestWaits, wholeWaits, infoWords, listWords } from '../core/walk.js';
import { minWords, minWords as wholeMin, stepTime, tiedWords, SECONDS_UNDER } from '../core/durations.js';

// Local definition, an example setting and not a standard: two walks' times are called "the same"
// only when the shorter is within 10% of the longer.
export const SAME_WITHIN = 0.1;
export const SAME_RULE = `Two walks are called “the same” only when their times are within ${Math.round(SAME_WITHIN * 100)}% of each other (example setting, not a standard).`;

// Whole minutes for a time on the result: "under 1 min", "27 min", "1 h 49 min", "2 h" (core/durations.js, #329).
export { minWords };
// floor: round down, for a time that is the least it can have been.
// The one rounding rule for one step's time is core/durations.js stepTime (#329); the name stays.
export { SECONDS_UNDER };
export const waitWords = stepTime;
// A longest wait the walk was paused during: the seen part is the least it can have been.
export const atLeastWait = (seenSec) => `at least ${waitWords(seenSec, { floor: true })}`;
// The longest wait before a step on one walk, with its seconds under 10 minutes.
export const longestAmount = (x) => (x.waitNotSeenSec > 0 ? atLeastWait(x.wait) : waitWords(x.wait));

// The time a step stood still once started (#180 point 2), said apart from its wait, and a walk's own
// totals (result-data.js secWords): by the one rounding rule (core/durations.js stepTime, #430):
// "17 s", "1 min 37 s" under 10 minutes, so a short stop is not read as nothing; whole minutes from 10.
export function stoodWords(sec) {
  return stepTime(Math.max(0, Math.round(+sec || 0)));
}

// A share worked out from the whole minutes shown beside it (#189 night 5 item 6), so "11 min
// waiting" and "14 min start to finish" read as 79%, never a percent from the seconds behind them.
// Used only while both are said in whole minutes (10 minutes or more, #430). Null when the whole is under a minute.
export function shareOfShown(partSec, wholeSec) {
  const whole = Math.round(Math.max(0, +wholeSec || 0) / 60);
  if (!whole) return null;
  return shareShort(Math.round((100 * Math.round(Math.max(0, +partSec || 0) / 60)) / whole), partSec, wholeSec);
}
// Never "100%" while some of the whole is something else, and never "0%" while there was some
// (audit, 30 Nov; the same rule as a fill rate short of all, #192): 99 and 1 are the nearest
// whole percents that stay true.
export function shareShort(pct, partSec, wholeSec) {
  const part = Math.max(0, +partSec || 0); const whole = Math.max(0, +wholeSec || 0);
  if (pct >= 100 && part < whole) return 99;
  if (pct <= 0 && part > 0) return 1;
  return pct;
}

// A walk's own waiting in all, as the totals across the walks say it (audit, 28 Nov): a walk paused
// during a wait reads "at least" its seen waiting, rounded down, so "Waiting 6 to at least 10 min"
// and that walk's own line never give it two different minutes. notSeenSec: its wait not seen.
export const walkWaitWords = (waitSec, notSeenSec = 0) => (notSeenSec > 0 ? atLeastWords(waitSec) : stepTime(waitSec));

// A seen time that was partly not seen (the walk was paused during it): the seen part is the least
// it can have been, rounded down by the one rounding rule (#430: "at least 1 min 37 s"). Never "at least
// under 1 min": a seen part under a minute says what was seen.
export function atLeastWords(seenSec) {
  return seenSec < 60 ? 'under 1 min seen' : `at least ${stepTime(seenSec, { floor: true })}`;
}
// A time across walks by the one rounding rule (core/durations.js stepTime; #430: the two-walk line
// says each walk's total as that walk's own line does): minutes and seconds under 10 minutes, whole
// minutes from 10. floor: the least it can have been, rounded down.
const minWordsOf = (sec, { floor = false } = {}) => stepTime(Math.max(0, +sec || 0), { floor });
const atLeastOf = (sec) => (Math.max(0, +sec || 0) < 60 ? `at least ${Math.floor(Math.max(0, +sec || 0))} s` : atLeastWords(sec));

// The wait before a step on one walk, longest or not, by the one rule for a wait (#228): "1 min 31 s",
// "27 min", or "at least 27 min" when the walk was paused during it.
export const waitAmount = (x) => longestAmount(x);
// The part of a wait not seen (the walk was paused), by the one rule for a wait (#228): "40 s", "2 min 10 s", "15 min".
export const notSeenPart = (x) => (x.waitNotSeenSec > 0 ? ` (${waitWords(x.waitNotSeenSec)} more of it not seen)` : '');
// The same words as core/walk.js interruptedWords, a part of the wait by the one rule for a wait (#228).
export const interruptedPart = (x) => (x.interruptedWaitSec > 0 ? ` (${waitWords(x.interruptedWaitSec)} of it while the step was interrupted)` : '');

// How many times the person walking tapped "Mark a moment" during a wait (#219: a call, a query;
// a count only, no words are kept): "1 time noted during this wait". Empty when none.
// Where the walk kept how far into the wait each note was made (at: seconds from the wait's start, one per
// note; #223 item 1, settled: offsets, no clock time), it says when instead: "noted 4 and 11 min into this
// wait". Each note is said, in the order they came; none is added to another. Whole minutes, rounded down
// (a note 4 min 50 s in is "4 min" in), from a minute; seconds under a minute: "noted 40 s and 4 min into this wait".
export const notedWords = (n, at = null) => (!(n > 0) ? '' : Array.isArray(at) && at.length === n ? `noted ${offsetsWords(at)} into this wait`
  : `${n} ${n === 1 ? 'time' : 'times'} noted during this wait`);
function offsetsWords(at) {
  const parts = [...at].map((v) => Math.max(0, Math.floor(+v || 0))).sort((a, b) => a - b).map((v) => (v < 60 ? [v, 's'] : [Math.floor(v / 60), 'min']));
  return parts.every((p) => p[1] === parts[0][1]) ? `${listWords(parts.map((p) => String(p[0])))} ${parts[0][1]}` : listWords(parts.map((p) => `${p[0]} ${p[1]}`));
}
// Beside a wait named in a sentence: " (2 times noted during this wait)", or " (noted 4 and 11 min into this
// wait)". x: a step with notedInWait, and notedAtSec where the walk kept it.
export const notedPart = (x) => (x?.notedInWait > 0 ? ` (${notedWords(x.notedInWait, x.notedAtSec)})` : '');
// Beside a wait named in a sentence, when the person walking marked that step's times unsure (#124 item 4).
export const unsurePart = (x) => (x?.unsure ? ' (time unsure)' : '');

export const sameWithin = (a, b) => Math.max(a, b) === 0 || Math.abs(a - b) <= SAME_WITHIN * Math.max(a, b);

// "on both walks", "on all 3 walks", "on 1 of 2 walks", "on 1 walk".
export function walksWords(n, m = n) {
  if (n >= m) return m === 1 ? 'on 1 walk' : m === 2 ? 'on both walks' : `on all ${m} walks`;
  return `on ${n} of ${m} walks`;
}

// A span from the core (walkRanges: { n, min, max, minAtLeast, maxAtLeast }). Its at-least flags
// say that some walk in it was partly not seen, not which one, so they cannot be put on an end
// (core/walk.js span(): reported to the Builder). With one walk the flag is that walk's own.
export const fromCoreSpan = (r) => (!r || !r.n ? { n: 0 }
  : r.n === 1 ? { n: 1, min: r.min, max: r.max, maxAtLeast: !!r.maxAtLeast }
    : { n: r.n, min: r.min, max: r.max, partly: !!(r.maxAtLeast || r.minAtLeast) });

// A span made here from each walk's own value: vals is [seconds, that walk was paused during it].
// The high end says "at least" only when a walk that gave it was paused; a pause anywhere else is "partly not seen".
export function spanOf(vals) {
  if (!vals.length) return { n: 0 };
  const v = vals.map((x) => x[0]); const min = Math.min(...v); const max = Math.max(...v);
  const maxAtLeast = vals.some((x) => x[0] === max && x[1]);
  const partly = vals.some((x) => x[1] && !(maxAtLeast && x[0] === max));
  return { n: vals.length, min, max, ...(maxAtLeast ? { maxAtLeast } : {}), ...(partly ? { partly } : {}) };
}

// A time across walks, lowest to highest, in whole minutes, or in seconds under a minute ("20 s to 45 s"):
//   "41 to 58 min", "54 min to 1 h 8 min", "53 min (the same on both walks)" (within 10%),
//   "about 2 min on both walks" (the same whole minutes, but more than 10% apart),
//   "41 to at least 58 min" (the walk that gave 58 was paused during it),
//   "… · partly not seen" (another walk was paused during it). of: the walks it could have been timed on.
// fine: a longest wait, with its seconds under 10 minutes (waitWords).
export function rangeWords(r, { of = null, fine = false } = {}) {
  if (!r || !r.n) return 'not timed';
  // A range that ends at 10 minutes or more is in whole minutes at both ends: "10 to 13 min", never "9 min 48 s to 13 min".
  const whole = fine && r.n > 1 && r.max >= SECONDS_UNDER && r.min >= 60; if (whole) fine = false;
  const minWords = whole ? wholeMin : fine ? waitWords : minWordsOf; const atLeastWords = fine ? atLeastWait : atLeastOf;
  const count = of && r.n < of ? ` (${walksWords(r.n, of)})` : '';
  let partly = !!r.partly;
  const end = (sec, atLeast) => { if (atLeast && sec < 60) { partly = true; return minWords(sec); } return atLeast ? atLeastWords(sec) : minWords(sec); };
  if (r.n === 1) return `${r.maxAtLeast ? atLeastWords(r.max) : minWords(r.max)}${count}${partly ? ' · partly not seen' : ''}`;
  // A low end that a paused walk gave is the least that walk can have been: rounded down, as that walk's own line says it.
  const a = r.minFloor && !fine ? minWordsOf(r.min, { floor: true }) : end(r.min, false); const b = end(r.max, r.maxAtLeast);
  let text;
  if (a === b && sameWithin(r.min, r.max) && !partly) text = `${a} (the same ${walksWords(r.n, of || r.n)})`;
  else if (a === b || minWords(r.min) === minWords(r.max)) {
    const t = minWords(r.max);
    text = `${t === 'under 1 min' ? t : `about ${t}`} ${walksWords(r.n, of || r.n)}`; if (r.maxAtLeast) partly = true;
  }
  else {
    // "41 to 58 min" says the unit once; "54 min to 1 h 8 min" keeps both.
    const short = /^\d+ min$/.test(a) && /^(at least )?\d+ min$/.test(b);
    text = `${short ? a.replace(' min', '') : a} to ${b}${count}`;
  }
  return `${text}${partly ? ' · partly not seen' : ''}`;
}

// ---- the headline: where the longest wait is ----

// One walk's tied or single longest wait, by the one pick every screen uses (#329): the wait before
// each step (time a step stood still is not ranked, #180 point 2), a call or form inside a wait read
// whole (#219), and on a tie every tied step in walk order. stepsSec: the map's steps in seconds.
export const oneWalkTop = (stepsSec) => longestWaits(wholeWaits(stepsSec).map((x) => ({ ...x, wait: Math.max(0, (x.wait || 0) - (x.interruptedWaitSec || 0)), interruptedWaitSec: 0 })));
// One walk: top is core/walk.js longestWaits(steps in seconds). Null when no wait reaches the floor.
const oneWaitPlain = (x) => !(x.waitNotSeenSec > 0) && !(x.interruptedWaitSec > 0) && !(x.notedInWait > 0) && !(x.infoInWait > 0) && !x.afterOf && !x.unsure;
// The tied waits of one walk as tiedWords parts; at(x): its place in walk order (for a tie with a hold-up, #430).
export const oneWalkParts = (top, at = () => 0) => top.map((x) => ({ at: at(x), time: longestAmount(x), place: waitPlace(x), rest: `${interruptedPart(x)}${notSeenPart(x)}${notedPart(x)}${unsurePart(x)}${infoWords(x)}`, plain: oneWaitPlain(x) }));
export function longestOneWalk(top) {
  if (!top.length) return null;
  const whole = (x) => `${longestAmount(x)} ${waitPlace(x)}${interruptedPart(x)}${notSeenPart(x)}${notedPart(x)}${unsurePart(x)}${infoWords(x)}`;
  if (top.length === 1) return { lead: 'Longest wait: ', text: whole(top[0]) };
  // Tied: the one tie rule (core/durations.js tiedWords): every tied step in walk order, the time said once when plain.
  return { lead: 'Longest waits, tied: ', text: tiedWords(oneWalkParts(top)) };
}
// No wait reaches the floor. Never beside a waiting total of 30 s or more without saying why (#430):
// total: the walk's waiting in all (result-data.js walkWaiting: { sec, words }), or for several walks
// { sec } of the longest; planned: a wait of 30 s or more was left out because it is marked planned or required.
export function NO_LONG_WAIT(several, total = null, { planned = false } = {}) {
  const where = several ? 'these walks' : 'this walk';
  if (!total || total.sec < MIN_LONGEST_WAIT_SEC) return `No wait of ${MIN_LONGEST_WAIT_SEC} seconds or more on ${where}.`;
  if (planned) return `No wait of ${MIN_LONGEST_WAIT_SEC} seconds or more on ${where}, other than waits marked planned or required.`;
  return several ? `No single wait of ${MIN_LONGEST_WAIT_SEC} seconds or more on ${where}. Each walk's waiting in all is shorter waits added together.`
    : `No single wait of ${MIN_LONGEST_WAIT_SEC} seconds or more on ${where}. Its waiting in all (${total.words}) is shorter waits added together.`;
}

// ---- hold-ups (#430): time a step stood still can be the longest ----
// The written definition, said in "How to read this", on paper and in Copy as text.
export const WAITING_DEF = 'Waiting in all: the waits before the steps plus the time a step stood still after an interruption. A step that stood still as long as the longest wait or longer is named as the longest hold-up. Local definition.';
// One step's stood-still block as a part for the one tie rule (tiedWords): "1 min 1 s at “Admission checks” (work stood still)".
// x: { stoppedSec, name, interruptions }; at: its place in walk order.
export const stoodPart = (x, at) => ({ at, time: waitWords(x.stoppedSec), place: `at “${x.name}”`, rest: ` (work stood still${x.interruptions > 1 ? `, interrupted ${x.interruptions} times` : ''})`, plain: false });
// The headline of one walk with its hold-ups. lw: the longest-wait words ({ lead, text }) or null;
// waitSec: that wait's seconds (0 when none); waitParts: the tied waits as tiedWords parts with at;
// stood: result-data.js stoodTop's top, each with at. A block longer than the longest wait is named
// first, "Longest hold-up: …", then the longest wait; a block exactly as long ties with it (one tie
// rule: every tied one named, in walk order). Returns lw unchanged when no block reaches the wait.
export function withHoldUp(lw, { waitSec = 0, waitParts = [], stood = [] } = {}) {
  if (!stood.length) return lw;
  const sec = stood[0].stoppedSec;
  if (lw && sec < waitSec) return lw;
  const parts = stood.map((x) => stoodPart(x, x.at));
  if (lw && sec === waitSec) {
    const all = [...waitParts, ...parts].sort((a, b) => a.at - b.at);
    return { lead: 'Longest hold-ups, tied: ', text: tiedWords(all), holdUp: true };
  }
  return { lead: parts.length > 1 ? 'Longest hold-ups, tied: ' : 'Longest hold-up: ', text: `${tiedWords(parts)}${lw ? `. ${lw.lead}${lw.text}` : ''}`, holdUp: true };
}
// Two or more walks: lw is the walks' longest-wait words (longestWalks) or null; holdUps: result-data.js
// walksHoldUps (each walk whose step stood still at least as long as its longest wait). Each such walk
// is named after the longest wait: "Longest hold-up on walk 1: 1 min 1 s at “Admission checks” (work stood still)".
export function withWalksHoldUps(lw, holdUps) {
  if (!holdUps.length) return lw;
  const one = (h) => tiedWords(h.top.map((x) => stoodPart(x, x.p)));
  const said = holdUps.map((h, i) => `${i ? 'on ' : ''}walk ${h.n}: ${one(h)}`).join('; ');
  if (!lw) return { lead: 'Longest hold-up ', text: `on ${said}`, holdUp: true };
  return { lead: lw.lead, text: `${lw.text}. Longest hold-up on ${said}`, holdUp: true };
}

// Two or more walks: rg is ospeli_maps_get's range. Each walk's own longest wait, with its own
// time and its own pause; "n of m walks" counts the walks where that step happened.
// records (optional): the walks' own records, in walk order. The range does not carry the time a
// step stood still, so "at" a step (the wait was inside an interrupted step, #169 item 5) is read
// from them; without them every wait reads "before".
const keyOfLongest = (l) => (l.stepId || `off:${l.name}`);
// One named step's time across the walks where it was the longest: "10 to 13 min", "4 min".
// rg: the range longestWalks reads; l: one of rg.longest.
export function longestTimeOf(rg, l) {
  const r = spanOf(l.walks.map((n) => { const v = rg.walks[n - 1]?.longest.find((x) => x.key === keyOfLongest(l)); return [v?.waitSec || 0, !!v?.atLeast]; }));
  if (r.n > 1 && waitWords(r.min) === waitWords(r.max)) return `${r.maxAtLeast ? atLeastWait(r.max) : waitWords(r.max)}${r.partly ? ' · partly not seen' : ''}`;
  return rangeWords(r, { fine: true });
}
export function longestWalks(rg, records = null) {
  const lo = rg.longest || [];
  if (!lo.length) return null;
  const keyOf = keyOfLongest;
  const valOf = (l, n) => rg.walks[n - 1]?.longest.find((x) => x.key === keyOf(l));
  const happened = (l) => (l.stepId ? rg.steps.find((s) => s.stepId === l.stepId)?.happened || l.walks.length : l.walks.length);
  const usable = rg.usable ?? rg.walks.filter((w) => w.usable).length;
  // The time alone: where it happened is said once, after it ("on 2 of 3 walks"), never twice.
  const timeOf = (l) => longestTimeOf(rg, l);
  const where = (l) => {
    const m = happened(l);
    if (!l.stepId && l.walks.length === 1) return `on walk ${l.walks[0]} only`;
    return `${walksWords(l.walks.length, m)}${m < usable && l.walks.length === m ? ' it happened on' : ''}`;
  };
  // "at" when, on any walk where it was the longest, that wait was partly the step standing still.
  const stood = (l) => !!records && l.walks.some((n) => { const v = valOf(l, n); const r = records[n - 1];
    return v && r && r.steps.some((s) => (s.stepId || `off:${s.name}`) === keyOf(l) && s.waitSec === v.waitSec && s.interruptedWaitSec > 0); });
  // A call last in the visit is named after the step before it (#246 point 1).
  const one = (l) => (l.after ? `${timeOf(l)} after “${l.after}”` : `${timeOf(l)} ${stood(l) ? 'at' : 'before'} “${l.name}”`);
  // "Mark a moment" during that wait (#219), with the walk it was noted on when there are two or more.
  // Each walk's own notes, when in that wait where the walk kept it (#223 item 1): never added across walks.
  // "Time unsure" (#124 item 4) on the walks where the person walking marked that step.
  const noted = (l) => {
    const said = l.walks.map((n) => [n, valOf(l, n)?.noted || 0, valOf(l, n)?.notedAt || null]).filter((x) => x[1] > 0);
    const unsure = l.walks.filter((n) => valOf(l, n)?.unsure);
    const tail = !unsure.length ? '' : l.walks.length === 1 ? ' (time unsure)' : ` (time unsure on walk ${unsure.join(' and ')})`;
    if (!said.length) return tail;
    return `${l.walks.length === 1 ? ` (${notedWords(said[0][1], said[0][2])})` : ` (${said.map(([n, c, a]) => `${notedWords(c, a)} on walk ${n}`).join('; ')})`}${tail}`;
  };
  // A step that was only a call, message or form, read as inside that wait (#219 point 2), with its walk when there are two or more.
  const info = (l) => {
    const said = l.walks.map((n) => [n, valOf(l, n)]).filter((x) => x[1]?.info > 0);
    if (!said.length) return '';
    const words = (v) => infoWords({ infoInWait: v.info, infoSec: v.infoSec }).slice(2, -1).replace(/^includes /, 'with ');
    return l.walks.length === 1 ? ` (${words(said[0][1])})` : ` (${said.map(([n, v]) => `${words(v)} on walk ${n}`).join('; ')})`;
  };
  // Every walk's longest wait at one step: one sentence.
  if (lo.length === 1) return { lead: 'Longest wait: ', text: `${one(lo[0])}, ${where(lo[0])}${noted(lo[0])}${info(lo[0])}` };
  // It moved: walk by walk.
  if (lo.every((l) => l.walks.length === 1)) {
    const byWalk = lo.map((l) => [l.walks[0], l]).sort((a, b) => a[0] - b[0]);
    return { lead: 'Longest wait moved: ', text: byWalk.map(([n, l]) => `walk ${n}, ${one(l)}${noted(l)}${info(l)}`).join('; ') };
  }
  const [first, ...rest] = lo;
  return { lead: 'Longest wait: ', text: `${one(first)}, ${where(first)}${noted(first)}${info(first)}; ${rest.map((l) => `walk ${l.walks.join(' and ')}, ${one(l)}${noted(l)}${info(l)}`).join('; ')}` };
}

// The guide's title for where the longest wait fell, in the same words (core/walk.js
// suggestWalks says "on all 1 walks" when only one walk had a wait over the floor).
export function longestTitle(rg, records = null) {
  const w = longestWalks(rg, records);
  if (!w) return null;
  return w.lead.startsWith('Longest wait moved') ? 'The longest wait moved on each walk' : `The longest wait was ${w.text}`;
}

// Totals across the walks walked to the end, from each walk's own numbers (so "at least" sits
// only on the end that a paused walk gave). key: 'elapsed', 'wait' or 'work'.
export function totalSpan(rg, key) {
  const full = rg.walks.filter((w) => w.complete);
  const pick = { elapsed: (w) => [w.elapsedSec, false], wait: (w) => [w.waitSec, w.waitNotSeenSec > 0], work: (w) => [w.workSec, w.workNotSeenSec > 0] }[key];
  const sp = spanOf(full.map(pick));
  // The walk that gave the low end was paused during it: said rounded down (walkWaitWords).
  return full.some((w) => pick(w)[1] && pick(w)[0] === sp.min) ? { ...sp, minFloor: true } : sp;
}

// The guide's titles on a walked map, in the same whole minutes as the result. The guide's rules
// and their reasons are the core's (core/walk.js suggestWalk, suggestWalks); only the times in a
// title are said again here, from the same steps. steps: the map's steps in seconds.
export function guideTitle(sg, steps, rg = null, records = null) {
  if (sg.id === 'walks-longest' && rg) return longestTitle(rg, records) || sg.title;
  if (rg) return sg.title;
  if (sg.id.startsWith('walk-wait-')) {
    // The core's own pick (the wait before a step; time a step stood still is not ranked: #180 point 2).
    const tied = longestWaits(wholeWaits(steps));
    const w = longestOneWalk(tied);
    if (!w) return sg.title;
    // The headline's own words, by the one tie rule (#329).
    return tied.length === 1 ? `Longest wait on this walk: ${w.text}` : `Longest wait on this walk, tied: ${w.text}`;
  }
  if (sg.id === 'walk-planned') {
    const p = steps.filter((x) => x.plannedWait);
    return `${p.length} ${p.length === 1 ? 'wait is' : 'waits are'} marked planned or required: ${minWords(p.reduce((n, x) => n + (x.wait || 0), 0))}`;
  }
  if (sg.id === 'walk-not-seen') return `${minWords(steps.reduce((n, x) => n + (x.waitNotSeenSec || 0) + (x.workNotSeenSec || 0), 0))} of this walk was not seen`;
  if (sg.id === 'walk-interrupted') {
    const stops = steps.reduce((n, x) => n + (x.interruptions || 0), 0); const stood = steps.reduce((n, x) => n + (x.interruptedWaitSec || 0), 0);
    return `${stops} ${stops === 1 ? 'interruption' : 'interruptions'} on this walk${stood ? `: ${minWords(stood)} stood still` : ''}`;
  }
  return sg.title;
}

// The core's range basis says "3 walks are a few visits, not every visit" from the aim, whatever the
// count (core/walk.js RANGE_BASIS.range). Said with the real count of walks on this map.
export function rangeBasisWords(text, rg) {
  if (!text || !rg || rg.count === rg.aim) return text;
  return text.replace(`${rg.aim} walks are a few visits, not every visit`, `${rg.count} ${rg.count === 1 ? 'walk is one visit' : 'walks are a few visits'}, not every visit`);
}

// What a step's ring says on a map with two or more walks: "longest wait" when it was the longest
// on every walk that named one, otherwise which walks ("longest wait on walk 1", "… on walks 1 and 3").
export function hotWords(rg, stepId) {
  const l = (rg?.longest || []).find((x) => x.stepId === stepId);
  if (!l) return '';
  if (l.walks.length >= (rg.longestOf || 0) && rg.longest.length === 1) return 'longest wait';
  return `longest wait on ${l.walks.length === 1 ? 'walk' : 'walks'} ${l.walks.join(' and ')}`;
}
