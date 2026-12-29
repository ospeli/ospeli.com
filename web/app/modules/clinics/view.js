// Outpatient clinics: the screens. Every read and write goes through ctx.run, the same commands an
// agent would use, so the page works the same on a site's own server.
//   #/clinics/queue       Clinic queue (clinic receptionist, clinic nurse; phone first)
//   #/clinics/referrals   Waiting list (booking clerk; outpatient manager): referrals by wait, book in two taps
//   #/clinics/summary     Clinic day (outpatient manager): each clinic's day, Move or Cancel, measures, guide
//   #/clinics/templates   Templates, read-only (changing them is under Coming later)
// Booking, moving, cancelling, steps, sessions and codes are the shared ospeli_slots_* and
// ospeli_codes_* commands. Measures clinics and waits, never a clinician. A patient is a code.
import { h, setKids, fmtWait, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName, CommandError } from '../../core/command-registry.js';
import { proposalsCard } from '../proposals.js';
import { TITLES, screensFor, shownOn } from './screens.js';
import { SERVICES, serviceWordsOf } from './commands.js';
import { visitWordsBlock, WAIT_TO_BE_SEEN } from '../../core/visit-words.js';
import { clockCrossedWords } from '../../core/clock-jump.js';
import { measureWords, allSitesName, LATE_STARTS_OFF, LATE_TAP_WORDS, underMinuteWords, arrivedEarlierWords, offlineWords } from '../../core/clinic-measures.js';
import { scopeFor, twoClosesWords } from '../../core/clinic-pool.js';
import { BOOKED_IN_ERROR } from '../../core/slots.js';
import { monthChoices, defaultMonth } from '../../core/month-report-actions.js';
import { SITE_LIST_WORDS, CODE_RECORD_ROLES } from '../../core/codes.js';
import { siteHHMM, siteClock } from '../../core/site-clock.js';
import { isQueued, phoneOnItsOwn } from '../../core/site.js';
import { readReminder, readBackupAge } from '../../core/backup-age.js';
import { saveBackupFile, download } from '../../core/backup-save.js';
import { PRACTICE_REFUSED, couldNotSave } from '../../core/core.js';
import { minWords, roundPercent } from '../../core/durations.js';
import { stillOpen, stillOpenLine, ASK_DESK_ROW } from './still-open.js';
import { SINCE_ARRIVING } from '../../core/clinic-measures.js';
import { CODE_KIND, nextFreeSlots, sessionsFromRead, slotWords, shortDate, addDays, firstAppointmentList, rowsFromList, waitedWords, LATE_MINUTES, CHECK_IN_WORDS, slipOf, slipText } from './logic.js';

const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const askClean = (role) => can(role, 'ospeli_tasks_request');
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const UNDONE_STEP = { arrived: 'Arrived', called: 'Called in', 'no-show': 'Missed appointment', left: 'Left before being seen', 'seen-no-times': 'Seen, no times' };
// #365: the wait to be seen by the one rounding rule (core/durations.js), from the Arrived tap.
const waitWords = (p) => (p.waitSec != null ? minWords(p.waitSec) : fmtWait(p.waitMinutes ?? 0));
const UNDO_WORDS = { arrived: (l) => `${l} back to not arrived yet`, called: (l) => `${l} back to waiting`, 'no-show': (l) => `${l} back to not arrived yet: tap Arrived when they are here`,
  left: (l) => `${l}: close undone`, 'seen-no-times': (l) => `${l}: close undone` }; // #144
const keepPx = (el, px) => { if (px) el.style.minHeight = `${px}px`; return el; };
// Who taps Call in on the queue (#393): the clinic nurse and the clinic receptionist. A role list, never a person.
const CALL_IN_ROLES = ['clinic-nurse', 'clinic-receptionist'];
const IDENTITY_WORDS = 'Check identity your site\'s own way.'; // #151: a patient number is not an identity check
const EPISODES_WORDS = 'Episodes, not people: one person can count more than once.'; // #151: a new referral is a new number
const LOCK_MS = 3e3; // after "Call in" ("Arrived" for a role that also calls in), the row's next button cannot be tapped this long
const LONG_WAIT_DAYS = 21; // a long wait on the list is marked (example setting, not a standard)
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
// With no connection a linked phone keeps each tap in its outbox and sends it later (#362), so the
// buttons stay; this only decides whether the note says so. In practice mode a tap runs on this
// device only and is never sent (ospeli/ospeli#343), so there is nothing to say.
// A walk-in added here now has no slot (#402): it is never given a booked time.
const bookedWords = (p) => (p.slotTime ? `booked ${p.slotTime}` : 'walk-in');
const offline = () => document.documentElement.dataset.site === 'offline' && document.documentElement.dataset.practice !== 'on';
const fmtKpi = (k) => (k.value == null ? (k.tooFew ? 'Too few to show' : 'None yet') : k.unit === '%' ? `${roundPercent(k.value * 100)}%` : k.unit === 'days' ? `${Math.round(k.value)} days` : `${Math.round(k.value)} min`);

// Panels a person opened stay open when the page is drawn again (after a save here or on another device).
const openPanels = new Set();
const detailsBox = (label, test, key, ...kids) => h('details', { class: 'cl-more', 'data-test': test, open: openPanels.has(key),
  ontoggle: (e) => { if (e.currentTarget.open) openPanels.add(key); else openPanels.delete(key); } }, h('summary', {}, label), ...kids);

// #151 point 4: the patient's slip printed alone. A copy goes at the end of the page for the print and
// comes away after (as the Data page's recovery sheet does); nothing is kept.
function printSlip(card) {
  const done = () => { document.documentElement.classList.remove('print-slip'); document.querySelectorAll('.print-sheet-root.print-slip-root').forEach((x) => x.remove()); };
  done();
  const root = h('div', { class: 'print-sheet-root print-slip-root' });
  root.append(card.cloneNode(true));
  document.body.append(root);
  document.documentElement.classList.add('print-slip');
  for (const ev of ['afterprint', 'hashchange', 'pagehide']) window.addEventListener(ev, done, { once: true });
  window.print();
}
async function copySlip(ctx, s) {
  const t = slipText(s);
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(t);
    else {
      const ta = h('textarea', { class: 'copy-buffer', readonly: true, 'aria-hidden': 'true' }); ta.value = t; document.body.append(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove(); if (!ok) throw new Error('no copy');
    }
    ctx.toast(`Slip for ${s.label} copied: number, clinic and time only.`);
  } catch { ctx.toast('Could not copy here. Use Print, or write the number down for the patient.'); }
}

// #379: "Report a spill" opens the form with the waiting area of the clinic shown picked, so a spill
// is three taps: Report a spill, Spill, Ask Cleaning. Set once the queue knows which clinic it shows.
let spillLink = null;
async function setSpillPlace(ctx, data) {
  const link = spillLink;
  if (!link) return;
  const room = data?.clinics?.find((x) => x.sessionId === data.sessionId)?.placeId;
  const ents = room ? await ctx.core.listEntities().catch(() => []) : [];
  const parent = ents.find((e) => e.id === room)?.parentId;
  const wait = parent ? ents.find((e) => e.type === 'department' && e.kind === 'waiting-area' && e.parentId === parent) : null;
  link.setAttribute('href', wait ? `#/support/ask/${wait.id}` : '#/support/ask');
}

