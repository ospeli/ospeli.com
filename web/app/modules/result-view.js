// The Result tab of a walked map (walk-first week, crew night 3): one bar per walk split by step,
// the per-step table walk by walk, the extra and redone steps, and the actions row (Walk the next
// patient, Print, Copy as text, Download CSV, Share). Built from ospeli_maps_get and the walks'
// own records; every typed name goes on screen as text, never as HTML.
import { h } from './ui.js';
import { NO_LONG_WAIT, waitWords, atLeastWait, notedPart, unsurePart, withHoldUp } from './result-words.js';
import { walkItems, longestPositions, resultTable, extrasOf, columnsNote, csvOf, fileNameOf, summaryText, finishWaitReasonOf, scaleTicks, compareModel, changeLine, markWords, CHANGE_WHAT, CHANGE_EXPECT, walksLongest, againLines, sourceLine, confirmedLine, listMarks, lookLine, rowCellWords, CLOCK_START, secWords, walkWaiting, stoodTop } from './result-data.js';
import { waitReasonText, infoWords, MIN_LONGEST_WAIT_SEC, roleGiven, roleInText } from '../core/walk.js';
import { runChartCard } from './result-chart.js';
import { inStartOrder } from '../core/walk-order.js';
import { handsOnLine } from './result-hands-on.js';
import { tiedWords } from '../core/durations.js';
import { siteYmd } from '../core/site-clock.js';

export const PHONE_COLUMNS = 3;
export const PRINT_COLUMNS = 6;

// The hands-on time of a step done again (#182, Builder's note of 27 Nov, item 1): its own pattern,
// a sea crosshatch, never colour alone; the legend shows the same pattern with its words. Set on the
// element itself, so the print page keeps it.
export const AGAIN_STYLE = 'background-color:var(--sea);background-image:repeating-linear-gradient(45deg,transparent 0 3px,rgba(255,255,255,.85) 3px 5px),repeating-linear-gradient(-45deg,transparent 0 3px,rgba(255,255,255,.85) 3px 5px)';
// A step with no name or role yet: one 44 px link to Edit map at that step (night 6 item 4).
const NAME_LINK_STYLE = 'display:inline-flex;align-items:center;min-height:44px;margin-left:8px;vertical-align:middle;font-size:1rem;font-weight:700;text-decoration:underline';
// A name or role from the list, not confirmed (#170 point 2): a dashed underline, which adds no height; its words for a screen reader.
const FROM_LIST_STYLE = 'text-decoration:underline dashed 2px;text-underline-offset:4px';
export const unnamedStep = (r) => r.kind === 'step' && (r.role === 'Not set' || /^Step \d+$/.test(r.name));

// The walks' records. ospeli_maps_get does not return them yet (reported to the walk Builder), so
// they are read from the map store on this device, read only. A record list from the command is
// used first when it is there.
export async function recordsOf(core, m) {
  // In the order they started, as ospeli_maps_get's range and mark count them (core/walk-order.js, #444).
  if (Array.isArray(m.walks)) return inStartOrder(m.walks);
  try {
    const raw = await core.getMeta('process-maps', null);
    const map = raw?.maps?.find((x) => x.id === m.id);
    return Array.isArray(map?.walks) ? inStartOrder(map.walks) : null;
  } catch { return null; }
}

// The wait before the step: the time the step stood still once started is not part of it (#180 point 2).
// A longest wait under 10 minutes keeps its seconds ("2 min 30 s"), as the headline says it.
// A wait read whole (#219 point 2) says the whole time, as the headline does.
const waitWord = (x) => (x.waitNotSeenSec > 0 ? atLeastWait(x.wholeWaitSec ?? x.waitBeforeSec) : waitWords(x.wholeWaitSec ?? x.waitBeforeSec));
// "Mark a moment" during that wait (#219): " (1 time noted during this wait)".
// A call last in the visit is named after the step before it (#246 point 1).
const whereOf = (x) => (x.afterName ? `after “${x.afterName}”` : `before “${x.name}”`);
// When each note was made (#223 item 1), except in a wait read whole with a call inside it (its parts began at
// different taps, core/walk.js wholeWaits); "time unsure" when the person walking marked it (#124 item 4).
const restOf = (x) => `${notedPart({ notedInWait: x.noted, notedAtSec: x.infoIn > 0 ? null : x.notedAt })}${unsurePart(x)}${infoWords({ infoInWait: x.infoIn, infoSec: x.infoSec })}`;
const placeOf = (x) => `${whereOf(x)}${restOf(x)}`;

// The words under a walk's bar for its longest wait. stood: the steps that stood still longest
// (result-data.js stoodTop's top); when that is at least as long as the longest wait it is named as
// the longest hold-up (#430). total: the walk's waiting in all (walkWaiting), so "No wait of 30 seconds
// or more" is never said beside 30 s or more of waiting without saying why.
// A quick try (a walk of 5 minutes or less with every wait under the floor): the longest of its short
// waits is named, with words that say it was a quick try, never "No wait" above a waiting share.
// short: a one-walk map, where the headline above already says the time (#247 point 2): for a wait
// that holds a call, message or form the caption under the bar says only where.
export const QUICK_TRY_SEC = 300; // example setting, not a standard
export const QUICK_TRY_WORDS = 'A quick try: real waits are usually longer.';
export function longestLine(items, pos, { usable = true, stood = [], total = null, short = false } = {}) {
  if (!usable) return 'The phone\'s clock changed on this walk: no longest wait is named.';
  const at = pos.map((p) => items[p]);
  const said = at.length === 1 ? waitReasonText(at[0].rec?.waitReason) : null;
  if (short && !stood.length && at.some((x) => x.infoIn > 0)) return `${at.length === 1 ? 'Longest wait' : 'Longest waits, tied'}: ${at.map(whereOf).join(' and ')}`;
  const reason = said ? `. Reason recorded on the walk: ${said}.` : '';
  // The one tie rule (core/durations.js tiedWords, #329): the headline's words, the same steps in walk order.
  const parts = at.map((x) => ({ at: x.p, time: waitWord(x), place: whereOf(x), rest: restOf(x), plain: !(x.waitNotSeenSec > 0) }));
  const lw = !at.length ? null : at.length === 1 ? { lead: 'Longest wait: ', text: `${waitWord(at[0])} ${placeOf(at[0])}` } : { lead: 'Longest waits, tied: ', text: tiedWords(parts) };
  const hu = withHoldUp(lw, { waitSec: at.length ? at[0].wholeWaitSec ?? at[0].waitBeforeSec : 0, waitParts: parts, stood: stood.map((x) => ({ ...x, at: x.p })) });
  if (!hu) {
    const planned = items.some((x) => x.planned && x.waitBeforeSec >= MIN_LONGEST_WAIT_SEC);
    const sec = items.reduce((n, x) => n + x.waitSec + x.workSec + x.waitNotSeenSec + x.workNotSeenSec, 0);
    const open = planned || sec > QUICK_TRY_SEC ? [] : items.filter((x) => !x.planned && !x.info && x.waitBeforeSec > 0);
    const most = Math.max(0, ...open.map((x) => x.waitBeforeSec));
    if (!open.length || most >= MIN_LONGEST_WAIT_SEC) return NO_LONG_WAIT(false, total, { planned });
    const line = longestLine(items, open.filter((x) => x.waitBeforeSec === most).map((x) => x.p));
    return short ? line : `${line.replace(/\.$/, '')}. ${QUICK_TRY_WORDS}`;
  }
  return `${hu.lead}${hu.text}${hu === lw || at.length === 1 ? reason : ''}`;
}

