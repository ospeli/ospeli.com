// Primary and community care: the screens. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
//   #/community/round     Today's round (community nurse; phone first): pick the round, then at each
//                          stop tap Arrived and Done, or pick why it could not be visited; Undo a slip
//   #/community/missed    The missed queue (clinic coordinator): pick the next step for each missed visit
//   #/community/summary   Summary (community services manager, 1280 px): today's sessions, the four
//                          measures with definitions, the guide and its switch
// Arrived, Done, could not visit and undo are the shared ospeli_slots_* commands. A patient is a code,
// an area is a zone code. Measures rounds and sessions, never a person.
import { h, setKids, moduleStyle, redrawOnChange } from '../ui.js';
import { roundPercent } from '../../core/percent.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';

const TITLES = { round: 'Today\'s round', missed: 'Missed visits', summary: 'Summary' };
function screensFor(role) {
  if (role === 'community-nurse') return ['round'];
  if (role === 'clinic-coordinator') return ['missed', 'round', 'summary'];
  if (role === 'community-manager') return ['summary', 'missed', 'round'];
  return ['summary'];
}
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
const LOCK_MS = 3e3; // after a tap, that stop's buttons wait this long: a second tap cannot record the next step
const ROUND_KEY = 'ospeli-community-round';
const remembered = () => { try { return localStorage.getItem(ROUND_KEY); } catch { return null; } };
const remember = (id) => { try { localStorage.setItem(ROUND_KEY, id); } catch { /* private window: not remembered */ } };
// #192: kept true at both ends (never 100 while some are missing, never 0 while some are there).
const pct = (x, n, d) => (x == null ? 'None yet' : `${roundPercent(x * 100, n, d)}%`);
const openPanels = new Set();
const detailsBox = (label, test, key, ...kids) => h('details', { class: 'cm-more', 'data-test': test, open: openPanels.has(key),
  ontoggle: (e) => { if (e.currentTarget.open) openPanels.add(key); else openPanels.delete(key); } }, h('summary', {}, label), ...kids);