export async function render(el, ctx) {
  await moduleStyle('clinics');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Outpatient clinics'), h('h1', {}, TITLES[screen])));
  const tabs = h('nav', { class: 'cl-tabs', 'aria-label': 'Outpatient clinics' },
    screens.map((s) => h('a', { href: `#/clinics/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s])),
    // A spill in the waiting area is seen from the queue: one tap to the cleaning team's Ask for
    // help, where Spill starts as urgent (ospeli/ospeli#379, P17). Only for a role that may ask.
    spillLink = screen === 'queue' && askClean(ctx.role) ? h('a', { class: 'cl-ask-clean', href: '#/support/ask', 'data-test': 'ask-clean' }, 'Report a spill') : null);
  const view = { queue: queueScreen, referrals: referralsScreen, summary: summaryScreen, templates: templatesScreen }[screen](ctx);
  // The shell moves the page's children into <main>, so the module's class goes on its own wrapper.
  const root = h('div', { class: 'mod-clinics cl', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, view.el);
  el.append(root);
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  // A device that loses or gets back its connection redraws (the queue's taps need one).
  // Read again too: a tap kept meanwhile from a page since left (its answer never came) is shown on its row.
  const watch = new MutationObserver(() => { view.draw?.(); view.load(); });
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-site'] });
  const tick = setInterval(() => view.load(), 60e3); // keep the waits fresh
  return () => { off(); clearInterval(tick); watch.disconnect(); view.stop?.(); };
}

// One command for a person, safely: a second tap while the first runs does nothing.
function runner(ctx, reload) {
  let busy = false;
  return async function act(cmd, input, words, { onDone = null, onError = null } = {}) {
    if (busy) return null;
    busy = true;
    try {
      const out = await ctx.run(cmd, input);
      if (words) ctx.toast(words);
      if (onDone) onDone(out);
      return out;
    } catch (err) {
      // Kept on this phone to send when the signal is back (#362): said as kept, not as a failure.
      if (isQueued(err)) { ctx.toast(`${words ? `${words}. ` : ''}Kept on this phone, waiting to send.`); return null; }
      if (onError && onError(err)) return null;
      ctx.toast(`Not saved. ${err instanceof CommandError ? err.message : couldNotSave(err)}`); // never another error's own words (night list 3 item 1)
      return null;
    } finally {
      busy = false;
      await reload();
    }
  };
}
// What a change waiting in the outbox is called on its row (#362).
const QUEUED_WORDS = {
  ospeli_slots_step: (i) => ({ arrived: 'Arrived', called: 'Called in', finished: 'Finished', 'no-show': 'Missed appointment', 'seen-no-times': 'Seen' })[i.step] || 'Step',
  ospeli_slots_cancel: () => 'Left before being seen',
  ospeli_slots_step_correct: (i) => `Undo ${({ arrived: 'Arrived', called: 'Call in', 'no-show': 'missed appointment', left: 'Left before being seen', 'seen-no-times': 'Seen, no times' })[i.undo] || i.undo}`,
  ospeli_clinics_check_in: (i) => (i.undo ? 'Check-in undone' : 'Checked in'),
  ospeli_slots_arrived_earlier: (i) => `Arrived ${i.minutes} min before the tap`,
};
// #370: a tap waiting to send shows the site's clock, as every other time on the queue does.
const tapClock = (iso) => siteHHMM(iso);
// The changes waiting to send, by appointment: the newest one for each.
async function queuedByAppointment(ctx) {
  const out = new Map();
  if (!ctx.site?.queued) return out;
  for (const c of await ctx.site.queued().catch(() => [])) if (QUEUED_WORDS[c.name] && c.input?.appointmentId) out.set(c.input.appointmentId, c);
  return out;
}
// The patients added here now that wait to send (#419), oldest first: { input: { sessionId, slotTime? }, at }.
async function queuedAdds(ctx) {
  if (!ctx.site?.queued) return [];
  return (await ctx.site.queued().catch(() => [])).filter((c) => c.name === 'ospeli_clinics_add_here');
}
const offlineNote = (text) => (offline() ? h('p', { class: 'card notice cl-offline', role: 'status', 'data-test': 'offline' }, text) : null);
// Issue #194: a step proposal names the patient as the desk sees them (label, booked time, clinic),
// looked up at display time from today's clinics; nothing new is stored. Unknown: the id, as before.
const apptWords = new Map(); // appointmentId -> 'Patient P12, booked 09:10, General medicine clinic'
async function lookUpAppointments(ctx, ids) {
  const found = new Map();
  try {
    const { clinics } = await ctx.run('ospeli_clinics_queue', { limit: 1 });
    for (const c of clinics) {
      if (found.size === ids.size) break;
      const { appointments } = await ctx.run('ospeli_slots_appointments', { sessionId: c.sessionId, limit: 500 });
      for (const a of appointments) {
        if (!ids.has(a.id)) continue;
        const when = a.slotTime ? `, booked ${a.slotTime}` : '';
        found.set(a.id, `Patient ${String(a.code).replace(/^pc-0*/, 'P')}${when}, ${c.serviceWord}`);
      }
    }
  } catch { /* the card falls back to the id */ }
  return found;
}
function proposals(ctx, screen) {
  const steps = new Set();
  const card = proposalsCard(ctx, { describe: (p) => describeProposal(p, apptWords),
    match: (p) => { const on = shownOn(p).includes(screen); if (on && p.command === 'ospeli_slots_step' && p.input?.appointmentId) steps.add(p.input.appointmentId); return on; } });
  const load = async () => {
    steps.clear();
    await card.load();
    if (!steps.size) return;
    const fresh = await lookUpAppointments(ctx, new Set(steps));
    const changed = [...fresh].some(([id, w]) => apptWords.get(id) !== w);
    for (const [id, w] of fresh) apptWords.set(id, w);
    if (changed) await card.load();
  };
  return { el: card.el, load };
}

// ---------------------------------------------------------------- Clinic queue (phone)
// A phone on its own (ospeli/ospeli#438, option B): the site's own set-up (the P23 marker) and no
// link to a site server, the test the monthly report uses. A patient is only on the phone that added
// them, so the front desk taps Arrived and Call in on its own phone (#393).
const onItsOwn = (ctx) => phoneOnItsOwn(ctx); // core/site.js
const ALONE_WORDS = 'Phones on their own: the front desk taps Arrived and Call in on its phone. This phone shows only its own taps.';

// #461: the clinic last picked on this phone (its site and service, never a patient), so a second
// site's desk opens on its own site's clinic, not the first site's empty queue. Per phone, in this
// browser only; a phone that never picked opens on the clinic running now, as before.
const PICK_KEY = 'ospeli-clinic-pick';
const keptPick = { get() { try { const v = JSON.parse(localStorage.getItem(PICK_KEY) || 'null'); return v && typeof v.placeId === 'string' ? v : null; } catch { return null; } },
  set(x) { try { if (x?.placeId) localStorage.setItem(PICK_KEY, JSON.stringify({ placeId: x.placeId, service: x.service || null })); } catch { /* blocked: opens on the clinic running now, as before */ } } };
// Today's clinic at the kept site (the same service first, then one running now), or null to keep the default.
function keptClinic(data, pick) {
  if (!pick || !data?.clinics?.length) return null;
  const today = data.clinics.filter((x) => x.date === data.date && x.placeId === pick.placeId && x.state !== 'cancelled');
  if (!today.length) return null;
  const shown = data.clinics.find((x) => x.sessionId === data.sessionId);
  if (shown && shown.placeId === pick.placeId && (!pick.service || shown.service === pick.service || !today.some((x) => x.service === pick.service))) return null;
  const order = (x) => (x.service === pick.service ? 0 : 2) + (x.runningNow ? 0 : 1);
  return [...today].sort((a, b) => order(a) - order(b))[0];
}

// The front desk's day is over (Lane B, 17 Dec 2026): every clinic of today is finished, cancelled or
// past its end time on the site's clock. Then the desk's queue offers "Save today's backup", as the
// planner's Clinic day does at clinic close: the desk phone holds the day's taps.
// On the same clock as the clinic's end time (ospeli_clinics_queue: the site's offset, or 0 with none).
const siteNowHHMM = (iso) => new Date(Date.parse(iso) + (siteClock() ?? 0) * 60e3).toISOString().slice(11, 16);
function deskDayOver(q) {
  const open = (q?.clinics || []).filter((x) => x.state !== 'cancelled');
  if (!open.length) return false;
  const now = siteNowHHMM(q.asOf);
  return open.every((x) => x.state === 'held' || (!!x.end && now >= x.end));
}

function queueScreen(ctx) {
  const box = h('div', { class: 'cl-queue' });
  const ui = { sessionId: null, find: '', lockUntil: new Map(), active: new Set(), keepHeight: new Map(), stay: new Set(), undone: new Set(), queued: new Map(), adds: [] }; // active: rows shown open during this visit stay in place
  // A row a person acted on keeps its place and its height for this visit, so a second tap never lands
  // on another patient's button that slid up under the finger.
  const hold = (e, p) => { ui.stay.add(p.appointmentId); ui.keepHeight.set(p.appointmentId, Math.round(e.currentTarget.closest('li')?.getBoundingClientRect().height || 0)); };
  // #435: a keyboard user keeps their place. A row's button is turned off while its step saves and the
  // row is drawn again after it, so focus fell to the page and the next Tab started at the top. After a
  // redraw, focus goes back to the same control on the same patient's row (or to the row itself while
  // that control waits). Only after a key: a tap or click moves no focus and shows no ring.
  box.addEventListener('keydown', () => { ui.keyed = true; }, true);
  box.addEventListener('pointerdown', () => { ui.keyed = false; }, true);
  box.addEventListener('focusin', (e) => {
    const row = e.target.closest?.('.cl-row');
    ui.focus = row ? { code: row.dataset.code, test: e.target.dataset?.test || null } : null;
  });
  const refocus = () => {
    const at = document.activeElement;
    if (!ui.keyed || !ui.focus || (at && at !== document.body && at.isConnected)) return;
    const row = box.querySelector(`.cl-row[data-code="${CSS.escape(ui.focus.code)}"]`);
    if (!row) return;
    const same = ui.focus.test ? row.querySelector(`[data-test="${CSS.escape(ui.focus.test)}"]:not([disabled])`) : null;
    if (!same) row.tabIndex = -1;
    (same || row).focus({ preventScroll: true });
  };
  let data = null;
  let timer = null;
  const props = proposals(ctx, 'queue');
  const saver = backupSaver(ctx, () => load());
  const load = async () => {
    try {
      // #454: past clinic days with visits still open, at the top of the queue for the desk and the manager
      // (read once per visit to the queue, not on every tap). Read before the queue, not after it: it is
      // 28 days of reads, and a tap saved meanwhile must not be drawn from a queue read before it.
      if (ui.still === undefined) ui.still = await stillOpen(ctx, { past: true }).catch(() => null);
      data = await ctx.run('ospeli_clinics_queue', { ...(ui.sessionId ? { sessionId: ui.sessionId } : {}), ...(ui.find ? { find: ui.find } : {}), limit: 300 });
      // #461: no clinic chosen in this visit: open on the site this phone last picked, when it has a clinic today.
      const kept = !ui.sessionId && !ui.find ? keptClinic(data, keptPick.get()) : null;
      if (kept) { ui.sessionId = kept.sessionId; data = await ctx.run('ospeli_clinics_queue', { sessionId: kept.sessionId, limit: 300 }); }
      ui.queued = await queuedByAppointment(ctx);
      ui.adds = await queuedAdds(ctx);
      if (ui.alone === undefined) ui.alone = await onItsOwn(ctx).catch(() => false);
      ui.backup = desk && data.clinic?.date === data.date && deskDayOver(data) ? await readDayBackup(ctx) : null;
      await setSpillPlace(ctx, data);
    } catch (err) {
      // A clinic picked earlier that is no longer listed (another day, a reset): back to the one running now.
      if (ui.sessionId && err.code === 'not-found') { ui.sessionId = null; return load(); }
      throw err;
    }
    draw();
    await props.load();
  };
  const act = runner(ctx, load);
  const mayStep = can(ctx.role, 'ospeli_slots_step');
  const nurse = ctx.role === 'clinic-nurse';
  const desk = mayStep && !nurse; // the desk marks arrivals and missed appointments; the nurse calls in and finishes (the desk may call in too, below)
  // #393 (founder decision, 6 Dec 2026): the front desk calls in too, so the wait to be seen is
  // measured when no nurse has a phone. Call in and its undo only: Finished stays with the nurse.
  const mayCall = mayStep && CALL_IN_ROLES.includes(ctx.role);
  const mayCorrect = can(ctx.role, 'ospeli_slots_step_correct');
  const mayCheck = can(ctx.role, 'ospeli_clinics_check_in');
  // #339: the long-wait prompt. A patient waiting past the site's limit shows "Check in with them"
  // (mango, not an alarm); the tap records the role and the wait, never a name. Undo keeps both in the log.
  function checkIn(p) {
    if (!mayCheck || p.state !== 'arrived' || !p.checkIn) return null;
    const c = p.checkIn;
    const send = (e, undo) => {
      hold(e, p);
      e.currentTarget.disabled = true;
      act('ospeli_clinics_check_in', { appointmentId: p.appointmentId, ...(undo ? { undo: true } : {}) }, undo ? `${p.label}: check-in undone` : `${p.label}: check-in recorded`, {
        onError: (err) => { if (err.code === 'conflict') { ctx.toast(`Not saved: ${err.message}`); return true; } return false; } });
    };
    if (c.due) {
      return h('div', { class: 'cl-checkin', 'data-test': 'check-in-box' },
        h('button', { class: 'btn cl-checkin-btn', type: 'button', 'data-cmd': 'ospeli_clinics_check_in', 'data-test': 'check-in',
          'aria-label': `${data.checkInWords}: ${p.label}, waiting ${waitWords(p)}`, onclick: (e) => send(e, false) }, data.checkInWords),
        h('p', { class: 'cl-hint', 'data-test': 'check-in-why' }, c.lastCheckedMinutes == null
          ? `Waiting ${waitWords(p)}: past the ${fmtWait(data.waitLimitMinutes)} limit set here. Tap once you have spoken with them.`
          : `Last checked ${fmtWait(c.lastCheckedMinutes)} ago. Tap once you have spoken with them again.`));
    }
    if (c.lastCheckedMinutes == null) return null;
    return h('div', { class: 'cl-checkin is-done' },
      h('p', { class: 'cl-checked', 'data-test': 'checked' }, `Checked ${fmtWait(c.lastCheckedMinutes)} ago`),
      c.mayUndo ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_clinics_check_in', 'data-test': 'check-in-undo',
        onclick: (e) => send(e, true) }, 'Undo check-in') : null);
  }
  // Undo a step marked by mistake (shared ospeli_slots_step_correct). Nothing is erased: the wrong step
  // and the undo both stay in the log, and the figures are worked out again.
  const undoBtn = (p, undo, label, reason = null) => h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_slots_step_correct', 'data-undo': undo, 'data-test': `undo-${undo}`,
    ...(reason ? { 'data-reason': reason } : {}),
    onclick: (e) => {
      hold(e, p);
      e.currentTarget.disabled = true;
      // After an undo the row's panels start closed, so nothing that writes opens under the finger.
      for (const k of ['missed', 'unmiss', 'left', 'uncall', 'unclose']) openPanels.delete(`${k}:${p.appointmentId}`);
      ui.undone.add(p.appointmentId);
      // The button the row gets back (Arrived, Call in) waits a moment, as Finished does after Call in,
      // so a second tap on the redrawn row cannot record the step just undone.
      ui.lockUntil.set(p.appointmentId, Date.now() + LOCK_MS);
      act('ospeli_slots_step_correct', { appointmentId: p.appointmentId, undo, expectedState: p.state, ...(reason ? { reason } : {}) }, UNDO_WORDS[undo](p.label), {
        onError: (err) => { if (err.code === 'conflict') { ctx.toast(`Not undone: ${err.message}`); return true; } return false; } });
    } }, label);

  let findInput = null;
  let findTimer = null;
  function findBox() {
    if (!findInput) {
      findInput = h('input', { id: 'cl-find', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '6', placeholder: 'e.g. 12', 'data-test': 'find', 'aria-describedby': 'cl-find-hint' });
      findInput.addEventListener('input', () => {
        const digits = findInput.value.replace(/\D/g, '').slice(0, 6); // a number only: nothing typed reaches a command or the screen as text
        if (digits !== findInput.value) findInput.value = digits;
        clearTimeout(findTimer);
        findTimer = setTimeout(() => { ui.find = digits; load(); }, 250);
      });
    }
    return h('div', { class: 'cl-find' },
      h('div', { class: 'cl-find-row' }, h('label', { for: 'cl-find' }, 'Find patient P'), findInput,
        ui.find ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'find-clear', onclick: () => { findInput.value = ''; ui.find = ''; load(); } }, 'Show all') : null),
      h('span', { class: 'sr-only', id: 'cl-find-hint' }, 'Type the number after P: for Patient P12, type 12.'));
  }

  // #400, #402: the front desk puts a patient who is here now on today's queue, from this screen:
  // "Add a patient here now", the clinic, then Walk-in (no booked time is made up) or the time on the
  // site's own list for the day. Ospeli gives a new code and marks Arrived at the tap; no name is kept.
  const mayAdd = desk && can(ctx.role, 'ospeli_clinics_add_here');
  const add = { open: false, sessionId: null, slots: null, busy: false };
  const addable = () => data.clinics.filter((x) => x.date === data.date && (x.state === 'planned' || x.state === 'reduced'));
  const clinicWords = (x) => `${x.serviceWord.replace(/ clinic$/, '')}${x.siteName ? `, ${x.siteName.replace(/ site$/, '')}` : ''}`;
  async function loadSlots(x) {
    add.slots = null;
    try {
      const r = await ctx.run('ospeli_slots_sessions', { sessionType: 'clinic', from: data.date, to: data.date, limit: 200 });
      const s = r.sessions.find((y) => y.id === x.sessionId);
      const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
      const nowMs = Date.parse(r.asOf);
      // A time already kept on this phone to send (#419) is not offered a second time.
      const kept = new Set(ui.adds.filter((c) => c.input.sessionId === x.sessionId && c.input.slotTime).map((c) => c.input.slotTime));
      const at = (t) => Date.parse(s.startsAt) + (toMin(t) - toMin(s.start)) * 60e3;
      // SIM-1 item 1: a free time whose grace has passed may be recorded as "did not come" from here.
      add.slots = (s?.slots || []).filter((y) => !y.appointmentId && !kept.has(y.time)).map((y) => ({ time: y.time, near: Math.abs(at(y.time) - nowMs) <= 60 * 60e3,
        past: at(y.time) + (data.graceMinutes ?? 15) * 60e3 <= nowMs }));
    } catch { add.slots = []; }
    if (add.sessionId === x.sessionId) draw();
  }
  function pickClinic(x) { add.sessionId = x.sessionId; loadSlots(x); draw(); }
  async function addHere(x, slotTime, e, missed = false) {
    if (add.busy) return;
    add.busy = true;
    e.currentTarget.disabled = true;
    const done = () => { Object.assign(add, { open: false, sessionId: null, slots: null }); ui.sessionId = x.sessionId; keptPick.set(x); ui.find = ''; if (findInput) findInput.value = ''; };
    try {
      // Each tap here is a new patient at the desk (the button is held while it runs): one change that
      // opens a new code and books it, Arrived at the tap (#419), so with no signal it is kept as one.
      const r = await ctx.run('ospeli_clinics_add_here', { sessionId: x.sessionId, ...(slotTime ? { slotTime } : {}), ...(missed ? { didNotCome: true } : {}) });
      ctx.toast(missed ? `${r.label}, booked ${slotTime}: did not come, recorded as missed. Write ${r.label} beside ${slotTime} on your own list.`
        : `${r.label} is here${slotTime ? ` (booked ${slotTime})` : ''}: arrived now. Write ${r.label} on your own list.`);
      done();
    } catch (err) {
      // No signal on a linked phone: kept with the time of the tap and sent when the signal is back.
      if (isQueued(err)) {
        ctx.toast(`${slotTime ? `Booked ${slotTime}` : 'Walk-in'}, ${missed ? 'did not come' : 'arrived now'}: kept on this phone, waiting to send. The patient number shows on the queue once it is sent.`);
        done();
      } else if (!(err instanceof CommandError)) ctx.toast(`Not added. ${couldNotSave(err)}`); // never another error's own words (night list 3 item 1)
      else ctx.toast(/^Not added/.test(err.message) ? err.message : `Not added. ${err.message}`);
    } finally {
      add.busy = false;
      await load();
    }
  }
  function addBox() {
    if (!mayAdd) return null;
    const list = addable();
    if (!list.length) return null;
    if (add.open && !add.sessionId && list.length === 1) { add.sessionId = list[0].sessionId; loadSlots(list[0]); }
    const x = list.find((y) => y.sessionId === add.sessionId) || null;
    // #419: adds kept on this phone with no signal, said in place (the number comes once each is sent).
    const kept = ui.adds.length ? h('p', { class: 'cl-hint', role: 'status', 'data-test': 'add-kept' },
      `Added here now, ${ui.adds.length} waiting to send: ${ui.adds.map((c) => `${c.input.slotTime ? `booked ${c.input.slotTime}` : 'walk-in'} at ${tapClock(c.at)}`).join(', ')}. Each gets its patient number when it is sent.`) : null;
    const slotBtn = (t) => h('button', { class: 'btn btn-ghost btn-small cl-slot', type: 'button', 'data-test': 'add-booked', 'data-slot': t.time, 'data-cmd': 'ospeli_clinics_add_here',
      onclick: (e) => addHere(x, t.time, e) }, t.time);
    const missedBtn = (t) => h('button', { class: 'btn btn-ghost btn-small cl-slot', type: 'button', 'data-test': 'add-missed', 'data-slot': t.time, 'data-cmd': 'ospeli_clinics_add_here',
      'aria-label': `${t.time}: booked, did not come`, onclick: (e) => addHere(x, t.time, e, true) }, t.time);
    const past = (add.slots || []).filter((t) => t.past);
    const near = (add.slots || []).filter((t) => t.near);
    const other = (add.slots || []).filter((t) => !t.near);
    return h('div', { class: 'cl-add-here' },
      h('button', { class: `btn${add.open ? ' btn-ghost' : ''} cl-add-btn`, type: 'button', 'data-test': 'add-here', 'aria-expanded': String(add.open),
        onclick: () => { add.open = !add.open; if (!add.open) add.sessionId = null; draw(); } }, add.open ? 'Close' : 'Add a patient here now'),
      kept,
      add.open ? h('section', { class: 'card cl-form', 'data-test': 'add-panel', 'aria-label': 'Add a patient here now' },
        h('p', { class: 'cl-hint' }, 'For a patient at the desk now. Ospeli gives a new patient number and marks Arrived at your tap. No name is kept: write the number on your own list.'),
        h('p', { class: 'cl-label' }, 'Which clinic?'),
        h('div', { class: 'cl-choices', role: 'group', 'aria-label': 'Which clinic' }, list.map((y) => h('button', {
          class: 'chip-btn', type: 'button', 'data-test': 'add-clinic', 'data-session': y.sessionId, 'data-service': y.service, 'aria-pressed': String(y.sessionId === add.sessionId),
          onclick: () => pickClinic(y) }, clinicWords(y)))),
        x ? [
          h('button', { class: 'btn cl-add', type: 'button', 'data-test': 'add-walk-in', 'data-cmd': 'ospeli_clinics_add_here', onclick: (e) => addHere(x, null, e) }, 'Walk-in: arrived now'),
          h('p', { class: 'cl-label' }, 'Booked for today? Tap the time on your list:'),
          add.slots == null ? h('p', { class: 'cl-hint' }, 'Looking up the free times…')
            : !add.slots.length ? h('p', { class: 'cl-hint', 'data-test': 'add-no-slots' }, 'No free booked time left today in this clinic. Add the patient as a walk-in.')
              : [near.length ? h('div', { class: 'cl-reasons', 'data-test': 'add-near' }, near.map(slotBtn)) : null,
                other.length ? detailsBox(near.length ? 'Other times today' : 'Times today', 'add-other', `add-other:${x.sessionId}`, h('div', { class: 'cl-reasons' }, other.map(slotBtn))) : null],
          // SIM-1 layer 2 item 1: a patient on the site's own list who never came gets a row too, so
          // "Never came" is counted from the desk's taps, not from paper.
          past.length ? detailsBox('Booked but did not come?', 'add-missed-box', `add-missed:${x.sessionId}`,
            h('p', { class: 'cl-hint' }, `Tap the time on your list of a patient who did not come. Ospeli gives a new patient number and records the missed appointment. Times show ${data.graceMinutes ?? 15} minutes after they pass (an example setting, not a standard).`),
            h('div', { class: 'cl-reasons', 'data-test': 'add-missed-list' }, past.map(missedBtn))) : null,
        ] : null,
        offlineNote(data.offlineNote)) : null);
  }

  function mainButton(p) {
    const stepBtn = (step, label, cls, extra = {}) => h('button', { class: `btn cl-main ${cls}`, type: 'button', 'data-cmd': 'ospeli_slots_step', 'data-step': step, 'data-test': 'main-action',
      disabled: extra.locked, 'aria-label': `${label}: ${p.label}, ${bookedWords(p)}`,
      onclick: (e) => {
        hold(e, p);
        e.currentTarget.disabled = true;
        act('ospeli_slots_step', { appointmentId: p.appointmentId, step, expectedState: p.state }, `${p.label}: ${label.toLowerCase()}`, {
          // After Arrived (the desk now calls in too, #393) and after Call in, the row's next button waits a
          // moment, so a second tap under the same finger cannot call in or finish at once.
          onDone: () => { if (step === 'called' || (step === 'arrived' && mayCall)) ui.lockUntil.set(p.appointmentId, Date.now() + LOCK_MS); },
          onError: (err) => { if (err.code === 'conflict') { ctx.toast(`Already changed: ${err.message}`); return true; } return false; } });
      } }, extra.text || label);
    const wait = (label) => {
      const left = (ui.lockUntil.get(p.appointmentId) || 0) - Date.now();
      if (left > 0) { clearTimeout(timer); timer = setTimeout(draw, 500); }
      return left > 0 ? { locked: true, text: `${label} (wait ${Math.ceil(left / 1000)} s)` } : {};
    };
    if (desk && p.state === 'booked') return stepBtn('arrived', 'Arrived', 'cl-arrive', wait('Arrived'));
    if (mayCall && p.state === 'arrived') return stepBtn('called', 'Call in', 'cl-call', wait('Call in'));
    if (nurse && p.state === 'called') {
      const left = (ui.lockUntil.get(p.appointmentId) || 0) - Date.now();
      if (left > 0) { clearTimeout(timer); timer = setTimeout(draw, 500); }
      return stepBtn('finished', 'Finished', 'cl-finish', { locked: left > 0, text: left > 0 ? `Finished (wait ${Math.ceil(left / 1000)} s)` : 'Finished' });
    }
    return null;
  }
  function stateLine(p) {
    if (p.state === 'booked') return p.late ? h('span', { class: 'cl-st st-late' }, `Not arrived, ${fmtWait(p.pastBookedMinutes)} past the booked time`) : h('span', { class: 'cl-st' }, 'Not arrived yet');
    // The wait runs from arrival; the colour follows the time past the later of arrival and the booked
    // slot (#193), so neither an early arrival's long wait nor a late arrival reads as the clinic running late.
    // A late arrival is said in words, as the patient's arrival, not the clinic's lateness.
    if (p.state === 'arrived') {
      return h('span', { class: `cl-st ${p.late ? 'st-late' : 'st-wait'}`, 'data-test': 'wait' }, `Waiting ${waitWords(p)} ${SINCE_ARRIVING} · ${bookedWords(p)}, arrived ${p.clocks.arrived}${p.arrivedEarlierMin ? ` (said ${p.arrivedEarlierMin} min before the tap)` : ''}`,
        p.arrivedAfterBookedMinutes ? h('span', { class: 'cl-arr-late', 'data-test': 'arrived-after' }, ` · arrived ${fmtWait(p.arrivedAfterBookedMinutes)} after the booked time`) : null,
        // #402: a walk-in has no booked time, so its one wait (from the Arrived tap) is not said twice.
        p.slotTime && p.pastBookedMinutes ? h('span', { class: 'cl-past', 'data-test': 'past-booked' }, ` · past booked time: ${fmtWait(p.pastBookedMinutes)}`) : null);
    }
    if (p.state === 'called') return h('span', { class: 'cl-st st-in' }, `With the clinician since ${p.clocks.called} (waited ${waitWords(p)})`);
    if (p.state === 'finished' && p.noTimes) return h('span', { class: 'cl-st st-done', 'data-test': 'no-times' }, `${data.picks.noTimesName} (seen, not every step tapped)`); // #144: true from booked, arrived or called
    if (p.state === 'finished') return h('span', { class: 'cl-st st-done' }, `Finished ${p.clocks.finished}`);
    if (p.state === 'no-show') return h('span', { class: 'cl-st st-missed' }, 'Missed appointment');
    return h('span', { class: 'cl-st st-missed' }, p.stateName);
  }
  // #349: a time that came from a tap made with no connection says so in words, never by colour alone.
  const OFFLINE_STEP = { arrived: 'Arrived', called: 'Call in', finished: 'Finished' };
  function recordedOfflineLine(p) {
    const steps = Object.entries(p.recordedOffline || {});
    if (!steps.length) return null;
    const of = (mark) => steps.filter(([, m]) => m === mark).map(([s]) => OFFLINE_STEP[s] || s).join(', ');
    const [sure, unsure] = [of('tapped'), of('time-unsure')];
    return h('p', { class: 'cl-hint', 'data-test': 'recorded-offline' }, [sure ? `${sure}: recorded offline.` : null, unsure ? `${unsure}: recorded offline, time unsure (this is when it reached the site).` : null].filter(Boolean).join(' '));
  }
  // #146: who undid a step and when, from the corrections the appointment keeps ("Arrived 09:12, undone 09:14
  // by Clinic receptionist"). Display only; a role, never a person.
  function undoneLine(p) {
    if (!p.undone?.length) return null;
    const words = p.undone.map((x) => `${UNDONE_STEP[x.step] || x.step}${x.stepClock ? ` ${x.stepClock}` : ''}, undone${x.clock ? ` ${x.clock}` : ''}${x.byRole ? ` by ${roleById(x.byRole)?.name || x.byRole}` : ''}${x.reason && x.reason !== data.picks?.undoReasons?.[0] ? ` (${x.reason.toLowerCase()})` : ''}`);
    return h('p', { class: 'cl-hint', 'data-test': 'undone-steps' }, `${words.join('; ')}.`);
  }
  // #151 point 4: built when drawn from the row and the clinic shown; no name, and nothing is saved.
  function slipBox(p) {
    const sl = slipOf(p, data.clinic);
    const card = h('div', { class: 'cl-slip', 'data-test': 'slip-card' },
      h('p', { class: 'cl-slip-label' }, 'Patient number'),
      h('p', { class: 'cl-slip-code' }, sl.code),
      h('p', { class: 'cl-slip-line' }, sl.clinic),
      h('p', { class: 'cl-slip-line' }, sl.booked));
    return detailsBox('Slip', 'slip', `slip:${p.appointmentId}`,
      h('p', { class: 'cl-hint' }, `For ${p.label} to keep: the number, clinic and time only. No name goes on it, and nothing is saved.`),
      card,
      h('div', { class: 'cl-reasons' },
        h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'slip-print', onclick: () => printSlip(card) }, 'Print'),
        h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'slip-copy', onclick: () => copySlip(ctx, sl) }, 'Copy')));
  }
  function row(p) {
    // A change for this patient waits on the phone (#362): the row says so and offers nothing more
    // until it is sent, so the same tap is not made twice.
    const kept = ui.queued.get(p.appointmentId);
    if (kept) {
      const li = h('li', { class: `cl-row st-${p.state} is-queued`, 'data-appointment': p.appointmentId, 'data-state': p.state, 'data-code': p.code },
        h('div', { class: 'cl-row-text' },
          h('p', { class: 'cl-who' }, h('b', { class: 'cl-time' }, p.slotTime), h('b', {}, p.label), h('span', { class: 'chip' }, p.slotTypeWord)),
          h('p', { class: 'cl-state' }, h('span', { class: 'cl-st st-queued', 'data-test': 'queued' }, `${QUEUED_WORDS[kept.name](kept.input)} ${tapClock(kept.at)}, waiting to send`))));
      const px = ui.keepHeight.get(p.appointmentId);
      if (px) li.style.minHeight = `${px}px`;
      return li;
    }
    const extra = [checkIn(p)];
    if (desk && p.state === 'booked' && ui.undone.has(p.appointmentId)) extra.push(h('p', { class: 'cl-hint', 'data-test': 'undone' }, 'Back to not arrived yet. Tap Arrived when the patient is here.'));
    else if (desk && p.state === 'booked' && p.mayMarkMissed) {
      extra.push(detailsBox('Did not come?', 'missed', `missed:${p.appointmentId}`,
        h('p', { class: 'cl-hint' }, `Record a missed appointment only if ${p.label} has not arrived. Pick why:`),
        h('div', { class: 'cl-reasons' }, data.picks.missedReasons.map((reason) => h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_slots_step', 'data-step': 'no-show', 'data-reason': reason,
          onclick: (e) => { hold(e, p); e.currentTarget.disabled = true; act('ospeli_slots_step', { appointmentId: p.appointmentId, step: 'no-show', reason, expectedState: 'booked' }, `${p.label}: missed appointment`); } }, reason)))));
    }
    // #490 item 3: the desk says the Arrived tap was late, by a pick; a person only, once, before Call in.
    if (desk && p.state === 'arrived' && !p.arrivedEarlierMin) {
      extra.push(detailsBox('Arrived a while ago?', 'arrived-earlier', `earlier:${p.appointmentId}`,
        h('p', { class: 'cl-hint' }, `If ${p.label} came before you tapped Arrived, say about how long before. The wait then counts from then; your tap's time stays in the record.`),
        h('div', { class: 'cl-reasons', 'data-test': 'arrived-earlier' }, [5, 10, 15].map((minutes) => h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_slots_arrived_earlier', 'data-minutes': String(minutes),
          onclick: (e) => { hold(e, p); e.currentTarget.disabled = true; act('ospeli_slots_arrived_earlier', { appointmentId: p.appointmentId, minutes }, `${p.label}: arrived ${minutes} min before the tap`); } }, `${minutes} min ago`)))));
    }
    if (desk && p.state === 'arrived') {
      extra.push(detailsBox(p.slotTime ? 'Left, or marked by mistake?' : 'Left, or added by mistake?', 'left', `left:${p.appointmentId}`,
        h('p', { class: 'cl-hint' }, `If ${p.label} has gone home without being called${p.slotTime ? ' (the slot stays counted as used)' : ''}:`),
        h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_slots_cancel',
          onclick: (e) => { hold(e, p); e.currentTarget.disabled = true; act('ospeli_slots_cancel', { appointmentId: p.appointmentId, by: 'patient', reason: data.picks.leftReason, expectedState: 'arrived' }, `${p.label}: left before being seen`); } }, 'Yes, left before being seen'),
        // #402: a walk-in added by mistake comes off the list as a cancel, never as "left before being seen".
        !p.slotTime ? [h('p', { class: 'cl-hint', 'data-test': 'walkin-mistake' }, `Added by mistake? Take ${p.label} off today's list. It is counted as a cancel, not as a patient who left. The add and the cancel both stay in the record.`),
          h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_slots_cancel', 'data-test': 'walkin-mistake-btn',
            onclick: (e) => { hold(e, p); e.currentTarget.disabled = true; act('ospeli_slots_cancel', { appointmentId: p.appointmentId, by: 'site', reason: BOOKED_IN_ERROR, expectedState: 'arrived' }, `${p.label}: taken off, added by mistake`); } }, 'Added by mistake: take off the list')] : null,
        mayCorrect && p.mayUndo && p.slotTime ? [h('p', { class: 'cl-hint', 'data-test': 'wrong-arrived' }, `Marked arrived by mistake? Undo it: ${p.label} goes back to not arrived yet. The mistake and the undo both stay in the record.`),
          undoBtn(p, 'arrived', 'Undo Arrived')] : null));
    }
    if (desk && p.state === 'no-show' && mayCorrect && p.mayUndo) {
      extra.push(detailsBox('Marked missed by mistake?', 'wrong-missed', `unmiss:${p.appointmentId}`,
        h('p', { class: 'cl-hint' }, `${p.label} goes back to booked, so Arrived can be marked. Only today, before the clinic is finished. Pick why:`),
        h('div', { class: 'cl-reasons' }, data.picks.undoReasons.map((r) => undoBtn(p, 'no-show', r === data.picks.undoReasons[0] ? 'Undo: marked by mistake' : `Undo: ${r.toLowerCase()}`, r)))));
    }
    if (mayCall && p.state === 'called' && mayCorrect && p.mayUndo) {
      extra.push(detailsBox('Called in by mistake?', 'wrong-called', `uncall:${p.appointmentId}`,
        h('p', { class: 'cl-hint' }, `${p.label} goes back to waiting, keeping the arrival time.`), undoBtn(p, 'called', 'Undo Call in')));
    }
    // #144: a close tapped here today by mistake ("Left before being seen", "Seen, no times"), until the clinic is finished.
    if (mayCorrect && p.mayUndo && (p.state === 'cancelled' || p.state === 'finished')) {
      const name = p.state === 'cancelled' ? data.picks.leftReason : data.picks.noTimesName;
      extra.push(detailsBox('Closed by mistake?', 'wrong-closed', `unclose:${p.appointmentId}`,
        h('p', { class: 'cl-hint' }, `${p.label} is back ${p.calledAt ? 'with the clinician, with the times kept' : p.arrivedAt ? 'waiting, with the times kept' : 'as not arrived yet'}. Only today, before the clinic is finished. The close and the undo both stay in the record.`),
        undoBtn(p, p.state === 'cancelled' ? 'left' : 'seen-no-times', `Undo ${name}`)));
    }
    // #151 point 4: a slip the desk prints or copies for the patient at the desk (arrived, not yet called in):
    // the number, service, clinic and booked time.
    if (desk && p.state === 'arrived') extra.push(slipBox(p));
    const done = ['finished', 'no-show', 'cancelled'].includes(p.state);
    const li = h('li', { class: `cl-row st-${p.state}${done ? ' is-done' : ''}`, 'data-appointment': p.appointmentId, 'data-state': p.state, 'data-code': p.code },
      h('div', { class: 'cl-row-text' },
        h('p', { class: 'cl-who' }, h('b', { class: 'cl-time' }, p.slotTime || p.clocks.arrived), h('b', {}, p.label), h('span', { class: 'chip' }, p.slotTime ? p.slotTypeWord : 'Walk-in'), p.rebook ? h('span', { class: 'chip' }, 'Rebooked') : null),
        h('p', { class: 'cl-state' }, stateLine(p)), recordedOfflineLine(p), undoneLine(p)),
      // #456 r11: added on another phone (its weekly file): only that phone marks its steps or closes it,
      // so no Call in, Finished, missed, left or undo here. The courtesy check-in stays (it closes nothing).
      h('div', { class: 'cl-row-act' }, p.elsewhere && !done ? [h('p', { class: 'cl-hint', 'data-test': 'ask-desk' }, ASK_DESK_ROW), checkIn(p)] : [mainButton(p), mayCall && p.state === 'arrived' ? h('p', { class: 'cl-hint', 'data-test': 'identity' }, IDENTITY_WORDS) : null, extra]));
    const px = ui.keepHeight.get(p.appointmentId);
    if (px) li.style.minHeight = `${px}px`;
    return li;
  }
  // Issue #163: on a day with no clinic, a look at the next or the last clinic day. Read only: no
  // Arrived, Call in, Finished, missed or undo. Since #192 the shared step command also refuses
  // Arrived and Call in off the session's own day; close-out after the day is on Clinic day.
  const lookBtn = (which, label, sessionId) => h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': `look-${which}`,
    onclick: () => { ui.sessionId = sessionId; ui.find = ''; if (findInput) findInput.value = ''; ui.active.clear(); ui.stay.clear(); load(); } }, label);
  function drawLook(c) {
    const lookRow = (p) => h('li', { class: `cl-row st-${p.state}`, 'data-appointment': p.appointmentId, 'data-state': p.state },
      h('div', { class: 'cl-row-text' },
        h('p', { class: 'cl-who' }, h('b', { class: 'cl-time' }, p.slotTime || p.clocks.arrived), h('b', {}, p.label), h('span', { class: 'chip' }, p.slotTime ? p.slotTypeWord : 'Walk-in')),
        h('p', { class: 'cl-state' }, stateLine(p)), recordedOfflineLine(p), undoneLine(p)));
    const ahead = c.date > data.date;
    setKids(box,
      h('div', { class: 'card notice', 'data-test': 'look', role: 'status' },
        h('p', {}, h('b', {}, `${shortDate(c.date)}: a look ${ahead ? 'ahead' : 'back'}, read only.`)),
        h('p', { class: 'cl-hint' }, `Today is ${shortDate(data.date)}. Arrived and Call in are marked on the clinic's own day.`),
        h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'look-back', onclick: () => { ui.sessionId = null; load(); } }, 'Back to today')),
      h('section', { class: 'cl-clinic', 'data-test': 'clinic', 'data-session': c.sessionId, 'aria-labelledby': 'cl-clinic-h' },
        h('h2', { id: 'cl-clinic-h' }, c.name),
        h('p', { class: 'cl-hint' }, `${shortDate(c.date)}, ${c.start} to ${c.end}${c.state === 'cancelled' ? ` · Cancelled: ${c.reason}` : c.state === 'reduced' ? ` · Reduced: ${c.reason}` : ''}`)),
      h('h3', { class: 'cl-sec' }, `Booked (${data.patients.length})`),
      data.patients.length ? h('ol', { class: 'cl-rows', 'data-test': 'look-rows' }, data.patients.map(lookRow))
        : h('p', { class: 'cl-empty', 'data-test': 'queue-empty' }, 'Nobody is booked in this clinic.'),
      h('p', { class: 'card meta notice', 'data-test': 'not-for' }, data.note));
  }
  function draw() {
    if (!data) return;
    clearTimeout(timer);
    const c = data.clinic;
    if (!c) {
      // Issue #163: say what is true. Only a site with no clinics at all was loaded before clinics were added.
      const when = (x) => `${x.serviceWord.replace(/ clinic$/, '')}, ${shortDate(x.date)}, ${x.start}`;
      setKids(box, props.el, ui.still ? stillOpenLine(ui.still, 'queue') : null, data.hasClinics === false
        ? h('div', { class: 'card notice', 'data-test': 'no-clinic' }, h('p', {}, 'This hospital has no clinics.'),
          h('p', { class: 'cl-hint' }, 'A hospital loaded before clinics were added has none. Load Example General Hospital again on the ', h('a', { href: '#/data' }, 'Data and audit'), ' page.'))
        : h('div', { class: 'card notice', 'data-test': 'no-clinic' }, h('p', {}, `No clinic today (${shortDate(data.date)}).`),
          h('p', { class: 'cl-hint', 'data-test': 'next-clinic' }, data.nextClinic ? `Next clinic: ${when(data.nextClinic)}.` : 'No clinic is planned in the coming weeks.'),
          data.lastClinic ? h('p', { class: 'cl-hint', 'data-test': 'last-clinic' }, `Last clinic: ${when(data.lastClinic)}.`) : null,
          // A look at another day's list, read only (Arrived and Call in are refused off the clinic's day, #192).
          data.nextClinic || data.lastClinic ? h('div', { class: 'cl-look-btns' },
            data.nextClinic ? lookBtn('next', `See the list for ${shortDate(data.nextClinic.date)}`, data.nextClinic.sessionId) : null,
            data.lastClinic ? lookBtn('last', `See the list for ${shortDate(data.lastClinic.date)}`, data.lastClinic.sessionId) : null) : null));
      return;
    }
    if (c.date !== data.date) return drawLook(c);
    const n = c.counts;
    const pick = data.clinics.length > 1 ? h('div', { class: 'cl-pick', role: 'group', 'aria-label': 'Which clinic' }, data.clinics.map((x) => h('button', {
      class: 'chip-btn', type: 'button', 'aria-pressed': String(x.sessionId === data.sessionId), 'data-session': x.sessionId,
      onclick: () => { ui.sessionId = x.sessionId; keptPick.set(x); ui.active.clear(); ui.stay.clear(); load(); } }, `${x.serviceWord.replace(/ clinic$/, '')} ${x.start}${x.siteName ? `, ${x.siteName.replace(/ site$/, '')}` : ''}`))) : null; // two sites: the chip names the site (#271)
    // A row done before this visit folds away; a row this person saw open keeps its place, so a
    // second tap never lands on the row that moved up under it.
    // The desk works the patients still to come; the nurse works everyone here or to come. A row
    // first shown in that list keeps its place for this visit, whatever happens to it.
    const mine = desk ? ['booked'] : ['booked', 'arrived', 'called'];
    for (const p of data.patients) if (mine.includes(p.state)) ui.active.add(p.appointmentId);
    const isDone = (p) => ['finished', 'no-show', 'cancelled'].includes(p.state);
    const list = ui.find ? data.patients : data.patients.filter((p) => ui.active.has(p.appointmentId));
    const hereNow = ui.find || !desk ? [] : data.patients.filter((p) => !ui.active.has(p.appointmentId) && (!isDone(p) || ui.stay.has(p.appointmentId)));
    const folded = ui.find ? [] : data.patients.filter((p) => !ui.active.has(p.appointmentId) && isDone(p) && !ui.stay.has(p.appointmentId));
    // Opened after the clinic, with everyone seen, left or missed: say it has ended, not "nobody yet".
    const over = c.state !== 'cancelled' && data.patients.length > 0 && !n.toCome && !n.waiting && !n.withClinician && siteNowHHMM(data.asOf) >= c.end;
    setKids(box,
      props.el,
      ui.still ? stillOpenLine(ui.still, 'queue') : null,
      offlineNote(data.offlineNote),
      pick,
      h('section', { class: 'cl-clinic', 'data-test': 'clinic', 'data-session': c.sessionId, 'aria-labelledby': 'cl-clinic-h' },
        h('h2', { id: 'cl-clinic-h' }, c.name),
        h('p', { class: 'cl-hint' }, `${shortDate(c.date)}, ${c.start} to ${c.end}${c.state === 'cancelled' ? ` · Cancelled: ${c.reason}` : c.state === 'reduced' ? ` · Reduced: ${c.reason}` : ''}`),
        h('div', { class: 'cl-counts', 'data-test': 'counts' },
          h('div', { class: 'stat', 'data-count': 'to-come' }, h('span', {}, 'To come'), h('b', {}, String(n.toCome))),
          h('div', { class: `stat${n.longestPastBookedMinutes >= LATE_MINUTES ? ' is-alert' : ''}`, 'data-count': 'waiting' }, h('span', {}, 'Waiting'), h('b', {}, String(n.waiting)),
            h('span', { 'data-test': 'waiting-sub' }, !n.waiting ? over ? 'nobody' : 'nobody yet' : `longest ${n.longestWaitSec != null ? minWords(n.longestWaitSec) : fmtWait(n.longestWaitMinutes ?? 0)} ${SINCE_ARRIVING}`)),
          h('div', { class: 'stat', 'data-count': 'done' }, h('span', {}, 'Finished'), h('b', {}, String(n.finished)), h('span', {}, `${n.withClinician} in now, ${n.missed} missed`)))),
      over ? h('p', { class: 'cl-hint', 'data-test': 'clinic-over' }, `This clinic ended at ${c.end}. `, h('a', { href: `#/clinics/summary/${c.date}` }, 'See how the day went')) : null,
      ui.backup ? saver.card(ui.backup) : null,
      addBox(),
      desk ? findBox() : null,
      // #438: on a phone on its own, a nurse's or doctor's queue holds no desk patient; say why.
      !desk && ui.alone ? h('p', { class: 'cl-hint', 'data-test': 'queue-alone' }, ALONE_WORDS) : null,
      desk && !ui.find ? h('h3', { class: 'cl-sec' }, `Still to come (${list.length})`) : null,
      list.length ? h('ol', { class: 'cl-rows', 'data-test': 'queue' }, list.map(row))
        : h('p', { class: 'cl-empty', 'data-test': 'queue-empty' }, ui.find ? `No Patient P${ui.find} in this clinic today.` : desk ? 'Nobody else is booked to come.' : 'Nobody is waiting or to come.'),
      hereNow.length ? [h('h3', { class: 'cl-sec' }, `Here now (${hereNow.length})`), h('ol', { class: 'cl-rows', 'data-test': 'here-now' }, hereNow.map(row))] : null,
      folded.length ? detailsBox(`Seen, left or missed (${folded.length})`, 'done-rows', `done:${c.sessionId}`, h('ol', { class: 'cl-rows' }, folded.map(row))) : null,
      mayStep ? null : h('p', { class: 'cl-hint', 'data-test': 'read-only' }, `${roleById(ctx.role)?.name || 'This role'} can see the queue. Arrivals and calls are marked by ${roleNames('ospeli_slots_step')}.`),
      h('p', { class: 'cl-hint' }, `The list is in booked-time order. "Did not come?" appears ${data.graceMinutes} minutes after the booked time (an example setting, not a standard).`),
      h('p', { class: 'cl-hint', 'data-test': 'wait-limit-note' }, data.waitLimitMinutes == null ? `${data.waitLimitWords}. Nobody shows "${data.checkInWords}" here.`
        : `"${data.checkInWords}" shows after ${fmtWait(data.waitLimitMinutes)} waiting, and again ${fmtWait(data.waitLimitMinutes)} after each check-in (an example setting, not a standard).`),
      h('p', { class: 'card meta notice', 'data-test': 'not-for' }, data.note));
    const f = box.querySelector('#cl-find');
    if (f && document.activeElement !== f && ui.find && f.value !== ui.find) f.value = ui.find;
    refocus();
  }
  return { el: box, load, draw, stop: () => { clearTimeout(timer); clearTimeout(findTimer); } };
}

