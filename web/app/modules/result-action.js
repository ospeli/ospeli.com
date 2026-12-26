// Finding → action → re-walk (pilot pack P3, ospeli/ospeli#326), on the Result tab of a walked map.
// One tap on the newest walk's longest wait opens a short form filled in from that step: what to do,
// the ROLE that owns it (picked from the list of roles, never a person), a due date and a "walk
// again" date (the action's check date). Nothing is raised until a person taps Create: then
// ospeli_actions_create, the core's shared action object, with the map step as its source
// (core/walk-actions.js). Once a person marks the change, the action shows that step's wait on the
// walks before the mark and, when the action is done, on the walks after it, each as a range (#386).
// Ospeli shows the difference; a person decides whether it worked. Steps and roles only: no person is named, timed or ranked.
import { h } from './ui.js';
import { waitWords, atLeastWait } from './result-words.js';
import { tiedWords } from '../core/durations.js';
import { endCount, SIDE_MIN, END_COUNT, NEITHER_APART } from './result-run.js';
import { roleById, siteRoles, PILOT_ROLES } from '../core/model.js';
import { commandByName } from '../core/command-registry.js';
import { walkSourceId, stepIdOfSource } from '../core/walk-actions.js';
import { CHECK_RESULTS, OPEN_STATES as OPEN, DUE_DAYS, AGAIN_DAYS, PILOT_DAYS, actionDates } from '../core/actions.js';
import { openDaysOf } from '../core/backup-age.js';

// The form's dates (#421) are the core's one rule (core/actions.js actionDates), shared with the
// monthly report's sentence (#423): walk again in 14 days or by the pilot's last day, whichever is
// earlier, and due a week on, always before the walk-again date. Example settings, not a standard.
export { DUE_DAYS, AGAIN_DAYS, PILOT_DAYS, actionDates };
const TITLE_MAX = 80;

// A step's wait on one walk of the Result model: its first time on that walk. null when it was not on the walk.
export function stepWait(walk, stepId) {
  const x = walk.items.find((y) => y.onList && y.stepId === stepId);
  if (!x) return null;
  return { sec: x.waitBeforeSec, words: x.waitNotSeenSec > 0 ? atLeastWait(x.waitBeforeSec) : waitWords(x.waitBeforeSec), notSeen: x.waitNotSeenSec > 0 };
}

// The longest waits the newest walk offers as an action: steps on the list, on a walk whose clock
// held. Every step tied for the longest wait, in walk order (#391), each once.
export function offersOf(model) {
  const w = model.walks[model.walks.length - 1];
  if (!w || !w.usable) return [];
  const seen = new Set();
  return w.pos.map((p) => w.items[p]).filter((y) => y.onList && walkSourceId(y.stepId) && !seen.has(y.stepId) && seen.add(y.stepId))
    .map((x) => ({ walk: w.n, stepId: x.stepId, name: x.name, wait: stepWait(w, x.stepId) }));
}
// The first of them (a single longest wait), or null.
export const offerOf = (model) => offersOf(model)[0] || null;
// The form's line: one longest wait, or the tied ones in the tie rule's words (core/durations.js).
export function offerLine(offers) {
  if (offers.length === 1) return `Longest wait on walk ${offers[0].walk}: ${offers[0].wait.words} before “${offers[0].name}”.`;
  return `Longest waits on walk ${offers[0].walk}, tied: ${tiedWords(offers.map((o) => ({ time: o.wait.words, place: `before “${o.name}”`, plain: !o.wait.notSeen })))}.`;
}

