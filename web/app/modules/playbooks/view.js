// Playbooks (X2), slice 1: the one-page monthly report for a department. One screen for every role:
// pick a month and a department, read the four figures beside the month before, agree one action
// (who, what, by when) and print the page. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
//   #/playbooks                       this month, the department chosen on the device (or the busiest)
//   #/playbooks/<YYYY-MM>/<dept-id>   that month and department
// Counts and minutes only; never a person. The guide only suggests words; a person decides.
import { h, setKids, moduleStyle, redrawOnChange } from '../ui.js';
import { ROLES, roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';
import { validMonth, REPORT_KIND } from './logic.js';

const MISTAKE = 'Raised by mistake';
// A refusal in plain words: a message that names the command's own fields (input.title …) is
// never shown to a person.
const plainWords = (msg) => (/\binput\./.test(msg || '') ? 'Check what will be done, who does it (a role) and by when (a date).' : msg);
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const TITLE_MAX = 80;
// What a person typed or picked stays when the page is drawn again (after a save here or in another tab).
const draft = { title: '', ownerRole: '', dueDate: '' };
const pick = { month: null, departmentId: null };
let defsOpen = false;

export async function render(el, ctx) {
  await moduleStyle('playbooks');
  if (validMonth(ctx.rest?.[0])) pick.month = ctx.rest[0];
  if (/^dept-[a-z0-9-]+$/.test(ctx.rest?.[1] || '')) pick.departmentId = ctx.rest[1];
  const root = h('div', { class: 'mod-playbooks pb', 'data-role': ctx.role });
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Playbooks'), h('h1', {}, 'Monthly report')));
  const controls = h('div', { class: 'card pb-controls pb-noprint', 'data-test': 'report-controls' });
  const sheet = h('section', { class: 'card pb-sheet', 'data-test': 'report-sheet', 'aria-labelledby': 'pb-title' });
  const work = h('div', { class: 'pb-work pb-noprint' });
  const props = proposalsCard(ctx, { describe: describeProposal, match: (p) => p.command === 'ospeli_actions_create' && p.input?.source?.kind === REPORT_KIND });
  // The shell moves the page's children into <main>, so the module's class goes on its own wrapper.
  root.append(head, controls, sheet, work, props.el);
  el.append(root);

  let data = null; let actions = []; let busy = false; let askName = null;
  const mayAct = can(ctx.role, 'ospeli_actions_create');
  const mayGuide = can(ctx.role, 'ospeli_playbooks_guide_set');
  const mayDrop = can(ctx.role, 'ospeli_actions_status');
  const missing = () => [!draft.title.trim() ? 'what will be done' : null, !draft.ownerRole ? 'who does it' : null, !draft.dueDate ? 'by when' : null].filter(Boolean);

  const load = async () => {
    const input = {};
    if (pick.month) input.month = pick.month;
    if (pick.departmentId) input.departmentId = pick.departmentId;
    else if (ctx.department) input.departmentId = `dept-${ctx.department}`;
    try {
      data = await ctx.run('ospeli_playbooks_report', input);
    } catch (err) {
      // The device's department has no place of its own here (pharmacy, wards): the busiest is shown.
      if (input.departmentId && !pick.departmentId && err.code === 'not-found') { delete input.departmentId; data = await ctx.run('ospeli_playbooks_report', input); } else throw err;
    }
    pick.month = data.month; pick.departmentId = data.department.id;
    // The address keeps the pick, so a reload (or a link) opens the same report (lane C run 3).
    const here = `#/playbooks/${data.month}/${data.department.id}`;
    if (location.hash !== here && /^#\/playbooks(\/|$)/.test(location.hash)) history.replaceState(history.state, '', here);
    const list = await ctx.run('ospeli_actions_list', { sourceKind: REPORT_KIND, sourceId: data.reportId, placeId: data.department.id, status: 'all', limit: 20 });
    actions = list.actions;
    draw();
    await props.load();
  };

  // A second tap while saving, or just after (the form is empty again), does nothing: one tap, one
  // action, and the only word is "Action saved." (Critic, lane C run 3, blocker 2).
  const save = async (notAName = false, btn = null) => {
    if (busy || missing().length) return;
    busy = true;
    if (btn) btn.disabled = true;
    try {
      await ctx.run('ospeli_actions_create', { title: draft.title.trim(), ownerRole: draft.ownerRole, dueDate: draft.dueDate, source: { kind: REPORT_KIND, id: data.reportId },
        placeId: data.department.id, ...(notAName ? { notAName: true } : {}) });
      Object.assign(draft, { title: '', ownerRole: '', dueDate: '' }); askName = null;
      ctx.toast('Action saved.');
    } catch (err) {
      if (err.detail?.confirm === 'notAName') askName = err.detail.looksLike || '';
      else ctx.toast(err.code === 'conflict' ? err.message : `Not saved. ${plainWords(err.message)}`);
    } finally { try { await load(); } finally { busy = false; } }
  };
  // Take back an action saved by mistake: the shared action object drops it with the reason "Raised
  // by mistake". Nothing is erased; the log keeps both entries, and paper leaves it out.
  const takeBack = async (a, btn) => {
    if (busy) return;
    busy = true; btn.disabled = true;
    try {
      await ctx.run('ospeli_actions_status', { actionId: a.id, status: 'dropped', reason: MISTAKE, expectedState: a.status });
      ctx.toast('Taken back. It stays in the log as raised by mistake.');
    } catch (err) { ctx.toast(`Not taken back. ${plainWords(err.message)}`); } finally { try { await load(); } finally { busy = false; } }
  };
  const setGuide = async (on) => {
    try { await ctx.run('ospeli_playbooks_guide_set', { on }); ctx.toast(on ? 'The guide is on.' : 'The guide is off.'); } catch (err) { ctx.toast(err.message); }
    await load();
  };

  function draw() {
    root.dataset.month = data.month; root.dataset.department = data.department.id;
    drawControls(); drawSheet(); drawWork();
  }
  function drawControls() {
    const month = h('select', { id: 'pb-month', 'data-test': 'pick-month', onchange: (e) => { pick.month = e.target.value; load(); } },
      data.months.map((m) => h('option', { value: m.month, selected: m.month === data.month }, m.name)));
    const dept = h('select', { id: 'pb-dept', 'data-test': 'pick-department', onchange: (e) => { pick.departmentId = e.target.value; load(); } },
      data.departments.map((d) => h('option', { value: d.id, selected: d.id === data.department.id }, d.name)));
    setKids(controls,
      h('div', { class: 'pb-field' }, h('label', { for: 'pb-month' }, 'Month'), month),
      h('div', { class: 'pb-field' }, h('label', { for: 'pb-dept' }, 'Department'), dept),
      h('button', { type: 'button', class: 'btn', 'data-test': 'print', onclick: () => printSheet(sheet) }, 'Print this page'));
  }
  function drawSheet() {
    const p = data.period;
    const figs = data.figures.map((f) => {
      const wait = f.id === 'longest-wait' ? data.longestWait.now : null;
      const value = f.value == null ? (/^Not counted/.test(f.change) ? 'Not counted' : 'None recorded') : `${wait?.atLeast ? 'at least ' : ''}${f.value}`;
      return h('div', { class: 'pb-fig', 'data-test': `fig-${f.id}` },
        h('h3', {}, f.name),
        h('p', { class: 'pb-value' }, h('b', {}, value), f.value == null ? null : ` ${f.unit === 'minutes' ? 'min' : f.unit}`),
        wait ? h('p', { class: 'pb-where', 'data-test': 'where' }, `Where: ${wait.where}`) : null,
        h('p', { class: 'pb-change' }, `${f.change}${f.id === 'longest-wait' && data.longestWait.before ? ` (${data.longestWait.before.where})` : ''}`));
    });
    // An action taken back stays listed on the screen as dropped (the log keeps it) and is left off paper.
    const live = actions.filter((a) => a.status !== 'dropped');
    const actionRows = actions.length
      ? [h('ul', { class: 'pb-actions', 'data-test': 'actions' }, actions.map((a) => h('li', { 'data-test': 'action', class: a.status === 'dropped' ? 'pb-dropped' : null },
        h('b', {}, a.title), h('span', {}, ` · Who: ${a.ownerRoleName || a.ownerRole} · By: ${a.dueDate || 'no date'} · ${a.statusName}${a.overdue ? ' (overdue)' : ''}`)))),
      live.length ? null : h('p', { class: 'pb-none pb-print-only', 'data-test': 'no-live-action' }, 'No action agreed for this month.')]
      : [h('p', { class: 'pb-none', 'data-test': 'no-action' }, 'No action recorded for this month yet.')];
    const c = data.completeness.now;
    const rest = h('p', { class: 'pb-rest' }, `Rests on: ${c.patientsCalled} patients called with a wait, ${c.walks} process walk${c.walks === 1 ? '' : 's'}${c.walksLeftOut ? ` (${c.walksLeftOut} left out: clock set back)` : ''}, ${c.feedback} feedback item${c.feedback === 1 ? '' : 's'}.`);
    // Few records: said on the sheet itself and on paper, never only inside the closed section (panel B3).
    const care = data.care?.flag ? h('p', { class: 'pb-care', 'data-test': 'care' }, h('b', {}, data.care.text.split('. ')[0] + '.'), ` ${data.care.text.split('. ').slice(1).join('. ')} ${data.care.basis}`) : null;
    const defs = h('details', { class: 'pb-defs', 'data-test': 'definitions', open: defsOpen, ontoggle: (e) => { defsOpen = e.currentTarget.open; } },
      h('summary', {}, 'How each figure is worked out'),
      h('dl', {}, data.figures.flatMap((f) => [h('dt', {}, f.name), h('dd', {}, `${f.definition} Leaves out: ${f.leavesOut} Source: ${f.source}.`)])));
    setKids(sheet,
      h('h2', { id: 'pb-title' }, `${data.department.name}: ${p.label}`),
      h('p', { class: 'pb-meta' }, `Compared with ${p.previous.label}. Worked out from the site's own records.${data.synthetic ? ' Example data, not a real site.' : ''}`),
      care,
      h('div', { class: 'pb-figs' }, figs),
      rest,
      h('h3', { class: 'pb-h' }, 'Action agreed'),
      ...actionRows,
      defs,
      h('p', { class: 'pb-notfor', 'data-test': 'not-for' }, data.notFor));
  }
  function drawWork() {
    const kids = [];
    if (mayAct) {
      const m0 = missing();
      const btn = h('button', { type: 'button', class: 'btn pb-save', 'data-cmd': 'ospeli_actions_create', 'data-test': 'save-action', disabled: m0.length > 0 || busy || null,
        onclick: (e) => save(false, e.currentTarget) }, m0.length ? `Add ${m0.join(', ')}` : 'Save the action');
      const sync = () => { const m = missing(); btn.disabled = m.length > 0 || busy; btn.textContent = m.length ? `Add ${m.join(', ')}` : 'Save the action'; };
      const title = h('input', { id: 'pb-what', type: 'text', maxlength: String(TITLE_MAX), value: draft.title, autocomplete: 'off', 'data-test': 'action-what',
        oninput: (e) => { draft.title = e.target.value; askName = null; sync(); } });
      const owner = h('select', { id: 'pb-who', 'data-test': 'action-who', onchange: (e) => { draft.ownerRole = e.target.value; sync(); } },
        h('option', { value: '', selected: !draft.ownerRole }, 'Pick a role'), ROLES.map((r) => h('option', { value: r.id, selected: r.id === draft.ownerRole }, r.name)));
      const due = h('input', { id: 'pb-when', type: 'date', value: draft.dueDate, min: data.asOf.slice(0, 10), 'data-test': 'action-when', onchange: (e) => { draft.dueDate = e.target.value; sync(); }, oninput: (e) => { draft.dueDate = e.target.value; sync(); } });
      kids.push(h('div', { class: 'card pb-form', 'data-test': 'action-form' },
        h('h2', {}, 'Agree one action'),
        h('p', { class: 'pb-help' }, 'Say what will be done, never who by name: the owner is a role.'),
        h('div', { class: 'pb-field' }, h('label', { for: 'pb-what' }, 'What will be done'), title),
        h('div', { class: 'pb-field' }, h('label', { for: 'pb-who' }, 'Who does it (a role)'), owner),
        h('div', { class: 'pb-field' }, h('label', { for: 'pb-when' }, 'By when'), due),
        askName != null ? h('div', { class: 'notice pb-ask', role: 'alert', 'data-test': 'ask-name' },
          h('p', {}, `Is "${askName}" a person's name? An action says what is to be done, never who.`),
          h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_actions_create', onclick: (e) => save(true, e.currentTarget) }, 'It is not a name: save'),
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { askName = null; title.focus(); drawWork(); } }, 'Change the words')) : null,
        btn));
      // Saved by mistake (the wrong role, the wrong date): taken back here, in one tap.
      const open = actions.filter((a) => a.status === 'open' || a.status === 'in-progress');
      if (open.length && mayDrop) {
        kids.push(h('div', { class: 'card pb-back', 'data-test': 'take-back-card' },
          h('h2', {}, 'Saved by mistake?'),
          h('p', { class: 'pb-help' }, 'Take an action back and agree it again. It stays in the log as raised by mistake, and is left off the printed page.'),
          h('ul', { class: 'pb-back-list' }, open.map((a) => h('li', {},
            h('span', {}, `${a.title} · ${a.ownerRoleName || a.ownerRole} · By ${a.dueDate || 'no date'}`),
            h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_actions_status', 'data-test': 'take-back', 'aria-label': `Take back: ${a.title}`,
              onclick: (e) => takeBack(a, e.currentTarget) }, 'Take back'))))));
      }
    } else {
      kids.push(h('p', { class: 'card notice pb-who-can', 'data-test': 'who-can' }, `Only these roles record the report's action: ${roleNames('ospeli_actions_create')}.`));
    }
    // The guide: suggested words only; nothing is recorded until a person saves.
    const g = data.guide;
    const guide = h('div', { class: 'card pb-guide', 'data-test': 'guide' }, h('h2', {}, 'Guide'));
    if (!g.on) guide.append(h('p', {}, 'The guide is off. The report and the action work the same without it.'));
    else if (!g.suggestions.length) guide.append(h('p', {}, 'No suggestion for this month.'));
    else {
      for (const s of g.suggestions) {
        guide.append(h('div', { class: 'pb-sugg', 'data-test': 'suggestion' },
          h('p', {}, h('b', {}, 'Suggested words (you decide): '), s.text),
          h('p', { class: 'pb-why' }, `${s.why} ${s.basis}`),
          mayAct ? h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'use-words', onclick: () => { draft.title = s.text.slice(0, TITLE_MAX); askName = null; drawWork(); } }, 'Use these words') : null));
      }
    }
    if (mayGuide) guide.append(h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_playbooks_guide_set', 'data-test': 'guide-switch', onclick: () => setGuide(!g.on) }, g.on ? 'Turn the guide off' : 'Turn the guide on'));
    else guide.append(h('p', { class: 'pb-help' }, `Switched on or off by: ${roleNames('ospeli_playbooks_guide_set')}.`));
    kids.push(guide);
    setKids(work, ...kids);
  }

  await load();
  const off = redrawOnChange(ctx, () => load());
  return () => { off(); };
}

