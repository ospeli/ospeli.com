// Emergency department flow: the screens. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
//   #/ed/board      Log a stage and the department board (charge nurse; phone first)
//   #/ed/handover   Ambulance handover
//   #/ed/beds       Waiting for a bed (patient flow coordinator)
//   #/ed/overview   Escalation, guide and measures (operations manager; 1280 px)
// A new arrival is ospeli_codes_open; each stage is ospeli_codes_stage, held a few seconds with
// Undo before it is saved, so a slip is never written. Stages and times only: no triage category.
import { h, setKids, fmtWait, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';
import { S, STAGE_WORDS, MODES, AREAS, WAITING_FOR, LEVELS, HOLD_SECONDS, SETTINGS, CODE_KIND, SERVICE, PLACE } from './logic.js';

const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const TITLES = { board: 'Department board', handover: 'Ambulance handover', beds: 'Waiting for a bed', overview: 'Escalation and measures' };
const FIRST = { 'ops-manager': 'overview', coo: 'overview', 'bed-manager': 'beds' };
const SCREENS = ['board', 'handover', 'beds', 'overview'];
const FINAL = [S.departed, S.lbs];

// The words on a stage button, by the stage it leaves.
const stageWord = (from, to) => (to === S.departed ? (from === S.home ? 'Left the department' : 'Left for the ward')
  : to === S.home && from !== S.seen ? 'Change to: going home' : to === S.admit && from !== S.seen ? 'Change to: admit' : STAGE_WORDS[to]);
// The one or two big buttons for the next stage; the rest go under "More".
const MAIN = { [S.arrived]: [S.triaged], [S.triaged]: [S.seen], [S.seen]: [S.admit, S.home], [S.admit]: [S.bed], [S.bed]: [S.departed], [S.home]: [S.departed] };

// Stage taps held for Undo, and panels a person opened: kept across redraws while the page is open.
const pending = new Map(); // code -> { stage, from, label, until, timer }
const openPanels = new Set();
// A held tap is also written to this device at once, so a reload, a closed tab or a phone that drops
// the page in the background never loses it: the next time the board opens, it is saved before
// anything is drawn. Undo removes it. A blocked store still works for this visit, as before.
const HELD_KEY = 'ospeli-ed-held';
const kept = {
  all() { try { return JSON.parse(localStorage.getItem(HELD_KEY) || '{}') || {}; } catch { return {}; } },
  put(code, p) { try { const all = kept.all(); if (p) all[code] = { stage: p.stage, from: p.from, label: p.label, until: p.until }; else delete all[code]; if (Object.keys(all).length) localStorage.setItem(HELD_KEY, JSON.stringify(all)); else localStorage.removeItem(HELD_KEY); } catch { /* blocked: held in memory only */ } },
};
const fmtKpi = (k) => (k.value == null ? 'None yet' : k.unit === '%' ? `${Math.round(k.value * 100)}%` : k.unit === 'hours' ? `${k.value.toFixed(1)} h` : `${Math.round(k.value)} min`);

export async function render(el, ctx) {
  await moduleStyle('ed');
  const screen = SCREENS.includes(ctx.rest[0]) ? ctx.rest[0] : (FIRST[ctx.role] || 'board');
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Emergency department flow'), h('h1', {}, TITLES[screen])));
  const tabs = h('nav', { class: 'ed-tabs', 'aria-label': 'Emergency department' },
    SCREENS.map((s) => h('a', { href: `#/ed/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s])));
  const view = page(ctx, screen);
  const root = h('div', { class: 'mod-ed ed', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, view.el);
  el.append(root);
  await finishKept(ctx);
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  const tick = setInterval(() => view.load(), 60e3); // keep the minutes fresh
  return () => { off(); clearInterval(tick); flushAll(ctx); };
}

// Leaving the page saves what is held: a held tap is only ever undone by Undo.
function flushAll(ctx) {
  for (const [code, p] of pending) { clearTimeout(p.timer); pending.delete(code); saveStage(ctx, code, p).catch(() => {}); }
}
// Taps kept on this device from a page that was left during the hold (reload, closed tab): saved now.
async function finishKept(ctx) {
  for (const [code, p] of Object.entries(kept.all())) {
    if (pending.has(code) || saving.has(code)) continue; // still held, or being saved, on this open page
    try { await saveStage(ctx, code, p); ctx.toast(`${p.label}: ${STAGE_WORDS[p.stage].toLowerCase()} saved (tapped before the page closed)`); } catch (err) {
      ctx.toast(`${p.label}: ${STAGE_WORDS[p.stage].toLowerCase()} not saved. ${err.message}`);
      kept.put(code, null);
    }
  }
}
// Saving twice is harmless: the stage is written only from the stage it was tapped on.
const saving = new Set();
async function saveStage(ctx, code, p) {
  saving.add(code);
  try {
    await ctx.run('ospeli_codes_stage', { code, stage: p.stage, expectedStage: p.from });
    kept.put(code, null);
    if (FINAL.includes(p.stage)) await ctx.run('ospeli_codes_close', { code, reason: 'Episode finished' });
  } finally { saving.delete(code); }
}

function page(ctx, screen) {
  const box = h('div', { class: `ed-${screen}` });
  const ui = { mode: null, adding: false, ask: false, area: null, level: null, added: null };
  let data = null; let over = null;
  const props = proposalsCard(ctx, { describe, match: (p) => p.command.startsWith('ospeli_ed_') || (p.command === 'ospeli_codes_stage' && String(p.input?.stage || '').startsWith('ed.')) || (p.command === 'ospeli_codes_open' && p.input?.kind === CODE_KIND) });
  let busy = false;
  const load = async () => {
    [data, over] = await Promise.all([ctx.run('ospeli_ed_board', { ...(ui.area && screen === 'board' ? { area: ui.area } : {}) }), screen === 'overview' || screen === 'board' ? ctx.run('ospeli_ed_overview', {}) : null]);
    draw();
    await props.load();
  };
  // One command for a person, safely: a second tap while the first runs does nothing. Then the page reads again.
  async function act(cmd, input, words, onError) {
    if (busy) return null;
    busy = true;
    try {
      const out = await ctx.run(cmd, input);
      if (words) ctx.toast(words);
      return out;
    } catch (err) {
      if (!(onError && onError(err))) ctx.toast(`Not saved. ${err.message}`);
      return null;
    } finally { busy = false; await load(); }
  }
  const mayLog = can(ctx.role, 'ospeli_codes_stage') && can(ctx.role, 'ospeli_ed_handover_done');
  const who = () => h('p', { class: 'ed-hint', 'data-test': 'who-can' }, `${roleNames('ospeli_ed_handover_done')} can log arrivals and stages. You can see the board.`);

  // ---- a stage tap, held with Undo ----
  function hold(r, stage) {
    if (pending.has(r.code)) return;
    const p = { stage, from: r.stage, label: r.label, until: Date.now() + HOLD_SECONDS * 1000, timer: null };
    p.timer = setTimeout(async () => {
      if (pending.get(r.code) !== p) return;
      pending.delete(r.code);
      try { await saveStage(ctx, r.code, p); ctx.toast(`${r.label}: ${STAGE_WORDS[stage].toLowerCase()} saved`); } catch (err) { ctx.toast(`Not saved. ${err.message}`); }
      await load();
    }, HOLD_SECONDS * 1000);
    pending.set(r.code, p);
    kept.put(r.code, p);
    draw();
  }
  function undo(code) {
    const p = pending.get(code);
    if (!p) return;
    clearTimeout(p.timer);
    pending.delete(code);
    kept.put(code, null);
    ctx.toast(`Undone: ${p.label} is still at ${STAGE_WORDS[p.from].toLowerCase()}. Nothing was saved.`);
    draw();
  }

  // ---- one patient card ----
  function card(r) {
    const p = pending.get(r.code);
    const amb = r.mode === 'ambulance';
    const overDoor = amb && !r.handedOver && r.doorMinutes > SETTINGS.handoverMinutes;
    const facts = [r.status, r.modeWord ? (amb ? (r.handedOver ? 'Ambulance, handed over' : `Ambulance, at the door ${fmtWait(r.doorMinutes)}`) : r.modeWord) : null,
      r.areaWord, r.waitingWord ? `Waiting for: ${r.waitingWord.toLowerCase()}` : null].filter(Boolean);
    const key = `more-${r.code}`;
    const more = () => {
      const second = r.nextStages.filter((s) => !(MAIN[r.stage] || []).includes(s));
      return h('details', { class: 'ed-more', 'data-test': 'more', open: openPanels.has(key), ontoggle: (e) => { if (e.currentTarget.open) openPanels.add(key); else openPanels.delete(key); } },
        h('summary', {}, 'More'),
        second.length ? h('div', { class: 'ed-picks' }, second.map((s) => h('button', { class: 'btn btn-ghost', type: 'button', 'data-cmd': 'ospeli_codes_stage', 'data-stage': s, onclick: () => hold(r, s) }, stageWord(r.stage, s)))) : null,
        h('p', { class: 'ed-label' }, 'Area'),
        h('div', { class: 'ed-picks', role: 'group', 'aria-label': 'Area' }, Object.entries(AREAS).map(([k, w]) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(r.area === k), 'data-cmd': 'ospeli_ed_set_waiting', 'data-area': k,
          onclick: () => act('ospeli_ed_set_waiting', { code: r.code, area: r.area === k ? null : k }, `${r.label}: ${r.area === k ? 'area cleared' : w}`) }, w))),
        h('p', { class: 'ed-label' }, 'Waiting for'),
        h('div', { class: 'ed-picks', role: 'group', 'aria-label': 'Waiting for' }, Object.entries(WAITING_FOR).map(([k, w]) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(r.waitingFor === k), 'data-cmd': 'ospeli_ed_set_waiting', 'data-waiting': k,
          onclick: () => act('ospeli_ed_set_waiting', { code: r.code, waitingFor: r.waitingFor === k ? null : k }, `${r.label}: ${r.waitingFor === k ? 'cleared' : `waiting for ${w.toLowerCase()}`}`) }, w))),
        // How the patient came can be put right here (an ambulance saved as "Walked in" starts its handover clock from arrival).
        [h('p', { class: 'ed-label' }, r.modeWord ? 'How the patient came (tap to correct)' : 'How the patient came'), h('div', { class: 'ed-picks', role: 'group', 'aria-label': 'How the patient came' }, Object.entries(MODES).map(([k, w]) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(r.mode === k), 'data-cmd': 'ospeli_ed_arrival_mode', 'data-mode': k,
          disabled: r.mode === k, onclick: () => act('ospeli_ed_arrival_mode', { code: r.code, mode: k }, `${r.label}: ${w.toLowerCase()}`) }, w)))],
        r.stage === S.arrived ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_codes_close', 'data-test': 'remove',
          onclick: () => act('ospeli_codes_close', { code: r.code, reason: 'Opened in error', expectedStage: S.arrived }, `${r.label}: removed (added by mistake)`) }, 'Added by mistake? Remove') : null);
    };
    const buttons = p
      ? h('div', { class: 'ed-held', role: 'status', 'data-test': 'held' }, h('p', {}, h('b', {}, `${stageWord(p.from, p.stage)}`), ` saves in ${HOLD_SECONDS} seconds.`),
        h('button', { class: 'btn ed-undo', type: 'button', 'data-test': 'undo', onclick: () => undo(r.code) }, 'Undo'))
      : h('div', { class: 'ed-act' },
        amb && !r.handedOver ? h('button', { class: 'btn ed-handover', type: 'button', 'data-cmd': 'ospeli_ed_handover_done', 'data-test': 'handover',
          onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_ed_handover_done', { code: r.code }, `${r.label}: handed over`); } }, 'Handed over') : null,
        (MAIN[r.stage] || []).filter((s) => r.nextStages.includes(s)).map((s) => h('button', { class: 'btn ed-main', type: 'button', 'data-cmd': 'ospeli_codes_stage', 'data-stage': s, 'data-test': 'next', onclick: () => hold(r, s) }, stageWord(r.stage, s))));
    return h('li', { class: `ed-card st-${(r.stage || '').replace('ed.', '')}${overDoor ? ' is-alert' : ''}`, 'data-code': r.code, 'data-stage': r.stage },
      h('div', { class: 'ed-card-head' }, h('b', { class: 'ed-who' }, r.label), h('span', { class: 'ed-time', 'data-test': 'minutes-in' }, `${fmtWait(r.minutesIn)} in`)),
      h('p', { class: 'ed-facts' }, facts.join(' · ')),
      mayLog ? [buttons, p ? null : more()] : null);
  }

  // ---- New arrival ----
  function arrival() {
    if (!mayLog) return null;
    // The card just added is marked, and one tap takes the nurse to it: the page never jumps by itself.
    const justAdded = ui.added && data.patients.find((r) => r.code === ui.added.code && r.stage === S.arrived);
    if (!ui.adding) return [h('button', { class: 'btn ed-main ed-new', type: 'button', 'data-test': 'new-arrival', onclick: () => { ui.adding = true; draw(); } }, 'New arrival'),
      justAdded ? h('p', { class: 'ed-added', 'data-test': 'just-added' }, `${justAdded.label} added. `,
        h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'show-added', onclick: () => box.querySelector(`.ed-card[data-code="${justAdded.code}"]`)?.scrollIntoView({ block: 'center' }) }, `Show ${justAdded.label}`)) : null];
    const add = async (again) => {
      const made = await act('ospeli_codes_open', { kind: CODE_KIND, service: SERVICE, source: 'walk-in', placeId: PLACE, ...(again ? { again: true } : {}) }, null, (err) => {
        if (err.code === 'conflict' && err.detail?.confirm === 'again') { ui.ask = true; return true; }
        return false;
      });
      if (!made) { draw(); return; }
      const mode = ui.mode;
      Object.assign(ui, { adding: false, ask: false, mode: null });
      ui.added = { code: made.code, label: made.label }; // the list puts the longest stay first: a line says where the new card is
      await act('ospeli_ed_arrival_mode', { code: made.code, mode }, `${made.label} arrived (${MODES[mode].toLowerCase()})`);
    };
    return h('section', { class: 'card ed-arrival', 'data-test': 'arrival', 'aria-labelledby': 'ed-arr-h' },
      h('h2', { id: 'ed-arr-h' }, 'New arrival'),
      h('p', { class: 'ed-label' }, 'How did the patient come?'),
      h('div', { class: 'ed-picks', role: 'group', 'aria-label': 'How the patient came' }, Object.entries(MODES).map(([k, w]) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(ui.mode === k), 'data-mode': k,
        onclick: () => { ui.mode = k; ui.ask = false; draw(); } }, w))),
      ui.ask ? [h('p', { class: 'ed-hint', 'data-test': 'ask-again' }, 'A patient was added a moment ago. Is this another patient?'),
        h('div', { class: 'ed-picks' }, h('button', { class: 'btn', type: 'button', 'data-cmd': 'ospeli_codes_open', 'data-test': 'again-yes', onclick: () => add(true) }, 'Yes, another patient'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { Object.assign(ui, { adding: false, ask: false, mode: null }); draw(); } }, 'No, same patient'))]
        : h('div', { class: 'ed-picks' },
          h('button', { class: 'btn ed-add', type: 'button', 'data-cmd': 'ospeli_codes_open', 'data-test': 'add-arrival', disabled: !ui.mode, onclick: () => add(false) }, ui.mode ? 'Add arrival' : 'Pick how the patient came'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { Object.assign(ui, { adding: false, mode: null }); draw(); } }, 'Cancel')),
      h('p', { class: 'ed-hint' }, 'The time is stamped now. A new patient code is made: no name is ever kept.'));
  }

  // ---- the escalation level: a person sets it in two taps (level, confirm) ----
  function escalation() {
    const e = over?.escalation || data.escalation;
    const may = can(ctx.role, 'ospeli_ed_escalation_set');
    return h('section', { class: 'card ed-esc', 'data-test': 'escalation', 'data-level': String(e.level), 'aria-labelledby': 'ed-esc-h' },
      h('h2', { id: 'ed-esc-h' }, 'Escalation level'),
      h('p', { class: `ed-level lv-${e.level}`, 'data-test': 'level' }, e.levelWord),
      e.setAt ? h('p', { class: 'ed-hint' }, `Set ${new Date(e.setAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} by ${roleById(e.byRole)?.name || e.byRole}.`) : h('p', { class: 'ed-hint' }, 'Not changed yet.'),
      over ? h('ul', { class: 'ed-triggers', 'data-test': 'triggers' }, over.escalation.triggers.map((t) => h('li', { 'data-met': String(t.met) }, `${t.met ? 'Met' : 'Not met'}: ${t.word} (now ${t.value})`))) : null,
      may ? [h('div', { class: 'ed-picks', role: 'group', 'aria-label': 'Set the level' }, Object.entries(LEVELS).map(([k, w]) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(Number(k) === (ui.level ?? e.level)), 'data-level': k,
        disabled: Number(k) === e.level, onclick: () => { ui.level = Number(k); draw(); } }, w.replace(/^Level \d: /, `${k}: `)))),
        ui.level && ui.level !== e.level ? h('div', { class: 'ed-picks' }, h('button', { class: 'btn', type: 'button', 'data-cmd': 'ospeli_ed_escalation_set', 'data-test': 'confirm-level',
          onclick: () => { const level = ui.level; ui.level = null; act('ospeli_ed_escalation_set', { level, expectedLevel: e.level }, `Escalation: ${LEVELS[level].toLowerCase()}`); } }, `Confirm ${LEVELS[ui.level].toLowerCase()}`),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { ui.level = null; draw(); } }, 'Cancel')) : null]
        : h('p', { class: 'ed-hint' }, `${roleNames('ospeli_ed_escalation_set')} can set the level.`),
      h('p', { class: 'ed-hint' }, 'Four example levels, named locally. Always a person\'s decision.'));
  }

  function countsRow() {
    const n = data.counts;
    const stat = (k, word, v, alert = false) => h('div', { class: `stat${alert ? ' is-alert' : ''}`, 'data-count': k }, h('span', {}, word), h('b', {}, String(v)));
    return h('div', { class: 'ed-counts', 'data-test': 'counts' }, stat('in', 'In the department', n.inDepartment), stat('triage', 'Waiting for triage', n.waitingTriage),
      stat('seen', 'Waiting to be seen', n.waitingSeen), stat('bed', 'Waiting for a bed', n.waitingBed, n.waitingBed > 0));
  }

  function guideCard() {
    const g = over.guide;
    const mayToggle = can(ctx.role, 'ospeli_ed_guide_set');
    return h('section', { class: 'card ed-guide', 'data-test': 'guide', 'data-on': String(g.on), 'aria-labelledby': 'ed-guide-h' },
      h('div', { class: 'ed-guide-head' }, h('h2', { id: 'ed-guide-h' }, 'Guide'),
        mayToggle ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'aria-pressed': String(g.on), 'data-cmd': 'ospeli_ed_guide_set', 'data-test': 'guide-switch',
          onclick: () => act('ospeli_ed_guide_set', { on: !g.on }, `Guide ${g.on ? 'off' : 'on'}`) }, g.on ? 'Guide on: switch off' : 'Guide off: switch on') : null),
      g.on ? [h('p', { class: 'ed-hint' }, 'Fixed rules, not AI. They suggest; a person decides. Nothing changes until someone taps.'),
        g.suggestions.length ? h('ul', { class: 'ed-sugg' }, g.suggestions.map((s) => h('li', { 'data-rule': s.rule, 'data-test': 'suggestion' },
          h('p', {}, h('b', {}, s.text)), h('p', { class: 'ed-hint' }, s.why),
          s.actions.map((a) => (can(ctx.role, a.command) ? h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': a.command, 'data-test': 'follow', onclick: (e) => { e.currentTarget.disabled = true; act(a.command, a.input, a.label.replace(/^Set /, 'Escalation: ')); } }, a.label)
            : h('p', { class: 'ed-hint' }, `${a.label}: ${roleNames(a.command)}.`))),
          h('details', { class: 'ed-def' }, h('summary', {}, 'Why this rule'), h('p', {}, s.basis)))))
          : h('p', { 'data-test': 'no-suggestion' }, 'Nothing to suggest right now.')]
        : h('p', { 'data-test': 'guide-off' }, 'The guide is off. The board, the stages, the level and the measures work the same.'),
      mayToggle ? null : h('p', { class: 'ed-hint' }, `${roleNames('ospeli_ed_guide_set')} can switch the guide on or off.`));
  }

  function kpis() {
    const sub = (k) => ({
      'time-in-department': `${k.numerator} of ${k.denominator} left within ${SETTINGS.inDepartmentHours} h (example setting). Median ${k.medianMinutes == null ? '–' : fmtWait(Math.round(k.medianMinutes))}.`,
      'ed-time-to-triage': `Median of ${k.n} triaged.${k.leftOut ? ` ${k.leftOut} left with no triage time, left out.` : ''}`,
      'decision-to-departure': `Median of ${k.n} admitted. ${k.over} over ${SETTINGS.admitWaitHours} h (example setting).`,
      'ambulance-handover': `Median of ${k.n} handovers. ${k.over} over ${SETTINGS.handoverMinutes} min (example setting).`,
      'left-before-seen': `${k.numerator} of ${k.denominator} attendances that left.`,
    }[k.id]);
    return h('section', { class: 'section', 'aria-labelledby': 'ed-kpi-h' },
      h('h2', { id: 'ed-kpi-h' }, `Measures, last ${over.period.days} days`),
      h('p', { class: 'ed-hint' }, 'Worked out from the event log on this device. They measure the department\'s flow, never a nurse, doctor or shift.'),
      h('div', { class: 'ed-kpis' }, over.kpis.map((k) => h('div', { class: 'card ed-kpi', 'data-kpi': k.id, 'data-n': String(k.n ?? 0) },
        h('p', { class: 'ed-kpi-name' }, k.name), h('p', { class: 'ed-kpi-value' }, fmtKpi(k)), h('p', { class: 'ed-hint' }, sub(k)),
        h('details', { class: 'ed-def', 'data-test': 'definition' }, h('summary', {}, 'How it is counted'),
          h('p', {}, k.definition), h('p', {}, `Counts: ${k.counts}`), h('p', {}, `Out of: ${k.outOf}`), h('p', {}, `Leaves out: ${k.leavesOut}`), h('p', {}, `Source: ${k.source}`), h('p', {}, `Target: ${k.targetText}`))))));
  }

  // ---- left in the last 30 minutes: a "Left" saved by mistake is put back in one tap (ospeli/ospeli#307) ----
  // A person only (ospeli_codes_reopen is people only). A new event: the "Left" and the close stay in the log.
  function recentlyLeft() {
    const left = data.recentlyLeft || [];
    if (!left.length) return null;
    const mayPut = can(ctx.role, 'ospeli_codes_reopen');
    return h('section', { class: 'card ed-left', 'data-test': 'recently-left', 'aria-labelledby': 'ed-left-h' },
      h('h2', { id: 'ed-left-h' }, `Left in the last ${data.putBackMinutes} minutes`),
      h('p', { class: 'ed-hint' }, 'Marked as left by mistake? Put the patient back on the board. The time in the department counts from the first arrival.'),
      h('ul', { class: 'ed-list' }, left.map((r) => h('li', { 'data-code': r.code, 'data-stage': r.stage },
        h('span', {}, h('b', {}, r.label), ` · ${r.leftWord} ${new Date(r.closedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`),
        mayPut ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_codes_reopen', 'data-test': 'put-back',
          onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_codes_reopen', { code: r.code, reason: 'Closed by mistake', takeBackStage: r.stage }, `${r.label}: put back on the board`); } }, `Put back ${r.label}`) : null))),
      mayPut ? null : h('p', { class: 'ed-hint' }, `${roleNames('ospeli_codes_reopen')} can put a patient back.`));
  }

  const comingLater = () => h('details', { class: 'card ed-later', 'data-test': 'coming-later' }, h('summary', {}, `Coming later (${over.comingLater.length})`),
    h('ul', {}, over.comingLater.map((c) => h('li', { 'data-later': c.id }, c.name))));
  const notFor = () => h('p', { class: 'card meta notice', 'data-test': 'not-for' }, data.note);

  function draw() {
    if (!data) return;
    const rows = data.patients;
    let body;
    if (screen === 'board') {
      body = [arrival(), countsRow(),
        h('div', { class: 'ed-picks ed-filter', role: 'group', 'aria-label': 'Area' }, [['', 'All areas'], ...Object.entries(AREAS)].map(([k, w]) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String((ui.area || '') === k), 'data-filter': k || 'all',
          onclick: () => { ui.area = k || null; load(); } }, w))),
        rows.length ? h('ul', { class: 'ed-cards', 'data-test': 'board' }, rows.map(card))
          : h('p', { class: 'ed-empty', 'data-test': 'empty' }, ui.area ? 'No one in this area now.' : 'No one is in the department on this device. Tap New arrival when a patient arrives.'),
        recentlyLeft(), mayLog ? null : who(), escalation(), notFor()];
    } else if (screen === 'handover') {
      const waiting = rows.filter((r) => r.mode === 'ambulance' && !r.handedOver).sort((a, b) => b.doorMinutes - a.doorMinutes);
      body = [h('p', { class: 'ed-hint' }, `Ambulances that arrived and are waiting to hand over, longest first. Limit ${SETTINGS.handoverMinutes} minutes: example setting, not a standard.`),
        waiting.length ? h('ul', { class: 'ed-cards', 'data-test': 'waiting-ambulances' }, waiting.map(card)) : h('p', { class: 'ed-empty', 'data-test': 'empty' }, 'No ambulance is waiting to hand over.'),
        h('section', { class: 'section', 'aria-labelledby': 'ed-ho-h' }, h('h2', { id: 'ed-ho-h' }, 'Handed over, last 24 hours'),
          data.recentHandovers.length ? h('ul', { class: 'ed-list', 'data-test': 'handed-over' }, data.recentHandovers.map((r) => h('li', { class: r.doorMinutes > SETTINGS.handoverMinutes ? 'is-over' : null },
            `${r.label}: ${fmtWait(r.doorMinutes)} at the door${r.doorMinutes > SETTINGS.handoverMinutes ? ' (over the limit)' : ''}`))) : h('p', { class: 'ed-hint' }, 'None yet.')),
        mayLog ? null : who(), h('p', { class: 'ed-hint' }, 'A view for the ambulance crew is coming later.')];
    } else if (screen === 'beds') {
      const beds = rows.filter((r) => r.stage === S.admit || r.stage === S.bed).sort((a, b) => b.hoursSinceDecision - a.hoursSinceDecision);
      body = [h('p', { class: 'card notice', 'data-test': 'bed-board-note' }, 'Decisions to admit made here do not reach the bed board yet (coming later). Ask for the bed on the bed board as today.'),
        beds.length ? h('ul', { class: 'ed-list ed-beds', 'data-test': 'bed-waits' }, beds.map((r) => h('li', { class: r.hoursSinceDecision >= SETTINGS.admitWaitHours ? 'is-over' : null, 'data-code': r.code },
          h('b', {}, r.label), ` · ${r.hoursSinceDecision} h since the decision to admit · ${r.bedAsked ? 'bed asked for' : 'bed not asked for yet'}${r.hoursSinceDecision >= SETTINGS.admitWaitHours ? ` · over ${SETTINGS.admitWaitHours} h (example setting)` : ''}`)))
          : h('p', { class: 'ed-empty', 'data-test': 'empty' }, 'No decision to admit is waiting for a bed.'),
        h('p', { class: 'ed-hint' }, 'Finding the bed belongs to the whole hospital. The charge nurse marks "Bed asked for" and "Left for the ward" on the board.')];
    } else {
      body = [escalation(), guideCard(), countsRow(), kpis(), comingLater(), notFor()];
    }
    setKids(box, props.el, body);
    const added = ui.added && box.querySelector(`.ed-card[data-code="${ui.added.code}"]`);
    if (added) added.classList.add('is-new');
  }
  return { el: box, load, draw };
}

function describe(p) {
  const i = p.input || {};
  const who = String(i.code || '').replace(/^pc-0*/, 'Patient P');
  switch (p.command) {
    case 'ospeli_ed_set_waiting': return `${who}: ${[i.area !== undefined ? `area ${AREAS[i.area] || 'cleared'}` : null, i.waitingFor !== undefined ? `waiting for ${(WAITING_FOR[i.waitingFor] || 'nothing').toLowerCase()}` : null].filter(Boolean).join(', ')}`;
    case 'ospeli_ed_escalation_set': return `Set the escalation level to ${LEVELS[i.level]?.toLowerCase() || i.level}`;
    case 'ospeli_codes_stage': return `${who}: ${STAGE_WORDS[i.stage] || i.stage}`;
    default: return null;
  }
}
