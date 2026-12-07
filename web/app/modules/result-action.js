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
import { roleById, siteRoles } from '../core/model.js';
import { commandByName } from '../core/commands.js';
import { walkSourceId, stepIdOfSource } from '../core/walk-actions.js';
import { CHECK_RESULTS, OPEN_STATES as OPEN } from '../core/actions.js';

// The form's dates (#421), an offer a person can change: walk again in 14 days or by the pilot's last
// day, whichever is earlier, and due a week on, always before the walk-again date. The pilot plan
// raises the action in week 2 and walks again in week 4 of four, so the walk again and "Did it work?"
// come inside the pilot. The pilot's four weeks run from the first walk on the map (week 1 is the
// baseline walks). Example settings, not a standard.
export const DUE_DAYS = 7;
export const AGAIN_DAYS = 14;
export const PILOT_DAYS = 28;
const TITLE_MAX = 80;

// A step's wait on one walk of the Result model: its first time on that walk. null when it was not on the walk.
export function stepWait(walk, stepId) {
  const x = walk.items.find((y) => y.onList && y.stepId === stepId);
  if (!x) return null;
  return { sec: x.waitBeforeSec, words: x.waitNotSeenSec > 0 ? atLeastWait(x.waitBeforeSec) : waitWords(x.waitBeforeSec), notSeen: x.waitNotSeenSec > 0 };
}

// The longest wait the newest walk offers as an action: a step on the list, on a walk whose clock held.
export function offerOf(model) {
  const w = model.walks[model.walks.length - 1];
  if (!w || !w.usable) return null;
  const x = w.pos.map((p) => w.items[p]).find((y) => y.onList && walkSourceId(y.stepId));
  if (!x) return null;
  return { walk: w.n, stepId: x.stepId, name: x.name, wait: stepWait(w, x.stepId) };
}

