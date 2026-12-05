// Incidents, risk and actions: the screens. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
//   #/incidents/report    Report a problem (any role; phone first, under a minute)
//   #/incidents/actions   Follow-up actions (an owner role: "My actions"; the leads: every action)
//   #/incidents/review    Reports to review, the numbers and the guide (manager view)
//   #/incidents/risks     The risk register (manager view)
// Operations only: no clinical detail, no names, no blame. Numbers count reports, never people.
import { h, setKids, moduleStyle, redrawOnChange, fmtTime } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';
import { UNDO_DONE_MINUTES } from '../../core/actions.js';

const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const roleName = (r) => roleById(r)?.name || r;
const TITLES = { report: 'Report a problem', actions: 'Follow-up actions', review: 'Reports and numbers', risks: 'Risk register' };
const ref = (id) => String(id || '').toUpperCase();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const NOT_FOR = 'Operations only: what went wrong with the running of the place, never clinical care. No names, no patient details, no blame. Synthetic data only in this build.';

function screensFor(role) {
  const list = ['report', 'actions'];
  if (can(role, 'ospeli_incidents_list')) list.push('review', 'risks');
  if (can(role, 'ospeli_incidents_review')) return ['review', 'report', 'actions', 'risks'];
  return list;
}

// Panels a person opened, and what they picked or typed in an unsaved form, survive a redraw.
const openPanels = new Set();
const drafts = new Map();
const panel = (label, test, key, ...kids) => h('details', { class: 'inc-more', 'data-test': test, open: openPanels.has(key),
  ontoggle: (e) => { if (e.currentTarget.open) openPanels.add(key); else openPanels.delete(key); } }, h('summary', {}, label), ...kids);
const draft = (key) => { if (!drafts.has(key)) drafts.set(key, {}); return drafts.get(key); };