// ---------------------------------------------------------------- Waiting list (booking clerk)
function referralsScreen(ctx) {
  const box = h('div', { class: 'cl-referrals' });
  // Kept for this visit: the order rows were first shown in, and what this person booked or removed,
  // so a row never vanishes and lets the next row's button slide under the finger.
  // The clinics' names: the site's own (P23, #360) where it set them up, else the example list.
  let words = SERVICES;
  const ui = { service: SERVICES[ctx.rest[1]] ? ctx.rest[1] : 'all', picked: { service: null, source: null }, ask: null, rebook: new Map(), today: null, otherService: new Map(),
    order: [], rows: new Map(), bookedNow: new Map(), removedNow: new Set(), scrollTo: null, keepHeight: new Map(), recordSaid: new Map() };
  let data = null;
  const props = proposals(ctx, 'referrals');
  const mayOpen = can(ctx.role, 'ospeli_codes_open');
  const mayBook = can(ctx.role, 'ospeli_slots_book');
  const mayCancel = can(ctx.role, 'ospeli_slots_cancel');
  const mayClose = can(ctx.role, 'ospeli_codes_close');
  // #151 point 8, export only (night list 2, item 6): the outpatient manager only, on this phone's own
  // record (a device on a site server keeps no audit trail of its own, so it is not offered there).
  const mayRecord = CODE_RECORD_ROLES.includes(ctx.role) && !ctx.site && ctx.storage !== 'site';
  const load = async () => {
    if (!ui.today) {
      ui.today = (await ctx.run('ospeli_slots_sessions', { sessionType: 'clinic', format: 'short', limit: 1 })).from;
      words = serviceWordsOf(await ctx.core.listEntities('department'));
      if (ctx.rest[1] && words[ctx.rest[1]]) ui.service = ctx.rest[1];
    }
    const [codes, booked, sessions] = await Promise.all([
      ctx.run('ospeli_codes_list', { kind: CODE_KIND, state: 'open', booked: false, limit: 500 }),
      ctx.run('ospeli_codes_list', { kind: CODE_KIND, state: 'open', booked: true, limit: 500 }),
      ctx.run('ospeli_slots_sessions', { sessionType: 'clinic', from: ui.today, to: addDays(ui.today, 42), limit: 500 }),
    ]);
    // Where each booked appointment sits, from the sessions' own slots.
    const at = new Map();
    for (const s of sessions.sessions) for (const x of s.slots || []) if (x.appointmentId) at.set(x.appointmentId, { date: s.date, slotTime: x.time, atMs: Date.parse(s.startsAt) + (toMin(x.time) - toMin(s.start)) * 60e3 });
    data = { codes, booked, at, sessions: sessionsFromRead(sessions.sessions), asOf: sessions.asOf };
    draw();
    await props.load();
  };
  const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  const act = runner(ctx, load);

  function openForm() {
    const { service, source } = ui.picked;
    const missing = !service ? 'Pick the clinic first' : !source ? 'Pick how it came' : null;
    const send = (again = false) => act('ospeli_codes_open', { kind: CODE_KIND, service, source, ...(again ? { again: true } : {}) }, null, {
      onDone: (out) => {
        ctx.toast(`${out.label} added to the ${words[service]} list`);
        ui.ask = null; ui.picked = { service: null, source: null };
        for (const k of [...openPanels]) if (k.startsWith('book:')) openPanels.delete(k);
        openPanels.add(`book:${out.code}`); ui.scrollTo = out.code;
        if (ui.service !== 'all' && ui.service !== service) ui.service = 'all';
      },
      onError: (err) => { if (err.detail?.confirm === 'again') { ui.ask = { service, source, label: err.message }; return true; } return false; } });
    return h('section', { class: 'card cl-form', 'data-test': 'open-referral', 'aria-label': 'Add a new referral' },
      h('p', { class: 'cl-hint' }, 'Ospeli gives it a new patient number. No name, date of birth or reason for the visit is kept.'),
      h('p', { class: 'cl-hint', 'data-test': 'site-list' }, SITE_LIST_WORDS),
      h('p', { class: 'cl-label' }, 'Which clinic?'),
      h('div', { class: 'cl-choices', role: 'group', 'aria-label': 'Which clinic' }, Object.entries(words).map(([id, word]) => h('button', {
        class: 'chip-btn', type: 'button', 'aria-pressed': String(service === id), 'data-service': id, onclick: () => { ui.picked.service = id; ui.ask = null; draw(); } }, word))),
      h('p', { class: 'cl-label' }, 'How did it come?'),
      h('div', { class: 'cl-choices', role: 'group', 'aria-label': 'How did it come' }, [['referral', 'Referral'], ['walk-in', 'Walk-in']].map(([id, word]) => h('button', {
        class: 'chip-btn', type: 'button', 'aria-pressed': String(source === id), 'data-source': id, onclick: () => { ui.picked.source = id; ui.ask = null; draw(); } }, word))),
      ui.ask ? h('div', { class: 'cl-ask', role: 'alert', 'data-test': 'again' },
        h('p', {}, h('b', {}, 'Is this another patient?')), h('p', { class: 'cl-hint' }, ui.ask.label),
        h('div', { class: 'cl-reasons' },
          h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': 'ospeli_codes_open', 'data-test': 'again-yes', onclick: () => send(true) }, 'Yes, another patient'),
          h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'again-no', onclick: () => { ui.ask = null; ui.picked = { service: null, source: null }; ctx.toast('Kept as one referral'); draw(); } }, 'No, it was the same one')))
        : h('button', { class: 'btn cl-add', type: 'button', 'data-cmd': 'ospeli_codes_open', 'data-test': 'add-referral', disabled: Boolean(missing), onclick: () => send(false) }, missing || 'Add to the list'));
  }

  // The last missed or cancelled appointment, so a new booking is recorded as its rebook.
  async function rebookOf(r) {
    if (!r.appointments) return null;
    if (!ui.rebook.has(r.code)) {
      const list = (await ctx.run('ospeli_slots_appointments', { code: r.code, limit: 50 })).appointments;
      const last = list.filter((a) => ['no-show', 'cancelled'].includes(a.state) && !a.rebookedBy).at(-1) || null;
      ui.rebook.set(r.code, last ? { id: last.id, state: last.stateName, date: last.date } : null);
      draw();
    }
    return ui.rebook.get(r.code);
  }
  // The booking a person taps: the referral's own service only, the next free slots in time order.
  function bookBox(r) {
    const free = nextFreeSlots(data.sessions, { service: r.service, nowMs: Date.parse(data.asOf), limit: 3 });
    const prior = ui.rebook.get(r.code);
    if (r.appointments && !ui.rebook.has(r.code)) { rebookOf(r); return h('p', { class: 'cl-hint' }, 'Looking up the last appointment…'); }
    const input = (x) => ({ sessionId: x.sessionId, slotTime: x.slotTime, code: r.code, slotType: r.lastAttendedAt ? 'follow-up' : 'new',
      bookedFrom: prior ? 'rebook' : r.lastAttendedAt ? 'recall' : 'referral', ...(prior ? { rebookOf: prior.id } : {}) });
    return h('div', { class: 'cl-book', 'data-test': 'book-options' },
      prior ? h('p', { class: 'cl-hint' }, `Last appointment: ${prior.state.toLowerCase()} on ${shortDate(prior.date)}. This booking replaces it.`) : null,
      free.length ? h('p', { class: 'cl-hint' }, `Next free in the ${r.serviceWord}:`) : h('p', { 'data-test': 'no-free' }, `No free slot in the ${r.serviceWord} in the next six weeks.`),
      h('div', { class: 'cl-reasons' }, free.map((x) => h('button', { class: 'btn btn-small cl-slot', type: 'button', 'data-cmd': 'ospeli_slots_book', 'data-session': x.sessionId, 'data-slot': x.slotTime,
        onclick: (e) => {
          e.currentTarget.disabled = true;
          // The row keeps its height for this visit, so the next row's button never slides up under the finger.
          ui.keepHeight.set(r.code, Math.round(e.currentTarget.closest('li')?.getBoundingClientRect().height || 0));
          act('ospeli_slots_book', input(x), `${r.label} booked: ${slotWords(x.date, x.slotTime)}`, {
            onDone: (out) => { openPanels.delete(`book:${r.code}`); ui.bookedNow.set(r.code, { appointmentId: out.appointmentId, words: slotWords(x.date, x.slotTime) }); } });
        } },
      `Book ${slotWords(x.date, x.slotTime)}`))),
      otherClinic(r, input));
  }
  // #144 point 5 (Domain lead: warn with a required pick, and count it): a slot in a clinic of another
  // service, for a booking a person means (a shared session, no room in its own). The core asks first,
  // so the person always picks: "Book here anyway" (kept on the booking, counted on Clinic day) or
  // "Pick another clinic". Each other clinic's next free slot only; nothing is offered by itself.
  function otherClinic(r, input) {
    const nowMs = Date.parse(data.asOf);
    const others = Object.keys(words).filter((id) => id !== r.service)
      .flatMap((id) => nextFreeSlots(data.sessions, { service: id, nowMs, limit: 1 }).map((x) => ({ ...x, service: id })))
      .sort((a, b) => a.atMs - b.atMs);
    if (!others.length) return null;
    const ask = ui.otherService.get(r.code);
    const send = (x, picked) => act('ospeli_slots_book', { ...input(x), ...(picked ? { serviceMismatch: 'on-purpose' } : {}) }, `${r.label} booked: ${slotWords(x.date, x.slotTime)}, ${words[x.service]}`, {
      onDone: (out) => { ui.otherService.delete(r.code); openPanels.delete(`book:${r.code}`); ui.bookedNow.set(r.code, { appointmentId: out.appointmentId, words: `${slotWords(x.date, x.slotTime)}, ${words[x.service]}` }); },
      onError: (err) => { if (err.detail?.serviceMismatch && !picked) { ui.otherService.set(r.code, x); return true; } return false; } });
    if (ask) {
      return h('div', { class: 'cl-ask', role: 'alert', 'data-test': 'other-service' },
        h('p', {}, h('b', {}, 'Another clinic\'s list')),
        h('p', { class: 'cl-hint' }, `${r.label} was added to the ${r.serviceWord} list. ${slotWords(ask.date, ask.slotTime)} is in the ${words[ask.service]}. Book here only if this clinic will see them.`),
        h('div', { class: 'cl-reasons' },
          h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': 'ospeli_slots_book', 'data-test': 'other-service-yes', onclick: (e) => { e.currentTarget.disabled = true; send(ask, true); } }, 'Book here anyway'),
          h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'other-service-no', onclick: () => { ui.otherService.delete(r.code); draw(); } }, 'Pick another clinic')));
    }
    return detailsBox('Another clinic?', 'other-clinic', `other:${r.code}`,
      h('p', { class: 'cl-hint' }, `Next free in other clinics. ${r.label} stays on the ${r.serviceWord} list; you are asked before it is booked.`),
      h('div', { class: 'cl-reasons' }, others.map((x) => h('button', { class: 'btn btn-ghost btn-small cl-slot', type: 'button', 'data-cmd': 'ospeli_slots_book', 'data-test': 'other-slot', 'data-session': x.sessionId, 'data-slot': x.slotTime,
        onclick: (e) => { e.currentTarget.disabled = true; send(x, false); } }, `${words[x.service].replace(/ clinic$/, '')}, ${slotWords(x.date, x.slotTime)}`))));
  }
  // "Booked by mistake": the shared cancel, by the site, reason "Booked in error", after one confirm.
  function mistakeBooking(r, appointmentId, words) {
    if (!mayCancel) return null;
    return detailsBox('Booked by mistake?', 'booked-mistake', `undo-book:${appointmentId}`,
      h('p', { class: 'cl-hint' }, `This cancels the booking for ${words} and puts ${r.label} back on the waiting list.`),
      h('button', { class: 'btn btn-danger btn-small', type: 'button', 'data-cmd': 'ospeli_slots_cancel', 'data-test': 'confirm-unbook',
        onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_slots_cancel', { appointmentId, by: 'site', reason: 'Booked in error', expectedState: 'booked' }, `${r.label}: booking cancelled (booked in error)`, {
          onDone: () => { ui.bookedNow.delete(r.code); openPanels.delete(`undo-book:${appointmentId}`); } }); } }, 'Yes, cancel this booking'));
  }
  // "Added by mistake": the shared close, reason "Opened in error", after one confirm.
  function mistakeReferral(r) {
    if (!mayClose || r.appointments) return null;
    return detailsBox('Added by mistake?', 'added-mistake', `undo-add:${r.code}`,
      h('p', { class: 'cl-hint' }, `This removes ${r.label} from the list, recorded as opened in error.`),
      h('button', { class: 'btn btn-danger btn-small', type: 'button', 'data-cmd': 'ospeli_codes_close', 'data-test': 'confirm-remove',
        onclick: (e) => { e.currentTarget.disabled = true; ui.keepHeight.set(r.code, Math.round(e.currentTarget.closest('li')?.getBoundingClientRect().height || 0)); act('ospeli_codes_close', { code: r.code, reason: 'Opened in error' }, `${r.label}: removed (added by mistake)`, {
          onDone: () => { ui.removedNow.add(r.code); openPanels.delete(`undo-add:${r.code}`); } }); } }, `Yes, remove ${r.label}`));
  }
  // "Download this code's record" (#151 point 8): one CSV of the code's steps, ids and times only
  // (core/code-commands.js codeRecordCsv). The download is recorded in the audit trail (role, time,
  // code) before the file is handed over. Practice makes no file. Nothing is erased.
  function recordBox(r) {
    if (!mayRecord) return null;
    const save = async (e) => {
      const btn = e.currentTarget;
      if (ctx.core.practice) { ui.recordSaid.set(r.code, PRACTICE_REFUSED); draw(); return; }
      btn.disabled = true;
      try {
        // Read in only when a file is made: the queue's first screen does not need it (cold start).
        const { codeRecordCsv, CODE_RECORD_ACTION } = await import('../../core/code-commands.js');
        const file = await codeRecordCsv(await ctx.run('ospeli_codes_get', { code: r.code }), ctx.role);
        await ctx.core.record(ctx.role, CODE_RECORD_ACTION, r.code, { rows: file.rows });
        download(file.fileName, file.text, 'text/csv;charset=utf-8');
        ui.recordSaid.set(r.code, `Saved on this device: ${file.fileName}. Nothing was sent anywhere.`);
        ctx.toast(`${r.label}: record saved`);
      } catch (err) {
        ui.recordSaid.set(r.code, `Not saved. ${err instanceof CommandError ? err.message : couldNotSave(err)}`); // the runner's words, never the browser's (night list 3 item 1b)
      } finally { btn.disabled = false; draw(); }
    };
    return detailsBox('This code\'s record', 'code-record', `record:${r.code}`,
      h('p', { class: 'cl-hint' }, `One spreadsheet file (CSV) of ${r.label}'s steps: ids, steps, times and roles. No name and no typed text. It is saved on this device, and the audit trail records that you downloaded it.`),
      h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'code-record-download', onclick: save }, 'Download this code\'s record'),
      h('p', { class: 'cl-hint', role: 'status', 'data-test': 'code-record-status' }, ui.recordSaid.get(r.code) || ''));
  }
  function row(r) {
    const key = `book:${r.code}`;
    const long = r.waitingDays >= LONG_WAIT_DAYS;
    const done = ui.bookedNow.get(r.code);
    const removed = ui.removedNow.has(r.code);
    const head = h('div', { class: 'cl-row-text' },
      h('p', { class: 'cl-who' }, h('b', {}, r.label), h('span', {}, r.serviceWord), r.clash ? h('span', { class: 'chip cl-long', 'data-test': 'clash', title: 'Opened twice, on two devices that were not connected: it may be two people. Check both against your site\'s own list.' }, 'Opened twice: check your list') : null),
      h('p', { class: 'cl-state' }, h('b', { 'data-test': 'waited' }, cap(waitedWords(r.waitingDays))), long && !done && !removed ? h('span', { class: 'chip cl-long' }, 'Long wait') : null,
        r.appointments && !done ? h('span', { class: 'chip', ...(r.addedByMistake ? { 'data-test': 'added-by-mistake' } : {}) }, r.addedByMistake ? 'Added by mistake at the desk' : r.lastAttendedAt ? 'Seen before' : 'Missed or cancelled before') : null));
    const keep = (el) => { const px = ui.keepHeight.get(r.code); if (px) el.style.minHeight = `${px}px`; return el; };
    if (removed) return keep(h('li', { class: 'cl-ref is-done', 'data-code': r.code, 'data-service': r.service, 'data-state': 'removed' }, head, h('p', { class: 'cl-booked' }, 'Removed: added by mistake')));
    if (done) {
      return keep(h('li', { class: 'cl-ref is-booked', 'data-code': r.code, 'data-service': r.service, 'data-state': 'booked' }, head,
        h('div', { class: 'cl-row-act' }, h('p', { class: 'cl-booked', 'data-test': 'booked-now' }, `Booked: ${done.words}`), mistakeBooking(r, done.appointmentId, done.words))));
    }
    return h('li', { class: `cl-ref${long ? ' is-long' : ''}`, 'data-code': r.code, 'data-service': r.service, 'data-state': 'waiting' }, head,
      mayBook || mayClose || mayRecord ? h('div', { class: 'cl-row-act' },
        mayBook ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'aria-expanded': String(openPanels.has(key)), 'data-test': 'book-open',
          onclick: () => {
            const was = openPanels.has(key);
            for (const k of [...openPanels]) if (k.startsWith('book:')) openPanels.delete(k); // one Book panel open at a time
            if (!was) openPanels.add(key);
            draw();
          } }, openPanels.has(key) ? 'Close' : 'Book') : null,
        mayBook && openPanels.has(key) ? bookBox(r) : null,
        mistakeReferral(r), recordBox(r)) : null);
  }
  function draw() {
    if (!data) return;
    const rows = rowsFromList(data.codes.codes);
    for (const r of rows) ui.rows.set(r.code, r);
    // The waiting list's own order (the guide uses the same function), kept in place for this visit.
    const first = firstAppointmentList(rows);
    for (const r of first) if (!ui.order.includes(r.code)) ui.order.push(r.code);
    const still = new Set(first.map((r) => r.code));
    const shownFirst = ui.order.filter((c) => still.has(c) || ui.bookedNow.has(c) || ui.removedNow.has(c)).map((c) => ui.rows.get(c))
      .filter((r) => ui.service === 'all' || r.service === ui.service);
    const seen = rows.filter((r) => r.attended && !r.booked && (ui.service === 'all' || r.service === ui.service));
    const booked = rowsFromList(data.booked.codes).filter((r) => !ui.bookedNow.has(r.code) && (ui.service === 'all' || r.service === ui.service));
    const nowMs = Date.parse(data.asOf);
    const bookedRow = (r) => {
      const id = r.openAppointments[0];
      const at = data.at.get(id);
      const words = at ? slotWords(at.date, at.slotTime) : 'a later date';
      return h('li', { class: 'cl-ref is-booked', 'data-code': r.code, 'data-service': r.service, 'data-state': 'booked' },
        h('div', { class: 'cl-row-text' }, h('p', { class: 'cl-who' }, h('b', {}, r.label), h('span', {}, r.serviceWord), r.clash ? h('span', { class: 'chip cl-long', 'data-test': 'clash', title: 'Opened twice, on two devices that were not connected: it may be two people. Check both against your site\'s own list.' }, 'Opened twice: check your list') : null), h('p', { class: 'cl-booked' }, `Booked: ${words}`)),
        (at && at.atMs > nowMs) || mayRecord ? h('div', { class: 'cl-row-act' }, at && at.atMs > nowMs ? mistakeBooking(r, id, words) : null, recordBox(r)) : null);
    };
    const counts = (id) => (id === 'all' ? first.length : first.filter((r) => r.service === id).length);
    setKids(box,
      props.el,
      h('p', { class: 'cl-hint cl-note', 'data-test': 'order-note' }, 'Longest wait first, by wait only: Ospeli does not judge how urgent a referral is. Each referral gets a new number, and Ospeli cannot know whether two numbers are the same person. The counts are episodes, not people.'),
      h('p', { class: 'cl-hint cl-note', 'data-test': 'site-list' }, SITE_LIST_WORDS),
      mayOpen ? detailsBox('Add a new referral', 'open-referral-box', 'open-form', openForm()) : null,
      h('div', { class: 'chips cl-filter', role: 'group', 'aria-label': 'Which clinic' }, [['all', 'All clinics'], ...Object.entries(words)].map(([id, word]) => h('button', {
        class: 'chip-btn', type: 'button', 'aria-pressed': String(ui.service === id), 'data-filter': id,
        onclick: () => { ui.service = id; draw(); box.querySelector(`[data-filter="${id}"]`)?.focus(); } }, `${word.replace(/ clinic$/, '')} (${counts(id)})`))),
      h('section', { class: 'section', 'aria-labelledby': 'cl-first-h' }, h('h2', { id: 'cl-first-h' }, `Waiting for a first appointment (${shownFirst.filter((r) => still.has(r.code)).length})`),
        shownFirst.length ? h('ul', { class: 'cl-refs', 'data-test': 'waiting' }, shownFirst.map(row)) : h('p', { class: 'cl-empty' }, 'Nobody is waiting for a first appointment here.')),
      seen.length ? detailsBox(`Seen before, nothing booked (${seen.length})`, 'seen-before', 'seen-before', h('ul', { class: 'cl-refs' }, seen.map(row))) : null,
      booked.length ? detailsBox(`Booked (${booked.length})`, 'booked-list', 'booked-list', h('ul', { class: 'cl-refs' }, booked.map(bookedRow))) : null,
      h('p', { class: 'cl-hint' }, `"Long wait" marks ${LONG_WAIT_DAYS} days or more (an example setting, not a standard).`),
      mayBook ? null : h('p', { class: 'cl-hint', 'data-test': 'read-only' }, `${roleById(ctx.role)?.name || 'This role'} can see the list. Booking is for ${roleNames('ospeli_slots_book')}.`));
    if (ui.scrollTo) {
      const el = box.querySelector(`[data-test="waiting"] [data-code="${ui.scrollTo}"]`);
      if (el) { el.scrollIntoView({ block: 'center' }); ui.scrollTo = null; }
    }
  }
  return { el: box, load, draw };
}