// Before and after for one action (#386): split at the change a person marked (model.afterWalk),
// the same rule as the dated run chart (result-chart.js), whenever the action was raised. Walks up
// to the mark are before, walks after it are after; each side is a range, lowest to highest, never
// one walk against one. With no mark there is nothing to compare. An action that is not done shows
// no after and takes no credit for a change another action made. Walks whose clock moved are left
// out, as on the chart. Pure: the model and the action only.
// Returns { mark, before, after, afterHeld, diff }: before/after are { walks, lo, hi, missing,
// notSeen } or null; afterHeld is true when the action is not done.
// Said once beside the action's before and after (#445 point 6): a step picked for its longest wait
// is often shorter on the next walk with nothing changed (regression to the mean).
export const LONGEST_CAUTION = 'An unusually long wait is often followed by a shorter one, with nothing changed.';
export function beforeAfter(model, action, stepId) {
  const mark = Number.isInteger(model.afterWalk) && model.afterWalk > 0 ? model.afterWalk : null;
  if (!mark) return { mark: null, before: null, after: null, afterHeld: false, diff: null };
  const side = (walks) => {
    const seen = walks.map((w) => ({ n: w.n, wait: stepWait(w, stepId) }));
    const on = seen.filter((x) => x.wait);
    if (!on.length) return { walks: [], lo: null, hi: null, missing: seen.map((x) => x.n), notSeen: false };
    const secs = on.map((x) => x.wait.sec);
    return { walks: on.map((x) => x.n), secs, lo: Math.min(...secs), hi: Math.max(...secs), missing: seen.filter((x) => !x.wait).map((x) => x.n), notSeen: on.some((x) => x.wait.notSeen) };
  };
  const usable = model.walks.filter((w) => w.usable);
  const before = side(usable.filter((w) => w.n <= mark));
  const afterHeld = action.status !== 'done';
  const after = afterHeld ? null : side(usable.filter((w) => w.n > mark));
  let diff = null;
  // The same rule as the before-and-after table and the dated chart (#445 point 6): no direction
  // under SIDE_MIN walks a side; from there the end count, said with its count.
  if (after && before.walks.length && after.walks.length && !before.notSeen && !after.notSeen) {
    const [nb, na] = [before.walks.length, after.walks.length];
    if (nb < SIDE_MIN || na < SIDE_MIN) {
      const b = Math.max(0, SIDE_MIN - nb); const a = Math.max(0, SIDE_MIN - na);
      diff = `Too few walks to compare: ${b && a ? `${b} more before the change and ${a} more after it` : b ? `${b} more before the change` : `${a} more after the change`}.`;
    } else {
      const e = endCount(before.secs, after.secs);
      diff = e.count >= END_COUNT
        ? `A signal worth a closer look: ${e.count} of the ${nb + na} walks sit outside the other side's range; the waits after the change were ${e.dir === 'down' ? 'shorter' : 'longer'}.`
        : !e.dir ? `No clear difference: ${NEITHER_APART}.` // #481 item 2
        : `No clear difference: ${e.count} of the ${nb + na} walks sit outside the other side's range; a signal needs ${END_COUNT}.`;
    }
  }
  return { mark, before, after, afterHeld, diff };
}

// Walks since the change (#384 r5): "Did it work?" waits for at least one. With a change mark, the
// walks after it; with none, the walks started after the action was marked done. null: cannot tell
// (no done time), so the date alone decides, as before.
export function walksSinceChange(model, action) {
  const mark = Number.isInteger(model.afterWalk) && model.afterWalk > 0 ? model.afterWalk : null;
  const after = (t) => (w) => !t || (w.rec?.startedAt && w.rec.startedAt > t);
  // A mark made before this action was raised (an earlier change) does not count its old walks.
  if (mark) return model.walks.filter((w) => w.n > mark).filter(after(action?.createdAt)).length;
  if (!action?.doneAt) return null;
  return model.walks.filter(after(action.doneAt)).length;
}

// "walk 3", "walks 1 to 5" (one run), or "walks 2, 3 and 6".
export function walksWords(ns) {
  if (ns.length === 1) return `walk ${ns[0]}`;
  if (ns.every((n, i) => !i || n === ns[i - 1] + 1)) return `walks ${ns[0]} to ${ns[ns.length - 1]}`;
  return `walks ${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`;
}
// One side in words: its walks and its wait, lowest to highest.
export function sideWords(label, s, stepName) {
  if (!s.walks.length) return `${label}: “${stepName}” was not on ${walksWords(s.missing)}.`;
  const range = s.lo === s.hi ? `${waitWords(s.lo)} wait` : `${waitWords(s.lo)} to ${waitWords(s.hi)} wait (lowest to highest)`;
  const some = s.notSeen ? ' Some of it was not seen, so it may have been longer.' : '';
  const miss = s.missing.length ? ` “${stepName}” was not on ${walksWords(s.missing)}.` : '';
  return `${label}, ${walksWords(s.walks)}: ${range}.${some}${miss}`;
}

