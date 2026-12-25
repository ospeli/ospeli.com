// Welcome setup, slice 1: three questions set up this phone for one person, with nothing typed.
// Kind of place, where you work, your job; then one button opens that job's first page.
// The questions and their options come from one read command (ospeli_setup_suggest, rules in
// core/setup.js): rule-based example settings, no AI. Each answer is a link, so the browser's Back
// goes back one question, and a link with all three answers (sent by a colleague) opens on Ready.
// Only a person's tap on "Open my first page" sets anything (the shell's setUp).
import { h } from './ui.js';
import { roleById, POLYCLINIC_ROLES, PILOT_ROLES } from '../core/model.js';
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
  // Pilot pack P23 (#360): a clinic's own setup, in four steps beside the example's three questions.
  if (ctx.rest[0] === 'own') return renderOwn(box, ctx, ctx.rest[1]);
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
      s.step === 'place' ? h('div', { class: 'welcome-note own-offer' }, h('p', {}, 'Setting up Ospeli for your own clinic?'),
        h('a', { class: 'btn', href: '#/welcome/own', 'data-test': 'welcome-own' }, 'Set up your own clinic')) : null,
      s.step === 'department' && s.later ? h('p', { class: 'meta', 'data-test': 'welcome-later' }, s.later) : null,
      // No dead end (ospeli/ospeli#322): some jobs are in no list here yet; every job is under Me.
      h('p', { class: 'welcome-foot' }, back, n > 0 ? h('a', { class: 'btn btn-ghost', href: '#/me', 'data-test': 'welcome-not-here' }, 'My job is not in this list') : null));
    return;
  }

  // Ready.
  const byLink = !asked;
  const gen = await Promise.resolve(ctx.core.getMeta('generator')).catch(() => null);
  const have = gen?.example || 'hospital';
  // What a person entered on this phone, which loading the other example site would remove (Adoption
  // lead, 5 Dec 2026: never with one tap). Walks and maps by count; anything else a person recorded, as "other entries".
  const ownSite = await Promise.resolve(ctx.core.getMeta('own-site', null)).catch(() => null);
  const swap = ownSite ? true : have !== s.place.id;
  const held = swap ? await heldOnPhone(ctx) : null;
  const was = ownSite?.name || gen?.hospital || 'the example site';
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
    h('p', {}, `This removes ${held} from this phone. To keep them, export first under Me, Data and audit. Walks are not in this export; use the walks file or Download CSV.`), // #452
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
      ? `Anything entered on this phone before will be replaced (${held}). This loads ${s.place.site} in place of ${was}. Example data only.`
      : `Loads ${s.place.site} in place of ${was}. Example data only.`) : null,
    h('p', { class: 'welcome-actions' }, go, send),
    ask,
    said,
    byLink ? h('p', {}, h('a', { class: 'btn btn-ghost', href: path(s.place.id, s.department.id), 'data-test': 'welcome-change' }, 'Not your job? Change it')) : null,
    h('p', { class: 'meta', 'data-test': 'welcome-install' }, 'To keep Ospeli on this phone: open the browser menu, then "Add to Home screen".'),
    h('p', { class: 'meta' }, `Change your job at any time under Me. ${s.basis}`),
    byLink ? null : h('p', { class: 'welcome-foot' }, h('a', { class: 'btn btn-ghost welcome-back', href: path(s.place.id, s.department.id), 'data-test': 'welcome-back' }, 'Back')));
}