// ---------------------------------------------------------------- Clinic day (outpatient manager)
// "Save today's backup" (panel call 16 Dec 2026, item 1): one tap saves the same file as the Data
// page's export. A reminder: nothing is saved without the tap, and it is not offered when the reminder
// is off (Data page) or on a site server; practice refuses it (saveBackupFile). The planner's Clinic
// day shows it once a clinic is finished; the front desk's queue at the end of its day (Lane B, 17 Dec).
async function readDayBackup(ctx) {
  const reminder = ctx.site || ctx.storage === 'site' ? null : await readReminder(ctx.core).catch(() => null);
  return reminder?.on ? readBackupAge(ctx.core).catch(() => null) : null;
}
function backupSaver(ctx, reload) {
  const saveBox = h('p', { class: 'meta', role: 'status', 'data-test': 'save-backup-status' });
  const card = (backup) => {
    const btn = h('button', { class: 'btn', type: 'button', 'data-test': 'save-backup', onclick: async () => {
      btn.disabled = true;
      try {
        const name = await saveBackupFile(ctx);
        if (name) { saveBox.textContent = `Saved: ${name}. Keep it off this phone too (a computer, or a drive the site keeps).`; ctx.toast('Today\'s backup saved'); }
      } catch (err) {
        saveBox.textContent = `The backup was not saved. ${couldNotSave(err)}`; // never the browser's words (night list 2 item 3)
      } finally { await reload(); }
    } }, 'Save today\'s backup');
    return h('section', { class: 'card cl-backup', 'data-test': 'clinic-close-backup', 'aria-labelledby': 'cl-backup-h' },
      h('h2', { id: 'cl-backup-h' }, 'Clinic finished: save today\'s backup'),
      h('p', { 'data-test': 'backup-age' }, backup.text.replace(/ Export a copy on the Data page (today|before the day ends)\./, '')),
      h('p', { class: 'cl-hint' }, 'One file with the site\'s set-up, the clinic taps and the audit trail, saved on this phone: the same file as Export on the Data page. Walks are not in this export; use the walks file or Download CSV.'),
      h('div', { class: 'actions' }, btn), saveBox);
  };
  return { card };
}