// What every part of the Result tab needs. rg: ospeli_maps_get's range; records: one per walk;
// list: the saved step list (map.today.steps); oneWalkTop: the step ids of the longest wait on a
// one-walk map (the same rule as the headline); day, clock: the device's own date and time format.
export function resultModel({ m, rg, records, list, oneWalkTop = null, day, clock }) {
  // Each walk's longest wait by the wait before the step (#180 point 2), for the outline under the bars.
  const lo = records.length && rg?.walks ? walksLongest(list, records, rg) : null;
  // A change a person marked (ospeli_maps_change_set): walks 1 to N before, later walks after.
  const afterWalk = Number.isInteger(m.changeAfterWalk) && m.changeAfterWalk > 0 && records.length ? Math.min(m.changeAfterWalk, records.length) : null;
  const walks = records.map((r, i) => {
    // Steps after the visit (the core marks them afterVisit) are on their own clock: not in the bar or the walk's totals.
    const all = walkItems(list, r);
    const apart = all.some((x) => !x.afterVisit);
    const items = apart ? all.filter((x) => !x.afterVisit) : all; const later = apart ? all.filter((x) => x.afterVisit) : [];
    const info = rg.walks[i] || {};
    const usable = !r.clockMoved && info.usable !== false;
    const pos = !usable ? [] : oneWalkTop ? items.filter((x) => x.onList && oneWalkTop.includes(x.stepId)).map((x) => x.p) : longestPositions(items, lo ? lo.walks[i].longest : info.longest);
    const inside = [];
    // A longest wait that holds a call, message or form inside it: the line under the bar says the whole wait.
    for (const l of (lo ? lo.walks[i].longest : []).filter((y) => y.after)) {
      const x = items.find((y) => pos.includes(y.p) && (y.stepId || `off:${y.name}`) === l.key);
      if (x) x.afterName = l.after;
    }
    for (const l of (lo ? lo.walks[i].longest : []).filter((y) => y.info > 0)) {
      const x = items.find((y) => pos.includes(y.p) && (y.stepId || `off:${y.name}`) === l.key);
      if (x) Object.assign(x, { wholeWaitSec: l.waitSec, infoIn: l.info, infoSec: l.infoSec });
      // The steps inside that wait (the ones just before it): the bar outlines the whole wait, not its last part.
      if (x) { const k = items.indexOf(x); for (const y of items.slice(Math.max(0, k - l.info), k)) inside.push(y.p); }
    }
    const sum = (k) => items.reduce((n, x) => n + x[k], 0);
    const elapsed = sum('waitSec') + sum('workSec') + sum('waitNotSeenSec') + sum('workNotSeenSec');
    // The walk's one waiting total (#430, result-data.js walkWaiting): waits plus stood-still time,
    // "at least", rounded down, when paused during a wait. waitWords: those words, said everywhere.
    const wt = walkWaiting(list, r);
    // The step or steps that stood still longest, when at least as long as the longest wait (#430).
    const st = usable ? stoodTop(items) : { sec: 0, top: [] };
    const waitTop = pos.length ? Math.max(...pos.map((p) => items[p].wholeWaitSec ?? items[p].waitBeforeSec)) : 0;
    const stood = st.top.length && st.sec >= waitTop ? st.top : [];
    return { n: i + 1, rec: r, items, pos, inside, usable, elapsed, wait: wt.sec, work: sum('workSec'), notSeen: sum('waitNotSeenSec') + sum('workNotSeenSec'), waitWords: wt.words,
      stoodPos: stood.map((x) => x.p),
      when: r.startedAt ? `${day(r.startedAt)}, ${clock(r.startedAt)}` : '', date: r.startedAt ? day(r.startedAt) : '', note: r.clockMoved ? ' (may be wrong)' : r.stoppedEarly ? ' (stopped early)' : '',
      longest: longestLine(items, pos, { usable, stood, total: wt }), caption: longestLine(items, pos, { usable, stood, total: wt, short: !!oneWalkTop }), again: againLines(list, [r]),
      after: later.length ? `After the visit: ${later.map((x) => `${x.name} started ${waitWords(x.waitSec)} after the visit ended and took ${waitWords(x.workSec)}`).join('; ')}. Not in the bar or the totals.` : '',
      // The reason given for the wait under way when the walk was finished (#467 item 4): that wait was not timed.
      endReason: finishWaitReasonOf(r) || '' };
  });
  // #445 point 5: the day the mark was moved after a walk after it existed (ospeli_maps_change_set).
  const movedAt = afterWalk && typeof m.changeMovedAt === 'string' ? m.changeMovedAt : null;
  const movedOn = movedAt ? day(movedAt) : '';
  // #445 point 5: the mark as a record (date, role, what changed, step and direction expected), in words.
  const mark = afterWalk && typeof m.changeMark?.at === 'string' ? m.changeMark : null;
  const record = mark ? markWords(mark, list, day) : '';
  const compare = afterWalk ? compareModel({ list, records, rg, afterWalk, movedOn, record }) : null;
  const deptId = m.walk?.department || null;
  const rows = resultTable(list, records);
  // Each step that kept the list's name or role says so on its own row (#170 point 2).
  const marks = listMarks(list, records, deptId);
  // On the row the words are short ("From the list"); the names line above the table says what it means.
  for (const r of rows) if (r.kind === 'step' && marks.has(r.stepId)) { const long = marks.get(r.stepId); r.fromList = { long, name: /^Name/.test(long), role: /role from the list/i.test(long) }; }
  // The longest wait's own cell says its time as the headline does (seconds under 10 minutes).
  walks.forEach((w, k) => {
    for (const x of w.pos.map((p) => w.items[p])) {
      const row = rows.find((r) => (x.onList ? r.kind === 'step' && r.stepId === x.stepId : r.kind === 'extra' && r.walk === k + 1 && r.name === x.name));
      const c = row?.cells[k];
      if (!c || c.status !== 'timed') continue;
      if (c.times > 1 && c.each) { const e = c.each.find((y) => y.waitSec === x.waitBeforeSec); if (e) e.longest = true; } else c.longest = true;
    }
  });
  return { walks, rows, extras: extrasOf(list, records), title: m.title, afterWalk, movedAt, movedOn, mark, record, compare, mapId: m.id, deptId,
    // Where the step names and roles came from (#170 point 2), said once.
    namesFrom: records.length ? sourceLine(list, records, deptId) : null,
    // Step names checked at Finish (Builder, 28 Nov), said once beside it.
    namesChecked: records.length ? confirmedLine(list, records) : null,
    // What one walk cannot show (#170 point 6): in Copy as text (on screen and paper: "How to read this", process.js).
    look: records.length ? lookLine(records.length, deptId) : null,
    // Two or more walks: the steps done again, walk by walk, said under the bars.
    againAll: records.length > 1 ? againLines(list, records) : null };
}

