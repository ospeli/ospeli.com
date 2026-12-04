// Incidents, risk and actions: the screens. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
//   #/incidents/report    Report an incident or near miss (any role; phone first, four short steps)
//   #/incidents/queue     Triage queue (patient safety lead; charge nurse records a first response)
//   #/incidents/actions   Follow-up actions on the shared action object ("My actions" for an owner role)
//   #/incidents/risks     Risk register on the site's example matrix
//   #/incidents/measures  The five measures, counts by kind of event, and the guide with its switch
// Operational only: no names, no clinical detail, no blame. People decide; Ospeli suggests.
import { h, setKids, fmtTime, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById, ROLES } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';

const TITLES = { report: 'Report an incident', queue: 'Triage queue', actions: 'Actions', risks: 'Risk register', measures: 'Measures and guide' };
const LEAD_ROLES = ['safety-lead', 'quality-lead'];
function screensFor(role) {
  if (role === 'safety-lead') return ['queue', 'actions', 'risks', 'measures', 'report'];
  if (role === 'quality-lead') return ['measures', 'risks', 'actions', 'queue', 'report'];
  if (['ops-manager', 'coo'].includes(role)) return ['measures', 'queue', 'risks', 'actions', 'report'];
  if (role === 'ward-nurse') return ['report', 'queue', 'actions', 'risks', 'measures'];
  return ['report', 'actions', 'risks', 'measures'];
}
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleName = (r) => roleById(r)?.name || r;
const whoCan = (cmd) => (commandByName(cmd)?.roles || []).map(roleName).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
const NO_NAMES = 'What and where, never who: no names, no blame.';

// What a person opened, picked or typed stays when the page is drawn again.
const ui = { open: null, picks: {}, report: { step: 1 }, sent: null, text: {} };
const resetReport = () => { ui.report = { step: 1 }; ui.text.note = ''; };