function summaryScreen(ctx) {
  const box = h('div', { class: 'cl-summary' });
  const ui = { offset: 0, today: null, month: null, cancelReason: new Map(), closed: new Map() }; // closed: sessionId -> rows closed during this visit; month: the measures' month (#403), null for the day
  // #451: #/clinics/summary/<date> (the handover's and Now's "still open" link) opens that day once.
  let askedDay = /^\d{4}-\d{2}-\d{2}$/.test(ctx.rest?.[1] || '') ? ctx.rest[1] : null;
  let data = null;
  const props = proposals(ctx, 'summary');
  const mayPlan = can(ctx.role, 'ospeli_slots_session_change');
  const mayBook = can(ctx.role, 'ospeli_slots_book');
  // #487: "Fill N empty" leads to the waiting list; a role without that screen (the clinic nurse) is not offered it.
  const mayFill = mayBook && screensFor(ctx.role).includes('referrals');
  const mayStep = can(ctx.role, 'ospeli_slots_step');
  const mayCorrect = can(ctx.role, 'ospeli_slots_step_correct');
  const load = async () => {
    if (!ui.today) ui.today = (await ctx.run('ospeli_clinics_day_summary', { format: 'short', limit: 1 })).date;
    if (askedDay) { ui.offset = Math.round((Date.parse(`${askedDay}T00:00:00Z`) - Date.parse(`${ui.today}T00:00:00Z`)) / 864e5); askedDay = null; }
    data = await ctx.run('ospeli_clinics_day_summary', { date: addDays(ui.today, ui.offset), days: 28, limit: 200, ...(ui.month ? { month: ui.month } : {}) });
    // What the all-sites column is counted from on this device (#398): a phone on its own says so.
    data.scope = data.siteMeasures?.both ? await scopeFor(ctx, { day: data.siteMeasures.date }).catch(() => null) : null;
    // The backup reminder (panel call 16 Dec 2026): on a phone with no site server, with the site's own set-up.
    data.backup = await readDayBackup(ctx);
    draw();
    await props.load();
  };
  const act = runner(ctx, load);

  function cancelFlow(c) {
    const open = c.open || [];
    const here = open.filter((a) => a.state !== 'booked');
    const moves = c.moves || [];
    const reason = ui.cancelReason.get(c.sessionId) || null;
    // While the cancel list is open, "Fill N empty" is not offered on the same clinic.
    const wasOpen = openPanels.has(`cancel:${c.sessionId}`);
    const box_ = detailsBox('Cancel this clinic', 'cancel-clinic', `cancel:${c.sessionId}`,
      open.length ? [
        h('p', {}, h('b', {}, `${open.length} still booked. Move or cancel each one first, so nobody vanishes from a list.`)),
        h('p', { class: 'cl-hint', 'data-test': 'tell-patient' }, 'Tell each patient by your usual means: Ospeli sends no messages.'),
        h('p', { class: 'cl-hint' }, `Each booking is offered its own free slot in this clinic's service, at least ${data.picks.moveNoticeHours} hours from now (an example setting, not a standard) and not before its own date.`),
        here.length ? h('p', { class: 'cl-hint' }, `${here.length} already here (${here.map((a) => a.label).join(', ')}): finish their visit, or record that they left, on the queue.`) : null,
        h('ul', { class: 'cl-moves', 'data-test': 'move-list' }, moves.map((a) => {
          const to = a.moveTo;
          return h('li', { 'data-appointment': a.appointmentId, 'data-move': to ? `${to.sessionId} ${to.slotTime}` : 'none' },
            h('p', {}, h('b', {}, `${a.slotTime} ${a.label}`)),
            h('div', { class: 'cl-reasons' },
              to ? h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': 'ospeli_slots_move', 'data-test': 'move',
                onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_slots_move', { appointmentId: a.appointmentId, sessionId: to.sessionId, slotTime: to.slotTime, expectedState: 'booked' }, `${a.label} moved to ${slotWords(to.date, to.slotTime)}`); } },
              `Move to ${slotWords(to.date, to.slotTime)}`) : h('span', { class: 'cl-hint', 'data-test': 'no-move' }, 'No free slot in this clinic to move to: cancel only.'),
              h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_slots_cancel', 'data-test': 'cancel-booking',
                onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_slots_cancel', { appointmentId: a.appointmentId, by: 'site', reason: data.picks.cancelForSession, expectedState: 'booked' }, `${a.label}: booking cancelled`); } }, 'Cancel booking')));
        })),
      ] : [
        h('p', { class: 'cl-hint' }, 'Nobody is booked. Why is it cancelled?'),
        h('div', { class: 'cl-reasons' }, data.picks.sessionChange.map((r) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(reason === r), 'data-reason': r,
          onclick: () => { ui.cancelReason.set(c.sessionId, r); draw(); } }, r))),
        h('button', { class: 'btn btn-danger btn-small', type: 'button', 'data-cmd': 'ospeli_slots_session_change', 'data-test': 'cancel-session', disabled: !reason,
          onclick: () => act('ospeli_slots_session_change', { sessionId: c.sessionId, change: 'cancelled', reason, expectedState: c.state }, `${c.name}: cancelled (${reason?.toLowerCase()})`) },
        reason ? 'Cancel the clinic' : 'Pick a reason first'),
      ]);
    box_.addEventListener('toggle', () => { if (box_.open !== wasOpen) draw(); });
    return box_;
  }
  // After the clinic's end: each appointment still booked, waiting or in is closed with the shared
  // commands before the clinic is finished (state held), so nobody is left open on a list.
  // A row closed during this visit stays where it was, greyed with what was recorded, so the next
  // patient's buttons never slide up under the finger. #144: a Left or Seen, no times closed here keeps an
  // Undo while the shared command allows it (today, this phone, before the clinic is finished).
  function closeOut(c) {
    const kept = ui.closed.get(c.sessionId) || new Map();
    if (!c.ended || !(c.state === 'planned' || c.state === 'reduced') || (!c.open?.length && !kept.size)) return null;
    const openIds = new Set(c.open.map((a) => a.appointmentId));
    const pastDay = !!(c.date && ui.today && c.date < ui.today);
    const rows = [...c.open, ...[...kept.values()].filter((a) => !openIds.has(a.appointmentId))].sort((x, y) => (x.slotTime < y.slotTime ? -1 : x.slotTime > y.slotTime ? 1 : x.appointmentId < y.appointmentId ? -1 : 1));
    const undoClose = (a) => {
      const undo = a.closedWords === data.picks.leftReason ? 'left' : a.closedWords === data.picks.noTimesName ? 'seen-no-times' : null;
      if (!undo || !mayCorrect || !(c.undoCloses || []).includes(a.appointmentId)) return null;
      // Behind "Closed by mistake?", as on the queue, so a second tap on the spot just closed undoes nothing.
      return detailsBox('Closed by mistake?', 'wrong-closed', `unclose:${a.appointmentId}`,
        h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_slots_step_correct', 'data-undo': undo, 'data-test': `undo-${undo}`,
          onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_slots_step_correct', { appointmentId: a.appointmentId, undo, expectedState: undo === 'left' ? 'cancelled' : 'finished' }, `${a.label}: close undone`, {
            onDone: () => { kept.delete(a.appointmentId); openPanels.delete(`unclose:${a.appointmentId}`); }, onError: (err) => { if (err.code === 'conflict') { ctx.toast(`Not undone: ${err.message}`); return true; } return false; } }); } }, `Undo ${a.closedWords}`));
    };
    const remember = (e, a, words) => { if (!ui.closed.has(c.sessionId)) ui.closed.set(c.sessionId, kept); kept.set(a.appointmentId, { ...a, closedWords: words, px: Math.round(e.currentTarget.closest('li')?.getBoundingClientRect().height || 0) }); };
    const step = (a, s, label, extra = {}) => h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_slots_step', 'data-step': s, ...extra.attrs,
      onclick: (e) => { remember(e, a, label); e.currentTarget.disabled = true; act('ospeli_slots_step', { appointmentId: a.appointmentId, step: s, expectedState: a.state, ...(extra.reason ? { reason: extra.reason } : {}) }, `${a.label}: ${label.toLowerCase()}`); } }, label);
    // The hints read every row shown, closed here or not, so none vanishes and moves the list up.
    return h('section', { class: 'cl-close', 'data-test': 'close-out' },
      h('p', {}, h('b', {}, !c.open.length ? 'All closed: the clinic can be finished.'
        : c.open.every((a) => a.elsewhere) ? `Still open (${c.open.length}): added on another phone, so that desk closes ${c.open.length === 1 ? 'it' : 'them'}.`
        : `Still open (${c.open.length}): close each one${c.open.some((a) => a.elsewhere) ? ' added on this phone' : ''}, then finish the clinic.`)),
      rows.length && mayStep ? h('p', { class: 'cl-hint', 'data-test': 'identity' }, IDENTITY_WORDS) : null,
      // #144 (panel 28 Dec item 4): seen but never marked Arrived is closed here straight from booked, on the
      // day or a later one, with no arrival time; so no link to the queue (#155) and no false missed appointment.
      // #144: offered (and so explained) only from the booked time, when the shared command takes it (mayNoTimes).
      rows.some((a) => !a.elsewhere && a.state === 'booked' && a.mayNoTimes) ? h('p', { class: 'cl-hint', 'data-test': 'seen-not-arrived' },
        `Seen${pastDay ? ` on ${shortDate(c.date)}` : ''} but never marked Arrived? Do not record a missed appointment: "${data.picks.noTimesName}" closes the visit as attended, with no arrival, call or finish time.`) : null,
      rows.some((a) => !a.elsewhere && a.state === 'called') ? h('p', { class: 'cl-hint', 'data-test': 'late-finish' }, 'A Finished tapped now is recorded at this time, after the clinic\'s end, so the overrun figure will include it.') : null,
      // #456 r11: these hints are for rows closed here; a row added on another phone has no buttons to explain.
      // #455: a patient already called in keeps the call time when closed this way, so their wait stays in the
      // figures; only the finish is missing. The hint says so for called-in rows, never that the wait is left out.
      rows.some((a) => !a.elsewhere && a.state === 'arrived') ? h('p', { class: 'cl-hint', 'data-test': 'not-tapped' }, `Seen, not every step tapped? "${data.picks.noTimesName}" closes the visit as attended with no call or finish time. The start, wait and overrun figures leave it out and say how many.`,
        rows.some((a) => a.state === 'called') ? ` For a patient already called in, the call time stays: their wait still counts, and only the overrun figure leaves the finish out.` : '')
        : rows.some((a) => a.state === 'called') ? h('p', { class: 'cl-hint', 'data-test': 'not-tapped' }, `Called in but Finished not tapped? "${data.picks.noTimesName}" closes the visit as attended. The call time stays, so their wait to be seen still counts; only the overrun figure leaves the finish out and says how many.`) : null,
      h('ul', { class: 'cl-moves' }, rows.map((a) => (!openIds.has(a.appointmentId) ? keepPx(h('li', { class: 'is-done', 'data-appointment': a.appointmentId, 'data-state': 'closed', 'data-test': 'closed-here' },
        h('p', {}, h('b', {}, `${a.slotTime ?? 'Walk-in'} ${a.label}`), ` · Closed: ${a.closedWords}`), undoClose(a)), a.px) : h('li', { 'data-appointment': a.appointmentId, 'data-state': a.state },
        h('p', {}, h('b', {}, `${a.slotTime ?? 'Walk-in'} ${a.label}`), ` · ${a.stateName}`),
        // #456: added on another phone (its weekly file): only that phone closes it, so two different
        // closes never both stand. No close buttons here; nothing is closed for anyone.
        a.elsewhere ? h('p', { class: 'cl-hint', 'data-test': 'ask-desk' }, ASK_DESK_ROW)
        : mayStep ? h('div', { class: 'cl-reasons' },
          a.state === 'called' ? step(a, 'finished', 'Finished (recorded now, late)') : null,
          (a.state === 'arrived' || a.state === 'called') && a.mayNoTimes ? step(a, 'seen-no-times', data.picks.noTimesName, { attrs: { 'data-test': 'seen-no-times' } }) : null,
          a.state === 'arrived' ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_slots_cancel',
            onclick: (e) => { remember(e, a, 'Left before being seen'); e.currentTarget.disabled = true; act('ospeli_slots_cancel', { appointmentId: a.appointmentId, by: 'patient', reason: data.picks.leftReason, expectedState: 'arrived' }, `${a.label}: left before being seen`); } }, 'Left before being seen') : null,
          a.state === 'booked' && a.mayMarkMissed ? data.picks.missedReasons.map((r) => step(a, 'no-show', `Missed appointment: ${r.toLowerCase()}`, { reason: r, attrs: { 'data-reason': r } })) : null,
          a.state === 'booked' && a.mayNoTimes ? step(a, 'seen-no-times', data.picks.noTimesName, { attrs: { 'data-test': 'seen-no-times' } }) : null) // #144: last, never the first tap; from the booked time
          : h('p', { class: 'cl-hint' }, `Closed by ${roleNames('ospeli_slots_step')}.`))))));
  }
  function clinicCard(c) {
    // With patients closed as "Seen, no times", the start figure may be later than the truth and the end
    // figure is only the earliest the clinic can have ended: the words say which way they lean.
    // #371: with late starts off at this site, nothing about the start against the planned start.
    const lateOn = data.lateStartsOn !== false;
    const startWords = !lateOn ? null : c.firstCalledMinutes == null ? (c.noTimes ? 'No call time recorded.' : 'Nobody called yet.')
      : c.firstCalledAtMost ? (c.firstCalledMinutes <= 0 ? 'First recorded call on time.' : `First recorded call ${fmtWait(c.firstCalledMinutes)} after the start; the first patient may have been seen sooner.`)
      : c.firstCalledMinutes <= 0 ? 'First patient called on time.' : `First patient called ${fmtWait(c.firstCalledMinutes)} after the start.`;
    // #144 point 4: the first booked patients missed or came late, so nobody was here at the start. The start
    // figure stays the headline; beside it, the first call against the first arrival, so the clinic is not blamed alone.
    const fromArrival = lateOn && c.nobodyHereAtStart && c.firstCalledMinutes > 0 && c.firstCalledFromArrivalMinutes != null
      ? h('span', { 'data-test': 'start-from-arrival' }, Math.round(c.firstCalledFromArrivalMinutes) <= 0 ? ' Nobody had arrived by the start; the first patient was called as soon as one arrived.'
        : ` Nobody had arrived by the start; the first patient was called ${fmtWait(c.firstCalledFromArrivalMinutes)} after the first arrival.`) : null;
    const endWords = c.overrunMinutes == null ? null
      : c.overrunAtLeast ? (c.overrunMinutes > 0 ? `Last recorded finish ${fmtWait(c.overrunMinutes)} after the planned end, at least.` : 'Last recorded finish by the planned end; the clinic may have ended later.')
      : c.overrunMinutes > 0 ? `Last patient finished ${fmtWait(c.overrunMinutes)} after the planned end.` : 'Finished by the planned end.';
    const trust = [c.noTimes ? `${c.noTimes} seen with no times (${data.picks.noTimesName}): left out of the end figure${lateOn ? ', and of the start figure when never called in' : ''}.` : null,
      c.corrections ? `${c.corrections} ${c.corrections === 1 ? 'step' : 'steps'} undone as marked by mistake.` : null].filter(Boolean);
    const open = c.state === 'planned' || c.state === 'reduced';
    const usedOf = [c.missed ? `missed ${c.missed}` : null, c.leftBeforeSeen ? `left before being seen ${c.leftBeforeSeen}` : null].filter(Boolean);
    // #185: short-notice cancellations, their own count: on the clinic's own day, before arrival, by the site and by the patient.
    const od = c.cancelledOnTheDay || { total: 0, bySite: 0, byPatient: 0 };
    const onDay = h('p', { class: 'cl-hint', 'data-test': 'cancelled-on-day' }, h('b', {}, `Cancelled on the day: ${od.total}`),
      od.total ? ` (by the site ${od.bySite}, by the patient ${od.byPatient})` : '',
      '. Bookings cancelled on the clinic\'s own date, by the site or by the patient, before the patient arrived; bookings made in error are left out.');
    return h('li', { class: `card cl-day st-${c.state}`, 'data-session': c.sessionId, 'data-service': c.service, 'data-state': c.state },
      h('div', { class: 'cl-day-head' }, h('h3', {}, c.name), h('span', { class: `chip cl-sst st-${c.state}` }, c.stateName)),
      h('p', { class: 'cl-hint' }, `${c.start} to ${c.end}${c.reason ? ` · ${c.state === 'cancelled' ? 'Cancelled' : 'Reduced'}: ${c.reason}` : ''}`),
      c.state === 'cancelled' ? (od.total ? onDay : null) : [
        // The figures add up: used + empty = offered.
        h('dl', { class: 'cl-figs', 'data-test': 'day-figures' },
          [['Used', c.used], ['Empty', c.empty], ['Offered', c.capacity]].map(([k, v]) => h('div', { 'data-fig': k.toLowerCase() }, h('dt', {}, k), h('dd', {}, String(v ?? 0))))),
        h('p', { class: 'cl-sum', 'data-test': 'day-sum' }, `Used ${c.used}${usedOf.length ? ` (of which ${usedOf.join(', ')})` : ''} + empty ${c.empty} = ${c.capacity} offered${c.templateSlots !== c.capacity ? ` (${c.templateSlots} in the template, reduced)` : ' (as in the template)'}.`),
        c.cancelled ? h('p', { class: 'cl-hint', 'data-test': 'day-cancelled' }, `Bookings cancelled: ${c.cancelled}. A cancelled booking's slot is either empty again or refilled by another booking, so it is counted there.`) : null,
        onDay,
        // #144 point 5: bookings a person put here from another clinic's list, on purpose (counted per clinic and day).
        c.otherService ? h('p', { class: 'cl-hint', 'data-test': 'other-service-count' }, `Booked here from another clinic's list, on purpose: ${c.otherService}.`) : null,
        // #475: a visit closed one way here and another way on another phone: say which close is kept.
        (c.twoCloses || []).length ? h('p', { class: 'cl-hint', 'data-test': 'two-closes' }, h('b', {}, c.twoCloses.map((x) => twoClosesWords({ label: x.label, kept: x.kept, other: x.other,
          keptWhen: x.keptDate && x.keptClock ? slotWords(x.keptDate, x.keptClock) : '', otherWhen: x.otherDate && x.otherClock ? slotWords(x.otherDate, x.otherClock) : '' })).join(' '))) : null,
        // #454: a past day is not a guest still waiting: say what was left open at the day's end.
        ui.offset < 0 ? h('p', { 'data-test': 'waiting-now' }, c.openCount ? h('b', {}, `Still open at the end of the day: ${c.openCount}: ${c.neverCalledCount === c.openCount ? `${c.neverCalledCount} never called in` : `${c.neverCalledCount || 'none'} never called in, ${c.openCount - (c.neverCalledCount || 0)} called in and not finished`}.`) : 'Nothing left open at the end of the day.')
          : h('p', { 'data-test': 'waiting-now' }, c.counts.waiting ? h('b', {}, `Waiting now: ${c.counts.waiting}, longest ${c.counts.longestWaitSec != null ? minWords(c.counts.longestWaitSec) : fmtWait(c.counts.longestWaitMinutes)} ${SINCE_ARRIVING}.`) : 'Nobody waiting now.', ` ${c.counts.toCome} still to come.`),
        startWords || endWords ? h('p', { class: 'cl-hint', 'data-test': 'start-end' }, startWords, fromArrival, endWords ? `${startWords ? ' ' : ''}${endWords}` : '') : null,
        trust.length ? h('p', { class: 'cl-hint', 'data-test': 'no-times-count' }, trust.join(' ')) : null,
        closeOut(c),
        h('div', { class: 'cl-reasons' },
          c.empty && mayFill && open && !c.ended && !openPanels.has(`cancel:${c.sessionId}`) ? h('a', { class: 'btn btn-small', href: `#/clinics/referrals/${c.service}`, 'data-test': 'fill-empty' }, `Fill ${c.empty} empty from the waiting list`) : null,
          mayPlan && c.mayMarkHeld ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_slots_session_change', 'data-test': 'mark-held',
            onclick: () => act('ospeli_slots_session_change', { sessionId: c.sessionId, change: 'held', expectedState: c.state }, `${c.name}: clinic finished`) }, 'Finish clinic') : null),
        mayPlan && open && !c.ended ? cancelFlow(c) : null,
      ]);
  }
  // #403: the measures for the day shown, or for a chosen month (the monthly report's and the owner's
  // CSV's month: by default the report's own), so a person can check the file against this screen.
  function measuresPick() {
    if (!ui.today) return null;
    const at = `${ui.today}T12:00:00Z`; // the site's today, read on its own calendar
    const choices = monthChoices(at, 0, 12);
    const pick = h('select', { id: 'cl-sm-month', 'data-test': 'sm-month', onchange: (e) => { ui.month = e.target.value; load(); } },
      choices.map((c) => new Option(c.label, c.month, false, c.month === ui.month)));
    return h('div', { class: 'cl-sm-pick' },
      h('div', { class: 'chips cl-filter', role: 'group', 'aria-label': 'Measures for' },
        h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(!ui.month), 'data-test': 'sm-for-day', onclick: () => { if (ui.month) { ui.month = null; load(); } } }, 'The day'),
        h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(!!ui.month), 'data-test': 'sm-for-month', onclick: () => { if (!ui.month) { ui.month = defaultMonth(at, 0); load(); } } }, 'A month')),
      ui.month ? h('p', { class: 'cl-sm-month' }, h('label', { for: 'cl-sm-month' }, 'Month'), pick) : null);
  }
  // "Save today's backup" at clinic close (panel call 16 Dec 2026, item 1): once a clinic of today is
  // finished, one tap saves the same file as the Data page's export (backupSaver, above).
  const saver = backupSaver(ctx, () => load());
  function backupCard() {
    if (!data.backup || ui.offset !== 0 || !data.clinics.some((c) => c.state === 'held')) return null;
    return saver.card(data.backup);
  }
  function draw() {
    if (!data) return;
    const n = data.counts;
    const days = [[-1, 'Yesterday'], [0, 'Today'], [1, 'Tomorrow']];
    setKids(box,
      props.el,
      h('div', { class: 'cl-counts', 'data-test': 'summary-counts' },
        h('div', { class: 'stat', 'data-count': 'clinics' }, h('span', {}, 'Clinics'), h('b', {}, String(n.clinics)), h('span', {}, n.cancelled ? `${n.cancelled} cancelled` : n.reduced ? `${n.reduced} reduced` : 'none cancelled')),
        h('div', { class: 'stat', 'data-count': 'waiting' }, h('span', {}, 'Waiting now'), h('b', {}, String(n.waitingNow)), h('span', {}, 'in the clinics')),
        h('div', { class: 'stat', 'data-count': 'empty' }, h('span', {}, 'Empty slots'), h('b', {}, String(n.emptySlots)), h('span', {}, `${n.referralsWaiting} referrals waiting`))),
      h('div', { class: 'chips cl-filter', role: 'group', 'aria-label': 'Which day' }, days.map(([o, word]) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(ui.offset === o), 'data-day': String(o),
        onclick: () => { ui.offset = o; load(); } }, word))),
      backupCard(),
      h('section', { class: 'section', 'aria-labelledby': 'cl-days-h' }, h('h2', { id: 'cl-days-h' }, `Clinics on ${shortDate(data.date)}`),
        data.clinics.length ? h('ul', { class: 'cl-days', 'data-test': 'clinics' }, data.clinics.map(clinicCard)) : h('p', { class: 'cl-empty' }, 'No clinic is planned on this day.')),
      // P18 measures below the day's clinics: the manager's first screen starts with today's clinics (app-clinics).
      siteMeasuresCard(data.siteMeasures, data.scope, measuresPick()),
      siteWeeksCard(data.siteWeeks, data.lateStartsOn !== false),
      guideCard(ctx, data.guide, act),
      waitLimitCard(ctx, data.picks, act),
      lateStartsCard(ctx, data.picks, act),
      kpiSection(data),
      visitWordsBlock(h, { card: true }),
      laterBox(data.planned),
      h('p', { class: 'card meta notice', 'data-test': 'not-for' }, data.note));
  }
  return { el: box, load, draw };
}

