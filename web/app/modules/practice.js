// Practice mode's list of things to try and its practice patients (ospeli/ospeli#381, pilot pack P13).
// Starting practice as a role with a list shows it under the practice line in the top bar; each item
// ticks when it is done in practice (read from the practice log as it is written, never stored).
// Practice patients are codes only (P901 style), added to practice's own storage, which is thrown
// away when practice ends: nothing here reaches the record, its measures or an export.
import { h } from './ui.js';

const CLINIC_QUEUE = '#/clinics/queue';
// What to try, by role. Each item: its id, the words, the page to try it on, and the practice event
// that ticks it.
export const PRACTICE_LISTS = {
  'clinic-receptionist': [
    { id: 'arrive', words: 'Mark a patient as arrived', href: CLINIC_QUEUE, done: (e) => e.type === 'appointment.arrived' },
    { id: 'undo', words: 'Undo that arrival', href: CLINIC_QUEUE, done: (e) => e.type === 'appointment.step-undone' && e.data?.undo === 'arrived' },
    { id: 'check-in', words: 'Check in with a patient who has waited long', href: CLINIC_QUEUE, longWait: true, done: (e) => e.type === 'clinics.checked-in-with' },
    { id: 'concern', words: 'Log a concern sorted out on the spot', href: '#/feedback/quick', done: (e) => e.type === 'feedback.closed' && e.data?.onTheSpot === true },
  ],
};
export const practiceListFor = (role) => PRACTICE_LISTS[role] || null;
// #394: with the long-wait prompt Off at this site no patient shows "Check in with them", so the list
// leaves that item out rather than ask for something practice cannot show.
export const practiceItemsFor = (role, { longWaitOff = false } = {}) => {
  const list = practiceListFor(role);
  return list ? list.filter((it) => !(longWaitOff && it.longWait)) : null;
};
// Whether the long-wait prompt is Off here: the site's own setting, or the own-site default (#394).
export async function longWaitOffHere(core) {
  const { waitLimitOf, defaultWaitLimit, isOwnSite, WAIT_LIMIT_SET } = await import('./clinics/logic.js');
  const meta = (key) => Promise.resolve(core.getMeta?.(key, null)).catch(() => null);
  const [events, generator, ownSite] = await Promise.all([core.events({ type: [WAIT_LIMIT_SET] }), meta('generator'), meta('own-site')]);
  return waitLimitOf(events, defaultWaitLimit({ ownSite: isOwnSite({ generator, ownSite }) })) === null;
}

// Practice patients for the role's list, added to the practice log. Practice must be on.
export async function addPracticePatients(core, role) {
  if (!core.practice || !practiceListFor(role)?.some((i) => i.href === CLINIC_QUEUE)) return 0;
  const { practicePatients } = await import('./clinics/commands.js');
  const events = await practicePatients(core);
  if (!core.practice || !events.length) return 0;
  return core.appendEvents(events, 'system', 'practice patients');
}

// The list, drawn into `box` (a <details>), ticking as practice events come in. Returns stop().
export function practiceList(core, role, box, { onChange = () => {} } = {}) {
  let list = practiceListFor(role);
  if (!list) { box.hidden = true; return () => {}; }
  const done = new Set();
  const summary = h('summary', { 'data-test': 'practice-list-summary' });
  const ol = h('ol', { class: 'practice-items' });
  const draw = () => {
    summary.textContent = done.size === list.length
      ? `What to try: ${done.size} of ${list.length} done. Leave practice when you are ready.`
      : `What to try: ${done.size} of ${list.length} done`;
    ol.replaceChildren(...list.map((it) => h('li', { class: 'practice-item', 'data-test': 'practice-item', 'data-item': it.id, 'data-done': String(done.has(it.id)) },
      h('a', { href: it.href, onclick: () => { box.open = false; } },
        h('span', { class: 'practice-tick', 'aria-hidden': 'true' }, done.has(it.id) ? '✓' : ''),
        h('span', {}, it.words), done.has(it.id) ? h('span', { class: 'sr-only' }, ' (done)') : null))));
  };
  box.hidden = true;
  box.replaceChildren(summary, ol);
  let stopped = false;
  // Shown once the site's long-wait setting is read, so a list with an item the site has Off never shows.
  longWaitOffHere(core).catch(() => false).then((off) => {
    if (stopped) return;
    list = practiceItemsFor(role, { longWaitOff: off });
    box.hidden = false;
    box.open = true;
    draw();
    onChange();
  });
  box.addEventListener('toggle', onChange);
  const off = core.onChange(({ kind, detail }) => {
    if (kind !== 'event' || !core.practice || !detail) return;
    const hit = list.find((it) => !done.has(it.id) && it.done(detail));
    if (hit) { done.add(hit.id); draw(); onChange(); }
  });
  return () => { stopped = true; off(); box.removeEventListener('toggle', onChange); };
}