// The moments on a walk's bar, in words for a screen reader: " Moments: Arrived (the clock started here), Left department."
function momentWords(items) {
  const ms = items.filter((x) => x.moment && !x.workSec);
  return ms.length ? ` ${ms.length === 1 ? 'Moment' : 'Moments'}: ${ms.map((x) => `${x.name}${x.clockStart ? ` (${CLOCK_START.toLowerCase()})` : ''}`).join(', ')}.` : '';
}
// One bar per walk, on one shared scale (the longest walk is the full width). Inside a bar each
// step is its wait (striped) then its hands-on time (solid), in the order they happened, with a
// thin gap between steps. The longest wait is outlined, and said in words under the bar.
// Under each bar, each step's number on the list ("+" for a step not on it) at the start of its
// segments; where two would touch, the number of the narrower step is left out, never the longest
// wait's (#189 item 3, #198 point 3: a 50 s redo just before a 10-minute scan gives way to the scan).
// Under the bars, a minutes scale from the start of the walk.
//
// 26 Dec 2026, second round of reviews: with walks on both sides of a change and FOLD_FROM walks or more,
// the card opens on one picture, pairPicture below, and every walk's bar is one tap away ("All 10 walks").
// On paper every bar is printed, as before.
export const FOLD_FROM = 8;
// The walk in the middle of a side, by its time start to finish (the shorter of the middle two): a real
// walk, never an average. A walk whose clock moved, or that stopped early, is left out.
export function middleWalk(walks) {
  const s = walks.filter((w) => w.usable && w.elapsed > 0 && !w.rec?.stoppedEarly).sort((a, b) => a.elapsed - b.elapsed || a.n - b.n);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
}
// Each step of the two middle walks: its name, then the wait and the hands-on time before and after, on one
// scale. The longest wait of each walk is outlined, as on the bars.
function pairPicture(model, key) {
  if (!model.compare?.both || model.walks.length < FOLD_FROM) return null;
  const pair = [middleWalk(model.walks.filter((w) => w.n <= model.afterWalk)), middleWalk(model.walks.filter((w) => w.n > model.afterWalk))];
  if (!pair[0] || !pair[1]) return null;
  // Paused time, a step done again, a call inside the longest wait or a step that stood still need words of their own:
  // then the bars, which have them, stay as they were.
  const odd = (w) => w.notSeen > 0 || w.inside.length > 0 || w.stoodPos.length > 0 || w.items.some((x) => x.marked || x.again || x.stoppedSec > 0) || new Set(w.items.map((x) => x.stepId || x.name)).size < w.items.length;
  if (pair.some(odd)) return null;
  const steps = [];
  pair.forEach((w, side) => {
    for (const x of w.items) {
      const id = x.stepId || `off:${x.name}`;
      let st = steps.find((y) => y.id === id);
      if (!st) { st = { id, name: x.name, num: Number(x.num) || 99, at: [null, null] }; steps.push(st); }
      const t = st.at[side] || (st.at[side] = { wait: 0, work: 0, hot: false });
      t.wait += x.waitSec; t.work += x.workSec; t.hot = t.hot || w.pos.includes(x.p);
    }
  });
  const shown = steps.filter((st) => st.at.some((t) => t && t.wait + t.work > 0)).sort((a, b) => a.num - b.num);
  const max = Math.max(1, ...shown.flatMap((st) => st.at.map((t) => (t ? t.wait + t.work : 0))));
  const min = (sec) => (sec < 60 ? '<1' : String(Math.round(sec / 60)));
  const lane = (t, word) => h('div', { class: 'pair-row' }, h('span', { class: 'pair-when' }, word),
    t ? [h('span', { class: 'pair-lane', 'aria-hidden': 'true' }, t.wait ? h('i', { class: `w${t.hot ? ' is-longest' : ''}`, style: `width:${(100 * t.wait) / max}%` }) : null, t.work ? h('i', { class: 'k', style: `width:${(100 * t.work) / max}%` }) : null),
      h('span', { class: 'pair-min', 'aria-hidden': 'true' }, t.hot ? h('b', {}, min(t.wait)) : min(t.wait), t.work ? ` + ${min(t.work)}` : '', ' min'),
      h('span', { class: 'sr-only' }, `waited ${waitWords(t.wait)}${t.hot ? ', the longest wait' : ''}${t.work ? `, ${waitWords(t.work)} with staff` : ''}`)]
      : h('span', { class: 'meta' }, 'not on this walk'));
  return h('div', { class: 'pair no-print', 'data-test': 'pair' },
    h('p', { class: 'pair-head' }, h('b', {}, 'The middle walk, before and after.'), ` Before: walk ${pair[0].n}, ${secWords(pair[0].elapsed)}. After: walk ${pair[1].n}, ${secWords(pair[1].elapsed)}. Shown as minutes waiting + with staff.`),
    h('ul', { class: 'pair-steps' }, shown.map((st) => h('li', {}, h('b', { class: 'pair-name' }, st.name), lane(st.at[0], 'Before'), lane(st.at[1], 'After')))),
    h('p', { class: 'legend meta' }, key('w', 'Waiting'), key('k', 'Hands-on: with staff'), key('w is-longest', 'Longest wait')));
}
export function barsCard(model, change = null, read = null) {
  const max = Math.max(1, ...model.walks.map((w) => w.elapsed));
  const any = (f) => model.walks.some((w) => w.items.some(f));
  const key = (cls, text) => h('span', { class: 'key' }, h('span', { class: `rsw ${cls}` }), text);
  const ticks = scaleTicks(max);
  const scale = h('div', { class: 'rscale', 'data-test': 'bar-scale', role: 'img', 'aria-label': `Scale: minutes from the start of the walk, marks at ${ticks.map((t) => t.label).join(', ')}.` },
    ticks.map((t) => h('span', { class: 'rtick', 'data-test': 'bar-tick', 'data-sec': String(t.sec), style: `left:${(100 * t.sec) / max}%` }, h('span', { class: 'rtick-t' }, t.label))));
  const picture = pairPicture(model, key);
  // Every walk's bar with its scale and legend: folded under the picture, open where there is none.
  const fold = (kids) => (picture ? h('details', { class: 'result-extras bars-all', 'data-test': 'bars-all' }, h('summary', {}, h('b', {}, `All ${model.walks.length} walks, one bar each`)), kids) : kids);
  const card = h('section', { class: 'card bars result-bars', 'aria-labelledby': 'bars-h', 'data-test': 'walk-bars' },
    h('h3', { id: 'bars-h' }, 'Where the time went'),
    picture,
    fold([model.walks.map((w) => {
      const total = w.elapsed || 1;
      // True width on the shared scale (#241): a 1-minute walk beside a 40-minute one is 2.5% wide, not
      // stretched to a floor that reads as more time; 3 px at least so a walk of a few seconds still shows.
      const width = (100 * w.elapsed) / max;
      const bar = h('div', { class: 'rbar', role: 'img', style: `width:${width}%;min-width:3px`, 'data-test': 'bar-walk', 'data-sec': String(w.elapsed),
        'aria-label': `Walk ${w.n}${model.compare?.both ? (w.n > model.afterWalk ? ', after the change' : ', before the change') : ''}: ${w.waitWords} waiting and ${secWords(w.work)} hands-on, over ${w.items.length} ${w.items.length === 1 ? 'step' : 'steps'}.${momentWords(w.items)}${w.notSeen ? ` ${secWords(w.notSeen)} more was not seen.` : ''} ${w.longest}.${w.again ? ` ${w.again}` : ''} The numbers are the step numbers in the table.` });
      const nums = h('div', { class: 'rnums', 'aria-hidden': 'true', 'data-sec': String(total), style: `width:${width}%;min-width:3px` });
      let at = 0;
      w.items.forEach((x, k) => {
        const hot = w.pos.includes(x.p);
        // The wait before the step (outlined when it is the longest), then hands-on; the time the step
        // stood still once started is waiting too, so it is striped, after the hands-on (#180 point 2).
        // A step done again: its hands-on has its own pattern (AGAIN_STYLE) and data-again.
        const redo = x.marked || x.again;
        // A call, message or form inside the longest wait (#219 point 2) is outlined with it, wait and length both.
        const inner = !!w.inside?.includes(x.p);
        // The time it stood still is outlined when it is the walk's longest hold-up (#430), named in the line under the bar.
        const held = !!w.stoodPos?.includes(x.p);
        const parts = [[x.planned ? 'p' : 'w', x.waitBeforeSec, hot || inner], ['n', x.waitNotSeenSec], ['k', x.workSec, inner, redo], ['w', x.stoppedSec, held, false, true], ['n', x.workNotSeenSec]].filter((s) => s[1] > 0);
        // data-w: the step's own width in seconds, so where two numbers would touch the wider step keeps its number.
        const wide = parts.reduce((n, p) => n + p[1], 0);
        nums.append(h('span', { class: `rnum${hot ? ' is-longest' : ''}`, 'data-test': 'bar-num', 'data-step': x.stepId || `off:${x.name}`, 'data-w': String(wide), ...(hot ? { 'data-longest': 'true' } : {}), style: `left:${(100 * at) / total}%` }, x.num));
        // Only the first part of a step leaves the thin gap after the step before.
        parts.forEach(([cls, sec, isHot, isAgain, isStood], j) => bar.append(h('i', { class: `${cls}${isHot ? ' is-longest' : ''}${k && !j ? ' gap' : ''}`, style: `width:${(100 * sec) / total}%${isAgain ? `;${AGAIN_STYLE}` : ''}`,
          'data-step': x.stepId || `off:${x.name}`, ...(isStood ? { 'data-stood': 'true' } : {}), ...(isHot ? { [isStood ? 'data-holdup' : 'data-longest']: 'true' } : {}), ...(isAgain ? { 'data-again': 'true' } : {}) })));
        at += wide;
        // A moment (crew night 15): one tap with no hands-on, so a mark of no width where it happened,
        // named in its title and in the bar's words; never a hands-on part.
        if (x.moment && !x.workSec) {
          const edge = at <= 0 ? ' m-start' : at >= total ? ' m-end' : '';
          bar.append(h('i', { class: `m${edge}`, 'data-test': 'bar-moment', 'data-moment': 'true', 'data-step': x.stepId || `off:${x.name}`, title: x.clockStart ? `${x.name}: ${CLOCK_START.toLowerCase()}` : `${x.name}: a moment` }));
        }
      });
      const row = h('div', { class: 'bar-row' },
        h('span', { class: 'bar-label' }, `Walk ${w.n} · ${w.when} · ${secWords(w.elapsed)}${w.note}`), bar, nums,
        h('p', { class: 'bar-longest', 'data-test': 'bar-longest' }, w.caption ?? w.longest),
        handsOnLine(w, model, read),
        w.after ? h('p', { class: 'bar-after', 'data-test': 'bar-after' }, w.after) : null,
        w.endReason ? h('p', { class: 'bar-after', 'data-test': 'bar-end-reason' }, `${w.endReason}.`) : null);
      // Where a person marked the change: one line in words between the last "before" bar and the first "after" bar.
      return model.compare?.both && w.n === model.afterWalk + 1
        ? [h('p', { class: 'bar-change', 'data-test': 'bar-change' }, `Change made after walk ${model.afterWalk}: walks above it are before, below it after.`), row] : row;
    }),
    scale,
    h('p', { class: 'legend meta', 'data-test': 'bar-legend' },
      key('w', 'Waiting'), any((x) => x.planned && x.waitSec) ? key('p', 'Planned or required wait') : null, key('k', 'Hands-on: with staff'),
      any((x) => (x.marked || x.again) && x.workSec) ? h('span', { class: 'key' }, h('span', { class: 'rsw', style: AGAIN_STYLE }), 'Done again') : null,
      any((x) => x.waitNotSeenSec || x.workNotSeenSec) ? key('n', 'Not seen') : null, key('w is-longest', model.walks.some((w) => w.stoodPos?.length) ? 'Longest wait or hold-up' : 'Longest wait'),
      any((x) => x.moment && !x.workSec) ? h('span', { class: 'key', 'data-test': 'key-moment' }, h('span', { class: 'rsw m' }), 'Moment, one tap') : null,
      h('span', { class: 'key' }, h('span', { class: 'rnum-key', 'aria-hidden': 'true' }, '1'), 'Step number, + not on the list'))]),
    // Each walk start to finish by date, the change marked and the run-chart rules (#328).
    runChartCard(model),
    // "Mark a change" (or the mark already made, with "Remove the mark") at the foot of the bars it
    // splits (#189 night 5 item 3), in one row with "How to read this".
    change || read ? h('div', { class: 'rb-foot' }, change, read) : null);
  // Leave out a number that would touch the one before it: the longest wait's is kept, then the wider
  // step's (the earlier one when they are as wide); again whenever the card's width changes (a turned
  // phone, the print page). Then the first number (where the walk starts) is brought back when the one
  // shown beside it can move right inside its own step to make room (design audit 4 Dec: a phone
  // read "2 3 4 …" with no "1"); where there is no room there, the wider step keeps its number.
  const touch = (a, b) => a.left < b.right + 4 && b.left < a.right + 4;
  const moved = (r, dx) => ({ left: r.left + dx, right: r.right + dx });
  const thinNums = (row) => {
    const marks = [...row.children]; marks.forEach((m) => { m.hidden = false; m.style.transform = ''; });
    const prio = (m) => (m.dataset.longest === 'true' ? Number.MAX_SAFE_INTEGER : Number(m.dataset.w) || 0);
    const boxes = new Map(marks.map((m) => [m, m.getBoundingClientRect()]));
    // Placed in order of priority (the earlier one first when equal): a number shows unless it
    // would touch one already shown, so every hidden number sits beside one that outranks it.
    const kept = new Map();
    for (const m of marks.map((x, i) => [x, i]).sort((a, b) => prio(b[0]) - prio(a[0]) || a[1] - b[1]).map((x) => x[0])) {
      const r = boxes.get(m);
      if ([...kept.values()].some((k) => touch(r, k))) m.hidden = true; else kept.set(m, r);
    }
    const first = marks[0];
    if (!first?.hidden) return;
    const r = boxes.get(first);
    const hits = [...kept].filter(([, k]) => touch(r, k));
    if (hits.length !== 1) return;
    const [[o, k]] = hits;
    // How far that number may move right and still sit inside its own step's segments.
    const total = Number(row.dataset.sec) || 1;
    const room = ((Number(o.dataset.w) || 0) / total) * row.getBoundingClientRect().width - (k.right - k.left) - 3;
    const dx = Math.ceil(r.right + 4 - k.left);
    const to = moved(k, dx);
    if (dx > room || [...kept].some(([x, y]) => x !== o && touch(to, y))) return;
    o.style.transform = `translateX(${dx}px)`;
    first.hidden = false;
  };
  // The scale: the first label starts at 0 and the others are centred on their marks; one that would
  // run off the card's edge moves in just enough. Labels are shown evenly (every one, else every
  // second, third...) so a gap never reads as a missing mark; every mark keeps its line.
  const thinScale = (row) => {
    const labels = [...row.querySelectorAll('.rtick-t')];
    labels.forEach((l) => { l.hidden = false; l.style.transform = ''; });
    const edge = row.getBoundingClientRect().right + 8;
    labels.forEach((l, i) => { const over = l.getBoundingClientRect().right - edge; if (i && over > 0) l.style.transform = `translateX(calc(-50% - ${Math.ceil(over)}px))`; });
    const boxes = labels.map((l) => l.getBoundingClientRect());
    let every = 1;
    while (every < labels.length) {
      const shown = boxes.filter((_, i) => i % every === 0);
      if (shown.every((b, i) => !i || b.left >= shown[i - 1].right + 4)) break;
      every += 1;
    }
    labels.forEach((l, i) => { l.hidden = i % every !== 0; });
  };
  // Never on a card that is not in the page: it has no layout yet, and Chrome reports a 0 by 0 size
  // for it, so every number would sit in one spot and all but the longest wait's would be left out
  // (#354, main run 47859000654: the card is built, the action card is read, then the card goes in;
  // a frame in between thinned it like that, and a busy runner read the page before the next frame).
  const thin = () => {
    if (!card.isConnected) return;
    // data-placed: the row's width when its numbers were last placed, so a check can tell a row
    // placed at its real width from one placed while still narrow and waiting to be placed again (#354).
    for (const row of card.querySelectorAll('.rnums')) { thinNums(row); row.dataset.placed = String(Math.round(row.getBoundingClientRect().width)); }
    for (const row of card.querySelectorAll('.rscale')) thinScale(row);
  };
  // Placed again when the card changes size, and when a row of numbers changes width on its own
  // (main run 47665119752: placed while a row was still at its 3 px minimum, every number but the
  // longest wait's stayed left out, because the card's size never changed after that).
  // And when a number or scale label changes width on its own, as when the page's font arrives after
  // the first paint (#354: main run 47713921729, numbers left out that no longer touched). Hidden ones
  // stay 0 wide, so placing them again does not set this off again.
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => thin());
    ro.observe(card);
    for (const el of card.querySelectorAll('.rnums, .rscale, .rnum, .rtick-t')) ro.observe(el);
  }
  if (document.fonts?.ready) document.fonts.ready.then(() => { if (card.isConnected) thin(); }, () => {});
  const onPrint = () => { if (!card.isConnected) { window.removeEventListener('beforeprint', onPrint); return; } thin(); };
  window.addEventListener('beforeprint', onPrint);
  placers.set(card, thin);
  return card;
}