export async function render(el, ctx) {
  await moduleStyle('community');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Community care'), h('h1', {}, TITLES[screen])));
  const tabs = screens.length > 1 ? h('nav', { class: 'cm-tabs', 'aria-label': 'Community care' },
    screens.map((s) => h('a', { href: `#/community/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s]))) : null;
  const view = { round: roundScreen, missed: missedScreen, summary: summaryScreen }[screen](ctx);
  const root = h('div', { class: 'mod-community cm', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, view.el);
  el.append(root);
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  // A device that loses or gets back its connection to its site server redraws (taps need one).
  const watch = new MutationObserver(() => view.draw());
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-site'] });
  const tick = setInterval(() => view.load(), 60e3);
  return () => { off(); clearInterval(tick); watch.disconnect(); };
}

// Commands for a person, safely: a second tap while the first runs does nothing; the steps run in
// order and stop at the first refusal; after them, one full reload.
function runner(ctx, reload) {
  let busy = false;
  return async function act(steps, words) {
    if (busy) return null;
    busy = true;
    let out = null;
    try {
      for (const s of steps) out = await ctx.run(s.command, s.input);
      if (words) ctx.toast(out?.status === 'proposed' ? `Suggested: ${words}. It waits for a person.` : words);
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
const proposalWords = (p) => {
  const i = p.input || {};
  if (p.command === 'ospeli_community_missed_next_step') return `Next step for missed visit ${i.appointmentId}: ${i.step}`;
  if (p.command === 'ospeli_community_missed_next_step_undo') return `Undo the next step for missed visit ${i.appointmentId}: ${i.step}`;
  if (p.command === 'ospeli_slots_step') return `Visit ${i.appointmentId}: ${i.step}${i.reason ? ` (${i.reason})` : ''}`;
  if (p.command === 'ospeli_slots_cancel') return `Visit ${i.appointmentId} not visited: ${i.reason}`;
  return null;
};
const proposals = (ctx) => proposalsCard(ctx, { describe: proposalWords, match: (p) => /^ospeli_community_/.test(p.command) });

// ---------------------------------------------------------------- Today's round (phone first)
function roundScreen(ctx) {
  const box = h('div', { class: 'cm-round' });
  const ui = { round: remembered(), lock: new Map(), notFor: null, notPick: null, follow: false };
  const mayStep = can(ctx.role, 'ospeli_slots_step');
  const mayUndo = can(ctx.role, 'ospeli_slots_step_correct');
  let data = null;
  const load = async () => {
    data = await ctx.run('ospeli_community_round', { limit: 20 });
    const rounds = data.sessions.filter((s) => s.sessionType === 'home-visit-round');
    if (!rounds.some((s) => s.round === ui.round)) ui.round = rounds[0]?.round || data.rounds[0].id;
    draw();
  };
  const act = runner(ctx, load);
  const locked = (s) => (ui.lock.get(s.appointmentId) || 0) > Date.now();
  const lock = (s) => { ui.lock.set(s.appointmentId, Date.now() + LOCK_MS); setTimeout(() => draw(), LOCK_MS + 50); };

  function bigButton(s, kind, word, steps, current, toast) {
    const isLocked = locked(s);
    return h('button', { class: `btn cm-step cm-${kind}${current ? ' cm-main' : ' btn-ghost'}`, type: 'button', 'data-cmd': steps[0].command, 'data-step': kind, 'data-test': kind,
      disabled: isLocked || offline(),
      onclick: (e) => { e.currentTarget.disabled = true; ui.follow = true; lock(s); act(steps, toast); } }, isLocked ? 'Saved' : word);
  }
  function notVisitedBox(s) {
    if (!s.actions.notVisited.length) return null;
    const open = ui.notFor === s.appointmentId;
    const chosen = open ? s.actions.notVisited.find((n) => n.id === ui.notPick) : null;
    return detailsBox('Could not visit', 'not-visited', `not:${s.appointmentId}`,
      h('p', { class: 'cm-hint' }, 'Why not? Pick one. A missed visit goes to the coordinator\'s queue; nothing is closed.'),
      h('div', { class: 'cm-choices' }, s.actions.notVisited.map((n) => h('button', { class: `btn btn-small btn-ghost${chosen?.id === n.id ? ' is-on' : ''}`, type: 'button',
        'aria-pressed': String(chosen?.id === n.id), 'data-pick': n.id, onclick: () => { ui.notFor = s.appointmentId; ui.notPick = n.id; draw(); } }, n.word))),
      h('button', { class: 'btn cm-confirm', type: 'button', 'data-cmd': chosen?.command || 'ospeli_slots_step', 'data-test': 'not-visited-confirm', disabled: !chosen || offline() || locked(s),
        onclick: (e) => { e.currentTarget.disabled = true; ui.notFor = null; ui.notPick = null; ui.follow = true; lock(s); act([chosen], `${s.label}: not visited, ${chosen.word.toLowerCase()}`); } },
      chosen ? `Save: ${chosen.word}` : 'Pick a reason first'));
  }
  function stopRow(s, current) {
    const t = s.times;
    const where = [s.area, s.programmeWord].filter(Boolean).join(' · ');
    const a = s.actions;
    return h('li', { class: `cm-stop st-${s.stop}${current ? ' is-current' : ''}`, 'data-appointment': s.appointmentId, 'data-stop': s.stop, 'data-test': current ? 'current-stop' : 'stop' },
      h('div', { class: 'cm-stop-text' },
        h('p', { class: 'cm-who' }, h('b', {}, `${s.order}. ${s.label}`), h('span', { class: 'cm-st' }, s.stopWord)),
        where ? h('p', { class: 'meta' }, where) : null,
        s.replannedFromWord ? h('p', { class: 'meta', 'data-test': 'replan-origin' }, s.replannedFromWord) : null,
        t.arrived || t.done ? h('p', { class: 'meta cm-times' }, [t.arrived ? `Arrived ${t.arrived}` : null, t.done ? `Done ${t.done}` : null].filter(Boolean).join(' · ')) : null),
      mayStep && (a.arrived || a.done || a.undo) ? h('div', { class: 'cm-act' },
        a.arrived ? bigButton(s, 'arrived', 'Arrived', [a.arrived], current, `${s.label}: arrived`) : null,
        a.done ? bigButton(s, 'done', 'Done', a.done.steps, current, `${s.label}: done`) : null,
        mayUndo && a.undo ? h('button', { class: 'btn btn-ghost btn-small cm-undo', type: 'button', 'data-cmd': a.undo.command, 'data-test': 'undo', disabled: offline(),
          onclick: (e) => { e.currentTarget.disabled = true; act(a.undo.steps || [a.undo], `${s.label}: "${a.undo.word}" undone`); } }, `Undo "${a.undo.word}"`) : null) : null,
      mayStep && s.undoNote ? h('p', { class: 'cm-hint', 'data-test': 'undo-note' }, s.undoNote) : null,
      mayStep && (current || s.stop === 'arrived') ? notVisitedBox(s) : null);
  }
  // A stop the nurse just closed, while her Undo is offered: one short row that keeps the Undo, so
  // the next stop's main button stays above the dock on a small phone (#306).
  function closedRow(s) {
    const t = s.times;
    const a = s.actions;
    return h('li', { class: `cm-stop cm-closed st-${s.stop}`, 'data-appointment': s.appointmentId, 'data-stop': s.stop, 'data-test': 'stop' },
      h('p', { class: 'cm-who' }, h('b', {}, `${s.order}. ${s.label}`), h('span', { class: 'cm-st' }, s.stopWord)),
      t.arrived || t.done ? h('p', { class: 'meta cm-times' }, [t.arrived ? `Arrived ${t.arrived}` : null, t.done ? `Done ${t.done}` : null].filter(Boolean).join(' · ')) : h('span', {}),
      mayUndo && a.undo ? h('button', { class: 'btn btn-ghost btn-small cm-undo', type: 'button', 'data-cmd': a.undo.command, 'data-test': 'undo', disabled: offline(),
        onclick: (e) => { e.currentTarget.disabled = true; act(a.undo.steps || [a.undo], `${s.label}: "${a.undo.word}" undone`); } }, `Undo "${a.undo.word}"`) : null);
  }
  // Stops before the current one with a final status fold into one line, so the current stop's
  // big button is on the first screen of a phone (#269). A stop the nurse just closed stays in view
  // while its Undo is offered to her.
  function stopList(r, current) {
    const at = current ? r.stops.indexOf(current) : r.stops.length;
    const before = r.stops.slice(0, at);
    const fold = before.filter((s) => s.stop !== 'arrived' && !(s.actions.undo && s.actions.undo.until));
    const shown = r.stops.filter((s) => !fold.includes(s));
    const done = fold.filter((s) => s.stop === 'done').length;
    return h('div', {},
      fold.length ? detailsBox(`Earlier stops: ${done} done, ${fold.length - done} not visited`, 'earlier', `earlier:${r.sessionId}`,
        h('ol', { class: 'cm-stops' }, fold.map((s) => stopRow(s, false)))) : null,
      h('ol', { class: 'cm-stops' }, shown.map((s) => (before.includes(s) && s.stop !== 'arrived' && mayStep ? closedRow(s) : stopRow(s, s === current)))));
  }
  function draw() {
    if (!data) return;
    const rounds = data.sessions.filter((s) => s.sessionType === 'home-visit-round');
    const mine = rounds.filter((s) => s.round === ui.round);
    const others = data.sessions.filter((s) => s.sessionType !== 'home-visit-round');
    setKids(box,
      h('div', { class: 'cm-pick', role: 'group', 'aria-label': 'Round' }, data.rounds.map((r) => h('button', { class: `btn btn-small cm-chip${r.id === ui.round ? ' is-on' : ' btn-ghost'}`, type: 'button', 'data-round': r.id,
        'aria-pressed': String(r.id === ui.round), onclick: () => { ui.round = r.id; remember(r.id); draw(); } }, r.word))),
      offline() ? h('p', { class: 'card notice cm-offline', role: 'status', 'data-test': 'offline' }, data.offlineNote) : null,
      mayStep ? null : h('p', { class: 'cm-hint', 'data-test': 'read-only' }, `${roleById(ctx.role)?.name || 'This role'} can see the round. Arrived and Done are for: ${roleNames('ospeli_slots_step')}.`),
      mine.length ? null : h('p', { class: 'card cm-empty', 'data-test': 'no-round' }, 'No round planned for today on this list. The clinic coordinator plans rounds.'),
      mine.map((r) => {
        const current = r.stops.find((s) => s.stop === 'arrived') || r.stops.find((s) => s.stop === 'to-visit');
        const counted = r.counts.stops;
        return h('section', { class: 'card cm-session', 'data-session': r.sessionId, 'data-test': 'round' },
          h('h2', {}, r.name, h('span', { class: 'cm-when' }, ` ${r.start} to ${r.end}`)),
          h('p', { class: 'cm-count', 'data-test': 'count' }, `${r.counts.done} of ${counted} done`, r.counts.notVisited ? h('span', { class: 'cm-st' }, ` · ${r.counts.notVisited} not visited`) : null),
          r.state === 'held' ? h('p', { class: 'meta' }, 'Round marked held.') : null,
          r.state === 'cancelled' ? h('p', { class: 'meta' }, `Round cancelled: ${r.reason || 'no reason recorded'}`) : null,
          r.stops.length ? stopList(r, current) : h('p', {}, 'No visits booked on this round.'),
          !current && r.stops.length && r.state !== 'held' ? h('p', { class: 'cm-hint', 'data-test': 'round-done' }, 'Every stop has a final status. The coordinator marks the round held.') : null);
      }),
      others.length ? h('section', { class: 'card cm-other' }, h('h2', {}, 'Also today'), h('ul', {}, others.map((s) => h('li', {}, `${s.name} ${s.start} to ${s.end}: ${s.stateName}${s.reason ? `, ${s.reason}` : ''}`)))) : null,
      h('p', { class: 'meta cm-note' }, data.addressNote, ' ', data.note));
    if (ui.follow) { ui.follow = false; requestAnimationFrame(keepMainAboveDock); }
  }
  // After the nurse's own tap moves the round on, the next stop's main button must not sit behind
  // the dock, where a tap would open another screen (#306). Scroll just enough, never sideways.
  function keepMainAboveDock() {
    const btn = box.querySelector('[data-test="current-stop"] .cm-main');
    if (!btn || !box.isConnected) return;
    const dock = document.querySelector('#dock');
    const r = dock?.getBoundingClientRect();
    const limit = (r && r.height && getComputedStyle(dock).position === 'fixed' ? r.top : window.innerHeight) - 8;
    const over = btn.getBoundingClientRect().bottom - limit;
    if (over > 0) window.scrollBy({ top: over, left: 0, behavior: 'instant' });
  }
  return { el: box, load, draw };
}

// ---------------------------------------------------------------- Missed queue (clinic coordinator)
function missedScreen(ctx) {
  const box = h('div', { class: 'cm-missed' });
  const ui = { for: null, pick: null, last: null };
  const REPLAN = 'replan';
  const mayPick = can(ctx.role, 'ospeli_community_missed_next_step');
  const props = mayPick ? proposals(ctx) : null;
  let data = null;
  const load = async () => {
    data = await ctx.run('ospeli_community_missed', { limit: 60 });
    draw();
    if (props) await props.load();
  };
  const act = runner(ctx, load);
  function item(m) {
    const open = ui.for === m.appointmentId;
    const chosen = open ? ui.pick : null;
    return h('li', { class: `cm-miss${m.flagged ? ' is-flagged' : ''}`, 'data-appointment': m.appointmentId, 'data-test': 'missed-item' },
      h('p', { class: 'cm-who' }, h('b', {}, m.label), h('span', { class: 'cm-st' }, `${m.reason || 'Missed'} · ${m.session} ${m.date}`)),
      h('p', { class: 'meta' }, [m.area, m.programmeWord, `waiting ${m.daysWaiting} day${m.daysWaiting === 1 ? '' : 's'}`, m.missedInARow > 1 ? `${m.missedInARow} missed in a row` : null].filter(Boolean).join(' · ')),
      m.flagged ? h('p', { class: 'cm-suggest', 'data-test': 'suggestion' }, `Guide suggests: ${m.suggest}. A person decides.`) : null,
      mayPick ? h('div', { class: 'cm-next' },
        h('p', { class: 'cm-hint' }, 'What happens next? Pick one.'),
        m.replanNote ? h('p', { class: 'meta', 'data-test': 'replan-none' }, m.replanNote) : null,
        h('div', { class: 'cm-choices' },
          // Slice 2: put the visit on its round's next planned day (the shared booking), for a role that books.
          m.replan ? h('button', { class: `btn btn-small btn-ghost cm-replan${chosen === REPLAN ? ' is-on' : ''}`, type: 'button', 'aria-pressed': String(chosen === REPLAN), 'data-pick': REPLAN, 'data-test': 'replan',
            onclick: () => { ui.for = m.appointmentId; ui.pick = REPLAN; draw(); } }, `Re-plan: ${m.replan.word}`) : null,
          data.picks.nextSteps.map((st) => h('button', { class: `btn btn-small btn-ghost${chosen === st ? ' is-on' : ''}`, type: 'button', 'aria-pressed': String(chosen === st), 'data-pick': st,
            onclick: () => { ui.for = m.appointmentId; ui.pick = st; draw(); } }, st))),
        h('button', { class: 'btn cm-confirm', type: 'button', 'data-cmd': chosen === REPLAN ? m.replan.command : 'ospeli_community_missed_next_step', 'data-test': 'next-step-confirm', disabled: !chosen || offline(),
          onclick: (e) => {
            e.currentTarget.disabled = true; ui.for = null; ui.pick = null; ui.last = m.appointmentId;
            if (chosen === REPLAN) act([{ command: m.replan.command, input: m.replan.input }], `${m.label}: re-planned on ${m.replan.word}`);
            else act([{ command: 'ospeli_community_missed_next_step', input: { appointmentId: m.appointmentId, step: chosen } }], `${m.label}: ${chosen}`);
          } },
        chosen === REPLAN ? `Save: re-plan on ${m.replan.word}` : chosen ? `Save: ${chosen}` : 'Pick a next step first')) : null);
  }
  // Undo of the next step shown now (a pick, or a re-plan before its round starts), #269 slice 2.
  const undoButton = (m) => (m.undo ? h('button', { class: 'btn btn-ghost btn-small cm-undo', type: 'button', 'data-cmd': m.undo.command, 'data-test': 'next-step-undo', disabled: offline(),
    onclick: (e) => { e.currentTarget.disabled = true; if (ui.last === m.appointmentId) ui.last = null; act([{ command: m.undo.command, input: m.undo.input }], `${m.label}: "${m.undo.word}" undone, back on the queue`); } }, `Undo "${m.undo.word}"`) : null);
  function lastSaved() {
    const m = ui.last && data.recent.find((x) => x.appointmentId === ui.last);
    if (!m || !m.undo) return null;
    return h('div', { class: 'card cm-saved', 'data-test': 'last-saved', 'data-appointment': m.appointmentId },
      h('p', {}, `Saved: ${m.label}, ${m.nextStep.step}.`), undoButton(m));
  }
  function draw() {
    if (!data) return;
    setKids(box,
      h('p', { class: 'meta', 'data-test': 'missed-line' }, `${data.total} missed visit${data.total === 1 ? '' : 's'} with no next step yet. Aim: a next step within ${data.windowWorkingDays} working days (example setting, not a standard).`),
      offline() ? h('p', { class: 'card notice cm-offline', role: 'status' }, 'No connection: changes wait until you are back in signal.') : null,
      mayPick ? null : h('p', { class: 'cm-hint', 'data-test': 'read-only' }, `${roleById(ctx.role)?.name || 'This role'} can see the queue. Next steps are for: ${roleNames('ospeli_community_missed_next_step')}.`),
      lastSaved(),
      data.items.length ? h('ol', { class: 'cm-misses' }, data.items.map(item)) : h('p', { class: 'card cm-empty', 'data-test': 'no-missed' }, 'No missed visit is waiting for a next step.'),
      data.guide.on ? null : h('p', { class: 'meta' }, 'The guide is off: the queue is oldest first.'),
      data.recent.length ? detailsBox(`Next steps in the last seven days (${data.recent.length})`, 'recent', 'recent',
        h('ul', { class: 'cm-rows' }, data.recent.map((m) => h('li', { 'data-appointment': m.appointmentId }, h('span', { 'data-test': 'recent-words' }, `${m.label} (${m.date}): ${m.nextStep.step}, ${m.nextStep.clock}`), undoButton(m))))) : null,
      props ? props.el : null,
      h('p', { class: 'meta cm-note' }, data.note));
  }
  return { el: box, load, draw };
}

// ---------------------------------------------------------------- Summary (manager)
function summaryScreen(ctx) {
  const box = h('div', { class: 'cm-summary' });
  const mayGuide = can(ctx.role, 'ospeli_community_guide_set');
  let data = null;
  const load = async () => { data = await ctx.run('ospeli_community_summary', {}); draw(); };
  const act = runner(ctx, load);
  const besideWords = (k) => {
    const b = k.beside || {};
    if (k.id === 'visits-completed') return `${k.numerator ?? 0} of ${k.denominator ?? 0} visits. Not done: ${b.noAnswer} no answer, ${b.notReached} not reached, ${b.otherMissed} other, ${b.stillOpen} still to visit. Patient asked to cancel (left out): ${b.byPatient}.`;
    if (k.id === 'sessions-held') return `${k.numerator ?? 0} of ${k.denominator ?? 0} sessions. ${Object.entries(b.cancelledByReason || {}).map(([r, n]) => `Cancelled, ${r}: ${n}`).join('. ') || 'None cancelled'}. Reduced: ${b.reduced}. Not marked held: ${b.notMarked}. Running or to come (left out): ${b.running}.`;
    if (k.id === 'missed-with-next-step') return `${k.numerator ?? 0} of ${k.denominator ?? 0} missed visits. Late: ${b.late}. None yet: ${b.none}. Still inside the window (left out): ${b.withinWindow}.`;
    if (k.id === 'missed-home-visits') return `${k.numerator ?? 0} of ${k.denominator ?? 0} home visits due. Not reached (in the count): ${b.notReached ?? 0}.`;
    if (k.id === 'replanned-done') return `${k.numerator ?? 0} of ${k.denominator ?? 0} re-planned visits. Not done: ${b.notDone ?? 0}. Still to come (left out): ${b.stillToCome ?? 0}.`;
    return '';
  };
  function draw() {
    if (!data) return;
    const g = data.guide;
    setKids(box,
      h('p', { class: 'meta' }, `The last ${data.period.days} days. Rounds and sessions, never a person.`),
      h('section', { class: 'card cm-today', 'data-test': 'today' }, h('h2', {}, 'Today'),
        data.today.length ? h('ul', { class: 'cm-rows' }, data.today.map((s) => h('li', { 'data-session': s.sessionId },
          h('b', {}, `${s.name} ${s.start} to ${s.end}`), ` ${s.stateName}: ${s.counts.done} of ${s.counts.stops} done, ${s.counts.notVisited} not visited, ${s.counts.toVisit} to visit.${s.reason ? ` ${s.reason}.` : ''}`))) : h('p', {}, 'No round or outreach day today.'),
        h('p', { 'data-test': 'queue-line' }, `Missed queue: ${data.missedQueue.open} waiting for a next step${data.missedQueue.oldestDays != null ? `, the oldest for ${data.missedQueue.oldestDays} days` : ''}.`)),
      h('div', { class: 'cm-kpis' }, data.kpis.map((k) => h('section', { class: 'card cm-kpi', 'data-kpi': k.id },
        h('p', { class: 'cm-kpi-name' }, k.name), h('p', { class: 'cm-kpi-value' }, pct(k.value, k.numerator, k.denominator)), h('p', { class: 'meta' }, besideWords(k)),
        detailsBox('What it counts', `def-${k.id}`, `def:${k.id}`, h('p', {}, k.definition), h('p', { class: 'meta' }, `Leaves out: ${k.leavesOut}`), h('p', { class: 'meta' }, `Source: ${k.source}`), h('p', { class: 'meta' }, k.targetText))))),
      h('section', { class: 'card cm-guide', 'data-test': 'guide' },
        h('h2', {}, 'Guide'),
        h('p', { class: 'meta', 'data-test': 'guide-state' }, `${g.on ? 'On' : 'Off'}. Fixed rules, not AI: they suggest, a person decides. With the guide off, everything else works the same.`),
        mayGuide ? h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': 'ospeli_community_guide_set', 'data-test': 'guide-switch', disabled: offline(),
          onclick: () => act([{ command: 'ospeli_community_guide_set', input: { on: !g.on } }], `Guide ${g.on ? 'off' : 'on'}`) }, g.on ? 'Turn the guide off' : 'Turn the guide on') : null,
        g.on ? (g.suggestions.length ? h('ul', { 'data-test': 'suggestions' }, g.suggestions.map((s) => h('li', { 'data-rule': s.rule }, s.text))) : h('p', {}, 'No suggestions now.')) : null,
        detailsBox('The rules and their basis', 'guide-rules', 'rules', h('ul', {}, g.rules.map((r) => h('li', {}, h('b', {}, r.name), ` When: ${r.when} Suggests: ${r.suggests} Basis: ${r.basis}`))))),
      data.comingLater ? h('details', { class: 'card later-box', 'data-test': 'page-coming-later' }, h('summary', {}, `Coming later (${data.comingLater.length})`),
        h('ul', { class: 'later-list' }, data.comingLater.map((x) => h('li', { 'data-later': x.id }, x.name)))) : null,
      h('p', { class: 'meta cm-note' }, 'Rounds and visits are kept in the shared session and booking record, so other pages can read them. ', data.note));
  }
  return { el: box, load, draw };
}
