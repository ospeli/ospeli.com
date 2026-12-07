// Welcome setup, slice 1: three questions set up this phone for one person, with nothing typed.
// Kind of place, where you work, your job; then one button opens that job's first page.
// The questions and their options come from one read command (ospeli_setup_suggest, rules in
// core/setup.js): rule-based example settings, no AI. Each answer is a link, so the browser's Back
// goes back one question, and a link with all three answers (sent by a colleague) opens on Ready.
// Only a person's tap on "Open my first page" sets anything (the shell's setUp).
import { h, setKids } from './ui.js';
import { OWN_DEFAULTS, OWN_STEPS, HOURS, WAIT_LIMIT_PICKS, MAX_SITES, MAX_CLINICS, MAX_NAME, stepProblem } from '../core/own-site.js';

// The DOM's own append() writes a null as the word "null" (issue #28): leave nulls out.
const put = (box, ...kids) => box.append(...kids.filter((k) => k != null && k !== false));

// Whether a question was answered on this page since the app was opened: if not, and all three
// answers are here, the person came by a link someone sent.
let asked = false;

const STEPS = ['place', 'department', 'role'];

// What a person entered on this phone, which loading another site would remove (Adoption lead,
// 5 Dec 2026: never with one tap). Walks and maps by count; anything else a person recorded, as
// "other entries". null when there is nothing.
const SETTINGS = ['role.changed', 'department.changed', 'setup.finished', 'data.synthetic-loaded', 'data.reset'];
async function heldOnPhone(ctx) {
  const walks = ((await ctx.core.getMeta('process-walks', null))?.walks || []).length;
  const maps = ((await ctx.core.getMeta('process-maps', null))?.maps || []).length;
  const other = (await ctx.core.auditLog()).some((a) => a.actorType === 'human' && !SETTINGS.includes(a.action) && !/^(walk|map)/.test(a.action));
  const parts = [walks ? `${walks} walk${walks === 1 ? '' : 's'}` : null, maps ? `${maps} map${maps === 1 ? '' : 's'}` : null, other ? 'other entries' : null].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}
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
  if (ctx.rest[0] === 'own') { await renderOwn(box, ctx); return; }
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
      s.step === 'place' ? h('p', { class: 'welcome-own-offer' }, h('a', { class: 'btn btn-ghost', href: '#/welcome/own', 'data-test': 'welcome-own' }, 'Set up your own clinic')) : null,
      s.step === 'department' && s.later ? h('p', { class: 'meta', 'data-test': 'welcome-later' }, s.later) : null,
      h('p', { class: 'welcome-foot' }, back));
    return;
  }

  // Ready.
  const byLink = !asked;
  const gen = await Promise.resolve(ctx.core.getMeta('generator')).catch(() => null);
  const have = gen?.example || 'hospital';
  const swap = have !== s.place.id;
  const held = swap ? await heldOnPhone(ctx) : null;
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
    if (ask) { ask.hidden = false; go.hidden = true; ask.querySelector('button').focus(); return; }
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

// Pilot pack P23 (ospeli/ospeli#360): "Set up your own clinic", in four short steps. Only the site
// names, the opening hours, the clinic list and the long-wait limit; the times and the limit come
// filled in, so a person types the names and taps Next. What is typed stays in this page (Back keeps
// it) and goes nowhere until Finish, a person's own tap (the shell's setUpOwn). No AI.
let own = null;
const fresh = () => ({ ...OWN_DEFAULTS, sites: [...OWN_DEFAULTS.sites], clinics: [...OWN_DEFAULTS.clinics] });
const TITLE = { sites: 'Your sites', hours: 'Opening hours', clinics: 'Your clinics', limit: 'Long-wait limit' };