// Place the numbers of every bars card under root, on the page's finished layout. Called in the same
// task that puts the Result on screen, so no frame shows them unplaced (#354): by the map page when
// it draws the Result again in place, and on the shell's "ospeli:shown" when a page drawn off screen
// is swapped in. Once more on the next frame, after anything drawn later; the observers above keep
// them placed after that.
const placers = new WeakMap();
export function placeBars(root) {
  const place = () => { for (const c of root.querySelectorAll('.result-bars')) placers.get(c)?.(); };
  place();
  requestAnimationFrame(place);
}
if (typeof window !== 'undefined') window.addEventListener('ospeli:shown', () => placeBars(document));

// The per-step table: a row per list step, a column per walk. A phone shows the newest three walks,
// a print or a wide screen the newest six; the CSV holds every walk.
export function tableCard(model, after = null) {
  const count = model.walks.length;
  const age = (k) => count - 1 - k;
  const colCls = (k) => [age(k) >= PHONE_COLUMNS ? 'old3' : null, age(k) >= PRINT_COLUMNS ? 'old6' : null].filter(Boolean).join(' ') || null;
  const phoneNote = columnsNote(count, PHONE_COLUMNS); const wideNote = columnsNote(count, PRINT_COLUMNS, { where: 'print' });
  return h('section', { class: 'card result-table-card', 'aria-label': 'Step by step', 'data-test': 'result-table' },
    phoneNote ? h('p', { class: 'meta note-phone', 'data-test': 'columns-note' }, phoneNote) : null,
    wideNote ? h('p', { class: 'meta note-wide', 'data-test': 'columns-note-wide' }, wideNote) : null,
    namesLine(model),
    // A real table. On a phone its rows are laid out as blocks (the step above its cells), so the
    // table roles are also given in full: a screen reader still reads a table.
    h('table', { class: `rtable cols-${Math.min(count, PHONE_COLUMNS)}`, role: 'table' },
      h('caption', {}, h('b', {}, 'Step by step'), h('span', {}, ' Each cell: wait · hands-on.')),
      h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, h('th', { scope: 'col', role: 'columnheader', class: 'rt-stephead' }, 'Step'), model.walks.map((w, k) => h('th', { scope: 'col', role: 'columnheader', class: colCls(k) }, `Walk ${w.n}`)))),
      h('tbody', { role: 'rowgroup' }, model.rows.map((r) => h('tr', { role: 'row', class: r.kind === 'extra' ? 'is-extra' : null, 'data-row': r.kind === 'extra' ? 'extra' : r.stepId },
        h('th', { scope: 'row', role: 'rowheader' },
          h('b', r.marked ? { 'data-test': 'row-again' } : {}, r.kind === 'extra' ? `+ ${r.name}` : [`${r.order}. `, r.fromList?.name ? h('span', { 'data-test': 'name-from-list', style: FROM_LIST_STYLE }, r.name) : r.name, r.marked ? ', done again' : '']),
          // No role given: nothing is printed as if it were one; "Add the role" below says so (#429).
          roleGiven(r.role) ? h('span', { class: 'rt-role' }, ' · ', r.fromList?.role ? h('span', { 'data-test': 'role-from-list', style: FROM_LIST_STYLE }, r.role) : r.role) : ' ',
          // The same in words, for a screen reader (on paper and in Copy as text the dashes are explained in "How to read this").
          r.fromList ? h('span', { class: 'sr-only', 'data-test': 'row-from-list' }, `. ${r.fromList.long}.`) : null,
          // A step after the visit, on the list or not (#245): on its own clock, in none of the totals.
          r.afterVisit ? h('span', { class: 'rt-only', 'data-test': 'after-visit-row' }, 'After the visit. Not in the totals.') : null,
          // #182 item 25: "Extra step · walk 2 only", not "Not on the list" (which list?).
          r.kind === 'extra' ? h('span', { class: 'rt-only', 'data-test': 'only-on' }, `Extra step · walk ${r.walk} only`) : null,
          nameLink(model, r)),
        r.cells.map((c, k) => h('td', { role: 'cell', class: colCls(k), 'data-status': c.status, ...(c.status === 'timed' ? { 'data-sec': `${c.waitSec},${c.workSec}`, ...(c.stoppedSec ? { 'data-stood': String(c.stoppedSec) } : {}) } : {}) },
          c.status === 'not-on-walk' ? [h('span', { 'aria-hidden': 'true' }, '–'), h('span', { class: 'sr-only' }, 'not on this walk')] : keepTimes(rowCellWords(r, c)),
          c.times > 1 ? h('span', { class: 'rt-again', 'data-test': 'done-again' }, `Done ${c.times} times`) : null,
          c.reason ? h('span', { class: 'rt-reason', 'data-test': 'cell-reason' }, c.reason) : null,
          c.stopReason ? h('span', { class: 'rt-reason', 'data-test': 'cell-stop-reason' }, c.stopReason) : null)))))),
    after);
}

