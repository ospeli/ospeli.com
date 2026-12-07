// Data page: clinic taps from other phones (ospeli/ospeli#398, #404). Save this phone's clinic taps as a
// file; add the files of other phones set up the same way, so "Both sites" counts every phone's taps.
// A tap already on this phone is not added twice, and nothing on this phone is changed or removed. A
// file from a phone set up differently is refused and changes nothing. The words come from
// core/clinic-pool.js.
import { h } from './ui.js';
import { clinicFileFrom, addClinicFile, CLINIC_REFUSED } from '../core/clinic-pool.js';
import { PRACTICE_REFUSED } from '../core/core.js';

function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function clinicTapsCard(ctx, after = async () => {}) {
  const { core } = ctx;
  const actor = { type: 'human', role: ctx.role };
  const status = h('p', { class: 'walks-pool-status', role: 'status', 'data-test': 'clinic-taps-status' });
  const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', hidden: true, 'data-test': 'clinic-taps-file' });
  file.addEventListener('change', async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    let text;
    try { text = await f.text(); } catch { status.textContent = `${CLINIC_REFUSED} The file could not be read.`; return; }
    const res = await addClinicFile(core, text, actor);
    status.textContent = res.words;
    status.dataset.ok = String(res.ok);
    if (res.ok) ctx.toast(res.added ? 'Clinic taps added' : 'No new clinic taps');
    await after();
  });
  const saveBtn = h('button', { class: 'btn', type: 'button', 'data-test': 'clinic-taps-save', onclick: async () => {
    if (core.practice) { status.textContent = PRACTICE_REFUSED; return; }
    const res = await clinicFileFrom(core, actor);
    if (!res.taps) { status.textContent = 'No clinic taps on this phone yet.'; await after(); return; }
    download(`ospeli-clinic-taps-${res.file.exportedAt.slice(0, 10)}.json`, JSON.stringify(res.file));
    status.dataset.ok = 'true';
    status.textContent = `Saved ${res.taps} clinic ${res.taps === 1 ? 'tap' : 'taps'}. Send the file to the phone that combines them, set up the same way.`;
    ctx.toast('Clinic taps file saved');
    await after();
  } }, 'Save clinic taps file');
  const addBtn = h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'clinic-taps-add', onclick: () => file.click() }, 'Add clinic taps file…');
  return h('div', { class: 'card', 'data-test': 'clinic-taps-pool' },
    h('h2', {}, 'Clinic taps from other phones'),
    h('p', {}, 'Each phone keeps only its own taps: the desk phone’s Arrived, the nurse phone’s Call in, one site’s phone and the other’s. To count both sites in one picture, save a clinic taps file on each phone and add the files on one phone.'),
    h('p', {}, 'The phones must be set up the same way. A tap already on this phone is not added twice. Nothing on this phone is changed or removed.'),
    h('div', { class: 'actions' }, saveBtn, addBtn, file),
    status);
}