// What a person entered on this phone, which loading another site would remove (Adoption lead,
// 5 Dec 2026: never with one tap). Walks and maps by count; anything else a person recorded (a
// clinic's own setup included), as "other entries". Everyday entries on an example site (a job started,
// a bed step) leave no row in the trail, so they are counted from the event log (ospeli/ospeli#320).
// null when there is nothing.
// An export takes nothing in: it is the step the warning itself recommends (Adoption lead, 6 Dec 2026).
const SETTINGS = ['role.changed', 'department.changed', 'setup.finished', 'data.synthetic-loaded', 'data.reset', 'data.exported'];
// On a phone holding the example, its own walks and maps (Example Polyclinic's month, pilot pack P21,
// #358: made with the example, never tapped on this phone) are example data like its events, so
// only those a person walked or changed here count: the ones this phone's trail names.
export async function heldOnPhone(ctx) {
  const [rawWalks, rawMaps, trail, example] = await Promise.all([ctx.core.getMeta('process-walks', null), ctx.core.getMeta('process-maps', null),
    ctx.core.auditLog(), ctx.core.getMeta('synthetic', null)]);
  const human = trail.filter((a) => a.actorType === 'human');
  const walkedHere = new Set(human.filter((a) => /^walk/.test(a.action)).map((a) => a.target));
  const mappedHere = new Set(human.flatMap((a) => (/^map/.test(a.action) ? [a.target] : a.action === 'walk.finished' ? [a.detail?.mapId] : [])));
  const walks = (rawWalks?.walks || []).filter((w) => example !== true || walkedHere.has(w.id)).length;
  const maps = (rawMaps?.maps || []).filter((m) => example !== true || mappedHere.has(m.id)).length;
  const other = human.some((a) => !SETTINGS.includes(a.action) && !/^(walk|map)/.test(a.action));
  // While a first open is still storing the example site, nobody can have entered anything (the core
  // holds every write until it is stored), and its load row is not in the trail yet: count none.
  const stored = await Promise.race([ctx.core.historyStored().then(() => true), new Promise((r) => { setTimeout(r, 0, false); })]);
  const made = example === true && stored ? entriesMade({ eventCount: await ctx.core.eventCount(), audit: trail }) : 0;
  const parts = [walks ? `${walks} walk${walks === 1 ? '' : 's'}` : null, maps ? `${maps} map${maps === 1 ? '' : 's'}` : null, made ? `${made} ${made === 1 ? 'entry' : 'entries'}` : null, other && !made ? 'other entries' : null].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

// ---- Pilot pack P23 (ospeli/ospeli#360): a clinic's own setup ----
// Four steps, one question each: the site names, the opening hours, the clinics, the long-wait
// limit. Each answer starts at a sensible default (core/own-setup.js), so accepting them is Next,
// Next, Next, Finish. Each step is its own address, so the browser's Back goes back one step; the
// answers are kept on this page while the app is open. Nothing is written until "Finish setup".
let own = null;
let ownOpen = new Set(); // the clinics whose "Change days and times" is open (lower-case names)
// #420 (r12): who uses this phone after setup. null: the role it has now (a desk phone keeps its own);
// 'outpatient-manager': the clinic lead's own phone, one tap on the last step.
let ownPhoneRole = null;
const OWN_TITLE = {
  sites: 'What are your sites called?',
  hours: 'When are you open?',
  clinics: 'Which clinics do you run?',
  limit: 'When should the front desk check in with someone waiting?',
};
// #420 (r12): "Who uses this phone?" on the last step. The phone's role now is picked (a front desk or
// nurse phone taps nothing); the clinic lead taps once to finish as the Outpatient manager, who writes the
// monthly report's action sentence. Not asked when the phone is already the lead's, or has no clinic role
// (it finishes as the Outpatient manager, as before). Any phone can change it later under Me.
const LEAD = 'outpatient-manager';
function phoneRole(ctx, roles = POLYCLINIC_ROLES) {
  const now = roles.includes(ctx.role) ? ctx.role : LEAD;
  if (now === LEAD) { ownPhoneRole = null; return null; }
  if (ownPhoneRole !== LEAD) ownPhoneRole = null;
  const pick = (role, label) => h('button', { type: 'button', class: 'own-chip', 'data-test': 'own-phone-role', 'data-role': role,
    'aria-pressed': String((ownPhoneRole || now) === role), onclick: (e) => {
      ownPhoneRole = role === now ? null : role;
      for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
    } }, label);
  return h('div', { class: 'own-phone', 'data-test': 'own-phone' },
    h('h2', { class: 'own-h2', id: 'own-phone-h' }, 'Who uses this phone?'),
    h('div', { class: 'own-chips', role: 'group', 'aria-labelledby': 'own-phone-h' },
      pick(now, `${roleById(now).name}, as now`),
      pick(LEAD, `The clinic lead (${roleById(LEAD).name})`)),
    h('p', { class: 'meta' }, 'The lead writes the monthly report. Desk and nurse phones keep their role. Change it later under Me.'));
}
// `page`: the Welcome page's own box, which a step drawn again (a site added or removed) replaces.
async function renderOwn(box, ctx, stepId, page = box) {
  const o = await import('../core/own-setup.js');
  if (!own) own = o.ownDefaults();
  const step = o.OWN_STEPS.includes(stepId) ? stepId : 'sites';
  const n = o.OWN_STEPS.indexOf(step);
  const go = (to) => { location.hash = `#/welcome/own/${to}`; };
  const err = h('p', { class: 'welcome-note welcome-warn', role: 'alert', 'data-test': 'own-error', hidden: true });
  const refuse = (words) => { err.hidden = false; err.textContent = words; };
  // #478: where the name check is only unsure, one tap answers "it is a place, not a person" (kept with
  // the set-up, so it is in the trail) and the step goes on. A titled name, a number or a date has no button.
  // The button's own box carries `hidden` (a .btn's display would show a hidden button).
  const place = h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'own-is-place', onclick: () => {
    own = o.ownSayPlace(own, place.dataset.name); placeBox.hidden = true; err.hidden = true; next.click();
  } });
  const placeBox = h('p', { class: 'own-place', hidden: true }, place);
  const offerPlace = (name) => { placeBox.hidden = !name; if (name) { place.dataset.name = name; place.textContent = `"${name}" is a place, not a person`; place.scrollIntoView({ block: 'nearest' }); } };
  // Drawn afresh off the page, then swapped in, so the page never shows empty between the two.
  const redraw = async () => { const fresh = h('div'); await renderOwn(fresh, ctx, step, page); page.replaceChildren(...fresh.childNodes); };
  // An earlier step's answer that no longer fits (the address typed by hand): back to that step.
  const earlier = o.OWN_STEPS.slice(0, n).find((x) => o.ownProblem(own, x));
  if (earlier) { go(earlier); return; }
  const next = h('button', { type: 'button', class: 'btn welcome-go', 'data-test': step === 'limit' ? 'own-finish' : 'own-next', onclick: async (e) => {
    const problem = o.ownProblem(own, step);
    if (problem) { refuse(problem); offerPlace(o.ownUnsureName(own, step)); return; }
    offerPlace(null);
    if (step !== 'limit') { go(o.OWN_STEPS[n + 1]); return; }
    if (ask && ask.hidden) { ask.hidden = false; e.currentTarget.hidden = true; ask.querySelector('button').focus(); return; }
    finish(e.currentTarget);
  } }, step === 'limit' ? 'Finish setup' : 'Next');
  const finish = async (btn) => {
    btn.disabled = true; btn.textContent = 'Setting up…';
    let done = false;
    try { done = await ctx.setUpOwn(own, { phoneRole: ownPhoneRole }); } catch (err2) { btn.disabled = false; btn.textContent = 'Finish setup'; refuse(err2.message); return; }
    if (!done) { btn.disabled = false; btn.textContent = 'Finish setup'; refuse('Practice is on, so nothing can be set up. Leave practice under Me first.'); }
  };
  const back = n === 0 ? h('a', { class: 'btn btn-ghost welcome-back', href: '#/home', 'data-test': 'own-not-now' }, 'Not now')
    : h('a', { class: 'btn btn-ghost welcome-back', href: `#/welcome/own/${o.OWN_STEPS[n - 1]}`, 'data-test': 'own-back' }, 'Back');
  const toggle = (attrs, label, pressed, onTap) => h('button', { type: 'button', class: 'own-chip', 'aria-pressed': String(pressed), ...attrs,
    onclick: (e) => { onTap(); const now = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', String(now)); err.hidden = true; } }, label);
  // A clinic's own days, times and sites (#401), kept by its name while the setup is open.
  const key = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const times = () => (own.clinicTimes ||= {});
  const timesOf = (name) => Object.entries(times()).find(([k]) => key(k) === key(name))?.[1] || null;
  const startTimes = (name) => { if (!timesOf(name)) times()[key(name)] = { days: [...own.days], from: own.opens, to: own.closes, sites: own.sites.map((_, j) => j) }; };
  const renameTimes = (was, now) => {
    const t = timesOf(was);
    if (!t || key(was) === key(now)) return;
    for (const k of Object.keys(times())) if (key(k) === key(was)) delete times()[k];
    times()[key(now)] = t;
    if (ownOpen.delete(key(was))) ownOpen.add(key(now));
  };
  // A clinic taken off: its own times go with it.
  const forget = (name) => { for (const k of Object.keys(times())) if (key(k) === key(name)) delete times()[k]; ownOpen.delete(key(name)); };
  // A site removed: the clinics' site numbers after it move up by one.
  const shiftSites = (gone) => { for (const t of Object.values(own.clinicTimes || {})) t.sites = t.sites.filter((j) => j !== gone).map((j) => (j > gone ? j - 1 : j)); };
  const timesPanel = (i, when) => {
    const name = own.clinics[i];
    const t = timesOf(name);
    const said = () => { when.textContent = o.ownClinicWhen(own, own.clinics[i]); err.hidden = true; };
    const time = (id, label, k) => h('div', { class: 'own-time' }, h('label', { for: `${id}-${i}` }, label),
      h('input', { id: `${id}-${i}`, type: 'time', value: t[k], 'data-test': id, oninput: (e) => { t[k] = e.currentTarget.value; said(); } }));
    const shownDays = o.OWN_DAYS.filter(([k]) => own.days.includes(k) || t.days.includes(k));
    return h('div', { class: 'own-panel', id: `own-clinic-panel-${i}`, role: 'group', 'aria-label': `Days and times for ${key(name) ? name.trim() : `clinic ${i + 1}`}`, 'data-test': 'own-clinic-panel' },
      h('p', { class: 'own-panel-q' }, 'Which days?'),
      h('div', { class: 'own-chips', role: 'group', 'aria-label': 'Days this clinic runs' }, shownDays.map(([k, w]) => toggle({ 'data-test': 'own-clinic-day', 'data-day': String(k) }, w, t.days.includes(k),
        () => { t.days = t.days.includes(k) ? t.days.filter((x) => x !== k) : [...t.days, k].sort(); said(); }))),
      h('div', { class: 'own-times' }, time('own-clinic-from', 'From', 'from'), time('own-clinic-to', 'To', 'to')),
      own.sites.length > 1 ? [
        h('p', { class: 'own-panel-q' }, 'Which sites?'),
        h('div', { class: 'own-chips', role: 'group', 'aria-label': 'Sites this clinic runs at' }, own.sites.map((s, j) => toggle({ 'data-test': 'own-clinic-site', 'data-site': String(j) }, s.trim() || `Site ${j + 1}`, t.sites.includes(j),
          () => { t.sites = t.sites.includes(j) ? t.sites.filter((x) => x !== j) : [...t.sites, j].sort((a, b) => a - b); said(); }))),
      ] : null,
      h('p', {}, h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'own-clinic-times-reset', onclick: () => { forget(own.clinics[i]); redraw(); } }, 'Same as opening hours')));
  };
  let body; let ask = null;
  if (step === 'sites') {
    // #439: a phone takes the set-up from another phone's weekly file, so nothing is typed twice and a
    // slip in a name cannot cost that phone its week at the combine. Read only; nothing is written
    // until "Finish setup" on the last step, where the long-wait choice is still the person's.
    const fromFile = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', hidden: true, 'data-test': 'own-from-file',
      onchange: async (e) => {
        const input = e.currentTarget;
        const f = input.files?.[0];
        input.value = '';
        if (!f) return;
        const { setupFromFile, SETUP_FILE_REFUSED } = await import('../core/setup-file.js');
        let text;
        try { text = await f.text(); } catch { refuse(`${SETUP_FILE_REFUSED} The file could not be read.`); return; }
        const got = setupFromFile(text);
        if (got.error) { refuse(`${SETUP_FILE_REFUSED} ${got.error}`); return; }
        // #479: the other phone's long-wait limit is picked here too (one site, one limit); the person may change it.
        own = { ...got.answers, waitLimit: got.waitLimit ?? got.answers.waitLimit, offsetMinutes: got.offsetMinutes, limitFromFile: true };
        ownOpen = new Set();
        go('limit');
      } });
    body = [
      h('div', { class: 'welcome-note own-from', 'data-test': 'own-from' },
        h('p', {}, 'Another phone at your clinic already set up? Take its set-up from its weekly file, so the names are the same on every phone.'),
        h('p', {}, h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'own-from-pick', onclick: () => fromFile.click() }, 'Take the set-up from a weekly file'), fromFile)),
      h('p', {}, 'One line for each place where patients come. Change the names to the ones people use.'),
      h('div', { class: 'own-sites' }, own.sites.map((name, i) => h('div', { class: 'own-site' },
        h('label', { for: `own-site-${i}` }, `Site ${i + 1}`),
        h('div', { class: 'own-site-row' },
          h('input', { id: `own-site-${i}`, type: 'text', value: name, maxlength: '60', autocomplete: 'off', 'data-test': 'own-site-name',
            oninput: (e) => { own.sites[i] = e.currentTarget.value; err.hidden = true; } }),
          own.sites.length > 1 ? h('button', { type: 'button', class: 'btn btn-ghost own-remove', 'data-test': 'own-site-remove', 'aria-label': `Remove site ${i + 1}`,
            onclick: () => { own.sites.splice(i, 1); shiftSites(i); redraw(); } }, 'Remove') : null)))),
      own.sites.length < o.OWN_MAX_SITES ? h('p', {}, h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'own-add-site',
        onclick: async () => { own.sites.push(''); await redraw(); page.querySelector(`#own-site-${own.sites.length - 1}`)?.focus(); } }, 'Add a site')) : null,
    ];
  } else if (step === 'hours') {
    const time = (id, label, key) => h('div', { class: 'own-time' }, h('label', { for: id }, label),
      h('input', { id, type: 'time', value: own[key], 'data-test': id, oninput: (e) => { own[key] = e.currentTarget.value; err.hidden = true; } }));
    body = [
      h('p', {}, 'The same hours at every site. Each clinic runs in these hours, unless you give it its own on the next step.'),
      h('div', { class: 'own-chips', role: 'group', 'aria-label': 'Days open' }, o.OWN_DAYS.map(([k, w]) => toggle({ 'data-test': 'own-day', 'data-day': String(k) }, w, own.days.includes(k),
        () => { own.days = own.days.includes(k) ? own.days.filter((x) => x !== k) : [...own.days, k].sort(); }))),
      h('div', { class: 'own-times' }, time('own-opens', 'Opens', 'opens'), time('own-closes', 'Closes', 'closes')),
    ];
  } else if (step === 'clinics') {
    // The site's own clinic names, typed (#360); the example's names as quick picks beside them.
    const has = (name) => own.clinics.some((x) => x.trim().toLowerCase() === name.toLowerCase());
    // A quick pick is ticked while its name is in the list, typed or picked.
    const marks = () => { for (const c of page.querySelectorAll('[data-test="own-clinic"]')) c.setAttribute('aria-pressed', String(has(o.OWN_CLINICS.find((x) => x.id === c.dataset.clinic).name))); };
    body = [
      h('p', {}, 'One line for each clinic, in the words people use. Every site runs these clinics in opening hours. If a clinic runs on fewer days, for fewer hours or at one site, change its days and times.'),
      h('div', { class: 'own-sites' }, own.clinics.map((name, i) => {
        const when = h('p', { class: 'own-when', 'data-test': 'own-clinic-when', id: `own-clinic-when-${i}` }, o.ownClinicWhen(own, name));
        const opened = ownOpen.has(key(name));
        return h('div', { class: 'own-site', 'data-test': 'own-clinic-row' },
          h('label', { for: `own-clinic-${i}` }, `Clinic ${i + 1}`),
          h('div', { class: 'own-site-row' },
            h('input', { id: `own-clinic-${i}`, type: 'text', value: name, maxlength: '60', autocomplete: 'off', 'data-test': 'own-clinic-name',
              oninput: (e) => { renameTimes(own.clinics[i], e.currentTarget.value); own.clinics[i] = e.currentTarget.value; err.hidden = true; marks(); } }),
            h('button', { type: 'button', class: 'btn btn-ghost own-remove', 'data-test': 'own-clinic-remove', 'aria-label': `Remove clinic ${i + 1}`,
              onclick: () => { forget(own.clinics[i]); own.clinics.splice(i, 1); redraw(); } }, 'Remove')),
          when,
          h('p', { class: 'own-when-act' }, h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'own-clinic-times', 'aria-expanded': String(opened),
            'aria-controls': `own-clinic-panel-${i}`, 'aria-describedby': `own-clinic-when-${i}`, onclick: () => {
              const k = key(own.clinics[i]);
              if (ownOpen.has(k)) ownOpen.delete(k); else { ownOpen.add(k); startTimes(own.clinics[i]); }
              redraw();
            } }, opened ? 'Done' : 'Change days and times')),
          opened ? timesPanel(i, when) : null);
      })),
      own.clinics.length < o.OWN_MAX_CLINICS ? h('p', {}, h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'own-add-clinic',
        onclick: async () => { own.clinics.push(''); await redraw(); page.querySelector(`#own-clinic-${own.clinics.length - 1}`)?.focus(); } }, 'Add a clinic')) : null,
      h('p', { class: 'meta' }, 'Or tap a common one to add it or take it off:'),
      h('div', { class: 'own-list', role: 'group', 'aria-label': 'Common clinics' }, o.OWN_CLINICS.map((c) => h('button', { type: 'button', class: 'own-chip',
        'aria-pressed': String(has(c.name)), 'data-test': 'own-clinic', 'data-clinic': c.id, onclick: () => {
          if (has(c.name)) { forget(c.name); own.clinics = own.clinics.filter((x) => x.trim().toLowerCase() !== c.name.toLowerCase()); }
          else if (own.clinics.length < o.OWN_MAX_CLINICS) own.clinics = [...own.clinics.filter((x) => x.trim()), c.name];
          redraw();
        } }, c.name))),
    ];
  } else {
    const a = o.ownAnswers(own);
    const limitWords = (m) => (m == null ? 'Off' : `${m} min`); // #394: Off first, and the default
    const summary = h('dl', { class: 'own-summary', 'data-test': 'own-summary' },
      h('dt', {}, 'Sites'), h('dd', {}, a.sites.join(', ')),
      h('dt', {}, 'Open'), h('dd', {}, o.ownHoursWords(a)),
      h('dt', {}, 'Clinics'), h('dd', {}, a.clinics.map((c) => (a.clinicTimes?.[c] ? `${c} (${o.ownClinicWhen(a, c)})` : c)).join(', ')),
      h('dt', {}, 'Check in after'), h('dd', { 'data-test': 'own-summary-limit' }, limitWords(a.waitLimit)));
    const held = await heldOnPhone(ctx);
    ask = held ? h('div', { class: 'welcome-note welcome-warn', role: 'alert', 'data-test': 'own-confirm', hidden: true },
      h('p', {}, `This removes ${held} from this phone. To keep them, export first under Me, Data and audit. Walks are not in this export; use the walks file or Download CSV.`), // #452
      h('p', { class: 'welcome-actions' },
        h('button', { type: 'button', class: 'btn', 'data-test': 'own-replace', onclick: (e) => finish(e.currentTarget) }, 'Replace and finish setup'),
        h('a', { class: 'btn btn-ghost', href: '#/home', 'data-test': 'own-keep' }, 'Keep this phone as it is'))) : null;
    body = [
      h('p', {}, 'Off: no reminder on the clinic queue. Or pick minutes: "Check in with them" then shows beside a patient waiting this long. An example setting, not a standard: the clinic manager can change it on Clinic day.'),
      own.limitFromFile ? h('p', { class: 'welcome-note', 'data-test': 'own-limit-from-file' }, `Picked from the other phone's weekly file: ${limitWords(own.waitLimit)}. One site, one limit; change it only if this phone is for another site.`) : null,
      h('div', { class: 'own-chips', role: 'group', 'aria-label': 'Check in after' }, [o.OWN_LIMIT_OFF, ...[...o.OWN_LIMIT_PICKS.filter((m) => m != null), ...(o.OWN_LIMIT_PICKS.includes(own.waitLimit) ? [] : [own.waitLimit])].sort((x, y) => x - y)].map((m) => h('button', { type: 'button', class: 'own-chip', 'data-test': 'own-limit', 'data-minutes': m == null ? 'off' : String(m),
        'aria-pressed': String(m === own.waitLimit), onclick: (e) => {
          own.waitLimit = m;
          for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
          summary.querySelector('[data-test="own-summary-limit"]').textContent = limitWords(m);
        } }, limitWords(m)))),
      phoneRole(ctx, o.OWN_PILOT ? PILOT_ROLES : POLYCLINIC_ROLES),
      h('h2', { class: 'own-h2' }, 'Your setup'),
      summary,
      h('p', { class: 'welcome-note', 'data-test': 'own-replaces' }, held ? `This replaces everything on this phone (${held}).` : 'This replaces the example data on this phone.'),
    ];
  }
  put(box,
    h('p', { class: 'welcome-count', 'data-test': 'own-count' }, `Step ${n + 1} of ${o.OWN_STEPS.length}`),
    h('h1', { 'data-test': 'own-step', 'data-step': step }, OWN_TITLE[step]),
    ...body,
    err,
    placeBox,
    h('p', { class: 'welcome-actions' }, next),
    ask,
    n === 0 ? h('p', { class: 'own-try' }, h('span', { class: 'meta' }, 'Just looking? '), h('a', { class: 'btn btn-ghost', href: '#/welcome', 'data-test': 'own-try-example' }, 'Try the example instead')) : null,
    h('p', { class: 'welcome-foot' }, back));
}