const describeProposal = (p) => `An action from the monthly report: "${p.input?.title || ''}", owned by ${roleById(p.input?.ownerRole)?.name || 'a role'}${p.input?.dueDate ? `, by ${p.input.dueDate}` : ''}.`;

// Print the report alone: a copy of the sheet goes at the top of the page for the print (the app's
// own print-alone rule, html.print-recovery), with the definitions open, and comes away after.
function printSheet(sheetEl) {
  // The page's own height (at least the screen's) is let go while printing, so a short report never
  // runs onto a blank second sheet on paper shorter than A4 (Letter).
  const done = () => { document.documentElement.classList.remove('print-recovery'); document.body.style.removeProperty('min-height'); document.querySelectorAll('.print-sheet-root').forEach((x) => x.remove()); };
  done();
  const copy = sheetEl.cloneNode(true);
  copy.querySelectorAll('details').forEach((d) => { d.open = true; });
  copy.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  copy.removeAttribute('aria-labelledby');
  const root = h('div', { class: 'print-sheet-root mod-playbooks pb-print' });
  root.append(copy);
  document.body.append(root);
  document.documentElement.classList.add('print-recovery');
  document.body.style.minHeight = '0';
  for (const ev of ['afterprint', 'hashchange', 'pagehide']) window.addEventListener(ev, done, { once: true });
  window.print();
}
