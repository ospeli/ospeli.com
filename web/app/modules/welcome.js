// Welcome setup, slice 1: three questions set up this phone for one person, with nothing typed.
// Kind of place, where you work, your job; then one button opens that job's first page.
// The questions and their options come from one read command (ospeli_setup_suggest, rules in
// core/setup.js): rule-based example settings, no AI. Each answer is a link, so the browser's Back
// goes back one question, and a link with all three answers (sent by a colleague) opens on Ready.
// Only a person's tap on "Open my first page" sets anything (the shell's setUp).
import { h } from './ui.js';
import { entriesMade } from '../core/setup.js';

// The DOM's own append() writes a null as the word "null" (issue #28): leave nulls out.
const put = (box, ...kids) => box.append(...kids.filter((k) => k != null && k !== false));

// Whether a question was answered on this page since the app was opened: if not, and all three
// answers are here, the person came by a link someone sent.
let asked = false;

const STEPS = ['place', 'department', 'role'];
const QUESTION = { place: 'What kind of place is this?', department: 'Where do you work?', role: 'What is your job?' };
const path = (...parts) => `#/welcome${parts.map((p) => `/${p}`).join('')}`;

export async function render(el, ctx) {
  const box = h('div', { class: 'welcome', 'data-test': 'welcome' });
  el.append(box);
  if (ctx.site) {
    box.append(h('div', { class: 'card notice' }, h('h1', {}, 'This phone is set up'),
      h('p', {}, 'Its job was chosen for it at your site\'s server. Ask the person who runs Ospeli at your site to change it.'),
      h('p', { class: 'actions' }, h('a', { class: 'btn', href: '#/home' }, 'Go to Now'))));
    return;
  }
  const [place, department, role] = ctx.rest;
  const s = await ctx.run('ospeli_setup_suggest', { ...(place ? { place } : {}), ...(department ? { department } : {}), ...(role ? { role } : {}) })
    // An address with words the rules do not know: the first question, and the page says so.
    .catch(async () => ({ ...(await ctx.run('ospeli_setup_suggest', {})), dropped: true }));
  const wrong = s.dropped ? h('p', { class: 'welcome-note', role: 'status', 'data-test': 'welcome-dropped' }, 'That link did not fit, so start here.') : null;

  if (s.step !== 'ready') {
    asked = true;
    const n = STEPS.indexOf(s.step);
    const back = n === 0 ? h('a', { class: 'btn btn-ghost welcome-back', href: '#/home', 'data-test': 'welcome-not-now' }, 'Not now')
      : h('a', { class: 'btn btn-ghost welcome-back', href: n === 1 ? path() : path(s.place.id), 'data-test': 'welcome-back' }, 'Back');
    const options = s.step === 'place' ? s.places.map((p) => ({ ...p, href: path(p.id) }))
      : s.step === 'department' ? s.departments.map((d) => ({ ...d, href: path(s.place.id, d.id) }))
        : s.roles.map((r) => ({ ...r, href: path(s.place.id, s.department.id, r.id) }));
    put(box,
      h('p', { class: 'welcome-count', 'data-test': 'welcome-count' }, `${n + 1} of 3`),
      h('h1', { 'data-test': 'welcome-q' }, QUESTION[s.step]),
      wrong,
      h('div', { class: 'welcome-list' }, options.map((o) => h('a', { class: 'welcome-opt', href: o.href, 'data-test': 'welcome-opt', 'data-id': o.id },
        h('span', { class: 'welcome-opt-name' }, o.name), o.hint ? h('span', { class: 'welcome-opt-hint' }, o.hint) : null))),
      s.step === 'place' ? h('p', { class: 'meta' }, 'Example data only. You can change this later.') : null,
      s.step === 'department' && s.later ? h('p', { class: 'meta', 'data-test': 'welcome-later' }, s.later) : null,
      // No dead end (ospeli/ospeli#322): some jobs are in no list here yet; every job is under Me.
      h('p', { class: 'welcome-foot' }, back, n > 0 ? h('a', { class: 'btn btn-ghost', href: '#/me', 'data-test': 'welcome-not-here' }, 'My job is not in this list') : null));
    return;
  }

  // Ready.
  const byLink = !asked;
  const gen = await Promise.resolve(ctx.core.getMeta('generator')).catch(() => null);
  const have = gen?.example || 'hospital';
  const swap = have !== s.place.id;
  // What a person entered on this phone, which loading the other example site would remove (Adoption
  // lead, 5 Dec 2026: never with one tap). Walks and maps by count. Everyday entries by count too, read
  // from the event log (ospeli/ospeli#320: a job started or a bed step leaves no row in the trail).
  // Anything else a person did that the trail holds (not a setting) is "other entries".
  // An export takes nothing in: it is the step the warning itself recommends (Adoption lead, 6 Dec 2026).
  const SETTINGS = ['role.changed', 'department.changed', 'setup.finished', 'data.synthetic-loaded', 'data.reset', 'data.exported'];
  let held = null;
  if (swap) {
    const walks = ((await ctx.core.getMeta('process-walks', null))?.walks || []).length;
    const maps = ((await ctx.core.getMeta('process-maps', null))?.maps || []).length;
    const audit = await ctx.core.auditLog();
    // While a first open is still storing the example site, nobody can have entered anything (the
    // core holds every write until it is stored), and its load row is not in the trail yet: count none.
    const stored = await Promise.race([ctx.core.historyStored().then(() => true), new Promise((r) => { setTimeout(r, 0, false); })]);
    const made = stored ? entriesMade({ eventCount: await ctx.core.eventCount(), audit }) : 0;
    const other = !made && audit.some((a) => a.actorType === 'human' && !SETTINGS.includes(a.action) && !/^(walk|map)/.test(a.action));
    const parts = [walks ? `${walks} walk${walks === 1 ? '' : 's'}` : null, maps ? `${maps} map${maps === 1 ? '' : 's'}` : null,
      made ? `${made} ${made === 1 ? 'entry' : 'entries'}` : null, other ? 'other entries' : null].filter(Boolean);
    if (parts.length) held = parts.join(', ');
  }
  const also = s.ready.alsoPages.map((p) => p.name);
  const full = `${location.origin}${location.pathname}${s.ready.link}`;
  const said = h('p', { class: 'welcome-note', role: 'status', 'data-test': 'welcome-sent', hidden: true });
  const say = (words, link = false) => {
    said.hidden = false;
    said.replaceChildren(words, link ? h('input', { class: 'welcome-link', type: 'text', readonly: true, value: full, 'aria-label': 'The setup link', 'data-test': 'welcome-link', onfocus: (e) => e.currentTarget.select() }) : '');
  };
  const open = async (btn, words) => {
    btn.disabled = true; btn.textContent = 'Opening…';
    try { await ctx.setUp({ place: s.place.id, department: s.department.id, role: s.role.id }, { byLink }); } catch (err) { btn.disabled = false; btn.textContent = words; throw err; }
  };
  // With something to lose, the first tap asks; the second, on a button that says what it does, replaces.
  const ask = held ? h('div', { class: 'welcome-note welcome-warn', role: 'alert', 'data-test': 'welcome-confirm', hidden: true },
    h('p', {}, `This removes ${held} from this phone. To keep them, export first under Me, Data and audit.`),
    h('p', { class: 'welcome-actions' },
      h('button', { type: 'button', class: 'btn', 'data-test': 'welcome-replace', onclick: (e) => open(e.currentTarget, 'Replace and open my first page') }, 'Replace and open my first page'),
      h('a', { class: 'btn btn-ghost', href: '#/home', 'data-test': 'welcome-keep' }, 'Keep this phone as it is'))) : null;
  const go = h('button', { type: 'button', class: 'btn welcome-go', 'data-test': 'welcome-go', onclick: () => {
    if (ask) {
      ask.hidden = false; go.hidden = true; ask.querySelector('button').focus({ preventScroll: true });
      // Both answers in reach at once: the safe one must not sit behind the dock (Adoption lead, 6 Dec 2026).
      ask.scrollIntoView({ block: 'center' });
      return;
    }
    open(go, 'Open my first page');
  } }, 'Open my first page');
  const send = byLink ? null : h('button', { type: 'button', class: 'btn btn-ghost welcome-send', 'data-test': 'welcome-send', onclick: async () => {
    const text = `Ospeli, set up for ${s.role.name} (example data). The first time, open this link while you are online.`;
    try {
      if (navigator.share) { await navigator.share({ title: 'Ospeli setup', text, url: full }); return; }
      await navigator.clipboard.writeText(full);
      say('Link copied. Send it in a message. It holds only your three answers. No patient or site data is in it.');
    } catch (err) {
      if (err?.name === 'AbortError') return; // the person closed the share sheet
      say('Copy this link and send it in a message. It holds only your three answers. No patient or site data is in it.', true);
    }
  } }, 'Send this setup to a colleague');
  put(box,
    h('p', { class: 'welcome-count' }, byLink ? 'Set up for you' : 'Ready'),
    h('h1', { 'data-test': 'welcome-ready' }, s.role.name),
    h('p', { class: 'welcome-where', 'data-test': 'welcome-where' }, `${s.department.name} · ${s.place.site}`),
    h('p', { 'data-test': 'welcome-pages' }, `You start on: ${s.ready.firstPage.name}.${also.length ? ` Also: ${also.join(', ')}.` : ''}`),
    swap ? h('p', { class: `welcome-note${held ? ' welcome-warn' : ''}`, 'data-test': 'welcome-swap' }, held
      ? `Anything entered on this phone before will be replaced (${held}). This loads ${s.place.site} in place of ${gen?.hospital || 'the example site'}. Example data only.`
      : `Loads ${s.place.site} in place of ${gen?.hospital || 'the example site'}. Example data only.`) : null,
    h('p', { class: 'welcome-actions' }, go, send),
    ask,
    said,
    byLink ? h('p', {}, h('a', { class: 'btn btn-ghost', href: path(s.place.id, s.department.id), 'data-test': 'welcome-change' }, 'Not your job? Change it')) : null,
    h('p', { class: 'meta', 'data-test': 'welcome-install' }, 'To keep Ospeli on this phone: open the browser menu, then "Add to Home screen".'),
    h('p', { class: 'meta' }, `Change your job at any time under Me. ${s.basis}`),
    byLink ? null : h('p', { class: 'welcome-foot' }, h('a', { class: 'btn btn-ghost welcome-back', href: path(s.place.id, s.department.id), 'data-test': 'welcome-back' }, 'Back')));
}