// P18 (#355): the day's four clinic measures per site and for both sites (core/clinic-measures.js). For the
// manager; counts clinics and visits, never a person.
function siteMeasuresCard(m, scope = null, pick = null) {
  if (!m?.sites?.length) return null;
  const month = !!m.month; // #403: a chosen month, with patients seen as the report and the CSV count them
  const late = !m.lateStartsOff; // #371: off at this site, no late-start row, one plain line instead
  const cols = [...m.sites, ...(m.both ? [{ id: 'both', name: allSitesName(m.sites.length, scope), ...m.both }] : [])];
  const margins = [...new Set(m.sites.map((s) => s.lateMarginMinutes))];
  return h('section', { class: 'card cl-sm', 'data-test': 'site-measures', 'aria-labelledby': 'cl-sm-h' },
    h('h2', { id: 'cl-sm-h' }, `Clinic measures, ${month ? m.label : shortDate(m.date)}`),
    pick,
    month ? h('p', { class: 'cl-hint', 'data-test': 'sm-month-note' }, `The whole of ${m.label}: the same month and figures as the one-page monthly report and the owner's CSV (Data).`) : null,
    scope ? h('p', { class: scope.label ? 'cl-sm-scope' : 'cl-hint', 'data-test': 'sm-scope' }, scope.words) : null,
    h('div', { class: 'cl-sm-grid' }, cols.map((c) => {
      const w = measureWords(c);
      return h('div', { class: 'cl-sm-col', 'data-site': c.id },
        h('h3', {}, c.name),
        h('dl', {},
          [[WAIT_TO_BE_SEEN, w.wait, 'wait', c.seen ? `Median of ${c.seen} ${c.seen === 1 ? 'patient' : 'patients'} called in.${c.underMinute ? ` ${underMinuteWords(c.underMinute, c.seen)}` : ''}${c.arrivedEarlier ? ` ${arrivedEarlierWords(c.arrivedEarlier, c.seen)}` : ''}${c.offline ? ` ${offlineWords(c.offline, c.offlineUnsure, c.seen)}` : ''}${c.clockCrossed ? ` ${clockCrossedWords(c.clockCrossed, c.seen)}` : ''}` : null], ['Missed appointments', w.missed, 'missed'], ['Left before being seen', w.leftUnseen, 'left'], ...(late ? [['Late clinic starts', w.lateStarts, 'late', c.lateStarts ? `${w.lateStartsNobodyHere} with nobody waiting at the start.` : null]] : []), ...(month ? [['Patients seen', String((c.seen || 0) + (c.noTimes || 0)), 'seen']] : []),
            ...(c.longWait ? [['Long-wait check-in', c.longWait.words, 'long-wait']] : [])]
            .map(([k, v, id, sub]) => h('div', { 'data-measure': id }, h('dt', {}, k, sub ? h('span', { class: 'cl-hint cl-sm-sub', 'data-test': 'sm-sub' }, sub) : null), h('dd', {}, v)))),
        c.noTimes ? h('p', { class: 'cl-hint', 'data-test': 'sm-no-times' }, `${c.noTimes} seen with no times, left out of the wait.`) : null);
    })),
    late ? null : h('p', { class: 'cl-hint', 'data-test': 'sm-late-off' }, LATE_STARTS_OFF),
    h('p', { class: 'cl-hint', 'data-test': 'sm-how' }, `${WAIT_TO_BE_SEEN}: from arriving to first being called in, the same as on a walk; not from the booked time. ${LATE_TAP_WORDS}${late ? ` Late clinic start: the first patient called more than ${margins.length === 1 ? `${margins[0]} min` : 'the site\'s set minutes'} after the clinic's planned start (an example setting; each site can set its own). "With nobody waiting at the start": of those, the clinics whose first patient arrived after the planned start.` : ''} Long-wait check-in: patients who waited past the site's long-wait limit, and of them how many were spoken to ("${CHECK_IN_WORDS}" tapped while they waited). Counts clinics, never a person.`));
}

// #411: the same four measures for each of the last 4 weeks, one small table per site and one for both,
// the week a change was marked on a walk map said in words. Counts clinics and visits, never a person.
function siteWeeksCard(sw, late = true) {
  if (!sw?.sites?.length || !sw.weeks?.length) return null;
  const cols = [...sw.sites, ...(sw.sites.length > 1 ? [{ id: 'both', name: sw.sites.length === 2 ? 'Both sites' : 'All sites' }] : [])];
  const of = (w, id) => (id === 'both' ? w.both : w.bySite[id]);
  const mins = (sec) => (sec == null ? '–' : String(Math.round(sec / 60)));
  const anyGap = sw.weeks.some((w) => cols.some((c) => of(w, c.id)?.waitToBeSeenMedianSec == null));
  const changes = sw.weeks.flatMap((w) => w.changes.map((c) => `${c.title}, ${shortDate(c.day)} (week ${w.n})`));
  return h('section', { class: 'card cl-sw', 'data-test': 'site-weeks', 'aria-labelledby': 'cl-sw-h' },
    h('h2', { id: 'cl-sw-h' }, sw.weeks.length === 1 ? 'Clinic measures, this week' : `Clinic measures, last ${sw.weeks.length} weeks`),
    h('p', { class: 'cl-hint' }, `Each week starts on Monday. Week ${sw.weeks.length} is the latest, from ${shortDate(sw.weeks.at(-1).fromDay)} to now.${sw.weeks.length < 4 ? ' Weeks before the first clinic on this phone are left out.' : ''}`),
    h('div', { class: 'cl-sw-grid' }, cols.map((c) => h('table', { class: 'cl-sw-table', 'data-site': c.id },
      h('caption', {}, c.name),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Week'), h('th', { scope: 'col' }, h('abbr', { title: `${WAIT_TO_BE_SEEN}, median, minutes` }, 'Wait'), h('span', { class: 'cl-sw-day' }, 'min')), h('th', { scope: 'col' }, 'Missed'), h('th', { scope: 'col' }, 'Left unseen'), late ? h('th', { scope: 'col' }, 'Late starts') : null)),
      h('tbody', {}, sw.weeks.map((w) => {
        const m = of(w, c.id) || {};
        const changed = w.changes.length > 0;
        return h('tr', { 'data-week': String(w.n), 'data-change': String(changed), class: changed ? 'cl-sw-changed' : null },
          h('th', { scope: 'row' }, h('span', {}, String(w.n)), h('span', { class: 'cl-sw-day' }, shortDate(w.fromDay).replace(/^\S+ /, '')), changed ? h('span', { class: 'cl-sw-mark' }, 'Change') : null),
          h('td', { 'data-measure': 'wait' }, mins(m.waitToBeSeenMedianSec)),
          h('td', { 'data-measure': 'missed' }, String(m.missed ?? 0)),
          h('td', { 'data-measure': 'left' }, String(m.leftUnseen ?? 0)),
          late ? h('td', { 'data-measure': 'late' }, String(m.lateStarts ?? 0)) : null);
      }))))),
    h('p', { class: 'cl-hint', 'data-test': 'sw-change' }, changes.length ? `Change marked on a walk map: ${changes.join('; ')}. Weeks before it are before the change.` : 'No change is marked on a walk map in these weeks.'),
    anyGap ? h('p', { class: 'cl-hint' }, '– : not enough data yet (nobody called in that week).') : null,
    h('p', { class: 'cl-hint' }, `Wait: ${WAIT_TO_BE_SEEN.toLowerCase()}, the median in minutes. Left unseen: left before being seen.${late ? ' Late starts: clinics, never a person.' : ''} The same measures as above, counted the same way. The month's file on the Data page has these weeks too.`));
}

function guideCard(ctx, g, act) {
  const mayToggle = can(ctx.role, 'ospeli_clinics_guide_set');
  return h('section', { class: 'card cl-guide', 'data-test': 'guide', 'data-on': String(g.on), 'aria-labelledby': 'cl-guide-h' },
    h('div', { class: 'cl-guide-head' }, h('h2', { id: 'cl-guide-h' }, 'Guide'),
      mayToggle ? h('button', { class: 'btn btn-ghost btn-small cl-switch', type: 'button', 'aria-pressed': String(g.on), 'data-cmd': 'ospeli_clinics_guide_set', 'data-test': 'guide-switch',
        onclick: () => act('ospeli_clinics_guide_set', { on: !g.on }, `Guide ${g.on ? 'off' : 'on'}`) }, g.on ? 'Guide on: switch off' : 'Guide off: switch on') : null),
    g.on ? [
      h('p', { class: 'cl-hint' }, 'Fixed rules, not AI. They suggest; you decide. Nothing changes until you tap.'),
      g.suggestions.length ? h('ul', { class: 'cl-sugg' }, g.suggestions.map((s) => h('li', { 'data-rule': s.rule, 'data-test': 'suggestion' },
        h('p', {}, h('b', {}, s.text)), h('p', { class: 'cl-hint' }, s.why),
        s.actions.length ? h('div', { class: 'cl-reasons' }, s.actions.map((a) => (can(ctx.role, a.command)
          ? h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': a.command, 'data-test': 'follow', onclick: (e) => { e.currentTarget.disabled = true; act(a.command, a.input, `Booked: ${a.label.replace(/^Book /, '')}`); } }, a.label)
          : h('p', { class: 'cl-hint' }, `${a.label}: ${roleNames(a.command)}.`)))) : null,
        h('details', { class: 'cl-def' }, h('summary', {}, 'Why this rule'), h('p', {}, s.basis)))))
        : h('p', { class: 'empty-state', 'data-test': 'no-suggestion' }, 'Nothing to suggest now. A suggestion shows here when a rule finds something to do.'),
    ] : h('p', { 'data-test': 'guide-off' }, 'The guide is off. The queue, the waiting list, booking and the measures work the same.'),
    mayToggle ? null : h('p', { class: 'cl-hint' }, `${roleNames('ospeli_clinics_guide_set')} can switch the guide on or off.`));
}

// #339: the site's own long-wait limit, set where the clinic settings live. Picks only, no typed text.
// #394: "Off" beside the minute picks switches the prompt off for the site (null: Off).
function waitLimitCard(ctx, picks, act) {
  if (!picks?.waitLimitPicks) return null;
  const may = can(ctx.role, 'ospeli_clinics_wait_limit_set');
  const now = picks.waitLimitMinutes;
  const off = now == null;
  return h('section', { class: 'card cl-guide', 'data-test': 'wait-limit', 'data-off': String(off), 'aria-labelledby': 'cl-limit-h' },
    h('h2', { id: 'cl-limit-h' }, 'Long-wait check-in'),
    h('p', {}, h('b', {}, `Now: ${off ? 'Off' : fmtWait(now)}.`), ` ${picks.waitLimitNote}`),
    may ? h('div', { class: 'chips cl-filter', role: 'group', 'aria-label': 'Long-wait limit' },
      h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(off), 'data-minutes': 'off', 'data-cmd': 'ospeli_clinics_wait_limit_set',
        onclick: () => { if (!off) act('ospeli_clinics_wait_limit_set', { off: true }, 'Long-wait check-in: Off'); } }, 'Off'),
      [...new Set([...picks.waitLimitPicks, ...(off ? [] : [now])])].sort((a, b) => a - b).map((m) => h('button', {
      class: 'chip-btn', type: 'button', 'aria-pressed': String(m === now), 'data-minutes': String(m), 'data-cmd': 'ospeli_clinics_wait_limit_set',
      onclick: () => { if (m !== now) act('ospeli_clinics_wait_limit_set', { minutes: m }, `Long-wait limit: ${fmtWait(m)}`); } }, fmtWait(m))))
      : h('p', { class: 'cl-hint' }, `${roleNames('ospeli_clinics_wait_limit_set')} can change it.`));
}

