// The dated walk chart on Result (pilot pack P5, ospeli/ospeli#328): each walk's start-to-finish
// time by date, as inline SVG drawn here (no chart library), the median of the walks before the
// change a person marked, that mark as a labelled line ("We changed something here": the
// ospeli_maps_change_set tap, kept with the walks), and the end-count reading in plain words (#446)
// (result-run.js). The points are also a list in words, for a screen reader and on paper.
// Drawn at the card's own width in real pixels, so its text stays 15 px on a 360 px phone.
// Each walk also says its time of day (morning, midday, afternoon, evening: core/walk.js, the walk
// aim's rule, ospeli/ospeli#390): under its date on the chart, on the point's own label, in the list.
import { h } from './ui.js';
import { siteDate } from '../core/site-clock.js';
import { runChart, runWords } from './result-run.js';
import { minWords } from './result-words.js';
import { scaleTicks } from './result-data.js';

// From this many walks the chart is shown. With fewer, the rules can only ever say "not a real
// change yet", and the bars and the table already show every walk (a 3-walk result stays one A4 page).
export const CHART_FROM = 4;
const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v));
  el.append(...kids.flat(Infinity).filter((k) => k != null));
  return el;
};
const FONT = 15;
const H = 252;
const PAD = { top: 34, right: 26, bottom: 56, left: 64 };
const shortDate = (iso) => siteDate(iso, { day: 'numeric', month: 'short' });
// A rough width for a label at 15 px Nunito, to space the date labels (never to place a number).
const textW = (s) => Math.ceil(String(s).length * FONT * 0.56);

// The walks the chart can show: walked to the end, on a clock that did not move, with a date.
export function chartPoints(model) {
  return model.walks.filter((w) => w.usable && !w.rec?.stoppedEarly && w.rec?.startedAt)
    .map((w) => ({ at: w.rec.startedAt, sec: w.elapsed, n: w.n }));
}
// The mark's time: the start of the first walk after it; with no walk after it yet, just after the last walk.
export function markAt(model) {
  if (!model.afterWalk) return null;
  const next = model.walks[model.afterWalk];
  if (next?.rec?.startedAt) return next.rec.startedAt;
  const last = model.walks[model.walks.length - 1]?.rec?.startedAt;
  return last ? Date.parse(last) + 1 : null;
}

// One walk in words: "Walk 3, 4 Nov, morning: 31 min".
const pointWords = (p) => `Walk ${p.n}, ${shortDate(p.at)}${p.timeOfDay ? `, ${p.timeOfDay}` : ''}: ${minWords(p.sec)}`;

function draw(c, W) {
  const pts = c.points; const n = pts.length;
  const ticks = scaleTicks(Math.max(...pts.map((p) => p.sec), c.median || 0));
  const top = Math.max(ticks[ticks.length - 1].sec, ...pts.map((p) => p.sec)) * 1.05 || 60;
  const plotW = W - PAD.left - PAD.right; const plotH = H - PAD.top - PAD.bottom;
  // The first and last walks sit a little in from the axis, clear of its labels.
  const IN = 12; const x = (i) => PAD.left + IN + (n === 1 ? (plotW - 2 * IN) / 2 : ((plotW - 2 * IN) * i) / (n - 1));
  const y = (sec) => PAD.top + plotH - (plotH * sec) / top;
  const grid = ticks.map((t) => [
    svg('line', { x1: PAD.left, x2: W - PAD.right, y1: y(t.sec), y2: y(t.sec), stroke: 'var(--line)', 'stroke-width': 1 }),
    svg('text', { x: PAD.left - 8, y: y(t.sec) + 5, 'text-anchor': 'end', 'font-size': FONT, fill: 'var(--ink-soft)' }, t.sec ? t.label : '0')]);
  // Dates under the points, evenly thinned so none touch.
  const widest = Math.max(...pts.map((p) => textW(shortDate(p.at))));
  let every = 1; while (every < n && (n === 1 ? Infinity : ((plotW - 2 * IN) * every) / (n - 1)) < widest + 10) every += 1;
  const dates = pts.map((p, i) => (i % every ? null : svg('text', { x: x(i), y: H - 34, 'text-anchor': 'middle', 'font-size': FONT, fill: 'var(--ink)', 'data-test': 'run-x' }, shortDate(p.at))));
  // Under the dates, the time of day: walks in a row at one time of day share a bracket and one
  // word, so mornings before the mark and afternoons after it show at a glance. A word that would
  // touch the one before it is left off (the point's own label and the list still say it).
  const groups = [];
  pts.forEach((p, i) => { const g = groups[groups.length - 1]; if (g && g.tod === p.timeOfDay) g.to = i; else groups.push({ tod: p.timeOfDay, from: i, to: i }); });
  let edge = -Infinity;
  const tods = groups.filter((g) => g.tod).map((g) => {
    const cx = (x(g.from) + x(g.to)) / 2; const tw = textW(g.tod);
    const l = Math.max(0, Math.min(W - tw, cx - tw / 2));
    if (l < edge + 8) return null;
    edge = l + tw;
    return [g.to > g.from ? svg('line', { x1: x(g.from) - 4, x2: x(g.to) + 4, y1: H - 27, y2: H - 27, stroke: 'var(--ink-soft)', 'stroke-width': 1.5 }) : null,
      svg('text', { x: l + tw / 2, y: H - 8, 'text-anchor': 'middle', 'font-size': FONT, fill: 'var(--ink-soft)', 'data-test': 'run-tod', 'data-from': g.from + 1, 'data-to': g.to + 1 }, g.tod)];
  });
  const mid = c.median == null ? null : svg('line', { x1: PAD.left, x2: W - PAD.right, y1: y(c.median), y2: y(c.median), stroke: 'var(--navy)', 'stroke-width': 2, 'stroke-dasharray': '7 5', 'data-test': 'run-median' });
  // The mark: between the last walk before it and the first after it.
  let mark = null;
  if (c.verdict !== 'no-mark') {
    const k = c.before;
    const mx = k === 0 ? PAD.left : k >= n ? Math.min(W - PAD.right, x(n - 1) + 12) : (x(k - 1) + x(k)) / 2;
    // The label beside the line where it fits, otherwise centred on it and moved in from the edge.
    const MARK = 'We changed something here'; const tw = Math.ceil(textW(MARK) * 1.08);
    const lx = mx + 6 + tw <= W ? mx + 6 : mx - 6 - tw >= 0 ? mx - 6 - tw : Math.max(0, Math.min(W - tw, mx - tw / 2));
    mark = [svg('line', { x1: mx, x2: mx, y1: PAD.top - 8, y2: PAD.top + plotH, stroke: 'var(--coral)', 'stroke-width': 3, 'data-test': 'run-mark' }),
      svg('text', { x: lx, y: PAD.top - 14, 'text-anchor': 'start', 'font-size': FONT, 'font-weight': 800, fill: 'var(--navy)', 'data-test': 'run-mark-label' }, MARK)];
  }
  const ring = new Set(c.run); const all = c.run.length === pts.length; // every walk outside the other side's range: the words say it, and a ring on every dot says nothing
  const path = svg('polyline', { points: pts.map((p, i) => `${x(i)},${y(p.sec)}`).join(' '), fill: 'none', stroke: 'var(--sea)', 'stroke-width': 2 });
  const dots = pts.map((p, i) => [ring.has(i) && !all ? svg('circle', { cx: x(i), cy: y(p.sec), r: 10, fill: 'none', stroke: 'var(--coral)', 'stroke-width': 2.5 }) : null,
    svg('circle', { cx: x(i), cy: y(p.sec), r: 5.5, fill: p.side === 'after' ? 'var(--sea)' : 'var(--surface)', stroke: 'var(--sea)', 'stroke-width': 2.5,
      'data-test': 'run-point', 'data-side': p.side, 'data-time-of-day': p.timeOfDay, ...(ring.has(i) ? { 'data-run': 'true' } : {}) },
    svg('title', {}, pointWords(p)))]);
  return svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-describedby': 'run-words',
    'aria-label': `Chart of ${n} walks, start to finish, by date and time of day${c.verdict === 'no-mark' ? '' : ', with the change marked'}. The walks are listed in words below it.`,
    style: 'display:block;font-family:var(--font);overflow:visible' }, grid, mid, mark, path, dots, dates, tods);
}

