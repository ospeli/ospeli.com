// The walk ribbon (navigation v2, ospeli/ospeli docs/design/navigation-v2.md "Walk ribbon"; issue #179).
// While a walk runs, every page but the full-screen walk shows a navy band above the dock (on a
// wide screen, at the foot of the page beside the rail): one segment per step, what is being
// walked, which step, the state in words and a clock, and the next tap as a button.
//
// It reads the walk only through ospeli_walks_get and taps only through the walk's own commands
// (ospeli_walks_step_start, with listStep for the step a first walk's list offers next,
// ospeli_walks_step_done, ospeli_walks_resume), so the double-tap guard
// and every rule of the walk apply exactly as on the walk screen. It is drawn again when the walk
// changes (core.onChange) and on every change of page; the only timer is the 1 s clock.
// It follows the walk's clock rule as the walk screen does (#213 point 1): "Ready" at 0:00 before an
// arrival moment, a moment is one tap with no hands-on time, and once the patient has left the clock
// stands still and the button opens the walk at "Finish walk" (it never finishes the walk itself).
// Text people typed (the walk's title, step names) is only ever set as text, never as HTML.
import { h } from './ui.js';
import { fmtClock, stepOnButton } from '../core/durations.js';

const WALK_HREF = '#/process/walk';
const isUnnamedTitle = (t) => /^Walk \d+$/.test(t || '');

// The walk's clock rule (#199; ospeli/ospeli#213 point 1), read from the walk view as the walk screen
// reads it (modules/walk.js paint and now), so the ribbon and the walk screen say the same thing:
//   ready:   the view's own `ready` (before an arrival moment nothing is timed; not while paused);
//   next:    the list step offered next (repeat walk: repeat.next; first walk: the list row marked "next"),
//            whose `moment` flag makes the next tap one tap with no hands-on time;
//   allDone: the visit's last list step was a moment (the patient left): the clock stands at arrival
//            to leaving and the one thing left to do is finish. The walk view has no field for this
//            yet, so this is the walk screen's own test, word for word (allDone in modules/walk.js).
export function walkPhase(w) {
  const rp = w.repeat || null;
  const paused = w.state === 'paused';
  const step = w.state === 'step';
  const resume = !step && !paused && !!w.canResume;
  const last = w.steps[w.steps.length - 1] || null;
  const nextRow = !rp && w.list ? w.list.find((p) => p.state === 'next') || null : null;
  const next = !step && !resume ? (rp?.next || nextRow) : null;
  // The core's own rule since 2 Dec 2026 (walk.allDone on the walk view; Builder, #199): the list is used up,
  // whether its last step was a moment or a timed step.
  const allDone = !paused && !step && !resume && !next && !!w.allDone;
  return { ready: !!w.ready && !paused, allDone, next, moment: !!next?.moment };
}

// A moment's button says what happened, as the walk screen's main button does ("Patient arrived").
const momentWords = (p) => (p.role === 'Patient' ? `Patient ${p.name.charAt(0).toLowerCase()}${p.name.slice(1)}` : p.name);

