// Maternity and children's flow: the screens. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
// One page address (#/maternity); the role decides what shows first:
//   charge midwife (phone): the unit's flow board, one big "New arrival" button, each patient by
//     code with the moves that may come next, Undo right after a slip; then the counts
//   neonatal unit charge nurse (phone): the counts first (care spaces open and in use), then the board
//   closures to admissions (slice 2): a plain line at the top while the unit is closed, with Reopen;
//     "Close to admissions…" asks why and who decided before it saves; Undo for a slip; the log
//   transfers out of the neonatal care spaces (slice 3): "A baby left for another unit…" asks where to
//     and why (picks only), asks about a double tap, Undo for a slip; the log and "Transfers out for capacity"
//   patient flow coordinator, operations manager and others: what needs attention (the guide), the
//     counts, the board side by side at 1280 px, the measures and the guide switch
// Operations only: places, times and counts. No clinical detail is asked for or shown.
import { roundPercent } from '../../core/percent.js';
import { exampleDataNotice } from '../kpi-tiles.js';
import { h, setKids, fmtWait, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';
import { codeLabel, SITE_LIST_WORDS } from '../../core/codes.js';
import { CODE_KINDS } from './commands.js';

const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (ids) => ids.map((r) => roleById(r)?.name || r).join(', ');
const FRONT_LINE = ['midwife-in-charge', 'neonatal-nic'];
// Who may move a maternity stay: the kind's own roles, not every role that may move any kind of code.
const STAGE_ROLES = CODE_KINDS[0].stageRoles;
// What a move is called on its button.
const MOVE_WORDS = { 'birthing-room': 'To a birthing room', postnatal: 'To a postnatal bed', 'ready-home': 'Ready to go home', 'assessment.back': 'Back to assessment area' };
const COUNT_WORDS = { roomsOpen: 'Birthing rooms open', spacesOpen: 'Neonatal care spaces open', spacesInUse: 'Neonatal care spaces in use' };
const pct = (x, n, d) => (x == null ? 'Not enough data yet' : `${roundPercent(x, n, d)}%`);
const mins = (x) => (x == null ? 'Not enough data yet' : fmtWait(x));

function laterBox(items) {
  return h('details', { class: 'card later-box', 'data-test': 'page-coming-later' },
    h('summary', {}, `Coming later (${items.length})`),
    h('ul', { class: 'later-list' }, items.map((x) => h('li', {}, `${x.name}: ${x.note.replace(/^Planned, not built yet:?\s*/, 'planned, not built yet. ')}`.replace(/\.\s*$/, '.')))));
}

export async function render(el, ctx) {
  await moduleStyle('maternity');
  const role = ctx.role;
  const manager = !FRONT_LINE.includes(role);
  const mayOpen = can(role, 'ospeli_codes_open');
  const mayMove = can(role, 'ospeli_codes_stage');
  const mayClose = can(role, 'ospeli_codes_close');
  const mayCount = can(role, 'ospeli_maternity_counts_set');
  const mayGuide = can(role, 'ospeli_maternity_guide_set');
  const mayCloseUnit = can(role, 'ospeli_maternity_close');
  const mayTransfer = can(role, 'ospeli_maternity_transfer_out');

  const root = h('div', { class: 'mod-maternity mat', 'data-role': role, 'data-view': manager ? 'manager' : 'front-line' });
  const stale = await exampleDataNotice(ctx.core);
  if (stale) el.append(stale);
  el.append(root);

  // What this person opened or picked survives a redraw (after a save, or another tab's change).
  const ui = { arrival: false, source: null, ask: null, open: null, leaving: null, reason: null, counting: false, counts: null, busy: false, saved: null, msg: null,
    closing: false, closeWhy: null, closeWho: null, moving: false, moveTo: null, moveWhy: null, moveAsk: false };
  let data = null; let log = null; let trf = null;
  const props = proposalsCard(ctx, { match: (p) => /^ospeli_(maternity_|codes_)/.test(p.command), describe: (p) => describeProposal(p) });

  const load = async () => {
    try {
      [data, log, trf] = await Promise.all([ctx.run('ospeli_maternity_board', {}), ctx.run('ospeli_maternity_closures', { limit: manager ? 10 : 3 }).catch(() => null),
        ctx.run('ospeli_maternity_transfers', { limit: manager ? 10 : 3 }).catch(() => null)]);
    } catch (err) { data = null; ui.msg = `Could not read the board. ${err.message}`; }
    draw();
    await props.load();
  };

  // Run a command, then read again and draw once. `undo`: what one tap puts back (a new event; nothing is erased).
  // `onError(err)`: returns true when the screen handles the refusal itself (a question, not an error).
  async function act(cmd, input, words, undo = null, { onError } = {}) {
    if (ui.busy) return null;
    ui.busy = true;
    try {
      const out = await ctx.run(cmd, input);
      ui.saved = out.status === 'proposed' ? { text: `Sent for a person to accept: ${words}` } : { text: `Saved: ${words}`, undo: typeof undo === 'function' ? undo(out) : undo, at: Date.now() };
      ui.msg = null;
      return out;
    } catch (err) {
      if (onError?.(err)) { ui.msg = null; return null; }
      ui.msg = `Not saved. ${err.message}`;
      ctx.toast(ui.msg);
      return null;
    } finally {
      ui.busy = false;
      ui.justSaved = true;
      await load();
    }
  }

  function describeProposal(p) {
    const i = p.input || {};
    if (p.command === 'ospeli_maternity_counts_set') return `Suggested counts: ${Object.entries(COUNT_WORDS).filter(([k]) => i[k] != null).map(([k, w]) => `${w} ${i[k]}`).join(', ')}`;
    if (p.command === 'ospeli_codes_open') return 'Suggested: a new arrival in the assessment area';
    if (p.command === 'ospeli_maternity_close') return `Suggested: close to admissions (${(data?.picks?.closureReasons?.[i.reason] || i.reason || '').toLowerCase()})`;
    if (p.command === 'ospeli_maternity_reopen') return 'Suggested: reopen to admissions';
    if (p.command === 'ospeli_codes_stage') return `Suggested: ${String(i.code || '').replace(/^pc-0*/, 'Patient P')} ${(MOVE_WORDS[i.stage] || i.stage || '').toLowerCase()}`;
    if (p.command === 'ospeli_codes_close') return `Suggested: ${String(i.code || '').replace(/^pc-0*/, 'Patient P')} left the unit (${i.reason})`;
    return null;
  }

  // ---------------------------------------------------------------- pieces
  const head = () => h('div', { class: 'page-head' }, h('div', {},
    h('p', { class: 'eyebrow' }, 'Maternity and children\'s flow'),
    h('h1', {}, data?.unit ? `${data.unit.name}: flow board` : 'Maternity flow board')));

  function savedLine() {
    if (!ui.saved && !ui.msg) return null;
    const fresh = ui.saved?.undo && Date.now() - ui.saved.at < (data?.picks?.undoMinutes ?? 10) * 60e3;
    return h('div', { class: `card mat-saved${ui.msg ? ' is-error' : ''}`, 'data-test': 'saved', tabindex: '-1', role: 'status' },
      h('p', {}, ui.msg || ui.saved.text),
      fresh && !ui.msg ? h('button', { class: 'btn btn-ghost mat-undo', type: 'button', 'data-test': 'undo', 'data-cmd': ui.saved.undo.cmd,
        onclick: () => { const u = ui.saved.undo; ui.saved = null; act(u.cmd, u.input, u.words); } }, 'Undo') : null);
  }

  // One big button; the arrival form asks the one pick it needs.
  function arrivalCard() {
    if (!mayOpen || !data?.unit) return null;
    if (!ui.arrival) {
      return h('button', { class: 'btn btn-big mat-main', type: 'button', 'data-test': 'new-arrival', onclick: () => { ui.arrival = true; ui.source = null; ui.ask = null; draw(); root.querySelector('[data-test="arrival-source"] button')?.focus(); } }, 'New arrival in the assessment area');
    }
    const picks = data.picks.sources;
    // The same arrival within two minutes is refused as a double tap. Two walk-ins close together are
    // normal, so the screen asks, and "Yes" sends it again with again: true (Critic, #264, blocker 1).
    const send = (again = false) => {
      const source = ui.source;
      const input = { kind: 'maternity-stay', service: 'maternity-care', source, placeId: data.unit.id, ...(again ? { again: true } : {}) };
      ui.arrival = false; ui.ask = null;
      return act('ospeli_codes_open', input, 'new arrival, waiting in the assessment area', (out) => (out.code ? { cmd: 'ospeli_codes_close', input: { code: out.code, reason: 'Opened in error' }, words: `${out.label} taken back (opened in error)` } : null),
        { onError: (err) => { if (err.detail?.confirm !== 'again') return false; ui.arrival = true; ui.source = source; ui.ask = { label: err.detail.code ? codeLabel(err.detail.code) : 'A patient' }; return true; } });
    };
    if (ui.ask) {
      return h('div', { class: 'card mat-form', 'data-test': 'arrival-form' },
        h('div', { class: 'mat-ask', role: 'alert', 'data-test': 'again' },
          h('h2', {}, 'Is this another patient?'),
          h('p', {}, `${ui.ask.label} arrived the same way (${(picks[ui.source] || ui.source).toLowerCase()}) a moment ago. If this is a different patient, save them too. If you tapped twice, nothing more is needed.`)),
        h('div', { class: 'mat-row' },
          h('button', { class: 'btn mat-save', type: 'button', 'data-cmd': 'ospeli_codes_open', 'data-test': 'again-yes', disabled: ui.busy, onclick: () => send(true) }, 'Yes, another patient'),
          h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'again-no', onclick: () => { ui.ask = null; ui.arrival = false; ui.source = null; draw(); } }, 'No, same patient')));
    }
    return h('div', { class: 'card mat-form', 'data-test': 'arrival-form' },
      h('h2', { id: 'mat-arr-q' }, 'How did the patient arrive?'),
      h('div', { class: 'mat-picks', role: 'group', 'aria-labelledby': 'mat-arr-q', 'data-test': 'arrival-source' }, Object.entries(picks).map(([id, word]) =>
        h('button', { class: 'mat-pick', type: 'button', 'aria-pressed': String(ui.source === id), 'data-value': id, onclick: () => { ui.source = id; draw(); } }, word))),
      h('p', { class: 'meta' }, 'A code is made for the stay ("Patient P…"). No name, date of birth or record number.'),
      h('p', { class: 'meta', 'data-test': 'site-list' }, SITE_LIST_WORDS),
      h('div', { class: 'mat-row' },
        h('button', { class: 'btn mat-save', type: 'button', 'data-cmd': 'ospeli_codes_open', 'data-test': 'arrival-save', disabled: !ui.source || ui.busy, onclick: () => send(false) },
          ui.source ? 'Save arrival' : 'Pick how they arrived'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { ui.arrival = false; draw(); } }, 'Cancel')));
  }

  function stayRow(col, s) {
    const open = ui.open === s.code;
    const leaving = ui.leaving === s.code;
    const moves = s.nextStages.filter((x) => x !== 'assessment.back' || col.id !== 'assessment');
    return h('li', { class: `mat-stay${open ? ' is-open' : ''}`, 'data-code': s.code, 'data-test': 'stay' },
      h('button', { class: 'mat-who', type: 'button', 'aria-expanded': String(open), onclick: () => { ui.open = open ? null : s.code; ui.leaving = null; ui.reason = null; draw(); } },
        h('b', {}, s.label), h('span', {}, `since ${s.sinceClock} · ${fmtWait(s.minutes)}`)),
      open && (mayMove || mayClose) ? h('div', { class: 'mat-moves' },
        mayMove ? moves.map((st) => h('button', { class: 'btn btn-ghost mat-move', type: 'button', 'data-cmd': 'ospeli_codes_stage', 'data-stage': st,
          onclick: () => {
            ui.open = null;
            const back = { assessment: 'assessment.back', 'birthing-room': 'birthing-room', postnatal: 'postnatal', 'ready-home': 'ready-home' }[col.id];
            act('ospeli_codes_stage', { code: s.code, stage: st, expectedStage: s.stage }, `${s.label} ${MOVE_WORDS[st].toLowerCase()}`,
              { cmd: 'ospeli_codes_stage', input: { code: s.code, stage: back, expectedStage: st }, words: `${s.label} back to ${col.word.toLowerCase()}` });
          } }, MOVE_WORDS[st])) : null,
        mayClose ? (leaving ? leavePanel(s) : h('button', { class: 'btn btn-ghost mat-move', type: 'button', 'data-test': 'leave', onclick: () => { ui.leaving = s.code; ui.reason = null; draw(); } }, 'Left the unit…')) : null) : null);
  }
  function leavePanel(s) {
    return h('div', { class: 'mat-form mat-leave', 'data-test': 'leave-panel' },
      h('p', { class: 'mat-q', id: `lv-${s.code}` }, 'How did they leave?'),
      h('div', { class: 'mat-picks', role: 'group', 'aria-labelledby': `lv-${s.code}` }, data.picks.leave.map((r) =>
        h('button', { class: 'mat-pick', type: 'button', 'aria-pressed': String(ui.reason === r), 'data-value': r, onclick: () => { ui.reason = r; draw(); } }, r))),
      h('p', { class: 'meta' }, 'Leaving closes the stay\'s code: it cannot be undone. Check before you save.'),
      h('button', { class: 'btn mat-save', type: 'button', 'data-cmd': 'ospeli_codes_close', 'data-test': 'leave-save', disabled: !ui.reason || ui.busy,
        onclick: () => { const reason = ui.reason; ui.leaving = null; ui.open = null; act('ospeli_codes_close', { code: s.code, reason, expectedStage: s.stage }, `${s.label} left the unit (${reason.toLowerCase()})`); } },
      ui.reason ? `Save: ${ui.reason.toLowerCase()}` : 'Pick how they left'));
  }

  // ---- closures to admissions ----
  const undoClosure = (words) => (out) => (out.events?.[0] ? { cmd: 'ospeli_maternity_closure_undo', input: { seq: out.events[0] }, words } : null);
  // While closed: one plain line at the top of the page, for everyone, with Reopen for those who may.
  function closedBanner() {
    const c = data?.closure;
    if (!c?.closed) return null;
    return h('section', { class: 'card mat-closed', 'data-test': 'closed-banner', role: 'status' },
      h('p', { class: 'mat-closed-head' }, `Closed to admissions since ${c.sinceClock}`),
      h('p', {}, `Why: ${c.reasonWord}. Decided by: ${c.decidedByName}.`),
      mayCloseUnit ? h('button', { class: 'btn mat-save', type: 'button', 'data-cmd': 'ospeli_maternity_reopen', 'data-test': 'reopen', disabled: ui.busy,
        onclick: () => act('ospeli_maternity_reopen', {}, 'open to admissions again', undoClosure('reopening taken back: still closed')) }, 'Reopen to admissions') : null);
  }
  function closuresCard() {
    const c = data?.closure;
    if (!c) return null;
    const k = c.kpi;
    const body = [];
    if (!c.closed) body.push(h('p', { class: 'mat-open-line', 'data-test': 'closure-state' }, 'Open to admissions.'));
    else body.push(h('p', { class: 'meta', 'data-test': 'closure-state' }, `Closed since ${c.sinceClock} (shown at the top of the page).`));
    if (mayCloseUnit && !c.closed) body.push(ui.closing ? closeForm() : h('button', { class: 'btn btn-ghost mat-move', type: 'button', 'data-test': 'close-open', onclick: () => { ui.closing = true; ui.closeWhy = null; ui.closeWho = null; draw(); } }, 'Close to admissions…'));
    if (!mayCloseUnit) body.push(h('p', { class: 'meta', 'data-test': 'who-can-close' }, `Closures are recorded by: ${roleNames(commandByName('ospeli_maternity_close').roles)}.`));
    if (k) {
      body.push(h('div', { class: 'mat-kpi', 'data-kpi': k.id },
        h('p', { class: 'mat-kpi-name' }, `${k.name}, last ${data.period.days} days`), h('p', { class: 'mat-kpi-val' }, pct(k.value)),
        h('p', { class: 'meta' }, `${Math.round(k.numerator)} of ${Math.round(k.denominator)} hours closed; ${k.n} ${k.n === 1 ? 'closure' : 'closures'}${k.takenBack ? `; ${k.takenBack} taken back as a slip, left out` : ''}.`),
        k.definition ? h('details', { class: 'mat-def' }, h('summary', {}, 'How it is worked out'),
          h('p', {}, k.definition), h('p', {}, `Counts: ${k.counts}`), h('p', {}, `Out of: ${k.outOf}`), h('p', {}, `Leaves out: ${k.leavesOut}`), h('p', {}, `Source: ${k.source}. ${k.targetText}`)) : null));
    }
    if (log?.closures) {
      body.push(h('h3', {}, `Closures log, last ${log.period?.days ?? 30} days`));
      body.push(log.closures.length ? h('ul', { class: 'mat-list mat-log', 'data-test': 'closures-log' }, log.closures.map((x) => h('li', { class: 'mat-log-row', 'data-test': 'closure' },
        h('p', {}, h('b', {}, `${x.closedDate} ${x.closedClock}`), x.openNow ? ' to now' : ` to ${x.reopenedClock}`, ` · ${x.hours < 1 ? `${Math.round(x.hours * 60)} min` : `${Math.round(x.hours * 10) / 10} h`}`),
        h('p', { class: 'meta' }, `${x.reasonWord}. Decided by: ${x.decidedByName}.`))))
        : h('p', { class: 'meta' }, 'No closures in this period.'));
      if (log.truncated) body.push(h('p', { class: 'meta' }, `Showing the latest ${log.closures.length} of ${log.total}.`));
    }
    return h('section', { class: 'card mat-sec', 'data-test': 'closures' }, h('h2', {}, 'Closures to admissions'), ...body);
  }
  function closeForm() {
    const reasons = data.picks.closureReasons; const who = data.picks.deciders;
    const ready = ui.closeWhy && ui.closeWho;
    return h('div', { class: 'mat-form', 'data-test': 'close-form' },
      h('p', { class: 'mat-q', id: 'mat-cl-why' }, 'Why is the unit closing to admissions?'),
      h('div', { class: 'mat-picks', role: 'group', 'aria-labelledby': 'mat-cl-why', 'data-test': 'close-reason' }, Object.entries(reasons).map(([id, w]) =>
        h('button', { class: 'mat-pick', type: 'button', 'aria-pressed': String(ui.closeWhy === id), 'data-value': id, onclick: () => { ui.closeWhy = id; draw(); } }, w))),
      h('p', { class: 'mat-q', id: 'mat-cl-who' }, 'Who decided?'),
      h('div', { class: 'mat-picks', role: 'group', 'aria-labelledby': 'mat-cl-who', 'data-test': 'close-who' }, who.map((r) =>
        h('button', { class: 'mat-pick', type: 'button', 'aria-pressed': String(ui.closeWho === r.id), 'data-value': r.id, onclick: () => { ui.closeWho = r.id; draw(); } }, r.name))),
      h('p', { class: 'meta' }, 'A role, never a name. Arrivals can still be recorded while the unit is closed.'),
      h('div', { class: 'mat-row' },
        h('button', { class: 'btn mat-save', type: 'button', 'data-cmd': 'ospeli_maternity_close', 'data-test': 'close-save', disabled: !ready || ui.busy,
          onclick: () => { const input = { reason: ui.closeWhy, decidedBy: ui.closeWho }; ui.closing = false; act('ospeli_maternity_close', input, `closed to admissions (${reasons[input.reason].toLowerCase()})`, undoClosure('closure taken back')); } },
        !ui.closeWhy ? 'Pick why' : !ui.closeWho ? 'Pick who decided' : 'Save: closed to admissions'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { ui.closing = false; draw(); } }, 'Cancel')));
  }

  // ---- transfers out of the neonatal care spaces (slice 3) ----
  function transfersCard() {
    if (!trf?.unit) return null;
    const k = trf.kpi;
    const body = [];
    if (mayTransfer) body.push(ui.moving ? transferForm() : h('button', { class: `btn ${role === 'neonatal-nic' ? 'mat-main-2' : 'btn-ghost mat-move'}`, type: 'button', 'data-test': 'transfer-open',
      onclick: () => { ui.moving = true; ui.moveTo = null; ui.moveWhy = null; ui.moveAsk = false; draw(); root.querySelector('[data-test="transfer-to"] button')?.focus(); } }, 'A baby left for another unit…'));
    else body.push(h('p', { class: 'meta', 'data-test': 'who-can-transfer' }, `Transfers out are recorded by: ${roleNames(commandByName('ospeli_maternity_transfer_out').roles)}.`));
    if (k) {
      const staff = k.byReason?.staffing || 0;
      body.push(h('div', { class: 'mat-kpi', 'data-kpi': k.id },
        h('p', { class: 'mat-kpi-name' }, `${k.name}, last ${trf.period.days} days`), h('p', { class: 'mat-kpi-val' }, pct(k.value)),
        h('p', { class: 'meta' }, k.denominator ? `${k.numerator} of ${k.denominator} transfers out were for want of a care space${staff ? `; ${staff} for not enough staff, shown apart` : ''}${k.takenBack ? `; ${k.takenBack} taken back as a slip, left out` : ''}.` : `No transfers out in this period${k.takenBack ? ` (${k.takenBack} taken back as a slip)` : ''}.`),
        h('details', { class: 'mat-def' }, h('summary', {}, 'How it is worked out'),
          h('p', {}, k.definition), h('p', {}, `Counts: ${k.counts}`), h('p', {}, `Out of: ${k.outOf}`), h('p', {}, `Leaves out: ${k.leavesOut}`), h('p', {}, `Source: ${k.source}. ${k.targetText}`))));
    }
    body.push(h('h3', {}, `Transfers out, last ${trf.period.days} days`));
    body.push(trf.transfers.length ? h('ul', { class: 'mat-list mat-log', 'data-test': 'transfers-log' }, trf.transfers.map((x) => h('li', { class: 'mat-log-row', 'data-test': 'transfer', 'data-seq': String(x.seq) },
      h('p', {}, h('b', {}, `${x.date} ${x.clock}`), ` · ${x.toWord}`),
      h('p', { class: 'meta' }, `${x.reasonWord}. Recorded by: ${x.recordedByName || 'a role'}.`))))
      : h('p', { class: 'meta' }, 'No transfers out in this period.'));
    if (trf.truncated) body.push(h('p', { class: 'meta' }, `Showing the latest ${trf.transfers.length} of ${trf.total}.`));
    return h('section', { class: 'card mat-sec', 'data-test': 'transfers' }, h('h2', {}, 'Transfers out of the neonatal care spaces'), ...body);
  }
  function transferForm() {
    const pk = trf.picks;
    const send = (again = false) => {
      const input = { to: ui.moveTo, reason: ui.moveWhy, ...(again ? { again: true } : {}) };
      ui.moving = false; ui.moveAsk = false;
      return act('ospeli_maternity_transfer_out', input, `a baby transferred out (${pk.reasons[input.reason].toLowerCase()})`,
        (out) => (out.events?.[0] ? { cmd: 'ospeli_maternity_transfer_undo', input: { seq: out.events[0] }, words: 'transfer out taken back' } : null),
        { onError: (err) => { if (err.detail?.confirm !== 'again') return false; ui.moving = true; ui.moveTo = input.to; ui.moveWhy = input.reason; ui.moveAsk = true; return true; } });
    };
    if (ui.moveAsk) {
      return h('div', { class: 'mat-form', 'data-test': 'transfer-form' },
        h('div', { class: 'mat-ask', role: 'alert', 'data-test': 'transfer-again' },
          h('h3', {}, 'Is this another baby?'),
          h('p', {}, `A baby left the same way a moment ago (${pk.places[ui.moveTo].toLowerCase()}, ${pk.reasons[ui.moveWhy].toLowerCase()}). If this is another baby, save it too. If you tapped twice, nothing more is needed.`)),
        h('div', { class: 'mat-row' },
          h('button', { class: 'btn mat-save', type: 'button', 'data-cmd': 'ospeli_maternity_transfer_out', 'data-test': 'transfer-again-yes', disabled: ui.busy, onclick: () => send(true) }, 'Yes, another baby'),
          h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'transfer-again-no', onclick: () => { ui.moving = false; ui.moveAsk = false; draw(); } }, 'No, same baby')));
    }
    const ready = ui.moveTo && ui.moveWhy;
    return h('div', { class: 'mat-form', 'data-test': 'transfer-form' },
      h('p', { class: 'mat-q', id: 'mat-tr-to' }, 'Where did the baby go?'),
      h('div', { class: 'mat-picks', role: 'group', 'aria-labelledby': 'mat-tr-to', 'data-test': 'transfer-to' }, Object.entries(pk.places).map(([id, w]) =>
        h('button', { class: 'mat-pick', type: 'button', 'aria-pressed': String(ui.moveTo === id), 'data-value': id, onclick: () => { ui.moveTo = id; draw(); } }, w))),
      h('p', { class: 'mat-q', id: 'mat-tr-why' }, 'Why?'),
      h('div', { class: 'mat-picks', role: 'group', 'aria-labelledby': 'mat-tr-why', 'data-test': 'transfer-why' }, Object.entries(pk.reasons).map(([id, w]) =>
        h('button', { class: 'mat-pick', type: 'button', 'aria-pressed': String(ui.moveWhy === id), 'data-value': id, onclick: () => { ui.moveWhy = id; draw(); } }, w))),
      h('p', { class: 'meta' }, 'Picks only: no name, age or clinical detail. Whether a baby moves is the clinical team\'s decision; Ospeli records it.'),
      h('div', { class: 'mat-row' },
        h('button', { class: 'btn mat-save', type: 'button', 'data-cmd': 'ospeli_maternity_transfer_out', 'data-test': 'transfer-save', disabled: !ready || ui.busy, onclick: () => send(false) },
          !ui.moveTo ? 'Pick where to' : !ui.moveWhy ? 'Pick why' : 'Save: transferred out'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { ui.moving = false; draw(); } }, 'Cancel')));
  }

  function boardSection() {
    if (!data?.unit) return h('div', { class: 'card notice', 'data-test': 'no-unit' }, data?.note || 'No maternity unit on this site yet.');
    return h('section', { class: 'mat-sec', 'data-test': 'board', 'aria-label': 'Flow board' },
      h('div', { class: 'mat-cols' }, data.columns.map((c) => h('div', { class: `card mat-col mat-col-${c.id}`, 'data-col': c.id },
        h('h2', {}, c.word, ' ', h('span', { class: 'mat-n', 'data-test': `count-${c.id}` }, String(c.count))),
        c.stays.length ? h('ul', { class: 'mat-list' }, c.stays.map((s) => stayRow(c, s))) : h('p', { class: 'meta' }, 'Nobody here now.')))),
      h('p', { class: 'meta', 'data-test': 'today' }, `Today: ${data.today.arrived} arrived, ${data.today.wentHome} went home, ${data.today.otherwise} left otherwise.`),
      !mayMove && !mayOpen ? h('p', { class: 'meta', 'data-test': 'who-can' }, `Arrivals and moves are recorded by: ${roleNames(STAGE_ROLES.filter((r) => r !== 'coo'))}.`) : null);
  }

  function countsCard() {
    const c = data?.capacity;
    if (!c) return null;
    const have = c.spacesOpen != null;
    const stat = (n, label, test) => h('div', { class: 'stat', 'data-test': test }, h('b', {}, n == null ? '–' : String(n)), h('span', {}, label));
    const body = [
      h('div', { class: 'stats' },
        stat(c.roomsOpen, 'Birthing rooms open', 'rooms-open'), stat(c.roomsInUse, 'Birthing rooms in use', 'rooms-in-use'),
        stat(c.spacesOpen, 'Neonatal care spaces open', 'spaces-open'), stat(c.spacesInUse, 'Neonatal care spaces in use', 'spaces-in-use'),
        stat(c.spacesFree, c.spacesFree != null && c.spacesFree < 0 ? 'Over: more in use than open' : 'Neonatal care spaces free', 'spaces-free')),
      h('p', { class: `meta${c.old ? ' mat-old' : ''}`, 'data-test': 'declared' }, have ? `Counts declared at ${c.declaredClock} by ${c.declaredBy || 'a role'}${c.old ? ': more than 12 hours ago, please update' : ''}. Numbers only, never names.` : 'No counts declared yet.'),
      c.postnatalBeds ? h('p', { class: 'meta', 'data-test': 'postnatal-beds' }, `This ward on the bed board: ${c.postnatalBeds.free} beds free, ${c.postnatalBeds.occupied} occupied, ${c.postnatalBeds.toClean} to clean, of ${c.postnatalBeds.total}. `, h('a', { href: '#/beds', class: 'mat-link' }, 'Open the bed board')) : null,
    ];
    if (mayCount) body.push(ui.counting ? countsForm(c) : h('button', { class: 'btn mat-main-2', type: 'button', 'data-test': 'counts-open', onclick: () => { ui.counting = true; ui.counts = { roomsOpen: c.roomsOpen ?? 0, spacesOpen: c.spacesOpen ?? 0, spacesInUse: c.spacesInUse ?? 0 }; draw(); } }, 'Update counts'));
    else body.push(h('p', { class: 'meta', 'data-test': 'who-can-count' }, `Counts are declared by: ${roleNames(commandByName('ospeli_maternity_counts_set').roles)}.`));
    return h('section', { class: 'card mat-sec', 'data-test': 'counts' }, h('h2', {}, 'Rooms and neonatal care spaces'), ...body);
  }
  function countsForm(c) {
    const v = ui.counts;
    const row = (k) => h('div', { class: 'mat-step', 'data-count': k },
      h('span', { id: `mc-${k}` }, COUNT_WORDS[k]),
      h('button', { class: 'btn btn-ghost mat-pm', type: 'button', 'aria-label': `${COUNT_WORDS[k]}: one less`, 'data-test': `minus-${k}`, onclick: () => { v[k] = Math.max(0, v[k] - 1); draw(); } }, '−'),
      h('b', { 'aria-live': 'polite', 'data-test': `value-${k}` }, String(v[k])),
      h('button', { class: 'btn btn-ghost mat-pm', type: 'button', 'aria-label': `${COUNT_WORDS[k]}: one more`, 'data-test': `plus-${k}`, onclick: () => { v[k] = Math.min(99, v[k] + 1); draw(); } }, '+'));
    const changed = Object.keys(COUNT_WORDS).filter((k) => v[k] !== c[k]);
    return h('div', { class: 'mat-form', 'data-test': 'counts-form' },
      ...Object.keys(COUNT_WORDS).map(row),
      h('div', { class: 'mat-row' },
        h('button', { class: 'btn mat-save', type: 'button', 'data-cmd': 'ospeli_maternity_counts_set', 'data-test': 'counts-save', disabled: (!changed.length && c.spacesOpen != null) || ui.busy,
          onclick: () => {
            const input = c.spacesOpen == null ? { ...v } : Object.fromEntries(changed.map((k) => [k, v[k]]));
            ui.counting = false;
            act('ospeli_maternity_counts_set', input, 'counts', (out) => (out.previous ? { cmd: 'ospeli_maternity_counts_set', input: out.previous, words: 'counts put back' } : null));
          } }, changed.length || c.spacesOpen == null ? 'Save counts' : 'Nothing changed yet'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { ui.counting = false; draw(); } }, 'Cancel')));
  }

  function guideCard() {
    const g = data?.guide;
    if (!g) return null;
    const sw = mayGuide ? h('button', { class: 'btn btn-ghost mat-switch', type: 'button', 'data-cmd': 'ospeli_maternity_guide_set', 'data-test': 'guide-switch', 'aria-pressed': String(g.on),
      onclick: () => act('ospeli_maternity_guide_set', { on: !g.on }, g.on ? 'guide switched off' : 'guide switched on') }, g.on ? 'Switch the guide off' : 'Switch the guide on') : null;
    if (!g.on) return h('section', { class: 'card mat-sec', 'data-test': 'guide' }, h('h2', {}, 'Guide'), h('p', { class: 'meta' }, 'The guide is off. Everything else works the same.'), sw);
    return h('section', { class: 'card mat-sec', 'data-test': 'guide' },
      h('h2', {}, 'Guide: suggestions'),
      g.suggestions.length ? h('ul', { class: 'mat-list' }, g.suggestions.map((s) => h('li', { class: 'mat-sugg', 'data-test': 'suggestion', 'data-rule': s.rule },
        h('p', {}, s.text), h('p', { class: 'meta' }, `For: ${s.tellName}. ${s.why}`), h('p', { class: 'meta' }, s.basis))))
        : h('p', { class: 'meta' }, 'Nothing to suggest now.'),
      h('p', { class: 'meta' }, 'Fixed rules, not AI. The guide suggests; a person decides. Ospeli sends nothing.'), sw);
  }

  function measures() {
    if (!data?.kpis?.length) return null;
    const val = (k) => (k.unit === '%' ? pct(k.value, k.numerator, k.denominator) : mins(k.value));
    const extra = (k) => (k.id === 'assessment-wait' ? `${k.n} left the assessment area; ${k.waiting} waiting there now.`
      : k.id === 'ready-to-left' ? `${k.n} went home after being marked ready; ${k.notMarked} went home without; ${k.waiting} ready now.`
        : `${Math.round(k.numerator)} of ${Math.round(k.denominator)} care-space-hours${Math.round(k.uncountedHours) ? `; ${Math.round(k.uncountedHours)} hours before the first count left out` : ''}. Average over the period, so it can differ from the count now.`);
    return h('section', { class: 'card mat-sec', 'data-test': 'measures' },
      h('h2', {}, `Measures, last ${data.period.days} days`),
      h('div', { class: 'mat-kpis' }, data.kpis.map((k) => h('div', { class: 'mat-kpi', 'data-kpi': k.id },
        h('p', { class: 'mat-kpi-name' }, k.name), h('p', { class: 'mat-kpi-val' }, val(k)), h('p', { class: 'meta' }, extra(k)),
        h('details', { class: 'mat-def' }, h('summary', {}, 'How it is worked out'),
          h('p', {}, k.definition), h('p', {}, `Counts: ${k.counts}`), h('p', {}, `Out of: ${k.outOf}`), h('p', {}, `Leaves out: ${k.leavesOut}`), h('p', {}, `Source: ${k.source}. ${k.targetText}`))))),
      h('p', { class: 'meta' }, 'The unit\'s flow, never a midwife or nurse.'));
  }

  const footer = () => [
    laterBox(data?.planned || []),
    h('p', { class: 'meta mat-note', 'data-test': 'not-for' }, data?.notFor || ''),
  ];

  // ---------------------------------------------------------------- the page
  function draw() {
    if (!data) { setKids(root, head(), savedLine()); return; }
    if (!manager && role === 'neonatal-nic') setKids(root, head(), props.el, savedLine(), closedBanner(), countsCard(), transfersCard(), guideCard(), boardSection(), closuresCard(), measures(), footer());
    else if (!manager) setKids(root, head(), props.el, savedLine(), closedBanner(), arrivalCard(), boardSection(), closuresCard(), countsCard(), transfersCard(), guideCard(), measures(), footer());
    else setKids(root, head(), props.el, savedLine(), closedBanner(), guideCard(), closuresCard(), transfersCard(), countsCard(), arrivalCard(), boardSection(), measures(), footer());
    if (ui.justSaved) {
      ui.justSaved = false;
      const sv = root.querySelector('[data-test="saved"]');
      sv?.scrollIntoView?.({ block: 'nearest' });
      sv?.focus({ preventScroll: true });
    }
  }

  await load();
  const off = redrawOnChange(ctx, () => load());
  const tick = setInterval(() => { if (!ui.busy) load(); }, 60e3); // keep the minutes fresh
  return () => { off(); clearInterval(tick); };
}
