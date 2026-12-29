// Data page: one weekly file per phone (ospeli/ospeli#426, founder decision 7 Dec). In January each
// person uses their own phone; once a week each phone saves one file with its walks and its clinic
// taps, and one phone adds the others' files, one tap each. The same file twice adds nothing; a visit
// walked on two phones is asked about first (#387), as on the walks card. The words come from
// core/week-pool.js, core/walk-pool.js and core/clinic-pool.js.
import { h } from './ui.js';
import { weekFileName } from '../core/week-pool.js';
import { weekFileFrom, addWeekFile, weekFilesFor, WEEK_REFUSED } from '../core/week-pool.js';
import { PRACTICE_REFUSED, storageRefusal } from '../core/core.js';
import { siteClock } from '../core/site-clock.js';
import { combinesFiles } from '../core/clinic-pool.js';

function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

export function weekCard(ctx, after = async () => {}) {
  const { core } = ctx;
  const actor = { type: 'human', role: ctx.role };
  const combines = combinesFiles(ctx.role);
  const status = h('p', { class: 'walks-pool-status', role: 'status', 'data-test': 'week-status' });
  // #448: after clinic taps come in, say where the week's figures are read (Clinic day counts one day).
  const month = () => { const d = new Date(typeof core.clock === 'function' ? core.clock() : Date.now()); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const where = h('p', { 'data-test': 'week-where', hidden: true });
  const showWhere = () => {
    where.replaceChildren('Read the week’s clinic figures on ',
      h('a', { href: '#/clinics/summary' }, 'Clinic day'), ' (Clinic measures, A month) or in the ',
      h('a', { href: `#/month-report?month=${month()}` }, 'Monthly report'), '.');
    where.hidden = false;
  };
  // #442: which phones' files are in this week, and whether each is newer than the last clinic day.
  const files = h('div', { 'data-test': 'week-files', hidden: true });
  const showFiles = async () => {
    let m;
    try { m = await weekFilesFor(core); } catch { return; }
    if (!m.rows.length) { files.hidden = true; files.replaceChildren(); return; }
    files.replaceChildren(
      h('h3', {}, `Files added this week (${m.rows.length})`),
      h('ul', { class: 'week-files' }, ...m.rows.map((r) => h('li', { class: r.stale ? 'week-file week-file-old' : 'week-file', 'data-test': 'week-file-row', 'data-stale': String(r.stale) },
        h('span', { class: 'week-file-what' }, `${r.site} · ${r.who}`), ' ',
        h('span', { class: 'week-file-saved' }, `saved ${r.saved}`),
        r.stale ? h('span', { class: 'week-file-note', 'data-test': 'week-file-old' }, `Last file: ${r.savedDay ? m.dayWords(r.savedDay) : "date not known"}, before the last clinic day (${m.lastClinicWords}). Ask that phone for a newer file.`) : null))),
      h('p', {}, 'A phone that tapped this week and is not listed is not counted.'));
    files.hidden = false;
  };
  showFiles();
  const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', hidden: true, 'data-test': 'week-file' });
  file.addEventListener('change', async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    let text;
    try { text = await f.text(); } catch { status.textContent = `${WEEK_REFUSED} The file could not be read.`; return; }
    await addFile(text, {});
  });
  // One question at a time; when every map in the file has an answer, the file is added with them.
  async function addFile(text, join) {
    ask.replaceChildren(); ask.hidden = true;
    const res = await addWeekFile(core, text, actor, { join });
    if (res.ok && res.ask?.length) {
      const q = res.ask[0];
      status.textContent = '';
      const answer = (yes) => async (e) => {
        for (const b of ask.querySelectorAll('button')) b.disabled = true;
        e.currentTarget.blur();
        await addFile(text, { ...join, [q.pool]: yes });
      };
      ask.append(
        h('p', { class: 'walks-ask-q', 'data-test': 'week-ask-question' }, q.question),
        h('p', { class: 'meta' }, 'A map on this phone has the same name and the same steps. It looks like the same visit, walked on another phone. You decide. Nothing from this file is added until you answer.'),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', 'data-test': 'week-ask-yes', onclick: answer(true) }, 'Add to this map'),
          h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'week-ask-no', onclick: answer(false) }, 'Not now')));
      ask.hidden = false;
      ask.querySelector('[data-test="week-ask-yes"]').focus();
      return;
    }
    status.textContent = res.words;
    status.dataset.ok = String(res.ok);
    if (res.ok && res.clinic?.added) showWhere();
    if (res.ok) ctx.toast(res.added || res.walks?.actions ? 'Weekly file added' : 'Nothing new in this file');
    await showFiles();
    await after();
    seen();
  }
  // #440 r13: the answer to an add or a save is read where it is said. Below the buttons it can fall
  // under the bottom bar; bring it up (html's scroll-padding-bottom keeps it above the dock).
  const seen = () => { if (status.isConnected && status.textContent) status.scrollIntoView?.({ block: 'nearest' }); };
  const ask = h('div', { class: 'walks-ask', role: 'group', 'aria-label': 'Add walks to a map on this phone?', 'data-test': 'week-ask', hidden: true });
  const saveBtn = h('button', { class: 'btn', type: 'button', 'data-test': 'week-save', onclick: async () => {
    if (core.practice) { status.textContent = PRACTICE_REFUSED; return; }
    let res;
    // The save is recorded in the audit trail first; a phone whose storage refuses it (full, or blocked)
    // makes no file, and says so here (reliability lane, 28 Dec: it said nothing).
    try { res = await weekFileFrom(core, actor); } catch (err) {
      status.dataset.ok = 'false';
      // The browser's own words are never shown (night list 2 item 3): a full phone is said as full.
      const r = storageRefusal(err);
      status.textContent = r.full ? 'No file was saved: this phone is full. Free up space, then try again.' : `No file was saved: this phone could not save (${r.name}). Try again.`;
      seen();
      return;
    }
    // #462: a phone that ran its own set-up saves the file before any tap, so other phones can take
    // the set-up from it (#439) with no test walk or test patient in the site's real data. The file then
    // holds the set-up only (site, clinic and opening-hour names, days and times): no tap, no walk.
    const setupOnly = !res.walks && !res.taps && !!(await Promise.resolve(core.getMeta('own-site', null)).catch(() => null))?.sites?.length;
    if (!res.walks && !res.taps && !setupOnly) { status.textContent = 'No walks and no clinic taps on this phone yet.'; await after(); return; }
    // #481 item 9: the phone's role in the name, so the lead's chat does not hold three files of one name.
    // #493: and the site, when this phone's own taps are from one site, so two desk phones differ.
    download(weekFileName({ exportedAt: res.file.exportedAt, role: ctx.role, sites: res.sites, offsetMinutes: siteClock() ?? -new Date().getTimezoneOffset() }), JSON.stringify(res.file));
    status.dataset.ok = 'true';
    status.dataset.setupOnly = String(setupOnly);
    status.textContent = setupOnly
      // #512: only the site lead's phone (Outpatient manager) hands its set-up file to the other phones;
      // any other phone gives its set-up-only file to the site lead for the set-up check (RUNBOOK 2.6).
      ? (ctx.role === 'outpatient-manager' ? 'Saved the set-up only: no walks and no clinic taps yet. Send it to the other phones: each one taps "Take the set-up from a weekly file" when it is set up.'
        : 'Saved the set-up only: no walks and no clinic taps yet. Give it to the site lead for the set-up check.')
      : `Saved ${n(res.walks, 'walk')} and ${n(res.taps, 'clinic tap')}. Send the file to the phone that combines the week.`;
    ctx.toast('Weekly file saved');
    await after();
    seen();
  } }, 'Save weekly file');
  const addBtn = h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'week-add', onclick: () => file.click() }, 'Add a phone’s weekly file…');
  // #439: a slip in a site's name is corrected here, on the phone that made it, without running set-up
  // again: every tap stays, and the next weekly file is accepted. Only on a phone with its own set-up.
  const names = h('div', { class: 'week-names', 'data-test': 'week-names', hidden: true });
  (async () => {
    const own = await Promise.resolve(core.getMeta('own-site', null)).catch(() => null);
    if (!own?.sites?.length || ctx.site) return;
    const said = h('p', { role: 'status', 'data-test': 'week-names-status' });
    const inputs = own.sites.map((name, i) => h('input', { id: `week-site-${i}`, type: 'text', value: name, maxlength: '60', autocomplete: 'off', 'data-test': 'week-site-name' }));
    const save = h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'week-names-save', onclick: async () => {
      if (core.practice) { said.textContent = PRACTICE_REFUSED; return; }
      const { renameOwnSites } = await import('../core/setup-file.js');
      const r = await renameOwnSites(core, inputs.map((x) => x.value), ctx.role);
      said.textContent = r.error || `Site names saved: ${r.sites.join(', ')}. Every tap on this phone stays. Save a new weekly file and send it again.`;
      if (r.ok) { said.dataset.ok = 'true'; ctx.toast('Site names saved'); } else delete said.dataset.ok;
    } }, 'Save site names');
    names.append(
      h('h3', {}, 'A file refused for a site name?'),
      h('p', {}, 'Correct the name on the phone whose file was refused, so it matches the other phones exactly. Every tap on this phone stays.'),
      ...inputs.map((x, i) => h('p', { class: 'own-site' }, h('label', { for: `week-site-${i}` }, `Site ${i + 1}`), x)),
      h('div', { class: 'actions' }, save),
      said);
    names.hidden = false;
  })();
  return h('div', { class: 'card', 'data-test': 'week-pool' },
    h('h2', {}, 'Combine the week'),
    h('p', {}, 'Each person keeps their own phone. Once a week, save a weekly file on each phone: it holds that phone’s walks and its clinic taps. On one phone, add each file with one tap.'),
    h('p', {}, 'The phones must be set up the same way. A file added twice adds nothing. If a map here has the same name and steps, Ospeli asks first. Clinic waits count from the Arrived tap, on whichever phone it was made. Nothing on this phone is removed.'),
    // #487: a nurse's phone never adds another phone's file (TRAINING card 2 item 6): no button, one line.
    h('div', { class: 'actions' }, saveBtn, combines ? addBtn : null, file),
    combines ? null : h('p', { 'data-test': 'week-add-lead' }, 'Only the site lead’s phone adds the other phones’ weekly files. Send yours to the site lead.'),
    // #471: the file carries this phone's timings to wherever it is sent; say so beside the button.
    h('p', { 'data-test': 'file-holds' }, 'This file holds this phone’s timings, with roles, not staff names. It goes wherever you send it. Ospeli sends nothing by itself.'),
    ask,
    status,
    where,
    files,
    names);
}
