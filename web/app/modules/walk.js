// Walk mode (backlog PM2): follow one patient visit or one item with a phone and tap as things
// happen. One screen, one big button. Every tap runs a named command (core/commands.js:
// ospeli_walks_get, ospeli_walks_step_start, ospeli_walks_step_done, ospeli_walks_step_name,
// ospeli_walks_undo, ospeli_walks_pause, ospeli_walks_resume, ospeli_walks_finish, ospeli_walks_discard,
// and ospeli_walks_start from the before-you-walk points); the command stamps the time, and
// the walk is saved on every tap, so a locked phone, a reload or a handed-over phone loses nothing.
// The timer on screen is worked out from those saved times; it is never the record.
//
// Walk-first week (founder, 22 Nov 2026; ospeli/ospeli docs/briefs/2026-11-22-walk-first.md):
// the walk is full screen (the shell hides its dock while <html data-walk-full> is set) and the
// main button, with Pause and Undo, is pinned to the bottom, so it never leaves the screen.
// Naming is a short sheet above the button: one row of step words and one of roles, from the
// department chosen on the device (ctx.department); typing and the two tick boxes are behind
// "More options". Tapping the main button while naming saves what is chosen.
//
// The tap-through walk sheet (brief, Builder nights 4 to 6; 27 Nov 2026): on a first walk in a
// department with a step list, the list is the page, as large rows. The main button is named for
// the step offered next and starts it by that name; a tapped row starts that step instead (any
// step, any order: the list never forces one); the running row ends its step. "+ Another step"
// starts a step that is not on the list, named afterwards. Nothing is typed during the walk. The
// record keeps where each name and role came from (#170): a tapped row is "chosen", the main
// button's step is "from the list", and the list's role is "from the list" until a person picks one.
import { h } from './ui.js';
import { fmtClock, clockOffsetMs, walkStateLine, sameButtonTwice, timesWords, MAX_WALKS_PER_MAP, roleGiven, roleWords, walkPractice } from '../core/walk.js';
import { stepTime, stepOnButton } from '../core/durations.js';
import { listNumber, listNumberWord } from '../core/walk-order.js';
import { handsOnRow, handsOnTarget } from './walk-hands-on.js';

// Why the walks aim at a number (#182 item 25), while the walk is one of that number: in short on the
// result after a walk (its first screen has no room for more), in full before the next walk. The
// number is an example setting (WALKS_AIM in core/walk.js), not a standard.
// The aim is a span since #327 (8 to 10 walks, pooled from several phones if need be). The short
// why does not say the span again, so the note stays on the lines it had (the Result tab's height on
// a 360 px phone).
const aimSpan = (aim, upTo) => (upTo && upTo !== aim ? `${aim} to ${upTo}` : `${aim}`);
// The words on a button that adds the next walk to a walked map.
const addWords = (o) => `Add another walk to ${o.title}`;
// At most this many other departments' maps under "Or add to another map" (#464).
const OTHER_MAPS_MAX = 3;
const PAUSE_UNDO_MS = 10e3;
export const aimShort = 'They show how the time varies.';
export const aimWhy = (aim, upTo) => `Why ${aimSpan(aim, upTo)}: walks on different days or at different hours show how the time varies. ${aimSpan(aim, upTo)} is a suggestion, not a rule.`;

const KEPT_WORDS = 'We kept what you typed. It is not saved yet.';

// Draws the walk in progress into `box`. Returns a function that stops its timer.
// againOf: the map whose saved step list is walked again (a repeat walk), or null for a first walk.
export async function renderWalk(box, ctx, againOf = null) {
  // picked: which of the two answers the person chose by hand (the other may be the offer, already chosen).
  const ui = { busy: false, sheet: false, more: false, name: '', role: '', picked: { name: false, role: false }, msg: false, next: false, confirm: false, check: false, checkEdit: null, canUndo: false, question: null, error: '', flash: null, kept: null, rename: false, title: '', startError: null, typed: false, from: { name: null, role: null }, follow: false };
  const root = document.documentElement;
  root.dataset.walkFull = '1';
  let data = null; let again = null; let offer = null; let others = []; let offset = 0; let timer = null; let lock = null; let stopped = false;
  // walk-one-map: opened from the Maps screen's "Start a new map" (#/process/walk?map=new), not the bottom-bar Walk.
  const newMap = new URLSearchParams(/\?(.*)$/.exec(location.hash)?.[1] || '').get('map') === 'new';

  const keepAwake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; } };
  const onVisible = () => { if (document.visibilityState === 'visible') { keepAwake(); tick(); } };
  document.addEventListener('visibilitychange', onVisible);
  keepAwake();

  // Spoken state (#103): one polite line beside the walk, kept across redraws so a screen reader
  // hears "Step started. Hands-on." after a tap. The big timer itself stays silent.
  const status = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite', 'data-test': 'walk-status' });
  box.after(status);
  const say = (text) => { status.textContent = text; };
  // Keyboard focus (#103): the screen is redrawn after every tap, so focus is put back on the
  // control that had it, or on the main button when that control is gone.
  const focusKey = () => {
    const a = document.activeElement;
    if (!a || !box.contains(a)) return null;
    if (a.dataset.test) return `[data-test="${a.dataset.test}"]`;
    if (a.id) return `#${a.id}`;
    return '[data-test="walk-main"]';
  };
  const refocus = (key) => { if (key) (box.querySelector(key) || box.querySelector('[data-test="walk-main"]'))?.focus({ preventScroll: true }); };

  const nowMs = () => Date.now() - offset;
  // While the finish question or "Check the names" is open the clock stands at the Finish tap (#181 point 3).
  const secsSince = (iso) => Math.max(0, ((ui.finishAt || nowMs()) - Date.parse(iso)) / 1000);
  // The Finish tap is kept on this phone until the walk is finished or the person keeps walking, so a
  // reload (a phone that locked) brings back the same question, never the walk running on (#181 point 3).
  const FINISH_KEY = 'ospeli-walk-finish';
  const keptFinish = { get() { try { return JSON.parse(localStorage.getItem(FINISH_KEY) || 'null'); } catch { return null; } },
    set(v) { try { if (v) localStorage.setItem(FINISH_KEY, JSON.stringify(v)); else localStorage.removeItem(FINISH_KEY); } catch { /* blocked: a reload shows the walk, as before */ } } };
  function syncFinish() {
    const w = data?.walk;
    const asking = !!w && w.status === 'walking' && (ui.confirm || ui.check);
    if (!asking) { if (ui.finishAt) { ui.finishAt = null; keptFinish.set(null); } return; }
    if (!ui.finishAt) { ui.finishAt = nowMs(); keptFinish.set({ walk: w.id, at: ui.finishAt, kind: ui.check ? 'check' : 'confirm' }); }
  }
  // What is typed or chosen in an open naming sheet and not yet saved is kept on this phone, so a reload
  // (a phone that locked, a tab the browser dropped) puts the same words back in the sheet (#181 point 3).
  // It is a draft: nothing goes into the walk until the person saves it, and it is dropped when the sheet
  // closes, when the walk moves on to another step, and when the walk ends.
  const DRAFT_KEY = 'ospeli-walk-draft';
  const keptDraft = { get() { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; } },
    set(v) { try { if (v) localStorage.setItem(DRAFT_KEY, JSON.stringify(v)); else localStorage.removeItem(DRAFT_KEY); } catch { /* blocked: a reload opens an empty sheet, as before */ } } };
  function syncDraft() {
    const w = data?.walk;
    if (stopped) return;
    if (!w || w.status !== 'walking') { keptDraft.set(null); return; }
    const val = (id) => box.querySelector(id)?.value.trim() || '';
    const base = { walk: w.id, n: w.steps.length };
    if (ui.extra && w.state === 'step' && w.ownRunning) {
      const xname = box.querySelector('#wk-xname') ? val('#wk-xname') : (ui.xname || '');
      keptDraft.set(xname || ui.xrole || ui.msg ? { ...base, kind: 'extra', at: w.ownRunning.startedAt || w.since || null, xname, xrole: ui.xrole || '', msg: !!ui.msg } : null);
      return;
    }
    if (ui.sheet === true && w.steps.length) {
      const tname = val('#wk-name'); const trole = val('#wk-role');
      const own = tname || trole || ui.picked.name || ui.picked.role || ui.msg || ui.next || ui.again != null;
      keptDraft.set(own ? { ...base, kind: 'sheet', name: tname || ui.name || '', role: trole || ui.role || '', tname: tname || (ui.typed ? ui.name : ''), trole: trole || (ui.from.role === 'typed' ? ui.role : ''),
        picked: ui.picked, from: ui.from, msg: !!ui.msg, next: !!ui.next, again: ui.again ?? null, more: !!ui.more, roleOnly: !!ui.roleOnly } : null);
      return;
    }
    keptDraft.set(null);
  }
  // Typing and ticks do not redraw the sheet (the keyboard stays open), so the draft is kept from the field's own event.
  const onDraftEvent = () => { ui.restored = false; queueMicrotask(syncDraft); };
  box.addEventListener('input', onDraftEvent); box.addEventListener('change', onDraftEvent);
  // The big timer: the present wait or step without any time not seen; while paused, the pause itself.
  // Before the first step tap nothing is timed: the visit's clock starts at that tap (#199).
  const shown = (w) => (w.state === 'paused' ? secsSince(w.since) : w.ready ? 0 : Math.max(0, secsSince(w.presentSince || w.since) - (w.sinceNotSeenSec || 0) - (w.sinceStoodSec || 0)));

  async function load() {
    const askedAt = Date.now();
    data = await ctx.run('ospeli_walks_get', ctx.department ? { department: ctx.department } : {});
    // The clocks are compared the moment the answer is back, not after the storage check (#499).
    offset = clockOffsetMs(askedAt, Date.now(), data.now);
    // Whether this phone has agreed to keep the app's data (asked for when a walk starts).
    try { ui.kept = (await navigator.storage?.persisted?.()) ?? null; } catch { ui.kept = null; }
    // Before a repeat walk starts: which walk of the map this will be. A map that is gone or was
    // not made from a walk falls back to a first walk.
    again = null;
    if (!data.walk && againOf) { try { const m = await ctx.run('ospeli_maps_get', { mapId: againOf }); if (m.range) again = { mapId: m.id, title: m.title, walkNo: m.range.count + 1, aim: m.range.aim, aimUpTo: m.range.aimUpTo, times: m.range.times, momentFirst: !!m.today?.steps?.[0]?.moment };
      // The words are those of the department the map was walked in, not of the chip on this device (ospeli/ospeli#220).
      const dep = m.walk?.department; if (m.range && dep && dep !== ctx.department) data = await ctx.run('ospeli_walks_get', { department: dep });
    } catch { again = null; } }
    // A first walk from the bottom bar (ospeli/ospeli#376): the map walked last in this department is
    // offered first, so the next visit goes onto the same map instead of making a new one each time.
    offer = null; others = [];
    if (!data.walk && !again) { try { ({ offer, others } = await latestWalked()); } catch { offer = null; others = []; } }
  }
  // The walked map changed last that can take another walk, of this department (or one walked before
  // departments were kept, or any when none is chosen on this device): the filled button.
  // `others` (#464): other departments' walked maps, latest first, never the filled button: a CT
  // walk must not land on the clinic's map with one hurried tap. They sit under "Or add to another map".
  // The person's own map comes before a map of the made-up example (walk-one-map): only their own leads the screen.
  async function latestWalked() {
    const list = await ctx.run('ospeli_maps_list', { limit: 200 });
    const walked = list.maps.filter((m) => m.walk && m.steps && (m.walkCount || 1) < MAX_WALKS_PER_MAP).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    let mine = null; let made = null; const rest = [];
    for (const x of walked) {
      if (mine && rest.length >= OTHER_MAPS_MAX) break;
      const m = await ctx.run('ospeli_maps_get', { mapId: x.id });
      if (!m.range) continue;
      const dep = m.walk?.department || null;
      const it = { mapId: m.id, title: m.title, walkNo: m.range.count + 1, aim: m.range.aim, aimUpTo: m.range.aimUpTo, example: m.walk?.example === true };
      if (!dep || !ctx.department || dep === ctx.department) { if (it.example) made ||= it; else mine ||= it; } else if (rest.length < OTHER_MAPS_MAX) rest.push(it);
    }
    return { offer: mine || made, others: rest };
  }
  async function tap(name, input = {}) {
    if (ui.busy) return null;
    ui.busy = true;
    try {
      const out = await ctx.run(name, input);
      data = { ...data, walk: out.walk };
      return out;
    } catch (err) {
      if (err.detail?.confirm === 'notAName') ui.question = { looks: err.detail.looksLike, retry: () => tap(name, { ...input, notAName: true }).then((o) => { if (o) afterNamed(); }) };
      // While the naming sheet is open the reason shows inside it, under the fields, and stays.
      else if ((ui.sheet || ui.extra) && name === 'ospeli_walks_step_name') ui.error = /names a person/.test(err.message) ? 'That looks like a person\'s name. Use a role instead, like Doctor or Nurse.' : err.message;
      else ctx.toast(`Not saved. ${err.message}`);
      return null;
    } finally { ui.busy = false; }
  }
  // Undo stays until the next tap on the walk, however long that is (30 reviews, 25 Dec 2026; it left after
  // 10 seconds). It always takes back the last tap, so each new tap is what it now offers to undo.
  const showUndo = () => { ui.canUndo = true; };
  // Except a pause: taking it back counts the time stepped out as part of the step, and that time may be
  // private. So "Undo tap" for a pause is there for PAUSE_UNDO_MS, for a wrong tap, and then goes.
  let pauseTimer = null;
  const showPauseUndo = () => {
    showUndo(); ui.pausedAt = Date.now(); clearTimeout(pauseTimer);
    pauseTimer = setTimeout(() => {
      if (stopped || !box.querySelector('[data-state="paused"]')) return;
      const onIt = document.activeElement?.dataset?.test === 'walk-undo';
      ui.canUndo = false; draw();
      // The focus goes to the heading, never on to "I am back", where the next Enter would end the pause.
      if (onIt) { const top = box.querySelector('#wk-h'); if (top) { top.tabIndex = -1; top.focus({ preventScroll: true }); } }
    }, PAUSE_UNDO_MS);
  };
  // By the clock too: a phone that slept may not have run the timer.
  const pauseUndoOpen = () => ui.canUndo && Date.now() - (ui.pausedAt || 0) < PAUSE_UNDO_MS;
  const resetSheet = () => { box.querySelectorAll('#wk-name, #wk-role').forEach((i) => { i.value = ''; }); ui.sheet = false; ui.roleOnly = false; ui.more = false; ui.name = ''; ui.role = ''; ui.picked = { name: false, role: false }; ui.from = { name: null, role: null }; ui.typed = false; ui.again = null; ui.askAgain = null; ui.msg = false; ui.next = false; ui.question = null; ui.error = ''; ui.extra = false; ui.xname = ''; ui.xrole = ''; ui.restored = false; };
  // Open the naming sheet for the step that just ended. In a department with a step list the
  // usual next step and its usual role are offered already chosen (an example setting): one tap
  // on another chip changes either, and nothing is saved until the person's next tap.
  function openSheet(w) {
    resetSheet(); ui.sheet = true; ui.flash = null;
    // With the list on the page, a step that ends unnamed was started as "not on the list": nothing is offered for it.
    if (w.suggest && !w.list) { ui.name = w.suggest.name; ui.role = w.suggest.role || ''; ui.from = { name: 'list', role: w.suggest.role ? 'list' : null }; }
    // A list step with no usual role ("Test or scan done") was named by the tap that started it: the sheet
    // asks for its role only, and one tap on a role saves it. The role is never assumed (#170).
    const st = w.steps[w.steps.length - 1];
    if (w.list && st && st.listStep == null && st.nameFrom && st.name && !/^Step \d+$/.test(st.name) && (!st.role || st.role === 'Not set')) {
      ui.roleOnly = true; ui.name = st.name; ui.picked.name = true; ui.from.name = st.nameFrom;
    }
  }
  // Where the words in the sheet came from (#170): sent with them, so the record can tell a name the
  // person chose from one that was only offered.
  const sources = (name, role) => ({ ...(name && ui.from.name && ui.from.name !== 'typed' ? { nameFrom: ui.from.name } : {}), ...(role && ui.from.role ? { roleFrom: ui.from.role } : {}) });
  // The step and role words can change with every name saved (a name typed once is offered at once).
  async function refreshChips() { try { const d = await ctx.run('ospeli_walks_get', {}); data = { ...data, stepChips: d.stepChips, roleChips: d.roleChips, usualRoles: d.usualRoles }; } catch { /* the words on screen stay */ } }
  // Scroll an element up so it ends above the walk's bar when that bar is pinned (phones).
  function liftAboveBar(el) {
    const bar = box.querySelector('[data-test="walk-bar"]');
    if (!el || !bar || !/fixed|sticky/.test(getComputedStyle(bar).position)) return;
    const over = el.getBoundingClientRect().bottom - (bar.getBoundingClientRect().top - 8);
    if (over > 0) window.scrollBy(0, over);
  }
  async function afterNamed() { resetSheet(); await refreshChips(); draw(); }
  // A step name is "typed" when it came from the field and is not one of the words offered (#188 item 4).
  const typedNow = (name) => !!name && (ui.typed || !!box.querySelector('#wk-name')?.value.trim()) && !data.stepChips.includes(name);
  // Words typed in a field are the person's own answer (#188 item 1): they take the place of any chip,
  // and a role that was only offered with the offered step goes with it. The chips are un-pressed in
  // place, with no redraw, so the keyboard stays open.
  function typing(kind, value) {
    const text = value.trim();
    if (kind === 'name') {
      ui.name = text; ui.typed = !!text; ui.picked.name = !!text; ui.from.name = text ? 'typed' : null;
      if (text && !ui.picked.role) { ui.from.role = null; ui.role = ''; for (const c of box.querySelectorAll('[data-chip="role"]')) c.setAttribute('aria-pressed', 'false'); }
    } else { ui.role = text; ui.picked.role = !!text; ui.from.role = text ? 'typed' : null; }
    for (const c of box.querySelectorAll(`[data-chip="${kind}"]`)) c.setAttribute('aria-pressed', 'false');
    if (ui.error) { ui.error = ''; box.querySelector('[data-test="walk-error"]')?.remove(); }
  }
  // What is chosen or typed in the sheet and not yet saved.
  function pending() {
    const name = box.querySelector('#wk-name')?.value.trim() || ui.name; const role = box.querySelector('#wk-role')?.value.trim() || ui.role;
    return ui.sheet === true && (name || role) ? { ...(name ? { name, ...(typedNow(name) ? { typed: true } : {}) } : {}), ...(role ? { role } : {}), ...sources(name, role), msg: ui.msg } : null;
  }
  // Save it for the step that ended last. The sheet closes and one line says what was saved; when
  // the words are refused (they look like a person's name) the sheet stays open with the reason.
  async function savePending(p) {
    const n = data.walk.steps.length;
    const out = await tap('ospeli_walks_step_name', p);
    if (!out) return false;
    const st = out.walk.steps[n - 1];
    resetSheet(); ui.flash = st ? flashOf(st) : null;
    await refreshChips();
    return true;
  }

  // #436 item 4: the saved line leaves out a role that says the same as the step's name (display only).
