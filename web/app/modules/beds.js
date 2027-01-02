// Bed board: live bed state by ward, derived from the event log, with flow KPIs.
// Every tap runs a named command (core/commands.js), the same one an agent would call; the
// command re-checks the bed against the stored log before it appends anything (issue #9).
import { h } from './ui.js';
import { roleById } from '../core/model.js';
import { kpiContext, kpiTiles } from './kpi-tiles.js';
import {
  BED_STATES, OUT_OF_SERVICE_REASONS, ACTION_LABELS, deriveBoard, countStates, bedActions, since, encounterLabel, wardOfferNote, canHold, isMaternityWard,
} from '../core/beds.js';
import { ACTION_COMMANDS, commandByName } from '../core/command-registry.js';
import { proposalsCard } from './proposals.js';
import { siteHHMM, siteClock } from '../core/site-clock.js';
import { aheadCard, leavingField, leavingTag, leavingWords, mayAdd, mayTakeOff, openAdd, openTakeOff, takenOffToday } from './beds-ahead.js';

const ACTION_BY_COMMAND = Object.fromEntries(Object.entries(ACTION_COMMANDS).map(([a, c]) => [c, a]));

const canDo = (role, action) => commandByName(ACTION_COMMANDS[action])?.roles.includes(role);

const BOARD_KPIS = ['occupancy', 'bed-turnaround', 'decision-to-bed', 'patient-hours-waiting-bed'];
// Each filter says in its own words what an empty result means (issue ospeli/ospeli#252).
const FILTERS = [
  ['all', 'All beds', () => true, 'This ward has no beds set up yet.'],
  ['available', 'Available', canHold, 'No bed on this ward is free now.'],
  ['clean', 'To clean', (b) => b.state === 'vacated' || b.state === 'cleaning', 'No bed on this ward is waiting to be cleaned.'],
  ['going', 'Going home', (b) => b.state === 'expected-discharge', 'No patient on this ward is expected to go home.'],
  ['occupied', 'Occupied', (b) => b.state === 'occupied' || b.state === 'expected-discharge', 'No bed on this ward has a patient in it.'],
  ['oos', 'Out of service', (b) => b.state === 'out-of-service', 'No bed on this ward is out of service.'],
];
const BED_EVENT = /^(bed\.|patient\.)/;
const fmtClock = (iso) => siteHHMM(iso); // the site's clock, as the top bar (#370)
const shortWard = (w) => w.name.replace(/\s*\(.*\)$/, '');

