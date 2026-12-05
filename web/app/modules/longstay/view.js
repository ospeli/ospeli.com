// Mental health and long-stay beds: the screens. Every read and write goes through ctx.run, the
// same commands an agent would use, so the page works the same on a site's own server.
//   #/longstay/ward        Update ward (nurse; phone first): one card per bed, leave out and back,
//                          planned date and wait, left, admit, Undo of your own tap
//   #/longstay/waits       Long-stay waits (discharge coordinator): past the planned date, longest
//                          first, with the wait and the follow-up actions (shared action object)
//   #/longstay/board       Ward board (manager): counts, measures with definitions, the guide
//   #/longstay/placements  Placements: coming later
// Operations only: the team decides; Ospeli records it. No clinical detail anywhere.
import { h, setKids, fmtWait, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';
import { CODE_KIND } from './logic.js';

const TITLES = { ward: 'Update ward', waits: 'Long-stay waits', board: 'Ward board', placements: 'Placements' };
function screensFor(role) {
  if (role === 'mh-nurse' || role === 'mh-ward-manager') return ['ward', 'waits', 'board', 'placements'];
  if (role === 'discharge-coordinator') return ['waits', 'ward', 'board', 'placements'];
  return ['board', 'waits', 'ward', 'placements'];
}
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleName = (r) => roleById(r)?.name || r;
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map(roleName).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
const local = (iso, off) => new Date(Date.parse(iso) + off * 60e3);
const hhmm = (iso, off) => local(iso, off).toISOString().slice(11, 16);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayWord = (date) => { const [, m, d] = date.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
function when(iso, now, off) {
  const a = local(iso, off); const n = local(now, off);
  const days = Math.round((Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()) - Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate())) / 864e5);
  if (days === 0) return hhmm(iso, off);
  if (days === 1) return `yesterday ${hhmm(iso, off)}`;
  if (days === -1) return `tomorrow ${hhmm(iso, off)}`;
  return `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]} ${hhmm(iso, off)}`;
}
const pct = (v) => (v == null ? 'None yet' : `${Math.round(v * 100)}%`);
const daysWord = (n) => `${n} day${n === 1 ? '' : 's'}`;
const DECIDES = 'The team decides; Ospeli records it. No clinical detail is kept here.';
const OWNERS = ['discharge-coordinator', 'mh-ward-manager', 'mh-nurse', 'bed-manager'];

// What a person opened, picked or typed stays when the page is drawn again.
const ui = { open: null, picks: {}, unit: null, action: {} };
const toggle = (key) => { ui.open = ui.open === key ? null : key; ui.picks = {}; };