const sameWords = (a, b) => String(a || '').trim().toLowerCase().replace(/\s+/g, ' ') === String(b || '').trim().toLowerCase().replace(/\s+/g, ' ');
// The line that says what a step was saved as, from the saved step itself.
  // On a repeat walk the number is the step's place on the saved list (core/walk-order.js listNumber, #293),
  // so a step after one that did not happen is never renumbered; a step not on the list is "+".
  const flashOf = (st) => ({ n: data?.walk?.repeat ? listNumberWord(listNumber(st)) : st.n, name: st.named || !/^Step \d+$/.test(st.name) ? st.name : null, role: st.role && st.role !== 'Not set' ? st.role : null, nameFrom: st.nameFrom || null, roleFrom: st.roleFrom || null, again: !!st.again });

  async function saveName() {
    const typedName = box.querySelector('#wk-name')?.value.trim() || ''; const typedRole = box.querySelector('#wk-role')?.value.trim() || '';
    const name = typedName || ui.name; const role = typedRole || ui.role;
    // The reason shows inside the sheet, beside Save, and stays until it is put right (#188 item 2).
    // The role is optional (#429): a name alone is saved, and the line after says "Add role".
    if (!name) { ui.name = name; ui.role = role; ui.error = 'Choose or type a step, or tap “Name it later”.'; draw(); return; }
    const typed = typedNow(name); const n = data.walk.steps.length;
    ui.name = name; ui.role = role; ui.error = '';
    // Asked for the role only ("Add role", a list step with no usual role): the saved name and where it came from stay as they are.
    const keep = ui.roleOnly && !typedName;
    const out = await tap('ospeli_walks_step_name', { ...(keep ? {} : { name }), ...(role ? { role } : {}), msg: ui.msg, ...(typed && !keep ? { typed: true } : {}), ...sources(keep ? '' : name, role), ...(ui.again != null ? { again: ui.again } : {}), ...(ui.next && data.walk.state === 'waiting' ? { nextStarted: true } : {}) });
    // One line says what was saved, in the person's own words, with a way to change it.
    if (out) { const st = out.walk.steps[n - 1]; await afterNamed(); if (st) { ui.flash = flashOf(st); say(`Step ${st.n} saved as ${name}${role ? `, ${role}` : ', no role yet'}.`); draw(); } } else draw();
  }

  function tick() {
    if (stopped || !data?.walk) return;
    const w = data.walk;
    const t = box.querySelector('[data-test="walk-timer"]'); const total = box.querySelector('[data-test="walk-total"]');
    // After the patient left the clock stands still: time until Finish is the person's, not a wait.
    if (box.querySelector('[data-test="walk-left"]')) return;
    if (t) t.textContent = fmtClock(shown(w));
    if (total) total.textContent = `Whole walk ${fmtClock(w.ready ? 0 : secsSince(w.clockFrom || w.startedAt))}`;
  }

  function sheet(w) {
    const last = w.steps[w.steps.length - 1];
    const offered = !!w.suggest && !ui.picked.name && ui.name === w.suggest.name;
    const chip = (kind, text) => h('button', { type: 'button', class: 'chip-btn walk-chip', 'data-chip': kind, 'aria-pressed': String(ui[kind] === text),
      onclick: () => {
        const typed = { name: box.querySelector('#wk-name'), role: box.querySelector('#wk-role') };
        ui.name = typed.name?.value.trim() || ui.name; ui.role = typed.role?.value.trim() || ui.role;
        const other = kind === 'name' ? 'role' : 'name';
        ui[kind] = text; ui.picked[kind] = true; ui.from[kind] = 'chosen'; if (typed[kind]) typed[kind].value = ''; if (kind === 'name') ui.typed = false; ui.error = '';
        // A step from the department's list brings the role that usually does it, unless the person chose one.
        if (kind === 'name' && !ui.picked.role && data.usualRoles?.[text]) { ui.role = data.usualRoles[text]; ui.from.role = 'list'; }
        // The second of the person's two answers saves the step: no extra tap. An answer that was
        // only offered is not the person's, so it waits for the main button or "Save step".
        if (ui.name && ui.role && (ui.picked[other] || typed[other]?.value.trim())) saveName(); else draw();
      } }, text);
    // The chosen word first, so it is seen without sliding the row.
    const first = (list, on) => (on && list.includes(on) ? [on, ...list.filter((c) => c !== on)] : list);
    const row = (kind, word, label, list) => h('div', { class: 'walk-chips is-row', role: 'group', 'aria-label': label, 'data-test': `walk-row-${kind}` },
      h('span', { class: 'walk-row-word', 'aria-hidden': 'true' }, word),
      // The step row starts with the way to a step that is not among the words offered, so it is seen without sliding the row (#188 item 3, #200 item 3).
      kind === 'name' ? h('button', { type: 'button', class: 'chip-btn walk-chip walk-own', 'data-test': 'walk-own', onclick: () => { ui.more = true; draw(); box.querySelector('#wk-name')?.focus({ preventScroll: true }); } }, '+ Add your own') : null,
      first(list, ui[kind]).map((c) => chip(kind, c)));
    return h('section', { class: `walk-sheet${ui.more ? ' is-more' : ''}`, 'data-test': 'walk-sheet', 'aria-labelledby': 'wk-sheet-h' },
      h('div', { class: 'walk-sheet-head' },
        h('h2', { id: 'wk-sheet-h' }, `Step ${last.n}: ${stepTime(last.workSec)}`),
        h('p', { class: 'walk-sheet-hint', 'data-test': 'walk-sheet-hint' }, ui.restored ? KEPT_WORDS : ui.roleOnly ? `Tap the role that did “${ui.name}”.` : offered ? 'Next on the list. Tap another if not.' : w.canResume ? 'Name the step that was interrupted.' : 'Name this step. The clock keeps running.')),
      // The reason a save was refused sits at the top of the sheet, where it is seen without sliding the sheet.
      ui.error ? h('p', { class: 'walk-error', role: 'alert', 'data-test': 'walk-error' }, ui.error) : null,
      ui.roleOnly && !ui.more ? null : row('name', 'Step', 'What happened?', data.stepChips),
      row('role', 'Role', 'Which role did it? A role, never a name', data.roleChips),
      ui.more ? h('div', { class: 'walk-more-box', 'data-test': 'walk-more-box' },
        h('div', { class: 'field' },
          h('label', { for: 'wk-name' }, 'What happened?'),
          h('input', { id: 'wk-name', maxlength: '140', placeholder: 'Say what happened', value: data.stepChips.includes(ui.name) ? '' : ui.name, autocomplete: 'off', oninput: (e) => typing('name', e.target.value) })),
        h('div', { class: 'field' },
          // The rule is a hint under the box, not part of its label (#169 point 9).
          h('label', { for: 'wk-role' }, 'Which role did it?'),
          h('input', { id: 'wk-role', maxlength: '60', placeholder: 'Optional: say which role', value: data.roleChips.includes(ui.role) || ui.role === 'Not set' ? '' : ui.role, autocomplete: 'off', 'aria-describedby': 'wk-role-hint', oninput: (e) => typing('role', e.target.value) }),
          h('p', { class: 'field-note', id: 'wk-role-hint', 'data-test': 'walk-role-hint' }, 'A role, never a name.')),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wk-msg', checked: ui.msg ? true : null, onchange: (e) => { ui.msg = e.target.checked; } }), 'Only a call, message or form'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wk-again', 'data-test': 'walk-again-tick', checked: (ui.again ?? !!last.again) ? true : null, onchange: (e) => { ui.again = e.target.checked; } }), 'This step was done again on this visit'),
        unsureRow(last),
        w.state === 'waiting' ? h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wk-next', checked: ui.next ? true : null, onchange: (e) => { ui.next = e.target.checked; } }), 'The next step has already started') : null) : null,
      ui.question ? h('div', { class: 'name-question', role: 'alert', 'data-test': 'name-question' },
        h('p', {}, h('b', {}, `Is “${ui.question.looks}” a person's name?`)),
        h('p', {}, 'Ospeli times steps, never people. Use a role instead, for example Doctor, Nurse or Pharmacy.'),
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', class: 'btn', onclick: () => { ui.question = null; ui.more = true; draw(); } }, 'Change the wording'),
          h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'name-keep', onclick: () => { const q = ui.question; ui.question = null; q.retry(); } }, 'Not a name. Save it'))) : null,
      h('div', { class: 'walk-sheet-foot' },
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'walk-more', 'aria-expanded': String(ui.more),
          onclick: () => { for (const kind of ['name', 'role']) { const t = box.querySelector(`#wk-${kind}`)?.value.trim(); if (t) ui[kind] = t; } ui.more = !ui.more; draw(); if (ui.more) box.querySelector('#wk-name')?.focus({ preventScroll: true }); } }, ui.more ? 'Fewer options' : 'More options'),
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'walk-later',
          // "The next step has already started" still counts when the name is left for later.
          onclick: async () => { if (ui.next && data.walk.state === 'waiting') await tap('ospeli_walks_step_name', { nextStarted: true }); resetSheet(); draw(); } }, 'Name it later'),
        // Asked for the role only: a tap on a role saves, so there is no second dark button beside the main one (Adoption lead, 1 Dec 2026).
        ui.roleOnly && !ui.more ? null : h('button', { type: 'button', class: 'btn', 'data-cmd': 'ospeli_walks_step_name', 'data-test': 'walk-save', onclick: saveName }, 'Save step')));
  }

  // A step of the person's own ("+ Another step"), while it runs (#219 point 3). The clock started at
  // the tap, so typing loses no time; the name, the role and the one tick are asked now and kept by
  // the step when it ends. The tick sits above the buttons. Nothing here has to be answered: "Name it
  // later" closes it and the step is named when it ends, as before. The field is not focused, so the
  // keyboard never covers "Step done" unasked (Adoption lead, 4 Dec 2026).
  const extraWords = () => ({ name: box.querySelector('#wk-xname')?.value.trim() ?? ui.xname ?? '', role: ui.xrole || '' });
  async function saveExtra({ quiet = false } = {}) {
    const { name, role } = extraWords();
    ui.xname = name;
    if (quiet && (!name || !role)) {
      // "Step done" with the sheet half answered: what was given goes with the step, and the rest is asked when it ends.
      if (!name && !role && !ui.msg) return true;
      const part = await tap('ospeli_walks_step_name', { running: true, ...(name ? { name, typed: !data.stepChips.includes(name) } : {}), ...(role ? { role, roleFrom: 'chosen' } : {}), msg: ui.msg });
      if (!part && ui.question) ui.question.retry = () => { ui.question = null; draw(); };
      return !!part;
    }
    if (!name || !role) {
      ui.error = !name ? 'Say what happened, or tap “Name it later”.' : 'Tap the role that did it, or tap “Name it later”.'; draw(); return false;
    }
    ui.error = '';
    const keep = { name, role, msg: ui.msg };
    const out = await tap('ospeli_walks_step_name', { running: true, name, role, typed: !data.stepChips.includes(name), roleFrom: 'chosen', msg: ui.msg });
    if (!out) { if (ui.question) ui.question.retry = () => tap('ospeli_walks_step_name', { running: true, name: keep.name, role: keep.role, typed: true, roleFrom: 'chosen', msg: keep.msg, notAName: true }).then((o) => { if (o) { resetSheet(); say(`Named: ${keep.name}, ${keep.role}. Still timing.`); draw(); } }); if (!quiet) draw(); return false; }
    resetSheet(); say(`Named: ${name}, ${role}. Still timing.`);
    if (!quiet) draw();
    return true;
  }
  const extraHead = () => h('div', { class: 'walk-sheet-head' }, h('h2', { id: 'wk-extra-h' }, 'Extra step: timing now'), ui.restored ? h('p', { class: 'walk-sheet-hint', 'data-test': 'walk-sheet-hint' }, KEPT_WORDS) : null);
  // The refusal goes once the person types or taps a role; the heading comes back in its place, without a redraw that would move the keyboard.
  function clearExtraError() {
    if (!ui.error) return; ui.error = '';
    const e = box.querySelector('[data-test="walk-extra"] [data-test="walk-error"]'); if (!e) return;
    const sec = e.closest('[data-test="walk-extra"]'); e.replaceWith(extraHead()); sec.removeAttribute('aria-label'); sec.setAttribute('aria-labelledby', 'wk-extra-h');
  }
  function extraSheet() {
    // The question about a person's name is the whole sheet while it is asked, so it is never under the buttons.
    if (ui.question) return h('section', { class: 'walk-sheet walk-extra', 'data-test': 'walk-extra', 'aria-label': 'Extra step' },
      h('div', { class: 'name-question', role: 'alert', 'data-test': 'name-question' },
        h('p', {}, h('b', {}, `Is “${ui.question.looks}” a person's name?`)),
        h('p', {}, 'Ospeli times steps, never people. Use a role instead, for example Doctor, Nurse or Pharmacy.'),
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', class: 'btn', 'data-test': 'name-change', onclick: () => { ui.question = null; draw(); } }, 'Change the wording'),
          h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'name-keep', onclick: () => { const q = ui.question; ui.question = null; q.retry(); } }, 'Not a name. Save it'))));
    // A refused Save says why in the heading's place, so the line never pushes the roles or the tick under the buttons (#292).
    return h('section', { class: 'walk-sheet walk-extra', 'data-test': 'walk-extra', ...(ui.error ? { 'aria-label': 'Extra step: timing now' } : { 'aria-labelledby': 'wk-extra-h' }) },
      ui.error ? h('p', { class: 'walk-error', role: 'alert', 'data-test': 'walk-error' }, ui.error) : extraHead(),
      h('div', { class: 'field' },
        h('label', { for: 'wk-xname' }, 'What happened?'),
        h('input', { id: 'wk-xname', maxlength: '140', placeholder: 'Example: phoned the ward', value: ui.xname || '', autocomplete: 'off', oninput: (e) => { ui.xname = e.target.value.trim(); clearExtraError(); } })),
      h('div', { class: 'walk-chips is-row', role: 'group', 'aria-label': 'Which role did it? A role, never a name', 'data-test': 'walk-extra-roles' },
        h('span', { class: 'walk-row-word', 'aria-hidden': 'true' }, 'Role'),
        data.roleChips.map((c) => h('button', { type: 'button', class: 'chip-btn walk-chip', 'data-chip': 'xrole', 'aria-pressed': String(ui.xrole === c),
          onclick: (e) => { ui.xrole = c; ui.xname = extraWords().name; for (const b of box.querySelectorAll('[data-chip="xrole"]')) b.setAttribute('aria-pressed', String(b === e.currentTarget)); clearExtraError(); syncDraft(); } }, c))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'wk-xmsg', 'data-test': 'walk-extra-info', checked: ui.msg ? true : null, onchange: (e) => { ui.msg = e.target.checked; } }), 'Only a call, message or form'),
      h('div', { class: 'walk-sheet-foot' },
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'walk-extra-later', onclick: () => { resetSheet(); draw(); } }, 'Name it later'),
        // Outlined: "Step done" stays the one dark button in the bar (the 1 Dec rule; #246 point 5).
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_walks_step_name', 'data-test': 'walk-extra-save', onclick: () => saveExtra() }, 'Save name')));
  }

  // "Waiting for what?" (#180 point 1): after a wait of two minutes or more, and after "Step
  // held up", the reasons above the buttons, wrapped so every one is seen. One tap keeps one; no tap keeps nothing and
  // the walk goes on the same. The words say what was missing, never who (an example setting).
  // of 'open' (#463): "Mark a moment" in a wait opens the same chips for the wait under way; the reason goes with the step that starts next.
  function reasonRow(w, of = w.askReason.of) {
    // A reason for a wait is the impression of the person walking, and the question says so (#205 item 1).
    // The whole question is the group's name; the words in sight are short, so the answers stay on the screen of a small phone (Adoption lead, 1 Dec 2026).
    const label =of === 'stop' ? 'What stopped it?' : `What did ${data.thing ? `the ${data.thing}` : 'it'} seem to be waiting for?`;
    return h('div', { class: 'walk-chips walk-reason', role: 'group', 'aria-label': `${label} You can leave this.`, 'data-test': 'walk-reason', 'data-of': of },
      h('span', { class: 'walk-row-word walk-reason-word', 'aria-hidden': 'true' }, of === 'stop' ? label : 'Seemed to wait for:'),
      (data.waitReasons || []).map((r) => h('button', { type: 'button', class: 'chip-btn walk-chip walk-reason-chip', 'data-reason': r.id, 'data-cmd': 'ospeli_walks_reason',
        onclick: async () => { const out = await tap('ospeli_walks_reason', { of, reason: r.id }); if (out) { if (of === 'open') ui.openChange = false; if (of !== 'open') ui.given = { of, n: of === 'stop' ? w.steps.length : w.steps.length + 1, text: r.text }; say(of === 'open' ? `Saved: ${r.text}. The wait carries on.` : `Saved: ${r.text}.`); } draw(); } }, r.text)),
      // Skippable (#463): nothing is kept, and the wait carries on as before.
      of === 'open' ? h('button', { type: 'button', class: 'btn btn-ghost walk-change', 'data-test': 'walk-reason-skip', onclick: () => { const kept = ui.openChange; ui.openAsk = false; ui.openChange = false; say(kept ? 'Reason kept. The wait carries on.' : 'No reason kept. The wait carries on.'); draw(); } }, 'Not now') : null);
  }
  // The reason given for the wait under way (#463), kept on the walk until the next step starts, with one way to change it.
  function openReasonLine(w) {
    const text = (data.waitReasons || []).find((r) => r.id === w.waitReason)?.text; if (!text) return null;
    return h('p', { class: 'walk-saved walk-reason-line', 'data-test': 'walk-reason-line', 'data-of': 'open' },
      h('span', {}, 'Seemed to wait for: ', h('b', {}, text)),
      h('button', { type: 'button', class: 'btn btn-ghost walk-change', 'data-test': 'walk-reason-change', 'data-cmd': 'ospeli_walks_reason',
        onclick: () => { ui.openAsk = true; ui.openChange = true; draw(); } }, 'Change reason'));
  }
  // The reason just given, with one way to take it back, while the step it belongs to is the present one.
  function reasonLine(w) {
    const g = ui.given; if (!g) return null;
    const here = g.of === 'stop' ? (w.state === 'waiting' && w.canResume && w.steps.length === g.n) : (w.state === 'step' && w.steps.length + 1 === g.n);
    if (!here) { ui.given = null; return null; }
    return h('p', { class: 'walk-saved walk-reason-line', 'data-test': 'walk-reason-line' },
      h('span', {}, g.of === 'stop' ? 'Stopped by: ' : 'Seemed to wait for: ', h('b', {}, g.text)),
      h('button', { type: 'button', class: 'btn btn-ghost walk-change', 'data-test': 'walk-reason-change', 'data-cmd': 'ospeli_walks_reason',
        onclick: async () => { const out = await tap('ospeli_walks_reason', { of: g.of, reason: null }); if (out) ui.given = null; draw(); } }, 'Change reason'));
  }

  // "Time unsure" (ospeli/ospeli#124 item 4; panel night list, 28 Dec 2026): on the Change sheet of the step
  // that just ended, one tap says its taps may be off (one came late or early). A second tap, or Undo,
  // takes it back. The times stay as tapped; the map, the Result and the CSV say "time unsure" beside them.
  const unsureRow = (last) => h('div', { class: 'walk-unsure-row', 'data-test': 'walk-unsure-row' },
    h('button', { type: 'button', class: 'chip-btn walk-chip', 'data-test': 'walk-unsure', 'data-cmd': 'ospeli_walks_step_unsure', 'aria-pressed': String(!!last.unsure), 'aria-describedby': 'wk-unsure-hint',
      onclick: async () => { const on = !last.unsure; const out = await tap('ospeli_walks_step_unsure', { unsure: on }); if (out) { showUndo(); say(on ? 'Marked: time unsure. The times stay as tapped.' : 'Time unsure taken off.'); draw(); } } }, 'Time unsure'),
    h('span', { class: 'walk-sheet-hint', id: 'wk-unsure-hint' }, 'A tap came late or early. Times stay as tapped.'));
  // Repeat walk: the step that just ended took its name from the list. One line says so, with one
  // way out when the visit differed: pick the list step it really was, or say it is not on the list.
  function savedLine(w) {
    const last = w.steps[w.steps.length - 1];
    if (ui.sheet === 'pick') {
      return h('section', { class: 'walk-sheet walk-pick', 'data-test': 'walk-pick', 'aria-labelledby': 'wk-pick-h' },
        h('h2', { id: 'wk-pick-h' }, 'Which step was it?'),
        h('div', { class: 'walk-chips' },
          w.repeat.list.map((p) => h('button', { type: 'button', class: 'chip-btn walk-chip', 'data-test': 'walk-pick-step', 'data-cmd': 'ospeli_walks_step_name', 'aria-pressed': String(last.listStep === p.n),
            onclick: async () => { const out = await tap('ospeli_walks_step_name', { listStep: p.n }); if (out) { ui.sheet = 'saved'; say(`Saved as ${p.name}.`); draw(); } } }, `${p.n}. ${p.name}`)),
          h('button', { type: 'button', class: 'chip-btn walk-chip', 'data-test': 'walk-pick-off', 'data-cmd': 'ospeli_walks_step_name',
            onclick: async () => { const out = await tap('ospeli_walks_step_name', { offList: true }); if (out) { resetSheet(); ui.sheet = true; draw(); } } }, 'Another step, not on the list')),
        unsureRow(last),
        h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { ui.sheet = 'saved'; draw(); } }, 'Back')));
    }
    return h('p', { class: 'walk-saved', 'data-test': 'walk-saved' },
      // The number is the step's place on the saved list, the same number the list and "Next" use (#181 point 3).
      h('span', {}, `Step ${listNumberWord(listNumber(last))} saved as `, h('b', {}, last.name), last.again ? ' · done again' : '', ' · ', h('span', { class: 'nowrap' }, last.moment ? 'a moment' : stepTime(last.workSec)), last.unsure ? ' · time unsure' : ''),
      h('button', { type: 'button', class: 'btn btn-ghost walk-change', 'data-test': 'walk-change', onclick: () => { ui.sheet = 'pick'; draw(); } }, 'Change'));
  }
  // Repeat walk: the list step that comes next (or is running), above the timer.
  function nextLine(w) {
    const rp = w.repeat; const item = rp.now || (w.state === 'step' ? null : rp.next);
    if (!item) return h('p', { class: 'walk-next', 'data-test': 'walk-next' }, h('span', { class: 'walk-next-n' }, w.state === 'step' ? 'A step not on the list' : 'End of the list'), w.state === 'step' ? null : h('span', { class: 'walk-next-role' }, 'More steps? Tap Step starts.'));
    return h('p', { class: 'walk-next', 'data-test': 'walk-next' },
      h('span', { class: 'walk-next-n' }, `${rp.now ? 'Now' : 'Next'}: step ${item.n} of ${rp.list.length} · ${item.role}`),
      h('b', { class: 'walk-next-name' }, item.name));
  }

  // The tap-through sheet: the department's step list as rows. While waiting, a row starts its step
  // now; while a step runs, its own row ends it and the others wait. Every row says what happened to
  // its step on this walk in words (never by colour alone): the wait before it and its hands-on time.
  // One step's time by the one rounding rule (core/durations.js stepTime, #329): "2 min 31 s" here as on the Result.
  const min = stepTime;
  function listBox(w, { starts, done }) {
    const step = w.state === 'step';
    // A repeat walk has the same rows, over its own saved list (#201 item 1): each row says what this
    // walk's taps gave for that list step.
    const rp = w.repeat || null;
    const rows = !rp ? w.list : rp.list.map((p) => {
      const at = w.steps.filter((s) => s.listStep === p.n);
      return { ...p, ...(at.length ? { times: at.length, waitSec: Math.max(0, at[0].waitSec - (at[0].interruptedWaitSec || 0)), workSec: at.reduce((n, s) => n + s.workSec, 0) } : {}) };
    });
    // A step that is not on the list sits directly after the step it followed on this walk, not at the foot
    // of the list (ospeli/ospeli#220): rowOf is a step's row on the list (from 1), or null for the person's own step.
    const rowOf = (x) => (rp ? x.listStep ?? null : x.listN != null ? x.listN + 1 : w.list.find((p) => p.name === x.name)?.n ?? null);
    const ownAfter = new Map(); let anchor = 0;
    for (const x of w.steps) { const n = rowOf(x); if (n != null && rows.some((p) => p.n === n)) anchor = n; else if (n == null) ownAfter.set(anchor, [...(ownAfter.get(anchor) || []), x]); }
    // The row of the step the walk began with: it has no wait before it, and says so.
    const firstRow = (p) => !!w.steps[0]?.moment && (rp ? w.steps[0].listStep === p.n : w.steps[0].listN === p.n - 1);
    // Every row gives its times as the saved line beside it and the Result do: with seconds under 10 min,
    // so one step never reads "2 min 30 s" in one place and "3 min" in another (Domain lead, 30 Nov 2026; #329).
    const dur = stepTime;
    const endFirst = () => { say('End the step first.'); ctx.toast('End the step first.'); return null; };
    const row = (p) => {
      const running = p.state === 'running';
      const word = running ? 'Timing now' : p.state === 'next' && !step ? 'Next' : p.state === 'did-not-happen' ? 'Did not happen' : '';
      // A timed row says what the taps gave, to check against what was just seen: the wait before it, then its hands-on time.
      // A step after the visit is on its own clock: how long after the visit's last step it started.
      const timed = p.state !== 'timed' ? null : p.afterVisit ? `started ${dur(p.waitSec)} after the visit · took ${dur(p.workSec)}`
        : p.moment ? `${firstRow(p) ? 'the clock started here' : `waited ${dur(p.waitSec)}`}${p.times > 1 ? ` · tapped ${p.times} times` : ''}`
        : `${firstRow(p) ? 'the clock started here' : `waited ${dur(p.waitSec)}`} · ${dur(p.workSec)} ${p.role === 'Patient' ? 'patient step' : 'hands-on'}${p.times > 1 ? ` · done ${p.times} times` : ''}`;
      return h('li', {}, h('button', { type: 'button', class: `walk-rowbtn is-${p.state}`, 'data-test': 'walk-list-row', 'data-n': String(p.n), 'data-state': p.state, 'data-cmd': running ? 'ospeli_walks_step_done' : 'ospeli_walks_step_start',
        ...(step && !running ? { 'aria-disabled': 'true' } : {}), ...(running ? { 'aria-current': 'step' } : {}),
        // A step already timed asks first: a slip of the thumb must not time it twice (#199 point 4).
        // While another step runs the row is greyed, and a tap says why, as "Finish walk" does (reviews of 26 Dec).
        onclick: () => { if (running) return done(); if (step) return endFirst(); if (p.state === 'timed') { ui.askAgain = { n: p.n, name: p.savedAs || p.name }; ui.confirm = false; draw(); box.querySelector('[data-test="walk-again-no"]')?.focus({ preventScroll: true }); return null; } return starts({ fresh: true, list: rp ? { listStep: p.n } : { listStep: p.n, picked: true } }); } },
        h('span', { class: 'wl-n', 'aria-hidden': 'true' }, p.state === 'timed' ? '✓' : String(p.n)),
        h('span', { class: 'wl-what' }, h('b', {}, p.savedAs || p.name), p.role || timed ? h('span', { class: 'wl-role' }, [p.role, timed].filter(Boolean).join(' · ')) : null),
        word ? h('span', { class: 'wl-state' }, word) : null));
    };
    // What the hands-on time of the step that just ended was for (#331): asked under that step's row.
    const ho = handsOnTarget(w); const hoLi = (x) => (ho && x.n === ho.n ? h('li', {}, handsOnRow(w, { thing: data.thing, tap, say, draw })) : null);
    const hoRow = (n) => (ho && rowOf(ho) === n ? hoLi(ho) : null);
    const ownRows = (n) => (ownAfter.get(n) || []).map((x) => [h('li', {}, h('div', { class: 'walk-rowbtn is-timed is-own', 'data-test': 'walk-list-own', 'data-after': String(n) },
      h('span', { class: 'wl-n', 'aria-hidden': 'true' }, '✓'), h('span', { class: 'wl-what' }, h('b', {}, x.named || !/^Step \d+$/.test(x.name) ? x.name : `Step ${x.n}, no name yet`), h('span', { class: 'wl-role' }, `Your own step · ${dur(x.workSec)}`)))), hoLi(x)]);
    return h('section', { class: 'walk-list', 'data-test': 'walk-list', 'aria-labelledby': 'wk-list-h' },
      h('h2', { id: 'wk-list-h' }, rp ? 'Your saved steps' : 'Example steps. Yours may differ.'),
      h('p', { class: 'walk-list-hint', 'data-test': 'walk-list-hint' }, step ? 'Tap it again when it ends.' : 'Tap a step when it starts. Any order.'),
      // Steps this walk timed that are not on the list: shown, so nothing tapped seems lost (#200 item 3).
      h('ol', { class: 'walk-rows' }, ownRows(0), rows.filter((p) => !p.afterVisit).map((p) => [row(p), hoRow(p.n), ownRows(p.n)]),
        // Steps that happen once the patient or item has left: under their own heading, never offered as next.
        rows.some((p) => p.afterVisit) ? h('li', { class: 'walk-after-head', 'data-test': 'walk-after-head' }, h('b', {}, 'After the visit'), ' Not counted in the visit’s totals.') : null,
        rows.filter((p) => p.afterVisit).map((p) => [row(p), ownRows(p.n)]),
        h('li', {}, h('button', { type: 'button', class: 'walk-rowbtn is-other', 'data-test': 'walk-list-other', 'data-cmd': 'ospeli_walks_step_start', ...(step ? { 'aria-disabled': 'true' } : {}),
          onclick: () => step ? endFirst() : starts({ fresh: true, list: rp ? { offList: true } : {} }) }, h('span', { class: 'wl-n', 'aria-hidden': 'true' }, '+'), h('span', { class: 'wl-what' }, h('b', {}, 'Another step'), h('span', { class: 'wl-role' }, 'Not on this list. Name it after.')),
          // A step that is not on the list is running: its row says so, and no list row reads as next.
          step && !w.running?.name ? h('span', { class: 'wl-state', 'data-test': 'walk-other-now' }, 'Timing now') : null)))); 
  }
  // "Check the names" (#170 point 3; decision record 23 Nov 2026): the finish question of a first walk
  // that kept names or roles from the example list. The steps in order with their times, the list's
  // words marked in words; one tap says they are right and finishes; any one can be changed first,
  // from the words offered (own words are typed on the map, after finishing). Finishing without
  // saying so stays one tap, and the marks then stay on the map. Step names and roles only: never a
  // person's name, and no time is changed here.
  function checkNames(w, { finish }) {
    const fl = w.fromList || { names: 0, roles: 0 };
    const markOf = (s) => (s.nameFrom === 'list' && s.roleFrom === 'list' ? 'From the example list' : s.nameFrom === 'list' ? 'Name from the example list' : s.roleFrom === 'list' ? 'Role from the example list' : null);
    const set = async (s, input, said) => { const out = await tap('ospeli_walks_step_name', { step: s.n, ...input }); if (out) { say(said); ui.checkEdit = null; } draw(); };
    const ownName = async (s, extra = {}) => {
      const name = (box.querySelector('#wc-own-name')?.value || '').trim();
      if (!name) { ui.checkOwn = { n: s.n, text: '', error: 'Type what happened in this step, or tap a word above.' }; draw(); return; }
      if (ui.busy) return;
      ui.busy = true;
      try {
        const out = await ctx.run('ospeli_walks_step_name', { step: s.n, name, typed: true, ...extra });
        data = { ...data, walk: out.walk }; ui.checkOwn = null; ui.checkEdit = null; say(`Step ${s.n}: name is ${name}. Your own words.`);
      } catch (err) {
        ui.checkOwn = { n: s.n, text: name, ...(err.detail?.confirm === 'notAName' ? { error: `Is “${err.detail.looksLike}” a person's name? A step is named for what happened, never for a person.`, ask: true }
          : { error: /names a person/.test(err.message) ? 'That looks like a person\'s name. Say what happened, for example “Dispensed”.' : err.message }) };
      } finally { ui.busy = false; }
      draw(); liftAboveBar(box.querySelector('[data-test="walk-check-own-error"]'));
    };
    const chips = (s, kind, label, list) => h('div', { class: 'walk-chips wc-chips', role: 'group', 'aria-label': `${label} Step ${s.n}` },
      h('span', { class: 'walk-row-word', 'aria-hidden': 'true' }, kind === 'name' ? 'Step' : 'Role'),
      list.map((c) => h('button', { type: 'button', class: 'chip-btn walk-chip', 'data-test': `walk-check-${kind}`, 'data-cmd': 'ospeli_walks_step_name', 'aria-pressed': String(s[kind] === c && s[`${kind}From`] !== 'list'),
        onclick: () => set(s, kind === 'name' ? { name: c, nameFrom: 'chosen' } : { role: c, roleFrom: 'chosen' }, `Step ${s.n}: ${kind === 'name' ? 'name' : 'role'} is ${c}. Your choice.`) }, c)));
    const row = (s) => {
      const mark = markOf(s); const open = ui.checkEdit === s.n;
      const times = s.afterVisit ? `After the visit · started ${min(s.waitSec)} after it ended · took ${min(s.workSec)}` : s.moment ? (s.n === 1 ? 'The clock started here' : `waited ${min(s.waitSec)} · a moment`)
        // The wait before the step, as in the result's table: time the step stood still is said apart (#198 point 1).
        : `waited ${min(Math.max(0, s.waitSec - (s.interruptedWaitSec || 0)))} · ${min(s.workSec)} ${s.role === 'Patient' ? 'patient step' : 'hands-on'}${s.interruptedWaitSec ? ` · stood still ${min(s.interruptedWaitSec)}` : ''}${s.notedInWait ? ` · ${s.notedInWait} ${s.notedInWait === 1 ? 'note' : 'notes'} in the wait` : ''}`;
      return h('li', { class: `wc-row${mark ? ' is-marked' : ''}${open ? ' is-open' : ''}`, 'data-test': 'walk-check-row', 'data-n': String(s.n) },
        h('div', { class: 'wc-what' }, h('b', {}, `${s.n}. ${s.name}`), h('span', { class: 'wc-role', ...(roleGiven(s.role) ? {} : { 'data-test': 'walk-check-no-role' }) }, ` · ${roleWords(s.role)}`),
          h('span', { class: 'wc-times' }, times),
          mark ? h('span', { class: 'wc-mark', 'data-test': 'walk-check-mark' }, mark) : null,
          s.again ? h('span', { class: 'wc-mark', 'data-test': 'walk-check-again' }, 'Done again on this visit') : null),
        // A second time that was a slip of the thumb can be taken out here; one done on purpose stays (#199 point 4).
        s.again ? h('button', { type: 'button', class: 'btn btn-ghost walk-change wc-change', 'data-test': 'walk-check-remove', 'data-cmd': 'ospeli_walks_step_remove', 'aria-label': `Remove step ${s.n}, ${s.name}: it was tapped by mistake`,
          onclick: async () => { const out = await tap('ospeli_walks_step_remove', { step: s.n }); if (out) { say(`Removed: ${s.name}, done again.`); ctx.toast('Removed. Its time is now part of the wait after it.'); ui.checkEdit = null; } draw(); } }, 'Remove') : null,
        h('button', { type: 'button', class: 'btn btn-ghost walk-change wc-change', 'data-test': 'walk-check-change', 'aria-expanded': String(open), 'aria-label': `${open ? 'Close' : 'Change'} step ${s.n}, ${s.name}`,
          // Opened: the words to tap and the field for one's own are brought clear of the pinned bar (ospeli/ospeli#220).
          onclick: () => { ui.checkEdit = open ? null : s.n; ui.checkOwn = null; draw(); if (!open) liftAboveBar(box.querySelector('[data-test="walk-check-edit"]')); } }, open ? 'Close' : 'Change'),
        open ? h('div', { class: 'wc-edit', 'data-test': 'walk-check-edit' },
          chips(s, 'role', 'Which role did it? A role, never a name.', data.roleChips), chips(s, 'name', 'What happened?', data.stepChips),
          // The person's own word for the step (ospeli/ospeli#220): one field, checked like every typed name (a role
          // or a step, never a person's name). A role in the person's own words is still typed on the map.
          h('form', { class: 'wc-own', 'data-test': 'walk-check-own', onsubmit: (e) => { e.preventDefault(); ownName(s); } },
            h('label', { for: 'wc-own-name' }, 'Other step name'),
            h('div', { class: 'wc-own-row' },
              h('input', { id: 'wc-own-name', maxlength: '60', autocomplete: 'off', enterkeyhint: 'done', value: ui.checkOwn?.n === s.n ? ui.checkOwn.text : '', oninput: (e) => { ui.checkOwn = { n: s.n, text: e.target.value }; } }),
              h('button', { type: 'submit', class: 'btn', 'data-test': 'walk-check-own-save', 'data-cmd': 'ospeli_walks_step_name' }, 'Save name')),
            ui.checkOwn?.n === s.n && ui.checkOwn.error ? h('p', { class: 'walk-error', role: 'alert', 'data-test': 'walk-check-own-error' }, ui.checkOwn.error,
              ui.checkOwn.ask ? h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'name-keep', onclick: () => ownName(s, { notAName: true }) }, 'Not a name. Save it') : null) : null)) : null);
    };
    const left = fl.names + fl.roles;
    // #338: which steps still carry the list's words, said above "Yes, all correct"; a tap goes to the first of them.
    const toCheck = w.steps.filter(markOf).map((s) => s.n);
    const which = toCheck.length > 1 ? `steps ${toCheck.slice(0, -1).join(', ')} and ${toCheck.at(-1)}` : `step ${toCheck[0]}`;
    const goTo = () => {
      const li = box.querySelector(`[data-test="walk-check-row"][data-n="${toCheck[0]}"]`); if (!li) return;
      const head = document.querySelector('.topbar'); const fixed = head && /fixed|sticky/.test(getComputedStyle(head).position) ? head.getBoundingClientRect().bottom : 0;
      window.scrollBy(0, li.getBoundingClientRect().top - fixed - 8);
      li.querySelector('[data-test="walk-check-change"]')?.focus({ preventScroll: true });
    };
    return h('section', { class: 'walk walk-check has-sheet', 'data-test': 'walk-check', 'data-state': w.state, 'aria-labelledby': 'wk-check-h' },
      h('h1', { id: 'wk-check-h', tabindex: '-1' }, 'Check the names'),
      h('p', { class: 'wc-lead', 'data-test': 'walk-check-lead' }, 'Step names and job roles only. Marked ones came from the example list.'),
      toCheck.length ? h('button', { type: 'button', class: 'linkish wc-which', 'data-test': 'walk-check-which', onclick: goTo }, `${toCheck.length} to check: ${which}`) : null,
      h('p', { class: 'wc-lead wc-foot' }, 'Times are not changed here. People decide; Ospeli suggests.'),
      h('ol', { class: 'wc-rows' }, w.steps.map(row)),
      h('div', { class: 'walk-bar', 'data-test': 'walk-bar' },
        h('div', { class: 'walk-confirm wc-actions', role: 'group', 'aria-label': 'Finish the walk' },
          h('p', { 'data-test': 'walk-check-count' }, left ? h('b', {}, 'Names and roles right?') : h('b', {}, 'No name or role is from the list now.')),
          h('div', { class: 'form-actions wc-answers' },
            left ? h('button', { type: 'button', class: 'btn', 'data-test': 'walk-check-ok', 'data-cmd': 'ospeli_walks_finish', onclick: () => finish({ namesConfirmed: true }) }, 'Yes, all correct')
              : h('button', { type: 'button', class: 'btn', 'data-test': 'walk-finish-yes', 'data-cmd': 'ospeli_walks_finish', onclick: () => finish() }, 'Finish'),
            h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'walk-check-back', onclick: () => { ui.check = false; ui.checkEdit = null; ui.follow = true; draw(); } }, 'Keep walking'),
            left ? h('button', { type: 'button', class: 'linkish wc-later', 'data-test': 'walk-check-later', 'data-cmd': 'ospeli_walks_finish', onclick: () => finish() }, 'Finish, check later') : null))));
  }

  // After a tap the list follows: the row before the present one sits at the top, so the step done
  // last, the present step and the next one are the three in sight above the bar.
  function followList() {
    const rows = [...box.querySelectorAll('[data-test="walk-list-row"]')];
    const i = rows.findIndex((r) => r.dataset.state === 'running' || r.dataset.state === 'next');
    if (i < 0) return;
    const head = document.querySelector('.topbar'); const fixed = head && /fixed|sticky/.test(getComputedStyle(head).position) ? head.getBoundingClientRect().bottom : 0;
    // Room between the top bar and the walk's bar: the row before stays in sight when all three fit.
    const bar = box.querySelector('[data-test="walk-bar"]'); const pinned = bar && /fixed/.test(getComputedStyle(bar).position);
    // A short, wide screen: the bar is the top of the walk, not pinned (app.css), so the clock and what was saved come first.
    if (bar && getComputedStyle(bar).order === '-1') { window.scrollBy(0, bar.getBoundingClientRect().top - 8); return; }
    const room = (pinned ? bar.getBoundingClientRect().top : window.innerHeight) - fixed - 16;
    const from = rows[Math.max(0, i - 1)]; const to = rows[Math.min(rows.length - 1, i + 1)];
    // The question about the hands-on time of the step just done (#331) sits just above the present row: kept in sight with it.
    const ho = box.querySelector('[data-test="walk-list"] [data-test="walk-detail"]'); const hoOn = ho && ho.getBoundingClientRect().top < rows[i].getBoundingClientRect().top && rows[i].getBoundingClientRect().bottom - ho.getBoundingClientRect().top <= room;
    const first = i > 0 && to.getBoundingClientRect().bottom - from.getBoundingClientRect().top <= room ? from : hoOn ? ho : rows[i];
    window.scrollBy(0, first.getBoundingClientRect().top - fixed - 8);
  }

  function draw() {
    if (stopped) return;
    const key = focusKey();
    // Words typed but not yet saved survive a redraw (a lock and unlock, a list that follows).
    for (const kind of ['name', 'role']) { const typed = box.querySelector(`#wk-${kind}`)?.value.trim(); if (typed) ui[kind] = typed; }
    // A row of chips slid sideways stays where the person left it.
    const slid = Object.fromEntries([...box.querySelectorAll('.walk-chips.is-row')].map((r) => [r.dataset.test, r.scrollLeft]));
    paint();
    syncFinish();
    syncDraft();
    for (const r of box.querySelectorAll('.walk-chips.is-row')) if (slid[r.dataset.test] && !r.querySelector('[aria-pressed="true"]')) r.scrollLeft = slid[r.dataset.test];
    // The pinned bar covers the bottom of the page: the page keeps that much room under the walk.
    const bar = box.querySelector('.walk-bar');
    box.style.setProperty('--walk-bar', bar ? `${Math.ceil(bar.getBoundingClientRect().height)}px` : '0px');
    // A control reached with Tab scrolls clear of the bar too (WCAG 2.4.11).
    root.style.scrollPaddingBottom = bar && getComputedStyle(bar).position === 'fixed' ? `${Math.ceil(bar.getBoundingClientRect().height) + 8}px` : '';
    if (ui.follow) { ui.follow = false; followList(); }
    refocus(key);
  }

  // Before the first tap (issue #124): the points a person confirms, the stop rule first. A first
  // walk also says what it follows: a title, typed or tapped from the department's examples, or
  // left empty. One tap starts the walk and the clock. Nothing about anyone is kept, only the time.
  function paintBefore() {
    const start = async (extra = {}) => {
      if (ui.busy) return;
      ui.busy = true; ui.startError = null;
      const title = again ? '' : (box.querySelector('#wk-title')?.value || ui.title).trim();
      try {
        await ctx.run('ospeli_walks_start', { guidanceSeen: true, ...(again ? { mapId: again.mapId } : {}), ...(title ? { title } : {}), ...(!again && ctx.department ? { department: ctx.department } : {}), ...extra });
        // Ask the phone to keep the app's data: without it a phone short of space may clear a walk.
        try { const kept = await navigator.storage?.persist?.(); if (typeof kept === 'boolean') ui.kept = kept; } catch { /* not offered on this phone */ }
        const keptNow = ui.kept; await load(); if (keptNow != null) ui.kept = keptNow;
        say(data.walk?.ready ? 'Ready. Nothing is timed until you tap the first step.' : 'Walk started. Waiting.');
      } catch (err) {
        if (err.detail?.confirm === 'notAName') ui.startError = { text: `Is “${err.detail.looksLike}” a person's name? A walk is named for what it follows, never for a person.`, ask: true };
        else if (title) ui.startError = { text: /names a person|personal|holds/.test(err.message) ? 'That looks like a person\'s name or a personal detail. Say what you are walking, for example “Outpatient CT”.' : err.message };
        else ctx.toast(`Not started. ${err.message}`);
      } finally { ui.busy = false; }
      const bar = (draw(), box.querySelector('[data-test="walk-bar"]'));
      if (bar && getComputedStyle(bar).order === '-1') window.scrollBy(0, bar.getBoundingClientRect().top - 8);
      box.querySelector('[data-test="walk-main"]')?.focus({ preventScroll: true });
    };
    // walk-one-map: the person's own walked map of this visit leads, as on pilot-1 (#376), so the next walk of the same
    // visit lands on that map; a new map is the second choice, under it. One visit is never split across two maps by the main button.
    // Opened from the Maps screen's "Start a new map" (?map=new): the walker chose a new map, so "Start the walk" leads
    // and the same map is the second choice; the bottom-bar Walk keeps the order above.
    const lead = !again && !!offer && !offer.example && !newMap;
    const addBox = (first) => h('div', { class: `walk-add-box${first ? ' is-first' : ''}`, 'data-test': 'walk-before-add' },
      h('a', { class: `btn${first ? '' : ' btn-ghost'} walk-add`, href: `#/process/walk/${encodeURIComponent(offer.mapId)}`, 'data-test': 'walk-add' }, addWords(offer)),
      h('p', { class: 'meta' }, first ? 'The same steps, on the same map. Or say below what else you are following, for a new map.' : 'The same steps, on the same map.'));
    box.replaceChildren(h('section', { class: 'card walk-before', 'data-test': 'walk-before', 'aria-labelledby': 'wk-before-h' },
      h('h1', { id: 'wk-before-h' }, 'Before you walk'),
      lead ? addBox(true) : null,
      again ? [h('p', { class: 'walk-sub', 'data-test': 'walk-before-again' }, `${/^Walk \d+$/.test(again.title) ? '' : `${again.title} · `}Walk ${again.walkNo}${again.walkNo <= again.aim ? ` of ${again.aim} to ${again.aimUpTo}` : ''} · same step list`, again.times?.missing.length && again.walkNo <= again.aimUpTo ? h('span', { class: 'walk-times', 'data-test': 'walk-before-times' }, `. ${timesWords(again.times)}`) : null),
        again.walkNo <= again.aim ? h('p', { class: 'walk-sub', 'data-test': 'walk-before-why' }, aimWhy(again.aim, again.aimUpTo)) : null]
        : [h('div', { class: 'field walk-title', 'data-test': 'walk-title' },
          h('div', { class: 'walk-title-head' }, h('label', { for: 'wk-title' }, 'What are you following?'),
            h('span', { class: 'field-note', id: 'wk-title-hint', 'data-test': 'walk-title-hint' }, 'No names or record numbers.')),
          h('input', { id: 'wk-title', 'aria-describedby': 'wk-title-hint', maxlength: '80', autocomplete: 'off', enterkeyhint: 'done', placeholder: `For example, ${(data.titles || [])[0] || 'Clinic visit'}`, value: ui.title, oninput: (e) => { ui.title = e.target.value; ui.startError = null; } }),
          h('div', { class: 'walk-chips is-row', role: 'group', 'aria-label': 'Examples', 'data-test': 'walk-row-title' },
            (data.titles || []).map((t) => h('button', { type: 'button', class: 'chip-btn walk-chip', 'data-chip': 'title', 'aria-pressed': String(ui.title === t), onclick: () => { ui.title = ui.title === t ? '' : t; ui.startError = null; draw(); } }, t))))],
      ui.startError ? h('p', { class: 'walk-error', role: 'alert', 'data-test': 'walk-error' }, ui.startError.text,
        ui.startError.ask ? h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'name-keep', onclick: () => start({ notAName: true }) }, 'Not a name. Start the walk') : null) : null,
      h('ul', { class: 'walk-before-list' }, (data.before || []).map((line, i) => h('li', { class: i === 0 ? 'first' : null }, line))),
      h('p', { class: 'walk-practice', 'data-test': 'walk-practice' }, walkPractice(data.thing)),
      h('button', { type: 'button', class: `btn${lead ? ' btn-ghost' : ''} walk-before-ok`, 'data-test': 'walk-before-ok', 'data-cmd': 'ospeli_walks_start', onclick: () => start() }, 'Start the walk'),
      // A walk with no step list (no department, wards, the whole hospital) and a repeat walk whose list begins with a
      // timed step count from "Start the walk", so the words say that button (ospeli/ospeli#294: "when you tap" read as
      // the first step, and a person who tapped Done early saved a first wait that never happened).
      h('p', { class: 'meta walk-before-foot', 'data-test': 'walk-before-clock' }, (again ? again.momentFirst : data.ready) ? 'The clock starts with your first tap on the next screen. ' : 'The clock starts when you tap Start the walk. ', h('a', { href: again ? `#/process/${again.mapId}` : '#/process', 'data-test': 'walk-before-no' }, 'Not now')),
      // The made-up example's map is the quieter choice under the person's own walk (30 reviews, 25 Dec 2026).
      !again && offer && !lead ? addBox(false) : null,
      !again && others.length ? h('details', { class: 'walk-add-other', 'data-test': 'walk-add-other' },
        h('summary', {}, `Or add to another map (${others.length})`),
        h('p', { class: 'meta' }, 'Maps walked in another department, with that department\'s steps.'),
        others.map((o) => h('a', { class: 'btn btn-ghost walk-add', href: `#/process/walk/${encodeURIComponent(o.mapId)}`, 'data-test': 'walk-add-another' }, addWords(o)))) : null));
  }

  // The top of the walk: what is being walked. The way out is in the bar, at the thumb's end of the screen (#201 item 3).
  const top = (sub) => h('div', { class: 'walk-top' },
    h('h1', { id: 'wk-h', class: 'sr-only' }, 'Walk in progress'),
    h('p', { class: 'walk-sub', 'data-test': 'walk-sub' }, sub));
  // The state word and the clock, in the pinned bar with the main button.
  // noted: how many times "Mark a moment" was tapped in this wait. Words beside the button, never on it:
  // a count on the button read as a status, and a tap on it noted a second call (#259 point 1).
  // "1 marked" in sight, "1 moment marked" spoken: the longer words would push the bar onto a second row at 360 px (#468).
  const now = (word, w, left = false, noteBtn = null, noted = 0) => (left
    // The visit's last step was the patient leaving (#199 point 2; Domain lead 29 Nov): the clock stands at
    // arrival to leaving. What passes until Finish is in no figure, so it is not shown as waiting.
    ? h('div', { class: 'walk-now is-ready', 'aria-live': 'off', 'data-test': 'walk-left' },
      // "Whole walk", the words the waiting screen uses for the same figure: "Done 9:25" read as a time of day (Domain lead and marketer, 2 Dec 2026).
      h('span', { class: 'walk-state', 'data-test': 'walk-state' }, 'Whole walk'),
      h('span', { class: 'walk-timer', role: 'timer', 'data-test': 'walk-timer' }, fmtClock(Math.max(0, (Date.parse(w.presentSince) - Date.parse(w.clockFrom || w.startedAt)) / 1000))),
      h('span', { class: 'walk-meta', 'data-test': 'walk-total' }, `Start to finish · ${w.steps.length} steps saved`))
    : w.ready && w.state !== 'paused'
    // Before the first tap: no clock, so nothing reads as waiting that nobody has seen (#199 point 1).
    ? h('div', { class: 'walk-now is-ready', 'aria-live': 'off', 'data-test': 'walk-ready' },
      h('span', { class: 'walk-state', 'data-test': 'walk-state' }, 'Ready'),
      // The clock is on the screen and stands at 0:00 until the first tap.
      h('span', { class: 'walk-timer', role: 'timer', 'data-test': 'walk-timer' }, '0:00'),
      h('span', { class: 'walk-meta', 'data-test': 'walk-ready-line' }, data.ready || (/patient/.test(data.follows || '') ? 'Tap when the patient arrives.' : 'Tap the first step when it starts.')))
    : h('div', { class: `walk-now${noteBtn ? ' has-note' : ''}`, 'aria-live': 'off' },
    // The count sits under the state word, so the bar gains no row on a small phone.
    noteBtn && noted ? h('span', { class: 'walk-state-col' }, h('span', { class: 'walk-state', 'data-test': 'walk-state' }, word),
      h('span', { class: 'walk-noted', 'data-test': 'walk-wait-noted', 'aria-live': 'polite' }, `${noted}`, h('span', { class: 'sr-only' }, noted === 1 ? ' moment' : ' moments'), ' marked'))
      // The home page says "With staff" for this time: said under the word, so the bar gains no row.
      : word === 'Hands-on' ? h('span', { class: 'walk-state-col is-hands-on' }, h('span', { class: 'walk-state', 'data-test': 'walk-state' }, word), h('span', { class: 'walk-noted', 'data-test': 'walk-with-staff' }, 'with staff'))
      : h('span', { class: 'walk-state', 'data-test': 'walk-state' }, word),
    h('span', { class: 'walk-timer', role: 'timer', 'data-test': 'walk-timer' }, fmtClock(shown(w))),
    noteBtn,
    h('span', { class: 'walk-meta' }, h('span', { 'data-test': 'walk-total' }, `Whole walk ${fmtClock(w.ready ? 0 : secsSince(w.clockFrom || w.startedAt))}`), ` · ${stepCount(w)}`)));
  // A running step is counted as running, not left out: "2 steps (1 running)" (#169 point 4).
  function stepCount(w) {
    const n = w.steps.length;
    if (w.under !== 'step') return `${n} ${n === 1 ? 'step' : 'steps'} saved`;
    return n ? `${n + 1} steps (1 running)` : '1 step (running)';
  }
  // Three places that never move: Pause, Undo, and the one other choice the moment offers.
  const side = (a, b, c) => h('div', { class: 'walk-side' }, [a, b, c].map((x) => x || h('span', { class: 'walk-slot', 'aria-hidden': 'true' })));

  // The top row of the pinned bar (#201 items 2 and 3; Adoption lead, 4 Dec and 8 Dec 2026): the way out on the
  // left, which opens every page with the walk still timing, so a module is two taps away; "Finish walk" on the
  // right, above the clock and away from Pause and Undo; and between them, while waiting, the one-tap start of
  // a step that is not on the list (Domain lead, 8 Dec: an unplanned step must never need a scroll).
  const navRow = (otherBtn, finishBtn) => h('div', { class: `walk-nav${otherBtn ? ' has-other' : ''}`, 'data-test': 'walk-nav' },
    h('a', { class: 'btn btn-ghost walk-leave', href: '#/journey', 'data-test': 'walk-leave', onclick: () => ctx.toast('Walk still timing. Tap Running to come back.') }, h('span', { 'aria-hidden': 'true' }, '‹ '), 'All pages'),
    otherBtn,
    finishBtn || h('span', { class: 'walk-slot', 'aria-hidden': 'true' }));

  function paint() {
    const w = data?.walk;
    if (!w || w.status !== 'walking') { paintBefore(); return; }
    const paused = w.state === 'paused';
    const step = w.state === 'step';
    const rp = w.repeat || null;
    // A walk nobody named is called "Walk 1": on a repeat walk that would read as a walk number, so it is left out.
    const walkOf = rp ? `Walk ${rp.walkNo}${rp.walkNo <= rp.aim ? ` of ${rp.aim}` : ''}` : '';
    const sub = rp ? (/^Walk \d+$/.test(w.title) ? `${walkOf} · same step list` : `${w.title} · ${walkOf.toLowerCase()}`) : (/^Walk \d+$/.test(w.title) ? (data.thing && data.thing !== 'patient' ? `One ${data.thing}, step by step` : 'One visit, step by step') : `${w.title} · step by step`);
    const undoBtn = (onclick) => h('button', { type: 'button', class: 'btn btn-ghost walk-undo', 'data-test': 'walk-undo', 'data-cmd': 'ospeli_walks_undo', onclick }, 'Undo tap');
    if (paused) {
      // The person has stepped out: one state word, one button, nothing counted.
      box.replaceChildren(h('section', { class: `walk is-paused${rp ? ' is-repeat' : ''}`, 'data-test': 'walk', 'data-state': 'paused', 'aria-labelledby': 'wk-h' },
        top(sub),
        h('p', { class: 'walk-def', 'data-test': 'walk-def' }, `Paused: nothing is counted. This time shows on the map as “not seen”. ${w.under === 'step' ? 'The step carries on when you are back.' : 'The wait carries on when you are back.'}`),
        h('p', { class: 'meta walk-foot' }, 'Time the steps, not the people. People decide; Ospeli suggests.'),
        h('div', { class: 'walk-bar', 'data-test': 'walk-bar' },
          navRow(null, null),
          now('Paused', w),
          side(null, pauseUndoOpen() ? undoBtn(async () => { if (!pauseUndoOpen()) { ui.canUndo = false; draw(); return; } const out = await tap('ospeli_walks_undo'); if (out) { ui.canUndo = false; say('Undone. Not paused.'); ctx.toast('Undone. Not paused.'); draw(); } }) : null, null),
          h('button', { type: 'button', class: 'btn walk-main', 'data-test': 'walk-main', 'data-cmd': 'ospeli_walks_resume',
            onclick: async () => { const out = await tap('ospeli_walks_resume'); if (!out) return; say(out.walk.state === 'step' ? 'You are back. The step carries on. Hands-on.' : 'You are back. Waiting.'); showUndo(); draw(); } }, 'I am back'))));
      return;
    }
    const last = w.steps[w.steps.length - 1] || null;
    // The step that ended last was interrupted: by default the next tap is the same step carrying
    // on, so it is not saved twice. "No, new step" is one tap beside it.
    const resume = !step && w.canResume;
    const canUndo = ui.canUndo && (step || w.steps.length > 0 || w.sinceNotSeenSec > 0 || (rp && rp.list.some((p) => p.state === 'did-not-happen')));
    // The main button says which step it is for, where that is known: the step on a repeat walk's list,
    // or the interrupted step by its name.
    // First walk with a list: the step offered next (the main button starts it by that name).
    const nextRow = !rp && w.list ? w.list.find((p) => p.state === 'next') || null : null;
    const stepName = step ? (rp?.now?.name || w.running?.name) : resume ? (last.named ? last.name : (ui.sheet === true && ui.name) || null) : rp?.next?.name || nextRow?.name;
    // A moment (the patient arrived, left; a result came back) is one tap: the button says what happened.
    const nextItem = !step && !resume ? (rp?.next || nextRow) : null;
    const momentText = nextItem?.moment ? data.momentWords?.[nextItem.name] || (nextItem.role === 'Patient' ? `Patient ${nextItem.name.charAt(0).toLowerCase()}${nextItem.name.slice(1)}` : nextItem.name) : null;
    // The visit's list is used up: the one thing left to do is finish (#199 point 2). The core's own rule (walk.allDone),
    // so the walk screen, the ribbon and an agent's read say the same thing.
    const allDone = !step && !resume && !nextItem && !!w.allDone;
    const onButton = stepName ? stepOnButton(stepName) : 'Step'; // "Test or scan done" reads once (site faults, 28 Dec)
    const mainText = allDone ? 'Finish walk' : step ? `${onButton} done` : resume ? `${onButton} carries on` : momentText || `${onButton} starts`;
    const starts = async ({ fresh = false, list = null } = {}) => {
      const p = pending(); const unnamedN = ui.sheet === true && !p ? data.walk.steps.length : 0;
      // Which step starts: the row that was tapped, or the step offered next (kept as "from the list").
      // A repeat walk names the list step too: a moment is recorded only by its place on the list (#211 item 2).
      const which = list || (nextRow ? { listStep: nextRow.n } : rp?.next ? { listStep: rp.next.n } : {});
      // Carrying on: what was chosen names the interrupted step, so it is saved before the step runs again.
      // Words refused for the name (they look like a person's name) stop the tap: the question shows in
      // the sheet and the step carries on only once it is answered, never unnamed without a word (#177 item 7).
      if (resume && !fresh && p && !(await savePending(p))) { draw(); return; }
      const out = await tap('ospeli_walks_step_start', resume && !fresh ? { resume: true } : which);
      if (!out) { draw(); return; }
      ui.follow = true; if (list || which.listStep) ui.flash = null;
      // A repeat walk's saved line gives way too, so the long wait just ended is asked about (#467 follow-on, #180 point 1).
      if (ui.sheet === 'saved') ui.sheet = false;
      // A moment is whole after its one tap: nothing runs, and one line says what was saved.
      const lastNow = out.walk.steps[out.walk.steps.length - 1];
      if (out.walk.state === 'waiting' && lastNow?.moment && !(resume && !fresh)) {
        if (p) await savePending(p);
        ui.flash = flashOf(lastNow); say(`${lastNow.name} saved.`); ui.confirm = false; showUndo(); draw(); return;
      }
      // A new step: the tap is stamped first, then what was chosen is saved for the step before it.
      if ((!resume || fresh) && p) await savePending(p);
      else if (resume && !fresh) { resetSheet(); }
      // Nothing chosen in the open sheet (#429): the step ended unnamed, as with "Name it later", and one line says so with "Name it".
      else if (unnamedN && !out.walk.steps[unnamedN - 1]?.named) { resetSheet(); ui.flash = flashOf(out.walk.steps[unnamedN - 1]); }
      // A step of the person's own is named while it runs: the sheet opens at once (#219 point 3).
      // Not while the step before is still being named in its own sheet: that sheet stays, as before.
      const own = fresh && !which.listStep && !!out.walk.ownRunning && !out.walk.ownRunning.named && ui.sheet !== true;
      if (own) { resetSheet(); ui.flash = null; ui.extra = true; }
      say(resume && !fresh ? 'The same step carries on. Hands-on.' : own ? 'Extra step started. Timing now. Name it now or later.' : 'Step started. Hands-on.');
      ui.confirm = false; showUndo(); draw();
    };
    const doneNow = async () => {
        // A half-answered sheet belongs to the step before: keep what was chosen before moving on.
        const p = pending();
        if (p) await tap('ospeli_walks_step_name', p);
        // The extra step's sheet, answered in full and not yet saved: its words go with the step.
        // Words that are refused keep the sheet open and the step running.
        if (ui.extra && data.walk.ownRunning && !(await saveExtra({ quiet: true }))) { draw(); return; }
        const out = await tap('ospeli_walks_step_done');
        if (!out) return;
        const done = out.walk.steps[out.walk.steps.length - 1];
        // On a repeat walk a list step is already named, and so is a step named when it was interrupted:
        // one line says so. Anything else is named in the sheet.
        if (done.listStep) { resetSheet(); ui.sheet = 'saved'; ui.flash = null; } else if (done.named) { resetSheet(); ui.flash = flashOf(done); } else openSheet(out.walk);
        say(done.named ? `Step done. Saved as ${done.name}${done.again ? ', done again' : ''}. Waiting.` : 'Step done. Waiting. Name the step, or carry on.');
        ui.confirm = false; ui.follow = true; showUndo(); draw();
    };
    const main = h('button', { type: 'button', class: `btn walk-main${mainText.length > 18 ? ' is-long' : ''}`, 'data-test': 'walk-main', 'data-cmd': allDone ? 'ospeli_walks_finish' : step ? 'ospeli_walks_step_done' : 'ospeli_walks_step_start', ...(allDone ? { 'data-finish': '1' } : {}),
      // The button changes its meaning when it ends a step: a second tap on it under a second later is the
      // other half of a double tap and does nothing, with no message. A list row starts its step at once (#220).
      onclick: async () => {
        // "Finish walk" saves nothing by itself (it asks first), so it is never held back.
        if (!step && !allDone && sameButtonTwice(ui.mainEndedAt, nowMs())) return;
        if (allDone) { await askFinish(); return; }
        const before = data.walk.steps.length;
        if (!step) await starts(); else await doneNow();
        // The moment the step ended, as the record has it (the wait that follows began then), not when this tap's work was over.
        if (data.walk && data.walk.state !== 'step' && data.walk.steps.length > before) ui.mainEndedAt = Date.parse(data.walk.presentSince);
      } }, mainText);
    // The visit's last list step has no "did not happen" button (ospeli/ospeli#465 item 5): beside "Patient left" it read as a second way
    // to end. A last step that did not happen is said at Finish ("It did not happen. Finish").
    const lastOnList = !!(rp && rp.next) && !rp.list.some((p) => !p.afterVisit && p.n > rp.next.n);
    const third = step ? h('button', { type: 'button', class: 'btn btn-ghost walk-stop', 'data-test': 'walk-stopped', 'data-cmd': 'ospeli_walks_step_done',
        onclick: async () => { const p = pending(); if (p) await tap('ospeli_walks_step_name', p); const out = await tap('ospeli_walks_step_done', { interrupted: true }); if (!out) return; const done = out.walk.steps[out.walk.steps.length - 1]; if (done.named) { resetSheet(); ui.flash = null; } else openSheet(out.walk); say('Step marked as held up. Waiting.'); showUndo(); draw(); } }, 'Step held up')
      : resume ? h('button', { type: 'button', class: 'btn btn-ghost walk-new', 'data-test': 'walk-new-step', 'data-cmd': 'ospeli_walks_step_start', onclick: () => starts({ fresh: true }) }, 'No, new step')
      : rp && rp.next && !lastOnList ? h('button', { type: 'button', class: 'btn btn-ghost walk-skip', 'data-test': 'walk-skip', 'data-cmd': 'ospeli_walks_step_skip', 'aria-label': `Step ${rp.next.n} did not happen: ${rp.next.name}`,
        onclick: async () => { const out = await tap('ospeli_walks_step_skip'); if (out) { if (ui.sheet !== true) ui.sheet = false; say(`Marked as did not happen: ${rp.next.name}.`); showUndo(); draw(); } } }, `Step ${rp.next.n} did not happen`) : null;
    const pauseBtn = h('button', { type: 'button', class: 'btn btn-ghost walk-pause', 'data-test': 'walk-pause', 'data-cmd': 'ospeli_walks_pause', 'aria-label': 'Pause walk: I have stepped out',
      onclick: async () => { const out = await tap('ospeli_walks_pause'); if (out) { say('Paused. Nothing is counted until you are back.'); showPauseUndo(); draw(); box.querySelector('[data-test="walk-main"]')?.focus({ preventScroll: true }); } } }, 'Pause walk');
    const undo = canUndo ? undoBtn(async () => { const out = await tap('ospeli_walks_undo'); if (out) { resetSheet(); ui.flash = null; ui.canUndo = false; const msg = out.undone === 'note' ? 'Undone. The moment is taken back.' : out.undone === 'unsure' ? (out.unsureNow ? 'Undone. Time unsure marked again.' : 'Undone. Time unsure taken off.') : out.undone === 'skip' ? 'Undone. The step is back on the list.' : out.undone === 'resume' ? 'Undone. Paused again.' : out.undone === 'step-resume' ? 'Undone. The step is held up again.' : out.undone === 'step-done' ? 'Undone. The step is running again.' : out.walk.state === 'step' ? 'Undone. The step is running.' : 'Undone. Waiting again.'; say(msg); ctx.toast(msg); draw(); } }) : null;
    // Finishing keeps what was chosen in the sheet, like the main button does.
    const listed0 = !rp && !!w.list;
    const finish = async (input = {}) => { const out = await tap('ospeli_walks_finish', input); if (out) { location.hash = `#/process/${out.mapId}`; } };
    const showSheet = ui.sheet && w.steps.length;
    // "Finish walk" is beside Pause and Undo whenever a walk can be finished and that place is free, so
    // the way to end is on the screen without scrolling. Its question opens in the bar, above the buttons.
    const askFinish = async () => {
              // What is chosen in the sheet is saved first; words that are refused keep the sheet open.
              const p = pending();
              if (p && !(await savePending(p))) { draw(); return; }
              if (ui.sheet === true) resetSheet();
              // Names or roles that came from the example list: "Check the names" is the finish question (#170 point 3).
              const fl = data.walk.fromList || { names: 0, roles: 0 };
              if (!rp && fl.names + fl.roles > 0) { ui.check = true; ui.checkEdit = null; ui.flash = null; say('Check the names. Step names and job roles only.'); draw(); window.scrollTo(0, 0); box.querySelector('#wk-check-h')?.focus({ preventScroll: true }); return; }
              ui.confirm = true; draw();
              const yes = box.querySelector('[data-test="walk-finish-yes"], [data-test="walk-finish-none"]');
              yes?.focus({ preventScroll: true });
            };
    // "Finish walk" is never in the row with Pause and Undo (#201 item 2): it has its own place in the bar's top
    // row. While it cannot finish yet it is greyed and a tap says why, so it never reads as a dead button.
    const finishOff = step ? 'End the step first.' : !w.steps.length ? 'Time one step before you finish.' : '';
    const finishBtn = h('button', { type: 'button', class: `btn btn-ghost walk-finish${finishOff ? ' is-off' : ''}`, 'data-test': 'walk-finish', ...(finishOff ? { 'aria-disabled': 'true' } : {}),
      onclick: () => { if (finishOff) { say(finishOff); ctx.toast(finishOff); return null; } return askFinish(); } }, 'Finish walk');
    // When the main button is "Finish walk", or its question is open, there is no second one.
    const finishUp = !allDone && !ui.confirm ? finishBtn : null;
    // A step that is not on the list, in one tap while waiting. Named after it starts; the clock starts at the tap.
    const otherBtn = (listed0 || rp) && !step && !ui.confirm && !ui.askAgain ? h('button', { type: 'button', class: 'btn btn-ghost walk-other', 'data-test': 'walk-other', 'data-cmd': 'ospeli_walks_step_start', 'aria-label': 'Add a step that is not on the list',
      onclick: () => starts({ fresh: true, list: rp ? { offList: true } : {} }) }, '+ Step') : null;
    // "Time it again?": asked when a row already timed is tapped. Both times are kept when the answer is yes.
    const againBox = () => h('div', { class: 'walk-confirm', role: 'alertdialog', 'aria-labelledby': 'wk-again-h', 'data-test': 'walk-again-ask' },
      h('p', { id: 'wk-again-h' }, h('b', {}, `Time “${ui.askAgain.name}” again?`), ' It is already timed. Both times are kept.'),
      h('div', { class: 'form-actions' },
        h('button', { type: 'button', class: 'btn', 'data-test': 'walk-again-no', onclick: () => { ui.askAgain = null; draw(); } }, 'No, keep one time'),
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'walk-again-yes', 'data-cmd': 'ospeli_walks_step_start', onclick: () => { const n = ui.askAgain.n; ui.askAgain = null; return starts({ fresh: true, list: rp ? { listStep: n } : { listStep: n, picked: true } }); } }, 'Yes, time again')));
    if (step) ui.askAgain = null;
    const confirmBox = () => h('div', { class: 'walk-confirm', role: 'alertdialog', 'aria-labelledby': 'wk-fin-h', 'data-test': 'walk-confirm' },
            // A repeat walk with list steps left: not seen is not the same as did not happen, so the person says which.
            ...(rp && rp.left.length ? [
              h('p', { id: 'wk-fin-h', 'data-test': 'walk-left' }, h('b', {}, `${rp.left.length} ${rp.left.length === 1 ? 'step on the list was' : 'steps on the list were'} not timed: `), rp.left.map((p) => p.name).join('; '), '.'),
              h('div', { class: 'form-actions' },
                h('button', { type: 'button', class: 'btn', 'data-test': 'walk-finish-none', 'data-cmd': 'ospeli_walks_finish', onclick: () => finish({ leftover: 'did-not-happen' }) }, rp.left.length === 1 ? 'It did not happen. Finish' : 'They did not happen. Finish'),
                h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'walk-finish-early', 'data-cmd': 'ospeli_walks_finish', onclick: () => finish({ leftover: 'not-seen' }) }, 'I stopped early. Finish'),
                h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { ui.confirm = false; draw(); } }, 'Keep walking')),
              h('p', { class: 'meta' }, 'A walk that stopped early is shown on the map and left out of the totals.'),
            ] : [
              h('p', { id: 'wk-fin-h' }, h('b', {}, rp ? `Finish and add walk ${rp.walkNo} to the map?` : 'Finish and see the map?')),
              rp ? null : h('p', { class: 'meta' }, 'You can still change a name, a role or a time on the map.'),
              h('div', { class: 'form-actions' },
                h('button', { type: 'button', class: 'btn', 'data-test': 'walk-finish-yes', 'data-cmd': 'ospeli_walks_finish', onclick: () => finish() }, 'Yes, finish'),
                h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { ui.confirm = false; draw(); } }, 'Keep walking')),
            ]));
    if (ui.check && !rp && !step) { box.replaceChildren(checkNames(w, { finish })); return; }
    ui.check = false;
    const listed = !rp && !!w.list;
    // The extra step's sheet, while the person's own step runs (#219 point 3).
    const extraOpen = !!(ui.extra && step && w.ownRunning);
    // The wait under way, where "Mark a moment" is offered (#219), and so its reason row (#463). Closed once a step starts.
    const openWait = !step && w.state === 'waiting' && w.steps.length > 0 && !w.ready && !allDone && !resume;
    if (!openWait) { ui.openAsk = false; ui.openChange = false; }
    // Chips show for a first reason, or while a person changes the one given (it is kept until another is picked).
    // A repeat walk's saved line is one line, as a first walk's flash is, not a sheet: "Mark a moment" is offered
    // beside it and its reasons open there (#219, #467 follow-on). "Change" still opens a sheet.
    const sheetUp = showSheet && !(rp && ui.sheet === 'saved' && last?.listStep);
    const openChips = openWait && ui.openAsk && (!w.waitReason || ui.openChange) && !w.askReason && !ui.confirm && !sheetUp;
    // Below this height the reasons need the saved line's room (360 by 740 and smaller): those "Mark a moment" opens,
    // and those asked after a long wait or "Step held up" (#467 item 1).
    const OPEN_CHIPS_TALL = 800;
    const fromList = !!ui.flash && !!ui.flash.name && (ui.flash.nameFrom === 'list' || ui.flash.roleFrom === 'list');
    box.replaceChildren(h('section', { class: `walk ${step ? 'is-step' : 'is-waiting'}${w.ready ? ' is-ready' : ''}${rp ? ' is-repeat' : ''}${listed ? ' has-list' : ''}${listed && ui.flash ? ' has-flash' : ''}${showSheet || ui.confirm ? ' has-sheet' : ''}`, 'data-test': 'walk', 'data-state': w.state, 'aria-labelledby': 'wk-h' },
      top(sub),
      rp ? nextLine(w) : null,
      // The step list is the page (the tap-through sheet); what the two states mean comes under it.
      listed || rp ? listBox(w, { starts, done: doneNow }) : null,
      w.clockMoved ? h('p', { class: 'walk-clock', role: 'alert', 'data-test': 'walk-clock' }, h('b', {}, 'The phone\'s clock changed during this walk.'), ' Its times may be wrong. You can finish it, but walk it again to get times you can use.') : null,
      // One honest line when the phone has not agreed to keep the app's data, until the first step is saved.
      ui.kept === false && !w.steps.length ? h('p', { class: 'walk-keep', 'data-test': 'walk-keep' }, 'This phone may clear saved walks. Finish, then print or save the map today.') : null,
      // A repeat walk has the list step on screen; the person has walked before, so the definition gives way to it.
      rp || allDone ? null : h('p', { class: 'walk-def', 'data-test': 'walk-def' }, step
        ? walkStateLine('step', data.thing)
        : walkStateLine('waiting', data.thing)),
      step ? h('p', { class: 'meta walk-foot walk-which', 'data-test': 'walk-which' }, 'Step held up: the work stopped. Pause walk: you stepped out.') : null,
      h('div', { class: 'walk-end' },
        !w.steps.length || step ? h('p', { class: 'meta' }, step ? 'Mark the step done before you finish.' : 'Time one step before you finish.') : null),
      h('p', { class: 'meta walk-foot' }, 'Time the steps, not the people. People decide; Ospeli suggests.'),
      // What the walk follows can be said or changed at any time (a repeat walk carries its map's title).
      rp ? null : ui.rename
        ? h('form', { class: 'walk-rename', 'data-test': 'walk-rename-form', onsubmit: async (e) => {
          e.preventDefault();
          const title = box.querySelector('#wk-rename').value.trim();
          if (!title) { ui.rename = false; draw(); return; }
          const out = await tap('ospeli_walks_rename', { title });
          if (out) { ui.rename = false; ui.question = null; ui.renameText = undefined; say(`Walk named ${title}.`); }
          draw(); // a refused name shows its question here, under the field (#177 item 7)
          // On a phone the walk's bar is pinned to the foot of the screen: lift the question and both
          // answers clear above it (Adoption lead, 25 Nov: they were under the bar at 360 px).
          if (!out) liftAboveBar(box.querySelector('[data-test="walk-rename-form"] [data-test="name-question"]'));
        } },
          h('label', { for: 'wk-rename' }, 'What are you following?'),
          h('input', { id: 'wk-rename', maxlength: '80', autocomplete: 'off', value: ui.renameText ?? (/^Walk \d+$/.test(w.title) ? '' : w.title), placeholder: `For example, ${(data.titles || [])[0] || 'Clinic visit'}`, oninput: (e) => { ui.renameText = e.target.value; } }),
          ui.question && !ui.sheet ? h('div', { class: 'name-question', role: 'alert', 'data-test': 'name-question' },
            h('p', {}, h('b', {}, `Is “${ui.question.looks}” a person's name?`)),
            h('p', {}, 'Name the place or service instead, for example Outpatient CT.'),
            h('div', { class: 'form-actions' },
              h('button', { type: 'button', class: 'btn', onclick: () => { ui.question = null; draw(); box.querySelector('#wk-rename')?.focus(); } }, 'Change it'),
              h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'name-keep', onclick: async () => {
                const title = box.querySelector('#wk-rename').value.trim(); ui.question = null;
                const out = await tap('ospeli_walks_rename', { title, notAName: true });
                if (out) { ui.rename = false; ui.renameText = undefined; say(`Walk named ${title}.`); }
                draw();
              } }, 'Not a name. Save it'))) : null,
          h('div', { class: 'form-actions' },
            // While the question shows, its two answers are the ways forward: no second "save" beside them.
            ui.question && !ui.sheet ? null : h('button', { type: 'submit', class: 'btn', 'data-cmd': 'ospeli_walks_rename', 'data-test': 'walk-rename-save' }, 'Save name'),
            h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { ui.rename = false; ui.question = null; ui.renameText = undefined; draw(); } }, 'Cancel')))
        : h('p', { class: 'meta walk-foot' }, h('button', { type: 'button', class: 'linkish', 'data-test': 'walk-rename', onclick: () => { ui.rename = true; draw(); box.querySelector('#wk-rename')?.focus(); } }, 'Rename this walk')),
      h('p', { class: 'meta walk-foot' }, h('button', { type: 'button', class: 'linkish', 'data-test': 'walk-delete', 'data-cmd': 'ospeli_walks_discard',
        onclick: async () => { if (!window.confirm('Delete this walk? Its times are not kept.')) return; const out = await tap('ospeli_walks_discard'); if (out) { ctx.toast('Walk deleted.'); location.hash = '#/process'; } } }, 'Delete this walk')),
      // Pinned to the bottom of the screen: the naming sheet (or the line that says what was saved),
      // then Pause, Undo and the one other choice, then the main button. It never scrolls away.
      h('div', { class: 'walk-bar', 'data-test': 'walk-bar' },
        // The extra step's sheet fills a short screen (#246 point 4): the top row gives it its room until the sheet
        // closes ("Name it later" or "Save step", one tap). A step is running, so Finish was off anyway.
        // Every reason row sits in two columns, so the top row (and Finish walk) stays, on a short phone too (#467 item 1).
        extraOpen && window.innerHeight <= 720 ? null : navRow(otherBtn, finishUp),
        ui.askAgain ? againBox() : ui.confirm ? confirmBox() : extraOpen ? extraSheet() : showSheet && !(!sheetUp && openChips && window.innerHeight <= OPEN_CHIPS_TALL) ? (ui.sheet === true || !rp || !last.listStep ? sheet(w) : savedLine(w))
          // On a short phone the reasons take the saved line's place until answered or left (#463, #467 item 1).
          : ui.flash && !((openChips || w.askReason) && window.innerHeight <= OPEN_CHIPS_TALL) ? h('p', { class: `walk-saved walk-flash${fromList ? ' is-short' : ''}`, 'data-test': 'walk-flash' },
            // A list step: one short line (Adoption lead, 27 Nov), which says at the moment of saving what
            // was the list's and not the person's (#170). Any other step keeps the full line.
            fromList ? h('span', {}, h('b', {}, ui.flash.name), ' saved', h('span', { class: 'walk-from', 'data-test': 'walk-from' }, ui.flash.nameFrom === 'list' ? ' · from the list' : ' · role from the list'),
              ui.flash.again ? h('b', { class: 'walk-again-mark', 'data-test': 'walk-again-mark' }, ' · done again') : null)
            : h('span', {}, ui.flash.n === '+' ? 'Step not on the list (+) saved as ' : `Step ${ui.flash.n} saved as `, h('b', {}, ui.flash.name || 'no name yet'), ui.flash.role && !sameWords(ui.flash.role, ui.flash.name) ? ` · ${ui.flash.role}` : '',
              ui.flash.again ? h('b', { class: 'walk-again-mark', 'data-test': 'walk-again-mark' }, ' · done again') : null),
            // A second tap on a timed step may be a slip, or an ordinary second time: one tap takes the mark away.
            ui.flash.again ? h('button', { type: 'button', class: 'btn btn-ghost walk-change', 'data-test': 'walk-not-again', 'data-cmd': 'ospeli_walks_step_name',
              onclick: async () => { const out = await tap('ospeli_walks_step_name', { again: false }); if (out) { ui.flash = { ...ui.flash, again: false }; say('Not marked as done again.'); } draw(); } }, 'Not again') : null,
            h('button', { type: 'button', class: 'btn btn-ghost walk-change', 'data-test': 'walk-flash-change',
              onclick: () => { const f = ui.flash; resetSheet(); ui.sheet = true; ui.name = f.name || ''; ui.role = f.role || ''; ui.picked = { name: true, role: true }; ui.from = { name: f.nameFrom || null, role: f.roleFrom || null }; ui.typed = !!f.name && !data.stepChips.includes(f.name); ui.roleOnly = !!f.name && !f.role; ui.flash = null; draw(); } }, !ui.flash.name ? 'Name it' : !ui.flash.role ? 'Add role' : 'Change')) : null,
        // Never beside the naming sheet, the extra step's sheet or the finish question: those come first, and the
        // reasons for the wait are asked once the sheet closes (ospeli/ospeli#292: two panels squeezed the sheet).
        !ui.confirm && !sheetUp && !extraOpen ? (w.askReason ? reasonRow(w) : openWait && w.waitReason && !ui.openChange ? openReasonLine(w) : openWait && ui.openAsk ? reasonRow(w, 'open') : reasonLine(w)) : null,
        // What the hands-on time of the step that just ended was for (#331): one tap, never asked for, never guessed.
        // Where the list is the page it is asked in the list, under that step's row, so the bar keeps its height.
        !listed && !rp && !ui.confirm && !showSheet && !extraOpen && !ui.askAgain ? handsOnRow(w, { thing: data.thing, tap, say, draw }) : null,
        // While something waits (#219): one tap beside the clock notes that something happened in this wait (a call,
        // a query). A time only, no words; the wait is not ended or split. Offered once a step is saved: before
        // that the screen keeps to its few words, and what waits is mostly the observer.
        now(step ? 'Hands-on' : 'Waiting', w, allDone, !step && !ui.confirm && !sheetUp && !w.askReason && w.steps.length > 0 && !w.ready && !allDone && !resume
          ? h('button', { type: 'button', class: 'btn btn-ghost walk-note-btn', 'data-test': 'walk-wait-note', 'data-cmd': 'ospeli_walks_wait_note',
            'aria-label': `Mark a moment: something happened during this wait, for example a call or a query. The wait carries on.${w.waitNotes ? ` ${w.waitNotes} ${w.waitNotes === 1 ? 'moment' : 'moments'} marked so far.` : ''}`,
            onclick: async () => { const out = await tap('ospeli_walks_wait_note'); if (out) { ui.openAsk = true; say('Moment marked. The wait carries on.'); showUndo(); draw(); } } },
          'Mark a moment') : null, w.waitNotes),
        resume ? h('p', { class: 'walk-resume', 'data-test': 'walk-resume' }, `${last.named ? `“${last.name}”` : `Step ${last.n}`} was held up. Same step again?`) : null,
        allDone && !ui.confirm ? h('p', { class: 'walk-resume', 'data-test': 'walk-all-done' }, `${last?.moment && (!data.thing || data.thing === 'patient') ? 'The patient has left.' : 'That was the last step.'}${rp ? '' : ' '}${rp ? '' : (w.fromList?.names || w.fromList?.roles) ? 'Finish, then check the names.' : 'Finish to see the map.'}`) : null,
        // A first walk can end with an example step left out (#258): one line names it, so Finish is not
        // a surprise, and its row on the list still times it.
        allDone && !ui.confirm && !rp && w.list ? ((left) => (left.length ? h('p', { class: 'walk-def', 'data-test': 'walk-not-tapped' },
          `${left.map((p) => `“${p.name}”`).join(', ')} ${left.length === 1 ? 'was' : 'were'} not tapped, so ${left.length === 1 ? 'it is' : 'they are'} not on the map. If ${left.length === 1 ? 'it' : 'one'} happened, tap it on the list.`) : null))(w.list.filter((p) => p.state === 'later' && !p.afterVisit)) : null,
        side(pauseBtn, undo, third),
        main)));
  }

  await load();
  // A step that ended with no name yet (a reload in the middle): offer the sheet again.
  const w0 = data.walk;
  if (w0 && w0.steps.length && !w0.steps[w0.steps.length - 1].named && w0.state === 'waiting') openSheet(w0);
  // Finish was tapped before a reload: the same question comes back, the clock standing at that tap,
  // unless the walk moved on since (a tap from the ribbon or another tab).
  const fin = keptFinish.get();
  if (fin && w0?.status === 'walking' && fin.walk === w0.id && w0.state === 'waiting' && w0.steps.length && !(Date.parse(w0.presentSince || w0.since) > fin.at)) {
    if (ui.sheet === true) resetSheet();
    ui.finishAt = fin.at; if (fin.kind === 'check' && !w0.repeat) ui.check = true; else ui.confirm = true;
  } else if (fin) keptFinish.set(null);
  // Words typed or chosen in a naming sheet before a reload go back into the same sheet, marked as not saved,
  // as long as the walk is at the same step. Never beside the finish question.
  const dr = keptDraft.get();
  if (dr && w0?.status === 'walking' && dr.walk === w0.id && dr.n === w0.steps.length && !ui.confirm && !ui.check) {
    if (dr.kind === 'extra' && w0.state === 'step' && w0.ownRunning && !w0.ownRunning.named && (dr.at || null) === (w0.ownRunning.startedAt || w0.since || null)) {
      resetSheet(); ui.extra = true; ui.xname = dr.xname || ''; ui.xrole = dr.xrole || ''; ui.msg = !!dr.msg; ui.restored = true;
    } else if (dr.kind === 'sheet' && w0.steps.length) {
      resetSheet(); ui.sheet = true; ui.name = dr.name || ''; ui.role = dr.role || '';
      ui.picked = { name: !!dr.picked?.name, role: !!dr.picked?.role }; ui.from = { name: dr.from?.name || null, role: dr.from?.role || null };
      ui.typed = !!dr.tname; ui.msg = !!dr.msg; ui.next = !!dr.next; ui.again = dr.again ?? null; ui.roleOnly = !!dr.roleOnly;
      ui.more = !!dr.more || !!dr.tname || !!dr.trole || ui.msg || ui.next || ui.again != null; ui.restored = true;
    }
    if (ui.restored) say(KEPT_WORDS);
  } else if (dr && !(w0?.status === 'walking' && dr.walk === w0.id && (ui.confirm || ui.check))) keptDraft.set(null);
  // Coming back to the walk (from another page, or after a reload): the last tap can still be taken
  // back for a minute, or until the next tap (#181 point 3).
  if (w0?.status === 'walking' && w0.state !== 'paused') showUndo();
  draw();
  timer = setInterval(tick, 500);
  return () => {
    stopped = true; clearInterval(timer); status.remove();
    delete root.dataset.walkFull; box.style.removeProperty('--walk-bar'); root.style.scrollPaddingBottom = '';
    document.removeEventListener('visibilitychange', onVisible);
    box.removeEventListener('input', onDraftEvent); box.removeEventListener('change', onDraftEvent);
    try { lock?.release?.(); } catch { /* nothing to release */ }
  };
}
