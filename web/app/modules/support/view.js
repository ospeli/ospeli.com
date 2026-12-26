// Cleaning and transport: the screens. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
//   #/support/jobs   My team's jobs (porter, cleaner): the next job and one big button
//   #/support/board  Task board (supervisor, patient flow coordinator, wards): every open job by area
//   #/support/ask    Ask for help (charge nurse): a job in a few taps; #/support/ask/<ward id> preselects the ward
//   #/support/audit  Cleaning audit (supervisor on a phone; others may read the results)
//   #/support/linen  Linen and meals (cleaner, ward: count linen, ask for a top-up, record meals;
//                    supervisor: what is under level, at zero, waiting, and meal waste by ward)
// The role decides which screens it has and which opens first. Measures jobs and waits, never people.
import { h, setKids, fmtWait, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/command-registry.js';
import { proposalsCard } from '../proposals.js';
import { TASK_RULES, auditsLeftOutWords, defaultPriority, urgentWords } from './logic.js';
import { CHECK_TIMES } from '../../core/kit.js';
import { TITLES, screensFor, shownOn } from './screens.js';
import { phoneOnItsOwn } from '../../core/site.js';
import { siteDate } from '../../core/site-clock.js';

const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (ids) => ids.map((r) => roleById(r)?.name || r).join(', ');
const TEAM_OF_ROLE = { porter: 'transport', cleaner: 'cleaning' };
const ORDINAL = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];
const ordinal = (n) => ORDINAL[n - 1] || `Number ${n}`;
const minsSince = (iso, now) => Math.max(0, Math.round((Date.parse(now) - Date.parse(iso)) / 60000));
const fmtKpi = (k) => (k.value == null ? 'None yet' : k.unit === '%' ? `${Math.round(k.value)}%` : `${Math.round(k.value)} min`);
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const UNDO_MS = 10e3; // "Undo" stays on the confirmation line this long after a start
const LOCK_MS = 5e3; // the done button cannot be tapped this long after a start (a second tap is not a finish)
const HOLD_MS = 2e3; // a redraw waits at most this long for a press on the big button to lift
// The person who does a team's jobs, for "tell the cleaner in person" (ospeli/ospeli#443).
const DOER_OF_TEAM = { cleaning: 'cleaner', transport: 'porter' };

// A phone on its own (ospeli/ospeli#443, the January pilot): the site's own set-up (the P23 marker,
// read as the clinic pages read it) and no link to a site server, the test the monthly report uses.
// A job asked on such a phone stays on it: the weekly file carries walks and clinic taps only.
const onItsOwn = (ctx) => phoneOnItsOwn(ctx); // core/site.js

// Remembered on this device only (a task id or a place id, kept in this browser, never sent, never
// about a person): the job this phone took, so its card stays on top when the app is opened again,
// and the place this device last asked from.
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* still works for this visit */ } },
};
let mine = store.get('ospeli-support-mine');
// When this phone took `mine` (for Undo and the done-button pause). Kept with `mine`, so a reload
// inside the Undo window still offers Undo (#435 item 2); a reload after it shows none, as before.
let tookAt = mine ? Number(store.get('ospeli-support-took')) || 0 : 0;

