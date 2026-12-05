// Governance and accreditation: the screens. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
//   #/governance/mine        My documents (document owner; phone first): start a review, send it for approval
//   #/governance/approvals   Waiting for approval (quality manager, executive): approve
//   #/governance/register    The policy and procedure register by department (everyone)
//   #/governance/standards   Standards checklist (quality manager): status, evidence, actions from a gap, Undo
//   Planned parts sit on every screen under one closed "Coming later (n)".
// The status of a standard is the site's own self-assessment, set by a person. An accreditor judges
// compliance; Ospeli does not. The standards are an invented example set.
import { h, setKids, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';

const TITLES = { mine: 'My documents', approvals: 'Waiting for approval', register: 'Register by department', standards: 'Standards checklist' };
function screensFor(role) {
  if (role === 'document-owner') return ['mine', 'register', 'standards'];
  if (role === 'quality-manager') return ['standards', 'approvals', 'register'];
  if (can(role, 'ospeli_documents_approve')) return ['approvals', 'register', 'standards'];
  return ['register', 'standards'];
}
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
const STATUS_WORDS = { met: 'Met', partly: 'Partly met', 'not-met': 'Not met' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDay = (d) => (d ? `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : 'no date');
const addYears = (today, n) => { const d = `${Number(today.slice(0, 4)) + n}${today.slice(4)}`; return d.endsWith('-02-29') ? `${d.slice(0, 8)}28` : d; };
const addDays = (today, n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const SELF = 'Your own self-assessment. An accreditor judges compliance; Ospeli does not. These standards are an invented example set, not any accreditation body\'s text.';

// What a person opened, picked or typed stays when the page is drawn again.
const ui = { open: null, picks: {}, drafts: {}, dept: '', show: 'all' };

export async function render(el, ctx) {
  await moduleStyle('governance');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Governance and accreditation'), h('h1', {}, TITLES[screen])));
  const tabs = h('nav', { class: 'gov-tabs', 'aria-label': 'Governance' },
    screens.map((s) => h('a', { href: `#/governance/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s])));
  const body = h('div', { class: 'gov-body' });
  const props = proposalsCard(ctx, { describe: describeProposal, match: (p) => p.command.startsWith('ospeli_governance_') });
  const root = h('div', { class: 'mod-governance gov', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, props.el, body);
  el.append(root);
  let busy = false;
  let last = {};
  root.addEventListener('gov-redraw', () => draw(last));
  root.addEventListener('gov-reload', () => view.load());
  const view = { async load() {
    const reg = screen === 'mine' ? { show: 'mine' } : screen === 'approvals' ? { show: 'in-review' } : screen === 'register' ? { show: ui.show, ...(ui.dept ? { departmentId: ui.dept } : {}) } : {};
    const [m, r, s, all] = await Promise.all([
      ctx.run('ospeli_governance_measures', {}),
      ctx.run('ospeli_governance_register', reg),
      screen === 'standards' ? ctx.run('ospeli_governance_standards', {}) : null,
      screen === 'register' && (ui.dept || ui.show !== 'all') ? ctx.run('ospeli_governance_register', { format: 'short' }) : null,
    ]);
    draw({ m, r, s, depts: (all || r).departments.filter((g) => g.departmentId).map((g) => ({ id: g.departmentId, name: g.name })) });
    await props.load();
  } };
  // Several steps in a row (set the next review date, then send for approval): stops at the first refusal.
  async function act(steps, words) {
    if (busy) return null;
    busy = true;
    let res = null;
    try {
      for (const [cmd, input] of steps) res = await ctx.run(cmd, input);
      ui.open = steps[0][1].standardId ?? ui.open; ui.picks = {};
      ctx.toast(res?.status === 'proposed' ? 'Sent as a proposal: a person decides.' : words);
      return res;
    } catch (err) { ctx.toast(`Not saved. ${err.message}`); return null; } finally { busy = false; await view.load(); }
  }
  function draw(d) {
    last = d;
    if (d.m?.today) ui.today = d.m.today;
    const kids = [];
    if (offline()) kids.push(h('p', { class: 'card notice', role: 'status' }, 'No connection: changes wait until you are back in signal.'));
    if (d.m) kids.push(measuresStrip(d.m));
    if (screen === 'mine') kids.push(...mineScreen(ctx, d, act));
    if (screen === 'approvals') kids.push(...approvalsScreen(ctx, d, act));
    if (screen === 'register') kids.push(...registerScreen(ctx, d));
    if (screen === 'standards') kids.push(...standardsScreen(ctx, d, act));
    if (d.m) kids.push(comingLater(d.m));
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
    case 'ospeli_governance_evidence_link': return `Standard ${String(i.standardId || '').replace(/^std-0?(\d)0?(\d)$/, '$1.$2')}: ${i.linked ? 'link' : 'take away the link to'} document ${i.documentId}`;
    default: return null;
  }
}

const btn = (label, cmd, onclick, { cls = 'btn', test = null, disabled = false, extra = {} } = {}) => h('button', { class: cls, type: 'button', ...(cmd ? { 'data-cmd': cmd } : {}), ...(test ? { 'data-test': test } : {}), disabled: disabled || offline(), onclick, ...extra }, label);
const chip = (label, picked, onclick, test = null) => h('button', { class: `chip-btn${picked ? ' picked' : ''}`, type: 'button', 'aria-pressed': picked ? 'true' : 'false', ...(test ? { 'data-test': test } : {}), onclick }, label);
const redraw = (e) => e.currentTarget.dispatchEvent(new CustomEvent('gov-redraw', { bubbles: true }));
const pill = (d) => (d.pastReview ? h('span', { class: 'pill gov-past', 'data-test': 'past-review' }, 'Past review')
  : d.status === 'review' ? h('span', { class: 'pill gov-review' }, 'In review')
    : d.status === 'approved' ? h('span', { class: 'pill gov-ok' }, 'In date') : h('span', { class: 'pill' }, d.statusName));

function measuresStrip(m) {
  const k = (id) => m.measures.find((x) => x.id === id);
  const met = k('gov-standards-met');
  const stat = (id, value, line) => h('div', { class: 'stat card', 'data-kpi': id, title: k(id).definition }, h('b', {}, value), h('span', {}, k(id).name), h('span', { class: 'meta' }, line));
  return h('section', { class: 'gov-stats', 'aria-label': 'Measures' },
    stat('gov-documents-past-review', String(k('gov-documents-past-review').value), `of ${k('gov-documents-past-review').n} documents`),
    stat('gov-standards-met', met.value == null ? 'None yet' : `${Math.round(met.value * 100)}%`, `${met.met} of ${met.assessed} assessed; ${met.notAssessed} not assessed`),
    stat('gov-actions-overdue', String(k('gov-actions-overdue').value), `of ${k('gov-actions-overdue').open} open actions from gaps`));
}

// ---- My documents (document owner, phone first) ----
function mineScreen(ctx, { r }, act) {
  // One list for the owner, across departments: past review first, then the soonest review date.
  const docs = r.departments.flatMap((g) => g.documents.map((d) => ({ ...d, deptName: g.name })))
    .sort((a, b) => (b.pastReview - a.pastReview) || (a.reviewBy ?? '9999').localeCompare(b.reviewBy ?? '9999'));
  if (!docs.length) return [h('p', { class: 'card empty-state', 'data-test': 'mine-empty' }, 'No document in the register is owned by your role yet. Documents are added to the register with their owner role and review date.')];
  return [
    h('p', { class: 'meta gov-lead' }, 'Past review first. Start a review, pick the next review date, then send it for approval. A person in another role approves it.'),
    h('ul', { class: 'gov-rows', 'data-test': 'mine' }, docs.map((d) => h('li', { class: `card gov-row${d.pastReview ? ' gov-warn' : ''}`, 'data-doc': d.id },
      h('p', { class: 'gov-row-head' }, h('b', {}, d.title), pill(d)),
      h('p', { class: 'meta' }, `${d.deptName} · ${d.kindWord} · version ${d.version} · review by ${fmtDay(d.reviewBy)}`),
      mineActions(ctx, d, r.today, act)))),
  ];
}
function mineActions(ctx, d, today, act) {
  if (d.status === 'approved') {
    return can(ctx.role, 'ospeli_documents_version_draft') ? h('div', { class: 'gov-acts' }, btn('Start review', 'ospeli_documents_version_draft',
      () => act([['ospeli_documents_version_draft', { documentId: d.id, expectedVersion: d.version }]], `Review started: version ${d.version + 1} is a draft. The approved version stays in force.`), { test: 'start-review' })) : null;
  }
  if (d.status === 'review') return h('p', { class: 'gov-quiet', 'data-test': 'waiting' }, `Version ${d.version} is waiting for approval (${roleNames('ospeli_documents_approve')}).`);
  if (d.status !== 'draft' || !can(ctx.role, 'ospeli_documents_review_send')) return null;
  const key = `years-${d.id}`;
  const years = ui.picks[key];
  return h('div', { class: 'gov-form' },
    h('p', { class: 'gov-label', id: `lab-${d.id}` }, 'Next review by'),
    h('div', { class: 'gov-choices', role: 'group', 'aria-labelledby': `lab-${d.id}` }, [1, 2, 3].map((n) => chip(`${n} year${n > 1 ? 's' : ''}: ${fmtDay(addYears(today, n))}`, years === n, (e) => { ui.picks[key] = n; redraw(e); }, `years-${n}`))),
    btn(years ? 'Send for approval' : 'Pick the next review date first', 'ospeli_documents_review_send', () => act([
      ['ospeli_documents_review_date_set', { documentId: d.id, reviewBy: addYears(today, years) }],
      ['ospeli_documents_review_send', { documentId: d.id, version: d.version }],
    ], 'Sent for approval.'), { disabled: !years, test: 'send-review', cls: 'btn btn-send' }));
}

// ---- Waiting for approval ----
function approvalsScreen(ctx, { r }, act) {
  const docs = r.departments.flatMap((g) => g.documents.map((d) => ({ ...d, deptName: g.name })));
  const out = [h('p', { class: 'meta gov-lead' }, 'Approve a version so it is in force. The role that wrote a document never approves it.')];
  if (!can(ctx.role, 'ospeli_documents_approve')) out.push(h('p', { class: 'notice card', 'data-test': 'who-can' }, `Approving is for: ${roleNames('ospeli_documents_approve')}.`));
  if (!docs.length) out.push(h('p', { class: 'card empty-state', 'data-test': 'approvals-empty' }, 'Nothing is waiting for approval.'));
  else out.push(h('ul', { class: 'gov-rows', 'data-test': 'approvals' }, docs.map((d) => h('li', { class: 'card gov-row', 'data-doc': d.id },
    h('p', { class: 'gov-row-head' }, h('b', {}, d.title), pill(d)),
    h('p', { class: 'meta' }, `${d.deptName} · ${d.kindWord} · version ${d.version} · owner ${d.ownerRoleName} · next review by ${fmtDay(d.reviewBy)}`),
    can(ctx.role, 'ospeli_documents_approve') ? h('div', { class: 'gov-acts' }, btn('Approve', 'ospeli_documents_approve',
      () => act([['ospeli_documents_approve', { documentId: d.id, version: d.version }]], `Approved: version ${d.version} is in force.`), { test: 'approve' })) : null))));
  return out;
}

// ---- Register by department ----
function registerScreen(ctx, { r, depts }) {
  const sel = h('select', { id: 'gov-dept', class: 'gov-select', 'data-test': 'dept', onchange: (e) => { ui.dept = e.currentTarget.value; e.currentTarget.dispatchEvent(new CustomEvent('gov-reload', { bubbles: true })); } },
    h('option', { value: '' }, 'All departments'), (depts || []).map((x) => h('option', { value: x.id, selected: ui.dept === x.id }, x.name)));
  const shows = [['all', 'All'], ['past-review', 'Past review'], ['in-review', 'In review']];
  const out = [
    h('div', { class: 'gov-filters' },
      h('label', { for: 'gov-dept', class: 'gov-label' }, 'Department'), sel,
      h('div', { class: 'gov-choices', role: 'group', 'aria-label': 'Show' }, shows.map(([id, word]) => chip(word, ui.show === id, (e) => { ui.show = id; e.currentTarget.dispatchEvent(new CustomEvent('gov-reload', { bubbles: true })); }, `show-${id}`)))),
  ];
  if (!r.departments.length) out.push(h('p', { class: 'card empty-state', 'data-test': 'register-empty' }, 'No document matches. The register lists each policy and procedure with its owner role and review date once it is added.'));
  for (const g of r.departments) {
    out.push(h('section', { class: 'card gov-dept', 'data-dept': g.departmentId || 'site' },
      h('h2', {}, g.name),
      h('p', { class: 'gov-counts' }, `${g.counts.documents} documents · ${g.counts.pastReview} past review · ${g.counts.inReview} in review`),
      h('ul', { class: 'gov-list' }, g.documents.map((d) => h('li', { class: 'gov-item', 'data-doc': d.id },
        h('p', { class: 'gov-row-head' }, h('b', {}, d.title), pill(d)),
        h('p', { class: 'meta' }, `${d.kindWord} · owner ${d.ownerRoleName || 'not set'} · review by ${fmtDay(d.reviewBy)} · version ${d.inForceVersion ?? d.version}${d.status === 'review' ? ` (version ${d.version} in review)` : ''}`))))));
  }
  return out;
}

// ---- Standards checklist ----
function standardsScreen(ctx, { s, r, m }, act) {
  const mayAssess = can(ctx.role, 'ospeli_governance_assess');
  const mayLink = can(ctx.role, 'ospeli_governance_evidence_link');
  const mayRaise = can(ctx.role, 'ospeli_actions_create');
  const docs = r.departments.flatMap((g) => g.documents);
  const out = [h('p', { class: 'gov-self', 'data-test': 'self-assessment' }, SELF)];
  if (!mayAssess) out.push(h('p', { class: 'meta', 'data-test': 'who-can' }, `The status of a standard is set by: ${roleNames('ospeli_governance_assess')}.`));
  out.push(guideCard(ctx, m, s, docs, act));
  for (const ch of s.chapters) {
    const mine = s.standards.filter((x) => x.chapter === ch.id);
    out.push(h('section', { class: 'gov-chapter', 'data-chapter': ch.id },
      h('h2', {}, ch.word),
      h('p', { class: 'gov-counts' }, `Met ${ch.met} · Partly met ${ch.partly} · Not met ${ch.notMet} · Not assessed ${ch.notAssessed} · No evidence ${ch.gaps}`),
      h('ul', { class: 'gov-rows' }, mine.map((x) => standardCard(ctx, x, docs, { mayAssess, mayLink, mayRaise }, act)))));
  }
  return out;
}
function standardCard(ctx, x, docs, rights, act) {
  const open = ui.open === x.id;
  const statusCls = x.status === 'met' ? 'gov-ok' : x.status === 'partly' ? 'gov-review' : x.status === 'not-met' ? 'gov-past' : '';
  const card = h('li', { class: `card gov-row gov-std${x.gap ? ' gov-warn' : ''}`, 'data-std': x.id },
    h('p', { class: 'gov-row-head' }, h('b', {}, x.title)),
    h('p', { class: 'gov-std-line' }, h('span', { class: `pill ${statusCls}`, 'data-test': 'status' }, x.statusWord),
      h('span', { class: 'meta' }, `${x.evidenceCount} document${x.evidenceCount === 1 ? '' : 's'} linked · ${x.openActions} open action${x.openActions === 1 ? '' : 's'}`),
      x.gap ? h('span', { class: 'pill gov-past', 'data-test': 'gap' }, 'Gap: no evidence') : null),
    btn(open ? 'Close' : 'Open', null, (e) => { ui.open = open ? null : x.id; redraw(e); }, { cls: 'btn btn-ghost', test: 'open', extra: { 'aria-expanded': open ? 'true' : 'false', 'aria-label': `${open ? 'Close' : 'Open'} standard ${x.code}` } }));
  if (open) card.append(standardDetail(ctx, x, docs, rights, act));
  return card;
}
const UNDO_WHAT = (u) => (u.type === 'governance.assessed' ? `marked ${STATUS_WORDS[u.status]?.toLowerCase() || 'a status'}` : u.type === 'governance.evidence-linked' ? 'linked a document' : 'took a link away');
function standardDetail(ctx, x, docs, { mayAssess, mayLink, mayRaise }, act) {
  const box = h('div', { class: 'gov-detail' });
  box.append(h('p', { class: 'gov-label' }, `Status now: ${x.statusWord}${x.statusAt ? ` (set ${fmtDay(x.statusAt.slice(0, 10))} by ${roleById(x.statusByRole)?.name || 'a role'})` : ''}`));
  if (mayAssess) {
    box.append(h('div', { class: 'gov-choices', role: 'group', 'aria-label': 'Set the status' }, Object.entries(STATUS_WORDS).map(([id, word]) => btn(word, 'ospeli_governance_assess',
      () => act([['ospeli_governance_assess', { standardId: x.id, status: id, expectedStatus: x.status }]], `Saved: ${word.toLowerCase()}. Undo is here for a few minutes.`),
      { cls: `btn btn-ghost gov-status${x.status === id ? ' picked' : ''}`, test: `assess-${id}`, extra: { 'aria-pressed': x.status === id ? 'true' : 'false' } }))));
  }
  if (x.undo) box.append(btn(`Undo: ${UNDO_WHAT(x.undo)}`, 'ospeli_governance_undo', () => act([['ospeli_governance_undo', { seq: x.undo.seq }]], 'Undone. The step and the undo both stay in the record.'), { cls: 'btn btn-ghost gov-undo', test: 'undo' }));
  // Evidence
  box.append(h('h3', {}, 'Evidence'));
  if (!x.evidence.length) box.append(h('p', { class: 'meta' }, 'No document linked yet.'));
  else box.append(h('ul', { class: 'gov-list' }, x.evidence.map((ev) => h('li', { class: 'gov-item', 'data-evidence': ev.documentId },
    h('p', {}, ev.title || ev.documentId, ' ', ev.pastReview ? h('span', { class: 'pill gov-past' }, 'Past review') : null),
    mayLink ? btn('Take link away', 'ospeli_governance_evidence_link', () => act([['ospeli_governance_evidence_link', { standardId: x.id, documentId: ev.documentId, linked: false }]], 'Link taken away.'), { cls: 'btn btn-ghost', test: 'unlink' }) : null))));
  if (mayLink) {
    const key = `doc-${x.id}`;
    const choices = docs.filter((d) => !x.evidence.some((e) => e.documentId === d.id));
    const sel = h('select', { id: `link-${x.id}`, class: 'gov-select', 'data-test': 'link-doc', onchange: (e) => { ui.picks[key] = e.currentTarget.value; redraw(e); } },
      h('option', { value: '' }, 'Pick a document'), choices.map((d) => h('option', { value: d.id, selected: ui.picks[key] === d.id }, d.title)));
    box.append(h('div', { class: 'gov-form' }, h('label', { for: `link-${x.id}`, class: 'gov-label' }, 'Link a document as evidence'), sel,
      btn(ui.picks[key] ? 'Link this document' : 'Pick a document first', 'ospeli_governance_evidence_link', () => act([['ospeli_governance_evidence_link', { standardId: x.id, documentId: ui.picks[key], linked: true }]], 'Linked.'), { disabled: !ui.picks[key], test: 'link' })));
  }
  // Actions from this gap (the shared action object)
  box.append(h('h3', {}, 'Actions'));
  if (!x.actions.length) box.append(h('p', { class: 'meta' }, 'No action raised from this standard.'));
  else box.append(h('ul', { class: 'gov-list', 'data-test': 'actions' }, x.actions.map((a) => h('li', { class: 'gov-item', 'data-action': a.id },
    h('p', {}, h('b', {}, a.title), ' ', a.overdue ? h('span', { class: 'pill gov-past' }, 'Overdue') : null),
    h('p', { class: 'meta' }, `${a.statusName} · owner ${a.ownerRoleName || 'not set'} · due ${fmtDay(a.dueDate)}`)))));
  if (mayRaise) box.append(actionForm(ctx, x, act));
  return box;
}
const OWNERS = ['document-owner', 'quality-manager', 'ops-manager'];
const DUE = [[14, 'In 2 weeks'], [30, 'In 1 month'], [90, 'In 3 months']];
function actionForm(ctx, x, act) {
  const dr = (ui.drafts[x.id] ??= { title: '', owner: null, due: null });
  const ready = dr.title.trim().length >= 3 && dr.owner && dr.due;
  const missing = dr.title.trim().length < 3 ? 'Say what is to be done first' : !dr.owner ? 'Pick who does it first' : !dr.due ? 'Pick when it is due first' : null;
  const input = h('input', { id: `act-${x.id}`, class: 'gov-input', type: 'text', maxlength: '80', value: dr.title, autocomplete: 'off', 'data-test': 'action-title',
    oninput: (e) => { dr.title = e.currentTarget.value; const b = e.currentTarget.closest('.gov-form').querySelector('[data-test="raise"]'); const ok = dr.title.trim().length >= 3 && dr.owner && dr.due; b.disabled = !ok || offline(); b.textContent = ok ? 'Raise action' : (dr.title.trim().length < 3 ? 'Say what is to be done first' : !dr.owner ? 'Pick who does it first' : 'Pick when it is due first'); } });
  return h('div', { class: 'gov-form', 'data-test': 'action-form' },
    h('h3', {}, 'Raise an action from this gap'),
    h('label', { for: `act-${x.id}`, class: 'gov-label' }, 'What is to be done (never who)'), input,
    h('p', { class: 'gov-label', id: `own-${x.id}` }, 'Who does it (a role)'),
    h('div', { class: 'gov-choices', role: 'group', 'aria-labelledby': `own-${x.id}` }, OWNERS.map((r) => chip(roleById(r)?.name || r, dr.owner === r, (e) => { dr.owner = r; redraw(e); }, `owner-${r}`))),
    h('p', { class: 'gov-label', id: `due-${x.id}` }, 'Due'),
    h('div', { class: 'gov-choices', role: 'group', 'aria-labelledby': `due-${x.id}` }, DUE.map(([n, w]) => chip(w, dr.due === n, (e) => { dr.due = n; redraw(e); }, `due-${n}`))),
    btn(ready ? 'Raise action' : missing, 'ospeli_actions_create', async () => {
      const today = ui.today || new Date().toISOString().slice(0, 10);
      const res = await act([['ospeli_actions_create', { title: dr.title.trim(), ownerRole: dr.owner, source: { kind: 'audit', id: x.id }, dueDate: addDays(today, dr.due) }]], 'Action raised.');
      if (res) delete ui.drafts[x.id];
    }, { disabled: !ready, test: 'raise' }));
}
function guideCard(ctx, m, s, docs, act) {
  const on = m.guide.on;
  const word = (sg) => (sg.standardId ? `Standard ${s.standards.find((x) => x.id === sg.standardId)?.code || ''}` : docs.find((d) => d.id === sg.documentId)?.title || 'A document');
  const counts = m.guide.counts || {};
  return h('section', { class: 'card gov-guide', 'data-test': 'guide' },
    h('h2', {}, 'Guide'),
    on ? (m.guide.suggestions.length ? h('ul', { class: 'gov-list' }, m.guide.suggestions.map((sg) => h('li', { class: 'gov-sugg', 'data-rule': sg.rule }, h('b', {}, `${word(sg)}: `), sg.words, h('span', { class: 'meta' }, ` Basis: ${sg.basis}.`)))) : h('p', { class: 'meta' }, 'Nothing to suggest.'))
      : h('p', { class: 'meta', 'data-test': 'guide-off' }, 'The guide is off. Everything else works the same.'),
    on && Object.values(counts).some((n) => n > 5) ? h('p', { class: 'meta' }, `Showing up to 5 of each: ${counts['gap-no-evidence'] || 0} standards with no evidence in all.`) : null,
    h('p', { class: 'meta' }, 'Fixed rules that suggest; a person decides.'),
    can(ctx.role, 'ospeli_governance_guide_set') ? btn(on ? 'Switch the guide off' : 'Switch the guide on', 'ospeli_governance_guide_set', () => act([['ospeli_governance_guide_set', { on: !on }]], on ? 'Guide off.' : 'Guide on.'), { cls: 'btn btn-ghost', test: 'guide-switch' }) : null);
}
// Everything planned, not built yet, in one closed box at the foot of each screen.
function comingLater(m) {
  const items = [...(m.planned || []), { id: 'send-back', name: 'Send back for changes', note: 'Coming with the next update of the shared document register: the approver sends a version back with a picked reason.' }];
  return h('details', { class: 'card gov-later', 'data-test': 'page-coming-later' },
    h('summary', {}, `Coming later (${items.length})`),
    h('p', { class: 'meta' }, 'Planned, not built yet.'),
    h('ul', { class: 'gov-list' }, items.map((p) => h('li', { class: 'gov-item', 'data-planned': p.id }, h('b', {}, p.name), h('p', { class: 'meta' }, p.note)))));
}