// Before and after a change (#189 item 6): a row per list step (and per step not on the list),
// Before · After · Difference in the wait, with the walk counts in the heads; then the totals and one
// line: Ospeli shows the difference and does not say whether the change worked.
export function compareCard(model, after = null) {
  const c = model.compare;
  const sec = (sp) => (sp?.wait?.n ? `${sp.wait.min}-${sp.wait.max}` : null);
  // data-label: on a phone each cell is its own line, the column's name before it (review fix 3).
  const tds = (r) => [
    h('td', { role: 'cell', 'data-label': c.heads[0], ...(sec(r.before) ? { 'data-sec': sec(r.before) } : {}) }, r.beforeText),
    h('td', { role: 'cell', 'data-label': c.heads[1], ...(sec(r.after) ? { 'data-sec': sec(r.after) } : {}) }, r.afterText),
    h('td', { role: 'cell', class: 'rc-diff', 'data-label': 'Difference', 'data-dir': r.diff.dir }, r.diff.dir === 'ranges' ? 'ranges only' : r.diff.text)];
  return h('section', { class: 'card result-table-card', 'aria-label': 'Before and after', 'data-test': 'result-table' },
    namesLine(model),
    h('table', { class: 'rtable cols-3 rcompare', role: 'table' },
      h('caption', {}, h('b', {}, 'Before and after'), h('span', {}, ` Changed after walk ${c.afterWalk}. Each cell: wait · hands-on, lowest to highest.${c.rows.some((r) => r.diff.dir === 'ranges') ? ' Only Start to finish is compared; the other rows show ranges.' : ''}`),
        // The mark's record (#445 point 5) on paper, in the caption's line; on screen the change box says it.
        c.record ? h('span', { class: 'print-only', 'data-test': 'change-record-print' }, ` ${c.record}`) : null),
      h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, h('th', { scope: 'col', role: 'columnheader', class: 'rt-stephead' }, 'Step'), c.heads.map((t) => h('th', { scope: 'col', role: 'columnheader' }, t)))),
      h('tbody', { role: 'rowgroup' },
        c.rows.map((r) => h('tr', { role: 'row', class: r.kind === 'step' ? null : r.kind === 'again' ? 'is-again' : 'is-extra', 'data-row': r.kind === 'step' ? r.stepId : r.kind === 'again' ? `again-${r.stepId}` : 'extra' },
          h('th', { scope: 'row', role: 'rowheader' },
            h('b', {}, r.kind === 'extra' ? `+ ${r.name}` : r.kind === 'again' ? `${r.order}. ${r.name}, done again` : `${r.order}. ${r.name}`), roleGiven(r.role) ? h('span', { class: 'rt-role' }, ` · ${r.role}`) : ' ',
            r.kind === 'extra' ? h('span', { class: 'rt-only' }, 'Extra step') : null,
            // A step after the patient or item has left (Builder, 28 Nov): on its own clock, in none of the totals.
            r.afterVisit && r.kind !== 'extra' ? h('span', { class: 'rt-only', 'data-test': 'after-visit-row' }, 'After the visit. Not in the totals.') : null,
            r.kind === 'again' ? h('span', { class: 'rt-only', 'data-test': 'again-row' }, 'Its later times on the same walk') : null,
            r.againText ? h('span', { class: 'rt-again', 'data-test': 'done-again' }, r.againText) : null,
            r.reasonText ? h('span', { class: 'rt-reason', 'data-test': 'row-reason' }, r.reasonText) : null,
            nameLink(model, r)),
          tds(r))),
        c.totals.map((t) => h('tr', { role: 'row', class: 'is-total', 'data-row': 'total' }, h('th', { scope: 'row', role: 'rowheader' }, h('b', {}, t.label)), tds(t))))),
    // While a side is short of walks (#445) the line saying how many more shares the caveat's paragraph.
    // On paper every cell already says "too few walks to compare"; the counts stay on screen and in the copy text (one A4 page).
    c.need ? h('p', { class: 'rc-caveat' }, h('span', { class: 'rc-need', 'data-test': 'change-need' }, c.need), ' ', h('span', { 'data-test': 'change-caveat' }, c.caveat))
      : h('p', { class: 'rc-caveat', 'data-test': 'change-caveat' }, c.caveat),
    after);
}