export async function render(el, ctx) {
  await moduleStyle('support');
  el.classList.add('mod-support');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const places = await ctx.run('ospeli_support_places', { limit: 500 });
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Cleaning and transport'), h('h1', {}, TITLES[screen])));
  if (!places.wards.length && !places.departments.length) {
    el.append(h('div', { class: 'mod-support sup' }, head), h('div', { class: 'card notice' }, h('p', {}, 'No hospital is loaded on this device. Load Example General Hospital on the ', h('a', { href: '#/data' }, 'Data and audit'), ' page.')));
    return null;
  }
  const names = placeNames(places);
  const alone = await onItsOwn(ctx);
  const tabs = screens.length > 1 ? h('nav', { class: 'sup-tabs', 'aria-label': 'Cleaning and transport' },
    screens.map((s) => h('a', { href: `#/support/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s]))) : null;
  const view = { jobs: jobsScreen, board: boardScreen, ask: askScreen, audit: auditScreen, linen: linenScreen }[screen](ctx, { places, names, alone });
  // The shell moves the page's children into <main>, so the module's class goes on its own wrapper too.
  el.append(h('div', { class: 'mod-support sup', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, view.el));
  await view.load();
  // On a phone the screens are one row that scrolls sideways (as in Stores, #113): bring this screen's tab into the row.
  const cur = tabs?.querySelector('[aria-current="page"]');
  if (cur) requestAnimationFrame(() => { if (tabs.scrollWidth > tabs.clientWidth) tabs.scrollLeft = Math.max(0, cur.offsetLeft - tabs.offsetLeft - 8); });

  const off = redrawOnChange(ctx, () => view.load());
  const tick = setInterval(() => view.load(), 60e3); // keep the waits fresh
  return () => { off(); clearInterval(tick); view.stop?.(); };
}

// id -> plain name, for wards, beds ("Ward A1 (acute medicine), Bed 04") and departments.
function placeNames(places) {
  const m = new Map();
  for (const w of places.wards) { m.set(w.id, w.name); for (const b of w.beds) m.set(b.id, `${w.name}, ${b.name}`); }
  for (const d of places.departments) m.set(d.id, d.name);
  return m;
}
function placeSelect(id, places, { blank }) {
  return h('select', { id, 'data-test': id },
    h('option', { value: '' }, blank),
    places.wards.length ? h('optgroup', { label: 'Wards' }, places.wards.map((w) => new Option(w.name, w.id))) : null,
    h('optgroup', { label: 'Departments' }, places.departments.map((d) => new Option(d.name, d.id))));
}

// Why a job is first in its queue, in words that keep a ward's urgent ask apart from a job the
// people who balance the work moved up (overview.marks). A spill or safety job says so ("Urgent:
// spill"), so the words give the reason without claiming who asked (P17).
function markChip(t, marks) {
  const m = marks?.[t.id] || (t.priority === 'urgent' ? 'asked-urgent' : null);
  if (m === 'do-next') return h('span', { class: 'chip sup-next', 'data-mark': 'do-next' }, 'Do this next');
  if (m === 'asked-urgent') return h('span', { class: 'chip sup-urgent', 'data-mark': 'asked-urgent' }, urgentWords(t.kind, t.detail));
  return null;
}
// One job, the way every screen shows it: what, where (and where to), how long it has waited, and
// the facts that change what a person does: handed back, and for a bed clean, a patient waiting.
function jobFacts(t, now, info = {}) {
  const wait = minsSince(t.requestedAt, now);
  const waitText = t.state === 'started' ? `${t.stateName}${t.startedAt && minsSince(t.startedAt, now) ? ` for ${fmtWait(minsSince(t.startedAt, now))}` : ': just started'}`
    : wait < 1 ? 'Just now' : `Waiting ${fmtWait(wait)}`;
  const demand = t.kind === 'bed-clean' ? info.demand?.get(t.wardId) : null;
  return [
    h('p', { class: 'sup-what' }, h('b', {}, t.kindName), t.detail ? h('span', { class: 'chip' }, t.detail) : null, markChip(t, info.marks)),
    h('p', { class: 'sup-where' }, t.toLocationName ? [h('span', {}, 'From '), h('b', {}, t.locationName), h('span', {}, ' to '), h('b', {}, t.toLocationName)] : h('b', {}, t.locationName)),
    h('p', { class: `sup-wait${t.state === 'started' ? ' is-started' : ''}`, 'data-test': 'wait' }, waitText),
    t.state === 'requested' && t.releases ? h('p', { class: 'sup-fact', 'data-test': 'handed-back' }, `Handed back: ${lower(t.lastReleaseReason || 'no reason given')}`) : null,
    demand?.patientsWaiting ? h('p', { class: 'sup-fact', 'data-test': 'bed-demand' }, `${demand.patientsWaiting} ${demand.patientsWaiting === 1 ? 'patient is' : 'patients are'} waiting for a bed on this ward`) : null,
  ];
}
// #209 item 2: Ospeli holds no patient, so a patient move names a place. The bed may hold someone else
// by the time the porter comes, so the job card says to check. Words only; nothing is stored.
const moveCheck = (t) => (t.kind === 'patient-move' ? h('p', { class: 'sup-hint sup-move-check', 'data-test': 'move-check' },
  'Ospeli does not know who the patient is. Check with the ward or department who is going and what they need for the move.') : null);
const demandMap = (ov) => new Map((ov?.bedDemand || []).map((d) => [d.wardId, d]));

// Run one task command for a person, safely: a second tap while the first runs does nothing, and
// expectedState makes the command refuse a job someone else changed meanwhile.
function taskActions(ctx, reload) {
  let busy = false;
  return async function act(cmd, t, extra = {}, words, onDone = null) {
    if (busy) return null;
    busy = true;
    try {
      const out = await ctx.run(cmd, { taskId: t.id, expectedState: t.state, ...extra });
      if (words) ctx.toast(`${words}: ${t.kindName}, ${t.locationName}`);
      if (onDone) onDone(out);
      return out;
    } catch (err) {
      ctx.toast(`Not saved. ${err.message}`);
      return null;
    } finally {
      busy = false;
      await reload();
    }
  };
}
// Hand a started job back to the queue: one tap per reason.
function handBack(t, reasons, act, { label = 'Hand back this job', onDone = null } = {}) {
  return h('details', { class: 'sup-handback', 'data-test': 'hand-back' }, h('summary', {}, label),
    h('p', { class: 'meta' }, 'It goes back in the queue in its old place. Why?'),
    h('div', { class: 'sup-reasons' }, reasons.map((r) => h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_tasks_release', 'data-release': r,
      onclick: () => act('ospeli_tasks_release', t, { reason: r }, 'Handed back', onDone) }, r))));
}

// ---------------------------------------------------------------- My team's jobs (phone)
function jobsScreen(ctx, { alone = false } = {}) {
  const team = TEAM_OF_ROLE[ctx.role];
  const box = h('div', { class: 'sup-jobs' });
  const ui = { confirm: null }; // the waiting job this person asked to take instead, waiting for "Yes"
  let data = null;
  let timer = null;
  let pressedAt = 0; // when a finger or pointer went down on the big button (0: none)
  let heldDraw = false; // a redraw waits for it to lift, at most HOLD_MS
  const load = async () => {
    const [list, kinds, ov] = await Promise.all([
      ctx.run('ospeli_tasks_list', { team, limit: 200 }), ctx.run('ospeli_tasks_kinds', {}), ctx.run('ospeli_support_overview', { days: 7, format: 'short' })]);
    data = { list, kinds: new Map(kinds.kinds.map((k) => [k.id, k])), releaseReasons: kinds.releaseReasons, teamName: kinds.teams.find((x) => x.id === team)?.name || team, ov };
    draw();
  };
  const act = taskActions(ctx, load);
  const mayDo = (t) => !!data.kinds.get(t.kind)?.doRoles.includes(ctx.role);
  const take = (t) => act('ospeli_tasks_start', t, {}, t.startLabel, () => { mine = t.id; tookAt = Date.now(); store.set('ospeli-support-mine', mine); store.set('ospeli-support-took', String(tookAt)); ui.confirm = null; });
  const release = () => { mine = null; tookAt = 0; store.set('ospeli-support-mine', null); store.set('ospeli-support-took', null); };

  function draw() {
    clearTimeout(timer);
    const pressed = pressedAt ? Date.now() - pressedAt : HOLD_MS;
    if (pressed < HOLD_MS && box.querySelector('[data-test="main-action"]')) { heldDraw = true; timer = setTimeout(draw, HOLD_MS - pressed + 10); return; }
    heldDraw = false;
    const { list, ov } = data;
    const now = list.asOf;
    const info = { marks: ov.marks, demand: demandMap(ov) };
    const waiting = list.tasks.filter((t) => t.state === 'requested');
    const started = list.tasks.filter((t) => t.state === 'started');
    const current = started.find((t) => t.id === mine) || null;
    if (!current && mine) release();
    const next = current || waiting[0] || null;
    const since = current && tookAt ? Date.now() - tookAt : Infinity;
    const locked = since < LOCK_MS;
    const c = list.counts;

    let card;
    if (current) {
      // The job this phone took: it looks different at once, so nobody taps again to check.
      card = h('section', { class: 'sup-card is-mine', 'data-test': 'next-job', 'data-task': current.id, 'data-mode': 'mine', 'aria-labelledby': 'sup-next-h' },
        h('p', { class: 'sup-label sup-have', id: 'sup-next-h' }, 'You have this job'),
        since < UNDO_MS ? h('p', { class: 'sup-confirm', role: 'status', 'data-test': 'confirm' }, `${current.stateName}. Saved.`,
          h('button', { class: 'linkish', type: 'button', 'data-cmd': 'ospeli_tasks_release', 'data-test': 'undo',
            onclick: () => act('ospeli_tasks_release', current, { reason: 'Started by mistake' }, 'Undone', release) }, 'Undo')) : null,
        jobFacts(current, now, info),
        moveCheck(current),
        h('p', { class: 'sup-hint' }, `Tap ${current.doneLabel} when it is done.`),
        h('button', { class: 'btn btn-big sup-main sup-done', type: 'button', 'data-task': current.id, 'data-test': 'main-action', 'data-cmd': 'ospeli_tasks_complete',
          disabled: locked, 'aria-disabled': String(locked), onpointerdown: press,
          onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_tasks_complete', current, {}, current.doneLabel, release); } },
        doneText(current, since)),
        handBack(current, data.releaseReasons, act, { onDone: release }));
    } else if (next) {
      card = h('section', { class: `sup-card${markChip(next, ov.marks) ? ' is-urgent' : ''}`, 'data-test': 'next-job', 'data-task': next.id, 'data-mode': 'next', 'aria-labelledby': 'sup-next-h' },
        h('p', { class: 'sup-label', id: 'sup-next-h' }, 'Next job'),
        jobFacts(next, now, info),
        moveCheck(next),
        mayDo(next) ? [
          h('p', { class: 'sup-hint' }, `Tap ${next.startLabel} to take this job.`),
          h('button', { class: 'btn btn-big sup-main', type: 'button', 'data-task': next.id, 'data-test': 'main-action', 'data-cmd': 'ospeli_tasks_start', onpointerdown: press,
            onclick: (e) => { e.currentTarget.disabled = true; take(next); } }, next.startLabel),
        ] : h('p', { class: 'meta' }, `Done by: ${roleNames(data.kinds.get(next.kind)?.doRoles || [])}`),
        h('p', { class: 'sup-pos' }, `First of ${waiting.length} ${waiting.length === 1 ? 'job' : 'jobs'}.`));
    } else {
      card = h('section', { class: 'sup-card', 'data-test': 'next-job', 'data-mode': 'empty', 'aria-labelledby': 'sup-next-h' },
        h('p', { class: 'sup-label', id: 'sup-next-h' }, 'Next job'),
        h('p', { class: 'sup-empty', 'data-test': 'queue-empty' }, `No job is waiting for ${data.teamName}.`),
        alone
          ? h('p', { class: 'meta', 'data-test': 'queue-empty-alone' }, 'This phone only: a job asked on another phone does not show here. Whoever asks tells you in person or by phone.')
          : h('p', { class: 'meta' }, `New jobs show here by themselves, the moment a ward asks${team === 'cleaning' ? ' or a bed is vacated on the bed board' : ''}.`));
    }

    // Other waiting jobs: a small "take this one instead" that asks once; none while you have a job.
    // #255: on a phone "Take this one instead" sits beside the job's first line, not under its facts,
    // so the first row's button is not half under the dock on the first screen (style.css).
    const row = (t, action) => h('li', { class: `sup-row${action?.classList?.contains('sup-instead') ? ' has-instead' : ''}`, 'data-task': t.id }, h('div', { class: 'sup-row-text' }, jobFacts(t, now, info)), action);
    const insteadOf = (t) => {
      if (current || !mayDo(t)) return null;
      if (ui.confirm === t.id) {
        return h('div', { class: 'sup-ask-again', 'data-test': 'confirm-take' }, h('p', {}, 'Take this job instead of the next one?'),
          h('div', { class: 'actions' },
            h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': 'ospeli_tasks_start', 'data-task': t.id, onclick: (e) => { e.currentTarget.disabled = true; take(t); } }, `Yes, ${lower(t.startLabel)}`),
            h('button', { class: 'btn btn-ghost btn-small', type: 'button', onclick: () => { ui.confirm = null; draw(); } }, 'No')));
      }
      return h('button', { class: 'btn btn-ghost btn-small sup-instead', type: 'button', 'data-test': 'take-instead', onclick: () => { ui.confirm = t.id; draw(); box.querySelector('[data-test="confirm-take"] button')?.focus(); } }, 'Take this one instead');
    };
    if (since < UNDO_MS) timer = setTimeout(() => tick(card), 1000);
    const after = waiting.filter((t) => t !== next);
    const others = started.filter((t) => t !== current);
    setKids(box,
      h('p', { class: 'sup-counts', 'data-test': 'queue-counts' }, h('b', {}, c.waiting), ' waiting · ', h('b', {}, c.inProgress), ' in progress',
        c.longestWaitMinutes ? [' · longest wait ', h('b', {}, fmtWait(c.longestWaitMinutes))] : null),
      card,
      after.length ? h('section', { class: 'sup-list', 'aria-labelledby': 'sup-after-h' }, h('h2', { id: 'sup-after-h' }, `Next in line (${after.length})`),
        current ? h('p', { class: 'meta' }, 'Finish or hand back your job to take another.') : null,
        h('ul', {}, after.map((t) => row(t, insteadOf(t))))) : null,
      others.length ? h('section', { class: 'sup-list', 'aria-labelledby': 'sup-others-h' }, h('h2', { id: 'sup-others-h' }, `Being done by your team (${others.length})`),
        h('ul', {}, others.map((t) => row(t, null)))) : null);
  }
  // Count down in place (the hand-back list stays open): the pause on the done button, then the Undo.
  const doneText = (t, since) => (since < LOCK_MS ? `${t.doneLabel} (wait ${Math.ceil((LOCK_MS - since) / 1000)} s)` : `✓ ${t.doneLabel}`);
  function tick(card) {
    const since = Date.now() - tookAt;
    const btn = card.querySelector('[data-test="main-action"]');
    const t = data.list.tasks.find((x) => x.id === mine);
    if (btn && t) {
      btn.textContent = doneText(t, since);
      if (since >= LOCK_MS && btn.disabled) { btn.disabled = false; btn.setAttribute('aria-disabled', 'false'); }
    }
    if (since >= UNDO_MS) card.querySelector('[data-test="confirm"]')?.remove();
    else timer = setTimeout(() => tick(card), 1000);
  }
  // A press on the big button holds the redraw until the finger lifts, then the screen is drawn
  // just after the tap: a button taken away under a finger loses the tap (ospeli/ospeli#132).
  function press() { pressedAt = Date.now(); }
  function lift() {
    if (!pressedAt) return;
    pressedAt = 0;
    if (heldDraw) { heldDraw = false; clearTimeout(timer); setTimeout(draw, 0); }
  }
  window.addEventListener('pointerup', lift, true);
  window.addEventListener('pointercancel', lift, true);
  return { el: box, load, stop: () => { clearTimeout(timer); window.removeEventListener('pointerup', lift, true); window.removeEventListener('pointercancel', lift, true); } };
}

// ---------------------------------------------------------------- Task board
function boardScreen(ctx, { names }) {
  const box = h('div', { class: 'sup-board' });
  const ui = { team: 'all' };
  let data = null;
  const props = proposalsCard(ctx, { match: (p) => shownOn(p).includes('board'), describe: (p) => describeProposal(p, data, names) });
  const load = async () => {
    const [list, kinds, ov] = await Promise.all([ctx.run('ospeli_tasks_list', { limit: 500 }), ctx.run('ospeli_tasks_kinds', {}), ctx.run('ospeli_support_overview', { days: 7 })]);
    data = { list, kinds, kindById: new Map(kinds.kinds.map((k) => [k.id, k])), ov, tasks: new Map(list.tasks.map((t) => [t.id, t])) };
    draw();
    await props.load();
  };
  const act = taskActions(ctx, load);
  let busy = false;

  async function follow(s) {
    if (busy) return;
    busy = true;
    let done = 0;
    try {
      for (const input of s.action.inputs) { await ctx.run(s.action.command, input); done += 1; }
      ctx.toast(`${done} marked: do this next`);
    } catch (err) {
      ctx.toast(`${done ? `${done} marked. ` : ''}Not saved. ${err.message}`);
    } finally { busy = false; await load(); }
  }
  async function setGuide(on) {
    if (busy) return;
    busy = true;
    try { await ctx.run('ospeli_support_guide_set', { on }); ctx.toast(`Guide ${on ? 'on' : 'off'}`); } catch (err) { ctx.toast(`Not saved. ${err.message}`); } finally { busy = false; await load(); }
  }

  function guideCard(g) {
    const mine = g.suggestions.filter((s) => TASK_RULES.includes(s.rule));
    const elsewhere = g.suggestions.length - mine.length;
    const mayAct = (s) => s.action && can(ctx.role, s.action.command);
    const mayToggle = can(ctx.role, 'ospeli_support_guide_set');
    return h('section', { class: 'card sup-guide', 'data-test': 'guide', 'data-on': String(g.on), 'aria-labelledby': 'sup-guide-h' },
      h('div', { class: 'sup-guide-head' }, h('h2', { id: 'sup-guide-h' }, 'Guide'),
        mayToggle ? h('button', { class: 'btn btn-ghost btn-small guide-switch', type: 'button', 'aria-pressed': String(g.on), 'data-cmd': 'ospeli_support_guide_set', 'data-test': 'guide-switch', onclick: () => setGuide(!g.on) }, g.on ? 'Guide on: switch off' : 'Guide off: switch on') : null),
      g.on ? [
        h('p', { class: 'meta' }, 'Fixed rules, not AI. They suggest; you decide. Nothing changes until you tap.'),
        mine.length ? h('ul', { class: 'sup-sugg' }, mine.map((s) => h('li', { 'data-rule': s.rule, 'data-test': 'suggestion' },
          h('p', {}, h('b', {}, s.text)), h('p', { class: 'meta' }, s.why),
          mayAct(s) ? h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': s.action.command, 'data-test': 'follow', onclick: () => follow(s) }, s.action.inputs.length === 1 ? 'Do this clean next' : `Do these ${s.action.inputs.length} cleans next`) : null,
          h('details', { class: 'sup-def' }, h('summary', {}, 'Why this rule'), h('p', {}, s.basis)))))
          : h('p', { class: 'empty-state', 'data-test': 'no-suggestion' }, 'Nothing to suggest now. A suggestion shows here when a rule finds something to do.'),
        elsewhere ? h('p', { class: 'meta', 'data-test': 'more-suggestions' }, `${elsewhere} more about linen and meals: `, h('a', { class: 'sup-link', href: '#/support/linen' }, 'see Linen and meals'), '.') : null,
      ] : h('p', { 'data-test': 'guide-off' }, 'The guide is off. Jobs, measures and audits work the same.'),
      mayToggle ? null : h('p', { class: 'meta' }, 'The Support services supervisor, Operations manager or COO can switch the guide on or off.'));
  }

  function row(t, now, info) {
    const k = data.kindById.get(t.kind);
    const mayDo = k?.doRoles.includes(ctx.role);
    const mark = info.marks[t.id];
    // The queue order matters only before a job starts, and a ward's own urgent ask is not undone here.
    const mayLead = t.state === 'requested' && mark !== 'asked-urgent' && can(ctx.role, 'ospeli_tasks_set_priority');
    const mayCancel = t.source === 'task' && k && [...k.requestRoles, ...k.doRoles].includes(ctx.role);
    const reason = h('select', { 'aria-label': `Reason to cancel: ${t.kindName}, ${t.locationName}` }, data.kinds.cancelReasons.map((r) => new Option(r, r)));
    return h('li', { class: `sup-row${mark ? ' is-urgent' : ''}`, 'data-task': t.id, 'data-team': t.team },
      h('div', { class: 'sup-row-text' }, jobFacts(t, now, info)),
      h('div', { class: 'sup-row-acts' },
        mayDo ? h('button', { class: `btn btn-small${t.state === 'started' ? ' sup-done' : ''}`, type: 'button', 'data-cmd': t.state === 'started' ? 'ospeli_tasks_complete' : 'ospeli_tasks_start',
          onclick: () => (t.state === 'started' ? act('ospeli_tasks_complete', t, {}, t.doneLabel) : act('ospeli_tasks_start', t, {}, t.startLabel)) }, t.state === 'started' ? t.doneLabel : t.startLabel) : null,
        mayLead ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_tasks_set_priority', 'data-test': 'to-front',
          // The job moves to the top group (or back under its area), so the screen goes with it: the tap is seen to do something.
          onclick: async () => {
            const out = await act('ospeli_tasks_set_priority', t, { priority: mark === 'do-next' ? 'routine' : 'urgent' }, mark === 'do-next' ? 'Back to its place' : 'Do this next');
            const li = out && box.querySelector(`li[data-task="${t.id}"]`);
            if (li) { li.scrollIntoView({ block: 'center' }); li.querySelector('[data-test="to-front"]')?.focus({ preventScroll: true }); }
          } },
        mark === 'do-next' ? 'Undo: back to its place' : 'Do this next') : null,
        mayDo && t.state === 'started' ? handBack(t, data.kinds.releaseReasons, act, { label: 'Hand back' }) : null,
        mayCancel ? h('details', { class: 'sup-cancel' }, h('summary', {}, 'Cancel'),
          h('div', { class: 'sup-cancel-body' }, reason,
            h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_tasks_cancel', onclick: () => act('ospeli_tasks_cancel', t, { reason: reason.value }, 'Cancelled') }, 'Cancel this job'))) : null));
  }

  function draw() {
    const { list, ov } = data;
    const now = list.asOf;
    const info = { marks: ov.marks, demand: demandMap(ov) };
    const shown = list.tasks.filter((t) => ui.team === 'all' || t.team === ui.team);
    // Urgent and "Do this next" jobs are on top, in the order the team works them (the list's own order). The rest
    // by area (a bed's ward, or the department), the area with the oldest job first; oldest first inside.
    const first = shown.filter((t) => ov.marks[t.id]);
    const marked = (team, mark) => list.tasks.filter((t) => t.team === team && ov.marks[t.id] === mark).length;
    const markedWords = (team) => [[marked(team, 'asked-urgent'), 'urgent'], [marked(team, 'do-next'), 'marked do next']].filter(([n]) => n).map(([n, w]) => ` · ${n} ${w}`).join('');
    const groups = new Map();
    for (const t of shown.filter((x) => !ov.marks[x.id]).sort((a, b) => (a.requestedAt < b.requestedAt ? -1 : 1))) {
      const area = t.wardId || t.locationId;
      if (!groups.has(area)) groups.set(area, []);
      groups.get(area).push(t);
    }
    const doers = [...new Set(data.kinds.kinds.flatMap((k) => k.doRoles))];
    const actsHere = data.kinds.kinds.some((k) => k.doRoles.includes(ctx.role)) || can(ctx.role, 'ospeli_tasks_set_priority');
    setKids(box,
      props.el,
      h('div', { class: 'stats sup-teams', 'data-test': 'team-counts' }, ov.teams.map((t) => h('div', { class: 'stat', 'data-team': t.id },
        h('span', {}, t.name), h('b', {}, `${t.waiting} waiting`),
        h('span', {}, `${t.inProgress} in progress${t.longestWaitMinutes ? ` · longest ${fmtWait(t.longestWaitMinutes)}` : ''}${markedWords(t.id)}`)))),
      h('section', { class: 'section', 'aria-labelledby': 'sup-open-h' },
        h('h2', { id: 'sup-open-h' }, `Open jobs (${shown.length})`),
        h('div', { class: 'chips', role: 'group', 'aria-label': 'Show jobs for' }, [['all', 'All teams'], ...data.kinds.teams.map((x) => [x.id, x.name])].map(([id, label]) => h('button', {
          class: 'chip-btn', type: 'button', 'aria-pressed': String(ui.team === id), 'data-filter': id, onclick: () => { ui.team = id; draw(); box.querySelector(`[data-filter="${id}"]`)?.focus(); } }, label))),
        actsHere ? h('p', { class: 'meta' }, 'Urgent and "Do this next" jobs are on top, then the rest by area, the oldest first. "Do this next" puts a job first in its team\'s queue; it starts or assigns nothing. "Urgent" is how the ward asked.')
          : h('p', { class: 'meta', 'data-test': 'read-only' }, `${roleById(ctx.role).name} can see the board. Jobs are done by ${roleNames(doers)}; marked "Do this next" by Support services supervisor or Patient flow coordinator.`),
        shown.length ? h('div', { class: 'sup-groups', 'data-test': 'board' }, first.length ? h('section', { class: 'sup-group', 'data-area': 'first', 'data-test': 'board-first' },
          h('h3', {}, 'Urgent and do next', h('span', {}, ` ${first.length}`)), h('ul', {}, first.map((t) => row(t, now, info)))) : null, [...groups].map(([area, items]) => h('section', { class: 'sup-group', 'data-area': area },
          h('h3', {}, names.get(area) || items[0].locationName, h('span', {}, ` ${items.length}`)), h('ul', {}, items.map((t) => row(t, now, info))))))
          : h('p', { class: 'empty-state', 'data-test': 'board-empty' }, `All clear: no open job for ${ui.team === 'all' ? 'any team' : data.kinds.teams.find((x) => x.id === ui.team)?.name || 'this team'}. A new job shows here as soon as it is asked for.`)),
      // After the jobs, in reading and tab order too: the work comes first, on every width.
      guideCard(ov.guide),
      kpiSection(ov));
  }
  return { el: box, load };
}

// Two parts of the same jobs (#209 items 3 and 4): the wait, then the doing, a median each.
const mins = (v) => fmtKpi({ value: v, unit: 'minutes' });
const SPLIT_WORDS = {
  'support-bed-turnaround': ['Waiting for a cleaner (vacated to Start clean)', 'Cleaning (Start clean to clean done)', 'bed clean', 'Start clean'],
  'porter-request-to-done': ['Wait for transport (asked for to On my way)', 'The move (On my way to delivered)', 'job', 'On my way'],
};
function splitLine(k) {
  const w = SPLIT_WORDS[k.id];
  if (!w || !k.split) return null;
  const { wait, doing, n, noStart } = k.split;
  return h('p', { class: 'meta', 'data-test': 'split' }, n
    ? `${w[0]}: ${mins(wait)}. ${w[1]}: ${mins(doing)}. Medians of ${n} ${w[2]}${n === 1 ? '' : 's'}${noStart ? `; ${noStart} done without ${w[3]} left out` : ''}.`
    : `${w[0]} and ${w[1].replace(/^The /, 'the ')}: none yet.`);
}
// Transport over an example limit (#209 item 3); under SHARE_FROM jobs, the longest (#207 item 2).
function overLimitLine(o) {
  if (!o || !o.n) return null;
  return h('p', { class: 'meta', 'data-test': 'over-limit' }, o.share != null
    ? `Over ${o.limitMinutes} min from asked for to delivered: ${o.over} of ${o.n} (${Math.round(o.share * 100)}%). ${o.limitMinutes} min is an example limit, not a standard.`
    : `Longest from asked for to delivered: ${mins(o.longest)}. Fewer than 10 jobs, so no share over the example limit is shown.`);
}

function kpiSection(ov) {
  const extra = (k) => {
    if (k.leftOut) {
      return [h('p', { class: 'meta', 'data-test': 'left-out' }, k.leftOut.total
        ? `Left out of the median: ${k.leftOut.total} ${k.leftOut.total === 1 ? 'bed' : 'beds'} used again (${k.leftOut.usedAgain}) or taken out of service (${k.leftOut.outOfService}) before a clean was recorded.`
        : 'No bed was used again or taken out of service before a clean was recorded.'), splitLine(k)];
    }
    if (k.byPriority) {
      return [h('p', { class: 'meta', 'data-test': 'by-priority' }, k.byPriority.map((b) => `${b.name}: ${fmtKpi({ ...b, unit: k.unit })} (${b.n})`).join(' · ')),
        h('p', { class: 'meta' }, 'A job that was handed back keeps the time it was first asked for.'), splitLine(k), overLimitLine(k.overLimit)];
    }
    return null;
  };
  return h('section', { class: 'section', 'aria-labelledby': 'sup-kpi-h' },
    h('h2', { id: 'sup-kpi-h' }, `Measures, last ${ov.period.days} days`),
    h('p', { class: 'meta' }, 'Calculated from the event log on this device. They count jobs and waits for the team, never a person.'),
    h('div', { class: 'sup-kpis' }, ov.kpis.filter((k) => !ov.taskKpis || ov.taskKpis.includes(k.id)).map((k) => h('div', { class: 'card sup-kpi', 'data-kpi': k.id, 'data-n': k.n },
      h('p', { class: 'sup-kpi-name' }, k.name),
      h('p', { class: 'sup-kpi-value' }, fmtKpi(k)),
      h('p', { class: 'meta' }, k.unit === '%' ? `${k.numerator ?? 0} of ${k.denominator ?? 0} items passed, ${k.n} audits` : `Median of ${k.n} ${k.id === 'support-bed-turnaround' ? 'bed cleans' : 'jobs'} done`),
      extra(k),
      k.itemsLeftOut?.of ? h('p', { class: 'meta', 'data-test': 'aud-left-out' }, auditsLeftOutWords(k.itemsLeftOut)) : null,
      k.breakdown?.length ? h('ul', { class: 'sup-breakdown' }, k.breakdown.filter((b) => b.n).map((b) => h('li', {}, `${b.name}: ${fmtKpi({ ...b, unit: k.unit })} (${b.n})`))) : null,
      h('details', { class: 'sup-def' }, h('summary', {}, 'How it is counted'),
        h('p', {}, k.definition), h('p', {}, `Counts: ${k.counts}`), h('p', {}, `Leaves out: ${k.leavesOut}`), h('p', {}, `Source: ${k.source}`), h('p', {}, `Target: ${k.targetText}`))))),
    ov.planned.length ? h('ul', { class: 'sup-planned' }, ov.planned.map((p) => h('li', { class: 'meta' }, `${p.name}: ${p.note}`))) : null);
}

function describeProposal(p, data, names) {
  const t = data?.tasks.get(p.input.taskId);
  const job = t ? `${t.kindName}, ${t.locationName}` : 'a job that is no longer open';
  switch (p.command) {
    case 'ospeli_tasks_set_priority': return `${p.input.priority === 'urgent' ? 'Do this next' : 'Back to its place'}: ${job}`;
    case 'ospeli_tasks_start': return `Start: ${job}`;
    case 'ospeli_tasks_complete': return `Mark done: ${job}`;
    case 'ospeli_tasks_release': return `Hand back (${lower(p.input.reason)}): ${job}`;
    case 'ospeli_tasks_cancel': return `Cancel (${p.input.reason}): ${job}`;
    case 'ospeli_tasks_request': {
      const k = data?.kindById.get(p.input.kind);
      return `Ask for ${k?.name.toLowerCase() || 'a job'}: ${names.get(p.input.locationId) || 'a place'}${p.input.toLocationId ? ` to ${names.get(p.input.toLocationId) || 'a place'}` : ''}`;
    }
    case 'ospeli_support_audit_record': {
      const n = (p.input.passed || []).length; const all = n + (p.input.failed || []).length;
      return `Record a cleaning audit: ${names.get(p.input.locationId) || 'an area'}, ${n} of ${all} items passed`;
    }
    default: return p.command;
  }
}

// ---------------------------------------------------------------- Ask for help
// #379: a pick's words at a site with no wards. The stored detail stays as it is; only the button's words change.
const detailWords = (d) => d.replace(/ asked for by the ward$/, ' asked for by the area');
// The words of each kind's pick list, so the question reads as a person would ask it.
const DETAIL_QUESTION = { 'patient-move': 'How will they travel?', 'room-clean': 'What kind of clean?' };
function askScreen(ctx, { places, names, alone = false }) {
  const box = h('div', { class: 'sup-ask' });
  const status = h('p', { class: 'sup-status', role: 'status', 'data-test': 'ask-status' });
  const openBox = h('div', { 'data-test': 'ask-open' });
  // prioBy 'default': the priority came from the detail's rule (defaultPriority), not a tap.
  const pick = { kind: null, detail: null, priority: 'routine', prioBy: null };
  const known = (id) => [...places.wards, ...places.departments].some((p) => p.id === id);
  const fromRoute = known(ctx.rest[1]) ? ctx.rest[1] : null;
  const lastPlace = store.get('ospeli-support-place');
  let data = null;
  let busy = false;

  // #379: a site with no wards (a polyclinic, an own set-up) never says "ward" on this form.
  const noWards = !places.wards.length;
  const where = placeSelect('ask-where', places, { blank: noWards ? 'Choose a place' : 'Choose a ward or department' });
  const bed = h('select', { id: 'ask-bed', 'data-test': 'ask-bed' });
  const to = placeSelect('ask-to', places, { blank: 'Choose where to' });
  const whereLabel = h('label', { for: 'ask-where' }, 'Where');
  const bedField = h('div', { class: 'field' }, h('label', { for: 'ask-bed' }, 'Bed (if it is for one bed)'), bed);
  const toField = h('div', { class: 'field' }, h('label', { for: 'ask-to' }, 'To'), to);
  const kindBox = h('div', { class: 'sup-choices sup-kinds', role: 'group', 'aria-labelledby': 'ask-h' });
  const detailLabel = h('span', { id: 'ask-detail-l', class: 'label' }, 'Detail');
  const detailBox = h('div', { class: 'sup-choices', role: 'group', 'aria-labelledby': 'ask-detail-l' });
  const detailField = h('div', { class: 'field' }, detailLabel, detailBox);
  const prioBox = h('div', { class: 'sup-choices sup-two', role: 'group', 'aria-labelledby': 'ask-prio-l' });
  const prioNote = h('p', { class: 'meta sup-prio-note', 'data-test': 'prio-note', 'aria-live': 'polite' });
  const send = h('button', { class: 'btn btn-big', type: 'submit', 'data-cmd': 'ospeli_tasks_request', 'data-test': 'ask-send' }, 'Ask');
  const form = h('form', { class: 'card sup-form', 'aria-labelledby': 'ask-h', 'data-test': 'ask-form' });

  const fillBeds = () => {
    const w = places.wards.find((x) => x.id === where.value);
    const keep = bed.value;
    bed.replaceChildren(new Option('The whole ward', ''), ...(w ? w.beds.map((b) => new Option(b.name, b.id)) : []));
    if (w?.beds.some((x) => x.id === keep)) bed.value = keep;
    bedField.hidden = !w || !data?.kindById.get(pick.kind)?.placeTypes.includes('bed');
  };
  where.addEventListener('change', () => { if (where.value) store.set('ospeli-support-place', where.value); fillBeds(); drawOpen(); });
  where.value = fromRoute || (known(lastPlace) ? lastPlace : '');
  fillBeds();

  const choice = (label, pressed, onclick, attrs = {}) => h('button', { class: 'chip-btn sup-choice', type: 'button', 'aria-pressed': String(pressed), onclick, ...attrs }, label);
  // Choosing a spill or safety job starts it as urgent (logic.js defaultPriority); the person can
  // still choose Normal before sending. Another detail undoes only a priority the rule set.
  function pickDetail(k, d) {
    pick.detail = d;
    if (defaultPriority(k.id, d) === 'urgent') { pick.priority = 'urgent'; pick.prioBy = 'default'; }
    else if (pick.prioBy === 'default') { pick.priority = 'routine'; pick.prioBy = null; }
  }
  function drawForm() {
    const askable = data.kinds.kinds.filter((k) => k.askable && k.requestRoles.includes(ctx.role));
    if (!pick.kind && askable.length === 1) pick.kind = askable[0].id; // one kind to ask for (the front desk: a clean): chosen already
    const k = data.kindById.get(pick.kind);
    kindBox.replaceChildren(...askable.map((x) => choice(x.name, pick.kind === x.id, () => { pick.kind = x.id; pick.detail = null; if (pick.prioBy === 'default') { pick.priority = 'routine'; pick.prioBy = null; } drawForm(); kindBox.querySelector(`[data-kind="${x.id}"]`)?.focus(); }, { 'data-kind': x.id })));
    detailBox.replaceChildren(...(k?.details || []).map((d) => choice(noWards ? detailWords(d) : d, pick.detail === d, () => { pickDetail(k, d); drawForm(); detailBox.querySelector(`[data-detail="${d}"]`)?.focus(); }, { 'data-detail': d })));
    prioBox.replaceChildren(...[['routine', 'Normal'], ['urgent', 'Urgent']].map(([id, label]) => choice(label, pick.priority === id, () => { pick.priority = id; pick.prioBy = 'person'; drawForm(); prioBox.querySelector(`[data-prio="${id}"]`)?.focus(); }, { 'data-prio': id })));
    whereLabel.textContent = k?.needsTo ? 'From' : 'Where';
    toField.hidden = !k?.needsTo;
    detailField.hidden = !k?.details;
    detailLabel.textContent = DETAIL_QUESTION[k?.id] || 'What is it?';
    prioNote.textContent = pick.prioBy === 'default' && pick.priority === 'urgent' ? 'Urgent is chosen: a spill or safety hazard goes first. You can choose Normal under How urgent.' : '';
    prioNote.hidden = !prioNote.textContent;
    fillBeds();
    const teamName = k ? data.kinds.teams.find((x) => x.id === k.team)?.name : null;
    send.textContent = teamName ? `Ask ${teamName}` : 'Ask';
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const k = data.kindById.get(pick.kind);
    const missing = !k ? 'what is needed' : !where.value ? 'where' : k.needsTo && !to.value ? 'where to' : k.details && !pick.detail ? lower(DETAIL_QUESTION[k.id] || 'what it is').replace('?', '') : null;
    if (missing) { status.textContent = `Choose ${missing} first.`; return; }
    const place = bed.value && !bedField.hidden ? bed.value : where.value;
    busy = true;
    send.disabled = true;
    try {
      const out = await ctx.run('ospeli_tasks_request', { kind: k.id, locationId: place, ...(k.needsTo ? { toLocationId: to.value } : {}), ...(k.details ? { detail: pick.detail } : {}), priority: pick.priority });
      await load();
      const pos = queuePosition(out.taskId);
      // A phone on its own (#443): the job is not on the cleaner's or porter's phone, so say so.
      const doer = DOER_OF_TEAM[k.team] || 'team';
      const tell = alone ? ` This phone only: the ${doer}'s phone does not get it. Tell the ${doer} in person or by phone.` : '';
      status.textContent = `Asked: ${k.name}, ${names.get(place)}.${pos ? ` ${pos}.` : ''}${tell}`;
      ctx.toast(`Asked: ${k.name}`);
      pick.detail = null; pick.priority = 'routine'; pick.prioBy = null;
      drawForm();
    } catch (err) {
      status.textContent = err.code === 'conflict' && err.detail?.existing ? duplicateWords(err.detail.existing, k) : `Not saved. ${err.message}`;
    } finally { busy = false; send.disabled = false; }
  });

  // A refused second ask names the job that is open and its place, so it can never seem to cover
  // a different patient: one bed has one open move, and a ward can ask again for another patient.
  function duplicateWords(id, k) {
    const t = data.list.tasks.find((x) => x.id === id);
    if (!t) return 'Not sent: the same job is already open. No new job was opened.';
    const job = `${t.kindName} from ${t.locationName}${t.toLocationName ? ` to ${t.toLocationName}` : ''}${t.detail ? ` (${t.detail})` : ''}`;
    const more = k.repeatable ? ' For a different patient, choose their own bed or the whole ward.' : ' It is one job: no second one was opened.';
    return `Not sent: ${job} is already open, ${lower(queuePosition(id))}.${more}`;
  }
  // "Second of 5 waiting for Transport": the job's place among its team's open jobs, in working order.
  function queuePosition(taskId) {
    const t = data.list.tasks.find((x) => x.id === taskId);
    if (!t) return null;
    if (t.state === 'started') return `${t.stateName} now`;
    const queue = data.list.tasks.filter((x) => x.team === t.team && x.state === 'requested');
    return `${ordinal(queue.indexOf(t) + 1)} of ${queue.length} waiting for ${t.teamName}`;
  }
  const act = taskActions(ctx, () => load());
  function drawOpen() {
    if (!data) return;
    const here = where.value;
    const list = here ? data.list.tasks.filter((t) => t.locationId === here || t.wardId === here) : [];
    setKids(openBox, here ? h('section', { class: 'section', 'aria-labelledby': 'ask-open-h' },
      h('h2', { id: 'ask-open-h' }, `Open jobs for ${names.get(here)} (${list.length})`),
      list.length ? h('ul', { class: 'sup-list-plain' }, list.map((t) => {
        const k = data.kindById.get(t.kind);
        const reason = h('select', { 'aria-label': `Reason to cancel: ${t.kindName}, ${t.locationName}` }, data.kinds.cancelReasons.map((r) => new Option(r, r)));
        return h('li', { class: 'sup-row', 'data-task': t.id },
          h('div', { class: 'sup-row-text' }, jobFacts(t, data.list.asOf, { marks: data.marks }), h('p', { class: 'sup-pos', 'data-test': 'position' }, queuePosition(t.id))),
          t.source === 'task' && k?.requestRoles.includes(ctx.role) ? h('details', { class: 'sup-cancel' }, h('summary', {}, 'Cancel'),
            h('div', { class: 'sup-cancel-body' }, reason, h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_tasks_cancel', onclick: () => act('ospeli_tasks_cancel', t, { reason: reason.value }, 'Cancelled') }, 'Cancel this job'))) : null);
      })) : h('p', { class: 'meta' }, 'Nothing open here.')) : null);
  }

  const load = async () => {
    const [list, kinds, ov] = await Promise.all([ctx.run('ospeli_tasks_list', { limit: 500 }), ctx.run('ospeli_tasks_kinds', {}), ctx.run('ospeli_support_overview', { days: 1, format: 'short' })]);
    data = { list, kinds, kindById: new Map(kinds.kinds.map((k) => [k.id, k])), marks: ov.marks };
    if (!form.childElementCount && !build()) return;
    drawForm();
    drawOpen();
  };
  function build() {
    const askable = data.kinds.kinds.some((k) => k.askable && k.requestRoles.includes(ctx.role));
    if (!askable) {
      const who = [...new Set(data.kinds.kinds.flatMap((k) => (k.askable ? k.requestRoles : [])))];
      form.replaceWith(h('p', { class: 'card meta', 'data-test': 'read-only' }, `${roleById(ctx.role).name} cannot ask for jobs here. Jobs are asked for by ${roleNames(who)}.`));
      return false;
    }
    // In the order a person thinks it, with the button straight after the last pick.
    form.append(
      h('h2', { id: 'ask-h' }, 'What is needed?'), kindBox,
      h('div', { class: 'field' }, h('span', { id: 'ask-prio-l', class: 'label' }, 'How urgent'), prioBox),
      h('div', { class: 'field' }, whereLabel, where),
      bedField, toField, detailField, prioNote,
      send, status,
      h('p', { class: 'meta' }, `Pick from the lists; nothing is typed, so no personal details go in. Ospeli does not set isolation, infection or diet decisions: ${noWards ? 'the area asking' : 'the ward'} decides what it needs.`));
    return true;
  }
  box.append(form, openBox);
  return { el: box, load };
}

// ---------------------------------------------------------------- Cleaning audit (phone)
function auditScreen(ctx, { places, names }) {
  const box = h('div', { class: 'sup-audit' });
  const mayRecord = can(ctx.role, 'ospeli_support_audit_record');
  const marks = new Map(); // item id -> 'pass' | 'fail'; left out = not checked
  const pick = { risk: null, askRest: false };
  const props = proposalsCard(ctx, { match: (p) => shownOn(p).includes('audit'), describe: (p) => describeProposal(p, null, names) });
  const where = placeSelect('aud-where', places, { blank: 'Choose the area' });
  const status = h('div', { role: 'status', 'data-test': 'aud-result' });
  let data = null;
  let busy = false;

  where.addEventListener('change', () => {
    const last = data?.audits.areas.find((a) => a.locationId === where.value);
    if (last) pick.risk = last.riskCategory; // the type it was audited as last time
    drawForm();
  });

  const form = h('form', { class: 'card sup-form', 'aria-labelledby': 'aud-h', 'data-test': 'aud-form' });
  const riskBox = h('div', { class: 'sup-choices', role: 'group', 'aria-labelledby': 'aud-risk-l' });
  const elBox = h('ul', { class: 'sup-elements' });
  const score = h('p', { class: 'sup-score', 'data-test': 'aud-score' });
  const restBox = h('div', { class: 'sup-rest' });
  const save = h('button', { class: 'btn btn-big', type: 'submit', 'data-cmd': 'ospeli_support_audit_record', 'data-test': 'aud-save' }, 'Save audit');

  function drawForm() {
    const c = data.audits.checklist;
    riskBox.replaceChildren(...c.categories.map((r) => h('button', { class: 'chip-btn sup-choice', type: 'button', 'aria-pressed': String(pick.risk === r.id), 'data-risk': r.id, title: r.examples,
      onclick: () => { pick.risk = r.id; drawForm(); riskBox.querySelector(`[data-risk="${r.id}"]`)?.focus(); } }, r.name)));
    elBox.replaceChildren(...c.elements.map((e) => h('li', { 'data-element': e.id, class: marks.get(e.id) ? `is-${marks.get(e.id)}` : null },
      h('span', { class: 'sup-el-name', id: `el-${e.id}` }, e.name),
      h('span', { class: 'sup-pf', role: 'group', 'aria-labelledby': `el-${e.id}` }, ['pass', 'fail'].map((m) => h('button', {
        class: `sup-mark sup-${m}`, type: 'button', 'aria-pressed': String(marks.get(e.id) === m), 'data-mark': m,
        onclick: () => { if (marks.get(e.id) === m) marks.delete(e.id); else marks.set(e.id, m); drawForm(); elBox.querySelector(`[data-element="${e.id}"] [data-mark="${m}"]`)?.focus(); },
      }, m === 'pass' ? 'Pass' : 'Fail'))))));
    const passed = [...marks.values()].filter((m) => m === 'pass').length;
    score.textContent = marks.size ? `${passed} of ${marks.size} items passed: ${Math.round((100 * passed) / marks.size)}%` : 'Nothing marked yet. Leave out what you did not check.';
    // A shortcut for the items that passed, only after the auditor says every one was checked.
    const left = c.elements.filter((e) => !marks.has(e.id)).length;
    setKids(restBox, !left || !marks.size ? null : pick.askRest
      ? h('div', { class: 'sup-ask-again', 'data-test': 'aud-rest-confirm' }, h('p', {}, h('b', {}, 'Have you checked every one?'), ` ${left} ${left === 1 ? 'item is' : 'items are'} not marked yet.`),
        h('div', { class: 'actions' },
          h('button', { class: 'btn btn-small', type: 'button', 'data-test': 'aud-rest-yes', onclick: () => { for (const e of c.elements) if (!marks.has(e.id)) marks.set(e.id, 'pass'); pick.askRest = false; drawForm(); } }, 'Yes, mark the rest as pass'),
          h('button', { class: 'btn btn-ghost btn-small', type: 'button', onclick: () => { pick.askRest = false; drawForm(); } }, 'No, go back')))
      : h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'aud-rest', onclick: () => { pick.askRest = true; drawForm(); restBox.querySelector('[data-test="aud-rest-yes"]')?.focus(); } }, 'Mark the rest as pass'));
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const missing = !where.value ? 'the area' : !pick.risk ? 'the type of area' : !marks.size ? 'at least one item' : null;
    if (missing) { setKids(status, h('p', { class: 'sup-status' }, `Choose ${missing} first.`)); return; }
    busy = true; save.disabled = true;
    try {
      const ids = (m) => [...marks].filter(([, v]) => v === m).map(([k]) => k);
      const out = await ctx.run('ospeli_support_audit_record', { locationId: where.value, riskCategory: pick.risk, passed: ids('pass'), failed: ids('fail') });
      setKids(status, h('div', { class: `card sup-result${out.belowPassMark ? ' is-below' : ''}` },
        h('p', {}, h('b', {}, `Saved: ${names.get(where.value)}, ${Math.round(out.score)}%`), ` (${out.passed} of ${out.audited} items passed${out.belowPassMark ? `, under the ${data.audits.checklist.passMarkText} pass mark` : ''}).`),
        out.failed.length ? [h('p', {}, h('b', {}, 'Needs action:')), h('ul', {}, out.failed.map((f) => h('li', {}, f.name)))] : h('p', {}, 'No item failed.')));
      ctx.toast('Audit saved');
      marks.clear();
      await load();
    } catch (err) {
      setKids(status, h('p', { class: 'sup-status' }, `Not saved. ${err.message}`));
    } finally { busy = false; save.disabled = false; }
  });

  const history = h('section', { class: 'section', 'aria-labelledby': 'aud-hist-h' });
  const day = (iso) => siteDate(iso, { day: 'numeric', month: 'short' }); // the site's day, as the header (#370)
  function drawHistory() {
    const { areas, audits } = data.audits;
    setKids(history, h('h2', { id: 'aud-hist-h' }, 'Results by area'),
      h('p', { class: 'meta' }, `Score = items passed / items checked. Pass mark ${data.audits.checklist.passMarkText}.`),
      // #209 item 1: the audit is a check by eye, and an item left unchecked is out of the score, so each audit says how many were checked.
      h('p', { class: 'meta', 'data-test': 'aud-by-eye' }, 'A check by eye shows what looks clean. It does not show that a surface is free of germs.'),
      areas.length ? h('ul', { class: 'sup-areas', 'data-test': 'aud-areas' }, areas.map((a) => {
        const here = audits.filter((x) => x.locationId === a.locationId);
        return h('li', { 'data-area': a.locationId },
          h('details', {}, h('summary', {},
            h('span', { class: 'sup-area-name' }, a.locationName),
            h('span', { class: `chip${a.belowPassMark ? ' sup-below' : ' sup-ok'}` }, `${Math.round(a.last.score)}%`),
            a.failedTwice ? h('span', { class: 'chip sup-below' }, 'Under the pass mark twice') : null,
            h('span', { class: 'meta' }, `${a.riskName} · ${a.audits} audits · last ${day(a.last.at)}`)),
          h('ul', { class: 'sup-audit-list' }, here.slice(0, 5).map((x) => h('li', {},
            h('b', {}, `${day(x.at)}: ${Math.round(x.score)}%`), h('span', { 'data-test': 'aud-checked' }, ` (${x.passed} passed; ${x.audited} of ${data.audits.checklist.elements.length} items checked)`),
            x.failed.length ? h('span', { class: 'meta' }, ` Needs action: ${x.failed.map((f) => f.name).join('; ')}`) : null)))));
      })) : h('p', { class: 'empty-state', 'data-test': 'aud-empty' }, "No cleaning audit has been recorded on this device yet. An area's results show here once its first audit is saved."));
  }

  const load = async () => {
    data = { audits: await ctx.run('ospeli_support_audits_list', { limit: 200 }) };
    if (mayRecord && !form.childElementCount) {
      form.append(h('h2', { id: 'aud-h' }, 'Record an audit'),
        h('div', { class: 'field' }, h('label', { for: 'aud-where' }, 'Area'), where),
        h('div', { class: 'field' }, h('span', { id: 'aud-risk-l', class: 'label' }, 'Type of area'), riskBox),
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Each item: tap Pass or Fail'), elBox),
        score, restBox, save, status);
    }
    if (mayRecord) drawForm();
    drawHistory();
    await props.load();
  };
  box.append(
    props.el,
    h('p', { class: 'card meta notice', 'data-test': 'aud-note' }, 'The list of items and the types of area are an example set, set locally, not a standard. Your site uses its own cleanliness standard.'),
    mayRecord ? form : h('p', { class: 'meta', 'data-test': 'read-only' }, `${roleById(ctx.role).name} can see the results. Audits are recorded by the Support services supervisor.`),
    history);
  return { el: box, load };
}

// ---------------------------------------------------------------- Linen and meals
// Linen is the shared stock item: every count, top-up, issue and stock-out here is an
// ospeli_stock_* command, filtered to the linen category. Meals are counts for a ward, a day and a
// meal. Front line (cleaner, ward): count an area's linen and ask for a top-up, then the meal
// count. Supervisor: what is under level, at zero and waiting, and meal waste by ward and meal.
const FRONT_LINE = ['cleaner', 'ward-nurse', 'ae-nic'];
const ISSUED_RECENT_HOURS = 4; // an issue this recent may still be on its way (example setting, not a standard), as in Stores
const MEAL_DAY = { today: 'Today', yesterday: 'Yesterday' };
const already = (err) => err?.code === 'conflict' && (err.detail?.already === true || err.detail?.confirm === 'again');
const hrsAgo = (iso, now) => Math.max(0, (Date.parse(now) - Date.parse(iso)) / 36e5);
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '–');
const fmtPct = (v) => (v == null ? 'None yet' : `${Math.round(v)}%`);
// Real elapsed time: "just now" under a minute, then minutes, then hours (the module's wait words).
const sinceWords = (iso, now) => { const m = Math.floor((Date.parse(now) - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : `${fmtWait(m)} ago`; };
const forWords = (iso, now) => { const m = Math.floor((Date.parse(now) - Date.parse(iso)) / 60000); return m < 1 ? 'under a minute' : fmtWait(m); };
const LEVELS_NOTE = 'Fill-to levels are set by your support services supervisor. The ones here are example settings, not a standard.';

// A whole number: − and + (each 48 px), or typed with the number pad. A number the field marks wrong
// is said beside it and never saved.
function stepper({ get, set, label, max = 500, test = null, base = null }) {
  const input = h('input', { type: 'number', inputmode: 'numeric', min: 0, max, step: 1, placeholder: base == null ? '–' : String(base), class: 'sup-num', 'aria-label': label, 'data-test': test });
  const msg = h('span', { class: 'sup-bad', role: 'alert', hidden: true });
  const mark = (why) => { if (why) { input.setAttribute('aria-invalid', 'true'); msg.textContent = why; msg.hidden = false; } else { input.removeAttribute('aria-invalid'); msg.textContent = ''; msg.hidden = true; } };
  const show = () => { const v = get(); input.value = v == null ? '' : String(v); mark(null); };
  input.addEventListener('input', () => {
    const raw = input.value.trim();
    if (raw === '' && !input.validity.badInput) { mark(null); set(null); return; }
    const n = Number(raw);
    const why = !/^\d+$/.test(raw) ? 'Use a whole number, for example 4.' : n > max ? `The most this takes is ${max}.` : null;
    mark(why);
    set(why ? undefined : n);
  });
  input.addEventListener('blur', () => { if (input.getAttribute('aria-invalid') !== 'true') show(); });
  show();
  const step = (d) => { const v = Number.isInteger(get()) ? get() : null; set(Math.min(max, Math.max(0, (v ?? base ?? (d > 0 ? 0 : 1)) + d))); show(); };
  return h('span', { class: 'sup-stepper-wrap' }, h('span', { class: 'sup-stepper' },
    h('button', { type: 'button', class: 'sup-step', 'aria-label': `One less: ${label}`, 'data-step': 'down', onclick: () => step(-1) }, '−'),
    input,
    h('button', { type: 'button', class: 'sup-step', 'aria-label': `One more: ${label}`, 'data-step': 'up', onclick: () => step(1) }, '+')), msg);
}

function linenScreen(ctx, { places, names }) {
  const box = h('div', { class: 'sup-linen' });
  const front = FRONT_LINE.includes(ctx.role);
  const wardIds = new Set(places.wards.map((w) => w.id));
  const isArea = (pid) => names.has(pid) && !names.get(pid).includes(', '); // a ward or department, never a bed
  const ui = {
    area: store.get('ospeli-support-linen-area'), counts: new Map(), result: null, askResult: null, saving: null,
    meal: { ward: null, day: 'today', meal: null, ordered: null, delivered: null, returned: null, result: null },
  };
  let data = null;
  let busy = false;
  const props = proposalsCard(ctx, { match: (p) => p.command === 'ospeli_support_meals_record' || (data && linenProposal(p)), describe: (p) => describeLinen(p), check: (p) => checkLinen(p) });
  const linenIds = () => new Set(data.items.items.map((i) => i.id));
  const itemName = (id) => data.items.items.find((i) => i.id === id)?.name || id;
  const may = (verb) => !!data.items.categories.find((c) => c.id === 'linen')?.roles[verb]?.includes(ctx.role);
  const linenLines = (q) => q.lines.filter((l) => linenIds().has(l.itemId));
  // The shared rule Today uses to send a person here (screens.js, #148), plus a top-up waiting for linen.
  function linenProposal(p) {
    if (shownOn(p, { linenIds: linenIds() }).includes('linen')) return true;
    if (p.input.requestId) return data.waiting.some((q) => q.id === p.input.requestId);
    return false;
  }
  // An agent's numbers get the question a person gets on this screen and on the ward count (#150).
  function checkLinen(p) {
    const i = p.input;
    if (p.command === 'ospeli_support_meals_record') return i.delivered > i.ordered ? `delivered (${i.delivered}) is more than ordered (${i.ordered}). Is that right?` : null;
    if (p.command !== 'ospeli_stock_count' || !data) return null;
    const big = (i.lines || []).map((l) => ({ ...l, row: data.levels.levels.find((r) => r.placeId === i.placeId && r.itemId === l.itemId) }))
      .filter((l) => l.row?.level && l.qty > l.row.level * CHECK_TIMES);
    return big.length ? `${big.map((l) => `${l.qty} of ${itemName(l.itemId).toLowerCase()} (fill-to level ${l.row.level})`).join('; ')}: more than ${CHECK_TIMES} times the level. Is that right?` : null;
  }
  function describeLinen(p) {
    const i = p.input;
    if (p.command === 'ospeli_support_meals_record') return `Meal count: ${names.get(i.wardId) || 'a ward'}, ${lower(MEAL_NAMES[i.meal] || 'a meal')}${i.date ? ` on ${i.date}` : ''}: ${i.ordered} ordered, ${i.delivered} delivered, ${i.returned} returned uneaten`;
    const lines = (i.lines || []).map((l) => `${itemName(l.itemId).toLowerCase()} ${l.qty}`).join(', ');
    if (p.command === 'ospeli_stock_count') return `Linen count: ${names.get(i.placeId) || 'an area'}: ${lines}`;
    if (p.command === 'ospeli_stock_request') return `Linen top-up for ${names.get(i.placeId) || 'an area'}: ${lines}`;
    if (p.command === 'ospeli_stock_issue') return `Issue linen top-up ${i.requestId}`;
    if (p.command === 'ospeli_stock_out_start') return `Linen stock-out: ${itemName(i.itemId).toLowerCase()} at ${names.get(i.placeId) || 'an area'}`;
    return p.command;
  }

  // After a meal save only the meals and the overview are read again: a meal changes no linen, and
  // each stock read replays the stock log, slow on a large log (#145). Every other load reads all.
  const load = async ({ mealsOnly = false } = {}) => {
    if (mealsOnly && data) {
      const [meals, ov] = await Promise.all([ctx.run('ospeli_support_meals_list', { days: 7, limit: 500 }), ctx.run('ospeli_support_overview', { days: 7 })]);
      Object.assign(data, { meals, ov });
      draw();
      await props.load();
      return;
    }
    const [items, levels, waiting, issued, outs, meals, ov] = await Promise.all([
      ctx.run('ospeli_stock_items', { category: 'linen', limit: 500 }),
      ctx.run('ospeli_stock_levels', { category: 'linen', format: 'short', limit: 500 }),
      ctx.run('ospeli_stock_requests', { limit: 200 }),
      ctx.run('ospeli_stock_requests', { state: 'issued', limit: 100 }),
      ctx.run('ospeli_stock_outs', { category: 'linen', state: 'open', limit: 50 }),
      ctx.run('ospeli_support_meals_list', { days: 7, limit: 500 }),
      ctx.run('ospeli_support_overview', { days: 7 })]);
    const ids = new Set(items.items.map((i) => i.id));
    const mine = (q) => q.lines.some((l) => ids.has(l.itemId));
    data = { items, levels, outs, meals, ov, waiting: waiting.requests.filter(mine), issued: issued.requests.filter(mine) };
    // The areas that keep linen (with a fill-to level), lowest first.
    const byArea = new Map();
    for (const r of levels.levels) {
      if (!isArea(r.placeId) || !r.level) continue;
      if (!byArea.has(r.placeId)) byArea.set(r.placeId, []);
      byArea.get(r.placeId).push(r);
    }
    const ratio = (r) => r.usable / r.level;
    for (const list of byArea.values()) list.sort((a, b) => ratio(a) - ratio(b) || (a.itemName < b.itemName ? -1 : 1));
    data.areas = [...byArea].sort((a, b) => ratio(a[1][0]) - ratio(b[1][0]) || ((names.get(a[0]) || '') < (names.get(b[0]) || '') ? -1 : 1));
    if (ui.area && !byArea.has(ui.area)) ui.area = null;
    if (!ui.meal.ward) ui.meal.ward = wardIds.has(ui.area) ? ui.area : null;
    draw();
    await props.load();
  };

  // The request still waiting for an item at a place, and an issue recent enough to be on its way (#113).
  const waitingFor = (placeId, itemId) => data.waiting.find((q) => q.placeId === placeId && q.lines.some((l) => l.itemId === itemId && l.left > 0)) || null;
  const onItsWay = (placeId, itemId) => data.issued.find((q) => q.placeId === placeId && q.issuedAt && hrsAgo(q.issuedAt, data.levels.asOf) < ISSUED_RECENT_HOURS && q.lines.some((l) => l.itemId === itemId && l.issued > 0)) || null;
  const toAsk = (placeId) => (data.areas.find(([a]) => a === placeId)?.[1] || []).filter((r) => r.usable < r.level && !waitingFor(placeId, r.itemId)).map((r) => ({ itemId: r.itemId, qty: r.level - r.usable }));

  // Every save: the button says "Saving…" and is off until the answer, an old message goes at once,
  // and the answer is drawn before the fresh read comes back.
  async function act(fn, kind = null) {
    if (busy) return;
    busy = true; ui.saving = kind;
    if (kind === 'count') ui.result = null;
    if (kind === 'ask' || kind === 'cancel') ui.askResult = null;
    if (kind === 'meal') ui.meal.result = null;
    if (kind) draw();
    try { await fn(); } finally { busy = false; ui.saving = null; if (kind) draw(); await load({ mealsOnly: kind === 'meal' }); }
  }
  // A count records what is on the shelf and asks for nothing: what is under level is then shown
  // with one button to ask for it, so a wrong count never sends a wrong top-up by itself.
  const saveCount = () => {
    const lines = [...ui.counts].filter(([, v]) => Number.isInteger(v)).map(([itemId, qty]) => ({ itemId, qty }));
    if (!lines.length) { ui.result = { error: 'Count at least one item first: tap − or + from the number on record, or type the number on the shelf.' }; draw(); return; }
    act(async () => {
      try {
        const out = await ctx.run('ospeli_stock_count', { placeId: ui.area, lines, seenSeq: data.levels.asOfSeq, raiseRequest: false });
        ui.counts.clear();
        // The edited lines at once, before the fresh read.
        const rows = data.areas.find(([a]) => a === ui.area)?.[1] || [];
        for (const l of lines) { const r = rows.find((x) => x.itemId === l.itemId); if (r && out.status !== 'proposed') r.usable = l.qty; }
        ui.result = out.status === 'proposed' ? { ok: 'Sent for a person to accept.' } : { ok: `Saved: ${lines.length} ${lines.length === 1 ? 'item' : 'items'} counted at ${names.get(ui.area)}.`,
          under: out.underLevel.map((u) => `${itemName(u.itemId)} is ${u.shortBy} under its level.`) };
        ctx.toast('Linen count saved');
      } catch (err) {
        ui.result = { error: err.code === 'conflict' && err.detail?.changed ? `Not saved: linen moved here since this screen opened (a top-up or another count). The numbers are fresh now: count ${err.detail.changed.map((x) => itemName(x).toLowerCase()).join(', ')} again.` : `Not saved. ${err.message}` };
      }
    }, 'count');
  };
  const cancelTopUp = (q, reason) => act(async () => {
    try {
      await ctx.run('ospeli_stock_request_cancel', { requestId: q.id, reason, expectedState: q.state });
      ui.askResult = { where: 'area', placeId: q.placeId, ok: 'Top-up cancelled. Nothing more will be issued for it.' };
      ctx.toast('Top-up cancelled');
    } catch (err) {
      ui.askResult = { where: 'area', placeId: q.placeId, error: err.detail?.state === 'issued' ? 'Not cancelled: the store has already issued it.' : `Not cancelled. ${err.message}` };
    }
  }, 'cancel');
  const askTopUp = (placeId, lines, where = 'area') => act(async () => {
    try {
      const out = await ctx.run('ospeli_stock_request', { placeId, lines });
      const words = `${lines.map((l) => `${itemName(l.itemId).toLowerCase()} ${l.qty}`).join(', ')}`;
      ui.askResult = { where, placeId, ok: out.status === 'proposed' ? 'Sent for a person to accept.' : `Top-up asked for: ${words}. The store issues it.` };
      ctx.toast('Top-up asked for');
    } catch (err) {
      ui.askResult = { where, placeId, error: err.code === 'conflict' && err.detail?.existing ? 'Already asked for: that top-up is waiting. Nothing new was sent.' : `Not saved. ${err.message}` };
    }
  }, 'ask');
  const issue = (q) => act(async () => {
    try { await ctx.run('ospeli_stock_issue', { requestId: q.id, expectedState: q.state }); ctx.toast(`Issued: ${q.id}`); } catch (err) { ctx.toast(err.detail?.state === 'issued' ? 'Already issued.' : `Not saved. ${err.message}`); }
  });
  const declare = (row, cause) => act(async () => {
    try { await ctx.run('ospeli_stock_out_start', { itemId: row.itemId, placeId: row.placeId, cause }); ctx.toast('Stock-out recorded'); } catch (err) { ctx.toast(err.detail?.existing ? 'Already recorded.' : `Not saved. ${err.message}`); }
  });
  const setGuide = (on) => act(async () => { try { await ctx.run('ospeli_support_guide_set', { on }); ctx.toast(`Guide ${on ? 'on' : 'off'}`); } catch (err) { ctx.toast(`Not saved. ${err.message}`); } });
  const saveMeal = () => {
    const m = ui.meal;
    const missing = !m.ward ? 'the ward' : !m.meal ? 'the meal' : [m.ordered, m.delivered, m.returned].some((v) => !Number.isInteger(v)) ? 'all three numbers' : null;
    if (missing) { m.result = { error: `Fill in ${missing} first.` }; draw(); return; }
    // More delivered than ordered is often a slip on − or +: ask once, then save what was entered (#150).
    const key = JSON.stringify([m.ward, m.day, m.meal, m.ordered, m.delivered, m.returned]);
    if (m.delivered > m.ordered && m.checked !== key) {
      m.checked = key;
      m.result = { ask: `Delivered (${m.delivered}) is more than ordered (${m.ordered}). Is that right? Check the numbers, or tap Save again to keep them.` };
      draw(); return;
    }
    m.checked = null;
    act(async () => {
    const date = m.day === 'today' ? data.meals.today : prevDay(data.meals.today);
    try {
      const out = await ctx.run('ospeli_support_meals_record', { wardId: m.ward, date, meal: m.meal, ordered: m.ordered, delivered: m.delivered, returned: m.returned });
      m.result = { ok: out.status === 'proposed' ? 'Sent for a person to accept.' : `${out.replaced ? 'Corrected' : 'Saved'}: ${names.get(m.ward)}, ${lower(MEAL_DAY[m.day])}, ${lower(MEAL_NAMES[m.meal])}: ${m.returned} of ${m.delivered} returned uneaten (${pct(m.returned, m.delivered)}).` };
      Object.assign(m, { ordered: null, delivered: null, returned: null });
      ctx.toast('Meal count saved');
    } catch (err) {
      m.result = already(err) ? { ok: 'Already saved a moment ago. Nothing new was saved.' } : { error: `Not saved. ${err.message}` };
    }
    }, 'meal');
  };

  function draw() {
    if (!data.items.stores.length && !data.areas.length) {
      setKids(box, h('p', { class: 'card notice', 'data-test': 'linen-empty' }, 'No linen is kept on this device yet: the example hospital here has no store and no linen fill-to levels. Meals can still be counted below.'), mealsCard());
      return;
    }
    // A redraw (after a save, another tab, the minute tick) keeps the field a person is in.
    const a = document.activeElement;
    const key = a && box.contains(a) ? [a.closest('[data-item]')?.dataset.item || '', a.dataset.test || a.id || a.dataset.step || ''] : null;
    const manager = managerView();
    setKids(box, props.el,
      front ? [countCard(), mealsCard(), manager] : [manager, countCard(), mealsCard()],
      h('p', { class: 'card meta notice', 'data-test': 'linen-not-for' }, `${MEALS_WORDS} Measures linen and meal counts by ward, never a person.`));
    if (key) {
      const scope = key[0] ? box.querySelector(`[data-item="${CSS.escape(key[0])}"]`) : box;
      const el = scope && [...scope.querySelectorAll('input, select, button')].find((x) => (x.dataset.test || x.id || x.dataset.step || '') === key[1]);
      el?.focus();
    }
  }

  // ---- front line: one area's linen, lowest first, with one button to save the count and one to ask for a top-up
  function countCard() {
    const mayCount = may('count'); const mayAsk = may('request');
    const pick = h('select', { id: 'lin-area', 'data-test': 'linen-area' }, h('option', { value: '' }, 'Choose your area'),
      data.areas.map(([a]) => new Option(names.get(a), a, false, a === ui.area)));
    pick.addEventListener('change', () => { ui.area = pick.value || null; store.set('ospeli-support-linen-area', ui.area); ui.counts.clear(); ui.result = null; ui.askResult = null; if (wardIds.has(ui.area)) ui.meal.ward = ui.area; draw(); box.querySelector('#lin-area')?.focus(); });
    const head = [h('h2', { id: 'lin-count-h' }, 'Linen'), h('div', { class: 'field' }, h('label', { for: 'lin-area' }, 'Area'), pick)];
    if (!data.areas.length) return h('section', { class: 'card sup-form', 'aria-labelledby': 'lin-count-h', 'data-test': 'linen-count' }, head, h('p', { class: 'meta', 'data-test': 'linen-no-levels' }, 'No area has a linen fill-to level yet. The support services supervisor sets them.'));
    if (!ui.area) return h('section', { class: 'card sup-form', 'aria-labelledby': 'lin-count-h', 'data-test': 'linen-count' }, head, h('p', { class: 'meta' }, 'Choose your area to see its linen against the fill-to levels.'));
    const rows = data.areas.find(([a]) => a === ui.area)[1];
    const now = data.levels.asOf;
    const list = h('ul', { class: 'sup-linen-rows', 'data-test': 'linen-rows' }, rows.map((r) => {
      const under = r.usable < r.level;
      const q = waitingFor(r.placeId, r.itemId); const way = onItsWay(r.placeId, r.itemId);
      return h('li', { 'data-item': r.itemId, class: under ? 'is-under' : null },
        h('p', { class: 'sup-lin-line' }, h('b', {}, r.itemName), h('span', { class: 'sup-lin-n', 'data-test': 'linen-have' }, `${r.usable} of ${r.level}`),
          h('span', { class: `chip ${under ? 'sup-below' : 'sup-ok'}`, 'data-test': 'linen-topup' }, under ? `top up ${r.level - r.usable}` : 'at level')),
        h('span', { class: 'sup-bar', 'aria-hidden': 'true' }, h('span', { style: `width:${Math.min(100, Math.round((100 * r.usable) / r.level))}%` })),
        way ? h('p', { class: 'sup-fact', 'data-test': 'on-its-way' }, `Issued from the store ${sinceWords(way.issuedAt, now)}: on its way. Count it once it is on the shelf.`)
          : q ? h('p', { class: 'meta', 'data-test': 'top-up-waiting' }, `Top-up asked for ${sinceWords(q.raisedAt, now)}: ${q.state === 'part' ? 'part issued from the store' : 'waiting for the store'}.`) : null,
        mayCount ? h('div', { class: 'sup-lin-count' }, h('span', { class: 'meta', 'data-test': 'on-record' }, `Count now (on record: ${r.usable})`),
          stepper({ get: () => ui.counts.get(r.itemId) ?? null, set: (v) => { if (v == null) ui.counts.delete(r.itemId); else ui.counts.set(r.itemId, v); label(); }, label: `${r.itemName}, how many are on the shelf`, test: 'linen-count-input', base: r.usable })) : null);
    }));
    const saving = ui.saving === 'count';
    const save = h('button', { class: 'btn btn-big sup-main', type: 'button', 'data-cmd': 'ospeli_stock_count', 'data-test': 'linen-save', disabled: saving, 'aria-disabled': String(saving), onclick: () => saveCount() });
    function label() { const n = [...ui.counts.values()].filter(Number.isInteger).length; save.textContent = saving ? 'Saving…' : n ? `Save count (${n} ${n === 1 ? 'item' : 'items'})` : 'Save count'; }
    label();
    const ask = toAsk(ui.area);
    const anyWaiting = rows.some((r) => r.usable < r.level && waitingFor(ui.area, r.itemId));
    const askBox = !mayAsk ? null : ask.length
      ? h('div', { class: 'sup-ask-topup' }, h('p', { class: 'meta', 'data-test': 'will-ask' }, `Asks the store for: ${ask.map((l) => `${itemName(l.itemId).toLowerCase()} ${l.qty}`).join(', ')}.`),
        h('button', { class: 'btn btn-big sup-topup', type: 'button', 'data-cmd': 'ospeli_stock_request', 'data-test': 'linen-ask', disabled: ui.saving === 'ask', onclick: () => askTopUp(ui.area, ask) },
          ui.saving === 'ask' ? 'Asking…' : ask.length === 1 ? `Ask for a top-up (${ask[0].qty})` : `Ask for a top-up (${ask.length} items)`))
      : h('p', { class: 'meta', 'data-test': 'no-ask' }, anyWaiting ? 'A top-up is already asked for everything under level.' : 'Nothing is under its fill-to level.');
    const res = ui.result ? h('div', { class: `card sup-result${ui.result.error ? ' is-below' : ''}`, role: 'status', 'data-test': 'linen-result' },
      h('p', {}, h('b', {}, ui.result.error || ui.result.ok)),
      ui.result.under ? (ui.result.under.length ? ui.result.under.map((u) => h('p', { 'data-test': 'linen-under-line' }, u)) : h('p', {}, 'Nothing counted is under its fill-to level.')) : null) : null;
    // Top-ups still waiting for this area, with a way to withdraw one (the shared cancel, one confirm: the reason).
    const mayCancel = can(ctx.role, 'ospeli_stock_request_cancel') && (may('request') || may('count') || may('issue'));
    const reasons = data.items.picks.requestCancelReasons.filter((x) => x !== 'Other');
    const mineWaiting = data.waiting.filter((q) => q.placeId === ui.area);
    const waitingBox = mineWaiting.length ? h('section', { class: 'sup-waiting', 'aria-labelledby': 'lin-wait-h', 'data-test': 'linen-waiting' },
      h('h3', { id: 'lin-wait-h' }, `Top-ups waiting for this area (${mineWaiting.length})`),
      h('ul', { class: 'sup-list-plain' }, mineWaiting.map((q) => h('li', { class: 'sup-row', 'data-request': q.id },
        h('div', { class: 'sup-row-text' }, h('p', {}, h('b', {}, linenLines(q).map((l) => `${itemName(l.itemId)} ${l.left}`).join(', '))),
          h('p', { class: 'meta' }, `Asked for ${sinceWords(q.raisedAt, now)}: ${q.state === 'part' ? 'part issued from the store' : 'waiting for the store'}.`)),
        mayCancel ? h('details', { class: 'sup-cancel', 'data-test': 'cancel-top-up' }, h('summary', {}, 'Cancel this top-up'),
          h('p', { class: 'meta' }, 'Why? Tap one to cancel it.'),
          h('div', { class: 'sup-reasons' }, reasons.map((x) => h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_stock_request_cancel', 'data-reason': x, disabled: ui.saving === 'cancel', onclick: () => cancelTopUp(q, x) }, x)))) : null)))) : null;
    const askRes = ui.askResult?.where === 'area' && ui.askResult.placeId === ui.area ? h('p', { class: 'sup-status', role: 'status', 'data-test': 'linen-ask-result' }, ui.askResult.error || ui.askResult.ok) : null;
    return h('section', { class: 'card sup-form', 'aria-labelledby': 'lin-count-h', 'data-test': 'linen-count' }, head,
      h('p', { class: 'meta', 'data-test': 'levels-note' }, LEVELS_NOTE),
      mayCount ? h('p', { class: 'sup-hint' }, 'Count what is on the shelf, then save. Each box starts at the number on record: tap − or +, or type. Saving asks for nothing: then you choose to ask for a top-up. Leave an item alone if you did not count it: untouched boxes are not saved.')
        : h('p', { class: 'meta', 'data-test': 'read-only' }, `${roleById(ctx.role).name} can see the linen. It is counted by ${roleNames(data.items.categories.find((c) => c.id === 'linen').roles.count)}.`),
      list, mayCount ? save : null, res, askBox, askRes, waitingBox);
  }

  // ---- meals: one ward, one day, one meal; three whole numbers
  function mealsCard() {
    const m = ui.meal;
    const mayRecord = can(ctx.role, 'ospeli_support_meals_record');
    const ward = h('select', { id: 'meal-ward', 'data-test': 'meal-ward' }, h('option', { value: '' }, 'Choose the ward'), places.wards.map((w) => new Option(w.name, w.id, false, w.id === m.ward)));
    ward.addEventListener('change', () => { m.ward = ward.value || null; m.result = null; draw(); box.querySelector('#meal-ward')?.focus(); });
    const chips = (list, key, test) => h('div', { class: 'sup-choices', role: 'group', 'aria-label': test }, list.map(([id, label]) => h('button', {
      class: 'chip-btn sup-choice', type: 'button', 'aria-pressed': String(m[key] === id), 'data-test': `${test}-${id}`,
      onclick: () => { m[key] = id; m.result = null; draw(); box.querySelector(`[data-test="${test}-${id}"]`)?.focus(); } }, label)));
    const date = m.day === 'today' ? data?.meals.today : prevDay(data?.meals.today);
    const saved = m.ward && m.meal ? data?.meals.records.find((x) => x.wardId === m.ward && x.date === date && x.meal === m.meal) : null;
    const nums = [['ordered', 'Ordered'], ['delivered', 'Delivered'], ['returned', 'Returned uneaten']];
    // Correcting a saved count starts from the saved numbers (#145). Numbers filled in for another
    // ward, day or meal and left as they were are cleared when the choice changes.
    const at = `${m.ward}|${date}|${m.meal}`;
    if (m.prefill && m.prefill.at !== at && nums.every(([k]) => m[k] === m.prefill[k])) { for (const [k] of nums) m[k] = null; m.prefill = null; }
    if (saved && nums.every(([k]) => m[k] == null)) { m.prefill = { at }; for (const [k] of nums) { m[k] = saved[k]; m.prefill[k] = saved[k]; } }
    const saving = ui.saving === 'meal';
    const save = h('button', { class: 'btn btn-big', type: 'button', 'data-cmd': 'ospeli_support_meals_record', 'data-test': 'meal-save', disabled: saving, 'aria-disabled': String(saving), onclick: () => saveMeal() }, saving ? 'Saving…' : saved ? 'Save the correction' : 'Save meal count');
    return h('section', { class: 'card sup-form', 'aria-labelledby': 'meal-h', 'data-test': 'meals' },
      h('h2', { id: 'meal-h' }, 'Meals'),
      h('p', { class: 'meta', 'data-test': 'meals-note' }, MEALS_WORDS),
      mayRecord ? [
        h('div', { class: 'field' }, h('label', { for: 'meal-ward' }, 'Ward'), ward),
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Day'), chips(Object.entries(MEAL_DAY), 'day', 'meal-day')),
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Meal'), chips(Object.entries(MEAL_NAMES), 'meal', 'meal-pick')),
        saved ? h('p', { class: 'sup-fact', 'data-test': 'meal-saved' }, `Saved already: ${saved.ordered} ordered, ${saved.delivered} delivered, ${saved.returned} returned uneaten. The boxes start from these: change what was wrong and save the correction.`) : null,
        h('div', { class: 'sup-meal-nums' }, nums.map(([key, label]) => h('div', { class: 'field sup-meal-n' }, h('span', { class: 'label' }, label),
          stepper({ get: () => m[key], set: (v) => { m[key] = v === undefined ? NaN : v; }, label: `${label}, meals`, test: `meal-${key}` })))),
        save,
        m.result ? h('p', { class: 'sup-status', role: 'status', 'data-test': 'meal-result' }, m.result.error || m.result.ask || m.result.ok) : null,
      ] : h('p', { class: 'meta', 'data-test': 'read-only' }, `${roleById(ctx.role).name} can see the meal counts. They are recorded by ${roleNames(commandByName('ospeli_support_meals_record').roles)}.`));
  }

  // ---- the supervisor's view: what is under level, at zero and waiting; meal waste by ward and meal
  function managerView() {
    const k = Object.fromEntries(data.ov.kpis.map((x) => [x.id, x]));
    const under = data.areas.map(([a, rows]) => [a, rows.filter((r) => r.usable < r.level)]).filter(([, rows]) => rows.length);
    const now = data.levels.asOf;
    const atZero = [...data.outs.stockOuts.map((s) => ({ ...s, declared: true })), ...data.outs.notDeclared.filter((x) => isArea(x.placeId)).map((x) => ({ ...x, declared: false }))];
    const waiting = data.waiting.filter((q) => isArea(q.placeId));
    const g = data.ov.guide;
    const mine = g.suggestions.filter((s) => !TASK_RULES.includes(s.rule));
    const mayToggle = can(ctx.role, 'ospeli_support_guide_set');
    const causes = data.items.picks.stockOutCauses;
    const mayDeclare = can(ctx.role, 'ospeli_stock_out_start') && (may('count') || may('issue') || may('levels'));
    const meal = k['meal-waste']; const lin = k['linen-stock-outs'];
    return h('section', { class: 'section sup-manager', 'aria-labelledby': 'lin-man-h', 'data-test': 'linen-manager' },
      h('h2', { id: 'lin-man-h' }, 'Linen and meals at a glance'),
      h('div', { class: 'stats sup-lin-stats', 'data-test': 'linen-stats' },
        h('div', { class: 'stat', 'data-stat': 'under' }, h('span', {}, 'Linen under level'), h('b', {}, String(under.reduce((n, [, r]) => n + r.length, 0))), h('span', {}, `items in ${under.length} ${under.length === 1 ? 'area' : 'areas'}`)),
        h('div', { class: 'stat', 'data-stat': 'zero' }, h('span', {}, 'Linen at zero now'), h('b', {}, String(atZero.length)), h('span', {}, `${data.outs.stockOuts.length} declared`)),
        h('div', { class: 'stat', 'data-stat': 'waiting' }, h('span', {}, 'Top-ups waiting'), h('b', {}, String(waiting.length)), h('span', {}, waiting.length ? `oldest asked for ${sinceWords(waiting[0].raisedAt, now)}` : 'none waiting')),
        h('div', { class: 'stat', 'data-stat': 'meal-waste' }, h('span', {}, 'Meals returned uneaten'), h('b', {}, fmtPct(meal.value)), h('span', {}, `${meal.numerator} of ${meal.denominator} delivered, ${data.ov.period.days} days`),
          h('button', { class: 'linkish sup-link', type: 'button', 'data-test': 'to-meal-waste', onclick: () => box.querySelector('#lin-meal-h')?.scrollIntoView({ block: 'start' }) }, 'See by ward and meal'))),
      h('p', { class: 'meta', 'data-test': 'levels-note' }, LEVELS_NOTE),
      // The guide: the linen and meal rules, each with its basis; a prefilled button a person taps.
      h('section', { class: 'card sup-guide', 'data-test': 'linen-guide', 'data-on': String(g.on), 'aria-labelledby': 'lin-guide-h' },
        h('div', { class: 'sup-guide-head' }, h('h3', { id: 'lin-guide-h' }, 'Guide'),
          mayToggle ? h('button', { class: 'btn btn-ghost btn-small guide-switch', type: 'button', 'aria-pressed': String(g.on), 'data-cmd': 'ospeli_support_guide_set', 'data-test': 'linen-guide-switch', onclick: () => setGuide(!g.on) }, g.on ? 'Guide on: switch off' : 'Guide off: switch on') : null),
        g.on ? [
          h('p', { class: 'meta' }, 'Fixed rules, not AI. They suggest; you decide. Nothing changes until you tap.'),
          mine.length ? h('ul', { class: 'sup-sugg' }, mine.map((s) => h('li', { 'data-rule': s.rule, 'data-test': 'linen-suggestion', 'data-id': s.id },
            h('p', {}, h('b', {}, s.text)), h('p', { class: 'meta' }, s.why),
            s.action && can(ctx.role, s.action.command) && may('request') ? h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': s.action.command, 'data-test': 'linen-follow',
              onclick: () => act(async () => { try { for (const input of s.action.inputs) await ctx.run(s.action.command, input); ctx.toast('Top-up asked for'); } catch (err) { ctx.toast(err.detail?.existing ? 'Already asked for.' : `Not saved. ${err.message}`); } }) }, s.action.label) : null,
            h('details', { class: 'sup-def' }, h('summary', {}, 'Why this rule'), h('p', {}, s.basis)))))
            : h('p', { 'data-test': 'linen-no-suggestion' }, 'Nothing to suggest about linen or meals right now.'),
        ] : h('p', { 'data-test': 'linen-guide-off' }, 'The guide is off. Counts, top-ups and meals work the same.')),
      h('section', { class: 'section', 'aria-labelledby': 'lin-under-h' }, h('h3', { id: 'lin-under-h' }, `Under the fill-to level (${under.length} ${under.length === 1 ? 'area' : 'areas'})`),
        under.length ? h('ul', { class: 'sup-areas-under', 'data-test': 'linen-under' }, under.map(([a, rows]) => {
          const ask = toAsk(a);
          const qs = [...new Set(rows.map((r) => waitingFor(a, r.itemId)).filter(Boolean))];
          return h('li', { class: 'sup-row', 'data-area': a },
            h('div', { class: 'sup-row-text' }, h('p', { class: 'sup-what' }, h('b', {}, names.get(a))),
              h('p', { class: 'sup-under-items' }, rows.map((r) => `${r.itemName} ${r.usable} of ${r.level}`).join(' · ')),
              qs.map((q) => h('p', { class: 'meta', 'data-request': q.id }, `${q.id}: ${q.state === 'part' ? 'part issued' : 'waiting'}, asked for ${sinceWords(q.raisedAt, now)}: ${linenLines(q).map((l) => `${itemName(l.itemId).toLowerCase()} ${l.left}`).join(', ')}`)),
              !qs.length ? h('p', { class: 'sup-fact', 'data-test': 'none-asked' }, 'No top-up asked for') : null,
              ui.askResult?.where === 'manager' && ui.askResult.placeId === a ? h('p', { class: 'sup-status', role: 'status' }, ui.askResult.error || ui.askResult.ok) : null),
            h('div', { class: 'sup-row-acts' },
              ask.length && may('request') ? h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': 'ospeli_stock_request', 'data-test': 'manager-ask', onclick: () => askTopUp(a, ask, 'manager') }, `Ask for a top-up (${ask.length})`) : null,
              may('issue') ? qs.map((q) => h('button', { class: 'btn btn-small sup-done', type: 'button', 'data-cmd': 'ospeli_stock_issue', 'data-request': q.id, onclick: () => issue(q) }, `Issue ${q.id}`)) : null));
        })) : h('p', { class: 'sup-empty', 'data-test': 'linen-all-at-level' }, 'Every area is at or over its linen fill-to level.'),
        may('issue') || !waiting.length ? null : h('p', { class: 'meta' }, `Top-ups are issued from the store by ${roleNames(data.items.categories.find((c) => c.id === 'linen').roles.issue)}. Issued is not yet on the shelf: the area's next count shows it.`)),
      h('section', { class: 'section', 'aria-labelledby': 'lin-zero-h' }, h('h3', { id: 'lin-zero-h' }, `Linen at zero now (${atZero.length})`),
        atZero.length ? h('ul', { class: 'sup-list-plain', 'data-test': 'linen-zero' }, atZero.map((x) => h('li', { class: 'sup-row is-urgent', 'data-zero': `${x.itemId}@${x.placeId}` },
          h('div', { class: 'sup-row-text' }, h('p', {}, h('b', {}, `${x.itemName}, ${names.get(x.placeId) || x.placeName}`)),
            h('p', { class: 'meta' }, x.declared ? `Stock-out ${x.id} declared ${sinceWords(x.startedAt, now)}: ${lower(x.cause)}` : `Nothing usable for ${forWords(x.since, now)} (since the last count). Not declared as a stock-out.`)),
          !x.declared && mayDeclare ? h('details', { class: 'sup-cancel' }, h('summary', {}, 'Record as a stock-out'),
            h('div', { class: 'sup-cancel-body' }, (() => {
              // Nothing is chosen for the person: the button waits for a cause.
              const sel = h('select', { 'aria-label': `Cause: ${x.itemName}, ${names.get(x.placeId)}`, 'data-test': 'cause' }, h('option', { value: '' }, 'Choose a cause'), causes.map((c) => new Option(c, c)));
              const btn = h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_stock_out_start', disabled: true, onclick: () => { if (sel.value) declare(x, sel.value); } }, 'Record it');
              sel.addEventListener('change', () => { btn.disabled = !sel.value; });
              return [sel, btn]; })())) : null)))
          : h('p', { class: 'empty-state', 'data-test': 'linen-none-zero' }, 'All clear: no linen item is at zero in any area. An item shows here when a count finds none left or a stock-out is recorded.')),
      h('section', { class: 'section', 'aria-labelledby': 'lin-meal-h' }, h('h3', { id: 'lin-meal-h' }, `Meal waste by ward and meal, last ${data.ov.period.days} days`),
        h('p', { class: 'meta' }, `Meals returned uneaten / meals delivered. A meal with no record is left out, never counted as zero. The guide's usual level is ${data.meals.settings.usualPercent}% (example setting, not a standard; no published figure for whole meals returned).`),
        meal.byWard?.length ? h('ul', { class: 'sup-meal-waste', 'data-test': 'meal-waste' }, meal.byWard.map((w) => h('li', { 'data-ward': w.id },
          h('p', { class: 'sup-mw-head' }, h('b', {}, w.name), h('span', {}, `${fmtPct(w.value)} (${w.numerator} of ${w.denominator})`)),
          h('p', { class: 'sup-mw-meals' }, w.byMeal.map((x) => h('span', { class: `chip${x.value != null && x.value > data.meals.settings.usualPercent ? ' sup-below' : ''}`, 'data-meal': x.id }, `${x.name}: ${fmtPct(x.value)}`))))))
          : h('p', { class: 'meta', 'data-test': 'meal-waste-empty' }, 'No meal has been counted in these days.')),
      h('div', { class: 'sup-kpis', 'data-test': 'linen-kpis' }, [lin, meal].map((x) => h('div', { class: 'card sup-kpi', 'data-kpi': x.id, 'data-n': x.n },
        h('p', { class: 'sup-kpi-name' }, x.name), h('p', { class: 'sup-kpi-value' }, fmtPct(x.value)),
        x.id === 'linen-stock-outs' ? [h('p', { class: 'meta' }, `${x.numerator} of ${x.denominator} area-shifts with a linen item at zero`),
          h('p', { class: 'meta', 'data-test': 'by-shift' }, x.byShift.map((b) => `${b.name}: ${fmtPct(b.value)} (${b.numerator} of ${b.denominator})`).join(' · ')),
          h('p', { class: 'meta', 'data-test': 'uncounted' }, `${x.uncounted} area-shifts had no count: each keeps the last count and the top-ups issued since, so an uncounted shift may hide a stock-out. A top-up counts as arrived when the store issues it. So this figure can read low.`)]
          : h('p', { class: 'meta' }, `${x.numerator} of ${x.denominator} meals delivered came back uneaten`),
        h('details', { class: 'sup-def' }, h('summary', {}, 'How it is counted'),
          h('p', {}, x.definition), h('p', {}, `Counts: ${x.counts}`), h('p', {}, `Out of: ${x.outOf}`), h('p', {}, `Leaves out: ${x.leavesOut}`), h('p', {}, `Source: ${x.source}`), h('p', {}, `Target: ${x.targetText}`))))));
  }
  return { el: box, load };
}
const MEAL_NAMES = { breakfast: 'Breakfast', midday: 'Midday meal', evening: 'Evening meal' };
const MEALS_WORDS = 'Counts only. Diets and allergies are not handled here: they stay with your site\'s own catering and clinical process.';
const prevDay = (date) => (date ? new Date(Date.parse(`${date}T00:00:00Z`) - 864e5).toISOString().slice(0, 10) : null);
