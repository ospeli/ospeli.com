// The one-page monthly report for the clinic's owner (pilot pack P19, ospeli/ospeli#356; X2).
//   #/month-report               this month so far (in the first 7 days of a month: the month before)
//   #/month-report?month=YYYY-MM that month, on the site's own calendar
// Five parts on one A4 page: (1) the longest wait and where it is (the step, from the month's
// walks), (2) before and after the change a person marked on a walk map (the dated walk chart's
// mark, P5, read by the same run-chart rules), (3) patients seen and (4) left before being seen,
// per site and for both (P18's shared calculation, core/clinic-measures.js, so the Clinic day
// screen, this report and the owner's export say the same figures), with how patients felt beside
// (4) (ospeli/ospeli#408: one line per site of complaint, concern, compliment and feedback card
// counts, core/month-feedback.js, the same reads as the Feedback page; counts only, never a person,
// a role or a typed note), and (5) one action sentence a person types. Print waits for that sentence; the browser's own print makes the paper or the PDF.
//
// Where the sentence is kept: as an action on the shared action object (core/actions.js; source
// "Monthly report", id month-YYYYMM, core/month-report-actions.js), not as a controlled document
// (core/documents.js). The document register is for policies and procedures that are drafted,
// sent for review, approved and reviewed by a date; a month's one sentence has none of those steps,
// and no module opts in to the register yet. An action is what the sentence is: what is to be done
// next, by a role, checked later for whether it worked; it is saved in the event log, exported and
// audited like every other action. The rest of the report is counted again from the log each time.
//
// No AI: every figure is counted by fixed rules and the sentence is typed by a person, so the
// report reads and prints the same with AI helpers off. Measures flows, never people: steps,
// sites and roles only. Synthetic data only in this build.
import { h, setKids, redrawOnChange } from './ui.js';
import { deriveActions } from '../core/actions.js';
import { minWords } from '../core/durations.js';
import { roleById } from '../core/model.js';
import { chartPoints, markAt } from './result-chart.js';
import { runChart, runWords, median } from './result-run.js';
import { walksLongest, walkItems } from './result-data.js';
import { MONTH_REPORT_ACTIONS, REPORT_ROLES, reportSourceId, MONTH_NAMES, monthBounds, defaultMonth, shiftMonth } from '../core/month-report-actions.js';
import { monthMeasures, seenOf } from '../core/owner-export.js';
import { monthFeedback } from '../core/month-feedback.js';

// The month itself (monthBounds, defaultMonth) is the core's, so the owner's CSV (core/owner-export.js) covers the same dates.
export { MONTH_REPORT_ACTIONS, REPORT_ROLES, reportSourceId, monthBounds, defaultMonth, shiftMonth };
export const SENTENCE_MAX = 80; // the action object's title length (core/actions.js TITLE_MAX)
const MIN = 60e3;
const MONTH = /^([0-9]{4})-(0[1-9]|1[0-2])$/;
const msOf = (t) => (typeof t === 'number' ? t : Date.parse(t));
const siteDate = (t, offset) => new Date(msOf(t) + offset * MIN);

// A map's step list: the stored map keeps it as `today`; ospeli_maps_get answers it as today.steps.
const stepsOf = (m) => (Array.isArray(m?.today) ? m.today : m?.today?.steps || []);

const NO_RANGE = { walks: [] }; // no range from ospeli_maps_get: every walk usable unless its clock moved
const usableRec = (r) => r && r.startedAt && !r.clockMoved && !r.stoppedEarly;

