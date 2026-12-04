// IT, digital and cyber operations: the screens. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
//   #/it/report   Report an IT problem (any role; phone first): what, where, how urgent for work. Three taps.
//   #/it/queue    The service desk queue with ages (IT service desk): pick up, fixed, hand back.
//   #/it/checks   Security checks and their follow-up actions, the measures and the guide (IT and digital lead).
// Reports are tasks of the shared task object (ospeli_tasks_*); follow-ups are actions of the shared
// action object (ospeli_actions_*). No clinical content and no personal details: picks only, and the one
// typed field (an action's title) is short and checked by the core.
import { h, setKids, moduleStyle, redrawOnChange, fmtWait } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';

const TITLES = { report: 'Report an IT problem', queue: 'Service desk queue', checks: 'Security checks and measures' };
export function screensFor(role) {
  if (role === 'it-desk') return ['queue', 'report', 'checks'];
  if (role === 'it-lead') return ['checks', 'queue', 'report'];
  return ['report'];
}
const TEAM = 'it-desk';
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
const PLACE_KEY = 'ospeli-it-place';
const remembered = () => { try { return localStorage.getItem(PLACE_KEY); } catch { return null; } };
const remember = (id) => { try { localStorage.setItem(PLACE_KEY, id); } catch { /* private window: not remembered */ } };
const LOCK_MS = 3e3;
const OWNER_ROLES = ['it-desk', 'it-lead', 'facilities-manager', 'ops-manager'];
const minsSince = (iso, now) => Math.max(0, (Date.parse(now) - Date.parse(iso)) / 60e3);
const fmtKpi = (k) => (k.value == null ? 'None yet' : k.unit === '%' ? `${k.value}%` : `${k.value} ${k.unit}`);