// Where the names and roles came from, and whether they were checked at Finish: once, above the
// table (and so on the print page), in one line.
function namesLine(model) {
  if (!model.namesFrom && !model.namesChecked) return null;
  return h('p', { class: 'rt-from', style: 'margin:0 0 8px' },
    model.namesFrom ? h('span', { 'data-test': 'names-from' }, model.namesFrom) : null, model.namesFrom && model.namesChecked ? ' ' : null,
    model.namesChecked ? h('span', { 'data-test': 'names-confirmed' }, model.namesChecked) : null);
}
// "Name this step": Edit map, opened at that step. A step that has a name and no role yet says
// "Add the role" and opens at the role (#182 item 25: "Arrived · Not set" is already named).
function nameLink(model, r) {
  if (!unnamedStep(r) || !model.mapId) return null;
  const roleOnly = !/^Step \d+$/.test(r.name);
  return h('a', { href: `#/process/${encodeURIComponent(model.mapId)}/edit/${encodeURIComponent(r.stepId)}${roleOnly ? '/role' : ''}`, class: 'rt-name', 'data-test': 'name-step', style: NAME_LINK_STYLE,
    'aria-label': roleOnly ? `Add the role for step ${r.order} in Edit map` : `Name step ${r.order} in Edit map` }, roleOnly ? 'Add the role' : 'Name this step');
}

