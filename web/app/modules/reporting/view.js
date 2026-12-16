// Performance reporting: the screen. Every read and write goes through ctx.run, the same commands an
// agent would use, so the page works the same on a site's own server.
//   #/reporting   one page: pick a period; the flow report for the site (print, CSV, draft, checked);
//                 every measure with its definition beside the period before; the guide's flags;
//                 other modules' measures listed with their definitions (read on their own pages).
// Measures flows and services, never people. The CSV is made on this device; nothing is sent.
import { h, setKids, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/command-registry.js';
import { MODULE_PACKS } from '../../core/modules.js';
import { proposalsCard } from '../proposals.js';
import { PERIODS, partsWords, MIN_CASES, siteTimeWords } from './logic.js';

const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(' or ');
const SITE = 'site-main';
// Other modules' pages, for the measures read there (names as in the app's menu, modules/registry.js,
// which a module may not import). A module not listed yet is still named in words, never by a raw
// id (#262).
const PAGE_NAMES = { feedback: 'Patient feedback', support: 'Cleaning and transport', stores: 'Stores and supplies', facilities: 'Facilities and utilities',
  transfers: 'Transfers and vehicles', clinics: 'Outpatient clinics', diagnostics: 'Diagnostics', pharmacy: 'Pharmacy operations',
  maternity: 'Maternity and children\'s flow', 'critical-care': 'Critical care capacity', community: 'Community care',
  'public-health': 'Public health operations', ed: 'Emergency department board' };
const pageName = (id) => PAGE_NAMES[id] || String(id).replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const STATUS_WORDS = { 'not-started': 'Not started', drafted: 'Draft, waiting to be checked', checked: 'Checked' };
let chosen = 'last-week'; // kept while the page redraws
let noteDraft = '';
let reasonDraft = '';
// Times read in site time, never the device's clock (the periods are site time too).
const when = (rep, at) => siteTimeWords(at, rep.utcOffsetMinutes ?? 0);
// A refusal reads as a sentence: "note looks like..." becomes "Note looks like...".
const sentence = (s) => String(s || '').replace(/^\s*([a-z])/, (_, c) => c.toUpperCase());
const scopeTitle = (rep) => `Flow report: ${rep.site.countedFor || rep.site.name}`;

export async function render(el, ctx) {
  await moduleStyle('reporting');
  const root = h('div', { class: 'mod-reporting rp', 'data-role': ctx.role });
  el.append(root);
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Performance reporting'), h('h1', {}, 'Measures and flow report')));
  const picker = h('div', { class: 'rp-periods', role: 'group', 'aria-label': 'Period' });
  const body = h('div', { class: 'rp-body' });
  const proposals = proposalsCard(ctx, { describe: (p) => (p.command === 'ospeli_reporting_report_draft' ? `Mark the flow report for ${PERIODS[p.input.period]?.toLowerCase() || 'a period'} as a draft ready for checking` : null),
    match: (p) => p.command.startsWith('ospeli_reporting_') });
  root.append(head, picker, proposals.el || proposals, body);
  let busy = false;
  let msg = '';

  async function act(cmd, input, done) {
    if (busy) return;
    busy = true;
    try { await ctx.run(cmd, input); msg = ''; if (done) ctx.toast(done); if (cmd === 'ospeli_reporting_report_check') noteDraft = ''; if (cmd === 'ospeli_reporting_report_undo') reasonDraft = ''; } catch (err) { msg = `Not saved. ${sentence(err.message)}`; } finally { busy = false; await load(); }
  }

  async function load() {
    let rep;
    try { rep = await ctx.run('ospeli_reporting_report_get', { siteId: SITE, period: chosen }); } catch (err) {
      setKids(body, h('p', { class: 'notice', role: 'alert' }, `Could not read the report. ${err.message}`)); return;
    }
    if (proposals.load) await proposals.load();
    setKids(picker, Object.entries(PERIODS).map(([k, word]) => h('button', { type: 'button', class: 'btn rp-period', 'aria-pressed': String(k === chosen), 'data-period': k,
      onclick: () => { if (chosen !== k) { chosen = k; load(); } } }, word)));
    setKids(body, reportCard(rep), guideCard(rep), measuresSection(rep), othersSection(), h('p', { class: 'meta rp-notfor' }, rep.notFor));
  }

  function reportCard(rep) {
    const mayCheck = can(ctx.role, 'ospeli_reporting_report_check');
    const status = h('p', { class: `rp-status is-${rep.status}`, 'data-test': 'report-status' },
      h('b', {}, STATUS_WORDS[rep.status]),
      rep.checked ? ` by ${rep.checked.byRoleName}, ${when(rep, rep.checked.at)}.` : rep.drafted ? ` (drafted by ${rep.drafted.byRoleName}, ${when(rep, rep.drafted.at)}).` : '');
    const changed = rep.changedSinceCheck.length
      ? h('p', { class: 'notice rp-changed', role: 'note', 'data-test': 'changed-since' }, `Changed since it was checked: ${rep.changedSinceCheck.map((id) => rep.measures.find((m) => m.id === id)?.name || id).join(', ')}. Check it again.`) : null;
    const note = rep.checked?.note ? h('p', { class: 'meta' }, `Note: ${rep.checked.note}`) : null;
    const actions = h('div', { class: 'actions rp-actions' },
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'print', onclick: () => printReport(rep) }, 'Print'),
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'csv', onclick: () => saveCsv(rep) }, 'Export CSV'));
    // A step made by mistake is taken back by a person: a new step in the log, never a deletion.
    // An optional reason, checked like the note (never a name), kept with the step in the history.
    let undoBox = null;
    if (can(ctx.role, 'ospeli_reporting_report_undo') && rep.mayUndo) {
      const reason = h('input', { type: 'text', id: 'rp-undo-reason', maxlength: '200', value: reasonDraft, oninput: (e) => { reasonDraft = e.target.value; }, autocomplete: 'off' });
      undoBox = h('div', { class: 'rp-undo' },
        h('label', { for: 'rp-undo-reason' }, `Reason for taking back the ${rep.mayUndo === 'checked' ? 'check' : 'draft'} (optional). Never a name.`), reason,
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_reporting_report_undo', 'data-test': 'undo',
          onclick: () => act('ospeli_reporting_report_undo', { siteId: SITE, period: chosen, ...(reasonDraft.trim() ? { reason: reasonDraft.trim() } : {}) }, rep.mayUndo === 'checked' ? 'Check taken back. It stays in the history.' : 'Draft taken back. It stays in the history.') },
        rep.mayUndo === 'checked' ? 'Take back the check' : 'Take back the draft'));
    }
    if (mayCheck && rep.status === 'not-started') actions.append(h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_reporting_report_draft', onclick: () => act('ospeli_reporting_report_draft', { siteId: SITE, period: chosen }, 'Marked as a draft.') }, 'Mark as draft'));
    let checkBox = null;
    if (mayCheck && rep.mayCheck && (rep.status !== 'checked' || rep.changedSinceCheck.length)) {
      const input = h('input', { type: 'text', id: 'rp-note', maxlength: '200', value: noteDraft, oninput: (e) => { noteDraft = e.target.value; }, autocomplete: 'off' });
      checkBox = h('div', { class: 'rp-check' },
        h('label', { for: 'rp-note' }, 'Note (optional): what you checked. Never a name.'), input,
        h('button', { type: 'button', class: 'btn', 'data-cmd': 'ospeli_reporting_report_check', onclick: () => act('ospeli_reporting_report_check', { siteId: SITE, period: chosen, ...(noteDraft.trim() ? { note: noteDraft.trim() } : {}) }, 'Marked checked.') }, 'Mark checked'),
        h('p', { class: 'meta' }, rep.signNote));
    } else if (mayCheck && !rep.mayCheck) {
      checkBox = h('p', { class: 'meta', 'data-test': 'check-later' }, `${PERIODS[chosen]} has not ended, so it can be marked checked once it has. Pick Last week to check a whole week.`);
    } else if (!mayCheck) {
      checkBox = h('p', { class: 'meta', 'data-test': 'who-checks' }, `${roleNames('ospeli_reporting_report_check')} can mark this report checked. Agents cannot.`);
    }
    return h('section', { class: 'card rp-report', 'data-test': 'flow-report', 'aria-labelledby': 'rp-report-h' },
      h('h2', { id: 'rp-report-h' }, scopeTitle(rep)),
      h('p', { class: 'rp-period-line' }, rep.period.label, h('span', { class: 'meta' }, ` · compared with ${rep.period.before.label}`)),
      glance(rep),
      h('p', { class: 'meta' }, rep.scope),
      rep.synthetic ? h('p', { class: 'meta' }, 'Synthetic example data: Example General Hospital is fictional.') : null,
      status, changed, note, historyOf(rep), msg ? h('p', { class: 'notice rp-msg', role: 'alert' }, msg) : null, actions, undoBox, checkBox);
  }

  // The report's figures at a glance, first on the card: each measure, its value and the period
  // before. A tap on a name goes to its card with the definition.
  function glance(rep) {
    const few = new Set(rep.tooFew.map((x) => x.kpiId));
    return h('ul', { class: 'rp-glance', 'data-test': 'glance', 'aria-label': 'Figures for the period' }, rep.measures.map((m) => h('li', { 'data-kpi': m.id },
      h('a', { href: `#rp-k-${m.id}`, class: 'rp-glance-name', onclick: (e) => { e.preventDefault(); document.getElementById(`rp-k-${m.id}`)?.scrollIntoView({ block: 'start' }); } }, m.name),
      h('span', { class: 'rp-glance-fig' }, h('b', { 'data-test': 'glance-value' }, m.display), h('span', { class: 'meta' }, ` was ${m.before.display}${few.has(m.id) ? ' · too few cases' : ''}`)))));
  }

  // Every step on the report, a taken-back one too: undo adds a step, it never removes one.
  function historyOf(rep) {
    if (!rep.history.some((x) => x.step === 'undone')) return null;
    const words = { drafted: 'Marked as draft', checked: 'Marked checked', undone: 'Took back' };
    return h('details', { class: 'rp-history', 'data-test': 'history' }, h('summary', {}, `History: ${rep.history.length} steps`),
      h('ol', {}, rep.history.map((x) => h('li', {},
        `${words[x.step]}${x.step === 'undone' ? ` the ${x.tookBack === 'checked' ? 'check' : 'draft'}` : ''} by ${x.byRoleName}, ${when(rep, x.at)}${x.takenBack ? ' (taken back)' : ''}${x.reason ? `. Reason: ${x.reason}` : ''}.`))));
  }

  function guideCard(rep) {
    const mayGuide = can(ctx.role, 'ospeli_reporting_guide_set');
    const rule = rep.guide.rules[0];
    return h('section', { class: 'card rp-guide', 'data-test': 'guide', 'aria-labelledby': 'rp-guide-h' },
      h('h2', { id: 'rp-guide-h' }, `Guide: ${rep.guide.on ? 'on' : 'off'}`),
      rep.guide.on ? (rep.guide.suggestions.length
        ? h('ul', { class: 'rp-flags' }, rep.guide.suggestions.map((s) => h('li', { 'data-test': 'too-few', 'data-kpi': s.kpiId }, s.text)))
        : h('p', {}, `No measure has fewer than ${MIN_CASES} cases in this period.`)) : h('p', {}, 'The guide is off: no flags are shown. Everything else works the same.'),
      h('p', { class: 'meta' }, `${rule.name}. ${rule.basis}`),
      mayGuide ? h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_reporting_guide_set', onclick: () => act('ospeli_reporting_guide_set', { on: !rep.guide.on }, `Guide ${rep.guide.on ? 'off' : 'on'}.`) }, rep.guide.on ? 'Turn the guide off' : 'Turn the guide on')
        : h('p', { class: 'meta' }, `${roleNames('ospeli_reporting_guide_set')} can switch the guide.`));
  }

  function measuresSection(rep) {
    const flagged = new Set(rep.tooFew.map((x) => x.kpiId));
    const groups = [...new Set(rep.measures.map((m) => m.moduleName))];
    return h('section', { class: 'rp-measures', 'aria-labelledby': 'rp-m-h' },
      h('h2', { id: 'rp-m-h' }, 'Measures'),
      groups.map((g) => h('div', { class: 'rp-group' }, h('h3', {}, g), rep.measures.filter((m) => m.moduleName === g).map((m) => measureCard(m, flagged.has(m.id))))));
  }
  function measureCard(m, tooFew) {
    const row = (label, text) => h('div', { class: 'rp-def' }, h('dt', {}, label), h('dd', {}, text));
    const parts = partsWords(m);
    const before = partsWords({ ...m, ...m.before });
    return h('article', { class: `card rp-measure${tooFew ? ' is-few' : ''}`, id: `rp-k-${m.id}`, 'data-kpi': m.id, 'data-test': 'measure' },
      h('h4', {}, m.name, m.diagnostic ? h('span', { class: 'meta' }, ' (diagnostic, no target)') : null),
      h('p', { class: 'rp-value' }, h('b', { 'data-test': 'value' }, m.display), parts ? h('span', { class: 'meta' }, ` ${parts}`) : null),
      h('p', { class: 'rp-before', 'data-test': 'before' }, `Period before: ${m.before.display}${before ? ` (${before})` : ''}`),
      tooFew ? h('p', { class: 'rp-few', role: 'note' }, 'Too few cases to read a change.') : null,
      h('details', { class: 'rp-defs' }, h('summary', {}, 'Definition and how it was counted'),
        m.alongside ? alongside(m.alongside) : null,
        h('dl', {}, row('Counts', m.counts), row('Out of', m.outOf), row('Leaves out', m.leavesOut), row('Source', m.source), row('Target', m.targetText), row('How this was counted', m.howCounted))));
  }
  // The emergency department board's own figure beside the bed board's decision to admit (#262),
  // inside the definition (a tap away, so the page stays short): two records, two end points; which
  // record owns emergency department measures is not decided here.
  function alongside(a) {
    const n = a.denominator ? ` from ${a.denominator} admitted patient${a.denominator === 1 ? '' : 's'} who left` : '';
    return h('div', { class: 'rp-alongside', 'data-test': 'alongside' },
      h('p', {}, 'This figure counts the bed board\'s emergency department stays, up to arriving in a ward bed.'),
      h('p', {}, h('b', {}, `${a.name}: ${a.display}`), h('span', { class: 'meta' }, `${n}${a.value != null && a.over ? `, ${a.over} ${a.overWords}` : ''}; period before ${a.before.display}.`)),
      a.value == null && !a.before.denominator ? h('p', { class: 'meta' }, 'No emergency department board attendances in the log for this period.') : null,
      h('p', { class: 'meta' }, a.why));
  }
  function othersSection() {
    const packs = MODULE_PACKS.filter((p) => p.id !== 'reporting' && (p.KPIS || []).length);
    return h('section', { class: 'rp-others', 'aria-labelledby': 'rp-o-h', 'data-test': 'other-measures' },
      h('h2', { id: 'rp-o-h' }, 'Measures read on their own pages'),
      h('p', { class: 'meta' }, 'Not counted on this report yet: each is counted on its module\'s page for that page\'s own period. Counting them here for the period you pick needs the shared measure list (planned, not built).'),
      packs.map((p) => h('details', { class: 'rp-other' }, h('summary', {}, `${pageName(p.id)}: ${p.KPIS.length} measure${p.KPIS.length === 1 ? '' : 's'}`),
        h('p', {}, h('a', { href: `#/${p.id}` }, `Open ${pageName(p.id)}`)),
        p.KPIS.map((k) => h('div', { class: 'rp-other-k' }, h('h4', {}, k.name),
          h('dl', {}, ...[['Counts', k.counts], ['Out of', k.outOf], ['Leaves out', k.leavesOut], ['Source', k.source]].filter(([, v]) => v).map(([l, v]) => h('div', { class: 'rp-def' }, h('dt', {}, l), h('dd', {}, v)))))))));
  }

  await load();
  return redrawOnChange(ctx, () => load());
}