// (1) The longest wait this month: of the waits that were a walk's longest (the Result page's own
// rule, walksLongest), the step with the longest typical (median) wait, on any walked map.
function longestOfMonth(maps, lo, hi) {
  let best = null;
  for (const m of maps) {
    const records = Array.isArray(m?.walks) ? m.walks : [];
    const list = stepsOf(m);
    const only = records.map((r, k) => (usableRec(r) && msOf(r.startedAt) >= lo && msOf(r.startedAt) < hi ? k + 1 : 0)).filter(Boolean);
    if (!only.length || !list.length) continue;
    const res = walksLongest(list, records, NO_RANGE, only);
    const groups = new Map();
    for (const w of res.walks.filter((x) => only.includes(x.n))) {
      for (const l of w.longest) {
        const g = groups.get(l.key) || { step: l.name, after: l.after || null, waits: [], atLeast: false };
        g.waits.push(l.waitSec); g.atLeast ||= !!l.atLeast;
        groups.set(l.key, g);
      }
    }
    for (const g of groups.values()) {
      const med = Math.round(median(g.waits));
      const cand = { map: m.title, mapId: m.id, step: g.step, after: g.after, medianSec: med, walks: g.waits.length, ofWalks: only.length, atLeast: g.atLeast };
      if (!best || med > best.medianSec || (med === best.medianSec && cand.walks > best.walks)) best = cand;
    }
  }
  if (!best) return null;
  const where = best.after ? `after “${best.after}”` : `before “${best.step}”`;
  return { ...best, where, words: `${best.atLeast ? 'at least ' : ''}${minWords(best.medianSec)} ${where}` };
}

// The parts of a Result model (result-view.js resultModel) that the dated walk chart reads: each
// walk's start-to-finish time as its bar adds it up (steps after the visit left out) and the mark.
function chartModel(m, records) {
  const list = stepsOf(m);
  const walks = records.map((r, i) => {
    const all = walkItems(list, r);
    const items = all.some((x) => !x.afterVisit) ? all.filter((x) => !x.afterVisit) : all;
    const sum = (k) => items.reduce((n, x) => n + (x[k] || 0), 0);
    return { n: i + 1, rec: r, usable: !r.clockMoved, elapsed: sum('waitSec') + sum('workSec') + sum('waitNotSeenSec') + sum('workNotSeenSec') };
  });
  return { walks, afterWalk: Math.min(m.changeAfterWalk, records.length) };
}

// (2) Before and after the change marked on each walk map, with the walks up to the month's end,
// read as the dated walk chart reads them (result-chart.js points and mark, result-run.js rules).
function beforeAfterOf(maps, hi) {
  const out = [];
  for (const m of maps) {
    if (!(Number.isInteger(m?.changeAfterWalk) && m.changeAfterWalk > 0)) continue;
    const all = Array.isArray(m.walks) ? m.walks : [];
    const records = all.filter((r) => r?.startedAt && msOf(r.startedAt) < hi);
    if (!records.length) continue;
    const model = chartModel(m, records);
    const at = markAt(model);
    const c = runChart(chartPoints(model), at);
    const side = (s) => { const xs = c.points.filter((p) => p.side === s).map((p) => p.sec); return { walks: xs.length, medianSec: xs.length ? Math.round(median(xs)) : null }; };
    out.push({ map: m.title, mapId: m.id, changeAt: at == null ? null : new Date(msOf(at)).toISOString(), afterWalk: model.afterWalk,
      before: side('before'), after: side('after'), verdict: c.verdict, verdictWords: runWords(c) });
  }
  return out;
}

// (5) The month's sentence: the newest action raised from this month's report that is not dropped.
function actionOf(events, month) {
  const id = reportSourceId(month);
  const mine = deriveActions(events).all.filter((a) => a.status !== 'dropped' && a.sources.some((s) => s.kind === 'report' && s.id === id));
  const a = mine.sort((x, y) => (x.createdAt < y.createdAt ? -1 : 1)).at(-1);
  return a ? { id: a.id, title: a.title, ownerRole: a.ownerRole, ownerName: roleById(a.ownerRole)?.name || a.ownerRole, status: a.status, createdAt: a.createdAt } : null;
}