async function renderOwn(box, ctx) {
  own ||= { answers: fresh(), step: 0 };
  own.step = 0;
  const gen = await Promise.resolve(ctx.core.getMeta('generator')).catch(() => null);
  const now = gen?.hospital || 'the example site';
  const a = own.answers;
  const names = (key, max, word, test) => {
    const list = h('div', { class: 'own-names' });
    const fill = () => setKids(list, a[key].map((v, i) => h('label', { class: 'own-field' },
      h('span', {}, `${word} ${i + 1}`),
      h('input', { type: 'text', value: v, maxlength: String(MAX_NAME), autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'next',
        'data-test': test, 'data-n': String(i + 1), oninput: (e) => { a[key][i] = e.currentTarget.value; } }))));
    fill();
    const more = a[key].length < max ? h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': `${test}-more`, onclick: () => {
      a[key].push(''); fill(); if (a[key].length >= max) more.remove();
      [...list.querySelectorAll('input')].at(-1)?.focus();
    } }, `Add another ${word.toLowerCase()}`) : null;
    return [list, more];
  };
  const clock = (key, label, test) => h('label', { class: 'own-field' }, h('span', {}, label),
    h('select', { 'data-test': test, onchange: (e) => { a[key] = e.currentTarget.value; } }, HOURS.map((t) => h('option', { value: t, selected: t === a[key] }, t))));
  const body = {
    sites: () => [h('p', {}, 'The name of each place where you run clinics. Leave a box empty if you have fewer.'), ...names('sites', MAX_SITES, 'Site', 'own-site')],
    hours: () => [h('p', {}, 'When your clinics run. Each clinic runs at every site, every day, within these hours.'),
      h('div', { class: 'own-hours' }, clock('open', 'Opens', 'own-open'), clock('close', 'Closes', 'own-close')),
      h('p', { class: 'meta' }, 'A day\'s clinic can be cancelled on Clinic day.')],
    clinics: () => [h('p', {}, 'The clinics you run, by the name your patients know. Leave a box empty if you have fewer.'), ...names('clinics', MAX_CLINICS, 'Clinic', 'own-clinic')],
    limit: () => {
      const picks = h('div', { class: 'own-picks', role: 'group', 'aria-label': 'Long-wait limit' }, WAIT_LIMIT_PICKS.map((m) => h('button', {
        type: 'button', class: 'chip-btn own-pick', 'data-test': 'own-limit', 'data-minutes': String(m), 'aria-pressed': String(m === a.waitLimitMinutes),
        onclick: (e) => { a.waitLimitMinutes = m; for (const b of picks.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); } }, `${m} min`)));
      const list = (xs) => xs.map((x) => x.trim()).filter(Boolean).join(', ');
      return [h('p', {}, 'How long a wait counts as a long wait at your clinics. Setup only records it; it switches nothing on. A courtesy measure, not triage.'), picks,
        h('p', { class: 'meta' }, '30 minutes is an example setting, not a standard. Change it later on Clinic day.'),
        h('p', { class: 'welcome-note', 'data-test': 'own-summary' }, `Sites: ${list(a.sites)}. Open ${a.open} to ${a.close}, every day. Clinics: ${list(a.clinics)}, at every site.`)];
    },
  };
  const draw = async () => {
    const id = OWN_STEPS[own.step];
    const last = own.step === OWN_STEPS.length - 1;
    const said = h('p', { class: 'welcome-note welcome-warn', role: 'alert', 'data-test': 'own-error', hidden: true });
    const next = async (btn) => {
      const p = stepProblem(id, a);
      if (p) { said.hidden = false; said.textContent = p; return; }
      if (!last) { own.step += 1; await draw(); box.querySelector('h1')?.focus(); return; }
      btn.disabled = true; btn.textContent = 'Setting up…';
      try { if (await ctx.setUpOwn(a)) own = null; else { btn.disabled = false; btn.textContent = 'Finish'; said.hidden = false; said.textContent = 'Leave practice first: practice saves nothing.'; } } catch (err) { btn.disabled = false; btn.textContent = 'Finish'; throw err; }
    };
    const held = last ? await heldOnPhone(ctx) : null;
    const ask = held ? h('div', { class: 'welcome-note welcome-warn', role: 'alert', 'data-test': 'own-confirm', hidden: true },
      h('p', {}, `This removes ${held} from this phone. To keep them, export first under Me, Data and audit.`),
      h('p', { class: 'welcome-actions' },
        h('button', { type: 'button', class: 'btn', 'data-test': 'own-replace', onclick: (e) => next(e.currentTarget) }, 'Replace and finish'),
        h('a', { class: 'btn btn-ghost', href: '#/me', 'data-test': 'own-keep' }, 'Keep this phone as it is'))) : null;
    const go = h('button', { type: 'button', class: 'btn welcome-go', 'data-test': last ? 'own-finish' : 'own-next', onclick: (e) => {
      if (last && ask) { if (stepProblem(id, a)) return next(e.currentTarget); ask.hidden = false; go.hidden = true; ask.querySelector('button').focus(); return; }
      return next(e.currentTarget);
    } }, last ? 'Finish' : 'Next');
    const back = own.step === 0 ? h('a', { class: 'btn btn-ghost welcome-back', href: '#/me', 'data-test': 'own-not-now' }, 'Not now')
      : h('button', { type: 'button', class: 'btn btn-ghost welcome-back', 'data-test': 'own-back', onclick: async () => { own.step -= 1; await draw(); box.querySelector('h1')?.focus(); } }, 'Back');
    setKids(box,
      h('p', { class: 'welcome-count', 'data-test': 'own-count' }, `${own.step + 1} of ${OWN_STEPS.length}`),
      h('h1', { tabindex: '-1' }, TITLE[id]),
      ctx.core.practice ? h('p', { class: 'welcome-note welcome-warn', 'data-test': 'own-practice' }, 'You are in practice, which saves nothing. Leave practice to set up your own clinic.') : null,
      body[id](),
      said,
      last ? h('p', { class: 'welcome-note', 'data-test': 'own-swap' }, `Finish replaces ${now} on this phone with your own sites and clinics, and opens the clinic queue. Everything stays on this phone.`) : null,
      h('p', { class: 'welcome-actions' }, go),
      ask,
      h('p', { class: 'welcome-foot' }, back));
  };
  await draw();
}