// #371: late clinic starts, on or off for the site. At a small clinic one session or room is often one doctor.
function lateStartsCard(ctx, picks, act) {
  if (typeof picks?.lateStartsOn !== 'boolean') return null;
  const may = can(ctx.role, 'ospeli_clinics_late_starts_set');
  const on = picks.lateStartsOn;
  return h('section', { class: 'card cl-guide', 'data-test': 'late-starts', 'data-on': String(on), 'aria-labelledby': 'cl-late-h' },
    h('h2', { id: 'cl-late-h' }, 'Late clinic starts'),
    h('p', {}, h('b', {}, on ? 'On at this site.' : `${LATE_STARTS_OFF}.`), ` ${picks.lateStartsNote}`),
    may ? h('div', { class: 'chips cl-filter', role: 'group', 'aria-label': 'Late clinic starts' },
      [[false, 'Off'], [true, 'On']].map(([v, word]) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(on === v), 'data-late': v ? 'on' : 'off', 'data-cmd': 'ospeli_clinics_late_starts_set',
        onclick: () => { if (on !== v) act('ospeli_clinics_late_starts_set', { on: v }, `Late clinic starts: ${word.toLowerCase()}`); } }, word)))
      : h('p', { class: 'cl-hint' }, `${roleNames('ospeli_clinics_late_starts_set')} can change it.`));
}