// "Mark a change": a person says after which walk the way this works was changed
// (ospeli_maps_change_set, people only). set(n) saves it; 0 removes it. No typed text is kept.
// dates: each walk's date in words, walks in date order (#444), so "walk 3, Fri 8 Jan" names one walk
// (with its time too when two walks share a day).
// steps: the map's steps ({ id, name }) for "Step expected to change"; record: the mark's record in words.
// set(n, picks): picks are { what, stepId, expect }, each optional, each from a fixed list (#445 point 5).
export function changeBox({ count, afterWalk, set, dates = [], movedOn = '', record = '', steps = [] }) {
  if (afterWalk) {
    return h('section', { class: 'result-change is-marked', 'aria-label': 'Before and after a change', 'data-test': 'change-box' },
      record ? h('p', { 'data-test': 'change-record' }, record) : null,
      h('p', { 'data-test': 'change-line' }, changeLine(afterWalk, count, movedOn)),
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'change-remove', 'data-cmd': 'ospeli_maps_change_set', onclick: () => set(0) }, 'Remove the mark'));
  }
  // A plain button beside the bars (#189 night 5 item 3). The latest walk is offered first
  // (ospeli/ospeli#376): a change is usually marked once it is made, so every walk so far is before
  // it and the next walk will be the first "after" walk. An earlier walk is one choice away.
  const def = Math.max(1, count);
  const pick = h('select', { id: 'change-after', 'data-test': 'change-after' },
    Array.from({ length: count }, (_, i) => h('option', { value: String(i + 1), ...(i + 1 === def ? { selected: true } : {}) }, dates[i] ? `walk ${i + 1}, ${dates[i]}` : `walk ${i + 1}`)));
  const opt = (value, label) => h('option', { value }, label);
  const sel = (id, list) => h('select', { id, 'data-test': id }, opt('', 'Not said'), list.map(([v, w]) => opt(v, w)));
  const picks = [
    { key: 'what', label: 'What changed', sel: sel('change-what', Object.entries(CHANGE_WHAT)) },
    ...(steps.length ? [{ key: 'stepId', label: 'Step expected to change', sel: sel('change-step', steps.map((st, i) => [st.id, `${i + 1}. ${st.name}`])) }] : []),
    { key: 'expect', label: 'Expected', sel: sel('change-expect', Object.entries(CHANGE_EXPECT)) }];
  const body = h('div', { class: 'rc-body', id: 'change-body', hidden: true },
    h('p', { 'data-test': 'change-help' }, count >= 2 ? 'For a before and after. Walks up to the one you choose count as before the change; later walks count as after.'
      : 'For a before and after. This walk counts as before the change; the next walk will be the first “after” walk.'),
    h('div', { class: 'rc-pick' }, h('label', { for: 'change-after' }, 'We changed something after'), pick),
    // #445 point 5: the mark as a record. Each pick is optional and from a fixed list; no typed text.
    ...picks.map((p) => h('div', { class: 'rc-pick rc-small' }, h('label', { for: p.sel.id }, p.label), p.sel)),
    h('button', { type: 'button', class: 'btn', 'data-test': 'change-save', 'data-cmd': 'ospeli_maps_change_set',
      onclick: () => set(Number(pick.value), Object.fromEntries(picks.filter((p) => p.sel.value).map((p) => [p.key, p.sel.value]))) }, 'Save the mark'));
  const open = h('button', { type: 'button', class: 'btn btn-ghost rc-open', 'data-test': 'change-open', 'aria-expanded': 'false', 'aria-controls': 'change-body',
    onclick: () => { body.hidden = !body.hidden; open.setAttribute('aria-expanded', String(!body.hidden)); if (!body.hidden) pick.focus(); } }, 'Mark a change');
  return h('section', { class: 'result-change', 'aria-label': 'Before and after a change', 'data-test': 'change-box' }, open, body);
}

// Extra steps and steps done again, listed in words; never dropped.
export function extrasCard(model) {
  const { extra, again, marked = [], words } = model.extras;
  if (!extra.length && !again.length && !marked.length) return null;
  // One folded line on screen (the table already marks each one); opened on paper.
  return h('details', { class: 'result-extras', 'data-test': 'result-extras' },
    h('summary', {}, h('b', {}, `Different from the list: ${words}`)),
    h('ul', {},
      extra.map((x) => h('li', {}, h('b', {}, `“${x.name}”`), ` (${roleInText(x.role)}): only on walk ${x.walk}${x.after ? `, after “${x.after}”` : ', before the first list step'}. Wait ${waitWords(x.waitSec)} · ${waitWords(x.workSec)} hands-on.`)),
      again.map((x) => h('li', {}, h('b', {}, `“${x.name}”`), `: done ${x.times} times on walk ${x.walk}. The table shows each time on its own.`)),
      marked.map((x) => h('li', { 'data-test': 'marked-again' }, h('b', {}, `“${x.name}”, done again`), ` (${roleInText(x.role)}): marked on walk ${x.walk}. Wait ${waitWords(x.waitSec)} · ${waitWords(x.workSec)} hands-on.`))),
    // Its own total is on the first result now (night 6 item 1, walk-again), not folded in here.
    h('p', { class: 'meta' }, 'A step not on the list stays on its own walk; the saved list is not changed.'));
}