export async function render(el, ctx) {
  await moduleStyle('longstay');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Mental health and long-stay beds'), h('h1', {}, TITLES[screen])));
  const tabs = h('nav', { class: 'ls-tabs', 'aria-label': 'Mental health and long-stay beds' },
    screens.map((s) => h('a', { href: `#/longstay/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, s === 'placements' ? `${TITLES[s]} (coming later)` : TITLES[s])));
  const body = h('div', { class: 'ls-body' });
  const props = proposalsCard(ctx, { describe: describeProposal, match: (p) => p.command.startsWith('ospeli_longstay_') || (p.command.startsWith('ospeli_actions_') && p.input?.source?.kind === 'other') });
  const root = h('div', { class: 'mod-longstay ls', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, props.el, body);
  el.append(root);
  let busy = false;
  let last = [null, null, null];
  root.addEventListener('ls-redraw', () => draw(...last));
  const view = { async load() {
    if (screen === 'placements') { draw(null, null, null); return; }
    const [board, measures, acts] = await Promise.all([
      ctx.run('ospeli_longstay_board', { limit: 200 }),
      screen === 'board' ? ctx.run('ospeli_longstay_measures', { days: 30 }) : null,
      screen === 'waits' ? ctx.run('ospeli_actions_list', { sourceKind: 'other', status: 'open', limit: 200 }) : null,
    ]);
    draw(board, measures, acts);
    await props.load();
  } };
  async function act(cmd, input, words, after = null) {
    if (busy) return null;
    busy = true;
    try {
      let out = null;
      if (Array.isArray(cmd)) { for (const [c, i] of cmd) out = await ctx.run(c, typeof i === 'function' ? i(out) : i); } else out = await ctx.run(cmd, input);
      ui.open = null; ui.picks = {};
      after?.(out);
      ctx.toast(out?.status === 'proposed' ? 'Sent as a proposal: a person decides.' : words);
      return out;
    } catch (err) { ctx.toast(`Not saved. ${err.message}`); return null; } finally { busy = false; await view.load(); }
  }
  function draw(b, m, a) {
    last = [b, m, a];
    const kids = [];
    if (offline()) kids.push(h('p', { class: 'card notice ls-offline', role: 'status' }, 'No connection: note the time on paper and enter it when back in signal.'));
    if (screen === 'ward') kids.push(...wardScreen(ctx, b, act));
    if (screen === 'waits') kids.push(...waitsScreen(ctx, b, a, act));
    if (screen === 'board') kids.push(...boardScreen(ctx, b, m, act));
    if (screen === 'placements') kids.push(h('p', { class: 'card notice ls-planned', 'data-test': 'coming-later' }, 'Coming later: placement requests by stage (requested, assessed, funded, accepted, moved) and patients placed far from their home area. No numbers are shown until it is built.'));
    setKids(body, ...kids);
    root.dataset.drawn = String(Number(root.dataset.drawn || 0) + 1);
  }
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  const tick = setInterval(() => view.load(), 60e3); // keep the times fresh
  return () => { off(); clearInterval(tick); };
}

function describeProposal(p) {
  const i = p.input || {};
  const who = i.code ? `Patient ${String(i.code).replace(/^pc-0*/, 'P')}` : '';
  switch (p.command) {
    case 'ospeli_longstay_planned_set': return i.date ? `${who}: planned date ${i.date}` : `${who}: clear the planned date`;
    case 'ospeli_longstay_wait_set': return i.waitType ? `${who}: wait recorded (${i.waitType})` : `${who}: clear the wait`;
    case 'ospeli_longstay_bed_close': return `Close ${i.bedId}`;
    case 'ospeli_longstay_bed_reopen': return `Reopen ${i.bedId}`;
    case 'ospeli_actions_create': return `Follow-up action: ${i.title} (owner: ${roleName(i.ownerRole)})`;
    default: return null;
  }
}

const btn = (label, cmd, onclick, { cls = 'btn', test = null, disabled = false } = {}) => h('button', { class: cls, type: 'button', ...(cmd ? { 'data-cmd': cmd } : {}), ...(test ? { 'data-test': test } : {}), disabled: disabled || offline(), onclick }, label);
const chip = (label, picked, onclick, test = null) => h('button', { class: `chip-btn${picked ? ' picked' : ''}`, type: 'button', 'aria-pressed': picked ? 'true' : 'false', ...(test ? { 'data-test': test } : {}), onclick }, label);
const redraw = (e) => e.currentTarget.dispatchEvent(new CustomEvent('ls-redraw', { bubbles: true }));
function choices(key, picks, onPick, label) {
  return h('div', { class: 'ls-choices', role: 'group', 'aria-label': label }, Object.entries(picks).map(([id, word]) => chip(word, ui.picks[key] === id, (e) => { ui.picks[key] = id; onPick?.(id); redraw(e); }, `pick-${id}`)));
}
const UNDO_WHAT = { 'longstay.admitted': 'admitted', 'longstay.planned-set': 'planned date', 'longstay.planned-cleared': 'date cleared', 'longstay.wait-set': 'wait', 'longstay.wait-cleared': 'wait cleared',
  'longstay.leave-out': 'leave out', 'longstay.leave-back': 'back from leave', 'longstay.left': 'left', 'longstay.bed-closed': 'closed', 'longstay.bed-reopened': 'reopened' };
// Undo is for your own tap: shown only to the role that made the step.
const undoBtn = (ctx, u, act) => (u && u.byRole === ctx.role && can(ctx.role, 'ospeli_longstay_undo')
  ? btn(`Undo: ${UNDO_WHAT[u.type]}`, 'ospeli_longstay_undo', () => act('ospeli_longstay_undo', { seq: u.seq }, 'Undone. The step and the undo both stay in the record.'), { cls: 'btn btn-ghost btn-small', test: 'undo' }) : null);

// Due-back picks: a few hours from now, or tomorrow or the day after at 10:00 site time.
function dueBackPicks(b) {
  const now = Date.parse(b.asOf); const off = b.offsetMinutes;
  const at10 = (days) => { const d = local(b.asOf, off); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days, 10, 0) - off * 60e3; };
  const list = [['h2', now + 2 * 36e5, 'In 2 hours'], ['h4', now + 4 * 36e5, 'In 4 hours'], ['h8', now + 8 * 36e5, 'In 8 hours'], ['d1', at10(1), 'Tomorrow'], ['d2', at10(2), 'In 2 days']];
  return Object.fromEntries(list.map(([id, t, w]) => [id, { iso: new Date(t).toISOString(), word: `${w} (${when(new Date(t).toISOString(), b.asOf, off)})` }]));
}

// ---------------------------------------------------------------- Update ward (phone)
function wardScreen(ctx, b, act) {
  const unit = b.units.some((u) => u.id === ui.unit) ? ui.unit : b.units[0].id;
  const u = b.units.find((x) => x.id === unit);
  const c = u.counts;
  const out = [h('p', { class: 'ls-decides' }, DECIDES),
    h('div', { class: 'ls-choices ls-units', role: 'group', 'aria-label': 'Which ward' }, b.units.map((x) => chip(x.short, x.id === unit, (e) => { ui.unit = x.id; ui.open = null; redraw(e); }, `unit-${x.id}`))),
    h('p', { class: 'ls-counts-line', 'data-test': 'counts-line' }, `${u.name}: ${c.occupied} of ${c.open} open beds occupied · on leave ${c.onLeave} · free ${c.free}${c.closed ? ` · closed ${c.closed}` : ''}`)];
  if (!can(ctx.role, 'ospeli_longstay_leave_out') && !can(ctx.role, 'ospeli_longstay_planned_set')) out.push(h('p', { class: 'card notice' }, `Read only for your role. ${roleNames('ospeli_longstay_leave_out')} update the ward.`));
  if (b.waiting.length) {
    out.push(h('section', { class: 'section', 'data-test': 'waiting' }, h('h2', {}, `Waiting for a bed (${b.waiting.length})`),
      h('ul', { class: 'ls-rows' }, b.waiting.map((w) => h('li', { class: 'card ls-row', 'data-code': w.code }, h('p', {}, h('b', {}, w.label), ` · ${w.fromWord.toLowerCase()} · waiting ${fmtWait(w.waitMinutes)}`), h('p', { class: 'meta' }, 'Pick a free bed below and tap "Admit here".'))))));
  }
  const list = h('ul', { class: 'ls-beds', 'data-test': 'beds' });
  for (const x of b.beds.filter((y) => y.unitId === unit)) list.append(bedCard(ctx, b, x, act));
  out.push(h('section', { class: 'section' }, h('h2', {}, 'Beds'), list));
  const recent = b.recent.filter((r) => r.undo && r.undo.byRole === ctx.role);
  if (recent.length) out.push(h('section', { class: 'section', 'data-test': 'recent' }, h('h2', {}, 'Just saved'), h('ul', { class: 'ls-rows' }, recent.map((r) => h('li', { class: 'card ls-row' }, h('p', {}, `${r.label}: left (${r.toWord.toLowerCase()})`), undoBtn(ctx, r.undo, act))))));
  out.push(h('p', { class: 'meta ls-leave-note' }, b.leaveNote));
  return out;
}

function bedCard(ctx, b, x, act) {
  const off = b.offsetMinutes;
  const mayW = can(ctx.role, 'ospeli_longstay_leave_out');
  const mayP = can(ctx.role, 'ospeli_longstay_planned_set');
  const k = (what) => `${what}:${x.id}`;
  const li = h('li', { class: `card ls-bed${x.closed ? ' ls-closed' : ''}`, 'data-bed': x.id, ...(x.code ? { 'data-code': x.code } : {}) },
    h('p', { class: 'ls-bed-head' }, h('b', {}, x.word), h('span', { class: 'ls-state' }, x.closed ? `Closed: ${x.reasonWord}` : x.code ? `${x.label} · ${daysWord(x.daysIn)} in` : 'Free')));
  if (x.code) {
    if (x.plannedDate) li.append(h('p', { class: 'ls-line' }, `Planned date ${dayWord(x.plannedDate)}`, x.daysPast != null ? ` · past it ${daysWord(x.daysPast)}` : '', x.waitWord ? ` · ${x.waitWord.toLowerCase()}` : ''));
    if (x.leave) li.append(h('p', { class: 'ls-leave', 'data-test': 'leave-line' }, `On leave: ${x.leave.placeWord.toLowerCase()} · due back ${when(x.leave.dueBack, b.asOf, off)}`, x.leave.notBackYet ? ' · not yet recorded back' : ''));
  }
  const acts = h('div', { class: 'ls-acts' });
  const form = (key, ...kids) => li.append(h('div', { class: 'ls-form', 'data-test': `${key}-form` }, ...kids, btn('Cancel', null, (e) => { toggle(k(key)); redraw(e); }, { cls: 'btn btn-ghost' })));
  const opener = (key, label) => btn(label, null, (e) => { toggle(k(key)); redraw(e); }, { cls: 'btn btn-ghost', test: `${key}-open` });
  if (x.code) {
    if (mayW && x.leave) acts.append(btn('Back from leave', 'ospeli_longstay_leave_back', () => act('ospeli_longstay_leave_back', { code: x.code }, `${x.label} is back on the ward.`), { cls: 'btn ls-back', test: 'leave-back' }));
    if (mayW && !x.leave) {
      if (ui.open === k('leave')) {
        const due = dueBackPicks(b);
        const ready = ui.picks.place && ui.picks.due;
        form('leave', h('p', { class: 'ls-label' }, 'Where to?'), choices('place', b.picks.leavePlaces, null, 'Where to'),
          h('p', { class: 'ls-label' }, 'Due back'), choices('due', Object.fromEntries(Object.entries(due).map(([id, v]) => [id, v.word])), null, 'Due back'),
          btn(ready ? `Save: out on leave, due back ${when(due[ui.picks.due].iso, b.asOf, off)}` : 'Pick where to and when due back', 'ospeli_longstay_leave_out',
            () => act('ospeli_longstay_leave_out', { code: x.code, place: ui.picks.place, dueBack: due[ui.picks.due].iso }, `${x.label} is out on leave. The bed is held.`), { test: 'save-leave', disabled: !ready }));
      } else acts.append(opener('leave', 'Out on leave'));
    }
    if (mayP) {
      if (ui.open === k('plan')) {
        const date = ui.picks.date ?? x.plannedDate ?? b.today;
        form('plan', h('label', { class: 'ls-label', for: `ls-date-${x.id}` }, 'Planned date to leave (the team\'s decision)'),
          h('input', { id: `ls-date-${x.id}`, class: 'ls-input', type: 'date', value: date, 'data-test': 'plan-date', onchange: (e) => { ui.picks.date = e.currentTarget.value; } }),
          btn('Save the planned date', 'ospeli_longstay_planned_set', () => act('ospeli_longstay_planned_set', { code: x.code, date: ui.picks.date ?? date }, `${x.label}: planned date saved.`), { test: 'save-plan' }),
          x.plannedDate ? btn('Clear the planned date', 'ospeli_longstay_planned_set', () => act('ospeli_longstay_planned_set', { code: x.code, date: null }, `${x.label}: planned date cleared.`), { cls: 'btn btn-ghost', test: 'clear-plan' }) : null,
          x.plannedDate ? h('p', { class: 'ls-label' }, 'What is the stay waiting for?') : null,
          x.plannedDate ? choices('wait', b.picks.waitTypes, null, 'What is the stay waiting for') : null,
          x.plannedDate ? btn(ui.picks.wait ? `Save: ${b.picks.waitTypes[ui.picks.wait].toLowerCase()}` : 'Pick the wait', 'ospeli_longstay_wait_set',
            () => act('ospeli_longstay_wait_set', { code: x.code, waitType: ui.picks.wait }, `${x.label}: wait recorded.`), { test: 'save-wait', disabled: !ui.picks.wait || ui.picks.wait === x.waitType }) : null);
      } else acts.append(opener('plan', x.plannedDate ? 'Planned date and wait' : 'Planned date'));
    }
    if (mayW) {
      if (ui.open === k('left')) {
        form('left', h('p', { class: 'ls-label' }, 'Left the ward: where to?'), choices('to', b.picks.leftTo, null, 'Where to'),
          btn(ui.picks.to ? `Save: left (${b.picks.leftTo[ui.picks.to].toLowerCase()})` : 'Pick where to', 'ospeli_longstay_left', () => act('ospeli_longstay_left', { code: x.code, to: ui.picks.to }, `${x.label} left. ${x.word} is free.`), { test: 'save-left', disabled: !ui.picks.to }));
      } else acts.append(opener('left', 'Left the ward'));
    }
  } else if (!x.closed && mayW) {
    if (ui.open === k('admit')) {
      const waiting = b.waiting;
      form('admit', waiting.length ? h('p', { class: 'ls-label' }, 'Who? (waiting for a bed)') : null, waiting.length ? choices('who', Object.fromEntries(waiting.map((w) => [w.code, w.label])), () => { ui.picks.origin = null; }, 'Who') : null,
        h('p', { class: 'ls-label' }, waiting.length ? 'Or a new admission, from:' : 'New admission, from:'), choices('origin', b.picks.from, () => { ui.picks.who = null; }, 'From'),
        btn(ui.picks.who || ui.picks.origin ? `Save: admitted to ${x.word}` : 'Pick who, or where from first', 'ospeli_longstay_admit', () => (ui.picks.who
          ? act('ospeli_longstay_admit', { code: ui.picks.who, bedId: x.id }, `Admitted to ${x.word}.`)
          : act([['ospeli_codes_open', { kind: CODE_KIND, service: ui.picks.origin, source: ui.picks.origin === 'other-hospital' ? 'transfer-in' : 'referral' }], ['ospeli_longstay_admit', (o) => ({ code: o.code, bedId: x.id })]], null, `Admitted to ${x.word}.`)),
        { test: 'save-admit', disabled: !(ui.picks.who || ui.picks.origin) }));
    } else acts.append(opener('admit', 'Admit here'));
    if (ui.open === k('close')) {
      form('close', h('p', { class: 'ls-label' }, 'Close this bed: why?'), choices('close', b.picks.closeReasons, null, 'Why'),
        btn(ui.picks.close ? `Close: ${b.picks.closeReasons[ui.picks.close].toLowerCase()}` : 'Pick a reason', 'ospeli_longstay_bed_close', () => act('ospeli_longstay_bed_close', { bedId: x.id, reason: ui.picks.close }, `${x.word} closed.`), { test: 'save-close', disabled: !ui.picks.close }));
    } else acts.append(opener('close', 'Close bed'));
  } else if (x.closed && can(ctx.role, 'ospeli_longstay_bed_reopen')) acts.append(btn('Reopen', 'ospeli_longstay_bed_reopen', () => act('ospeli_longstay_bed_reopen', { bedId: x.id }, `${x.word} reopened.`), { test: 'reopen' }));
  const u = undoBtn(ctx, x.undo, act);
  if (u) acts.append(u);
  li.append(acts);
  return li;
}

// ---------------------------------------------------------------- Long-stay waits (coordinator)
function actionForm(ctx, b, d, act) {
  const f = ui.action[d.code] || (ui.action[d.code] = { title: '', owner: '', due: '' });
  const missing = f.title.trim().length < 3 ? 'Say what is to be done' : !f.owner ? 'Pick who owns it (a role)' : null;
  const save = btn(missing || 'Save the action', 'ospeli_actions_create', () => act('ospeli_actions_create', { title: f.title.trim(), ownerRole: f.owner, source: { kind: 'other', id: d.code }, ...(f.due ? { dueDate: f.due } : {}) },
    'Follow-up action saved', () => { delete ui.action[d.code]; }), { test: 'save-action', disabled: !!missing });
  const refresh = () => { const m = f.title.trim().length < 3 ? 'Say what is to be done' : !f.owner ? 'Pick who owns it (a role)' : null; save.disabled = !!m || offline(); save.textContent = m || 'Save the action'; };
  const idb = `ls-act-${d.code}`;
  return h('div', { class: 'ls-form', 'data-test': 'action-form' },
    h('label', { class: 'ls-label', for: `${idb}-title` }, 'What is to be done (never who)'),
    h('input', { id: `${idb}-title`, class: 'ls-input', type: 'text', maxlength: 80, value: f.title, 'data-test': 'action-title', oninput: (e) => { f.title = e.currentTarget.value; refresh(); } }),
    h('label', { class: 'ls-label', for: `${idb}-owner` }, 'Owner (a role)'),
    h('select', { id: `${idb}-owner`, class: 'ls-input', 'data-test': 'action-owner', onchange: (e) => { f.owner = e.currentTarget.value; refresh(); } },
      h('option', { value: '' }, 'Pick a role'), ...OWNERS.map((r) => h('option', { value: r, selected: f.owner === r }, roleName(r)))),
    h('label', { class: 'ls-label', for: `${idb}-due` }, 'Due date (optional)'),
    h('input', { id: `${idb}-due`, class: 'ls-input', type: 'date', min: b.today, value: f.due, 'data-test': 'action-due', onchange: (e) => { f.due = e.currentTarget.value; } }),
    save, btn('Cancel', null, (e) => { toggle(`act:${d.code}`); redraw(e); }, { cls: 'btn btn-ghost' }));
}

function waitsScreen(ctx, b, a, act) {
  const out = [h('p', { class: 'ls-decides' }, `${DECIDES} Longest past the planned date first.`)];
  const byType = {};
  for (const d of b.delays) byType[d.waitWord || 'No wait recorded'] = (byType[d.waitWord || 'No wait recorded'] || 0) + 1;
  out.push(h('p', { class: 'ls-counts-line', 'data-test': 'delay-count' }, `Past the planned date now: ${b.delays.length}`),
    b.delays.length ? h('p', { class: 'meta', 'data-test': 'by-wait' }, Object.entries(byType).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k}: ${n}`).join(' · ')) : null);
  const mayRaise = can(ctx.role, 'ospeli_actions_create');
  const mayWait = can(ctx.role, 'ospeli_longstay_wait_set');
  const actsBy = new Map();
  for (const x of a?.actions || []) for (const s of x.sources || []) if (s.kind === 'other') { if (!actsBy.has(s.id)) actsBy.set(s.id, []); actsBy.get(s.id).push(x); }
  const list = h('ul', { class: 'ls-rows', 'data-test': 'delays' });
  for (const d of b.delays) {
    const mine = actsBy.get(d.code) || [];
    const li = h('li', { class: 'card ls-row', 'data-code': d.code },
      h('p', { class: 'ls-row-head' }, h('b', {}, d.label), ` · ${d.bedWord} · past the planned date ${daysWord(d.daysPast)} · ${daysWord(d.daysIn)} in`),
      h('p', { class: 'ls-line' }, d.waitWord || 'No wait recorded', d.onLeave ? ' · on leave' : ''),
      h('p', { class: 'meta' }, d.actions.open ? `Follow-up actions open: ${d.actions.open}${d.actions.overdue ? ` (${d.actions.overdue} overdue)` : ''}` : 'No open follow-up action'));
    if (mine.length) li.append(h('ul', { class: 'ls-acts-list', 'data-test': 'actions' }, mine.map((x) => h('li', { class: 'ls-act', 'data-action': x.id },
      h('p', {}, h('b', {}, x.title), ` · ${roleName(x.ownerRole)}${x.dueDate ? ` · due ${dayWord(x.dueDate)}` : ''}${x.overdue ? ' · overdue' : ''}`),
      (mayRaise || x.ownerRole === ctx.role) ? btn('Mark done', 'ospeli_actions_status', () => act('ospeli_actions_status', { actionId: x.id, status: 'done' }, 'Action marked done'), { cls: 'btn btn-ghost btn-small', test: 'action-done' }) : null))));
    const row = h('div', { class: 'ls-acts' });
    if (mayWait) {
      if (ui.open === `wait:${d.code}`) {
        li.append(h('div', { class: 'ls-form' }, h('p', { class: 'ls-label' }, 'What is the stay waiting for?'), choices('wait', b.picks.waitTypes, null, 'What is the stay waiting for'),
          btn(ui.picks.wait ? `Save: ${b.picks.waitTypes[ui.picks.wait].toLowerCase()}` : 'Pick the wait', 'ospeli_longstay_wait_set', () => act('ospeli_longstay_wait_set', { code: d.code, waitType: ui.picks.wait }, `${d.label}: wait recorded.`), { test: 'save-wait', disabled: !ui.picks.wait || ui.picks.wait === d.waitType }),
          btn('Cancel', null, (e) => { toggle(`wait:${d.code}`); redraw(e); }, { cls: 'btn btn-ghost' })));
      } else row.append(btn(d.waitType ? 'Change the wait' : 'Record the wait', null, (e) => { toggle(`wait:${d.code}`); redraw(e); }, { cls: 'btn btn-ghost', test: 'wait-open' }));
    }
    if (mayRaise) {
      if (ui.open === `act:${d.code}`) li.append(actionForm(ctx, b, d, act));
      else row.append(btn('Add a follow-up action', null, (e) => { toggle(`act:${d.code}`); redraw(e); }, { cls: 'btn btn-ghost', test: 'action-open' }));
    }
    li.append(row);
    list.append(li);
  }
  out.push(b.delays.length ? list : h('p', { class: 'meta', 'data-test': 'delays' }, 'Nobody is past their planned date.'));
  if (!mayWait && !mayRaise) out.push(h('p', { class: 'card notice' }, `Read only for your role. ${roleNames('ospeli_longstay_wait_set')} record the wait.`));
  out.push(h('p', { class: 'meta' }, 'Follow-up actions are the hospital\'s shared actions: the owner is a role, never a person. "Done" is marked by a person.'));
  return out;
}

// ---------------------------------------------------------------- Ward board (manager)
function boardScreen(ctx, b, m, act) {
  const c = b.counts;
  const stat = (label, v, test) => h('div', { class: 'stat', 'data-test': test }, h('b', {}, String(v)), h('span', {}, label));
  const out = [h('div', { class: 'ls-stats' }, stat('open beds', c.open, 'open'), stat('occupied', c.occupied, 'occupied'), stat('on leave (held)', c.onLeave, 'on-leave'), stat('free', c.free, 'free'),
    stat('past planned date', b.delays.length, 'delayed'), stat('closed', c.closed, 'closed'))];
  out.push(h('ul', { class: 'ls-rows', 'data-test': 'units' }, b.units.map((u) => h('li', { class: 'card ls-row' }, h('b', {}, u.name), h('p', { class: 'meta' }, `${u.counts.occupied} of ${u.counts.open} open beds occupied · on leave ${u.counts.onLeave} · free ${u.counts.free}${u.counts.closed ? ` · closed ${u.counts.closed}` : ''}`)))));
  out.push(h('p', { class: 'meta' }, 'Right now. The measures below are over the last 30 days.'));
  const tile = (x, value, more) => h('li', { class: 'card ls-kpi', 'data-kpi': x.id }, h('p', { class: 'ls-kpi-name' }, x.name), h('p', { class: 'ls-kpi-value' }, value), more ? h('p', { class: 'meta' }, more) : null,
    h('details', { class: 'ls-more' }, h('summary', {}, 'How it is worked out'), h('p', {}, x.definition), h('p', {}, `Leaves out: ${x.leavesOut}`), h('p', {}, `Source: ${x.source}`), h('p', {}, x.targetText)));
  const k = Object.fromEntries(m.kpis.map((x) => [x.id, x]));
  const occ = k['ls-occupancy']; const dd = k['ls-delay-days']; const dn = k['ls-delayed-now'];
  const waits = Object.entries(dd.byWaitType || {}).sort((x, y) => y[1] - x[1]).map(([t, v]) => `${t === 'none' ? 'No wait recorded' : b.picks.waitTypes[t]}: ${v}`).join(' · ');
  out.push(h('section', { class: 'section' }, h('h2', {}, 'Measures, last 30 days'), h('ul', { class: 'ls-kpis', 'data-test': 'kpis' },
    tile(occ, pct(occ.value), `On leave (held): ${occ.leaveHours} bed-hours.`),
    tile(dd, dd.value == null ? 'None yet' : `${dd.value} days`, `${dd.patients} patients. ${waits}`),
    tile(dn, pct(dn.value), `${dn.numerator} of ${dn.denominator} patients now.`))));
  const g = b.guide;
  const guide = h('section', { class: 'section card', 'data-test': 'guide' }, h('h2', {}, `Guide: ${g.on ? 'on' : 'off'}`),
    h('p', { class: 'meta' }, 'Two fixed rules that suggest. A person decides. With the guide off everything else works the same.'));
  if (g.on) {
    if (!g.suggestions.length) guide.append(h('p', {}, 'Nothing to suggest now.'));
    for (const s of g.suggestions) guide.append(h('div', { class: 'ls-sugg', 'data-rule': s.rule }, h('p', {}, h('b', {}, s.words)), h('p', {}, s.codes.map((x) => `${x.label} (${daysWord(x.daysPast)})`).join(' · ')), h('p', { class: 'meta' }, `Basis: ${s.basis}`)));
  }
  guide.append(h('details', { class: 'ls-more' }, h('summary', {}, 'The rules and their basis'), ...g.rules.map((r) => h('p', {}, h('b', {}, r.words), ' ', r.basis))));
  if (can(ctx.role, 'ospeli_longstay_guide_set')) guide.append(btn(g.on ? 'Switch the guide off' : 'Switch the guide on', 'ospeli_longstay_guide_set', () => act('ospeli_longstay_guide_set', { on: !g.on }, `Guide ${g.on ? 'off' : 'on'}.`), { cls: 'btn btn-ghost', test: 'guide-switch' }));
  else guide.append(h('p', { class: 'meta' }, `${roleNames('ospeli_longstay_guide_set')} can switch the guide on or off.`));
  out.push(guide);
  out.push(h('p', { class: 'meta ls-note' }, b.note));
  for (const p of b.planned) out.push(h('p', { class: 'card notice ls-planned' }, p.note));
  return out;
}