// The CSV is made here and saved on the device. Nothing is sent.
function saveCsv(rep) {
  const blob = new Blob([rep.csv], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${rep.reportId}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// A one-page print of the report alone, in a frame of its own (the app's menus do not print).
function printReport(rep) {
  const frame = h('iframe', { title: 'Print view', class: 'rp-print-frame', 'aria-hidden': 'true', tabindex: '-1' });
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.append(frame);
  const doc = frame.contentDocument;
  const style = doc.createElement('style');
  style.textContent = '@page{size:A4 portrait;margin:12mm}body{font-family:Nunito,system-ui,sans-serif;color:#0B2F4E;font-size:9.5pt}h1{font-size:14pt;margin:0 0 4pt}p{margin:2pt 0}table{width:100%;border-collapse:collapse}th,td{border:1px solid #888;padding:2pt 4pt;text-align:left;vertical-align:top}th{background:#F6F1E7}';
  doc.head.append(style);
  const td = (t) => { const c = doc.createElement('td'); c.textContent = t; return c; };
  const th = (t) => { const c = doc.createElement('th'); c.textContent = t; return c; };
  const p = (t) => { const x = doc.createElement('p'); x.textContent = t; return x; };
  const h1 = doc.createElement('h1'); h1.textContent = scopeTitle(rep);
  const table = doc.createElement('table');
  const hr = doc.createElement('tr'); hr.append(th('Measure'), th('Value'), th('Period before'), th('Counts / out of'), th('Leaves out'), th('Source'));
  table.append(hr);
  const few = new Set(rep.tooFew.map((x) => x.kpiId));
  for (const m of rep.measures) {
    const tr = doc.createElement('tr');
    tr.append(td(`${m.moduleName}: ${m.name}`), td(`${m.display}${partsWords(m) ? ` (${partsWords(m)})` : ''}${few.has(m.id) ? ' · too few cases' : ''}`), td(m.before.display), td(`${m.counts} / ${m.outOf}`), td(m.leavesOut), td(m.source));
    table.append(tr);
  }
  doc.body.append(h1, p(`${rep.period.label}; compared with ${rep.period.before.label}.`), p(rep.scope),
    p(rep.checked ? `Checked by ${rep.checked.byRoleName}, ${when(rep, rep.checked.at)}.` : `Status: ${STATUS_WORDS[rep.status]}.`),
    rep.synthetic ? p('Synthetic example data: Example General Hospital is fictional.') : p(''), table,
    p('How this was counted: each value is its module\'s own calculation on the event log on this device (the same as its KPI tile). Targets are example settings, not standards.'), p(rep.notFor));
  frame.contentWindow.focus();
  frame.contentWindow.print();
  setTimeout(() => frame.remove(), 1000);
}