// Before and after for one action (#386): split at the change a person marked (model.afterWalk),
// the same rule as the dated run chart (result-chart.js), whenever the action was raised. Walks up
// to the mark are before, walks after it are after; each side is a range, lowest to highest, never
// one walk against one. With no mark there is nothing to compare. An action that is not done shows
// no after and takes no credit for a change another action made. Walks whose clock moved are left
// out, as on the chart. Pure: the model and the action only.
// Returns { mark, before, after, afterHeld, diff }: before/after are { walks, lo, hi, missing,
// notSeen } or null; afterHeld is true when the action is not done.
export function beforeAfter(model, action, stepId) {
  const mark = Number.isInteger(model.afterWalk) && model.afterWalk > 0 ? model.afterWalk : null;
  if (!mark) return { mark: null, before: null, after: null, afterHeld: false, diff: null };
  const side = (walks) => {
    const seen = walks.map((w) => ({ n: w.n, wait: stepWait(w, stepId) }));
    const on = seen.filter((x) => x.wait);
    if (!on.length) return { walks: [], lo: null, hi: null, missing: seen.map((x) => x.n), notSeen: false };
    const secs = on.map((x) => x.wait.sec);
    return { walks: on.map((x) => x.n), lo: Math.min(...secs), hi: Math.max(...secs), missing: seen.filter((x) => !x.wait).map((x) => x.n), notSeen: on.some((x) => x.wait.notSeen) };
  };
  const usable = model.walks.filter((w) => w.usable);
  const before = side(usable.filter((w) => w.n <= mark));
  const afterHeld = action.status !== 'done';
  const after = afterHeld ? null : side(usable.filter((w) => w.n > mark));
  let diff = null;
  if (after && before.walks.length && after.walks.length && !before.notSeen && !after.notSeen) {
    diff = after.hi < before.lo ? 'Every walk after the change had a shorter wait than every walk before it.'
      : after.lo > before.hi ? 'Every walk after the change had a longer wait than every walk before it.'
        : 'The waits before and after the change overlap.';
  }
  return { mark, before, after, afterHeld, diff };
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
const plusDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dayWords = (ymd) => (ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

// The dates the form offers (#421). today and firstWalk (the map's first walk day, or null) as
// YYYY-MM-DD. Walk again in AGAIN_DAYS, or on the pilot's last day when that comes first and is still
// ahead; due DUE_DAYS on, and before the walk-again date. afterPilot: the offered walk-again date is
// after the pilot ends (raised on its last day or later). Pure.
export function actionDates({ today, firstWalk = null }) {
  const pilotEnd = firstWalk ? plusDays(firstWalk, PILOT_DAYS - 1) : null;
  let again = plusDays(today, AGAIN_DAYS);
  if (pilotEnd && pilotEnd > today && pilotEnd < again) again = pilotEnd;
  const weekOn = plusDays(today, DUE_DAYS);
  const due = weekOn < again ? weekOn : plusDays(again, -1);
  return { due, again, pilotEnd, afterPilot: !!pilotEnd && again > pilotEnd };
}
// The plain words under the dates when the walk-again date is after the pilot ends; '' otherwise.
export function pilotWords({ again, pilotEnd, firstWalk }) {
  if (!again || !pilotEnd || again <= pilotEnd) return '';
  return `${dayWords(again)} is after the pilot ends on ${dayWords(pilotEnd)} (four weeks from the first walk on this map, ${dayWords(firstWalk)}). The walk again and "Did it work?" would come after the pilot. You can pick an earlier date.`;
}
export const titleFor = (name) => { const t = `Shorten the wait before “${name}”`; return t.length <= TITLE_MAX ? t : `${t.slice(0, TITLE_MAX - 2)}…”`; };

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

  const items = found.map(({ a, stepId }) => {
    const ba = beforeAfter(model, a, stepId);
    const meta = [`Owner: ${a.ownerRoleName || roleById(a.ownerRole)?.name || 'not set'}`, a.dueDate ? `Due ${dayWords(a.dueDate)}` : null, a.checkBy ? `Walk again by ${dayWords(a.checkBy)}` : null, a.statusName].filter(Boolean).join(' · ');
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
      ba.diff ? h('span', { class: 'meta', 'data-test': 'ra-diff' }, `${ba.diff} Ospeli shows the difference; a person decides whether it worked.`) : null,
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
    const pick = ([id, label]) => {
      const b = h('button', { type: 'button', class: 'btn btn-ghost', 'data-result': id, 'data-cmd': 'ospeli_actions_check',
        onclick: () => act(b, 'ospeli_actions_check', { actionId: a.id, result: id }, `Recorded: ${CHECK_RESULTS[id]}.`) }, label);
      return b;
    };
    return h('div', { class: 'ra-close', 'data-test': 'ra-check', role: 'group', 'aria-label': `Did it work? ${a.title}` },
      h('span', {}, 'Did it work? Look at the walk again, then tap one. You decide.'),
      h('div', { class: 'ra-btns' }, [['worked', 'Worked'], ['partly', 'Partly'], ['did-not', 'Did not work']].map(pick)), msg);
  }

  const offer = offerOf(model);
  const openFor = (stepId) => found.some((x) => x.stepId === stepId && ['open', 'in-progress'].includes(x.a.status));
  const showOffer = offer && !openFor(offer.stepId);
  // One tap on the longest wait: the newest walk's longest-wait line under its bar becomes the
  // button, underlined like a link, with a 44 px tap area that takes no extra room (the Result is no
  // longer than before). Its words are not changed; a screen reader hears "Make it an action".
  // Without the bars, one slim button in the card instead.
  // With no action yet the card itself stays hidden until the form opens.
  const card = h('section', { class: `result-action${items.length ? ' card' : ''}`, 'aria-label': 'Actions from these walks', 'data-test': 'result-action', ...(items.length ? {} : { hidden: true }) },
    items.length ? h('h3', {}, 'Actions from these walks') : null);
  if (items.length) card.append(h('ul', { class: 'ra-list' }, items));
  if (!showOffer) return items.length ? card : null;

  const line = `Longest wait on walk ${offer.walk}: ${offer.wait.words} before “${offer.name}”.`;
  const lines = bars ? bars.querySelectorAll('[data-test="bar-longest"]') : [];
  const onBar = lines[lines.length - 1] || null;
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
    title.value = titleFor(offer.name);
    const owner = h('select', { id: 'ra-owner', 'data-test': 'ra-owner' }, siteRoles(roleEnts, ctx.role).map((r) => h('option', { value: r.id, ...(r.id === ctx.role ? { selected: true } : {}) }, r.name)));
    const today = dateIn(0);
    const starts = (records || []).map((r) => new Date(r?.startedAt)).filter((d) => Number.isFinite(+d)).sort((a, b) => a - b);
    const firstWalk = starts.length ? ymdOf(starts[0]) : null;
    const offered = actionDates({ today, firstWalk });
    const due = h('input', { type: 'date', id: 'ra-due', 'data-test': 'ra-due', min: today, value: offered.due });
    const againNote = h('p', { class: 'ra-again-note', id: 'ra-again-note', 'data-test': 'ra-again-note', 'aria-live': 'polite' });
    const again = h('input', { type: 'date', id: 'ra-again', 'data-test': 'ra-again', min: today, value: offered.again, 'aria-describedby': 'ra-again-note' });
    const sayPilot = () => { const w = pilotWords({ again: again.value, pilotEnd: offered.pilotEnd, firstWalk }); againNote.textContent = w; againNote.hidden = !w; };
    again.addEventListener('input', sayPilot); again.addEventListener('change', sayPilot);
    sayPilot();
    const msg = h('p', { class: 'meta', role: 'status', 'data-test': 'ra-msg' });
    let notAName = false;
    const create = h('button', { type: 'button', class: 'btn', 'data-test': 'result-action-create', 'data-cmd': 'ospeli_actions_create', onclick: async () => {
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
    title.focus();
  }
  return card;
}