// YYYY-MM-DD on this device's own calendar: a time's day, or days from now.
const ymdOf = (d) => { const two = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const dateIn = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return ymdOf(d); };
const dayWords = (ymd) => (ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

// The plain words under the dates when the walk-again date is after the pilot ends; '' otherwise.
export function pilotWords({ again, pilotEnd, firstWalk }) {
  if (!again || !pilotEnd || again <= pilotEnd) return '';
  return `${dayWords(again)} is after the pilot ends on ${dayWords(pilotEnd)} (four weeks from the first walk on this map, ${dayWords(firstWalk)}). The walk again and "Did it work?" would come after the pilot. You can pick an earlier date.`;
}
// The state in words; a Done tapped by a role other than the owner says which role (#384).
export const doneWords = (a) => (a.status === 'done' && a.doneByRole && a.doneByRole !== a.ownerRole ? `${a.statusName}, tapped by ${roleById(a.doneByRole)?.name || 'another role'}` : a.statusName);
// "Look at", never "Shorten" (#351 item 2): what the wait was for is the team's to find, so the title asks first.
export const titleFor = (name) => { const t = `Look at the wait before “${name}”`; return t.length <= TITLE_MAX ? t : `${t.slice(0, TITLE_MAX - 2)}…”`; };

const STYLE = `
.result-action { display: grid; gap: 10px; }
.result-action[hidden] { display: none; }
.result-action h3 { margin: 0; }
.result-action p { margin: 0; }
.result-action .ra-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.result-action .ra-item { border-left: 4px solid var(--sea); padding: 4px 0 4px 12px; display: grid; gap: 4px; overflow-wrap: anywhere; }
.result-action .meta, .result-action .ra-meta { font-size: 1rem; }
.result-action .ra-form { display: grid; gap: 10px; }
.result-action .ra-form label { display: grid; gap: 4px; font-weight: 700; }
.result-action .ra-form input, .result-action .ra-form select { font: inherit; min-height: 44px; padding: 6px 10px; border: 1.5px solid var(--line-strong); border-radius: 10px; background: var(--surface); color: var(--ink); width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; }
.result-action .ra-again-note { font-size: 1rem; border-left: 4px solid var(--mango); padding: 2px 0 2px 10px; overflow-wrap: anywhere; }
.result-action .ra-again-note[hidden] { display: none; }
.result-action .ra-dates { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
.result-action .btn { min-height: 44px; }
.result-action .ra-close { display: grid; gap: 6px; margin-top: 4px; }
.result-action .ra-btns { display: flex; flex-wrap: wrap; gap: 8px; }
.result-action .ra-btns .btn { min-width: 44px; }
@media print { .result-action .ra-btns { display: none; } }
.result-action .ra-pick { border: 0; margin: 0; padding: 0; display: grid; gap: 6px; min-width: 0; }
.result-action .ra-pick legend { font-weight: 700; padding: 0; margin-bottom: 4px; }
.result-action .ra-pick label { display: flex; align-items: center; gap: 10px; min-height: 44px; font-weight: 400; overflow-wrap: anywhere; cursor: pointer; }
.result-action .ra-pick input { width: 22px; height: 22px; min-height: 0; flex: none; margin: 0; accent-color: var(--sea); }
.ra-longest { font: inherit; color: inherit; background: none; border: 0; padding: 11px 0; margin: -11px 0; display: inline-block; max-width: 100%; text-align: left; cursor: pointer; overflow-wrap: anywhere; text-decoration: underline 2px var(--sea); text-underline-offset: 4px; }
.ra-longest::after { content: ' ›'; color: var(--sea); }
@media print { .result-action .ra-form, .result-action[hidden] { display: none; } .ra-longest { padding: 0; margin: 0; text-decoration: none; } .ra-longest::after { content: none; } }
`;
function ensureStyle() {
  if (document.getElementById('result-action-style')) return;
  document.head.append(h('style', { id: 'result-action-style' }, STYLE));
}

// The card, or null when this build offers no action commands. bars: the Result's bars card, whose
// newest longest-wait line becomes the tap. redraw(): draw the Result again.
export async function resultActionCard({ ctx, m, model, records, bars = null, redraw }) {
  if (!records || !model.walks.length || !commandByName('ospeli_actions_create')) return null;
  ensureStyle();
  let found = [];
  try {
    const out = await ctx.run('ospeli_actions_list', { status: 'all', sourceKind: 'walk', format: 'detailed', limit: 500 });
    const steps = new Set(m.today.steps.map((s) => s.id));
    found = out.actions.filter((a) => a.status !== 'dropped').map((a) => ({ a, stepId: a.sources.map((s) => (s.kind === 'walk' ? stepIdOfSource(s.id) : null)).find((id) => id && steps.has(id)) })).filter((x) => x.stepId);
  } catch { found = []; }
  const nameOf = (stepId) => m.today.steps.find((s) => s.id === stepId)?.name || 'this step';
  // The owner picker lists the site's own roles (a clinic's own setup: the polyclinic's, #405 item 4).
  let roleEnts = [];
  try { roleEnts = await ctx.core.listEntities('role'); } catch { roleEnts = []; }
  // The sites' open weekdays from an own set-up (null for the examples), so the offered dates fall on clinic days (#423 r5).
  let openDays = null;
  try { openDays = openDaysOf(await ctx.core.listEntities('site')); } catch { openDays = null; }

  const items = found.map(({ a, stepId }) => {
    const ba = beforeAfter(model, a, stepId);
    const meta = [`Owner: ${a.ownerRoleName || roleById(a.ownerRole)?.name || 'not set'}`, a.dueDate ? `Due ${dayWords(a.dueDate)}` : null, a.checkBy ? `Walk again by ${dayWords(a.checkBy)}` : null, doneWords(a)].filter(Boolean).join(' · ');
    const name = nameOf(stepId);
    let beforeLine; let afterLine = null;
    if (!ba.mark) beforeLine = 'Mark the change to compare.';
    else {
      beforeLine = ba.before.walks.length || ba.before.missing.length ? sideWords('Before the change', ba.before, name) : 'Before the change: no walk.';
      if (ba.afterHeld) afterLine = 'No after yet: this action is not done.';
      else if (!ba.after.walks.length && !ba.after.missing.length) afterLine = `Not walked since the change yet.${a.checkBy ? ` Walk again by ${dayWords(a.checkBy)}.` : ''}`;
      else afterLine = sideWords('After the change', ba.after, name);
    }
    return h('li', { class: 'ra-item', 'data-test': 'ra-item', 'data-action': a.id },
      h('b', {}, a.title),
      h('span', { class: 'ra-meta meta' }, meta),
      h('span', { 'data-test': 'ra-before' }, beforeLine),
      afterLine ? h('span', { 'data-test': 'ra-after' }, afterLine) : null,
      ba.diff ? h('span', { class: 'meta', 'data-test': 'ra-diff' }, `${ba.diff} ${LONGEST_CAUTION} Ospeli shows the difference; a person decides whether it worked.`) : null,
      closeRow(a));
  });

  // Closing the action (#384): the owner role taps "Done" when the work is finished; once the
  // walk-again date has come (or when there is none), a person taps whether it worked. Both are a
  // person's taps through the commands (ospeli_actions_status, ospeli_actions_check), logged with the
  // role. Nothing here is suggested or done by itself, and none of it needs AI.
  function closeRow(a) {
    const msg = h('span', { class: 'meta', role: 'status', 'data-test': 'ra-close-msg' });
    const act = async (btn, name, input, said) => {
      btn.disabled = true;
      try { await ctx.run(name, input); ctx.toast?.(said); await redraw(); } catch (err) { msg.textContent = `Not saved. ${err?.message || ''}`; btn.disabled = false; }
    };
    if (OPEN.includes(a.status)) {
      const done = h('button', { type: 'button', class: 'btn', 'data-test': 'ra-done', 'data-cmd': 'ospeli_actions_status', 'aria-label': `Done: ${a.title}`,
        onclick: () => act(done, 'ospeli_actions_status', { actionId: a.id, status: 'done', expectedState: a.status }, 'Marked done. Walk again by the date, then say whether it worked.') }, 'Done');
      return h('div', { class: 'ra-close' }, h('span', {}, 'When the work is finished, tap Done.'), h('div', { class: 'ra-btns' }, done), msg);
    }
    if (a.status !== 'done') return null;
    if (a.checkResult) {
      return h('span', { 'data-test': 'ra-checked' }, `Did it work: ${CHECK_RESULTS[a.checkResult] || a.checkResult}. A person recorded it.`);
    }
    if (a.checkBy && !a.checkDue) return h('span', { 'data-test': 'ra-check-wait' }, `Done. Walk again by ${dayWords(a.checkBy)}, then say whether it worked.`);
    // No walk since the change yet (#384 r5): walk again first; "Did it work?" comes after one.
    if (walksSinceChange(model, a) === 0) return h('span', { 'data-test': 'ra-check-first' }, 'Walk again first: no walk since the change yet. Then say whether it worked.');
    const pick = ([id, label]) => {
      const b = h('button', { type: 'button', class: 'btn btn-ghost', 'data-result': id, 'data-cmd': 'ospeli_actions_check',
        onclick: () => act(b, 'ospeli_actions_check', { actionId: a.id, result: id }, `Recorded: ${CHECK_RESULTS[id]}.`) }, label);
      return b;
    };
    return h('div', { class: 'ra-close', 'data-test': 'ra-check', role: 'group', 'aria-label': `Did it work? ${a.title}` },
      h('span', {}, 'Did it work? Look at the walk again, then tap one. You decide.'),
      h('div', { class: 'ra-btns' }, [['worked', 'Worked'], ['partly', 'Partly'], ['did-not', 'Did not work']].map(pick)), msg);
  }

  const all = offersOf(model);
  const openFor = (stepId) => found.some((x) => x.stepId === stepId && ['open', 'in-progress'].includes(x.a.status));
  // Every tied step with no open action yet is offered; the person picks one (#391).
  const offers = all.filter((o) => !openFor(o.stepId));
  const showOffer = offers.length > 0;
  // One tap on the longest wait: the newest walk's longest-wait line under its bar becomes the
  // button, underlined like a link, with a 44 px tap area that takes no extra room (the Result is no
  // longer than before). Its words are not changed; a screen reader hears "Make it an action".
  // Without the bars, one slim button in the card instead.
  // With no action yet the card itself stays hidden until the form opens.
  const card = h('section', { class: `result-action${items.length ? ' card' : ''}`, 'aria-label': 'Actions from these walks', 'data-test': 'result-action', ...(items.length ? {} : { hidden: true }) },
    items.length ? h('h3', {}, 'Actions from these walks') : null);
  // The one action done from these walks, for the answer at the top (process.js): what was changed.
  const done = found.filter(({ a, stepId }) => { const ba = beforeAfter(model, a, stepId); return a.status === 'done' && ba.mark && !ba.afterHeld && model.walks.some((w) => w.rec?.startedAt > a.doneAt); });
  if (done.length === 1) card.changed = done[0].a.title;
  if (items.length) card.append(h('ul', { class: 'ra-list' }, items));
  if (!showOffer) return items.length ? card : null;

  const line = offerLine(all);
  const lines = bars ? bars.querySelectorAll('[data-test="bar-longest"]') : [];
  // Folded bars (result-view.js, 8 walks or more with a change marked): a button in the card, never a tap nobody can see.
  const onBar = bars?.querySelector('[data-test="bars-all"]') ? null : lines[lines.length - 1] || null;
  let opener;
  if (onBar) {
    opener = h('button', { type: 'button', class: 'ra-longest', 'data-test': 'result-action-open', 'aria-label': `${onBar.textContent} Make it an action.`, onclick: () => openForm() });
    opener.append(...onBar.childNodes);
    onBar.append(opener);
  } else {
    opener = h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'result-action-open', 'aria-label': `Make the longest wait an action. ${line}`, onclick: () => openForm() }, 'Make the longest wait an action');
    card.append(opener); card.hidden = false;
  }
  const closeForm = (form) => { form.remove(); if (!items.length && onBar) card.hidden = true; if (!onBar) card.append(opener); opener.focus(); };

  function openForm() {
    const title = h('input', { type: 'text', id: 'ra-title', 'data-test': 'ra-title', maxlength: String(TITLE_MAX), required: true });
    // One step: it is the step. Tied steps: none is picked and no title is written until the person
    // picks one (#391); picking fills the title, which they can still change.
    let offer = offers.length === 1 ? offers[0] : null;
    if (offer) title.value = titleFor(offer.name);
    const pick = offers.length > 1 ? h('fieldset', { class: 'ra-pick', 'data-test': 'ra-pick' },
      h('legend', {}, 'Which wait? Pick one'),
      ...offers.map((o) => h('label', {}, h('input', { type: 'radio', name: 'ra-pick', value: o.stepId, onchange: () => {
        const was = offer ? titleFor(offer.name) : '';
        offer = o;
        if (!title.value.trim() || title.value === was) title.value = titleFor(o.name);
        msg.textContent = '';
      } }), `“${o.name}” (${o.wait.words})`))) : null;
    const owner = h('select', { id: 'ra-owner', 'data-test': 'ra-owner' }, siteRoles(roleEnts, ctx.role, ctx.pilot ? PILOT_ROLES : null).map((r) => h('option', { value: r.id, ...(r.id === ctx.role ? { selected: true } : {}) }, r.name)));
    const today = dateIn(0);
    const starts = (records || []).map((r) => new Date(r?.startedAt)).filter((d) => Number.isFinite(+d)).sort((a, b) => a - b);
    const firstWalk = starts.length ? ymdOf(starts[0]) : null;
    const offered = actionDates({ today, firstWalk, openDays });
    const due = h('input', { type: 'date', id: 'ra-due', 'data-test': 'ra-due', min: today, value: offered.due });
    const againNote = h('p', { class: 'ra-again-note', id: 'ra-again-note', 'data-test': 'ra-again-note', 'aria-live': 'polite' });
    const again = h('input', { type: 'date', id: 'ra-again', 'data-test': 'ra-again', min: today, value: offered.again, 'aria-describedby': 'ra-again-note' });
    const sayPilot = () => { const w = pilotWords({ again: again.value, pilotEnd: offered.pilotEnd, firstWalk }); againNote.textContent = w; againNote.hidden = !w; };
    again.addEventListener('input', sayPilot); again.addEventListener('change', sayPilot);
    sayPilot();
    const msg = h('p', { class: 'meta', role: 'status', 'data-test': 'ra-msg' });
    let notAName = false;
    const create = h('button', { type: 'button', class: 'btn', 'data-test': 'result-action-create', 'data-cmd': 'ospeli_actions_create', onclick: async () => {
      if (!offer) { msg.textContent = 'Pick which wait the action is for first.'; pick?.querySelector('input')?.focus(); return; }
      create.disabled = true;
      try {
        await ctx.run('ospeli_actions_create', { title: title.value.trim(), ownerRole: owner.value, source: { kind: 'walk', id: walkSourceId(offer.stepId) },
          ...(due.value ? { dueDate: due.value } : {}), ...(again.value ? { checkBy: again.value } : {}), ...(notAName ? { notAName: true } : {}) });
        ctx.toast?.('Action created. Walk again by the date to see before and after.');
        await redraw();
      } catch (err) {
        // Text that may hold a name is asked about once: a person says it is not a name and taps again.
        if (err?.detail?.confirm === 'notAName' && !notAName) { notAName = true; msg.textContent = `${err.message} If it is not a name, tap Create action again.`; } else msg.textContent = `Not saved. ${err?.message || ''}`;
        create.disabled = false;
      }
    } }, 'Create action');
    const form = h('div', { class: 'ra-form', 'data-test': 'result-action-form' },
      h('h3', {}, 'Act on the longest wait'),
      h('p', { 'data-test': 'ra-offer-line' }, line),
      pick,
      h('label', { for: 'ra-title' }, 'What to do', title),
      h('label', { for: 'ra-owner' }, 'Owner (a role, not a person)', owner),
      h('div', { class: 'ra-dates' }, h('label', { for: 'ra-due' }, 'Due by', due), h('label', { for: 'ra-again' }, 'Walk again by', again)),
      againNote,
      msg,
      h('div', { class: 'form-actions' }, create,
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'result-action-cancel', onclick: () => closeForm(form) }, 'Cancel')));
    if (card.querySelector('[data-test="result-action-form"]')) return;
    if (!onBar) opener.remove();
    card.append(form); card.classList.add('card'); card.hidden = false;
    (pick ? pick.querySelector('input') : title).focus();
  }
  return card;
}