export async function render(el, ctx) {
  await moduleStyle('incidents');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Incidents, risk and actions'), h('h1', {}, TITLES[screen])));
  const tabs = h('nav', { class: 'inc-tabs', 'aria-label': 'Incidents, risk and actions' },
    screens.map((s) => h('a', { href: `#/incidents/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s])));
  const view = { report: reportScreen, actions: actionsScreen, review: reviewScreen, risks: risksScreen }[screen](ctx);
  const root = h('div', { class: 'mod-incidents inc', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, view.el,
    h('p', { class: 'card meta notice', 'data-test': 'not-for' }, NOT_FOR));
  el.append(root);
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  return () => { off(); };
}

// One command at a time: a second tap while the first saves does nothing and says so.
function runner(ctx, reload) {
  let busy = false;
  return async function act(cmd, input, words, { onDone = null, onError = null } = {}) {
    if (busy) { ctx.toast('Still saving the last tap.'); return null; }
    busy = true;
    try {
      const out = await ctx.run(cmd, input);
      if (words) ctx.toast(words);
      if (onDone) onDone(out);
      return out;
    } catch (err) {
      if (onError && onError(err)) return null;
      ctx.toast(err.code === 'conflict' ? err.message : `Not saved. ${err.message}`);
      return null;
    } finally {
      busy = false;
      await reload();
    }
  };
}

// A row of big pick buttons; one chosen (or several, with many: true).
function picks(list, chosen, onPick, { many = false, test, label }) {
  const isOn = (id) => (many ? chosen.includes(id) : chosen === id);
  return h('div', { class: 'inc-picks', role: 'group', 'aria-label': label, 'data-test': test },
    list.map((o) => h('button', { type: 'button', class: `inc-pick${isOn(o.id) ? ' is-on' : ''}`, 'aria-pressed': isOn(o.id) ? 'true' : 'false', 'data-pick': o.id,
      onclick: () => onPick(o.id) }, o.name)));
}

// ---------------------------------------------------------------- Report a problem (any role, phone first)
function reportScreen(ctx) {
  const box = h('div', { class: 'inc-report' });
  const f = draft('report');
  let opts = null; let sent = null; let sentAt = 0; let ask = null; let undone = null;
  let undoTimer = null;
  const load = async () => { if (!opts) opts = await ctx.run('ospeli_incidents_options', {}); draw(); };
  const act = runner(ctx, async () => draw());
  const missing = () => (!f.type ? 'Choose what happened' : f.nearMiss == null ? 'Say if it happened or nearly happened' : !f.placeId ? 'Choose where' : !f.when ? 'Choose when' : null);
  const send = async (notAName = false) => {
    const input = { type: f.type, nearMiss: f.nearMiss, placeId: f.placeId, when: f.when, immediate: f.immediate || [] };
    if (f.note && f.note.trim()) input.note = f.note.trim();
    if (notAName) input.notAName = true;
    await act('ospeli_incidents_report', input, null, {
      onDone: (out) => { sent = out.incidentId; sentAt = Date.now(); undone = null; ask = null; drafts.delete('report'); Object.keys(f).forEach((k) => delete f[k]);
        // The Undo goes when its time is up (the command refuses after that anyway).
        clearTimeout(undoTimer); undoTimer = setTimeout(() => draw(), opts.withdrawMinutes * 60e3 + 500); },
      onError: (err) => { if (err.detail?.confirm === 'notAName') { ask = err.message; return true; } ask = null; return false; },
    });
  };
  const withdraw = () => act('ospeli_incidents_withdraw', { incidentId: sent }, null, { onDone: () => { undone = sent; sent = null; } });
  function draw() {
    if (!opts) return;
    if (undone) {
      setKids(box, h('div', { class: 'card inc-receipt', role: 'status', 'data-test': 'undone' },
        h('h2', {}, 'Taken back.'),
        h('p', {}, `Report ${ref(undone)} is closed as "reported by mistake" and counted nowhere. Both steps stay in the record.`),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn', 'data-test': 'report-another', onclick: () => { undone = null; draw(); } }, 'Report again'),
          h('a', { class: 'btn btn-ghost', href: '#/home' }, 'Done'))));
      return;
    }
    if (sent) {
      const mayUndo = Date.now() - sentAt < opts.withdrawMinutes * 60e3;
      setKids(box, h('div', { class: 'card inc-receipt', role: 'status', 'data-test': 'receipt' },
        h('h2', {}, 'Received. Thank you.'),
        h('p', { class: 'inc-ref' }, 'Reference ', h('b', { 'data-test': 'receipt-ref' }, ref(sent))),
        h('p', { class: 'meta' }, 'The operations team will look at it. Ospeli keeps your role and the time, never your name.'),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn', 'data-test': 'report-another', onclick: () => { sent = null; draw(); } }, 'Report another'),
          h('a', { class: 'btn btn-ghost', href: '#/home' }, 'Done')),
        mayUndo ? h('div', { class: 'inc-undo' },
          h('p', { class: 'meta' }, `Sent by mistake? Take it back in the next ${opts.withdrawMinutes} minutes.`),
          h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_incidents_withdraw', 'data-test': 'undo', onclick: withdraw }, 'Undo: take this report back')) : null));
      return;
    }
    const gap = missing();
    setKids(box,
      h('p', { class: 'inc-hint' }, 'Say what happened and where, never who. About a minute.'),
      h('h2', { class: 'inc-q', id: 'q-what' }, '1. What happened?'),
      picks(opts.types, f.type, (v) => { f.type = v; draw(); }, { test: 'pick-type', label: 'What happened' }),
      h('h2', { class: 'inc-q' }, '2. Did it happen?'),
      picks([{ id: 'happened', name: 'Yes, it happened' }, { id: 'near', name: 'Near miss: nothing and no one affected' }], f.nearMiss == null ? null : f.nearMiss ? 'near' : 'happened',
        (v) => { f.nearMiss = v === 'near'; draw(); }, { test: 'pick-near', label: 'Did it happen' }),
      h('h2', { class: 'inc-q' }, h('label', { for: 'inc-place' }, '3. Where?')),
      h('select', { id: 'inc-place', class: 'inc-select', 'data-test': 'pick-place', onchange: (e) => { f.placeId = e.target.value || null; draw(); } },
        h('option', { value: '', selected: !f.placeId }, 'Choose a ward or department'),
        opts.places.map((p) => h('option', { value: p.id, selected: f.placeId === p.id }, p.name))),
      h('h2', { class: 'inc-q' }, '4. When?'),
      picks(opts.when, f.when, (v) => { f.when = v; draw(); }, { test: 'pick-when', label: 'When' }),
      h('h2', { class: 'inc-q' }, 'Done straight away (optional)'),
      picks(opts.immediate, f.immediate || [], (v) => { const s = new Set(f.immediate || []); if (s.has(v)) s.delete(v); else s.add(v); f.immediate = [...s]; draw(); }, { many: true, test: 'pick-immediate', label: 'Done straight away' }),
      h('h2', { class: 'inc-q' }, h('label', { for: 'inc-note' }, 'Short note (optional)')),
      h('p', { class: 'meta', id: 'inc-note-help', 'data-test': 'not-clinical' }, opts.notClinical),
      h('textarea', { id: 'inc-note', class: 'inc-note', maxlength: String(opts.noteMax), rows: '2', 'data-test': 'note', placeholder: 'What and where. Never names.', 'aria-describedby': 'inc-note-help',
        oninput: (e) => { f.note = e.target.value; } }, f.note || ''),
      ask ? h('div', { class: 'card notice inc-ask', role: 'alert', 'data-test': 'name-question' }, h('p', {}, ask),
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_incidents_report', onclick: () => send(true) }, 'It is not a name: send')) : null,
      h('button', { type: 'button', class: 'btn inc-send', 'data-cmd': 'ospeli_incidents_report', 'data-test': 'send', disabled: !!gap, onclick: () => send(false) }, gap || 'Send report'),
      h('p', { class: 'meta' }, 'Ospeli keeps your role and the time, never your name. Nothing is sent outside this site.'));
    const note = box.querySelector('#inc-note');
    if (note && f.note) note.value = f.note;
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Follow-up actions (core action object)
// Start and Mark done never sit in the same place with the same look (MODULE-KIT; #281 Critic 3): Start
// is the row's button on the right; after it, "Mark done" is a full-width button under the row and
// waits ARM_MS before it works, so a second tap meant to check that Start worked cannot finish the job.
// After Mark done, Undo is offered for the core's undo window (UNDO_DONE_MINUTES).
const ARM_MS = 2000;
const started = new Map(); // action id → when Start was tapped on this device (this page's memory only)
function actionsScreen(ctx) {
  const box = h('div', { class: 'inc-actions' });
  const lead = can(ctx.role, 'ospeli_actions_create');
  const mayCheck = can(ctx.role, 'ospeli_actions_check');
  let data = null; let lastDone = null; let armTimer = null;
  const load = async () => {
    const input = { status: 'open', limit: 200 };
    if (!lead) input.ownerRole = ctx.role;
    const ours = (list) => list.filter((a) => a.sources.some((s) => s.kind === 'incident' || (s.kind === 'other' && /^rsk-/.test(s.id))));
    const [inc, other, done] = await Promise.all([ctx.run('ospeli_actions_list', { ...input, sourceKind: 'incident' }), ctx.run('ospeli_actions_list', { ...input, sourceKind: 'other' }),
      mayCheck ? ctx.run('ospeli_actions_list', { status: 'done', limit: 200 }) : null]);
    const all = [...inc.actions, ...ours(other.actions)];
    all.sort((a, b) => (b.overdue - a.overdue) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
    const toCheck = done ? ours(done.actions).filter((a) => !a.checkResult) : [];
    data = { all, overdue: all.filter((a) => a.overdue).length, toCheck };
    draw();
  };
  const act = runner(ctx, load);
  const src = (a) => a.sources.map((s) => (s.kind === 'incident' ? `Report ${ref(s.id)}` : `Risk ${ref(s.id)}`)).join(', ');
  const undoWindow = () => (lastDone && Date.now() - lastDone.at < lastDone.minutes * 60e3 ? lastDone : null);
  function row(a) {
    const mayDo = lead || a.ownerRole === ctx.role;
    const wait = started.has(a.id) ? ARM_MS - (Date.now() - started.get(a.id)) : 0;
    const start = mayDo && a.status === 'open'
      ? h('button', { type: 'button', class: 'btn inc-start', 'data-cmd': 'ospeli_actions_status', 'data-test': 'start',
        onclick: () => { started.set(a.id, Date.now()); act('ospeli_actions_status', { actionId: a.id, status: 'in-progress', expectedState: 'open' }, 'Started'); } }, 'Start') : null;
    const done = mayDo && a.status === 'in-progress'
      ? h('div', { class: 'inc-done-row' },
        h('button', { type: 'button', class: 'btn btn-ghost inc-done', 'data-cmd': 'ospeli_actions_status', 'data-test': 'mark-done', disabled: wait > 0,
          onclick: () => act('ospeli_actions_status', { actionId: a.id, status: 'done', expectedState: 'in-progress' }, null, { onDone: () => { lastDone = { id: a.id, title: a.title, at: Date.now(), minutes: UNDO_DONE_MINUTES }; started.delete(a.id); } }) },
        wait > 0 ? 'Started. Mark done when it is finished' : 'Finished? Mark done')) : null;
    return h('li', { class: `inc-row${a.overdue ? ' is-late' : ''}`, 'data-test': 'action-row', 'data-id': a.id },
      h('div', { class: 'inc-row-text' },
        h('p', { class: 'inc-title' }, a.title),
        h('p', { class: 'meta' }, `${a.ownerRoleName || roleName(a.ownerRole)} · ${a.dueDate ? `due ${a.dueDate}` : 'no due date'}${a.overdue ? ' · overdue' : ''} · ${a.status === 'in-progress' ? 'in progress' : 'not started'}`),
        h('p', { class: 'meta' }, src(a))),
      start ? h('div', { class: 'inc-row-act' }, start) : null,
      done);
  }
  function checkRow(a) {
    const d = draft(`chk-${a.id}`);
    return h('li', { class: 'inc-row', 'data-test': 'check-row', 'data-id': a.id },
      h('div', { class: 'inc-row-text' },
        h('p', { class: 'inc-title' }, a.title),
        h('p', { class: 'meta' }, `${a.ownerRoleName || roleName(a.ownerRole)} · done ${fmtTime(a.doneAt)} · ${src(a)}`),
        picks([{ id: 'worked', name: 'Worked' }, { id: 'partly', name: 'Partly worked' }, { id: 'did-not', name: 'Did not work' }], d.result || null, (v) => { d.result = v; draw(); }, { test: 'pick-check', label: 'Did it work?' }),
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_actions_check', 'data-test': 'save-check', disabled: !d.result,
          onclick: () => act('ospeli_actions_check', { actionId: a.id, result: d.result }, 'Check saved', { onDone: () => drafts.delete(`chk-${a.id}`) }) }, d.result ? 'Save the check' : 'Choose whether it worked')));
  }
  function draw() {
    clearTimeout(armTimer);
    const waits = [...started.values()].map((t) => ARM_MS - (Date.now() - t)).filter((x) => x > 0);
    if (waits.length) armTimer = setTimeout(draw, Math.min(...waits) + 20);
    const u = undoWindow();
    setKids(box,
      h('p', { class: 'inc-hint' }, lead ? 'Every open action raised from a report or a risk, overdue first.' : `Actions your role (${roleName(ctx.role)}) owns, overdue first.`),
      u ? h('div', { class: 'card notice inc-undo', role: 'status', 'data-test': 'done-receipt' },
        h('p', {}, `Marked done: ${u.title}.`),
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_actions_status', 'data-test': 'undo',
          onclick: () => act('ospeli_actions_status', { actionId: u.id, status: 'in-progress', expectedState: 'done' }, 'Back in progress', { onDone: () => { lastDone = null; } }) }, 'Undo: not finished yet')) : null,
      h('div', { class: 'inc-counts' }, h('div', { class: 'stat' }, h('b', { 'data-test': 'actions-open' }, String(data.all.length)), h('span', {}, 'open')),
        h('div', { class: 'stat' }, h('b', { 'data-test': 'actions-overdue' }, String(data.overdue)), h('span', {}, 'overdue'))),
      data.all.length ? h('ul', { class: 'inc-rows' }, data.all.map(row)) : h('p', { class: 'card inc-empty', 'data-test': 'empty' }, lead ? 'No open actions.' : 'No open actions for your role.'),
      mayCheck && data.toCheck.length ? h('section', { class: 'section' }, h('h2', {}, 'Done: did it work?'),
        h('p', { class: 'meta' }, 'Look at the place, then record what you saw. A person decides; Ospeli never marks it.'),
        h('ul', { class: 'inc-rows', 'data-test': 'to-check' }, data.toCheck.map(checkRow))) : null,
      lead ? null : h('p', { class: 'meta' }, `New actions are raised by: ${roleNames('ospeli_actions_create')}.`));
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Reports and numbers (manager view)
function reviewScreen(ctx) {
  const box = h('div', { class: 'inc-review' });
  const lead = can(ctx.role, 'ospeli_incidents_review');
  const mayGuide = can(ctx.role, 'ospeli_incidents_guide_set');
  const mayAct = can(ctx.role, 'ospeli_actions_create');
  let data = null; let opts = null;
  const props = proposalsCard(ctx, { match: (p) => p.command?.startsWith('ospeli_incidents_') || p.command?.startsWith('ospeli_actions_'), describe: (p) => p.input?.incidentId ? `Report ${ref(p.input.incidentId)}` : p.input?.riskId ? `Risk ${ref(p.input.riskId)}` : null });
  const load = async () => {
    if (!opts) opts = await ctx.run('ospeli_incidents_options', {});
    const [list, ov] = await Promise.all([ctx.run('ospeli_incidents_list', { status: 'open', limit: 200 }), ctx.run('ospeli_incidents_overview', {})]);
    data = { list, ov };
    draw();
    await props.load();
  };
  const act = runner(ctx, load);
  const kpiTile = (k) => h('div', { class: 'stat inc-kpi', 'data-kpi': k.id, title: k.definition },
    h('b', {}, k.value == null ? '–' : `${k.value}${k.unit === '%' ? ' %' : ''}`), h('span', {}, k.name),
    k.denominator != null ? h('span', { class: 'meta' }, `n = ${k.denominator}`) : null);
  function reviewForm(x) {
    const d = draft(`rev-${x.id}`);
    if (d.impact === undefined) { d.impact = x.impact; d.factors = [...(x.factors || [])]; }
    const gap = !d.impact ? 'Choose the impact' : !d.factors.length ? 'Choose what contributed' : null;
    return h('div', { class: 'inc-form' },
      h('p', { class: 'inc-label' }, 'Impact on the service (your local framework; example set)'),
      picks(opts.impact, d.impact, (v) => { d.impact = v; draw(); }, { test: 'pick-impact', label: 'Impact on the service' }),
      h('p', { class: 'inc-label' }, 'What contributed (the system, never a person)'),
      picks(opts.factors, d.factors, (v) => { const s = new Set(d.factors); if (s.has(v)) s.delete(v); else s.add(v); d.factors = [...s]; draw(); }, { many: true, test: 'pick-factors', label: 'What contributed' }),
      h('button', { type: 'button', class: 'btn', 'data-cmd': 'ospeli_incidents_review', 'data-test': 'save-review', disabled: !!gap,
        onclick: () => act('ospeli_incidents_review', { incidentId: x.id, impact: d.impact, factors: d.factors.slice(0, 5) }, 'Review saved', { onDone: () => drafts.delete(`rev-${x.id}`) }) }, gap || 'Save review'));
  }
  function actionForm(x) {
    const d = draft(`act-${x.id}`);
    const gap = !d.title || d.title.trim().length < 3 ? 'Say what is to be done' : !d.ownerRole ? 'Choose the owner role' : null;
    return h('div', { class: 'inc-form' },
      h('label', { class: 'inc-label', for: `act-t-${x.id}` }, 'Action: what is to be done (never who)'),
      h('input', { id: `act-t-${x.id}`, class: 'inc-input', maxlength: '80', value: d.title || '', 'data-test': 'action-title', oninput: (e) => { d.title = e.target.value; const b = e.target.closest('.inc-form').querySelector('[data-test="raise-action"]'); const g = !d.title || d.title.trim().length < 3 ? 'Say what is to be done' : !d.ownerRole ? 'Choose the owner role' : null; b.disabled = !!g; b.textContent = g || 'Raise action'; } }),
      h('label', { class: 'inc-label', for: `act-o-${x.id}` }, 'Owner role'),
      h('select', { id: `act-o-${x.id}`, class: 'inc-select', 'data-test': 'action-owner', onchange: (e) => { d.ownerRole = e.target.value || null; draw(); } },
        h('option', { value: '' }, 'Choose a role'), ownerRoles().map((r) => h('option', { value: r.id, selected: d.ownerRole === r.id }, r.name))),
      h('label', { class: 'inc-label', for: `act-d-${x.id}` }, 'Due date (optional)'),
      h('input', { id: `act-d-${x.id}`, type: 'date', class: 'inc-input', value: d.dueDate || '', 'data-test': 'action-due', onchange: (e) => { d.dueDate = e.target.value || null; } }),
      h('button', { type: 'button', class: 'btn', 'data-cmd': 'ospeli_actions_create', 'data-test': 'raise-action', disabled: !!gap,
        onclick: () => act('ospeli_actions_create', { title: d.title.trim(), ownerRole: d.ownerRole, source: { kind: 'incident', id: x.id }, ...(d.dueDate ? { dueDate: d.dueDate } : {}), ...(/^ward-/.test(x.placeId) ? { placeId: x.placeId } : {}) }, 'Action raised', { onDone: () => drafts.delete(`act-${x.id}`) }) }, gap || 'Raise action'));
  }
  function closeForm(x) {
    const d = draft(`close-${x.id}`);
    const others = data.list.incidents.filter((y) => y.id !== x.id);
    const gap = !d.reason ? 'Choose a reason' : d.reason === 'duplicate' && !d.sameAs ? 'Choose the earlier report' : null;
    return h('div', { class: 'inc-form' },
      h('p', { class: 'inc-label' }, 'Close with a reason'),
      picks(opts.closeReasons, d.reason, (v) => { d.reason = v; draw(); }, { test: 'pick-close', label: 'Close with a reason' }),
      d.reason === 'duplicate' ? h('select', { class: 'inc-select', 'aria-label': 'The earlier report', 'data-test': 'same-as', onchange: (e) => { d.sameAs = e.target.value || null; draw(); } },
        h('option', { value: '' }, 'Same as which report?'), others.map((y) => h('option', { value: y.id, selected: d.sameAs === y.id }, `${ref(y.id)} · ${y.typeName} · ${y.placeName}`))) : null,
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_incidents_close', 'data-test': 'close', disabled: !!gap,
        onclick: () => act('ospeli_incidents_close', { incidentId: x.id, reason: d.reason, ...(d.reason === 'duplicate' ? { sameAs: d.sameAs } : {}) }, 'Closed', { onDone: () => drafts.delete(`close-${x.id}`) }) }, gap || 'Close report'));
  }
  const ownerRoles = () => ['estates-tech', 'facilities-manager', 'supply-manager', 'support-supervisor', 'ward-nurse', 'ops-manager', 'quality-lead', 'transport-coordinator', 'ae-nic'].map((id) => roleById(id)).filter(Boolean);
  function row(x) {
    return h('li', { class: `inc-row st-${x.state}`, 'data-test': 'incident-row', 'data-id': x.id },
      h('div', { class: 'inc-row-text' },
        h('p', { class: 'inc-title' }, `${ref(x.id)} · ${x.typeName}`),
        h('p', { class: 'meta' }, `${x.placeName} · ${x.nearMiss ? 'near miss' : 'happened'} · reported ${fmtTime(x.reportedAt)}`),
        h('p', { class: 'meta' }, x.state === 'new' ? `Waiting for review: ${x.hoursWaiting} h` : `Reviewed: ${x.impactName}. ${x.factorNames.join(', ')}`),
        x.immediateNames.length ? h('p', { class: 'meta' }, `Done straight away: ${x.immediateNames.join(', ')}`) : null,
        x.note ? h('p', { class: 'inc-note-text' }, `“${x.note}”`) : null,
        x.actionsTotal ? h('p', { class: 'meta' }, `${plural(x.actionsOpen, 'open action', 'open actions')} of ${x.actionsTotal}`) : null),
      lead ? panel(x.state === 'new' ? 'Review' : 'Review again, raise an action or close', 'open-review', `rev-${x.id}`, reviewForm(x), mayAct ? actionForm(x) : null, closeForm(x)) : null);
  }
  function draw() {
    const { list, ov } = data;
    const suggestions = ov.guideOn ? ov.suggestions : [];
    setKids(box,
      h('section', { class: 'section' }, h('h2', {}, `Last 30 days`),
        h('div', { class: 'inc-counts inc-kpis', 'data-test': 'kpis' }, ov.kpis.map(kpiTile)),
        h('p', { class: 'meta' }, 'More reports can mean better reporting, not less safety. Never a ranking of wards or people. Each number\'s definition is on the tile; all are local definitions.'),
        panel('How each number is counted', 'kpi-defs', 'kpi-defs', h('ul', { class: 'inc-bytype' }, ov.kpis.map((k) => h('li', {}, h('b', {}, `${k.name}: `), k.definition, h('span', { class: 'meta' }, ` Source: ${k.source}.`))))),
                panel('Reports by kind', 'by-type', 'by-type', h('ul', { class: 'inc-bytype' }, ov.byType.filter((t) => t.incidents + t.nearMisses).map((t) => h('li', {}, `${t.name}: ${t.incidents} happened, ${t.nearMisses} near misses`))))),
      h('section', { class: 'section card inc-guide', 'data-test': 'guide' },
        h('h2', {}, 'Guide'),
        ov.guideOn
          ? (suggestions.length ? h('ul', { class: 'inc-sugg' }, suggestions.map((s) => h('li', { 'data-rule': s.rule }, h('p', {}, s.text), h('p', { class: 'meta' }, `Suggestion only; you decide. ${s.basis}`)))) : h('p', {}, 'Nothing to suggest right now.'))
          : h('p', { 'data-test': 'guide-off' }, 'The guide is off. Everything else works the same.'),
        mayGuide ? h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_incidents_guide_set', 'data-test': 'guide-switch', 'aria-pressed': ov.guideOn ? 'true' : 'false',
          onclick: () => act('ospeli_incidents_guide_set', { on: !ov.guideOn }, ov.guideOn ? 'Guide off' : 'Guide on') }, ov.guideOn ? 'Turn the guide off' : 'Turn the guide on') : null),
      props.el,
      h('section', { class: 'section' }, h('h2', {}, `Open reports (${list.total})`),
        h('p', { class: 'meta' }, `${plural(list.counts.new, 'waits', 'wait')} for review${list.counts.oldestNewHours != null ? `; the oldest for ${list.counts.oldestNewHours} h` : ''}. ${plural(ov.actions.overdue, 'action is', 'actions are')} overdue of ${ov.actions.open} open.`),
        list.incidents.length ? h('ul', { class: 'inc-rows' }, list.incidents.map(row)) : h('p', { class: 'card inc-empty' }, 'No open reports.'),
        lead ? null : h('p', { class: 'meta', 'data-test': 'who-can' }, `Reports are reviewed and closed by: ${roleNames('ospeli_incidents_review')}.`)));
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Risk register (manager view)
function risksScreen(ctx) {
  const box = h('div', { class: 'inc-risks' });
  const lead = can(ctx.role, 'ospeli_incidents_risk_add');
  let data = null; let opts = null;
  const load = async () => {
    if (!opts) opts = await ctx.run('ospeli_incidents_options', {});
    data = await ctx.run('ospeli_incidents_risks', {});
    draw();
  };
  const act = runner(ctx, load);
  const scoreSelect = (label, list, value, on, test) => h('label', { class: 'inc-label' }, label,
    h('select', { class: 'inc-select', 'data-test': test, onchange: (e) => on(e.target.value ? Number(e.target.value) : null) },
      h('option', { value: '' }, 'Choose'), list.map((o) => h('option', { value: o.id, selected: String(value) === o.id }, `${o.id} ${o.name}`))));
  function reviewForm(r) {
    const d = draft(`risk-${r.id}`);
    if (d.likelihood === undefined) Object.assign(d, { likelihood: r.likelihood, impact: r.impact, reviewBy: '' });
    const gap = !d.likelihood || !d.impact ? 'Choose likelihood and impact' : !d.reviewBy ? 'Choose the next review date' : null;
    return h('div', { class: 'inc-form' },
      scoreSelect('Likelihood', opts.likelihood, d.likelihood, (v) => { d.likelihood = v; draw(); }, 'risk-likelihood'),
      scoreSelect('Impact', opts.riskImpact, d.impact, (v) => { d.impact = v; draw(); }, 'risk-impact'),
      h('label', { class: 'inc-label' }, 'Next review', h('input', { type: 'date', class: 'inc-input', value: d.reviewBy, 'data-test': 'risk-review-by', onchange: (e) => { d.reviewBy = e.target.value; draw(); } })),
      h('button', { type: 'button', class: 'btn', 'data-cmd': 'ospeli_incidents_risk_review', 'data-test': 'risk-save-review', disabled: !!gap,
        onclick: () => act('ospeli_incidents_risk_review', { riskId: r.id, likelihood: d.likelihood, impact: d.impact, reviewBy: d.reviewBy }, 'Review saved', { onDone: () => drafts.delete(`risk-${r.id}`) }) }, gap || 'Save review'));
  }
  function addForm() {
    const d = draft('risk-add');
    const gap = !d.title || d.title.trim().length < 3 ? 'Name the risk' : !d.category ? 'Choose a category' : !d.ownerRole ? 'Choose the owner role' : !d.likelihood || !d.impact ? 'Choose likelihood and impact' : !d.reviewBy ? 'Choose the review date' : null;
    return h('div', { class: 'inc-form' },
      h('label', { class: 'inc-label' }, 'What could go wrong, and where (never who)', h('input', { class: 'inc-input', maxlength: '80', value: d.title || '', 'data-test': 'risk-title', onchange: (e) => { d.title = e.target.value; draw(); } })),
      h('label', { class: 'inc-label' }, 'Category', h('select', { class: 'inc-select', 'data-test': 'risk-category', onchange: (e) => { d.category = e.target.value || null; draw(); } },
        h('option', { value: '' }, 'Choose'), opts.riskCategories.map((o) => h('option', { value: o.id, selected: d.category === o.id }, o.name)))),
      h('label', { class: 'inc-label' }, 'Owner role', h('select', { class: 'inc-select', 'data-test': 'risk-owner', onchange: (e) => { d.ownerRole = e.target.value || null; draw(); } },
        h('option', { value: '' }, 'Choose'), ['estates-tech', 'facilities-manager', 'supply-manager', 'support-supervisor', 'ward-nurse', 'ops-manager', 'quality-lead'].map((id) => h('option', { value: id, selected: d.ownerRole === id }, roleName(id))))),
      scoreSelect('Likelihood', opts.likelihood, d.likelihood, (v) => { d.likelihood = v; draw(); }, 'risk-likelihood'),
      scoreSelect('Impact', opts.riskImpact, d.impact, (v) => { d.impact = v; draw(); }, 'risk-impact'),
      h('label', { class: 'inc-label' }, 'Review by', h('input', { type: 'date', class: 'inc-input', value: d.reviewBy || '', 'data-test': 'risk-review-by', onchange: (e) => { d.reviewBy = e.target.value; draw(); } })),
      h('button', { type: 'button', class: 'btn', 'data-cmd': 'ospeli_incidents_risk_add', 'data-test': 'risk-add', disabled: !!gap,
        onclick: () => act('ospeli_incidents_risk_add', { title: d.title.trim(), category: d.category, ownerRole: d.ownerRole, likelihood: d.likelihood, impact: d.impact, reviewBy: d.reviewBy }, 'Risk added', { onDone: () => drafts.delete('risk-add') }) }, gap || 'Add risk'));
  }
  function row(r) {
    return h('li', { class: `inc-row band-${r.band}${r.reviewOverdue ? ' is-late' : ''}`, 'data-test': 'risk-row', 'data-id': r.id },
      h('div', { class: 'inc-row-text' },
        h('p', { class: 'inc-title' }, r.title),
        h('p', { class: 'meta' }, `${ref(r.id)} · ${r.categoryName}${r.placeName ? ` · ${r.placeName}` : ' · site-wide'} · owner ${r.ownerRoleName}`),
        h('p', { class: 'inc-score' }, `Likelihood ${r.likelihood} (${r.likelihoodName}) × impact ${r.impact} (${r.impactName}) = `, h('b', {}, `${r.score} ${r.bandName}`)),
        h('p', { class: r.reviewOverdue ? 'meta inc-late' : 'meta' }, `${r.reviewOverdue ? 'Review was due' : 'Review by'} ${r.reviewBy} · ${plural(r.actionsOpen, 'open action', 'open actions')}`)),
      lead ? panel('Review or close', 'open-risk', `risk-${r.id}`, reviewForm(r),
        h('div', { class: 'inc-form' }, h('p', { class: 'inc-label' }, 'Close with a reason'),
          picks(opts.riskCloseReasons, null, (v) => act('ospeli_incidents_risk_close', { riskId: r.id, reason: v }, 'Risk closed'), { test: 'risk-close', label: 'Close with a reason' }))) : null);
  }
  function draw() {
    setKids(box,
      h('p', { class: 'meta', 'data-test': 'matrix' }, `${data.matrix} Read the two numbers, not the score alone.`),
      h('div', { class: 'inc-counts' }, h('div', { class: 'stat' }, h('b', {}, String(data.counts.open)), h('span', {}, 'open risks')),
        h('div', { class: 'stat' }, h('b', { 'data-test': 'risks-overdue' }, String(data.counts.reviewOverdue)), h('span', {}, 'reviews overdue'))),
      lead ? panel('Add a risk', 'add-risk', 'risk-add', addForm()) : h('p', { class: 'meta', 'data-test': 'who-can' }, `Risks are added and reviewed by: ${roleNames('ospeli_incidents_risk_add')}.`),
      data.risks.length ? h('ul', { class: 'inc-rows' }, data.risks.map(row)) : h('p', { class: 'card inc-empty' }, 'No risks on the register yet.'));
  }
  return { el: box, load };
}