export async function render(el, ctx) {
  await moduleStyle('it');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'IT, digital and cyber'), h('h1', {}, TITLES[screen])));
  const tabs = screens.length > 1 ? h('nav', { class: 'it-tabs', 'aria-label': 'IT, digital and cyber' },
    screens.map((s) => h('a', { href: `#/it/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s]))) : null;
  const view = { report: reportScreen, queue: queueScreen, checks: checksScreen }[screen](ctx);
  const root = h('div', { class: 'mod-it', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, view.el);
  el.append(root);
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  const tick = setInterval(() => view.load(), 60e3);
  return () => { off(); clearInterval(tick); };
}

// One command for a person, safely: a second tap while the first runs does nothing; after it, one full reload.
function runner(ctx, reload) {
  let busy = false;
  return async function act(cmd, input, words, { onDone = null, onError = null } = {}) {
    if (busy) return null;
    busy = true;
    try {
      const out = await ctx.run(cmd, input);
      if (words) ctx.toast(out?.status === 'proposed' ? `Suggested: ${words}. It waits for a person.` : words);
      if (onDone) onDone(out);
      return out;
    } catch (err) {
      if (!(onError && onError(err))) ctx.toast(`Not saved. ${err.message}`);
      return null;
    } finally {
      busy = false;
      await reload();
    }
  };
}

// An agent's proposal, in plain words with its reason and source: an action names the check it answers.
function proposalWords(p, checks = []) {
  const i = p.input || {};
  if (p.command === 'ospeli_actions_create') {
    const c = checks.find((x) => x.id === i.source?.id);
    const why = c ? `because security check ${c.id} (${c.areaWord}) found gaps` : `for ${i.source?.kind || 'a record'} ${i.source?.id || ''}`.trim();
    return `Follow-up "${i.title}" for ${roleById(i.ownerRole)?.name || i.ownerRole}, ${why}. Basis: ${c?.basis || 'the record it answers'}`;
  }
  if (p.command === 'ospeli_actions_status') return `Action ${i.actionId}: ${i.status}`;
  if (p.command === 'ospeli_actions_due_set') return `Action ${i.actionId}: due ${i.dueDate || 'cleared'}`;
  return null;
}

// ---------------------------------------------------------------- Report (phone first, any role)
function reportScreen(ctx) {
  const box = h('div', { class: 'it-report' });
  const ui = { what: null, where: remembered(), saved: null };
  const may = can(ctx.role, 'ospeli_tasks_request');
  let data = null; let mine = null;
  const load = async () => {
    data = await ctx.run('ospeli_it_desk', { limit: 1 });
    if (!data.picks.places.some((p) => p.id === ui.where)) ui.where = null;
    mine = ui.where ? await ctx.run('ospeli_tasks_list', { team: TEAM, locationId: ui.where, state: 'open', limit: 20 }) : null;
    draw();
  };
  const act = runner(ctx, load);
  function send(urgency) {
    const what = data.picks.problems.find((p) => p.id === ui.what);
    const input = { kind: ui.what, locationId: ui.where, detail: urgency, priority: urgency === data.picks.urgentDetail ? 'urgent' : 'routine' };
    remember(ui.where);
    act('ospeli_tasks_request', input, `Sent to the IT service desk: ${what.word}`, {
      onDone: (out) => { ui.saved = { taskId: out.taskId, word: what.word, again: false }; ui.what = null; },
      // A printer or the network already reported here and still open: the same job, not an error.
      onError: (err) => {
        if (err.code === 'conflict' && err.detail?.existing) { ui.saved = { taskId: err.detail.existing, word: what.word, again: true }; ui.what = null; ctx.toast('Already reported here: the desk has it.'); return true; }
        return false;
      },
    });
  }
  function draw() {
    if (!may) { setKids(box, h('p', { class: 'notice' }, `${roleById(ctx.role)?.name || 'This role'} cannot report here. That is for: ${roleNames('ospeli_tasks_request')}.`)); return; }
    const place = data.picks.places.find((p) => p.id === ui.where);
    const step1 = h('section', { class: 'card it-step', 'data-test': 'step-what' },
      h('h2', {}, '1. What is wrong?'),
      h('div', { class: 'it-grid' }, data.picks.problems.map((p) => h('button', {
        class: `btn it-what${ui.what === p.id ? ' is-on' : ''}`, type: 'button', 'data-what': p.id, 'aria-pressed': String(ui.what === p.id),
        onclick: () => { ui.what = p.id; ui.saved = null; draw(); } }, h('b', {}, p.word), h('span', { class: 'it-hint' }, p.hint)))));
    const sel = h('select', { id: 'it-where', 'data-test': 'where-select', onchange: (e) => { ui.where = e.target.value || null; remember(ui.where || ''); load(); } },
      h('option', { value: '' }, 'Pick your ward or department'),
      data.picks.places.map((p) => h('option', { value: p.id, selected: p.id === ui.where }, p.name)));
    const step2 = h('section', { class: 'card it-step', 'data-test': 'step-where' },
      h('h2', {}, '2. Where?'),
      place ? h('p', { class: 'it-here', 'data-test': 'where-now' }, h('b', {}, place.name), h('span', { class: 'meta' }, ' (kept from last time)')) : null,
      h('label', { for: 'it-where', class: 'it-label' }, place ? 'Somewhere else?' : 'Ward or department'), sel);
    const ready = ui.what && ui.where;
    const step3 = h('section', { class: 'card it-step', 'data-test': 'step-urgent' },
      h('h2', {}, '3. How urgent for your work?'),
      h('div', { class: 'it-grid it-urgency' }, data.picks.urgency.map((u, i) => h('button', {
        class: `btn it-urgent u-${i}`, type: 'button', 'data-cmd': 'ospeli_tasks_request', 'data-urgency': String(i), disabled: !ready || offline(),
        onclick: () => send(u) }, u))),
      !ready ? h('p', { class: 'meta', 'data-test': 'missing' }, ui.what ? 'Pick where first.' : ui.where ? 'Pick what is wrong first.' : 'Pick what is wrong and where first.') : null);
    const done = ui.saved ? h('p', { class: 'notice it-saved', role: 'status', 'data-test': 'saved' },
      ui.saved.again ? `${ui.saved.word}: already reported here (${ui.saved.taskId}). The desk has it.` : `Sent: ${ui.saved.word} (${ui.saved.taskId}). The IT service desk sees it now.`) : null;
    const list = mine && mine.tasks.length ? h('section', { class: 'card', 'data-test': 'open-here' },
      h('h2', {}, `Open IT reports here (${mine.counts.open})`),
      h('ul', { class: 'it-rows' }, mine.tasks.map((t) => h('li', { class: `it-row st-${t.state}` },
        h('b', {}, t.kindName), ` · ${t.detail || ''} · ${t.stateName} · reported ${fmtWait(minsSince(t.requestedAt, mine.asOf))} ago`)))) : null;
    setKids(box,
      offline() ? h('p', { class: 'notice it-offline' }, 'No connection: phone the IT service desk, and report here when back in signal.') : null,
      done, step1, step2, step3,
      h('p', { class: 'meta it-privacy' }, 'No names, no patient details: there is nowhere to type them. If the desk needs more, they will call the ward.'),
      list);
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Service desk queue
function queueScreen(ctx) {
  const box = h('div', { class: 'it-queue' });
  const ui = { lock: new Map(), handBack: null };
  const mayDo = can(ctx.role, 'ospeli_tasks_start');
  let q = null; let reasons = [];
  const load = async () => {
    q = await ctx.run('ospeli_tasks_list', { team: TEAM, state: 'open', limit: 100 });
    if (!reasons.length) { try { reasons = (await ctx.run('ospeli_tasks_kinds', {})).releaseReasons || []; } catch { reasons = []; } }
    draw();
  };
  const act = runner(ctx, load);
  const locked = (id) => (ui.lock.get(id) || 0) > Date.now();
  const lockThen = (id) => { ui.lock.set(id, Date.now() + LOCK_MS); setTimeout(() => draw(), LOCK_MS + 50); };
  function row(t) {
    const age = minsSince(t.requestedAt, q.asOf);
    const lk = locked(t.id);
    const buttons = !mayDo ? null : t.state === 'requested'
      ? h('div', { class: 'it-acts' }, h('button', { class: 'btn it-pick', type: 'button', 'data-cmd': 'ospeli_tasks_start', disabled: lk || offline(),
        onclick: () => { lockThen(t.id); act('ospeli_tasks_start', { taskId: t.id, expectedState: 'requested' }, `Picked up: ${t.kindName}, ${t.locationName}`); } }, lk ? 'Saved' : 'Pick up'))
      : h('div', { class: 'it-acts it-acts-started' },
        h('button', { class: 'btn btn-ghost btn-small it-back', type: 'button', 'data-test': 'hand-back', disabled: lk || offline(), onclick: () => { ui.handBack = ui.handBack === t.id ? null : t.id; draw(); } }, 'Hand back'),
        h('button', { class: 'btn it-fixed', type: 'button', 'data-cmd': 'ospeli_tasks_complete', disabled: lk || offline(),
          onclick: () => { lockThen(t.id); act('ospeli_tasks_complete', { taskId: t.id, expectedState: 'started' }, `Fixed: ${t.kindName}, ${t.locationName}`); } }, lk ? 'Saved' : 'Fixed'));
    const back = ui.handBack === t.id && reasons.length ? h('div', { class: 'it-handback' },
      h('label', { for: `why-${t.id}`, class: 'it-label' }, 'Why back to the queue?'),
      h('select', { id: `why-${t.id}` }, reasons.map((r) => h('option', { value: r }, r))),
      h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': 'ospeli_tasks_release', disabled: offline(),
        onclick: (e) => { const reason = e.currentTarget.previousElementSibling.value; ui.handBack = null; act('ospeli_tasks_release', { taskId: t.id, reason, expectedState: 'started' }, 'Back in the queue, in its old place'); } }, 'Hand back')) : null;
    return h('li', { class: `it-job st-${t.state}${t.priority === 'urgent' ? ' is-urgent' : ''}`, 'data-task': t.id },
      h('div', { class: 'it-job-text' },
        h('p', {}, h('b', {}, t.kindName), ` · ${t.locationName}`),
        h('p', { class: 'it-age', 'data-test': 'age' }, `${t.detail || 'No urgency picked'} · reported ${fmtWait(age)} ago · ${t.stateName}`)),
      buttons, back);
  }
  function draw() {
    const c = q.counts;
    setKids(box,
      h('div', { class: 'stats it-stats' },
        h('div', { class: 'stat' }, h('b', { 'data-test': 'open-count' }, String(c.open)), h('span', {}, 'open')),
        h('div', { class: 'stat' }, h('b', {}, String(c.waiting)), h('span', {}, 'waiting')),
        h('div', { class: 'stat' }, h('b', {}, String(c.urgent)), h('span', {}, 'cannot work')),
        h('div', { class: 'stat' }, h('b', {}, c.longestWaitMinutes == null ? 'None' : fmtWait(c.longestWaitMinutes)), h('span', {}, 'longest wait'))),
      !mayDo ? h('p', { class: 'meta' }, `Picking up and fixing is for: ${roleNames('ospeli_tasks_start')}.`) : null,
      q.tasks.length ? h('ul', { class: 'it-jobs', 'data-test': 'queue' }, q.tasks.map(row))
        : h('p', { class: 'notice', 'data-test': 'empty' }, 'Nothing waiting. New reports appear here as they are sent.'),
      h('p', { class: 'meta' }, '"Cannot work at all" comes first, then the longest wait.'));
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Security checks, follow-ups, measures
function checksScreen(ctx) {
  const box = h('div', { class: 'it-checks' });
  const ui = { area: null, result: null, place: '', raiseFor: null, draft: {} };
  const mayCheck = can(ctx.role, 'ospeli_it_check_record');
  const mayRaise = can(ctx.role, 'ospeli_actions_create');
  const mayGuide = can(ctx.role, 'ospeli_it_guide_set');
  const mayWorked = can(ctx.role, 'ospeli_actions_check');
  let data = null; let acts = null;
  const props = proposalsCard(ctx, { describe: (p) => proposalWords(p, data?.checks || []), match: (p) => /^ospeli_(it|actions)_/.test(p.command) });
  const load = async () => {
    data = await ctx.run('ospeli_it_desk', { limit: 30 });
    try { acts = await ctx.run('ospeli_actions_list', { sourceKind: 'audit', status: 'all', limit: 100 }); } catch { acts = null; }
    draw();
    await props.load();
  };
  const act = runner(ctx, load);

  function kpis() {
    return h('section', { class: 'card', 'data-test': 'kpis' }, h('h2', {}, `Measures, last ${data.period.days} days`),
      h('div', { class: 'it-kpis' }, data.kpis.map((k) => h('div', { class: 'stat it-kpi', 'data-kpi': k.id },
        h('b', {}, fmtKpi(k)), h('span', {}, k.name),
        h('details', { class: 'it-more' }, h('summary', {}, 'How it is counted'), h('p', {}, k.definition), h('p', { class: 'meta' }, `Source: ${k.source}. ${k.targetText || ''}`))))));
  }
  function guide() {
    const g = data.guide;
    return h('section', { class: 'card', 'data-test': 'guide' },
      h('h2', {}, 'Guide'),
      h('p', { class: 'meta' }, g.on ? 'Fixed rules that suggest; a person decides. Not AI.' : 'The guide is off. Everything else works the same.'),
      g.on && g.suggestions.length ? h('ul', { class: 'it-rows' }, g.suggestions.map((s) => h('li', { 'data-rule': s.rule }, h('b', {}, s.words), h('span', { class: 'meta' }, ` ${s.refs.join(', ')} · Basis: ${s.basis}`))))
        : g.on ? h('p', {}, 'Nothing to suggest now.') : null,
      mayGuide ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_it_guide_set', 'data-test': 'guide-switch', disabled: offline(),
        onclick: () => act('ospeli_it_guide_set', { on: !g.on }, g.on ? 'Guide off' : 'Guide on') }, g.on ? 'Switch the guide off' : 'Switch the guide on')
        : h('p', { class: 'meta' }, `The guide switch is for: ${roleNames('ospeli_it_guide_set')}.`));
  }
  function recordForm() {
    if (!mayCheck) return h('p', { class: 'meta' }, `Recording a check is for: ${roleNames('ospeli_it_check_record')}.`);
    const ready = ui.area && ui.result;
    return h('section', { class: 'card', 'data-test': 'record-check' },
      h('h2', {}, 'Record a security check'),
      h('label', { for: 'it-area', class: 'it-label' }, 'What did you check?'),
      h('select', { id: 'it-area', onchange: (e) => { ui.area = e.target.value || null; draw(); } },
        h('option', { value: '' }, 'Pick an area'), data.picks.checkAreas.map((a) => h('option', { value: a.id, selected: a.id === ui.area }, a.word))),
      ui.area ? h('p', { class: 'meta' }, `Basis for the check: ${data.picks.checkAreas.find((a) => a.id === ui.area).basis}. A basis only, never a claim of compliance.`) : null,
      h('label', { for: 'it-check-place', class: 'it-label' }, 'Where (leave as whole site if all)'),
      h('select', { id: 'it-check-place', onchange: (e) => { ui.place = e.target.value; } },
        h('option', { value: '' }, 'Whole site'), data.picks.places.map((p) => h('option', { value: p.id, selected: p.id === ui.place }, p.name))),
      h('div', { class: 'it-grid it-two' }, Object.entries(data.picks.checkResults).map(([id, word]) => h('button', {
        class: `btn btn-ghost it-result r-${id}${ui.result === id ? ' is-on' : ''}`, type: 'button', 'aria-pressed': String(ui.result === id), 'data-result': id,
        onclick: () => { ui.result = id; draw(); } }, word))),
      h('button', { class: 'btn', type: 'button', 'data-cmd': 'ospeli_it_check_record', disabled: !ready || offline(),
        onclick: () => act('ospeli_it_check_record', { area: ui.area, result: ui.result, ...(ui.place ? { placeId: ui.place } : {}) }, 'Check recorded', {
          onDone: (out) => { if (ui.result === 'gaps') { ui.raiseFor = out.checkId; } ui.area = null; ui.result = null; } }) },
      ready ? 'Save the check' : 'Pick an area and a result'));
  }
  function raiseForm(c) {
    const d = ui.draft[c.id] || (ui.draft[c.id] = { title: c.suggest, owner: 'it-desk', due: '' });
    return h('div', { class: 'it-raise', 'data-test': 'raise' },
      h('label', { for: `t-${c.id}`, class: 'it-label' }, 'Follow-up: what is to be done (never who)'),
      h('input', { id: `t-${c.id}`, type: 'text', maxlength: '80', value: d.title, oninput: (e) => { d.title = e.target.value; } }),
      h('p', { class: 'meta it-warn' }, 'Short, 80 characters at most. No names, phone numbers or patient details: they are refused.'),
      h('label', { for: `o-${c.id}`, class: 'it-label' }, 'Owner (a role)'),
      h('select', { id: `o-${c.id}`, onchange: (e) => { d.owner = e.target.value; } }, OWNER_ROLES.map((r) => h('option', { value: r, selected: r === d.owner }, roleById(r)?.name || r))),
      h('label', { for: `d-${c.id}`, class: 'it-label' }, 'Due (optional)'),
      h('input', { id: `d-${c.id}`, type: 'date', value: d.due, oninput: (e) => { d.due = e.target.value; } }),
      h('button', { class: 'btn', type: 'button', 'data-cmd': 'ospeli_actions_create', disabled: offline(),
        onclick: () => act('ospeli_actions_create', { title: d.title, ownerRole: d.owner, source: { kind: 'audit', id: c.id }, ...(d.due ? { dueDate: d.due } : {}), ...(c.placeId ? { placeId: c.placeId } : {}) },
          'Follow-up raised', { onDone: () => { ui.raiseFor = null; delete ui.draft[c.id]; } }) }, 'Raise the follow-up'));
  }
  function actionRow(a) {
    const mayMove = can(ctx.role, 'ospeli_actions_status');
    const btns = [];
    if (mayMove && a.status === 'open') btns.push(h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_actions_status', disabled: offline(), onclick: () => act('ospeli_actions_status', { actionId: a.id, status: 'in-progress', expectedState: 'open' }, 'In progress') }, 'Started'));
    if (mayMove && (a.status === 'open' || a.status === 'in-progress')) btns.push(h('button', { class: 'btn btn-small it-done', type: 'button', 'data-cmd': 'ospeli_actions_status', 'data-test': 'action-done', disabled: offline(), onclick: () => act('ospeli_actions_status', { actionId: a.id, status: 'done', expectedState: a.status }, 'Marked done') }, 'Done'));
    if (mayWorked && a.status === 'done' && !a.checkResult) btns.push(...[['worked', 'Worked'], ['partly', 'Partly'], ['did-not', 'Did not work']].map(([r, w]) => h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': 'ospeli_actions_check', disabled: offline(), onclick: () => act('ospeli_actions_check', { actionId: a.id, result: r }, `Checked: ${w.toLowerCase()}`) }, w)));
    return h('li', { class: `it-row st-${a.status}${a.overdue ? ' is-overdue' : ''}`, 'data-action': a.id },
      h('p', {}, h('b', {}, a.title), ` · ${a.ownerRoleName || a.ownerRole} · ${a.statusName}${a.dueDate ? ` · due ${a.dueDate}` : ''}${a.overdue ? ' · overdue' : ''}${a.checkResult ? ` · checked: ${a.checkResult}` : ''}`),
      h('p', { class: 'meta' }, `From ${a.sources.map((s) => s.id).join(', ')}`),
      btns.length ? h('div', { class: 'it-acts' }, btns) : null);
  }
  function checkList() {
    const mine = (acts?.actions || []).filter((a) => a.sources.some((s) => /^itc-/.test(s.id)));
    return h('section', { class: 'card', 'data-test': 'checks' },
      h('h2', {}, 'Checks and follow-ups'),
      data.checks.length ? h('ul', { class: 'it-rows' }, data.checks.map((c) => h('li', { class: `it-check r-${c.result}`, 'data-check': c.id },
        h('p', {}, h('b', {}, c.areaWord), ` · ${c.resultWord} · ${c.placeName || 'Whole site'} · ${c.id}`),
        h('p', { class: 'meta' }, `Follow-ups: ${c.actions.open} open, ${c.actions.done} done`),
        mayRaise && c.result === 'gaps' ? (ui.raiseFor === c.id ? raiseForm(c)
          : h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'raise-open', onclick: () => { ui.raiseFor = c.id; draw(); } }, 'Raise a follow-up')) : null,
        h('ul', { class: 'it-rows it-sub' }, mine.filter((a) => a.sources.some((s) => s.id === c.id)).map(actionRow)))))
        : h('p', { class: 'notice', 'data-test': 'no-checks' }, 'No security checks recorded yet.'));
  }
  function draw() {
    setKids(box, props.el, kpis(), guide(), recordForm(), checkList(), h('p', { class: 'meta' }, data.note));
  }
  return { el: box, load };
}