// What the band says and offers for one walk. Pure: the walk view from ospeli_walks_get in, words out.
export function ribbonModel(w) {
  const rp = w.repeat || null;
  const under = w.state === 'paused' ? w.under : w.state;
  const done = w.steps.length;
  const last = w.steps[done - 1] || null;
  const resume = under === 'waiting' && !!w.canResume;
  const ph = walkPhase(w);
  // The step this moment belongs to: the one running, the interrupted one carrying on, or the next.
  const item = rp ? (under === 'step' ? rp.now : resume ? null : rp.next) : null;
  // A first walk with a step list (#182 item 3): as on the walk screen's main button, the wait offers
  // the list step marked "next" by name and the tap starts that step; a step running has its name.
  const nextRow = !rp && w.list && under !== 'step' && !resume ? w.list.find((p) => p.state === 'next') || null : null;
  const n = ph.allDone ? done : item ? item.n : resume ? last.n : done + 1;
  const name = item ? item.name : resume && last.named ? last.name : under === 'step' ? w.running?.name || null : nextRow ? nextRow.name : null;
  const of = rp && item ? rp.list.length : null;
  const title = isUnnamedTitle(w.title) && rp ? `Walk ${rp.walkNo}` : w.title;
  // Which step, in words: after the patient left there is no next step, only the steps saved.
  const stepWords = ph.allDone ? `${done} ${done === 1 ? 'step' : 'steps'} saved` : `Step ${n}${of ? ` of ${of}` : ''}`;
  const words = w.state === 'paused' ? 'Paused'
    : ph.allDone ? 'Done'
      : ph.ready ? 'Ready'
        : under === 'step' ? `Hands-on: ${name || `step ${n}`}`
          : resume ? `Step ${n} interrupted` : name && !nextRow ? `Waiting before ${name}` : 'Waiting';
  // Segments: steps done, the present wait or step, then the list steps still to come (repeat walk only).
  // Ready: nothing is under way yet; after the patient left, every segment is a step done.
  const later = rp ? rp.list.filter((p) => (p.state === 'next' || p.state === 'later') && !(item && p.n === item.n)).length : 0;
  const present = ph.allDone ? [] : [w.state === 'paused' ? 'paused' : ph.ready ? 'ready' : under === 'step' ? 'step' : 'wait'];
  const segs = [...Array(done).fill('done'), ...present, ...Array(later).fill('later')];
  // The next tap. A step done on a first walk (or off the list) still needs its name: the tap is
  // stamped here, then the walk opens with its naming sheet, as on the walk screen.
  // `note`: the short message after the tap, in plain words (#182 item 12); `said`: what a screen reader hears.
  const UNDO = 'Wrong tap? Open Walk to undo it.';
  let act;
  if (w.state === 'paused') act = { cmd: 'ospeli_walks_resume', input: {}, label: 'I am back', said: 'You are back.', note: 'You are back. The walk is timing again.' };
  // After the patient left: the button opens the walk screen at its Finish button. The walk is never
  // finished from another page: the walk screen's own question (and "Check the names") comes first.
  else if (ph.allDone) act = { open: true, label: 'Finish walk', name: 'Finish walk: opens the walk to check and finish' };
  // stepOnButton: a step named for its end ("Test or scan done") reads once with the button's own word (site faults, 28 Dec).
  else if (under === 'step') act = { cmd: 'ospeli_walks_step_done', input: {}, label: `${name ? stepOnButton(name) : 'Step'} done`, said: `${name ? stepOnButton(name) : `Step ${n}`} done. Waiting.`, note: `${name ? stepOnButton(name) : `Step ${n}`} done. ${UNDO}`, thenOpen: !(rp && rp.now) && !w.running?.name };
  else if (resume) act = { cmd: 'ospeli_walks_step_start', input: { resume: true }, label: `${name ? stepOnButton(name) : 'Step'} carries on`, said: 'The same step carries on. Hands-on.', note: `${name ? stepOnButton(name) : `Step ${n}`} carries on. ${UNDO}` };
  else {
    const unnamedBefore = !!last && !last.named ? last.n : null;
    // A repeat walk names its list step too: the core records a moment only by its place on the list (#211 item 2).
    const input = nextRow ? { listStep: nextRow.n } : rp?.next ? { listStep: rp.next.n } : {};
    const before = unnamedBefore ? `Step ${unnamedBefore} has no name yet: name it on the map.` : UNDO;
    // A moment (the patient arrived, left; a result came back) is one tap with no hands-on time:
    // the tap says what was saved, as the walk screen does ("Arrived saved.").
    if (ph.moment) act = { cmd: 'ospeli_walks_step_start', input, label: momentWords(ph.next), said: `${ph.next.name} saved.`, unnamedBefore, note: `${ph.next.name} saved. ${before}` };
    else act = { cmd: 'ospeli_walks_step_start', input, label: `${name ? stepOnButton(name) : 'Step'} starts`, said: `${name ? stepOnButton(name) : `Step ${n}`} started. Hands-on.`, unnamedBefore, note: `${name ? stepOnButton(name) : `Step ${n}`} started. ${before}` };
  }
  return { title, n, of, stepWords, words, segs, act, state: w.state, phase: ph.allDone ? 'done' : ph.ready ? 'ready' : w.state };
}