// The five parts as plain data, from the event log and the walk maps alone; no clock of its own.
// events: the event log; month: 'YYYY-MM'; entities: places and sites; maps: the walk maps
// (the 'process-maps' setting's maps); now: the time it is read (only for "so far");
// offsetMinutes: the site clock (default: the first site's).
// Returns { month, label, from, to, partial, longestWait, beforeAfter: [], sites: [{ id, name, seen,
//   leftUnseen }], both: { seen, leftUnseen }, feedback: { sites: [...], all } (core/month-feedback.js),
//   action, ready } (ready: the sentence is there, so it prints).
export function monthReportData(events, { month, entities = [], maps = [], now = null, offsetMinutes = null } = {}) {
  const offset = offsetMinutes ?? (entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const b = monthBounds(month, offset);
  if (!b) throw new Error('month is YYYY-MM, for example 2026-11');
  const lo = Date.parse(b.from); const hi = Date.parse(b.to);
  const ms = monthMeasures(events || [], { month: b.month, entities, offsetMinutes: offset });
  const count = (m) => ({ seen: seenOf(m), leftUnseen: m?.leftUnseen || 0 });
  const sites = entities.filter((e) => e.type === 'site').map((s) => ({ id: s.id, name: s.name, ...count(ms.bySite[s.id]) }));
  const action = actionOf(events || [], b.month);
  const mapList = Array.isArray(maps) ? maps : [];
  return {
    month: b.month, label: b.label, from: b.from, to: b.to, offsetMinutes: offset,
    partial: now != null && msOf(now) < hi,
    longestWait: longestOfMonth(mapList, lo, hi),
    beforeAfter: beforeAfterOf(mapList, hi),
    sites, both: count(ms.both),
    feedback: monthFeedback(events || [], { month: b.month, entities, offsetMinutes: offset }),
    action, ready: !!action,
  };
}

// ---- the screen ----
const monthOfHash = () => { const q = /\?(.*)$/.exec(location.hash)?.[1] || ''; const m = new URLSearchParams(q).get('month'); return MONTH.test(m || '') ? m : null; };
const dayWords = (iso, offset) => { const d = siteDate(iso, offset); return `${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()].slice(0, 3)}`; };
const sentence = (s) => String(s || '').replace(/^\s*([a-z])/, (_, c) => c.toUpperCase());
let draft = { month: null, text: '' }; // what is typed, kept while the page redraws

export async function render(el, ctx) {
  const root = h('div', { class: 'mod-month-report' });
  el.append(root);
  let msg = '';
  let printNote = '';
  let busy = false;
  let editing = false;

  async function read() {
    const [events, entities, raw, gen, own] = await Promise.all([ctx.core.events(), ctx.core.listEntities(), ctx.core.getMeta('process-maps', null),
      ctx.core.getMeta('generator', null), ctx.core.getMeta('own-site', null)]);
    const offset = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    const month = monthOfHash() || defaultMonth(ctx.core.now(), offset);
    return { r: monthReportData(events, { month, entities, maps: raw?.maps || [], now: ctx.core.now(), offsetMinutes: offset }), place: gen?.hospital || own?.name || entities.find((e) => e.type === 'site')?.hospital || 'This site', now: ctx.core.now() };
  }

  async function save(r, text) {
    if (busy) return;
    const t = text.trim();
    if (t.length < 3) { msg = 'Type one sentence: what is to be done next.'; return load(); }
    busy = true;
    try {
      if (r.action) await ctx.run('ospeli_actions_update', { actionId: r.action.id, title: t });
      else await ctx.run('ospeli_actions_create', { title: t, ownerRole: ctx.role, source: { kind: 'report', id: reportSourceId(r.month) } });
      msg = ''; printNote = ''; editing = false; draft = { month: null, text: '' };
      ctx.toast?.('Saved. It is also on the list of actions.');
    } catch (err) { msg = `Not saved. ${sentence(err.message)}`; } finally { busy = false; }
    return load();
  }

  async function load() {
    let x;
    try { x = await read(); } catch (err) { setKids(root, h('p', { class: 'notice', role: 'alert' }, `Could not read the report. ${err.message}`)); return; }
    const { r, place, now } = x;
    const go = (m) => { location.hash = `#/month-report?month=${m}`; };
    const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Monthly report'), h('h1', {}, 'One page for the owner')));
    const nav = h('div', { class: 'mr-nav', role: 'group', 'aria-label': 'Month' },
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'mr-prev', onclick: () => go(shiftMonth(r.month, -1)) }, '‹ Month before'),
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'mr-next', disabled: !r.partial ? null : true, onclick: () => go(shiftMonth(r.month, 1)) }, 'Month after ›'));
    setKids(root, head, nav, sheet(r, place, now));
  }

  // How patients felt (#408): one plain line per site, counts only. Left out, and why, when nothing was recorded.
  function feelings(r) {
    const f = r.feedback;
    const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const cards = (c) => (c.cards ? `${c.cardsGood} of ${n(c.cards, 'feedback card', 'feedback cards')} good or very good` : 'no feedback cards');
    const body = f.all.records
      ? h('ul', { class: 'mr-feel' }, f.sites.map((s) => h('li', { 'data-feedback-site': s.id }, h('b', {}, s.name), ': ',
        s.records ? `${n(s.complaints, 'complaint', 'complaints')}, ${n(s.concerns, 'concern', 'concerns')}, ${n(s.compliments, 'compliment', 'compliments')}; ${cards(s)}.` : 'none recorded.')))
      : h('p', {}, `No patient feedback recorded on this device for ${r.label}, so there is nothing to count.`);
    return h('div', { class: 'mr-feelings', 'data-test': 'mr-feedback' }, h('p', { class: 'mr-feel-h' }, h('b', {}, 'How patients felt'), ' (feedback received this month, counts only)'), body);
  }

  function sheet(r, place, now) {
    const off = r.offsetMinutes;
    const may = REPORT_ROLES.includes(ctx.role);
    const part = (id, n, title, ...body) => h('section', { class: 'mr-part', 'data-part': id, 'aria-labelledby': `mr-h-${id}` }, h('h3', { id: `mr-h-${id}` }, h('span', { class: 'mr-n' }, `${n}`), ' ', title), ...body);
    const lw = r.longestWait;
    const longest = part('longest', 1, 'Longest wait, and where',
      lw ? [h('p', { class: 'mr-big' }, sentence(lw.words)), h('p', {}, `${lw.map}. The longest wait on ${lw.walks} of ${lw.ofWalks} ${lw.ofWalks === 1 ? 'walk' : 'walks'} this month; the time is the middle value (median) of those walks.`)]
        : h('p', {}, 'No walk this month. Walk a patient\'s visit (Process maps) to see where the time goes.'));
    const ba = part('before-after', 2, 'Before and after the change',
      r.beforeAfter.length ? h('ul', { class: 'mr-list' }, r.beforeAfter.map((c) => h('li', {},
        h('b', {}, c.map), `: changed on ${c.changeAt ? dayWords(c.changeAt, off) : 'a day not recorded'}. `,
        `Start to finish, before: ${c.before.medianSec != null ? `${minWords(c.before.medianSec)} (median of ${c.before.walks} ${c.before.walks === 1 ? 'walk' : 'walks'})` : 'no walk'}; `,
        `after: ${c.after.walks ? `${minWords(c.after.medianSec)} (median of ${c.after.walks} ${c.after.walks === 1 ? 'walk' : 'walks'})` : 'no walk yet'}. `,
        h('span', { class: 'mr-verdict' }, c.verdictWords))))
        : h('p', {}, 'No change marked on a walk map yet. Mark one on a walk\'s Result when you change the way the clinic works.'));
    const table = (id, n, title, key) => part(id, n, title,
      h('dl', { class: 'mr-sites' }, [...r.sites.map((s) => [s.id, s.name, s[key]]), ['both', r.sites.length === 2 ? 'Both sites' : 'All sites', r.both[key]]]
        .map(([sid, name, v]) => h('div', { 'data-site': sid }, h('dt', {}, name), h('dd', {}, String(v))))));
    const seen = table('seen', 3, 'Patients seen', 'seen');
    const left = table('left', 4, 'Left before being seen', 'leftUnseen');
    left.append(feelings(r));

    // (5) The sentence: typed and saved by a person; on paper only the saved words.
    const a = r.action;
    const kids = [];
    if (a && !editing) {
      kids.push(h('p', { class: 'mr-big mr-sentence', 'data-test': 'mr-saved' }, a.title),
        h('p', { class: 'meta' }, `Owner: ${a.ownerName}. Saved ${dayWords(a.createdAt, off)}; kept on the list of actions.`));
      if (may) kids.push(h('p', { class: 'mr-form' }, h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'mr-change', onclick: () => { editing = true; draft = { month: r.month, text: a.title }; load(); } }, 'Change the sentence')));
    } else if (may) {
      const text = draft.month === r.month ? draft.text : '';
      const box = h('input', { type: 'text', id: 'mr-sentence', maxlength: String(SENTENCE_MAX), value: text, autocomplete: 'off', 'aria-describedby': 'mr-sentence-hint',
        oninput: (e) => { draft = { month: r.month, text: e.target.value }; } });
      kids.push(h('div', { class: 'mr-form' },
        h('label', { for: 'mr-sentence' }, 'One sentence: what will be done next'),
        h('p', { class: 'meta', id: 'mr-sentence-hint' }, `At most ${SENTENCE_MAX} characters. What, never who: no names. For example "Open the second desk window at 08:15 on clinic mornings".`),
        box,
        h('p', {}, h('button', { type: 'button', class: 'btn', 'data-test': 'mr-save', onclick: () => save(r, box.value) }, 'Save the sentence')),
        msg ? h('p', { class: 'notice', role: 'alert' }, msg) : null));
    } else {
      kids.push(h('p', {}, `Not typed yet. The sentence is typed by the ${REPORT_ROLES.map((x) => roleById(x)?.name || x).join(', the ')}.`));
    }
    const action = part('action', 5, 'What we will do next', ...kids);

    const print = h('div', { class: 'mr-actions' },
      h('button', { type: 'button', class: 'btn', 'data-test': 'mr-print', 'aria-describedby': 'mr-print-note',
        onclick: () => { if (!r.ready) { printNote = 'Type and save the action sentence first (part 5). Then print.'; load(); return; } window.print(); } }, 'Print or save as PDF'),
      h('p', { class: printNote ? 'notice' : 'meta', id: 'mr-print-note', 'data-test': 'mr-print-note', role: printNote ? 'alert' : null },
        printNote || (r.ready ? 'Opens your browser\'s print: choose a printer, or "Save as PDF". One A4 page.' : 'Print opens once the action sentence (part 5) is saved.')));

    const period = r.partial ? `1 to ${dayWords(now, off)} ${r.label} (so far)` : r.label;
    return h('article', { class: 'mr-sheet', 'data-test': 'month-report', 'data-print-alone': '', 'aria-labelledby': 'mr-title' },
      h('header', { class: 'mr-head' },
        h('h2', { id: 'mr-title' }, `${place}: ${r.label}`),
        h('p', { class: 'meta' }, `Monthly report, ${period}. Counted on this device from what staff recorded; no AI is used.`)),
      h('div', { class: 'mr-grid' }, longest, ba, seen, left, action),
      h('p', { class: 'meta mr-foot' }, 'How this is counted: walks are timed by step and role, never by person. Patients seen: called in by a clinician, or closed as seen with no times. Left before being seen: arrived, then left. How patients felt: complaints, concerns, compliments and feedback cards by the day received, as on the Feedback page. Example settings, not standards.'),
      print);
  }

  await load();
  return redrawOnChange(ctx, () => { if (!busy) load(); });
}