export async function render(el, ctx) {
  const { core } = ctx;
  const [wards, bedEntities] = await Promise.all([core.listEntities('ward'), core.listEntities('bed')]);
  if (!bedEntities.length) {
    el.append(h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Bed board'), h('h1', {}, 'Bed board'))),
      h('div', { class: 'card notice' }, h('p', {}, 'No hospital is loaded on this device. Load Example General Hospital from ', h('a', { href: '#/home' }, 'Now'), ' or ', h('a', { href: '#/data' }, 'Data and audit'), '.')));
    return null;
  }
  const bedInfo = new Map(bedEntities.map((b) => [b.id, b]));
  const wardById = new Map(wards.map((w) => [w.id, w]));
  let events = await core.events();
  // A ward nurse works one ward (issue #10): the ward they last chose is remembered on this
  // device and opens first. On a phone their page starts with that ward's beds; the hospital
  // totals and the waiting list, which the patient flow roles need first, come after.
  const isWardNurse = ctx.role === 'ward-nurse';
  const myWard = isWardNurse ? await core.getMeta('my-ward') : null;
  const wardFirst = isWardNurse && window.matchMedia('(max-width: 640px)').matches;
  const ui = {
    ward: wardById.has(ctx.rest[0]) ? ctx.rest[0] : wardById.has(myWard) ? myWard : wards[0].id,
    filter: 'all',
    picking: null, // encounter we are choosing a bed for
    busy: false,
    held: null, // the bed just held from "Find a bed", so a mis-tap is one tap to undo (issue #12)
    guardUntil: 0, // taps on the grid are ignored until then, so a double tap does nothing more
  };

  const offset = siteClock() ?? -new Date().getTimezoneOffset();
  const ahead = aheadCard(ctx, { wards, beds: bedEntities, offset });
  ahead.el.hidden = !wards.some((w) => !isMaternityWard(w)); // maternity only: nothing to count
  const freeIn = (states) => states.filter(canHold).length; // a bed with no nurse is never offered as free
  const kpiBox = h('div');
  const summary = h('div', { class: 'stats board-summary', 'data-test': 'board-summary' });
  const conflictBox = h('div');
  const waitingBox = h('div', { 'data-test': 'waiting' });
  const banner = h('div', { role: 'status', 'aria-live': 'polite' });
  const wardTabs = h('div', { class: 'ward-tabs', role: 'group', 'aria-label': 'Wards' });
  const filterRow = h('div', { class: 'chips', role: 'group', 'aria-label': 'Show beds' });
  const wardHead = h('h2', { id: 'ward-h' });
  const wardCounts = wardFirst ? h('p', { class: 'ward-counts', 'data-test': 'ward-counts' }) : null;
  const changeWard = wardFirst ? h('details', { class: 'change-ward', 'data-test': 'change-ward' }, h('summary', {}, 'Change ward'), wardTabs) : null;
  const grid = h('div', { class: 'bed-grid', 'data-test': 'bed-grid' });
  const recent = h('ol', { class: 'recent', 'data-test': 'recent' });
  const dialog = h('dialog', { class: 'kpi-dialog bed-dialog', 'aria-labelledby': 'bed-dlg-h' });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

  let board = deriveBoard(bedEntities, events);

  function wardBeds(wardId) {
    return bedEntities.filter((b) => b.parentId === wardId).map((b) => board.beds.get(b.id));
  }

  async function refreshFromStore() {
    events = await core.events();
    board = deriveBoard(bedEntities, events);
    ahead.update(events);
    draw();
  }

  function clearHeld() {
    if (!ui.held) return;
    clearTimeout(ui.held.timer);
    ui.held = null;
  }

  async function act(action, bed, { fromPick = false, ...opts } = {}) {
    if (ui.busy) return false;
    ui.busy = true;
    clearHeld();
    let saved = false;
    const wardId = bedInfo.get(bed.id).parentId;
    try {
      await ctx.run(ACTION_COMMANDS[action], { bedId: bed.id, expectedState: bed.state, ...opts }); // listeners redraw the board
      saved = true;
      // A bed held from "Find a bed" is announced in the page with Undo, not in a toast (issue #12).
      if (!fromPick) ctx.toast(`${shortWard(wardById.get(wardId))} ${bedInfo.get(bed.id).name}: ${ACTION_LABELS[action].replace(/:.*$/, '')}`);
    } catch (err) {
      if (err.code === 'conflict' || err.code === 'forbidden' || err.code === 'not-found') {
        ctx.toast(`Not saved. ${err.message} The board is up to date now.`);
        await refreshFromStore();
      } else {
        console.error(err);
        ctx.toast('That change was not saved. Try again.');
      }
    } finally {
      ui.busy = false;
      // Keep keyboard and screen-reader users on the bed they acted on (issue #11).
      grid.querySelector(`[data-bed="${bed.id}"]`)?.focus();
    }
    return saved;
  }

  // Undo a bed held a moment ago: the allocation is cancelled (a new event; nothing is erased)
  // and the choice starts again for the same patient.
  async function undoHeld() {
    const held = ui.held;
    const bed = held && board.beds.get(held.bedId);
    if (!bed || bed.state !== 'allocated' || bed.encounter !== held.encounter) { clearHeld(); draw(); return; }
    if (!await act('cancel-allocation', bed)) return;
    if (board.waiting.some((w) => w.encounter === held.encounter && !w.allocatedBed)) ui.picking = held.encounter;
    draw();
    showBanner();
  }

  function openBed(bedId) {
    const bed = board.beds.get(bedId);
    const info = bedInfo.get(bedId);
    const ward = wardById.get(info.parentId);
    const pick = ui.picking && board.waiting.find((w) => w.encounter === ui.picking);
    if (Date.now() < ui.guardUntil) return; // the second tap of a double tap (issue #12)
    if (pick && canHold(bed) && canDo(ctx.role, 'allocate')) {
      // Choosing a bed for a waiting patient: one tap allocates. There is no confirm step; the
      // page then says which bed is held and offers Undo.
      ui.picking = null;
      ui.guardUntil = Date.now() + 600;
      act('allocate', bed, { encounter: pick.encounter, fromPick: true }).then((ok) => {
        if (!ok) return;
        ui.held = { bedId, encounter: pick.encounter, timer: setTimeout(() => { ui.held = null; draw(); }, 30e3) };
        draw();
        showBanner();
      });
      return;
    }
    const body = [];
    const actions = bedActions(bed).filter((a) => canDo(ctx.role, a) && (a !== 'allocate' || (!bed.noNurse && board.waiting.some((w) => !w.allocatedBed))));
    let reasonSel = null; let patientSel = null; let leaving = null;
    for (const a of actions) {
      if (a === 'out-of-service') {
        reasonSel = h('select', { id: 'oos-reason' }, OUT_OF_SERVICE_REASONS.map((r) => new Option(r, r)));
        body.push(h('div', { class: 'field' }, h('label', { for: 'oos-reason' }, 'Reason'), reasonSel));
      }
      if (a === 'expect-discharge' || a === 'change-leaving') {
        leaving = leavingField(bed.timeSet ? bed.expectedAt : null, Date.now(), offset);
        body.push(leaving.el);
      }
      if (a === 'allocate') {
        const free = board.waiting.filter((w) => !w.allocatedBed);
        patientSel = h('select', { id: 'alloc-patient' }, free.map((w) => new Option(
          `${encounterLabel(w.encounter)} · for ${shortWard(wardById.get(w.wardId) || { name: 'any ward' })} · waiting ${since(w.decisionAt, Date.now())}`, w.encounter)));
        const same = free.find((w) => w.wardId === info.parentId);
        if (same) patientSel.value = same.encounter;
        body.push(h('div', { class: 'field' }, h('label', { for: 'alloc-patient' }, 'Waiting patient'), patientSel));
      }
    }
    const buttons = actions.map((a) => h('button', {
      class: `btn${a === 'out-of-service' || a === 'change-leaving' || a.startsWith('cancel') ? ' btn-ghost' : ''}`, type: 'button', 'data-action': a, 'data-cmd': ACTION_COMMANDS[a],
      onclick: async () => {
        const opts = {};
        if (a === 'out-of-service') opts.reason = reasonSel.value;
        if (a === 'allocate') opts.encounter = patientSel.value;
        if (a === 'expect-discharge' || a === 'change-leaving') opts.expectedAt = leaving.value();
        dialog.close();
        await act(a, bed, opts);
      },
    }, ACTION_LABELS[a]));
    // Nurse cover is a fact about the bed, whatever is happening in it (Beds at 2 p.m., 2 Jan 2027).
    const maySetNurse = bed.state !== 'out-of-service' && commandByName('ospeli_beds_set_nurse')?.roles.includes(ctx.role);
    if (maySetNurse) buttons.push(h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'set-nurse', 'data-cmd': 'ospeli_beds_set_nurse',
      onclick: async () => {
        dialog.close();
        try { await ctx.run('ospeli_beds_set_nurse', { bedId: bed.id, hasNurse: bed.noNurse }); ctx.toast(`${shortWard(ward)} ${info.name}: ${bed.noNurse ? 'nurse back' : 'no nurse'}`); } catch (err) {
          if (!err.code) console.error(err);
          ctx.toast(err.code ? `Not saved. ${err.message}` : 'That change was not saved. Try again.');
        }
        grid.querySelector(`[data-bed="${bed.id}"]`)?.focus();
      } }, bed.noNurse ? 'The nurse is back for this bed' : 'No nurse for this bed'));
    dialog.replaceChildren(
      h('h2', { id: 'bed-dlg-h' }, `${shortWard(ward)} · ${info.name}`),
      h('p', { class: 'bed-dlg-state' }, h('span', { class: `chip st-${bed.state}` }, BED_STATES[bed.state].short),
        bed.since ? h('span', { class: 'meta' }, ` for ${since(bed.since, Date.now())}, since ${fmtClock(bed.since)}`) : null),
      h('dl', {},
        bed.encounter ? h('div', { class: 'def-row' }, h('dt', {}, bed.state === 'allocated' ? 'Held for' : 'Patient'), h('dd', {}, encounterLabel(bed.encounter))) : null,
        bed.state === 'expected-discharge' ? h('div', { class: 'def-row' }, h('dt', {}, 'Expected to leave'), h('dd', { 'data-test': 'leaving-says' }, bed.timeSet ? leavingWords(bed.expectedAt, Date.now(), offset) : 'No time given yet')) : null,
        bed.noNurse ? h('div', { class: 'def-row' }, h('dt', {}, 'Nurse'), h('dd', { 'data-test': 'no-nurse-says' }, `No nurse for this bed, marked ${since(bed.noNurseSince, Date.now())} ago. It is not counted or offered as free.`)) : null,
        bed.reason ? h('div', { class: 'def-row' }, h('dt', {}, 'Reason'), h('dd', {}, bed.reason)) : null,
        // A maternity ward's bed says so here too, where a patient can be chosen for it (site faults, 28 Dec).
        h('div', { class: 'def-row' }, h('dt', {}, 'Bed'), h('dd', {}, `${info.sideRoom ? 'Single room' : 'Shared room'}${wardOfferNote(ward, null) ? `, ${wardOfferNote(ward, null).toLowerCase()}` : ''}`))),
      ...body,
      h('p', { class: 'meta' }, actions.length || maySetNurse
        ? `Each change is saved to the event log as ${roleById(ctx.role).name}.`
        : `${roleById(ctx.role).name} can see this bed but not change it.`),
      h('div', { class: 'actions bed-actions' }, ...buttons, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dialog.close() }, 'Close')),
    );
    dialog.showModal();
  }

  // Agent proposals (issue #17): bed commands only on this page.
  function describeProposal(p) {
    const action = ACTION_BY_COMMAND[p.command];
    const info = p.input?.bedId ? bedInfo.get(p.input.bedId) : null;
    const where = info ? `${shortWard(wardById.get(info.parentId))} ${info.name}` : '';
    const what = action ? ACTION_LABELS[action].replace(/:.*$/, '') : p.command;
    const extra = p.input?.encounter ? ` for ${encounterLabel(p.input.encounter)}` : p.input?.reason ? ` (${p.input.reason})` : '';
    return `${where}: ${what}${extra}`;
  }
  const props = proposalsCard(ctx, { describe: describeProposal, match: (p) => p.command.startsWith('ospeli_beds_') });

  function renderConflicts() {
    const n = board.conflicts.length;
    conflictBox.replaceChildren(...(n ? [h('div', { class: 'card notice', 'data-test': 'conflicts' },
      h('p', {}, `${n} bed ${n === 1 ? 'change was' : 'changes were'} not applied because the bed already held a patient. `,
        'They stay in the event log for review.'))] : []));
  }

  function renderSummary() {
    const all = countStates(board.beds.values());
    const going = all['expected-discharge'];
    const waitingFree = board.waiting.filter((w) => !w.allocatedBed).length;
    const stat = (n, label, test) => h('div', { class: 'stat', 'data-test': test }, h('b', {}, n), h('span', {}, label));
    summary.replaceChildren(
      stat(freeIn([...board.beds.values()]), 'Available now', 'sum-available'),
      stat(all.vacated + all.cleaning, 'To clean', 'sum-clean'),
      stat(going, 'Going home', 'sum-going'),
      stat(waitingFree, 'Waiting for a bed', 'sum-waiting'),
      stat(all['out-of-service'], 'Out of service', 'sum-oos'));
  }

  function renderWaiting() {
    const now = Date.now();
    const off = takenOffToday(events, now, offset, encounterLabel);
    const after = [
      mayAdd(ctx.role) ? h('div', { class: 'actions waiting-add' }, h('button', { type: 'button', class: 'btn btn-ghost btn-small', 'data-test': 'add-patient', 'data-cmd': 'ospeli_beds_request', onclick: () => openAdd(ctx, dialog, wards, { ward: isWardNurse ? ui.ward : '' }) }, 'Add a patient who needs a bed')) : '',
      off.length ? h('p', { class: 'meta', 'data-test': 'taken-off' }, `Taken off the list today: ${off.join(', ')}.`) : '',
    ];
    if (!board.waiting.length) {
      waitingBox.replaceChildren(h('p', { class: 'meta' }, 'Nobody is waiting for a bed.'), ...after);
      return;
    }
    waitingBox.replaceChildren(h('ul', { class: 'waiting-list' }, board.waiting.map((w) => {
      const ward = wardById.get(w.wardId);
      const held = w.allocatedBed ? bedInfo.get(w.allocatedBed) : null;
      return h('li', { class: `waiting-item${ui.picking === w.encounter ? ' is-picking' : ''}` },
        h('div', {},
          h('b', {}, encounterLabel(w.encounter)),
          h('span', { class: 'meta' }, ` · for ${ward ? shortWard(ward) : 'any ward'} · waiting ${since(w.decisionAt, now)}`),
          held ? h('div', { class: 'meta' }, `Bed held: ${shortWard(wardById.get(held.parentId))} ${held.name}${board.beds.get(held.id)?.noNurse ? ' (no nurse)' : ''}`) : null,
          !held && mayTakeOff(ctx.role) ? h('div', {}, h('button', { type: 'button', class: 'text-btn', 'data-off': w.encounter, 'data-cmd': 'ospeli_beds_request_cancel',
            'aria-label': `Take off the list: ${encounterLabel(w.encounter)}`, onclick: () => openTakeOff(ctx, dialog, w.encounter, encounterLabel(w.encounter)) }, 'Take off the list')) : null),
        held || !canDo(ctx.role, 'allocate') ? null : h('button', {
          class: 'btn btn-ghost btn-small', type: 'button', 'data-find': w.encounter, 'data-cmd': 'ospeli_beds_allocate',
          'aria-label': `${ui.picking === w.encounter ? 'Cancel finding a bed' : 'Find a bed'} for ${encounterLabel(w.encounter)}`,
          onclick: () => {
            if (ui.picking === w.encounter) { cancelPick(); return; }
            ui.picking = w.encounter;
            ui.filter = 'all'; // a filter must not hide the free beds the banner points at
            if (w.wardId && wardById.has(w.wardId)) setWard(w.wardId);
            draw();
            showBanner();
          },
        }, ui.picking === w.encounter ? 'Cancel' : 'Find a bed'));
    })), ...after);
  }

  // Stop choosing a bed and hand focus back to the button the pick started from (issue #63).
  function cancelPick() {
    const enc = ui.picking;
    ui.picking = null;
    draw();
    waitingBox.querySelector(`[data-find="${enc}"]`)?.focus();
  }

  // Take the user to the choice (issue #63): the banner comes into view under the top bar and
  // takes focus, so a phone user sees that a pick has started and a keyboard user is next to the beds.
  function showBanner() {
    const box = banner.querySelector('.banner');
    if (!box) return;
    box.focus({ preventScroll: true });
    const r = box.getBoundingClientRect();
    const barBottom = document.querySelector('.topbar')?.getBoundingClientRect().bottom || 0;
    if (r.top < barBottom + 8 || r.bottom > window.innerHeight) window.scrollBy(0, r.top - barBottom - 8);
  }

  function renderBanner() {
    const pick = ui.picking && board.waiting.find((w) => w.encounter === ui.picking);
    if (!pick) {
      const bed = ui.held && board.beds.get(ui.held.bedId);
      if (bed && !(bed.state === 'allocated' && bed.encounter === ui.held.encounter)) clearHeld(); // moved on since
      if (!ui.held) { banner.replaceChildren(); return; }
      const info = bedInfo.get(ui.held.bedId);
      const where = `${shortWard(wardById.get(info.parentId))} ${info.name}`;
      const heldNote = wardOfferNote(wardById.get(info.parentId), wardById.get(board.waiting.find((w) => w.encounter === ui.held.encounter)?.wardId));
      banner.replaceChildren(h('div', { class: 'banner held', tabindex: '-1', 'data-test': 'held' },
        h('span', {}, h('b', {}, where), heldNote ? ` (${heldNote.toLowerCase()})` : '', ' is held for ', h('b', {}, encounterLabel(ui.held.encounter)), '.'),
        h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_beds_cancel_allocation',
          'aria-label': `Undo: free ${where} again`, onclick: undoHeld }, 'Undo')));
      return;
    }
    clearHeld();
    const hadFocus = banner.contains(document.activeElement);
    const free = (id) => freeIn(wardBeds(id));
    const here = free(ui.ward);
    const others = wards.filter((w) => w.id !== ui.ward && free(w.id) > 0);
    const hereName = shortWard(wardById.get(ui.ward));
    // A maternity ward offered to a patient asked for another ward says so (site faults, 28 Dec).
    const note = (w) => wardOfferNote(w, wardById.get(pick.wardId));
    const hereNote = note(wardById.get(ui.ward));
    banner.replaceChildren(h('div', { class: 'banner', tabindex: '-1' },
      h('span', {}, 'Choose a bed for ', h('b', {}, encounterLabel(pick.encounter)),
        pick.wardId ? ` (asked for ${shortWard(wardById.get(pick.wardId))}). ` : '. ',
        here ? `${hereNote ? `${hereName} is a ${hereNote.toLowerCase()}. ` : ''}Available beds are highlighted; tap one to allocate it.`
          : others.length ? `No bed is free on ${hereName}. Wards with a free bed:`
            : 'No bed is available yet. Beds being cleaned are shown, and you can come back to this.'),
      !here && others.length ? h('span', { class: 'banner-wards' }, others.map((w) => h('button', {
        class: 'btn btn-ghost btn-small', type: 'button', 'data-go-ward': w.id,
        'aria-label': `Show ${shortWard(w)}${note(w) ? `, ${note(w).toLowerCase()}` : ''}: ${free(w.id)} free`,
        onclick: () => { setWard(w.id); draw(); },
      }, `${shortWard(w)}${note(w) ? `, ${note(w).toLowerCase()}` : ''} (${free(w.id)})`))) : null,
      h('button', { class: 'btn btn-ghost btn-small', type: 'button', onclick: cancelPick }, 'Cancel')));
    if (hadFocus) banner.querySelector('.banner').focus({ preventScroll: true });
  }

  function setWard(id) {
    ui.ward = id;
    history.replaceState(null, '', `#/beds/${id}`);
  }

  function renderWards() {
    wardTabs.replaceChildren(...wards.map((w) => {
      const c = countStates(wardBeds(w.id));
      return h('button', { type: 'button', class: 'ward-tab', 'aria-pressed': String(ui.ward === w.id), 'data-ward': w.id,
        onclick: () => {
          setWard(w.id);
          if (isWardNurse) core.setMeta('my-ward', w.id); // a view choice on this device, not a change to any record
          if (changeWard) changeWard.open = false;
          draw();
        } },
        h('span', { class: 'ward-tab-name' }, shortWard(w)),
        h('span', { class: 'ward-tab-counts' },
          h('span', {}, h('b', {}, freeIn(wardBeds(w.id))), ' free'),
          h('span', {}, h('b', {}, c.vacated + c.cleaning), ' to clean'),
          h('span', {}, h('b', {}, c['expected-discharge']), ' going')));
    }));
  }

  function renderFilters() {
    filterRow.replaceChildren(...FILTERS.map(([id, label]) => h('button', {
      type: 'button', class: 'chip-btn', 'aria-pressed': String(ui.filter === id), 'data-filter': id,
      onclick: () => { ui.filter = id; draw(); },
    }, label)));
  }

  function renderGrid() {
    const ward = wardById.get(ui.ward);
    const now = Date.now();
    const [, , test, none] = FILTERS.find((f) => f[0] === ui.filter);
    const picking = !!ui.picking;
    // While choosing a bed, a maternity ward's free beds carry the words, as a single room does (site faults, 28 Dec).
    const pickNote = picking ? wardOfferNote(ward, wardById.get(board.waiting.find((w) => w.encounter === ui.picking)?.wardId)) : '';
    wardHead.textContent = ward.name;
    if (wardCounts) {
      const c = countStates(wardBeds(ui.ward));
      wardCounts.textContent = `${freeIn(wardBeds(ui.ward))} free · ${c.vacated + c.cleaning} to clean · ${c['expected-discharge']} going home`;
    }
    const beds = wardBeds(ui.ward).filter(test);
    grid.replaceChildren(...(beds.length ? beds.map((b) => {
      const info = bedInfo.get(b.id);
      const match = picking && canHold(b);
      const leaves = picking ? '' : leavingTag(b, now, offset); // not while choosing a bed: the free ones stay in reach
      const who = b.state === 'out-of-service' ? b.reason : b.encounter ? (b.state === 'allocated' ? `For ${encounterLabel(b.encounter)}` : encounterLabel(b.encounter)) : '';
      return h('button', {
        type: 'button', class: `bed st-${b.state}${match ? ' match' : ''}${picking && !match ? ' dim' : ''}`, 'data-bed': b.id, 'data-cmd': 'ospeli_beds_get',
        // The spoken name is built from the words on the tile, with who is in the bed (issue #90),
        // in the order the tile shows them, so voice control can say what is seen (issue #143).
        'aria-label': `${info.name}${b.since ? `, ${since(b.since, now)}` : ''}, ${BED_STATES[b.state].short}${who ? `, ${who}` : ''}${info.sideRoom ? ', Single room' : ''}${leaves ? `, ${leaves}` : ''}${b.noNurse ? ', No nurse' : ''}${match && pickNote ? `, ${pickNote}` : ''}${match ? ', available to allocate' : ''}`,
        onclick: () => openBed(b.id),
      },
        // A space between the parts (not drawn: the tile is a flex box) keeps the words apart when
        // the tile's text is read as one string, as voice control and checkers do (issue #143).
        h('span', { class: 'bed-row' }, h('b', { class: 'bed-no' }, info.name.replace('Bed ', '')), ' ', h('span', { class: 'bed-age' }, since(b.since, now))), ' ',
        h('span', { class: `chip st-${b.state}` }, BED_STATES[b.state].short),
        who ? [' ', h('span', { class: 'bed-who' }, who)] : null,
        info.sideRoom ? [' ', h('span', { class: 'bed-tag' }, 'Single room')] : null,
        leaves ? [' ', h('span', { class: 'bed-tag', 'data-test': 'leaves' }, leaves)] : null,
        b.noNurse ? [' ', h('span', { class: 'bed-tag bed-no-nurse', 'data-test': 'no-nurse' }, 'No nurse')] : null,
        match && pickNote ? [' ', h('span', { class: 'bed-tag', 'data-test': 'ward-note' }, pickNote)] : null);
    }) : [h('div', { class: 'empty-state', 'data-test': 'grid-empty', style: 'grid-column: 1 / -1' },
      h('p', { style: 'margin: 0 0 10px' }, ui.filter === 'all' ? none : `${none} Pick "All beds" to see every bed again.`),
      ui.filter === 'all' ? null : h('button', { type: 'button', class: 'btn btn-ghost btn-small', 'data-test': 'show-all-beds',
        // The button goes once all beds show, so focus moves to the "All beds" chip it pressed.
        onclick: () => { ui.filter = 'all'; draw(); filterRow.querySelector('[data-filter="all"]')?.focus(); } }, 'Show all beds'))]));
  }

  function renderRecent() {
    const wardBedIds = new Set(bedEntities.filter((b) => b.parentId === ui.ward).map((b) => b.id));
    const mine = [];
    for (let i = events.length - 1; i >= 0 && mine.length < 8; i--) {
      const e = events[i];
      if (!BED_EVENT.test(e.type)) continue;
      const bedId = wardBedIds.has(e.subject) ? e.subject : e.data?.bedId;
      if (!wardBedIds.has(bedId)) continue;
      mine.push(h('li', {}, h('span', { class: 'meta' }, fmtClock(e.at)), ' ', bedInfo.get(bedId).name, ': ', e.type.replace(/^[a-z]+\./, '').replace(/-/g, ' '),
        h('span', { class: 'meta' }, ` · ${roleById(e.actorRole)?.name || 'System'}`)));
    }
    recent.replaceChildren(...(mine.length ? mine : [h('li', { class: 'empty-state', 'data-test': 'recent-empty' }, 'No bed changes on this ward yet. Each move of a bed shows here, newest first.')]));
  }

  async function renderKpis() {
    const kctx = await kpiContext(core);
    kpiBox.replaceChildren(kpiTiles(BOARD_KPIS, kctx));
  }

  function draw() {
    ahead.draw();
    renderSummary(); renderConflicts(); renderWaiting(); renderBanner(); renderWards(); renderFilters(); renderGrid(); renderRecent();
  }

  const pageHead = h('div', { class: 'page-head' },
    h('div', {},
      h('p', { class: 'eyebrow' }, 'Bed board'),
      h('h1', {}, 'Bed board'),
      h('p', {}, 'Beds as they are now. Tap a bed to move it on: discharge, clean, allocate.')));
  const waitSection = h('section', { class: 'section', 'aria-labelledby': 'wait-h' },
    h('h2', { id: 'wait-h' }, 'Waiting for a bed'),
    h('p', { class: 'meta' }, 'Longest wait first. Waits count from the decision to admit, or from when the patient was added here.'),
    waitingBox);
  const wardSection = h('section', { class: `section${wardFirst ? ' ward-first' : ''}`, 'aria-labelledby': 'ward-h' },
    wardFirst ? null : wardTabs,
    banner,
    h('div', { class: 'board-head' }, wardFirst ? h('div', {}, wardHead, wardCounts) : wardHead, filterRow),
    changeWard,
    grid,
    h('p', { class: 'meta legend' }, 'Time on each bed is how long it has been in its current state.'));
  el.append(
    pageHead,
    ...(wardFirst
      ? [props.el, wardSection, h('h2', { class: 'section' }, 'Whole hospital'), summary, ahead.el, conflictBox, waitSection] // proposals waiting for a decision stay at the top
      : [summary, props.el, ahead.el, conflictBox, waitSection, wardSection]),
    h('section', { class: 'section', 'aria-labelledby': 'kpi-h' },
      h('h2', { id: 'kpi-h' }, 'Flow numbers'),
      // Bed occupancy is a count at one moment, not over the 7 days (site faults, 28 Dec).
      h('p', { class: 'meta', 'data-test': 'kpi-period' }, 'Bed occupancy is a count now; the others cover the last 7 days. All are calculated from the same event log. Tap a number to see how it is defined.'),
      kpiBox),
    h('section', { class: 'section', 'aria-labelledby': 'recent-h' },
      h('h2', { id: 'recent-h' }, 'Recent changes on this ward'),
      recent),
    dialog,
  );
  ahead.update(events);
  draw();
  await props.load();
  await renderKpis();

  // Stay live: new events from this tab (or a reload of everything) redraw the board.
  let kpiTimer = null;
  const off = core.onChange(async ({ kind, detail }) => {
    if (kind === 'proposals' || kind === 'reset' || kind === 'events') await props.load();
    if (kind === 'event') events.push(detail);
    else if (kind === 'events' || kind === 'reset') events = await core.events();
    else return;
    board = deriveBoard(bedEntities, events);
    if (ui.picking && !board.waiting.some((w) => w.encounter === ui.picking && !w.allocatedBed)) ui.picking = null;
    ahead.update(events);
    draw();
    clearTimeout(kpiTimer);
    kpiTimer = setTimeout(renderKpis, 150);
  });
  const tick = setInterval(draw, 60e3); // keep the "time in state" fresh
  return () => { off(); clearInterval(tick); clearTimeout(kpiTimer); clearHeld(); if (dialog.open) dialog.close(); };
}