export async function render(el, ctx) {
  await moduleStyle('incidents');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Incidents, risk and actions'), h('h1', {}, TITLES[screen])));
  const tabs = h('nav', { class: 'inc-tabs', 'aria-label': 'Incidents' }, screens.map((s) => h('a', { href: `#/incidents/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s])));
  const body = h('div', { class: 'inc-body' });
  const props = proposalsCard(ctx, { describe: describeProposal, match: (p) => p.command.startsWith('ospeli_incidents_') || p.command.startsWith('ospeli_actions_') });
  const root = h('div', { class: 'mod-incidents inc', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, props.el, body);
  el.append(root);
  let busy = false;
  let last = {};
  root.addEventListener('inc-redraw', () => draw(last));
  const view = { async load() {
    const d = {};
    if (screen === 'report' || screen === 'queue') d.q = await ctx.run('ospeli_incidents_queue', { limit: 200 });
    if (screen === 'queue' && d.q.seeAll) d.acts = await ctx.run('ospeli_actions_list', { sourceKind: 'incident', status: 'all', limit: 500 });
    if (screen === 'actions') {
      const lead = LEAD_ROLES.includes(ctx.role);
      d.lead = lead;
      d.acts = await ctx.run('ospeli_actions_list', { sourceKind: 'incident', status: 'all', ...(lead ? {} : { ownerRole: ctx.role }), limit: 500 });
    }
    if (screen === 'risks') d.risks = await ctx.run('ospeli_incidents_risks', { limit: 500 });
    if (screen === 'measures') d.m = await ctx.run('ospeli_incidents_measures', { days: 30 });
    draw(d);
    await props.load();
  } };
  async function act(cmd, input, words, after = null) {
    if (busy) return null;
    busy = true;
    try {
      const out = await ctx.run(cmd, input);
      ui.open = null; ui.picks = {};
      if (after) after(out);
      ctx.toast(out?.status === 'proposed' ? 'Sent as a proposal: a person decides.' : words);
      return out;
    } catch (err) {
      if (err?.detail?.alreadySaved) { ui.sent = err.detail.existing; resetReport(); ctx.toast(`Already saved as ${err.detail.existing}.`); return null; }
      ctx.toast(`Not saved. ${err.message}`); return null;
    } finally { busy = false; await view.load(); }
  }
  function draw(d) {
    last = d;
    const kids = [];
    if (offline()) kids.push(h('p', { class: 'card notice', role: 'status' }, 'No connection: nothing can be saved now. Note it on paper and enter it when back in signal.'));
    if (screen === 'report') kids.push(...reportScreen(ctx, d, act));
    if (screen === 'queue') kids.push(...queueScreen(ctx, d, act));
    if (screen === 'actions') kids.push(...actionsScreen(ctx, d, act));
    if (screen === 'risks') kids.push(...risksScreen(ctx, d, act));
    if (screen === 'measures') kids.push(...measuresScreen(ctx, d, act));
    setKids(body, ...kids);
    root.dataset.drawn = String(Number(root.dataset.drawn || 0) + 1);
  }
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  return () => { off(); };
}

function describeProposal(p) {
  const i = p.input || {};
  switch (p.command) {
    case 'ospeli_incidents_risk_add': return `Add a risk: "${String(i.title || '').slice(0, 60)}" (likelihood ${i.likelihood}, impact ${i.impact})`;
    case 'ospeli_incidents_risk_review': return i.step === 'close' ? `Close risk ${i.riskId}` : `Review risk ${i.riskId}: likelihood ${i.likelihood}, impact ${i.impact}, next review ${i.reviewBy}`;
    case 'ospeli_actions_create': return `New action from ${i.source?.id}: "${String(i.title || '').slice(0, 60)}" for ${roleName(i.ownerRole)}`;
    case 'ospeli_actions_status': return `Action ${i.actionId}: mark ${i.status}`;
    case 'ospeli_actions_due_set': return `Action ${i.actionId}: due ${i.dueDate ?? 'no date'}`;
    default: return null;
  }
}

const btn = (label, cmd, onclick, { cls = 'btn', test = null, disabled = false } = {}) => h('button', { class: cls, type: 'button', ...(cmd ? { 'data-cmd': cmd } : {}), ...(test ? { 'data-test': test } : {}), disabled: disabled || (cmd && offline()), onclick }, label);
const redraw = (e) => e.currentTarget.dispatchEvent(new CustomEvent('inc-redraw', { bubbles: true }));
const chip = (label, picked, onclick, test = null) => h('button', { class: `chip-btn${picked ? ' picked' : ''}`, type: 'button', 'aria-pressed': picked ? 'true' : 'false', ...(test ? { 'data-test': test } : {}), onclick }, label);
// One pick from a list (key in ui.picks or a given store).
function choices(store, key, options, label) {
  return h('div', { class: 'inc-choices', role: 'group', 'aria-label': label }, Object.entries(options).map(([id, word]) => chip(word, store[key] === id, (e) => { store[key] = id; redraw(e); }, `pick-${key}-${id}`)));
}
// Many picks from a list.
function multi(store, key, options, label) {
  const now = new Set(store[key] || []);
  return h('div', { class: 'inc-choices', role: 'group', 'aria-label': label }, Object.entries(options).map(([id, word]) => chip(word, now.has(id), (e) => {
    const s = new Set(store[key] || []);
    if (s.has(id)) s.delete(id); else s.add(id);
    store[key] = [...s]; redraw(e);
  }, `pick-${key}-${id}`)));
}
const label = (text, forId = null) => h(forId ? 'label' : 'p', { class: 'inc-label', ...(forId ? { for: forId } : {}) }, text);
const textInput = (key, attrs) => {
  const el = h(attrs.rows ? 'textarea' : 'input', { class: 'inc-input', id: `inc-${key}`, ...attrs });
  el.value = ui.text[key] ?? '';
  el.addEventListener('input', () => { ui.text[key] = el.value; });
  return el;
};

// ------------------------------------------------------------------ Report an incident (phone)
const WHEN = [['now', 'Just now', 0], ['hour', 'About an hour ago', 60], ['today', 'Earlier today', 240], ['yesterday', 'Yesterday', 1440]];
function reportScreen(ctx, d, act) {
  const q = d.q;
  const r = ui.report;
  const out = [h('p', { class: 'inc-lead' }, 'Report anything that went wrong or nearly did: four short steps. ', h('b', {}, NO_NAMES))];
  if (ui.sent) {
    out.push(h('div', { class: 'card inc-sent', role: 'status', 'data-test': 'received' }, h('h2', {}, `Received: reference ${ui.sent}`),
      h('p', {}, 'The patient safety lead sees it in the triage queue. Keep the reference if you want to ask about it.'),
      h('div', { class: 'inc-acts' }, btn('Report another', null, (e) => { ui.sent = null; resetReport(); redraw(e); }, { test: 'report-another' }))));
    return out;
  }
  const steps = h('p', { class: 'inc-steps', 'aria-live': 'polite' }, `Step ${r.step} of 4`);
  out.push(steps);
  const card = h('div', { class: 'card inc-form', 'data-test': `report-step-${r.step}` });
  const next = (ok, why) => btn(ok ? 'Next' : why, null, (e) => { r.step += 1; redraw(e); }, { test: 'next', disabled: !ok });
  const back = r.step > 1 ? btn('Back', null, (e) => { r.step -= 1; redraw(e); }, { cls: 'btn btn-ghost', test: 'back' }) : null;
  if (r.step === 1) {
    card.append(h('h2', {}, 'What happened?'), choices(r, 'type', q.picks.types, 'What happened'),
      label('Was anyone affected?'), choices(r, 'near', { yes: 'No one was affected (near miss)', no: 'Someone was affected, or not sure' }, 'Was anyone affected'),
      h('div', { class: 'inc-acts' }, next(r.type && r.near, r.type ? 'Say if anyone was affected' : 'Pick what happened first')));
  } else if (r.step === 2) {
    const wards = Object.fromEntries(q.places.filter((p) => p.type === 'ward').map((p) => [p.id, p.name]));
    const others = Object.fromEntries(q.places.filter((p) => p.type !== 'ward').map((p) => [p.id, p.name]));
    card.append(h('h2', {}, 'Where?'), label('Wards'), choices(r, 'place', wards, 'Wards'), label('Departments and sites'), choices(r, 'place', others, 'Departments and sites'),
      h('div', { class: 'inc-acts' }, back, next(!!r.place, 'Pick where first')));
  } else if (r.step === 3) {
    card.append(h('h2', {}, 'When?'), choices(r, 'when', Object.fromEntries(WHEN.map(([k, w]) => [k, w])), 'When'),
      h('p', { class: 'meta' }, 'The time you send it is kept as well.'),
      h('div', { class: 'inc-acts' }, back, next(!!r.when, 'Pick when first')));
  } else {
    const note = textInput('note', { rows: 3, maxlength: 140, 'data-test': 'note', 'aria-describedby': 'inc-note-help' });
    const ready = (r.done || []).length > 0;
    card.append(h('h2', {}, 'What was done straight away?'), multi(r, 'done', q.picks.immediate, 'What was done straight away'),
      label('A short note (optional)', 'inc-note'), note,
      h('p', { class: 'meta', id: 'inc-note-help' }, `At most 140 characters. ${NO_NAMES} A name, phone or record number is refused.`),
      h('p', { class: 'meta inc-role-line' }, `Sent as: ${roleName(ctx.role)}. Ospeli records your role and the time, never your name.`),
      h('div', { class: 'inc-acts' }, back, btn(ready ? 'Send report' : 'Pick what was done first', 'ospeli_incidents_report', () => {
        const mins = WHEN.find(([k]) => k === r.when)[2];
        const input = { type: r.type, nearMiss: r.near === 'yes', placeId: r.place, occurredAt: new Date(Date.now() - mins * 60e3).toISOString(), immediate: r.done };
        const text = (ui.text.note || '').trim();
        if (text) input.note = text;
        act('ospeli_incidents_report', input, 'Report received.', (o) => { ui.sent = o.incidentId; resetReport(); });
      }, { test: 'send', disabled: !ready })));
  }
  out.push(card);
  return out;
}

// ------------------------------------------------------------------ Triage queue
function queueScreen(ctx, d, act) {
  const q = d.q;
  if (!q.seeAll) return [h('p', { class: 'card notice' }, `Reports are seen by: ${['ward-nurse', 'safety-lead', 'quality-lead', 'ops-manager', 'coo'].map(roleName).join(', ')}. ${q.received} received in the last 7 days.`)];
  const out = [h('p', { class: 'inc-counts', 'data-test': 'queue-counts' }, `Waiting for triage ${q.counts.new} · Triaged, open ${q.counts.triaged} · Waiting over 48 hours ${q.counts.waitingOver48h}`)];
  const mayTriage = can(ctx.role, 'ospeli_incidents_triage');
  const mayRespond = can(ctx.role, 'ospeli_incidents_respond');
  if (!mayTriage && !mayRespond) out.push(h('p', { class: 'card notice' }, `Read only for your role. ${whoCan('ospeli_incidents_triage')} triages; ${whoCan('ospeli_incidents_respond')} record a first response.`));
  else if (!mayTriage) out.push(h('p', { class: 'meta' }, `You record a first response. ${whoCan('ospeli_incidents_triage')} triages.`));
  const acts = d.acts?.actions || [];
  const list = h('ul', { class: 'inc-rows', 'data-test': 'queue' });
  for (const i of q.incidents) {
    const k = `inc:${i.id}`;
    const li = h('li', { class: `card inc-row${i.state === 'new' ? ' inc-new' : ''}`, 'data-incident': i.id },
      h('p', { class: 'inc-row-head' }, h('b', {}, i.id), ` · ${i.typeWord}${i.nearMiss ? ' · near miss' : ''} · ${i.placeName || i.placeId}`),
      h('p', { class: 'meta' }, `Happened ${fmtTime(i.occurredAt)} · reported ${fmtTime(i.reportedAt)} by ${roleName(i.reportedByRole)}`),
      i.state === 'new' ? h('p', { class: 'inc-wait' }, `Waiting for triage: ${i.waitingHours} h`) : h('p', { class: 'inc-state' }, `${q.picks.grades[i.grade]} · ${q.picks.responses[i.response]}${i.grades.length > 1 ? ` (regraded ${i.grades.length - 1}×)` : ''}`));
    if (ui.open !== k) {
      li.append(btn('Open', null, (e) => { ui.open = k; ui.picks = { grade: i.grade, response: i.response, factors: [...i.factors] }; redraw(e); }, { cls: 'btn btn-ghost', test: 'open' }));
      list.append(li);
      continue;
    }
    li.append(h('p', {}, `Done straight away: ${i.immediate.map((x) => q.picks.immediate[x]).join(', ') || 'none'}`));
    if (i.note) li.append(h('p', { class: 'inc-note' }, h('span', { class: 'sr-only' }, 'Note: '), i.note));
    for (const r of i.responses) li.append(h('p', { class: 'meta' }, `First response ${fmtTime(r.at)} (${roleName(r.role)}): ${r.done.map((x) => q.picks.responseDone[x]).join(', ')}`));
    if (mayRespond) {
      li.append(label('First response'), multi(ui.picks, 'done', q.picks.responseDone, 'First response'),
        btn((ui.picks.done || []).length ? 'Save first response' : 'Pick what was done', 'ospeli_incidents_respond', () => act('ospeli_incidents_respond', { incidentId: i.id, done: ui.picks.done }, 'First response saved.'), { cls: 'btn btn-ghost', test: 'save-response', disabled: !(ui.picks.done || []).length }));
    }
    if (mayTriage) {
      const regrade = i.grades.length > 0;
      li.append(h('h3', {}, regrade ? 'Regrade' : 'Triage'), h('p', { class: 'meta' }, 'Your local framework; example lists. Ospeli never suggests a grade.'),
        label('Grade'), choices(ui.picks, 'grade', q.picks.grades, 'Grade'), label('Learning response'), choices(ui.picks, 'response', q.picks.responses, 'Learning response'),
        label('Contributing factors: systems, never a person'), multi(ui.picks, 'factors', q.picks.factors, 'Contributing factors'));
      if (regrade) li.append(label('Why regrade?'), choices(ui.picks, 'reason', q.picks.regradeReasons, 'Why regrade'));
      if (['severe'].includes(ui.picks.grade)) li.append(h('p', { class: 'notice inc-warn' }, 'Your local framework may set a required response and a timescale for this grade. Check it.'));
      const ok = ui.picks.grade && ui.picks.response && (!regrade || ui.picks.reason);
      li.append(btn(ok ? (regrade ? 'Save regrade' : 'Save triage') : 'Pick a grade and a response', 'ospeli_incidents_triage',
        () => act('ospeli_incidents_triage', { incidentId: i.id, step: 'grade', grade: ui.picks.grade, response: ui.picks.response, factors: ui.picks.factors || [], ...(regrade ? { reason: ui.picks.reason } : {}), expectedState: i.state }, 'Triage saved.'),
        { test: 'save-triage', disabled: !ok }));
      // Duplicate of an earlier open report of the same kind.
      const earlier = q.incidents.filter((x) => x.id !== i.id && x.type === i.type && x.reportedAt < i.reportedAt).slice(-6);
      if (earlier.length) {
        li.append(label('Or: the same as an earlier report'), choices(ui.picks, 'dupOf', Object.fromEntries(earlier.map((x) => [x.id, `${x.id} · ${x.placeName || x.placeId}`])), 'Duplicate of'),
          btn(ui.picks.dupOf ? `Mark as a duplicate of ${ui.picks.dupOf}` : 'Pick the earlier report', 'ospeli_incidents_triage', () => act('ospeli_incidents_triage', { incidentId: i.id, step: 'duplicate', duplicateOf: ui.picks.dupOf }, 'Marked as a duplicate: counted once.'), { cls: 'btn btn-ghost', test: 'save-duplicate', disabled: !ui.picks.dupOf }));
      }
      if (i.state === 'triaged') {
        li.append(label('Close'), choices(ui.picks, 'close', q.picks.closeReasons, 'Close'),
          btn(ui.picks.close ? 'Close the report' : 'Pick why it is closed', 'ospeli_incidents_triage', () => act('ospeli_incidents_triage', { incidentId: i.id, step: 'close', closeReason: ui.picks.close }, 'Closed.'), { cls: 'btn btn-ghost', test: 'save-close', disabled: !ui.picks.close }));
      }
    }
    // Follow-up actions on the shared action object.
    const mine = acts.filter((a) => a.sources.some((s) => s.id === i.id));
    li.append(h('h3', {}, `Actions (${mine.length})`));
    for (const a of mine) li.append(h('p', { class: 'meta' }, `${a.title} · ${a.ownerRoleName || 'no owner'} · ${a.statusName}${a.dueDate ? ` · due ${a.dueDate}` : ''}${a.overdue ? ' · overdue' : ''}`));
    if (can(ctx.role, 'ospeli_actions_create') && i.state !== 'duplicate' && i.state !== 'closed') {
      const owners = Object.fromEntries(ROLES.filter((r) => r.id !== 'staff').map((r) => [r.id, r.name]));
      const own = h('select', { class: 'inc-input', id: 'inc-owner', 'data-test': 'action-owner' }, h('option', { value: '' }, 'Pick the owner role'), Object.entries(owners).map(([id, n]) => h('option', { value: id, selected: ui.text.owner === id }, n)));
      own.addEventListener('change', (e) => { ui.text.owner = own.value; redraw(e); });
      const due = textInput('due', { type: 'date', 'data-test': 'action-due' });
      const title = textInput('title', { maxlength: 80, 'data-test': 'action-title' });
      const ok = (ui.text.title || '').trim().length >= 3 && ui.text.owner;
      li.append(label('New action: what is to be done (never who)', 'inc-title'), title, label('Owner role', 'inc-owner'), own, label('Due date (optional; example setting, not a standard)', 'inc-due'), due,
        btn('Agree the action', 'ospeli_actions_create', () => act('ospeli_actions_create', { title: ui.text.title.trim(), ownerRole: ui.text.owner, source: { kind: 'incident', id: i.id }, ...(ui.text.due ? { dueDate: ui.text.due } : {}), ...(i.placeId.startsWith('ward-') ? { placeId: i.placeId } : {}) },
          'Action agreed.', () => { ui.text.title = ''; ui.text.due = ''; ui.text.owner = ''; }), { test: 'save-action', disabled: !ok }));
    }
    li.append(btn('Close this card', null, (e) => { ui.open = null; ui.picks = {}; redraw(e); }, { cls: 'btn btn-ghost' }));
    list.append(li);
  }
  if (!q.incidents.length) list.append(h('li', { class: 'card' }, 'Nothing waiting. New reports appear here, oldest first.'));
  out.push(list);
  return out;
}

// ------------------------------------------------------------------ Actions
function actionsScreen(ctx, d, act) {
  const list = d.acts.actions;
  const out = [h('p', { class: 'inc-counts', 'data-test': 'action-counts' }, `${d.lead ? 'Actions from incidents' : `My actions (${roleName(ctx.role)})`}: open ${d.acts.counts.open} · overdue ${d.acts.counts.overdue} · due a "did it work" check ${d.acts.counts.checkDue}`)];
  const open = list.filter((a) => a.status === 'open' || a.status === 'in-progress').sort((a, b) => Number(b.overdue) - Number(a.overdue));
  const toCheck = list.filter((a) => a.status === 'done' && !a.checkResult);
  const ul = h('ul', { class: 'inc-rows', 'data-test': 'actions' });
  for (const a of open) {
    const mayDo = a.ownerRole === ctx.role || can(ctx.role, 'ospeli_actions_create');
    const li = h('li', { class: `card inc-row${a.overdue ? ' inc-late' : ''}`, 'data-action': a.id },
      h('p', { class: 'inc-row-head' }, h('b', {}, a.title)),
      h('p', { class: 'meta' }, `${a.ownerRoleName || 'No owner'} · ${a.statusName}${a.dueDate ? ` · due ${a.dueDate}` : ' · no due date'} · from ${a.sources.map((s) => s.id).join(', ')}`));
    if (a.overdue) li.append(h('p', { class: 'inc-wait' }, 'Overdue'));
    if (mayDo) {
      const acts = h('div', { class: 'inc-acts' });
      if (a.status === 'open') acts.append(btn('Start', 'ospeli_actions_status', () => act('ospeli_actions_status', { actionId: a.id, status: 'in-progress', expectedState: 'open' }, 'In progress.'), { cls: 'btn btn-ghost', test: 'start' }));
      acts.append(btn('Mark done', 'ospeli_actions_status', () => act('ospeli_actions_status', { actionId: a.id, status: 'done', expectedState: a.status }, 'Marked done.'), { test: 'done' }));
      li.append(acts);
    }
    ul.append(li);
  }
  if (!open.length) ul.append(h('li', { class: 'card' }, d.lead ? 'No open actions from incidents.' : 'No open actions for your role.'));
  out.push(h('section', { class: 'section' }, h('h2', {}, 'Open, overdue first'), ul));
  if (toCheck.length) {
    const cl = h('ul', { class: 'inc-rows', 'data-test': 'to-check' });
    for (const a of toCheck) {
      const li = h('li', { class: 'card inc-row', 'data-action': a.id }, h('p', { class: 'inc-row-head' }, h('b', {}, a.title)), h('p', { class: 'meta' }, `Done ${fmtTime(a.doneAt)}${a.checkBy ? ` · check by ${a.checkBy}` : ''}`));
      if (can(ctx.role, 'ospeli_actions_check')) {
        const k = `chk:${a.id}`;
        li.append(choices(ui.picks, k, { worked: 'Worked', partly: 'Partly worked', 'did-not': 'Did not work' }, 'Did it work'),
          btn(ui.picks[k] ? 'Save the check' : 'Pick whether it worked', 'ospeli_actions_check', () => act('ospeli_actions_check', { actionId: a.id, result: ui.picks[k] }, 'Check saved.'), { cls: 'btn btn-ghost', test: 'save-check', disabled: !ui.picks[k] }));
      }
      cl.append(li);
    }
    out.push(h('section', { class: 'section' }, h('h2', {}, 'Done: did it work?'), cl));
  }
  if (!can(ctx.role, 'ospeli_actions_create')) out.push(h('p', { class: 'meta' }, `${whoCan('ospeli_actions_create')} agree actions from incidents; the owner role marks them done.`));
  return out;
}

// ------------------------------------------------------------------ Risk register
function risksScreen(ctx, d, act) {
  const { risks, matrix } = d.risks;
  const mayAdd = can(ctx.role, 'ospeli_incidents_risk_add');
  const out = [h('p', { class: 'meta inc-matrix', 'data-test': 'matrix-label' }, `${matrix.label} Bands from: moderate ${matrix.bands.moderate}, high ${matrix.bands.high}, very high ${matrix.bands.veryHigh}.`)];
  if (!mayAdd) out.push(h('p', { class: 'card notice' }, `Read only for your role. ${whoCan('ospeli_incidents_risk_add')} keep the register.`));
  const ul = h('ul', { class: 'inc-rows', 'data-test': 'risks' });
  for (const r of risks) {
    const k = `rsk:${r.id}`;
    const li = h('li', { class: `card inc-row${r.reviewOverdue ? ' inc-late' : ''}`, 'data-risk': r.id },
      h('p', { class: 'inc-row-head' }, h('b', {}, r.title), h('span', { class: `pill inc-band inc-band-${r.band}` }, `${r.bandWord} ${r.score}`)),
      h('p', { class: 'meta' }, `Likelihood ${r.likelihood} (${matrix.likelihood[r.likelihood]}) × impact ${r.impact} (${matrix.impact[r.impact]}) · ${r.categoryWord} · ${r.placeName || 'site-wide'} · owner ${r.ownerRoleName || 'none'}`),
      h('p', { class: r.reviewOverdue ? 'inc-wait' : 'meta' }, `Review by ${r.reviewBy}${r.reviewOverdue ? ': past its date' : ''}`));
    if (mayAdd) {
      if (ui.open === k) {
        li.append(label('Likelihood'), choices(ui.picks, 'l', matrix.likelihood, 'Likelihood'), label('Impact'), choices(ui.picks, 'i', matrix.impact, 'Impact'),
          label('Next review date', 'inc-next'), textInput('next', { type: 'date', 'data-test': 'review-date' }),
          btn('Save the review', 'ospeli_incidents_risk_review', () => act('ospeli_incidents_risk_review', { riskId: r.id, step: 'review', likelihood: Number(ui.picks.l), impact: Number(ui.picks.i), reviewBy: ui.text.next }, 'Review saved.', () => { ui.text.next = ''; }),
            { test: 'save-review', disabled: !(ui.picks.l && ui.picks.i && ui.text.next) }),
          label('Or close it'), choices(ui.picks, 'close', matrix.closeReasons, 'Close'),
          btn(ui.picks.close ? 'Close the risk' : 'Pick why', 'ospeli_incidents_risk_review', () => act('ospeli_incidents_risk_review', { riskId: r.id, step: 'close', closeReason: ui.picks.close }, 'Risk closed.'), { cls: 'btn btn-ghost', test: 'save-risk-close', disabled: !ui.picks.close }),
          btn('Cancel', null, (e) => { ui.open = null; ui.picks = {}; redraw(e); }, { cls: 'btn btn-ghost' }));
      } else li.append(btn('Review', null, (e) => { ui.open = k; ui.picks = { l: String(r.likelihood), i: String(r.impact) }; redraw(e); }, { cls: 'btn btn-ghost', test: 'review' }));
    }
    ul.append(li);
  }
  if (!risks.length) ul.append(h('li', { class: 'card' }, 'No open risks on the register.'));
  out.push(ul);
  if (mayAdd) {
    const k = 'new-risk';
    if (ui.open === k) {
      const own = h('select', { class: 'inc-input', id: 'inc-rowner', 'data-test': 'risk-owner' }, h('option', { value: '' }, 'Pick the owner role'), ROLES.filter((r) => r.id !== 'staff').map((r) => h('option', { value: r.id, selected: ui.text.rowner === r.id }, r.name)));
      own.addEventListener('change', (e) => { ui.text.rowner = own.value; redraw(e); });
      const ok = (ui.text.rtitle || '').trim().length >= 3 && ui.picks.cat && ui.picks.l && ui.picks.i && ui.text.rowner && ui.text.rdate;
      out.push(h('div', { class: 'card inc-form', 'data-test': 'new-risk' }, h('h2', {}, 'Add a risk'),
        label('What is the risk? (never who)', 'inc-rtitle'), textInput('rtitle', { maxlength: 80, 'data-test': 'risk-title' }),
        label('Kind'), choices(ui.picks, 'cat', matrix.categories, 'Kind'), label('Likelihood'), choices(ui.picks, 'l', matrix.likelihood, 'Likelihood'), label('Impact'), choices(ui.picks, 'i', matrix.impact, 'Impact'),
        label('Owner role', 'inc-rowner'), own, label('First review date', 'inc-rdate'), textInput('rdate', { type: 'date', 'data-test': 'risk-date' }),
        h('div', { class: 'inc-acts' }, btn('Add to the register', 'ospeli_incidents_risk_add', () => act('ospeli_incidents_risk_add', { category: ui.picks.cat, title: ui.text.rtitle.trim(), ownerRole: ui.text.rowner, likelihood: Number(ui.picks.l), impact: Number(ui.picks.i), reviewBy: ui.text.rdate }, 'Risk added.', () => { ui.text.rtitle = ''; ui.text.rdate = ''; ui.text.rowner = ''; }),
          { test: 'save-risk', disabled: !ok }), btn('Cancel', null, (e) => { ui.open = null; ui.picks = {}; redraw(e); }, { cls: 'btn btn-ghost' }))));
    } else out.push(btn('Add a risk', null, (e) => { ui.open = k; ui.picks = {}; redraw(e); }, { test: 'add-risk' }));
  }
  return out;
}

// ------------------------------------------------------------------ Measures and guide
const valueText = (k) => {
  if (k.value == null) return 'None yet';
  return k.unit === '%' ? `${k.value}%` : k.unit === 'hours' ? `${k.value} h` : String(k.value);
};
const besideText = (k) => ({
  'inc-reports': `${k.nearMisses} near misses · ${k.duplicates} duplicates counted once`,
  'inc-time-to-triage': `${k.numerator} triaged · ${k.waiting} waiting${k.oldestHours != null ? `, oldest ${k.oldestHours} h` : ''}`,
  'inc-overdue-actions': `${k.numerator} of ${k.denominator} open actions`,
  'inc-risks-reviewed': `${k.numerator} of ${k.denominator} review dates · ${k.pending} not due yet`,
  'inc-harm-share': `${k.numerator} of ${k.denominator} incidents · ${k.ungraded} not graded yet`,
}[k.id] || '');
function measuresScreen(ctx, d, act) {
  const m = d.m;
  const out = [];
  const g = m.guide;
  const mayGuide = can(ctx.role, 'ospeli_incidents_guide_set');
  const guide = h('section', { class: 'card inc-guide', 'data-test': 'guide' }, h('h2', {}, `Guide: ${g.on ? 'on' : 'off'}`),
    h('p', { class: 'meta' }, 'Fixed rules that suggest; a person decides. With the guide off, everything else works the same.'));
  if (mayGuide) guide.append(btn(g.on ? 'Switch the guide off' : 'Switch the guide on', 'ospeli_incidents_guide_set', () => act('ospeli_incidents_guide_set', { on: !g.on }, g.on ? 'Guide off.' : 'Guide on.'), { cls: 'btn btn-ghost', test: 'guide-switch' }));
  if (g.on) {
    const ul = h('ul', { class: 'inc-rows', 'data-test': 'suggestions' });
    for (const s of g.suggestions) {
      ul.append(h('li', { class: 'inc-suggestion', 'data-rule': s.rule }, h('p', {}, s.rule === 'cluster' ? `${s.typeWord} at ${s.placeName || s.placeId}: ${s.refs.length} reports. ${s.words}` : s.words),
        h('p', { class: 'meta' }, `${s.refs.join(', ')} · Basis: ${s.basis}`)));
    }
    if (!g.suggestions.length) ul.append(h('li', { class: 'meta' }, 'No suggestions now.'));
    guide.append(ul);
  }
  out.push(guide);
  const kp = h('ul', { class: 'inc-kpis', 'data-test': 'kpis' });
  for (const k of m.kpis) {
    kp.append(h('li', { class: 'card inc-kpi', 'data-kpi': k.id }, h('p', { class: 'inc-kpi-name' }, k.name), h('p', { class: 'inc-kpi-value' }, valueText(k)), h('p', { class: 'meta' }, besideText(k)),
      k.note ? h('p', { class: 'inc-kpi-note' }, k.note) : null,
      h('details', {}, h('summary', {}, 'How it is counted'), h('p', {}, k.definition), h('p', {}, `Leaves out: ${k.leavesOut}`), h('p', {}, `Source: ${k.source}`), h('p', {}, k.targetText))));
  }
  out.push(h('section', { class: 'section' }, h('h2', {}, 'The last 30 days'), kp));
  const table = h('table', { class: 'inc-table', 'data-test': 'by-type' }, h('caption', { class: 'sr-only' }, 'Reports by kind, last 30 days'),
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Kind'), h('th', { scope: 'col' }, 'Incidents'), h('th', { scope: 'col' }, 'Near misses'))),
    h('tbody', {}, m.byType.filter((t) => t.incidents + t.nearMisses > 0).map((t) => h('tr', {}, h('th', { scope: 'row' }, t.word), h('td', {}, String(t.incidents)), h('td', {}, String(t.nearMisses))))));
  out.push(h('section', { class: 'section' }, h('h2', {}, 'By kind of event'), h('p', { class: 'meta' }, 'Counts only; never a ranking of wards or people.'), table));
  out.push(h('p', { class: 'meta' }, m.notFor));
  return out;
}