const localDate = siteYmd;

// A step after the visit, a moment and the tap that started the clock: result-data.js rowCellWords,
// the same words in the table, Copy as text and on paper.
// On screen a time is never split across lines ("1 min 30" / "s" on a phone, #329): each time is
// kept whole in a no-wrap span, so a long cell breaks at its " · ". The words themselves are unchanged.
const TIME = /\d+ (?:h|min|s)(?: \d+ (?:min|s))?/g;
const keepTimes = (t) => { const out = []; let at = 0;
  for (const m of t.matchAll(TIME)) { if (m.index > at) out.push(t.slice(at, m.index)); out.push(h('span', { class: 'nowrap' }, m[0])); at = m.index + m[0].length; }
  if (at < t.length) out.push(t.slice(at));
  return out; };
const cellOfRow = rowCellWords;
// The actions row: "Walk the next patient" first, then Print, Copy as text, Download CSV, and
// Share where the browser has it. text(): the plain-text summary, made when it is asked for.
export function actionsRow({ ctx, model, list, records, department, again, text }) {
  const copy = async () => {
    const t = text();
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(t);
      else {
        const ta = h('textarea', { class: 'copy-buffer', readonly: true, 'aria-hidden': 'true' }); ta.value = t; document.body.append(ta); ta.select();
        const ok = document.execCommand('copy'); ta.remove(); if (!ok) throw new Error('no copy');
      }
      ctx.toast('Copied as text. Paste it into a message or a note.');
    } catch { ctx.toast('Could not copy here. Use Print or Download CSV instead.'); }
  };
  const csv = () => {
    const body = csvOf({ title: model.title, department, deptId: model.deptId, list, records, dateOf: localDate, afterWalk: model.afterWalk, movedAt: model.movedAt, mark: model.mark });
    const url = URL.createObjectURL(new Blob(['﻿', body], { type: 'text/csv;charset=utf-8' }));
    const a = h('a', { href: url, download: fileNameOf(model.title), hidden: true });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    // In practice the file is still saved: say so, not the practice toast's "Not saved." (site faults, 28 Dec).
    ctx.toast(ctx.core?.practice ? `Practice: downloaded ${fileNameOf(model.title)}. The file is saved; the practice walk is not.` : `Downloaded ${fileNameOf(model.title)}.`);
  };
  const share = async () => {
    try { await navigator.share({ title: model.title, text: text() }); } catch (e) { if (e?.name !== 'AbortError') ctx.toast('Could not share here. Use Copy as text instead.'); }
  };
  const btn = (id, label, onclick) => h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': id, onclick }, label);
  return h('section', { class: 'result-actions', 'aria-label': 'What to do with this result', 'data-test': 'result-actions' },
    again,
    h('div', { class: 'ra-row' },
      btn('result-print', 'Print', () => window.print()),
      btn('result-copy', 'Copy as text', copy),
      btn('result-csv', 'Download CSV', csv),
      typeof navigator.share === 'function' ? btn('result-share', 'Share', share) : null),
    // #239: said once, where the timings can leave the phone. The words are the Expert panel's (#185 item 1).
    h('p', { class: 'ra-note', 'data-test': 'result-off-phone' }, 'This sends the timings off this phone. By role, not by name; in a small team a role can point to one person.'));
}

// The summary for Copy and Share, from what the page shows.
export function summaryOf({ model, headLines, headline, totals, read }) {
  return summaryText({
    head: headLines, headline, totals, count: model.walks.length,
    walks: model.walks.map((w) => `Walk ${w.n}${model.compare?.both ? (w.n > model.afterWalk ? ' (after the change)' : ' (before the change)') : ''}, ${w.when}: ${secWords(w.elapsed)} start to finish${w.note} · waiting ${w.waitWords} · hands-on ${secWords(w.work)}${w.notSeen ? ` · ${secWords(w.notSeen)} not seen` : ''}. ${w.longest}${w.after ? `. ${w.after}` : ''}${w.endReason ? ` ${w.endReason}.` : ''}`),
    columns: model.walks.map((w) => `walk ${w.n}`),
    rows: model.rows.map((r) => ({ extra: r.kind === 'extra', name: r.kind === 'extra' ? `${r.name} (${roleInText(r.role)}, not on the list${r.moment ? ', a moment' : ''}${r.afterVisit ? ', after the visit, not in the totals' : ''})` : `${r.order}. ${r.name} (${roleInText(r.role)}${r.moment ? ', a moment' : ''}${r.afterVisit ? ', after the visit, not in the totals' : ''})`, ...(r.fromList ? { note: r.fromList.long } : {}), cells: r.cells.map((c) => `${cellOfRow(r, c)}${c.reason ? ` · ${c.reason.charAt(0).toLowerCase()}${c.reason.slice(1)}` : ''}`) })), // #463: the reason beside its wait, as the table shows it
    read,
    notes: [model.againAll, model.namesFrom, model.namesChecked],
    compare: compareLines(model),
    look: model.look,
  });
}
// The before-and-after table as lines of text, the same columns as on screen.
function compareLines(model) {
  const c = model.compare;
  if (!c) return null;
  if (!c.both) return [c.line, ...(c.record ? [c.record] : [])];
  const line = (name, r) => `${name}: ${r.beforeText} | ${r.afterText} | ${r.diff.text}`;
  return [`Before and after (change marked after walk ${c.afterWalk}${c.movedOn ? `; mark moved on ${c.movedOn}` : ''}): ${c.heads.join(' | ')}`, ...(c.record ? [c.record] : []),
    ...c.rows.map((r) => line(r.kind === 'extra' ? `  + ${r.name} (${roleInText(r.role)}, not on the list)` : r.kind === 'again' ? `  ${r.order}. ${r.name}, done again (${roleInText(r.role)}, its later times on the same walk)`
      : `${r.order}. ${r.name} (${roleInText(r.role)}${r.againText ? `, ${r.againText.toLowerCase()}` : ''})`, r)),
    ...c.totals.map((t) => line(t.label, t)), ...(c.need ? [c.need] : []), c.caveat];
}