// The card section. model: result-view.js resultModel. Null with fewer than CHART_FROM walks.
export function runChartCard(model) {
  const pts = chartPoints(model);
  if (pts.length < CHART_FROM) return null;
  const c = runChart(pts, markAt(model));
  const side = (p) => (c.verdict === 'no-mark' ? '' : p.side === 'after' ? ', after the change' : ', before the change');
  const box = h('div', { style: 'width:100%;min-width:0' });
  let drawn = 0;
  const redraw = () => { const W = Math.floor(box.clientWidth || 320); if (W === drawn || W < 200) return; drawn = W; box.replaceChildren(draw(c, W)); };
  box.append(draw(c, 320)); drawn = 320;
  if (typeof ResizeObserver === 'function') new ResizeObserver(redraw).observe(box);
  const key = (dot, text) => h('span', { class: 'key', style: 'display:inline-flex;align-items:center;gap:6px;margin-right:12px' }, dot, text);
  const dot = (style) => h('span', { 'aria-hidden': 'true', style: `display:inline-block;width:12px;height:12px;border-radius:50%;border:2.5px solid var(--sea);${style}` });
  return h('section', { class: 'result-run', 'aria-labelledby': 'run-h', 'data-test': 'run-chart', style: 'margin-top:16px;padding-top:12px;border-top:1px solid var(--line)' },
    h('h4', { id: 'run-h', style: 'margin:0 0 4px;font-size:1rem' }, 'Each walk start to finish, by date'),
    box,
    h('p', { class: 'legend meta', style: 'margin:6px 0 0;font-size:.9375rem;display:flex;flex-wrap:wrap;gap:4px 0' },
      key(h('span', { 'aria-hidden': 'true', style: 'display:inline-block;width:22px;border-top:2px dashed var(--navy)' }), `Middle line${c.before && c.after ? ', before the change' : ''}: ${minWords(c.median)}`),
      c.verdict === 'no-mark' ? key(dot('background:var(--surface)'), 'A walk')
        : [key(dot('background:var(--surface)'), 'Before the change'), key(dot('background:var(--sea)'), 'After')],
      c.run.length && c.run.length < pts.length ? key(h('span', { 'aria-hidden': 'true', style: 'display:inline-block;width:16px;height:16px;border-radius:50%;border:2.5px solid var(--coral)' }), 'Outside the other side\'s range') : null),
    h('p', { id: 'run-words', 'data-test': 'run-verdict', style: 'margin:8px 0 0;font-size:1rem' }, runWords(c)),
    h('details', { class: 'result-run-points', style: 'margin-top:4px' },
      h('summary', { style: 'min-height:44px;padding:10px 0;box-sizing:border-box;cursor:pointer;font-weight:700' }, 'The walks in the chart, in words'),
      h('ol', { 'data-test': 'run-points', style: 'margin:0;padding-left:30px' },
        c.points.map((p) => h('li', {}, `${pointWords(p)}${side(p)}`))),
      pts.length < model.walks.length ? h('p', { class: 'meta' }, 'Walks stopped early or with the phone\'s clock moved are left out.') : null));
}