// The clock: the present wait or step without the time not seen; while paused, the pause itself.
// The same reading as the walk screen (modules/walk.js shown and now), from the times the command gave:
// 0:00 while Ready (nothing is timed before the arrival moment), and after the patient left the clock
// stands at arrival to leaving (presentSince is the leaving tap; clockFrom the arrival tap).
export function shownSec(w, nowMs) {
  const since = (iso) => Math.max(0, (nowMs - Date.parse(iso)) / 1000);
  if (w.state === 'paused') return since(w.since);
  const ph = walkPhase(w);
  if (ph.ready) return 0;
  if (ph.allDone) return Math.max(0, (Date.parse(w.presentSince) - Date.parse(w.clockFrom || w.startedAt)) / 1000);
  return Math.max(0, since(w.presentSince || w.since) - (w.sinceNotSeenSec || 0) - (w.sinceStoodSec || 0));
}

export function installRibbon(ctx, { toast }) {
  const root = document.documentElement;
  const segs = h('span', { class: 'wr-segs', 'aria-hidden': 'true' });
  const title = h('span', { class: 'wr-title', 'data-test': 'ribbon-title' });
  const step = h('span', { class: 'wr-step', 'data-test': 'ribbon-step' });
  const words = h('span', { class: 'wr-words', 'data-test': 'ribbon-words' });
  // On a short phone the band is one row (#182 item 11): the title line gives way and the step
  // number goes in front of the words; on a taller screen this stays hidden and the title line shows.
  const num = h('span', { class: 'wr-n', 'data-test': 'ribbon-n' });
  const numBox = h('span', { class: 'wr-nbox' }, num, ' · ');
  const clock = h('span', { class: 'wr-clock', 'data-test': 'ribbon-clock', 'aria-hidden': 'true' });
  // The title line runs the whole width; the state and clock sit beside the button, as the link to the walk.
  const head = h('span', { class: 'wr-head', 'aria-hidden': 'true' }, title, step);
  const open = h('a', { class: 'wr-open', href: WALK_HREF, 'data-test': 'ribbon-open' },
    h('span', { class: 'wr-now' }, numBox, words, h('span', { class: 'wr-dot', 'aria-hidden': 'true' }, ' · '), clock));
  const act = h('button', { type: 'button', class: 'wr-act', 'data-test': 'ribbon-act' }, 'Next tap');
  // Spoken when the state changes, never for the ticking clock.
  const said = h('span', { class: 'sr-only', role: 'status', 'aria-live': 'polite', 'data-test': 'ribbon-status' });
  const band = h('div', { class: 'walk-ribbon', id: 'walk-ribbon', role: 'region', 'aria-label': 'Walk running', 'data-test': 'walk-ribbon', hidden: true }, segs, head, open, act, said);
  // A tap anywhere on the band but the button opens the walk.
  band.addEventListener('click', (e) => { if (!e.target.closest('.wr-act, .wr-open')) location.hash = WALK_HREF; });
  document.querySelector('#dock').before(band);
  const dockWalk = document.querySelector('#dock .dock-walk');
  const dockWord = dockWalk.querySelector('.dock-word');
  const live = h('span', { class: 'dock-live', 'aria-hidden': 'true' });

  let walk = null; let offset = 0; let model = null; let timer = null; let token = 0; let busy = false; let lastWords = null;

  const showClock = () => { if (walk) clock.textContent = fmtClock(shownSec(walk, Date.now() - offset)); };
  const room = () => root.style.setProperty('--ribbon', band.hidden ? '0px' : `${Math.ceil(band.getBoundingClientRect().height) + 8}px`);

  function draw() {
    const running = !!walk && walk.status === 'walking';
    band.hidden = !running;
    if (running) root.dataset.walkRunning = walk.state; else delete root.dataset.walkRunning;
    dockWalk.classList.toggle('is-running', running);
    if (running) { dockWalk.setAttribute('aria-label', 'Running: walk'); dockWord.textContent = 'Running'; dockWalk.prepend(live); } else { dockWalk.removeAttribute('aria-label'); dockWord.textContent = 'Walk'; live.remove(); }
    if (!running) { clearInterval(timer); timer = null; model = null; lastWords = null; room(); return; }
    model = ribbonModel(walk);
    band.dataset.state = model.state;
    band.dataset.phase = model.phase;
    segs.replaceChildren(...model.segs.map((s) => h('span', { class: `wr-seg is-${s}` })));
    title.textContent = model.title;
    step.textContent = ` · ${model.stepWords.charAt(0).toLowerCase()}${model.stepWords.slice(1)}`;
    num.textContent = model.stepWords;
    words.textContent = model.words;
    open.setAttribute('aria-label', `Open the walk: ${model.title}, ${model.stepWords.charAt(0).toLowerCase()}${model.stepWords.slice(1)}, ${model.words}`);
    act.textContent = model.act.label;
    // The button's name is what it does: "Finish walk" opens the walk at its Finish button.
    if (model.act.name) act.setAttribute('aria-label', model.act.name); else act.removeAttribute('aria-label');
    if (model.act.cmd) act.dataset.cmd = model.act.cmd; else delete act.dataset.cmd;
    act.disabled = busy;
    showClock();
    if (!timer) timer = setInterval(showClock, 1000);
    const now = `${model.words}, step ${model.n}`;
    if (lastWords !== null && now !== lastWords) said.textContent = `Walk: ${model.words}.`;
    lastWords = now;
    room();
  }

  async function walkStored() {
    try { return !!(await ctx.core.getMeta('process-walks', null))?.walks?.some((w) => w.status === 'walking'); } catch { return true; }
  }
  async function refresh() {
    const t = ++token;
    let out = null;
    // Cold start (pilot-1 gate): until the walk commands are in (ctx.walksIn, on a phone's own store), a
    // phone with no walk in progress has no band to draw, so the walk's code is not read for it; a walk
    // stored as in progress is read through ospeli_walks_get as always.
    if (ctx.walksIn && !ctx.walksIn() && !(await walkStored())) out = null;
    else try { out = await ctx.run('ospeli_walks_get', {}); } catch { out = null; }
    // A tap of the ribbon's own is still saving: its answer draws the band and says what was saved,
    // then reads again. Drawn here first, the band would show the next step while the status line
    // still said "Walk: Waiting." rather than what the tap saved (ribbon-clock-213, red on stack-p3).
    if (t !== token || busy) return;
    walk = out?.walk || null;
    offset = out?.now ? Date.now() - Date.parse(out.now) : 0;
    draw();
  }

  act.addEventListener('click', async () => {
    if (busy || !model) return;
    const a = model.act;
    // Nothing is saved from here: the walk screen opens at its Finish button.
    if (a.open) { location.hash = WALK_HREF; return; }
    busy = true; act.disabled = true;
    try {
      const out = await ctx.run(a.cmd, a.input);
      walk = out.walk; draw();
      said.textContent = a.said;
      if (a.thenOpen) { location.hash = WALK_HREF; return; }
      toast(a.note, 2400); // brief: the ribbon itself already shows the new state
    } catch (err) {
      toast(`Not saved. ${err.message}`);
    } finally { busy = false; act.disabled = false; refresh(); }
  });

  ctx.core.onChange(({ kind, detail }) => { if (kind === 'reset' || (kind === 'meta' && detail?.id === 'process-walks') || kind === 'events') refresh(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  window.addEventListener('resize', room);
  return { refresh };
}
