// The one-page monthly report (pilot pack P19, ospeli/ospeli#356): Outpatient clinics → Monthly
// report, for the outpatient manager and the managers above. Five parts for one calendar month and
// one site or both sites, in this order: the longest wait and where it is (with the median wait to
// be seen beside it), before and after a change, patients seen, left before being seen (and missed
// appointments), and one action sentence a person types. Print gives exactly one A4 page; "Save as
// PDF" is the browser's own print to PDF. Nothing here calls a model: with AI helpers off it is the
// same page. Every read and write goes through ctx.run; typed text goes on the page as text only.
import { h, setKids } from '../ui.js';
import { commandByName } from '../../core/commands.js';
import { NOT_RECORDED, LONGEST_NAME, WAIT_SEEN_NAME, BOTH } from '../../core/monthly-report.js';

const READ = 'ospeli_clinics_month_report';
const WRITE = 'ospeli_clinics_month_note_set';
const PDF_WORDS = 'To save it as a PDF, tap Save as PDF and choose "Save as PDF" (or "Microsoft Print to PDF") as the printer; the file stays on this device.';
const printedOn = () => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function monthScreen(ctx) {
  const ui = { month: null, site: BOTH, draft: null, busy: false, data: null, error: null };
  const canWrite = !!commandByName(WRITE)?.roles.includes(ctx.role);
  const el = h('div', { class: 'cl-month', 'data-test': 'month-report', 'data-print-alone': 'true' });

  async function load() {
    try { ui.data = await ctx.run(READ, ui.month ? { month: ui.month } : {}); ui.error = null; } catch (err) { ui.error = err.message; }
    if (ui.data) { ui.month = ui.data.month; if (!ui.data.scopes[ui.site]) ui.site = BOTH; }
    draw();
  }

  async function save(input) {
    if (ui.busy) return;
    const text = input.value;
    ui.busy = true;
    try {
      await ctx.run(WRITE, { month: ui.month, site: ui.site, text });
      ui.draft = null;
      ctx.toast('Saved. It is on the report and its printed page.');
    } catch (err) {
      ctx.toast(`Not saved. ${err.message}`);
    } finally { ui.busy = false; await load(); }
  }

  function part(n, title, ...kids) {
    return h('li', { class: 'card mr-part', 'data-part': String(n) }, h('h3', {}, h('span', { class: 'mr-n', 'aria-hidden': 'true' }, `${n}`), ` ${title}`), ...kids);
  }
  const line = (test, label, text) => h('p', { 'data-test': test, class: text === NOT_RECORDED ? 'mr-none' : null }, label ? h('b', {}, `${label}: `) : null, text);

  function noteBox(s) {
    const typed = s.note?.text;
    const shown = h('p', { 'data-test': 'mr-note', class: `mr-note${typed ? '' : ' mr-none'}` }, typed || NOT_RECORDED);
    if (!canWrite) return [shown, h('p', { class: 'meta no-print', 'data-test': 'mr-who' }, 'The outpatient manager or an operations manager types this sentence.')];
    const input = h('input', { type: 'text', id: 'mr-note-in', maxlength: String(ui.data.noteMax), autocomplete: 'off', 'data-test': 'mr-note-in',
      value: ui.draft ?? typed ?? '', oninput: (e) => { ui.draft = e.currentTarget.value; btn.disabled = !e.currentTarget.value.trim(); btn.textContent = e.currentTarget.value.trim() ? 'Save sentence' : 'Type the sentence first'; } });
    const ready = !!(ui.draft ?? typed ?? '').trim();
    const btn = h('button', { type: 'button', class: 'btn', 'data-cmd': WRITE, 'data-test': 'mr-note-save', disabled: !ready, onclick: () => save(input) }, ready ? 'Save sentence' : 'Type the sentence first');
    return [shown, h('div', { class: 'mr-note-form no-print' },
      h('label', { for: 'mr-note-in' }, `${typed ? 'Change' : 'Type'} one sentence: what will be done next, and where (at most ${ui.data.noteMax} characters; no names).`),
      input, btn)];
  }

  function draw() {
    if (ui.error && !ui.data) { setKids(el, h('p', { class: 'card notice', role: 'alert' }, `The report could not be read. ${ui.error}`)); return; }
    if (!ui.data) { setKids(el, h('p', { class: 'meta' }, 'Reading the month…')); return; }
    const d = ui.data; const s = d.scopes[ui.site]; const w = s.words;
    const siteName = s.name;
    const monthPick = h('label', { class: 'mr-pick' }, h('span', {}, 'Month'),
      h('select', { 'data-test': 'mr-month', onchange: (e) => { ui.month = e.currentTarget.value; ui.draft = null; load(); } },
        d.months.map((m) => h('option', { value: m, selected: m === d.month }, monthName(m)))));
    const sites = [...d.sites.map((x) => [x.id, x.name]), [BOTH, d.scopes[BOTH].name]];
    const sitePick = h('div', { class: 'cl-pick mr-sites', role: 'group', 'aria-label': 'Site' },
      sites.map(([id, name]) => h('button', { type: 'button', class: 'chip-btn', 'data-site': id, 'aria-pressed': String(id === ui.site),
        onclick: () => { if (ui.site !== id) { ui.site = id; ui.draft = null; draw(); } } }, name)));
    const parts = h('ol', { class: 'mr-parts', 'data-test': 'mr-parts' },
      part(1, 'Longest wait, and where it is',
        line('mr-longest', LONGEST_NAME, w.longest),
        line('mr-wait-seen', WAIT_SEEN_NAME, w.waitToBeSeen),
        s.unlinkedMaps ? h('p', { class: 'meta', 'data-test': 'mr-unlinked' }, `${s.unlinkedMaps} walked ${s.unlinkedMaps === 1 ? 'map is' : 'maps are'} not tied to a site by an action, so ${s.unlinkedMaps === 1 ? 'it is' : 'they are'} in the both-sites report only.`) : null),
      part(2, 'Before and after a change', ...w.change.map((t) => line('mr-change', null, t))),
      part(3, 'Patients seen', line('mr-seen', null, w.seen)),
      part(4, 'Left before being seen', line('mr-left', null, w.leftUnseen), line('mr-missed', 'Missed appointments', w.missed === NOT_RECORDED ? w.missed : w.missed.replace(/ missed appointments?$/, ''))),
      part(5, 'Action for next month, typed by a person', ...noteBox(s)));
    setKids(el,
      h('div', { class: 'print-only mr-brand', 'data-test': 'mr-print-head' },
        h('img', { src: '../brand/ospeli_horizontal_color.svg', alt: 'Ospeli', width: '132', height: '36' }),
        h('span', {}, 'Monthly report')),
      h('div', { class: 'mr-controls no-print' }, monthPick, sitePick),
      h('h2', { class: 'mr-title', 'data-test': 'mr-title' }, `${d.label} · ${siteName}`),
      h('p', { class: 'cl-hint mr-how', 'data-test': 'mr-how' }, d.howToRead),
      parts,
      h('div', { class: 'mr-actions no-print', 'data-test': 'mr-actions' },
        h('button', { type: 'button', class: 'btn', 'data-test': 'mr-print', onclick: () => window.print() }, 'Print'),
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'mr-pdf', onclick: () => window.print() }, 'Save as PDF'),
        h('p', { class: 'meta', 'data-test': 'mr-pdf-words' }, PDF_WORDS)),
      h('p', { class: 'meta mr-foot', 'data-test': 'mr-foot' }, `${d.synthetic ? 'Synthetic demo data · no real patients or sites · ' : ''}Operations only: no clinical record. Printed ${printedOn()}.`));
  }

  return { el, load, draw };
}