function kpiSection(d) {
  const sub = (k) => {
    if (k.id === 'referral-to-first-appointment') return `Median of ${k.n} referrals first seen in the period. Still waiting counts every open referral not seen yet, booked or not. A walk-in who left before being seen is not counted.`;
    if (k.id === 'clinic-wait') return `Median of ${k.n} patients, arrived to called.${k.underMinute ? ` ${underMinuteWords(k.underMinute, k.n)}` : ''}${k.offline ? ` ${offlineWords(k.offline, k.offlineUnsure, k.n)}` : ''}${k.leftOut ? ` ${k.leftOut} seen with no times (${d.picks.noTimesName}) left out.` : ''} ${LATE_TAP_WORDS}`;
    if (k.id === 'clinic-start-punctuality') return `${k.numerator} of ${k.denominator} clinics held started on time (window ${d.picks.onTimeMinutes} min, example setting).${k.lateMaybe ? ` ${k.lateMaybe} counted late may have started on time: a patient seen with no times arrived before the first recorded call.` : ''}${k.nobodyCalled ? ` ${k.nobodyCalled} held with nobody called left out.` : ''}${k.noCallTimes ? ` ${k.noCallTimes} held with patients seen but no call time left out.` : ''}`;
    if (k.id === 'slot-utilisation') return `${k.numerator} of ${k.denominator} released slots used in clinics held.`;
    return `${k.numerator} of ${k.denominator} appointments due were missed.`;
  };
  const by = (k, b) => (k.id === 'referral-to-first-appointment' ? `${fmtKpi({ ...b, unit: k.unit })} (${b.n} seen; ${b.waiting} still waiting)` : `${fmtKpi({ ...b, unit: k.unit })}${b.n != null ? ` (${b.n})` : ''}`);
  return h('section', { class: 'section', 'aria-labelledby': 'cl-kpi-h' },
    h('h2', { id: 'cl-kpi-h' }, `Measures, last ${d.period.days} days`),
    h('p', { class: 'cl-hint' }, `Worked out from the event log on this device. They count clinics and waits, never a clinician. A clinic with fewer than ${d.picks.minGroup} cases shows no figure.`),
    h('div', { class: 'cl-kpis' }, d.kpis.map((k) => h('div', { class: 'card cl-kpi', 'data-kpi': k.id, 'data-n': String(k.n ?? 0) },
      h('p', { class: 'cl-kpi-name' }, k.name), h('p', { class: 'cl-kpi-value' }, fmtKpi(k)),
      k.id === 'referral-to-first-appointment' ? h('p', { class: 'cl-kpi-waiting', 'data-test': 'still-waiting' }, `Still waiting: ${k.waiting}`) : null,
      h('p', { class: 'cl-hint' }, sub(k)),
      ['missed-appointment-rate', 'referral-to-first-appointment'].includes(k.id) ? h('p', { class: 'cl-hint', 'data-test': 'episodes' }, EPISODES_WORDS) : null,
      k.id === 'clinic-wait' && k.pastBooked ? h('p', { class: 'cl-hint', 'data-test': 'past-booked' }, `Headline: arrived to called. Beside it, wait past booked time: ${k.pastBooked.medianMinutes == null ? 'none yet' : `median ${fmtWait(k.pastBooked.medianMinutes)}`}, from the later of arrival and the booked time, so an early arrival is not the clinic running late.`) : null,
      // #144: beside the figure, never taken out of it: bookings made on the clinic's own day, walk-ins included.
      k.addedOnTheDay != null ? h('p', { class: 'cl-hint', 'data-test': 'added-on-day' }, `Of the ${k.id === 'slot-utilisation' ? `${k.numerator} used` : `${k.denominator} due`}, added on the day: ${k.addedOnTheDay} (booked on the clinic's own day, walk-ins included).`) : null,
      k.id === 'slot-utilisation' && k.attended != null ? h('p', { class: 'cl-hint', 'data-test': 'used-split' },`A missed appointment counts as a used slot: of the ${k.numerator} used, ${k.attended} attended and ${k.missed} missed.`) : null,
      h('ul', { class: 'cl-breakdown' }, k.byService.map((b) => h('li', {}, `${b.name.replace(/ clinic$/, '')}: ${by(k, b)}`))),
      h('details', { class: 'cl-def' }, h('summary', {}, 'How it is counted'),
        h('p', {}, k.definition), h('p', {}, `Counts: ${k.counts}`), h('p', {}, `Out of: ${k.outOf}`), h('p', {}, `Leaves out: ${k.leavesOut}`), h('p', {}, `Source: ${k.source}`), h('p', {}, `Target: ${k.targetText}`))))));
}

// ---------------------------------------------------------------- Templates (read-only)
function templatesScreen(ctx) {
  const box = h('div', { class: 'cl-templates' });
  let data = null;
  const load = async () => { data = await ctx.run('ospeli_clinics_day_summary', { limit: 1 }); draw(); };
  function draw() {
    if (!data) return;
    const byDay = WEEKDAYS.map((w, i) => [w, data.templates.filter((t) => t.weekday === i + 1)]).filter(([, list]) => list.length);
    setKids(box,
      h('p', { class: 'card meta notice', 'data-test': 'read-only-templates' }, `Templates are shown read-only. Each week's sessions are planned from them; a clinic is a service at a place, never a person.`),
      byDay.length ? byDay.map(([w, list]) => h('section', { class: 'section', 'aria-label': w },
        h('h2', {}, w),
        h('ul', { class: 'cl-tpls', 'data-test': 'templates' }, list.map((t) => h('li', { class: 'cl-tpl', 'data-template': t.templateId },
          h('p', {}, h('b', {}, t.name)),
          h('p', { class: 'cl-hint' }, `${t.start} for ${fmtWait(t.minutes)} · ${t.slots} slots of ${t.slotMinutes} min · ${t.slotTypes.join(' and ')} · ${t.released ? 'open for booking when planned' : 'held until released'}`))))))
        : h('p', { class: 'cl-empty' }, 'No clinic template is set up on this device.'),
      can(ctx.role, 'ospeli_slots_template_set') ? h('p', { class: 'cl-hint' }, `Changing a template will be for ${roleNames('ospeli_slots_template_set')}, people only.`) : null,
      laterBox(data.planned));
  }
  return { el: box, load, draw };
}

// One closed "Coming later (n)" for this page's planned parts (navigation v2; styled by the shell:
// .later-box). Each text is set as text, never as HTML. Nothing planned: no box.
function laterBox(planned) {
  const list = planned || [];
  if (!list.length) return null;
  return h('details', { class: 'card later-box', 'data-test': 'page-coming-later' },
    h('summary', {}, `Coming later (${list.length})`),
    h('ul', { class: 'later-list' }, list.map((x) => h('li', { 'data-planned': x.id, 'data-test': x.id === 'template-edit' ? 'planned' : null }, `${x.name}: planned, not built yet.`))));
}

const STEP_WORDS = { arrived: 'mark arrived', called: 'call in', finished: 'mark finished', 'no-show': 'mark missed appointment', 'seen-no-times': 'mark seen, no times' };
function describeProposal(p, words = new Map()) {
  const i = p.input || {};
  if (p.command === 'ospeli_slots_step' && words.has(i.appointmentId)) return `${words.get(i.appointmentId)}: ${STEP_WORDS[i.step] || i.step}`;
  switch (p.command) {
    // #144 point 5: the pick is the person's Accept, so the card says so (security read, 29 Dec).
    case 'ospeli_slots_book': return `Book Patient ${String(i.code || '').replace(/^pc-0*/, 'P')} at ${i.slotTime || ''}${p.acceptPicks?.serviceMismatch ? ', in a clinic of another service: Accept books it there on purpose' : ''}`;
    case 'ospeli_slots_move': return `Move appointment ${i.appointmentId} to ${i.slotTime || 'another slot'}${p.acceptPicks?.serviceMismatch ? ', in a clinic of another service: Accept moves it there on purpose' : ''}`;
    case 'ospeli_slots_cancel': return `Cancel appointment ${i.appointmentId}: ${String(i.reason || '').toLowerCase()}`;
    case 'ospeli_slots_step': return `Mark appointment ${i.appointmentId}: ${i.step === 'no-show' ? 'missed appointment' : i.step === 'seen-no-times' ? 'seen, no times' : i.step}`;
    case 'ospeli_slots_session_change': return `${i.change === 'cancelled' ? 'Cancel' : i.change === 'held' ? 'Finish clinic' : 'Change'} session ${i.sessionId}${i.reason ? `: ${i.reason.toLowerCase()}` : ''}`;
    case 'ospeli_slots_session_plan': return `Plan a clinic on ${i.date}`;
    case 'ospeli_codes_open': return `Add a referral to the ${SERVICES[i.service] || 'clinic'} list`;
    case 'ospeli_codes_close': return `Close Patient ${String(i.code || '').replace(/^pc-0*/, 'P')}: ${String(i.reason || '').toLowerCase()}`;
    default: return p.command.replace(/^ospeli_/, '').replace(/_/g, ' ');
  }
}
