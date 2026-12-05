// Operating rooms (theatres): the screens. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
//   #/theatres/today    Today's lists (theatre coordinator, theatre nurse; phone first): pick a theatre,
//                        stamp each case, Undo a slip, record the checklist pauses, a late start's
//                        reason and a cancellation on the day with its reason
//   #/theatres/review   Session review (theatre manager, 1280 px): the five measures with definitions,
//                        each list that ended, the guide and its switch
// Stamps, cancellations and undo are the shared ospeli_slots_* and ospeli_codes_* commands. A patient
// is a code. Measures theatres and lists, never a person.
import { h, setKids, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';
import { SESSION_TYPES } from './commands.js';

const TITLES = { today: 'Today\'s lists', review: 'Session review' };
function screensFor(role) {
  if (role === 'theatre-nurse') return ['today'];
  if (role === 'theatre-coordinator') return ['today', 'review'];
  return ['review', 'today'];
}
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
const LOCK_MS = 3e3; // after a stamp, that case's next button waits this long: a second tap cannot stamp twice
const THEATRE_KEY = 'ospeli-theatres-theatre';
const remembered = () => { try { return localStorage.getItem(THEATRE_KEY); } catch { return null; } };
const remember = (id) => { try { localStorage.setItem(THEATRE_KEY, id); } catch { /* private window: not remembered */ } };
const pct = (x) => (x == null ? 'None yet' : `${Math.round(x * 100)}%`);
const fmtKpi = (k) => (k.value == null ? 'None yet' : k.unit === '%' ? pct(k.value) : `${Math.round(k.value)} min`);
const openPanels = new Set();
const detailsBox = (label, test, key, ...kids) => h('details', { class: 'th-more', 'data-test': test, open: openPanels.has(key),
  ontoggle: (e) => { if (e.currentTarget.open) openPanels.add(key); else openPanels.delete(key); } }, h('summary', {}, label), ...kids);

export async function render(el, ctx) {
  await moduleStyle('theatres');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Operating rooms (theatres)'), h('h1', {}, TITLES[screen])));
  const tabs = screens.length > 1 ? h('nav', { class: 'th-tabs', 'aria-label': 'Operating rooms' },
    screens.map((s) => h('a', { href: `#/theatres/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s]))) : null;
  const view = { today: todayScreen, review: reviewScreen }[screen](ctx);
  const root = h('div', { class: 'mod-theatres th', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, view.el);
  el.append(root);
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  const tick = setInterval(() => view.load(), 60e3);
  return () => { off(); clearInterval(tick); };
}

// One command for a person, safely: a second tap while the first runs does nothing; after it, one full reload.
function runner(ctx, reload) {
  let busy = false;
  return async function act(cmd, input, words, { onDone = null } = {}) {
    if (busy) return null;
    busy = true;
    try {
      const out = await ctx.run(cmd, input);
      if (words) ctx.toast(out?.status === 'proposed' ? `Suggested: ${words}. It waits for a person.` : words);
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
const proposalWords = (p) => {
  const i = p.input || {};
  if (p.command === 'ospeli_theatres_late_start_record') return `Late start reason for list ${i.sessionId}: ${i.reason}`;
  if (p.command === 'ospeli_slots_cancel') return `Cancel case ${i.appointmentId}: ${i.reason}`;
  return null;
};
const proposals = (ctx) => proposalsCard(ctx, { describe: proposalWords, match: (p) => /^ospeli_(theatres|slots|codes)_/.test(p.command) });

// ---------------------------------------------------------------- Today's lists (phone first)
function todayScreen(ctx) {
  const box = h('div', { class: 'th-today' });
  const ui = { theatre: remembered(), lock: new Map(), tapped: new Set(), cancelFor: null, cancelReason: null };
  const mayStamp = can(ctx.role, 'ospeli_slots_step');
  // Undo goes through the shared undo for the step: an appointment step or a patient code stage.
  const mayUndo = can(ctx.role, 'ospeli_slots_step_correct') && can(ctx.role, 'ospeli_codes_stage_correct');
  // The shared cancel also lets the step roles record "left before being seen"; a theatre case is cancelled by the roles that book it.
  const mayCancel = can(ctx.role, 'ospeli_slots_cancel') && SESSION_TYPES[0].bookRoles.includes(ctx.role);
  const mayLate = can(ctx.role, 'ospeli_theatres_late_start_record');
  const mayCheck = can(ctx.role, 'ospeli_theatres_checklist_record');
  const props = mayLate ? proposals(ctx) : null;
  let data = null;
  const load = async () => {
    data = await ctx.run('ospeli_theatres_today', { limit: 50 });
    if (!data.theatres.some((t) => t.id === ui.theatre)) ui.theatre = data.lists.find((l) => l.state !== 'cancelled')?.theatre || data.theatres[0].id;
    draw();
    if (props) await props.load();
  };
  const act = runner(ctx, load);

  function stampButton(c, s, primary, test = 'stamp') {
    const locked = (ui.lock.get(c.appointmentId) || 0) > Date.now();
    return h('button', { class: `btn th-stamp step-${s.step}${primary ? ' th-main' : ' btn-ghost'}`, type: 'button', 'data-cmd': s.command, 'data-step': s.step, 'data-test': test,
      disabled: locked || offline(),
      onclick: (e) => {
        e.currentTarget.disabled = true;
        ui.lock.set(c.appointmentId, Date.now() + LOCK_MS);
        ui.tapped.add(c.appointmentId);
        setTimeout(() => draw(), LOCK_MS + 50);
        act(s.command, s.input, `${c.label}: ${s.word.toLowerCase()}`);
      } }, locked ? 'Saved' : s.word);
  }
  function checklist(c) {
    if (!c.mayRecordChecklist && !Object.values(c.checklist).some(Boolean)) return null;
    return h('div', { class: 'th-check', 'data-test': 'checklist' },
      h('p', { class: 'th-label' }, 'Safety checklist: recorded as done or not done'),
      data.picks.pauses.map((p) => {
        const rec = c.checklist[p.id];
        const btn = (done, word) => h('button', { class: `btn btn-small th-yn${rec?.done === done ? ' is-on' : ' btn-ghost'}`, type: 'button', 'data-cmd': 'ospeli_theatres_checklist_record', 'data-pause': p.id, 'data-done': String(done),
          'aria-pressed': String(rec?.done === done), disabled: !mayCheck || !c.mayRecordChecklist || offline(),
          onclick: () => act('ospeli_theatres_checklist_record', { appointmentId: c.appointmentId, pause: p.id, done }, `${c.label}: ${p.word.toLowerCase()} ${done ? 'done' : 'not done'}`) }, word);
        return h('div', { class: 'th-pause', 'data-pause': p.id },
          h('p', {}, h('b', {}, p.word), ` ${p.when}`, rec ? h('span', { class: 'meta' }, ` · ${rec.done ? 'Done' : 'Not done'} ${rec.clock} (${roleById(rec.byRole)?.name || 'a role'})`) : h('span', { class: 'meta' }, ' · not recorded')),
          mayCheck ? h('div', { class: 'th-choices' }, btn(true, 'Done'), btn(false, 'Not done')) : null);
      }));
  }
  function cancelBox(c) {
    if (!mayCancel || !c.mayCancel) return null;
    const open = ui.cancelFor === c.appointmentId;
    const chosen = open ? data.picks.cancelReasons.find((x) => x.reason === ui.cancelReason) : null;
    return detailsBox('Cancel this case', 'cancel', `cancel:${c.appointmentId}`,
      h('p', { class: 'th-hint' }, 'Why is it cancelled? Pick what stopped it, never who.'),
      h('div', { class: 'th-choices' }, data.picks.cancelReasons.map((x) => h('button', { class: `btn btn-small btn-ghost${chosen?.reason === x.reason ? ' is-on' : ''}`, type: 'button', 'aria-pressed': String(chosen?.reason === x.reason),
        'data-reason': x.reason, onclick: () => { ui.cancelFor = c.appointmentId; ui.cancelReason = x.reason; draw(); } }, x.reason))),
      h('button', { class: 'btn th-danger', type: 'button', 'data-cmd': 'ospeli_slots_cancel', 'data-test': 'cancel-confirm', disabled: !chosen || offline(),
        onclick: (e) => { e.currentTarget.disabled = true; ui.cancelFor = null; act('ospeli_slots_cancel', { appointmentId: c.appointmentId, by: chosen.by, reason: chosen.reason, expectedState: 'booked' }, `${c.label} cancelled: ${chosen.reason}`); } },
      chosen ? `Yes, cancel ${c.label}: ${chosen.reason}` : 'Pick a reason first'));
  }
  function caseRow(c, current) {
    const t = c.times;
    const stamps = [['Sent for', t.sentFor], ['Arrived', t.arrived], ['In theatre', t.inTheatre], ['Out', t.outOfTheatre], ['Left recovery', t.recoveryLeft]].filter(([, v]) => v);
    return h('li', { class: `th-case st-${c.stage || 'listed'}${current ? ' is-current' : ''}`, 'data-appointment': c.appointmentId, 'data-test': current ? 'current-case' : 'case', 'data-done': String(c.state === 'finished') },
      h('div', { class: 'th-case-text' },
        h('p', { class: 'th-who' }, h('b', {}, `${c.order}. ${c.label}`), h('span', { class: 'th-st' }, c.cancelled ? `Cancelled ${c.cancelled.clock}${c.cancelled.onTheDay ? ' (on the day)' : ''}: ${c.cancelled.reason}` : c.stageWord)),
        stamps.length ? h('p', { class: 'meta th-times' }, stamps.map(([w, v]) => `${w} ${v}`).join(' · ')) : null),
      mayStamp && (c.next || c.undo) ? h('div', { class: 'th-case-act' },
        c.next ? stampButton(c, c.next, current) : null,
        c.skipTo ? stampButton(c, c.skipTo, false, 'stamp-skip') : null,
        mayUndo && c.undo ? h('button', { class: 'btn btn-ghost btn-small th-undo', type: 'button', 'data-cmd': c.undo.command, 'data-test': 'undo', disabled: offline(),
          onclick: (e) => { e.currentTarget.disabled = true; act(c.undo.command, c.undo.input, `${c.label}: "${c.undo.word}" undone`); } }, `Undo "${c.undo.word}"`) : null) : null,
      mayStamp && c.fixBy ? h('p', { class: 'meta th-fix', 'data-test': 'fix-by' }, c.fixBy) : null,
      current || c.mayRecordChecklist ? checklist(c) : null,
      cancelBox(c));
  }
  function startLine(l) {
    const f = l.firstCase;
    if (l.state === 'cancelled') return h('p', { class: 'th-start' }, `Given back: ${l.reason || 'no reason recorded'}`);
    const words = f.minutes != null
      ? (f.late ? `First patient in theatre ${f.firstInTheatre}: ${f.minutes} min late` : `Started on time: first patient in theatre ${f.firstInTheatre}`)
      : f.minutesSoFar != null ? `Nobody in theatre ${f.minutesSoFar} min after the planned start` : 'Not started yet';
    const kids = [h('p', { class: `th-start${f.late ? ' is-late' : ''}`, 'data-test': 'start-line' }, words, f.late ? h('span', { class: 'sr-only' }, ' (late)') : null)];
    if (f.late && f.reason) kids.push(h('p', { class: 'meta', 'data-test': 'late-reason' }, `Reason recorded: ${f.reason}`));
    if (f.late && f.mayRecordReason && mayLate) {
      kids.push(detailsBox(f.reason ? 'Change the reason' : 'Why did it start late? Record the reason', 'late-start', `late:${l.sessionId}`,
        h('div', { class: 'th-choices' }, data.picks.lateStartReasons.map((reason) => h('button', { class: `btn btn-small btn-ghost${f.reason === reason ? ' is-on' : ''}`, type: 'button', 'data-cmd': 'ospeli_theatres_late_start_record',
          'data-reason': reason, 'aria-pressed': String(f.reason === reason), disabled: offline(),
          onclick: () => act('ospeli_theatres_late_start_record', { sessionId: l.sessionId, reason }, `Late start reason: ${reason}`) }, reason)))));
    }
    return kids;
  }
  // A case stamped a moment ago stays at the top, where it was tapped, with its Undo; then the current
  // case with its one big button, on the first screen even at 360 by 640; then the list's start line;
  // then the cases still to come; finished cases folded into one line (opened with one tap, for
  // "Left recovery" and the checklist); cancelled cases last.
  function caseRows(l, current, start) {
    if (!l.cases.length) return [start];
    // A case finished a moment ago stays in view while its Undo is offered to everyone.
    const done = l.cases.filter((c) => c !== current && c.state === 'finished' && !c.undo?.recent);
    const cancelled = l.cases.filter((c) => c !== current && c.cancelled);
    const rest = l.cases.filter((c) => c !== current && !done.includes(c) && !cancelled.includes(c));
    const recent = rest.filter((c) => c.undo?.recent && (ui.lock.get(c.appointmentId) || ui.tapped.has(c.appointmentId)));
    const toCome = rest.filter((c) => !recent.includes(c));
    const recovering = done.filter((c) => c.next).length;
    const ol = (cs) => h('ol', { class: 'th-cases' }, cs.map((c) => caseRow(c, c === current)));
    return [
      recent.length || current ? ol([...recent, ...(current ? [current] : [])]) : null,
      start,
      toCome.length ? ol(toCome) : null,
      done.length ? detailsBox(`Done: ${done.length} case${done.length === 1 ? '' : 's'}${recovering ? ` (${recovering} not yet out of recovery)` : ''}`, 'done-cases', `done:${l.sessionId}`, ol(done)) : null,
      cancelled.length ? ol(cancelled) : null,
    ];
  }
  function draw() {
    if (!data) return;
    const lists = data.lists.filter((l) => l.theatre === ui.theatre);
    const s = data.summary;
    setKids(box,
      // One row of four: "Theatre" once, then each number; the chosen one is filled, the others plain.
      h('div', { class: 'th-pick', role: 'group', 'aria-label': 'Theatre' }, h('span', { class: 'th-pick-word', 'aria-hidden': 'true' }, 'Theatre'),
        data.theatres.map((t) => h('button', { class: `btn btn-small th-chip${t.id === ui.theatre ? ' is-on' : ' btn-ghost'}`, type: 'button', 'data-theatre': t.id, 'aria-label': t.name,
          'aria-pressed': String(t.id === ui.theatre), onclick: () => { ui.theatre = t.id; remember(t.id); draw(); } }, t.name.replace(/^Theatre\s+/, '')))),
      offline() ? h('p', { class: 'card notice th-offline', role: 'status' }, data.offlineNote) : null,
      mayStamp ? null : h('p', { class: 'th-hint', 'data-test': 'read-only' }, `${roleById(ctx.role)?.name || 'This role'} can see the lists. Stamps are for: ${roleNames('ospeli_slots_step')}.`),
      lists.length ? null : h('p', { class: 'card th-empty', 'data-test': 'no-list' }, 'No list in this theatre today.'),
      // A list with a case to stamp now comes first; a list with nothing left to stamp moves below it.
      lists.map((l) => ({ l, current: l.cases.find((c) => c.next && ['called', 'arrived'].includes(c.state)) || l.cases.find((c) => c.next && c.state === 'booked') }))
        .sort((x, y) => Number(!x.current) - Number(!y.current)).map(({ l, current }) => {
        return h('section', { class: `card th-list${l.state === 'cancelled' ? ' is-given' : ''}`, 'data-session': l.sessionId, 'data-test': 'list' },
          h('h2', {}, `${l.serviceWord}`, h('span', { class: 'th-when' }, ` ${l.start} to ${l.end}`)),
          h('p', { class: 'meta' }, `${l.theatreName} · ${l.stateName} · ${l.counts.done} of ${l.counts.cases - l.counts.cancelled} done`),
          ...caseRows(l, current, startLine(l)));
      }),
      // The day line for the daily meeting, under the lists so the current case comes first.
      h('p', { class: 'meta', 'data-test': 'day-line' }, `Today: ${s.lists} lists, ${s.lateStarts} started late, ${s.cancelledOnTheDay} cancelled on the day, ${s.inTheatreNow} in theatre now.`),
      data.guide.on && data.guide.suggestions.length && mayLate ? h('section', { class: 'card th-guide', 'data-test': 'guide' }, h('h2', {}, 'Guide'),
        h('ul', {}, data.guide.suggestions.map((g) => h('li', {}, g.text, h('span', { class: 'meta' }, ` ${g.basis}`))))) : null,
      props ? props.el : null,
      h('p', { class: 'meta th-note' }, data.note));
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Session review (manager)
function reviewScreen(ctx) {
  const box = h('div', { class: 'th-review' });
  const mayGuide = can(ctx.role, 'ospeli_theatres_guide_set');
  let data = null;
  const load = async () => { data = await ctx.run('ospeli_theatres_review', { limit: 60 }); draw(); };
  const act = runner(ctx, load);
  const besideWords = (k) => {
    const b = k.beside || {};
    if (k.id === 'session-utilisation') return `${k.numerator ?? 0} of ${k.denominator ?? 0} planned minutes used. ${b.unused} unused, ${b.givenBackLate} given back late (counted), ${b.givenBackEarly} given back early (left out).${b.noOutTime ? ` ${b.noOutTime} cases with no out time left out.` : ''}`;
    if (k.id === 'on-time-starts') return `${k.numerator ?? 0} of ${k.denominator ?? 0} lists on time; ${b.late} late starts.`;
    if (k.id === 'on-the-day-cancellations') return `${k.numerator ?? 0} of ${k.denominator ?? 0} cases; ${b.avoidable} for reasons usually avoidable (example setting). ${Object.entries(b.byReason || {}).sort((x, y) => y[1] - x[1]).map(([r, n]) => `${r} ${n}`).join(', ')}`;
    if (k.id === 'theatre-turnaround') return `${k.n} gaps between cases.${b.noOutTime ? ` ${b.noOutTime} left out (no out time).` : ''}`;
    if (k.id === 'checklist-recorded') return `${k.numerator ?? 0} of ${k.denominator ?? 0} cases; ${b.notDone} with a pause recorded not done, ${b.nothingRecorded} with a pause not recorded.`;
    return '';
  };
  function draw() {
    if (!data) return;
    const g = data.guide;
    setKids(box,
      h('p', { class: 'meta' }, `The last ${data.period.days} days. Theatres and lists, never a person.`),
      h('div', { class: 'th-kpis' }, data.kpis.map((k) => h('section', { class: 'card th-kpi', 'data-kpi': k.id },
        h('p', { class: 'th-kpi-name' }, k.name), h('p', { class: 'th-kpi-value' }, fmtKpi(k)), h('p', { class: 'meta' }, besideWords(k)),
        detailsBox('What it counts', `def-${k.id}`, `def:${k.id}`, h('p', {}, k.definition), h('p', { class: 'meta' }, `Leaves out: ${k.leavesOut}`), h('p', { class: 'meta' }, `Source: ${k.source}`), h('p', { class: 'meta' }, k.targetText))))),
      h('section', { class: 'card th-guide', 'data-test': 'guide' },
        h('h2', {}, 'Guide'),
        h('p', { class: 'meta' }, `${g.on ? 'On' : 'Off'}. Fixed rules, not AI: they suggest, a person decides. With the guide off, everything else works the same.`),
        mayGuide ? h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': 'ospeli_theatres_guide_set', 'data-test': 'guide-switch', disabled: offline(),
          onclick: () => act('ospeli_theatres_guide_set', { on: !g.on }, `Guide ${g.on ? 'off' : 'on'}`) }, g.on ? 'Turn the guide off' : 'Turn the guide on') : null,
        g.on ? (g.suggestions.length ? h('ul', { 'data-test': 'suggestions' }, g.suggestions.map((s) => h('li', { 'data-rule': s.rule }, s.text, h('span', { class: 'meta' }, ` ${s.why}`)))) : h('p', {}, 'No suggestions now.')) : null,
        detailsBox('The rules and their basis', 'guide-rules', 'rules', h('ul', {}, g.rules.map((r) => h('li', {}, h('b', {}, r.name), ` When: ${r.when} Suggests: ${r.suggests} Basis: ${r.basis}`))))),
      h('h2', { class: 'th-h2' }, 'Lists that ended'),
      data.lists.length ? h('ul', { class: 'th-rows' }, data.lists.map((l) => {
        const r = l.review;
        const bits = l.state === 'cancelled' ? [`Given back: ${l.reason || 'no reason'}`] : [
          `Used ${r.usedMinutes} of ${r.plannedMinutes} min (${pct(r.utilisation)})`,
          r.startMinutes == null ? 'Nobody in theatre' : r.startMinutes > data.settings?.onTimeMinutes ? `Started ${r.startMinutes} min late${r.lateReason ? `: ${r.lateReason}` : ', no reason recorded'}` : 'Started on time',
          r.earlyFinishMinutes == null ? null : r.earlyFinishMinutes >= 0 ? `Finished ${r.earlyFinishMinutes} min early` : `Overran by ${-r.earlyFinishMinutes} min`,
          r.turnaroundMedian == null ? null : `Turnaround ${Math.round(r.turnaroundMedian)} min (median)`,
          r.cancelledOnTheDay.length ? `Cancelled on the day: ${r.cancelledOnTheDay.map((x) => `${x.label} (${x.reason})`).join(', ')}` : null,
        ].filter(Boolean);
        return h('li', { class: 'th-row', 'data-session': l.sessionId }, h('p', {}, h('b', {}, `${l.date} ${l.start}`), ` ${l.theatreName}, ${l.serviceWord}`), h('p', { class: 'meta' }, bits.join(' · ')));
      })) : h('p', { class: 'card' }, 'No list has ended in this period yet.'),
      data.comingLater ? h('details', { class: 'card later-box', 'data-test': 'page-coming-later' }, h('summary', {}, `Coming later (${data.comingLater.length})`),
        h('ul', { class: 'later-list' }, data.comingLater.map((x) => h('li', { 'data-later': x.id }, x.name)))) : null,
      h('p', { class: 'meta th-note' }, 'Lists and cases are kept in the shared session and booking record, so other pages can read them. ', data.note));
  }
  return { el: box, load };
}
