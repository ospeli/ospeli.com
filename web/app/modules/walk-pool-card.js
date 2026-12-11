// Data page: walks from other phones (ospeli/ospeli#327, pilot pack P4). Save this phone's walks as a
// file; add the walk files of other phones. A walk already here is not added twice, and nothing on
// this phone is changed or removed. The words come from core/walk-pool.js.
// The same visit walked on two phones that never swapped files (ospeli/ospeli#387): when a map in the
// file has the same name and steps as a map here, the card asks "Add these 2 walks to Morning clinic
// visit?" and adds nothing until a person taps "Add to this map" or "Not now".
import { h } from './ui.js';
import { walkFileFrom, addWalkFile, WALKS_REFUSED } from '../core/walk-pool.js';

function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function walksCard(ctx, after = async () => {}) {
  const { core } = ctx;
  const actor = { type: 'human', role: ctx.role };
  const status = h('p', { class: 'walks-pool-status', role: 'status', 'data-test': 'walks-status' });
  const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', hidden: true, 'data-test': 'walks-file' });
  file.addEventListener('change', async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    let text;
    try { text = await f.text(); } catch { status.textContent = `${WALKS_REFUSED} The file could not be read.`; return; }
    await addFile(text, {});
  });
  // One question at a time; when every map in the file has an answer, the file is added with them.
  async function addFile(text, join) {
    ask.replaceChildren(); ask.hidden = true;
    const res = await addWalkFile(core, text, actor, { join });
    if (res.ok && res.ask?.length) {
      const q = res.ask[0];
      status.textContent = '';
      const answer = (yes) => async (e) => {
        for (const b of ask.querySelectorAll('button')) b.disabled = true;
        e.currentTarget.blur();
        await addFile(text, { ...join, [q.pool]: yes });
      };
      ask.append(
        h('p', { class: 'walks-ask-q', 'data-test': 'walks-ask-question' }, q.question),
        h('p', { class: 'meta' }, 'A map on this phone has the same name and the same steps. It looks like the same visit, walked on another phone. You decide.'),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', 'data-test': 'walks-ask-yes', onclick: answer(true) }, 'Add to this map'),
          h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'walks-ask-no', onclick: answer(false) }, 'Not now')));
      ask.hidden = false;
      ask.querySelector('[data-test="walks-ask-yes"]').focus();
      return;
    }
    status.textContent = res.words;
    status.dataset.ok = String(res.ok);
    if (res.ok) ctx.toast(res.added || res.actions ? 'Walks added' : 'No new walks');
    await after();
  }
  const ask = h('div', { class: 'walks-ask', role: 'group', 'aria-label': 'Add walks to a map on this phone?', 'data-test': 'walks-ask', hidden: true });
  const saveBtn = h('button', { class: 'btn', type: 'button', 'data-test': 'walks-save', onclick: async () => {
    const res = await walkFileFrom(core, actor);
    if (res.practice) { status.textContent = res.practice; await after(); return; }
    if (!res.walks) { status.textContent = 'No walks on this phone yet. Walk a visit first.'; await after(); return; }
    download(`ospeli-walks-${res.file.exportedAt.slice(0, 10)}.json`, JSON.stringify(res.file, null, 2));
    status.dataset.ok = 'true';
    status.textContent = `Saved ${res.walks} ${res.walks === 1 ? 'walk' : 'walks'} on ${res.maps} ${res.maps === 1 ? 'map' : 'maps'}. Send the file to the phone that combines the walks.`;
    ctx.toast('Walks file saved');
    await after();
  } }, 'Save walks file');
  const addBtn = h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'walks-add', onclick: () => file.click() }, 'Add walks file…');
  return h('div', { class: 'card', 'data-test': 'walks-pool' },
    h('h2', {}, 'Walks from other phones'),
    h('p', {}, 'Each phone keeps its own walks. To read 8 to 10 walks on one map, save a walks file on each phone and add the files on one phone. The file carries each map\'s actions too.'),
    h('p', {}, 'If a map here has the same name and steps, Ospeli asks before adding the walks to it. A walk or action already on this phone is not added twice. Nothing on this phone is removed.'),
    h('div', { class: 'actions' }, saveBtn, addBtn, file),
    // #471: the file carries this phone's timings to wherever it is sent; say so beside the button.
    h('p', { 'data-test': 'file-holds' }, 'This file holds this phone’s timings, with roles, not staff names. It goes wherever you send it. Ospeli sends nothing by itself.'),
    ask,
    status);
}
