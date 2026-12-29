// Patient feedback: the screens. Four parts on one page address (#/feedback/<part>):
// quick  - log a complaint, concern or compliment in a few taps, and hand the device over for a
//          feedback card (five faces, a pick, an optional short note);
// queue  - open complaints and concerns by stage, owner role and reply due date, overdue first;
// record - one record's timeline and actions, with the buttons that move it on (#/feedback/record/<id>);
// themes - counts by theme and by service, compliments beside complaints, and the four KPIs.
// The role decides which part opens first. Every read and write is a command (ctx.run), the same
// one an agent would call. Typed text is always set as text.
import { percentOf } from '../../core/durations.js';
import { h, setKids, fmtTime, moduleStyle } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/command-registry.js';
import { proposalsCard } from '../proposals.js';
import { roleLabel, FOLLOW_UP_HOW, followUpDefault, CLINICAL_VIEW_ROLES } from './logic.js';
import { phoneOnItsOwn } from '../../core/site.js';
import { siteDate } from '../../core/site-clock.js';

const C = {
  log: 'ospeli_experience_complaint_log', queue: 'ospeli_experience_queue_list', get: 'ospeli_experience_record_get',
  update: 'ospeli_experience_record_update', action: 'ospeli_experience_action_set', themes: 'ospeli_experience_themes_get', guide: 'ospeli_experience_guide_set',
  date: 'ospeli_experience_reply_date_set', told: 'ospeli_experience_update_given', followed: 'ospeli_experience_follow_up_done',
};
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const whoCan = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const FIRST = { receptionist: 'quick', 'clinic-receptionist': 'quick', 'patient-liaison': 'queue', 'ward-nurse': 'queue', 'quality-lead': 'themes', 'ops-manager': 'queue', coo: 'themes' };
const PARTS = [['quick', 'Quick feedback', C.log], ['queue', 'Complaints queue', C.queue], ['themes', 'Themes board', C.themes]];
const ref = (id) => id.toUpperCase();
const day = (iso) => siteDate(iso, { day: 'numeric', month: 'short' }); // the site's day (#370)
// A site local day ('2026-12-14') in words, without moving it across midnight.
const dayOf = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// The card is a screen on a staff device, not a security boundary and not a separate sign-in: anyone
// holding the device can get back to the staff screen. A patient's own-phone link needs the site
// server and a restricted role (core work). The staff are told so in one plain line.
const NOT_A_LOCK = 'Stay close. The patient can get back to your screen.';
const HOLD_MS = 2000; // press and hold to go back to staff (example setting, not a standard)

// ---- the five faces: simple drawn shapes (not the logo), each with its word under it ----
const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...kids);
  return el;
};
// Paint comes from the module's style sheet (the shell's colour variables): .fbf-bg-<n> is the face,
// .fbf-ink the eyes and mouth.
const MOUTH = ['', 'M15 35 Q24 25 33 35', 'M16 33 Q24 28.5 32 33', 'M16 32 H32', 'M16 29.5 Q24 36 32 29.5', 'M14 28 Q24 41 34 28 Z'];
function faceSvg(n) {
  const line = { class: 'fbf-line', fill: 'none', 'stroke-width': 3.2, 'stroke-linecap': 'round' };
  return svg('svg', { viewBox: '0 0 48 48', 'aria-hidden': 'true', focusable: 'false', class: 'fbf' },
    svg('circle', { cx: 24, cy: 24, r: 22, class: `fbf-bg fbf-bg-${n}`, 'stroke-width': n === 3 ? 2 : 0 }),
    n === 1 ? svg('path', { d: 'M13 15 L20 17.5 M35 15 L28 17.5', ...line, 'stroke-width': 2.6 }) : '',
    svg('circle', { cx: 17, cy: 21, r: 2.8, class: 'fbf-ink' }), svg('circle', { cx: 31, cy: 21, r: 2.8, class: 'fbf-ink' }),
    svg('path', n === 5 ? { d: MOUTH[n], class: 'fbf-ink fbf-line', 'stroke-width': 2, 'stroke-linejoin': 'round' } : { d: MOUTH[n], ...line }));
}

export async function render(el, ctx) {
  await moduleStyle('feedback');
  el.classList.add('mod-feedback');
  // The shell moves the page's children into <main> and drops the page element itself, so the
  // module's class goes on a root of its own as well.
  const root = h('div', { class: 'mod-feedback', 'data-role': ctx.role });
  el.append(root);
  el = root;
  const head = (title, lead) => h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Patient feedback'), h('h1', {}, title), lead ? h('p', {}, lead) : null));
  if (!can(ctx.role, C.themes)) {
    el.append(head('Patient feedback'), h('div', { class: 'card notice', 'data-test': 'no-rights' },
      h('p', {}, `${roleById(ctx.role).name} does not use patient feedback. It is for: ${whoCan(C.themes)}.`)));
    return null;
  }
  let base;
  try { base = await ctx.run(C.themes, {}); } catch (err) {
    el.append(head('Patient feedback'), h('div', { class: 'card notice' }, h('p', {}, `Could not open patient feedback. ${err.message}`)));
    return null;
  }
  const opt = base.options;
  if (!opt.services.length) {
    el.append(head('Patient feedback'), h('div', { class: 'card notice' }, h('p', {}, 'No hospital is loaded on this device. ', h('a', { href: '#/data' }, 'Data and audit'), ' loads Example General Hospital.')));
    return null;
  }
  const names = {
    service: new Map(opt.services.map((s) => [s.id, s.name])), theme: new Map(opt.themes.map((t) => [t.id, t])),
    channel: new Map(opt.channels.map((c) => [c.id, c.name])), owner: new Map(opt.ownerRoles.map((r) => [r.id, r.name])),
  };
  const parts = PARTS.filter(([, , cmd]) => can(ctx.role, cmd));
  const wanted = ctx.rest[0] === 'record' && /^fb-\d{5}$/.test(ctx.rest[1] || '') ? 'record' : parts.find(([id]) => id === ctx.rest[0])?.[0];
  const part = wanted === 'record' && !can(ctx.role, C.get) ? parts[0][0] : wanted || (parts.some(([id]) => id === FIRST[ctx.role]) ? FIRST[ctx.role] : parts[0][0]);
  const tabs = h('nav', { class: 'fb-tabs', 'aria-label': 'Patient feedback' }, parts.map(([id, label]) => h('a', { href: `#/feedback/${id}`, 'aria-current': id === part || (part === 'record' && id === 'queue') ? 'page' : null, 'data-tab': id }, label)));
  // #405 r5: a phone set up for the site's own clinics holds no example hospital, so its empty card says so plainly.
  const ownHere = base.hasHistory ? false : await Promise.all(['generator', 'own-site'].map((k) => Promise.resolve(ctx.core?.getMeta?.(k, null)).catch(() => null)))
    .then(([gen, own]) => gen?.example === 'own' || Boolean(own)).catch(() => false);
  const empty = base.hasHistory ? null : h('p', { class: 'card notice fb-empty', 'data-test': 'no-history' }, ownHere
    ? 'No feedback is recorded on this device yet. New feedback is counted from the first one logged here.'
    : 'No feedback is recorded on this device yet. The example hospital on this device may have been made before this module; a fresh copy from Data and audit includes a month of example feedback. Everything here still works: new feedback is counted from now.');

  const props = proposalsCard(ctx, {
    match: (p) => p.command.startsWith('ospeli_experience_'),
    describe: (p) => {
      const i = p.input || {};
      if (p.command === C.log) return `Log a ${i.kind || 'record'}: ${names.service.get(i.serviceId) || i.serviceId}, ${names.theme.get(i.theme)?.name || i.theme || 'no theme'}`;
      if (p.command === C.update) return `${ref(String(i.recordId || ''))}: ${i.step}${i.ownerRole ? ` to ${names.owner.get(i.ownerRole) || i.ownerRole}` : ''}${i.outcome ? ` (${i.outcome})` : ''}`;
      if (p.command === C.action) return `${ref(String(i.recordId || ''))}: ${i.op === 'agree' ? 'agree an action' : `close ${i.actionId}`}`;
      return p.command;
    },
  });

  const box = h('div', { class: 'fb-body' });
  const titles = { quick: ['Quick feedback', 'Log a complaint, concern or compliment in a few taps, or hand the device over for a feedback card.'],
    queue: ['Complaints queue', 'Open complaints and concerns, overdue first.'], themes: ['Themes board', 'What feedback is about, by service and month, with compliments beside complaints.'],
    record: ['Response tracker', null] };
  el.append(...[head(...titles[part]), tabs, props.el, empty, box].filter(Boolean));
  const screen = { quick: quickScreen, queue: queueScreen, themes: themesScreen, record: recordScreen }[part];
  const view = await screen(box, ctx, { opt, names, base, recordId: ctx.rest[1] });
  await props.load();

  let t = null;
  const off = ctx.core.onChange(({ kind }) => {
    if (!['event', 'events', 'reset', 'proposals', 'meta'].includes(kind)) return;
    clearTimeout(t);
    t = setTimeout(() => { view.refresh?.(); props.load(); }, 120);
  });
  return () => { off(); clearTimeout(t); view.cleanup?.(); };
}

// A redraw (after a save, or when another tab or device changes the log) must not snap shut a
// disclosure the person opened, nor drop what they picked or typed and have not saved. `keep` false
// is for the draw straight after this screen's own save, when the form should start clean.
function keepState(root, keep, rebuild) {
  if (!keep) { rebuild(); return; }
  const open = new Set([...root.querySelectorAll('details[open][data-keep]')].map((d) => d.dataset.keep));
  const values = [...root.querySelectorAll('select[id], input[id], textarea[id]')].filter((e) => e.type !== 'radio' && e.type !== 'checkbox').map((e) => [e.id, e.value]);
  const active = root.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = active?.id ? `#${active.id}` : active?.tagName === 'SUMMARY' && active.parentElement?.dataset.keep ? `details[data-keep="${active.parentElement.dataset.keep}"] > summary` : null;
  rebuild();
  for (const d of root.querySelectorAll('details[data-keep]')) if (open.has(d.dataset.keep)) d.open = true;
  for (const [id, v] of values) {
    const e = root.querySelector(`#${CSS.escape(id)}`);
    if (!e || e.value === v || (e.tagName === 'SELECT' && ![...e.options].some((o) => o.value === v))) continue;
    e.value = v;
    e.dispatchEvent(new Event('change'));
  }
  if (focusKey) root.querySelector(focusKey)?.focus({ preventScroll: true });
}

// A KPI as a tile, with how it is counted one tap away.
function kpiTile(k) {
  const val = k.value == null ? '–' : k.unit === '%' ? `${k.value}%` : `${k.value} ${k.unit}`;
  const of = k.unit === '%' ? `${k.numerator} of ${k.denominator}` : `median of ${plural(k.denominator, 'complaint')}`;
  return h('div', { class: 'stat fb-kpi', 'data-kpi': k.id },
    h('b', { class: 'fb-kpi-value' }, val), h('span', { class: 'fb-kpi-name' }, k.name), h('span', { class: 'fb-kpi-of' }, k.denominator ? of : 'None in this period'),
    k.dayNote ? h('span', { class: 'fb-kpi-of', 'data-test': 'day-note' }, k.dayNote) : null,
    k.leftOutText ? h('span', { class: 'fb-kpi-of', 'data-test': 'left-out' }, k.leftOutText) : null,
    k.withoutClinicalText ? h('span', { class: 'fb-kpi-of', 'data-test': 'without-clinical' }, k.withoutClinicalText) : null,
    k.newDateText ? h('span', { class: 'fb-kpi-of', 'data-test': 'new-date' }, `${k.newDateText}. Counted above against the first date.`) : null,
    h('details', { class: 'fb-def', 'data-keep': `def-${k.id}` }, h('summary', {}, 'How it is counted'),
      h('p', {}, k.definition), h('p', {}, h('b', {}, 'Leaves out: '), k.leavesOut), h('p', {}, h('b', {}, 'Source: '), k.source), h('p', {}, k.targetText)));
}
const kpiRow = (kpis, label) => h('div', { class: 'fb-kpis', 'data-test': 'kpis' }, kpis.map(kpiTile), label ? h('p', { class: 'meta fb-kpi-note' }, label) : null);
// #350 item 3: follow-ups done by their date, as a count (a percentage only from 10).
const followUpLine = (f) => (f ? h('div', { class: 'fb-follow-measure', 'data-test': 'follow-up-measure' }, h('p', {}, h('b', {}, f.text), f.overdue ? ` · ${f.overdue} overdue` : ''),
  h('details', { class: 'fb-def', 'data-keep': 'def-follow-ups' }, h('summary', {}, 'How it is counted'), h('p', { class: 'meta' }, f.definition))) : null);

// Radio buttons drawn as large pills: one tap each, and they work with a keyboard and a screen reader.
function picks(name, items, { value, onpick, cls = '' } = {}) {
  const box = h('div', { class: `fb-picks ${cls}`, role: 'radiogroup' });
  for (const it of items) {
    const input = h('input', { type: 'radio', name, value: it.id, checked: it.id === value, 'data-test': `${name}-${it.id}` });
    input.addEventListener('change', () => onpick?.(it.id));
    box.append(h('label', { class: 'fb-pick' }, input, h('span', {}, h('b', {}, it.name), it.hint ? h('small', {}, it.hint) : null)));
  }
  return box;
}
const picked = (form, name) => form.querySelector(`input[name="${name}"]:checked`)?.value || null;
const serviceSelect = (id, opt, value) => {
  const sel = h('select', { id, 'data-test': id }, opt.services.map((s) => new Option(s.name, s.id)));
  if (value && opt.services.some((s) => s.id === value)) sel.value = value;
  return sel;
};
// The service a desk last used, remembered on this device only as a convenience.
const SERVICE_KEY = 'ospeli.feedback.service';
const lastService = () => { try { return localStorage.getItem(SERVICE_KEY); } catch { return null; } };
const keepService = (v) => { try { localStorage.setItem(SERVICE_KEY, v); } catch { /* private window: fine */ } };

// ---------------------------------------------------------------- quick feedback
async function quickScreen(box, ctx, { opt }) {
  const KIND_HINTS = { complaint: 'They want a formal reply', concern: 'A worry to sort out quickly', compliment: 'Something that went well' };
  const kinds = opt.kinds.filter((k) => k.id !== 'card').map((k) => ({ ...k, hint: KIND_HINTS[k.id] }));
  const ui = { busy: false };
  const form = h('form', { class: 'card fb-form', 'data-test': 'log-form', 'aria-labelledby': 'fb-log-h', novalidate: true });
  const svcSel = serviceSelect('fb-service', opt, lastService());
  svcSel.addEventListener('change', () => { keepService(svcSel.value); cardSvc.value = svcSel.value; numbers(); });
  const note = h('textarea', { id: 'fb-note', rows: 2, maxlength: opt.noteMax, 'data-test': 'fb-note', 'aria-describedby': 'fb-note-hint' });
  const count = h('span', { class: 'fb-count', 'aria-live': 'polite' }, `0 of ${opt.noteMax}`);
  note.addEventListener('input', () => { count.textContent = `${note.value.length} of ${opt.noteMax}`; });
  const clinical = h('input', { type: 'checkbox', id: 'fb-clinical', 'data-test': 'fb-clinical' });
  const resolved = h('input', { type: 'checkbox', id: 'fb-resolved', 'data-test': 'fb-resolved' });
  const when = h('input', { type: 'date', id: 'fb-when', 'data-test': 'fb-when' });
  const clinicalRow = h('label', { class: 'fb-check', for: 'fb-clinical' }, clinical, h('span', {}, 'It is about clinical care. Tick this to mark it. Ospeli tells no one: pass it to clinical review the way your site does. Write nothing about the care here.'));
  const resolvedRow = h('label', { class: 'fb-check', for: 'fb-resolved' }, resolved, h('span', {}, 'Sorted out on the spot (closes it now)'));
  // #340, #382: sorted out on the spot asks what was done, as one pick from the theme's own list (no
  // typing; the short note above stays for anything to add), and whether they left satisfied. "No"
  // keeps it open as a concern.
  const spotList = h('div', { 'data-test': 'fb-spot-picks' });
  const drawSpot = () => setKids(spotList, picked(form, 'fb-theme')
    ? picks('fb-spot', opt.spotDone[picked(form, 'fb-theme')] || opt.spotDone.other)
    : h('p', { class: 'fb-hint', 'data-test': 'fb-spot-theme-first' }, 'Pick what it was about first.'));
  const doneRow = h('div', { class: 'fb-done', hidden: true, 'data-test': 'fb-done' },
    h('fieldset', { class: 'fb-q' }, h('legend', {}, 'What was done?'), spotList),
    h('fieldset', { class: 'fb-q' }, h('legend', {}, 'Did they leave satisfied?'), picks('fb-satisfied', opt.leftSatisfied, { cls: 'fb-small-picks' }),
      h('p', { class: 'fb-hint' }, '"No" keeps it open as a concern, so it is followed up.')));
  const showDone = () => { doneRow.hidden = !resolved.checked; };
  resolved.addEventListener('change', showDone);
  const saveBtn = h('button', { class: 'btn fb-save', type: 'submit', 'data-cmd': C.log }, 'Save');
  const status = h('div', { class: 'fb-status', role: 'status', 'data-test': 'log-status' });
  const showKind = (k) => { clinicalRow.hidden = !(k === 'complaint' || k === 'concern'); resolvedRow.hidden = k !== 'concern'; if (clinicalRow.hidden) clinical.checked = false; if (resolvedRow.hidden) resolved.checked = false; showDone(); };
  form.append(
    h('h2', { id: 'fb-log-h' }, 'Log feedback'),
    h('fieldset', { class: 'fb-q' }, h('legend', {}, 'What is it?'), picks('fb-kind', kinds, { onpick: showKind, cls: 'fb-kinds' })),
    h('div', { class: 'fb-field' }, h('label', { for: 'fb-service' }, 'Which service'), svcSel),
    h('fieldset', { class: 'fb-q' }, h('legend', {}, 'What was it about?'), picks('fb-theme', opt.themes.map((t) => ({ id: t.id, name: t.name.replace(/ \(.*\)$/, '') })), { onpick: () => drawSpot() })),
    h('fieldset', { class: 'fb-q' }, h('legend', {}, 'How did it reach you?'), picks('fb-channel', opt.staffChannels, { value: 'in-person', cls: 'fb-small-picks' })),
    h('div', { class: 'fb-field' }, h('label', { for: 'fb-note' }, 'Short note (optional)'), note,
      h('p', { id: 'fb-note-hint', class: 'fb-hint' }, 'About the service or what happened, never who. No names, phone numbers or email addresses. ', count)),
    clinicalRow, resolvedRow, doneRow,
    h('details', { class: 'fb-when' }, h('summary', {}, 'Received on an earlier day?'), h('div', { class: 'fb-field' }, h('label', { for: 'fb-when' }, 'Date it reached the site'), when,
      h('p', { class: 'fb-hint' }, 'The due dates count from this date. Leave it empty for today.'))),
    h('div', { class: 'actions' }, saveBtn),
    status,
    h('p', { class: 'fb-hint' }, 'If they want a reply, take their contact details at the desk in the usual way. Ospeli does not keep names or contact details and sends nothing.'));
  showKind(null); drawSpot();

  async function send(extra = {}) {
    const kind = picked(form, 'fb-kind'); const theme = picked(form, 'fb-theme');
    if (!kind || !theme) { status.className = 'fb-status fb-bad'; setKids(status, h('p', {}, !kind ? 'Pick what it is: complaint, concern or compliment.' : 'Pick what it was about.')); return; }
    const input = { kind, channel: picked(form, 'fb-channel') || 'in-person', serviceId: svcSel.value, theme, ...extra };
    if (note.value.trim()) input.note = note.value.trim();
    if (clinical.checked) input.clinical = true;
    if (resolved.checked) {
      const spot = picked(form, 'fb-spot'); const left = picked(form, 'fb-satisfied');
      if (!spot || !left) { status.className = 'fb-status fb-bad'; setKids(status, h('p', { 'data-test': 'log-error' }, `Not saved. ${!spot ? 'What was done? Pick one.' : 'Did they leave satisfied? Pick Yes, Not sure or No.'}`)); return; }
      Object.assign(input, { resolvedNow: true, spotDone: spot, leftSatisfied: left });
    }
    if (when.value) {
      const t = new Date(`${when.value}T12:00`);
      input.receivedAt = (t > new Date() ? new Date() : t).toISOString();
    }
    ui.busy = true; saveBtn.disabled = true;
    try {
      const out = await ctx.run(C.log, input);
      const alone = await phoneOnItsOwn(ctx).catch(() => false);
      status.className = 'fb-status fb-ok';
      // In practice nothing is kept (#377, #381): the line says so first.
      const practising = document.documentElement.dataset.practice === 'on';
      setKids(status, h('p', {}, h('b', {}, practising ? `Practice: not saved. ${ref(out.recordId)} as a try. ` : `Saved: ${ref(out.recordId)}. `),
        `${opt.kinds.find((k) => k.id === kind).name}, ${serviceNames(opt).get(input.serviceId)}${out.stage === 'closed' ? ', closed as sorted out on the spot.' : input.leftSatisfied === 'no' ? `, kept open: they did not leave satisfied. Reply due by ${day(out.replyDueAt)} (example setting).` : out.replyDueAt ? `. Reply due by ${day(out.replyDueAt)} (example setting).` : '.'}`),
        h('p', {}, `If the person wants a reply, write ${ref(out.recordId)} on your contact note.`),
        // #443 (concern half): on a phone on its own (own set-up, no site link) the record stays here;
        // the weekly file carries walks and clinic taps only, so the lead's phone never gets it.
        alone ? h('p', { 'data-test': 'log-own-phone' }, 'This phone only: the site lead\'s phone does not get it. Tell the site lead in person or by phone.') : null);
      ctx.toast(`Saved ${ref(out.recordId)}`);
      form.querySelectorAll('input[name="fb-kind"], input[name="fb-theme"]').forEach((x) => { x.checked = false; });
      note.value = ''; count.textContent = `0 of ${opt.noteMax}`; clinical.checked = false; resolved.checked = false; when.value = '';
      form.querySelectorAll('input[name="fb-spot"], input[name="fb-satisfied"]').forEach((x) => { x.checked = false; }); drawSpot(); showKind(null);
      numbers();
    } catch (err) {
      status.className = 'fb-status fb-bad';
      if (err.detail?.confirm === 'notAName') {
        setKids(status, h('p', {}, `The note may hold a person's name ("${err.detail.looksLike}"). Write what happened, not who.`),
          h('div', { class: 'actions' },
            h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'not-a-name', onclick: () => send({ ...extra, notAName: true }) }, 'It is not a name. Save'),
            h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { setKids(status); note.focus(); } }, 'Change the note')));
      } else if (err.detail?.confirm === 'onePerson') {
        // #371: a room, a session or a job title in a Staff attitude note may point to one person. The person decides.
        setKids(status, h('div', { class: 'fb-one', role: 'group', 'aria-labelledby': 'fb-one-q', 'data-test': 'one-person' },
          h('p', { id: 'fb-one-q' }, h('b', {}, 'This may point to one person. Save anyway?')),
          h('p', {}, `The note names "${err.detail.pointsTo}". At a small clinic that can be one member of staff. Write about the service, not who.`),
          h('div', { class: 'actions' },
            h('button', { class: 'btn', type: 'button', 'data-test': 'one-person-save', onclick: () => send({ ...extra, onePerson: true }) }, 'Save anyway'),
            h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'one-person-change', onclick: () => { setKids(status); note.focus(); } }, 'Change it'))));
      } else setKids(status, h('p', { 'data-test': 'log-error' }, `Not saved. ${err.message}`));
    } finally { ui.busy = false; saveBtn.disabled = false; }
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); if (!ui.busy) send(); });

  // The hand-over card and this service's numbers.
  const cardSvc = serviceSelect('fb-card-service', opt, svcSel.value);
  cardSvc.addEventListener('change', () => { svcSel.value = cardSvc.value; keepService(cardSvc.value); numbers(); });
  const card = feedbackCard(ctx, opt, () => cardSvc.value);
  const handover = h('section', { class: 'card fb-handover', 'aria-labelledby': 'fb-ho-h', 'data-test': 'handover' },
    h('h2', { id: 'fb-ho-h' }, 'Feedback card for a patient or visitor'),
    h('p', { class: 'fb-hint' }, 'Five faces, one pick and an optional short note. No name is asked for. Under a minute.'),
    h('div', { class: 'fb-field' }, h('label', { for: 'fb-card-service' }, 'Card for which service'), cardSvc),
    h('button', { class: 'btn fb-big', type: 'button', 'data-test': 'hand-over', onclick: () => card.open() }, 'Hand over for a feedback card'),
    h('p', { class: 'fb-hint' }, NOT_A_LOCK));
  const nums = h('section', { class: 'card fb-numbers', 'aria-labelledby': 'fb-num-h', 'data-test': 'svc-numbers' });
  async function numbers() {
    let t;
    try { t = await ctx.run(C.themes, { serviceId: svcSel.value, format: 'short' }); } catch { return; }
    const x = t.totals;
    setKids(nums, h('h2', { id: 'fb-num-h' }, `${serviceNames(opt).get(svcSel.value)}: last 30 days`),
      h('div', { class: 'stats fb-stats' },
        h('div', { class: 'stat', 'data-n': 'cards' }, h('b', {}, x.cards), h('span', {}, 'Feedback cards')),
        h('div', { class: 'stat', 'data-n': 'good' }, h('b', {}, x.cards ? `${percentOf(x.cardsGood, x.cards)}%` : '–'), h('span', {}, `Good or very good (${x.cardsGood} of ${x.cards})`)),
        h('div', { class: 'stat', 'data-n': 'compliments' }, h('b', {}, x.compliments), h('span', {}, 'Compliments')),
        h('div', { class: 'stat', 'data-n': 'complaints' }, h('b', {}, x.complaints + x.concerns), h('span', {}, 'Complaints and concerns'))),
      h('p', { class: 'fb-hint' }, 'Counts of what was recorded, not a score of the service or of anyone in it.'));
  }
  setKids(box, h('div', { class: 'fb-quick' }, form, h('div', { class: 'fb-side' }, handover, nums)), card.el);
  // A reload while the card was out keeps the card (#122). The page is drawn off screen and put in
  // place by the shell, so the card opens on the first frame it is on the page, before it is shown.
  let frames = 0; // at most about ten seconds of frames, in case the page is never put in place
  const reopen = () => { if (!handedOver.get()) return; if (card.el.isConnected) card.open(); else if (++frames < 600) requestAnimationFrame(reopen); };
  reopen();
  await numbers();
  return { refresh: numbers, cleanup: () => card.close() };
}
const serviceNames = (opt) => new Map(opt.services.map((s) => [s.id, s.name]));

// A reload (pull down to refresh, the reload button) drew the staff screen with the card gone (#122).
// So "the card is handed over" is kept for this browser tab only, and only until the card closes
// through its own way out. It is a screen setting, not a record: no feedback is kept in it.
const HANDED_KEY = 'ospeli-feedback-card-out';
const handedOver = {
  get: () => { try { return sessionStorage.getItem(HANDED_KEY) === '1'; } catch { return false; } },
  set: (on) => { try { if (on) sessionStorage.setItem(HANDED_KEY, '1'); else sessionStorage.removeItem(HANDED_KEY); } catch { /* blocked: a reload shows the staff screen, as NOT_A_LOCK says */ } },
};

// The hand-over feedback card: a full-screen dialog on a staff device. Not a security boundary.
function feedbackCard(ctx, opt, serviceOf) {
  const dlg = h('dialog', { class: 'fb-card', 'aria-labelledby': 'fbc-h', 'data-test': 'card' });
  // The browser's back button or a back swipe must not drop a patient on the staff screen: the card
  // adds a history entry when it opens, and going back while it is open puts it back and asks the
  // staff question instead. Closing the card properly takes that entry away again.
  const onBack = () => { if (!dlg.open) return; history.pushState({ fbCard: true }, ''); s.leaving = true; draw(); dlg.querySelector('[data-test="card-exit-yes"]')?.focus(); };
  const s = { face: 0, theme: null, note: '', sent: null, leaving: false, ask: null, error: '', busy: false, holdNote: '' };
  let timer = null;
  // Escape would drop a patient back on the staff screen: the card leaves only through its own button.
  dlg.addEventListener('cancel', (e) => e.preventDefault());
  // The browser lets a page refuse "cancel" only once: a second Escape closed the card and left
  // the person holding the device on the staff screen (18 Nov). So Escape is stopped at the key,
  // and a card closed by anything but its own way out opens again at once.
  let leavingProperly = false;
  dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.preventDefault(); });
  // "close" arrives a moment after the card shut, so the mark is cleared here, not where it is set.
  dlg.addEventListener('close', () => { if (leavingProperly) { leavingProperly = false; return; } if (dlg.isConnected && !dlg.open) dlg.showModal(); });
  const fresh = () => Object.assign(s, { face: 0, theme: null, note: '', sent: null, leaving: false, ask: null, error: '', busy: false, holdNote: '' });
  // Back to the staff screen is a deliberate act (#122): press and hold for HOLD_MS, with a count.
  // A tap, or letting go early, keeps the card. Still not a lock: see NOT_A_LOCK.
  let hold = null;
  const say = (t) => { s.holdNote = t; const n = dlg.querySelector('[data-test="card-hold-note"]'); if (n) n.textContent = t; };
  const stopHold = (early) => {
    if (!hold) return;
    clearInterval(hold.tick); clearTimeout(hold.done); hold = null;
    if (early) say('Hold it for 2 seconds to go back to the staff screen. Until then the card stays.');
  };
  const startHold = () => {
    if (hold) return;
    const t0 = Date.now();
    say('Keep holding: 2');
    hold = {
      tick: setInterval(() => say(`Keep holding: ${Math.max(1, Math.ceil((HOLD_MS - (Date.now() - t0)) / 1000))}`), 250),
      done: setTimeout(() => { stopHold(false); s.holdNote = ''; close(); }, HOLD_MS),
    };
  };
  function holdButton() {
    const b = h('button', { class: 'btn fbc-hold', type: 'button', 'data-test': 'card-exit-yes' }, 'Yes: hold for 2 seconds');
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); startHold(); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => stopHold(true));
    b.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); startHold(); } });
    b.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') stopHold(true); });
    b.addEventListener('click', (e) => { e.preventDefault(); if (!hold) say('Hold it for 2 seconds to go back to the staff screen. Until then the card stays.'); });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  }
  function draw() {
    clearTimeout(timer);
    const svc = serviceNames(opt).get(serviceOf());
    const leave = s.leaving
      ? h('div', { class: 'fbc-leave', role: 'group', 'aria-label': 'Hand back to staff' },
        h('p', {}, 'Hand the device back to staff?'),
        h('div', { class: 'fbc-row' },
          holdButton(),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { s.leaving = false; draw(); } }, 'No, stay on the card')),
        h('p', { class: 'fbc-small', role: 'status', 'data-test': 'card-hold-note' }, s.holdNote || 'Staff: press and hold for 2 seconds.'))
      : h('button', { class: 'linkish fbc-staff', type: 'button', 'data-test': 'card-exit', onclick: () => { s.leaving = true; s.holdNote = ''; draw(); } }, 'Staff: back to the staff screen');
    if (s.sent) {
      setKids(dlg, h('div', { class: 'fbc-in fbc-thanks', 'data-test': 'card-thanks' },
        svg('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true', class: 'fbc-tick' }, svg('circle', { cx: 32, cy: 32, r: 30, class: 'fbc-tick-bg' }),
          svg('path', { d: 'M19 33 L28 42 L46 23', class: 'fbc-tick-mark', fill: 'none', 'stroke-width': 6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })),
        h('h2', { id: 'fbc-h', tabindex: '-1' }, 'Thank you'),
        h('p', {}, 'We have your card. Cards are read by the team.'),
        h('p', {}, 'If you would like a reply, please ask at the desk.'),
        h('button', { class: 'btn fbc-send', type: 'button', 'data-test': 'card-again', onclick: () => { fresh(); draw(); dlg.querySelector('[data-face="1"]')?.focus(); } }, 'Leave another card'),
        leave));
      // The next person should not see the last one's thank-you: back to a fresh card after a while.
      timer = setTimeout(() => { if (dlg.open && s.sent) { fresh(); draw(); } }, 30e3);
      dlg.querySelector('#fbc-h')?.focus();
      return;
    }
    const faces = h('div', { class: `fbc-faces${s.face ? ' chosen' : ''}`, role: 'group', 'aria-labelledby': 'fbc-q1' },
      [1, 2, 3, 4, 5].map((n) => h('button', {
        type: 'button', class: 'fbc-face', 'data-face': n, 'aria-pressed': String(s.face === n), 'data-test': `face-${n}`,
        onclick: () => { s.face = n; s.error = ''; draw(); dlg.querySelector(`[data-face="${n}"]`)?.focus(); },
      }, faceSvg(n), h('span', {}, opt.faces[n - 1].name))));
    const themes = h('div', { class: 'fbc-themes', role: 'group', 'aria-labelledby': 'fbc-q2' }, opt.themes.map((t) => h('button', {
      type: 'button', class: 'fbc-theme', 'aria-pressed': String(s.theme === t.id), 'data-theme': t.id,
      onclick: () => { s.theme = s.theme === t.id ? null : t.id; draw(); dlg.querySelector(`[data-theme="${t.id}"]`)?.focus(); },
    }, t.card)));
    const ta = h('textarea', { id: 'fbc-note', rows: 3, maxlength: opt.noteMax, 'aria-describedby': 'fbc-note-hint', 'data-test': 'card-note' });
    ta.value = s.note;
    ta.addEventListener('input', () => { s.note = ta.value; });
    const sendBtn = h('button', { class: 'btn fbc-send', type: 'button', 'data-test': 'card-send', disabled: !s.face || s.busy, onclick: () => send() }, s.face ? 'Send' : 'Choose a face to send');
    setKids(dlg, h('div', { class: 'fbc-in' },
      h('p', { class: 'fbc-eyebrow' }, 'Your feedback'),
      h('h2', { id: 'fbc-h' }, `How was your visit to ${/department$/i.test(svc) ? 'the ' : ''}${svc}?`),
      h('p', { class: 'fbc-sub' }, 'Three quick questions. We do not ask for your name.'),
      h('section', { class: 'fbc-q' }, h('h3', { id: 'fbc-q1' }, '1. How was it today?'), faces),
      h('section', { class: 'fbc-q' }, h('h3', { id: 'fbc-q2' }, '2. What was it mostly about? (optional)'), themes),
      h('section', { class: 'fbc-q' }, h('h3', {}, h('label', { for: 'fbc-note' }, '3. Anything to add? (optional)')), ta,
        h('p', { id: 'fbc-note-hint', class: 'fbc-small' }, 'Please do not write names, phone numbers or email addresses.')),
      s.ask ? h('div', { class: 'fbc-ask', role: 'alert', 'data-test': 'card-ask' },
        h('p', {}, `Is "${s.ask}" someone's name? We do not keep names.`),
        h('div', { class: 'fbc-row' },
          h('button', { class: 'btn', type: 'button', 'data-test': 'card-not-name', onclick: () => send({ notAName: true }) }, 'No, send it'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { s.ask = null; draw(); dlg.querySelector('#fbc-note')?.focus(); } }, 'Yes, I will change it'))) : null,
      s.error ? h('p', { class: 'fbc-error', role: 'alert', 'data-test': 'card-error' }, s.error) : null,
      h('p', { class: 'fbc-small fbc-urgent' }, 'This card is not for urgent help or questions about your care. If you are worried now, please speak to a member of staff.'),
      sendBtn,
      leave));
  }
  async function send(extra = {}) {
    if (!s.face || s.busy) return;
    s.busy = true; s.error = ''; s.ask = null;
    const input = { kind: 'card', channel: 'card', serviceId: serviceOf(), rating: s.face, ...(s.theme ? { theme: s.theme } : {}), ...extra };
    if (s.note.trim()) input.note = s.note.trim();
    try {
      const out = await ctx.run(C.log, input);
      fresh(); s.sent = out.recordId;
    } catch (err) {
      s.busy = false;
      if (err.detail?.confirm === 'notAName') s.ask = err.detail.looksLike;
      else s.error = err.code === 'invalid-input' && (err.detail?.field === 'note' || /note/i.test(err.message))
        ? 'Please take out names and phone numbers, then send again.'
        : 'Sorry, the card was not sent. Please hand the device back to staff.';
    }
    draw();
  }
  function open() {
    fresh(); draw();
    handedOver.set(true);
    if (!dlg.open) { dlg.showModal(); if (!history.state?.fbCard) history.pushState({ fbCard: true }, ''); window.addEventListener('popstate', onBack); }
    dlg.querySelector('[data-face="1"]')?.focus();
  }
  function close() {
    clearTimeout(timer);
    window.removeEventListener('popstate', onBack);
    handedOver.set(false);
    if (dlg.open) { leavingProperly = true; dlg.close(); }
    if (history.state?.fbCard) history.back(); // the entry the card added; the address does not change
    fresh();
    document.querySelector('[data-test="hand-over"]')?.focus();
  }
  return { el: dlg, open, close };
}

// ---------------------------------------------------------------- the queue
// What an empty queue says, one line per view (issue #84).
const QUEUE_EMPTY = {
  open: 'All clear: no complaint or concern is open.',
  overdue: 'Nothing is overdue: every open complaint and concern is within its due date.',
  clinical: 'No open complaint or concern is marked as passed to clinical review.',
  age: 'All clear: no complaint or concern is open.',
  closed: 'No complaint or concern has been closed yet.',
  compliments: 'No compliment or feedback card is recorded yet.',
};
const VIEWS = [['mine', 'Mine'], ['open', 'All open'], ['overdue', 'Overdue'], ['clinical', 'Clinical review'], ['age', 'By total age'], ['closed', 'Closed'], ['compliments', 'Compliments and cards']];
function dueText(r) {
  // Marked for clinical review: the reply clock does not stop (ospeli/ospeli#221), so a late one says so.
  if (r.clinical && r.stage !== 'closed' && !r.repliedAt && r.daysToReplyDue != null) {
    return r.daysToReplyDue < 0 ? `Late · with clinical review · reply was due ${day(r.replyDueAt)}` : `With clinical review · reply due ${day(r.replyDueAt)}`;
  }
  if (r.kind === 'compliment' || r.kind === 'card') return r.sharedAt ? 'Shared with the service' : 'Recorded';
  if (r.stage === 'closed') return `Closed ${day(r.closedAt || r.receivedAt)}`;
  if (r.stage === 'replied') return `Replied ${day(r.repliedAt)}`;
  if (r.daysToReplyDue == null) return '';
  const d = Math.abs(Math.round(r.daysToReplyDue));
  if (r.overdue && r.stage === 'received' && r.daysToReplyDue >= 0) return `Not acknowledged in time · reply due in ${plural(d, 'day')}`;
  return r.daysToReplyDue < 0 ? `Reply ${d === 0 ? 'less than a day' : plural(d, 'day')} late` : `Reply due in ${d === 0 ? 'less than a day' : plural(d, 'day')}`;
}
const daysAgo = (n) => (n === 0 ? 'today' : `${plural(n, 'day')} ago`);
function recordRow(r, age = false) {
  const cls = r.overdue ? 'fb-row is-over' : r.dueSoon ? 'fb-row is-soon' : r.clinical ? 'fb-row is-clinical' : 'fb-row';
  return h('li', {}, h('a', { class: cls, href: `#/feedback/record/${r.id}`, 'data-record': r.id, 'data-cmd': C.get },
    h('span', { class: 'fb-row-top' }, h('b', {}, `${ref(r.id)} · ${r.kindName}`), h('span', { class: `chip fb-st-${r.stage}` }, r.stageName)),
    h('span', { class: 'fb-row-what' }, `${r.serviceName}${r.themeName ? ` · ${r.themeName.replace(/ \(.*\)$/, '')}` : ''}`),
    h('span', { class: 'fb-row-owner' }, r.ownerText ? `Owner: ${r.ownerText}` : `Received ${day(r.receivedAt)}`),
    h('span', { class: 'fb-row-due' }, dueText(r)),
    r.clinicalDays != null ? h('span', { class: 'fb-row-owner', 'data-test': 'clinical-days' }, `Marked ${daysAgo(r.clinicalDays)} · received ${daysAgo(r.receivedDays)}`) : null,
    age ? h('span', { class: 'fb-row-age', 'data-test': 'total-age' }, `Open ${plural(r.receivedDays, 'day')} · received ${day(r.receivedAt)}`) : null));
}

async function queueScreen(box, ctx, { opt }) {
  const role = ctx.role;
  const ownsSome = opt.ownerRoles.some((r) => r.id === role);
  // "Mine" is by role, so it is titled for everyone in the role, not as one person's own list.
  const mineWho = `${roleLabel(role).toLowerCase()}s`;
  const ui = { view: role === 'ward-nurse' || role === 'ops-manager' ? 'mine' : 'open' };
  const views = VIEWS.filter(([id]) => (id !== 'mine' || ownsSome) && (id !== 'clinical' || CLINICAL_VIEW_ROLES.includes(role))); // #352
  const chips = h('div', { class: 'chips fb-views', role: 'group', 'aria-label': 'Show' });
  const counts = h('p', { class: 'fb-counts', 'data-test': 'queue-counts' });
  const list = h('div', { 'data-test': 'queue-list' });
  const guide = h('section', { class: 'card fb-guide', 'aria-labelledby': 'fb-guide-h', 'data-test': 'guide' });
  const kpis = h('section', { class: 'section', 'aria-labelledby': 'fb-kpi-h' });
  // #350: follow-ups agreed at closing and not yet recorded. A plain list, shown with the guide off too.
  const follow = h('section', { class: 'section', 'aria-labelledby': 'fb-fu-h', 'data-test': 'follow-ups' });
  let data = null;
  let asked = 0;
  let shown = '';

  // Two loads can be in flight (a tap on a view chip while a refresh after a save is still
  // reading): only the latest one draws, so a slower, older read never paints the wrong list
  // under the chosen view. A refresh that brings back exactly what is on screen does not redraw,
  // so the list a person is reading (or printing) is not swapped out from under them.
  async function load() {
    const n = ++asked;
    const view = ui.view;
    const input = view === 'mine' ? { view: 'open', mine: true } : { view };
    const [q, t] = await Promise.all([ctx.run(C.queue, { ...input, limit: 200 }), ctx.run(C.themes, { format: 'short' })]);
    if (n !== asked) return;
    // The reads stamp the moment they ran (asOf, the period's ends); the screen shows days, so
    // those count to the minute here, and a read a few milliseconds later is still the same list.
    const key = JSON.stringify([view, q, t], (k, v) => (['asOf', 'since', 'until'].includes(k) && typeof v === 'string' ? v.slice(0, 16) : v));
    if (key === shown && data) return;
    shown = key;
    data = { q, t };
    draw();
  }
  const draw = () => keepState(box, true, drawNow);
  function drawNow() {
    const { q, t } = data;
    chips.replaceChildren(...views.map(([id, label]) => h('button', {
      type: 'button', class: 'chip-btn', 'aria-pressed': String(ui.view === id), 'data-view': id,
      onclick: async () => { ui.view = id; await load(); chips.querySelector(`[data-view="${id}"]`)?.focus(); },
    }, id === 'mine' ? `For ${mineWho} (${q.counts.mine})` : label)));
    const c = q.counts;
    setKids(counts, 'Whole site: ', h('b', { 'data-test': 'count-open' }, c.open), ' open · ', h('b', { 'data-test': 'count-overdue' }, c.overdue), ' overdue · ',
      h('b', {}, c.dueSoon), ' due soon · ', h('b', {}, c.clinicalReview), ' at clinical review',
      c.clinicalOldestDays != null ? h('span', { 'data-test': 'clinical-oldest' }, ` (longest marked ${daysAgo(c.clinicalOldestDays)})`) : null);
    // By total age (ospeli/ospeli#221 item 8): the list to print for a meeting, on one page.
    const age = ui.view === 'age';
    setKids(list, age ? h('div', { class: 'fb-age-head' },
      h('p', { class: 'fb-age-title', 'data-test': 'age-title' }, `Open complaints and concerns by total age, oldest first: ${q.records.length}${q.truncated ? ` of ${q.total}` : ''} · ${day(q.asOf)}`),
      q.records.length ? h('button', { type: 'button', class: 'btn btn-ghost fb-print', 'data-test': 'print-age', onclick: () => window.print() }, 'Print this list') : null) : null,
    q.records.length
      ? h('ul', { class: 'fb-rows', 'data-test': age ? 'age-list' : null, 'data-print-alone': age ? '' : null }, q.records.map((r) => recordRow(r, age)))
      : h('p', { class: 'fb-none empty-state', 'data-test': 'queue-empty' }, ui.view === 'mine' ? `All clear: nothing open is owned by ${mineWho} now.` : QUEUE_EMPTY[ui.view]),
    q.truncated ? h('p', { class: 'meta' }, `Showing ${q.records.length} of ${q.total}.`) : null,
    h('p', { class: 'meta fb-settings' }, `Due dates: ${q.settings} A record marked for clinical review keeps both due dates: the reply clock does not stop for clinical review.`));
    const mayGuide = can(role, C.guide);
    const sw = mayGuide ? h('button', {
      type: 'button', class: 'chip-btn guide-switch', 'data-test': 'guide-switch', 'data-cmd': C.guide, 'aria-pressed': String(q.guideOn),
      onclick: async () => {
        try { const o = await ctx.run(C.guide, { on: !q.guideOn }); ctx.toast(o.guideOn ? 'Guide on.' : 'Guide off. The queue, timers and records all work the same.'); await load(); } catch (err) { ctx.toast(`Not saved. ${err.message}`); }
      },
    }, `Guide: ${q.guideOn ? 'On' : 'Off'}`) : h('span', { class: 'meta' }, `Guide: ${q.guideOn ? 'On' : 'Off'}`);
    setKids(guide, h('div', { class: 'guide-head' }, h('h2', { id: 'fb-guide-h' }, 'Guide'), sw, h('span', { class: 'meta' }, 'People decide; Ospeli suggests.')),
      !q.guideOn ? h('p', { class: 'meta', 'data-test': 'guide-off' }, 'The guide is off. The queue, timers and records all work the same.')
        : [
          q.suggestions.length ? h('ul', { class: 'fb-sugg', 'data-test': 'suggestions' }, q.suggestions.map((s) => h('li', { class: `fb-sg${s.overdue ? ' is-over' : ''}`, 'data-suggestion': s.id },
            h('a', { href: `#/feedback/record/${s.recordId}` }, s.title), h('span', {}, ` Owner: ${s.ownerText}. No reply recorded yet.`))))
            : h('p', { class: 'meta' }, role === 'patient-liaison' ? `No reply is due within ${opt.settings.remindDaysBefore} days.` : `No reply owned by ${mineWho} is due within ${opt.settings.remindDaysBefore} days. Reminders go to the owner role and the Patient relations lead.`),
          h('p', { class: 'meta' }, `Rule: ${t.guide.rules[0].words} ${t.guide.rules[0].basis}`),
          // ospeli/ospeli#221 item 5: for a record with clinical review, is an update to the person due?
          (q.updatesDue || []).length ? h('ul', { class: 'fb-sugg', 'data-test': 'updates-due' }, q.updatesDue.map((s) => h('li', { class: 'fb-sg', 'data-suggestion': s.id },
            h('a', { href: `#/feedback/record/${s.recordId}` }, s.title), h('span', {}, ` ${s.line} Owner: ${s.ownerText}.`)))) : null,
          (() => { const u = t.guide.rules.find((x) => x.id === 'update-due'); return u ? h('p', { class: 'meta' }, `Rule: ${u.words} ${u.basis}`) : null; })(),
        ]);
    setKids(kpis, h('h2', { id: 'fb-kpi-h' }, 'Response measures, last 30 days'), kpiRow(t.kpis, 'Calculated from the same event log. Tap "How it is counted" under a number. Nothing here is a score of a person.'), followUpLine(t.followUps));
    const fu = q.followUpsDue || [];
    const leadRole = role === 'patient-liaison' || role === 'quality-lead';
    follow.hidden = !fu.length && !leadRole;
    setKids(follow, h('h2', { id: 'fb-fu-h' }, 'Follow-ups due'),
      fu.length ? h('ul', { class: 'fb-sugg', 'data-test': 'follow-ups-list' }, fu.map((f) => h('li', { class: `fb-sg${f.state === 'overdue' ? ' is-over' : ''}`, 'data-follow-up': f.recordId, 'data-state': f.state },
        h('a', { href: `#/feedback/record/${f.recordId}` }, f.title), h('span', {}, ` ${f.serviceName ? `${f.serviceName} · ` : ''}Follows up: ${f.followUpName}.`))))
        : h('p', { class: 'meta', 'data-test': 'follow-ups-none' }, 'No follow-up is waiting.'),
      h('p', { class: 'meta' }, 'The date and role agreed when each complaint closed. Record it on the complaint once done.'));
  }
  const ownerFirst = role === 'ward-nurse' || role === 'ops-manager';
  // An owner role, and the patient relations lead who runs the queue, work the list: the list and its
  // open and overdue counts first, the reminders and measures below it (ospeli/ospeli#112).
  const listFirst = ownerFirst || role === 'patient-liaison';
  const queue = h('section', { class: 'section', 'aria-labelledby': 'fb-q-h' }, h('h2', { id: 'fb-q-h' }, ownerFirst ? `Complaints owned by ${mineWho}` : 'Open complaints and concerns'), counts, chips, list);
  setKids(box, h('div', { class: 'fb-queue', 'data-role': role },
    listFirst ? [queue, follow, guide, kpis] : [kpis, follow, guide, queue],
    h('p', { class: 'meta fb-notfor' }, 'Ospeli does not score or rank staff and does not judge clinical care. It holds no names or contact details and sends nothing.')));
  await load();
  return { refresh: load };
}

// ---------------------------------------------------------------- one record
async function recordScreen(box, ctx, { opt, recordId }) {
  const role = ctx.role;
  // saved: the line that says what was just recorded; confirm: the step waiting for "yes".
  const ui = { busy: false, saved: null, confirm: null };
  async function load(keep = true) {
    let d;
    try { d = await ctx.run(C.get, { recordId }); } catch (err) {
      setKids(box, h('div', { class: 'card notice', 'data-test': 'record-missing' }, h('p', {}, err.code === 'not-found' ? `There is no record ${ref(recordId)} on this device.` : `Could not open ${ref(recordId)}. ${err.message}`),
        h('p', {}, h('a', { href: '#/feedback/queue' }, 'Back to the complaints queue'))));
      return;
    }
    draw(d, keep);
  }
  async function act(cmd, input, done) {
    if (ui.busy) return;
    ui.busy = true; ui.confirm = null;
    try { await ctx.run(cmd, input); ui.saved = { ok: true, text: `Saved: ${done}. It is in the timeline below.` }; } catch (err) { ui.saved = { ok: false, text: `Not saved. ${err.message}` }; }
    ui.busy = false;
    await load(false);
    box.querySelector('[data-test="saved"]')?.focus();
  }
  // A pick nobody has made yet: the select starts empty, and the button says what is missing.
  const choose = (id, items, prompt, value = '') => {
    const s = h('select', { id, 'data-test': id }, new Option(prompt, ''), items.map((x) => new Option(x.name, x.id)));
    s.value = value;
    return s;
  };
  const row = (k, v) => (v == null || v === '' ? null : h('div', { class: 'def-row' }, h('dt', {}, k), h('dd', {}, v)));

  function draw(d, keep = true) {
    const r = d.record;
    const timed = r.kind === 'complaint' || r.kind === 'concern';
    const go = (name, label, extra = () => ({})) => act(C.update, { recordId: r.id, step: name, expectedState: r.stage, ...extra() }, `${ref(r.id)} ${label.toLowerCase()}`);
    // A step with a pick: the button is off, and says what to pick, until the pick is made.
    const step = (name, label, { id, items, prompt, missing, key, field }, main = false) => {
      const s = choose(id, items, prompt);
      const btn = h('button', { class: main ? 'btn' : 'btn btn-ghost', type: 'button', 'data-cmd': C.update, 'data-step': name, disabled: true, onclick: () => go(name, STEP_DONE[name], () => ({ [key]: s.value })) }, missing);
      s.addEventListener('change', () => { btn.disabled = !s.value; btn.textContent = s.value ? label : missing; });
      return h('div', { class: 'fb-step' }, h('div', { class: 'fb-field' }, h('label', { for: id }, field), s), btn);
    };
    const plain = (name, label, ask) => (ui.confirm === name
      ? h('div', { class: 'fb-step fb-confirm', role: 'group', 'aria-label': ask }, h('p', {}, ask),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', 'data-cmd': C.update, 'data-step': name, 'data-test': 'confirm-yes', onclick: () => go(name, STEP_DONE[name]) }, 'Yes'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { ui.confirm = null; draw(d); } }, 'No')))
      : h('div', { class: 'fb-step' }, h('button', { class: 'btn btn-ghost', type: 'button', 'data-step-ask': name, onclick: ask ? () => { ui.confirm = name; draw(d); box.querySelector('[data-test="confirm-yes"]')?.focus(); } : () => go(name, STEP_DONE[name]) }, label)));
    const next = new Set(d.next);
    const controls = [];
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
    if (next.has('acknowledge')) controls.push(step('acknowledge', 'Record acknowledgement', { id: 'fb-ack-ch', items: opt.replyChannels, prompt: 'Choose how', missing: 'Choose how it was acknowledged', key: 'channel', field: 'Acknowledged by' }, true));
    if (next.has('reply')) controls.push(step('reply', 'Record reply sent', { id: 'fb-reply-ch', items: opt.replyChannels, prompt: 'Choose how', missing: 'Choose how you replied', key: 'channel', field: 'Full reply sent by' }, true));
    if (next.has('close')) {
      const replied = r.stage === 'replied';
      const items = replied ? opt.outcomes : opt.outcomes.filter((o) => o.id === 'withdrawn');
      if (r.kind !== 'complaint') controls.push(step('close', replied ? 'Close' : 'Close as withdrawn', { id: 'fb-outcome', items, prompt: 'Choose the outcome', missing: 'Choose the outcome', key: 'outcome', field: replied ? 'Outcome' : 'Withdrawn before a reply' }, replied));
      else {
        // #340 service recovery: a complaint closes with a follow-up date and who follows it up (a role).
        // The command decides: closing without them is refused in plain words, and nothing is saved.
        const label = replied ? 'Close' : 'Close as withdrawn';
        const s = choose('fb-outcome', items, 'Choose the outcome');
        // #382: the date starts filled in, followUpDays on (an example setting the site can change).
        const fd = h('input', { id: 'fb-followup-date', type: 'date', min: today, value: followUpDefault(today, opt.settings), 'data-test': 'fb-followup-date' });
        const fr = choose('fb-followup-role', opt.ownerRoles, 'Choose a role');
        const btn = h('button', { class: replied ? 'btn' : 'btn btn-ghost', type: 'button', 'data-cmd': C.update, 'data-step': 'close', disabled: true,
          onclick: () => go('close', STEP_DONE.close, () => ({ outcome: s.value, ...(fd.value ? { followUpDate: fd.value } : {}), ...(fr.value ? { followUpRole: fr.value } : {}) })) }, 'Choose the outcome');
        s.addEventListener('change', () => { btn.disabled = !s.value; btn.textContent = s.value ? label : 'Choose the outcome'; });
        controls.push(h('div', { class: 'fb-step fb-close' },
          h('div', { class: 'fb-field' }, h('label', { for: 'fb-outcome' }, replied ? 'Outcome' : 'Withdrawn before a reply'), s),
          h('div', { class: 'fb-field' }, h('label', { for: 'fb-followup-date' }, 'Follow-up date'), fd),
          h('div', { class: 'fb-field' }, h('label', { for: 'fb-followup-role' }, 'Who follows it up (a role)'), fr),
          h('p', { class: 'fb-hint' }, 'A complaint closes with a follow-up date and who follows it up. Not needed if the person withdrew it.'),
          btn));
      }
    }
    if (next.has('set-owner')) controls.push(step('set-owner', 'Change owner', { id: 'fb-owner', items: opt.ownerRoles.filter((x) => x.id !== r.ownerRole), prompt: 'Choose a role', missing: 'Choose the new owner role', key: 'ownerRole', field: 'Owner role' }));
    if (next.has('clinical-review')) {
      const name = 'clinical-review';
      const ask = `Mark ${ref(r.id)} as passed to clinical review? Ospeli tells no one: pass it the way your site does. Ospeli records only the mark. Both due dates stay as they were: the reply clock does not stop for clinical review.`;
      if (ui.confirm !== name) controls.push(plain(name, 'Mark as passed to clinical review', ask));
      else {
        // #352 item 2: a mark entered late says when it happened (optional). Not before the record was
        // received, not later than now; the command checks both. Both times are kept and shown.
        const local = (iso) => { const t = new Date(iso); return new Date(t - t.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
        const when = h('input', { id: 'fb-clinical-when', type: 'datetime-local', min: local(r.receivedAt), max: local(new Date().toISOString()), 'data-test': 'fb-clinical-when', 'aria-describedby': 'fb-clinical-when-hint' });
        controls.push(h('div', { class: 'fb-step fb-confirm', role: 'group', 'aria-label': ask, 'data-test': 'clinical-confirm' }, h('p', {}, ask),
          h('div', { class: 'fb-field' }, h('label', { for: 'fb-clinical-when' }, 'Passed on earlier? When (optional)'), when,
            h('p', { class: 'fb-hint', id: 'fb-clinical-when-hint' }, 'Leave empty if it was just now. Not before it was received, not later than now. Both times are kept: when it happened, and when you entered it.')),
          h('div', { class: 'actions' },
            h('button', { class: 'btn', type: 'button', 'data-cmd': C.update, 'data-step': name, 'data-test': 'confirm-yes', onclick: () => go(name, STEP_DONE[name], () => (when.value ? { happenedAt: new Date(when.value).toISOString() } : {})) }, 'Yes'),
            h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { ui.confirm = null; draw(d); } }, 'No'))));
      }
    }
    if (next.has('clinical-return')) controls.push(plain('clinical-return', 'Back from clinical review', `Record that ${ref(r.id)} is back from clinical review? No date changes: the reply was timed all along.`));
    if (next.has('share')) controls.push(plain('share', 'Mark as shared with the service'));

    // ospeli/ospeli#221 items 4 and 5: the person who complained. A date each, nothing about what was said.
    const c = d.contact || {};
    const contact = [];
    if (c.update) {
      contact.push(h('div', { class: 'fb-step' }, h('button', { class: 'btn btn-ghost', type: 'button', 'data-cmd': C.told, 'data-test': 'update-given',
        onclick: () => act(C.told, { recordId: r.id }, `${ref(r.id)} update given today`) }, 'Update given today')));
      const when = h('input', { id: 'fb-told-on', type: 'date', max: today, 'data-test': 'fb-told-on' });
      const btn = h('button', { class: 'btn btn-ghost', type: 'button', 'data-cmd': C.told, 'data-test': 'update-given-on', disabled: true,
        onclick: () => act(C.told, { recordId: r.id, date: when.value }, `${ref(r.id)} update given on ${when.value}`) }, 'Choose the day');
      const pickedDay = () => { btn.disabled = !when.value; btn.textContent = when.value ? 'Record update' : 'Choose the day'; };
      for (const type of ['input', 'change']) when.addEventListener(type, pickedDay); // a redraw puts the day back with a change event
      contact.push(h('details', { class: 'fb-more', 'data-keep': 'told-on' }, h('summary', { class: 'btn btn-ghost' }, 'Update given on an earlier day'),
        h('div', { class: 'fb-field' }, h('label', { for: 'fb-told-on' }, 'Day the update was given'), when), btn));
    }
    if (c.agreeDate) {
      const when = h('input', { id: 'fb-new-date', type: 'date', min: today, 'data-test': 'fb-new-date' });
      const btn = h('button', { class: 'btn btn-ghost', type: 'button', 'data-cmd': C.date, 'data-test': 'agree-date', disabled: true,
        onclick: () => act(C.date, { recordId: r.id, date: when.value }, `${ref(r.id)} new reply date ${when.value}`) }, 'Choose the date');
      const pickedDate = () => { btn.disabled = !when.value; btn.textContent = when.value ? 'Record new reply date' : 'Choose the date'; };
      for (const type of ['input', 'change']) when.addEventListener(type, pickedDate); // a redraw puts the date back with a change event
      contact.push(h('details', { class: 'fb-more', 'data-keep': 'new-date' }, h('summary', { class: 'btn btn-ghost' }, 'New reply date agreed with the person who complained'),
        h('p', { class: 'meta' }, 'The first reply due date is kept: the record stays late against it, and so do the measures. The new date is shown beside them.'),
        h('div', { class: 'fb-field' }, h('label', { for: 'fb-new-date' }, 'New reply date'), when), btn));
    }
    if (c.undoDate) contact.push(h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': C.date, 'data-test': 'undo-date', onclick: () => act(C.date, { recordId: r.id, undo: true }, 'new reply date taken back') }, 'Undo new reply date'));
    // #350: the follow-up agreed at closing. A date and one pick; no words.
    if (c.followUp) {
      const how = choose('fb-followup-how', Object.entries(FOLLOW_UP_HOW).map(([id, name]) => ({ id, name })), 'Choose how it went');
      const when = h('input', { id: 'fb-followup-on', type: 'date', max: today, value: today, 'data-test': 'fb-followup-on' });
      const btn = h('button', { class: 'btn', type: 'button', 'data-cmd': C.followed, 'data-test': 'followed-up', disabled: true,
        onclick: () => act(C.followed, { recordId: r.id, how: how.value, ...(when.value && when.value !== today ? { date: when.value } : {}) }, `${ref(r.id)} followed up`) }, 'Choose how it went');
      const check = () => { btn.disabled = !how.value || !when.value; btn.textContent = !how.value ? 'Choose how it went' : !when.value ? 'Choose the day' : 'Record follow-up'; };
      how.addEventListener('change', check);
      for (const type of ['input', 'change']) when.addEventListener(type, check);
      contact.push(h('div', { class: 'fb-step fb-followup' }, h('p', {}, h('b', {}, 'Followed up?'), ` Agreed for ${dayOf(r.followUpDate)}, by ${r.followUpName}.`),
        h('div', { class: 'fb-field' }, h('label', { for: 'fb-followup-how' }, 'How it went'), how),
        h('div', { class: 'fb-field' }, h('label', { for: 'fb-followup-on' }, 'Day'), when), btn));
    }
    if (c.undoFollowUp) contact.push(h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': C.followed, 'data-test': 'undo-follow-up', onclick: () => act(C.followed, { recordId: r.id, undo: true }, 'follow-up taken back') }, 'Undo follow-up'));
    if (c.undoUpdate) contact.push(h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': C.told, 'data-test': 'undo-update', onclick: () => act(C.told, { recordId: r.id, undo: true }, 'update taken back') }, 'Undo update'));

    const due = d.due;
    const dueRow = (label, at, late, doneAt, waiting) => h('li', { class: late ? 'is-late' : '' }, h('b', {}, `${label} by ${day(at)}`), ' · ',
      doneAt ? (late ? 'done late' : 'done on time') : late ? (waiting ? 'late · with clinical review' : 'late') : waiting ? 'not yet · with clinical review' : 'not yet');
    const actions = d.actions.map((a) => h('li', { class: `fb-action${a.closedAt ? ' is-done' : a.late ? ' is-late' : ''}`, 'data-action': a.id },
      h('b', {}, a.whatName), h('span', {}, ` · ${a.ownerName} · due ${day(a.dueAt)} · ${a.closedAt ? `closed ${day(a.closedAt)}${a.late ? ' (late)' : ''}` : a.late ? 'late' : 'open'}`),
      a.note ? h('span', { class: 'fb-typed' }, a.note) : null,
      !a.closedAt && (d.mayAgreeActions || a.ownerRole === role) ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-cmd': C.action, 'data-close-action': a.id,
        onclick: () => act(C.action, { op: 'close', recordId: r.id, actionId: a.id }, `${a.id} done`) }, 'Mark done') : null));
    let agree = null;
    if (d.mayAgreeActions) {
      const what = choose('fb-act-what', opt.actionKinds, 'Choose what will change'); const who = choose('fb-act-owner', opt.ownerRoles, 'Choose a role', r.ownerRole);
      const when = choose('fb-act-due', opt.dueInDays.map((n) => ({ id: String(n), name: `In ${n} days` })), 'Choose when', '30');
      const nt = h('input', { id: 'fb-act-note', type: 'text', maxlength: opt.noteMax, 'data-test': 'fb-act-note' });
      const btn = h('button', { class: 'btn', type: 'button', 'data-cmd': C.action, 'data-test': 'agree-action', disabled: true,
        onclick: () => act(C.action, { op: 'agree', recordId: r.id, what: what.value, ownerRole: who.value, dueInDays: Number(when.value), ...(nt.value.trim() ? { note: nt.value.trim() } : {}) }, 'action agreed') }, 'Choose what will change');
      const check = () => { const miss = !what.value ? 'Choose what will change' : !who.value ? 'Choose the owner role' : !when.value ? 'Choose when it is due' : null; btn.disabled = !!miss; btn.textContent = miss || 'Agree action'; };
      [what, who, when].forEach((x) => x.addEventListener('change', check));
      agree = h('details', { class: 'fb-agree', 'data-keep': 'agree' }, h('summary', { class: 'btn btn-ghost' }, 'Agree an action'),
        h('div', { class: 'fb-field' }, h('label', { for: 'fb-act-what' }, 'What will change'), what),
        h('div', { class: 'fb-field' }, h('label', { for: 'fb-act-owner' }, 'Owner role'), who),
        h('div', { class: 'fb-field' }, h('label', { for: 'fb-act-due' }, 'Due'), when),
        h('div', { class: 'fb-field' }, h('label', { for: 'fb-act-note' }, 'Short note (optional, never a name)'), nt),
        btn);
    }
    const copy = d.replyTemplate ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', onclick: async () => {
      try { await navigator.clipboard.writeText(d.replyTemplate.text); ctx.toast('Template copied. Edit it outside Ospeli.'); } catch { ctx.toast('Could not copy. Select the text instead.'); }
    } }, 'Copy template') : null;

    keepState(box, keep, () => setKids(box, h('div', { class: 'fb-record', 'data-test': 'record', 'data-record': r.id, 'data-stage': r.stage, 'data-clinical': String(r.clinical) },
      h('p', {}, h('a', { class: 'fb-back', href: '#/feedback/queue' }, '‹ Complaints queue')),
      h('section', { class: 'card' },
        h('h2', {}, `${ref(r.id)} · ${r.kindName}`, ' ', h('span', { class: `chip fb-st-${r.stage}`, 'data-test': 'stage' }, r.stageName)),
        r.clinical ? h('p', { class: 'fb-clinical-note', 'data-test': 'clinical-note' }, `Marked as passed to clinical review (your site's own route) ${daysAgo(r.clinicalDays)} (${day(r.clinicalSince)}); received ${daysAgo(r.receivedDays)}. Ospeli records only the mark; nothing about the care is kept here. Both due dates stay as they were: the reply clock does not stop for clinical review.`) : null,
        // #352 item 2: both times of the mark, and the role that entered it.
        r.clinical ? h('p', { class: 'fb-clinical-times', 'data-test': 'clinical-times' }, r.clinicalEnteredAt && r.clinicalEnteredAt !== r.clinicalSince
          ? `Passed on ${fmtTime(r.clinicalSince)}. Entered ${fmtTime(r.clinicalEnteredAt)} by ${roleLabel(r.clinicalEnteredBy)}.`
          : `Marked ${fmtTime(r.clinicalSince)}${r.clinicalEnteredBy ? ` by ${roleLabel(r.clinicalEnteredBy)}` : ''}.`) : null,
        h('dl', { class: 'fb-facts' },
          row('Owner', r.ownerText), row('About', r.themeName), row('Came in by', r.channelName), row('Rating', r.ratingName),
          row('Received', fmtTime(r.receivedAt)), row('Outcome', r.outcome ? opt.outcomes.find((o) => o.id === r.outcome)?.name : null),
          // #340: a closed complaint's follow-up, and what was done on the spot; "Not recorded" on older records.
          r.kind === 'complaint' && r.stage === 'closed' && r.outcome !== 'withdrawn' ? h('div', { class: 'def-row', 'data-test': 'record-followup' }, h('dt', {}, 'Follow-up'),
            h('dd', {}, r.followUpDate ? `${dayOf(r.followUpDate)} · ${r.followUpName}${FOLLOW_STATE[r.followUpState] ? ` · ${FOLLOW_STATE[r.followUpState](r)}` : ''}` : 'Not recorded')) : null,
          r.onTheSpot ? h('div', { class: 'def-row', 'data-test': 'record-done' }, h('dt', {}, 'What was done'), h('dd', {}, r.whatWasDone || 'Not recorded')) : null,
          // #382: a concern kept open because the person did not leave satisfied says what was tried.
          !r.onTheSpot && r.whatWasDone ? h('div', { class: 'def-row', 'data-test': 'record-tried' }, h('dt', {}, 'Tried on the spot'), h('dd', {}, r.whatWasDone)) : null,
          r.leftSatisfiedName ? h('div', { class: 'def-row', 'data-test': 'record-satisfied' }, h('dt', {}, 'Left satisfied?'), h('dd', {}, r.leftSatisfiedName)) : null),
        r.note ? h('div', { class: 'fb-note' }, h('p', { class: 'meta' }, 'Note, as typed (checked for personal details before it was kept)'), h('p', { class: 'fb-typed', 'data-test': 'record-note' }, r.note)) : null),
      h('section', { class: 'card', 'aria-labelledby': 'fb-next-h', 'data-test': 'next' }, h('h3', { id: 'fb-next-h' }, 'Next step'),
        ui.saved ? h('p', { class: `fb-saved ${ui.saved.ok ? 'fb-ok' : 'fb-bad'}`, role: 'status', tabindex: '-1', 'data-test': 'saved' }, ui.saved.text) : null,
        controls.length ? controls : h('p', { class: 'meta', 'data-test': 'no-steps' }, r.stage === 'closed' ? 'This record is closed.'
          : `${roleLabel(role)} can see this record but not move it on. Acknowledging and replying are for the owner (${r.ownerText || 'not set'}) or the Patient relations lead; changing the owner, clinical review and closing are for the Patient relations lead and the Quality lead.`),
        timed ? h('p', { class: 'meta' }, 'Ospeli records that the site acknowledged or replied, and how. It sends nothing.') : null),
      timed ? h('section', { class: 'card', 'aria-labelledby': 'fb-act-h', 'data-test': 'actions' }, h('h3', { id: 'fb-act-h' }, 'Agreed actions'),
        actions.length ? h('ul', { class: 'fb-actions' }, actions) : h('p', { class: 'meta' }, 'No action agreed yet.'), agree) : null,
      timed ? h('section', { class: 'card', 'aria-labelledby': 'fb-due-h' }, h('h3', { id: 'fb-due-h' }, 'Due dates'),
        h('ul', { class: 'fb-due', 'data-test': 'due' }, dueRow('Acknowledge', due.ackDueAt, due.ackLate, r.acknowledgedAt, false), dueRow('Reply', due.replyDueAt, due.replyLate, r.repliedAt, r.clinical),
          r.agreedReplyDate ? h('li', { 'data-test': 'agreed-date' }, h('b', {}, `New reply date agreed: ${dayOf(r.agreedReplyDate)}`), ' · ',
            r.repliedAt ? (r.repliedAt <= r.agreedReplyDueAt ? 'met' : 'not met') : 'the first date above still counts') : null),
        h('p', { class: 'meta' }, due.note)) : null,
      timed ? h('section', { class: 'card', 'aria-labelledby': 'fb-who-h', 'data-test': 'contact' }, h('h3', { id: 'fb-who-h' }, 'The person who complained'),
        h('p', { 'data-test': 'last-update' }, r.lastUpdateOn ? `Last update given: ${dayOf(r.lastUpdateOn)} (${plural(r.updatesGiven, 'update')} in all).` : 'No update to them recorded yet.'),
        d.updateDue ? h('p', { class: 'fb-sg', 'data-test': 'update-due' }, h('b', {}, 'Is an update due? '), d.updateDue.line, ' ', h('span', { class: 'meta' }, d.updateDue.why)) : null,
        contact.length ? h('div', { class: 'fb-contact' }, contact) : null,
        h('p', { class: 'meta' }, 'Ospeli records the date only, never what was said. People only: an agent cannot record these.')) : null,
      h('section', { class: 'card', 'aria-labelledby': 'fb-tl-h' }, h('h3', { id: 'fb-tl-h' }, 'Timeline'),
        h('ol', { class: 'fb-timeline', 'data-test': 'timeline' }, d.timeline.map((x) => h('li', { 'data-step': x.step },
          h('b', {}, x.stepName), h('span', {}, x.happenedAt ? ` · happened ${fmtTime(x.happenedAt)} · entered ${fmtTime(x.at)} · ${x.roleName}` // #352 item 2
            : ` · ${fmtTime(x.at)} · ${x.roleName}${x.detail ? ` · ${x.detail}` : ''}`)))),
        h('p', { class: 'meta' }, 'The log keeps the role that acted, never a person.')),
      d.replyTemplate ? h('details', { class: 'card fb-template', 'data-test': 'reply-template', 'data-keep': 'template' }, h('summary', { class: 'btn btn-ghost' }, 'Template reply (guide)'),
        h('p', { class: 'meta' }, d.replyTemplate.label), h('pre', { class: 'fb-pre' }, d.replyTemplate.text), copy, h('p', { class: 'meta' }, d.replyTemplate.basis)) : null)));
  }
  await load();
  return { refresh: load };
}
const FOLLOW_STATE = {
  overdue: () => 'not yet recorded, overdue', today: () => 'due today', 'coming-up': () => 'not yet due',
  done: (r) => `followed up ${dayOf(r.followUpDoneOn)} (${FOLLOW_UP_HOW[r.followUpHow] || r.followUpHow})`,
  'done-late': (r) => `followed up late, ${dayOf(r.followUpDoneOn)} (${FOLLOW_UP_HOW[r.followUpHow] || r.followUpHow})`,
};
const STEP_DONE = { acknowledge: 'acknowledged', reply: 'reply recorded', close: 'closed', 'set-owner': 'owner changed', 'clinical-review': 'marked as passed to clinical review (your site\'s own route)', 'clinical-return': 'back from clinical review', share: 'shared with the service' };

// ---------------------------------------------------------------- themes board
async function themesScreen(box, ctx, { opt, base }) {
  const ui = { month: '', service: '' };
  const monthSel = h('select', { id: 'fb-month', 'data-test': 'fb-month' }, new Option('Last 30 days', ''), base.months.map((m) => new Option(new Date(`${m}-15T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), m)));
  const svcSel = h('select', { id: 'fb-t-service', 'data-test': 'fb-t-service' }, new Option('All services', ''), opt.services.map((s) => new Option(s.name, s.id)));
  const out = h('div', { 'data-test': 'themes' });
  monthSel.addEventListener('change', () => { ui.month = monthSel.value; load(); });
  svcSel.addEventListener('change', () => { ui.service = svcSel.value; load(); });
  async function load() {
    const t = await ctx.run(C.themes, { ...(ui.month ? { month: ui.month } : {}), ...(ui.service ? { serviceId: ui.service } : {}) });
    const x = t.totals;
    const num = (n) => h('td', { class: 'fb-n' }, n || '·');
    const themeRows = t.byTheme.filter((r) => r.complaints + r.concerns + r.compliments + r.cards);
    const maxR = Math.max(1, ...t.ratings);
    keepState(out, true, () => setKids(out,
      h('div', { class: 'stats fb-stats', 'data-test': 'totals' },
        h('div', { class: 'stat' }, h('b', {}, x.complaints), h('span', {}, 'Complaints')),
        h('div', { class: 'stat' }, h('b', {}, x.concerns), h('span', {}, 'Concerns')),
        h('div', { class: 'stat' }, h('b', {}, x.compliments), h('span', {}, 'Compliments')),
        h('div', { class: 'stat', 'data-n': 'cards' }, h('b', {}, x.cards), h('span', {}, `Feedback cards, ${x.cardsGood} good or very good`))),
      // #208 item 4: there is no clinical theme, so one count, no detail.
      h('p', { class: 'meta', 'data-test': 'clinical-marked' }, `Of the complaints and concerns, ${t.clinicalMarked} marked for clinical review.`),
      h('section', { class: 'section', 'aria-labelledby': 'fb-faces-h' }, h('h2', { id: 'fb-faces-h' }, 'Feedback cards'),
        // #208 item 3: how a rating is collected moves the answer, so the counts are not a survey result.
        h('p', { class: 'meta', 'data-test': 'cards-not-survey' }, 'Cards from people who were offered one and chose to answer, on a staff device. Not a survey: do not compare services or months on this alone.'),
        h('ul', { class: 'fb-faces-bars', 'data-test': 'ratings' }, opt.faces.map((f, i) => h('li', {}, faceSvg(f.rating), h('span', { class: 'fb-fname' }, f.name),
          h('span', { class: 'fb-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round((100 * t.ratings[i]) / maxR)}%` })), h('b', {}, t.ratings[i]))))),
      h('section', { class: 'section', 'aria-labelledby': 'fb-th-h' }, h('h2', { id: 'fb-th-h' }, 'By theme'),
        themeRows.length || t.themeNotGiven.cards ? h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-labelledby': 'fb-th-h' }, h('table', { 'data-test': 'by-theme' },
          h('thead', {}, h('tr', {}, ['Theme', 'Complaints', 'Concerns', 'Compliments', 'Cards (very poor or poor)', 'Actions agreed', 'Actions closed'].map((c) => h('th', { scope: 'col' }, c)))),
          h('tbody', {}, themeRows.map((r) => h('tr', { 'data-theme': r.theme }, h('th', { scope: 'row' }, r.themeName.replace(/ \(.*\)$/, '')), num(r.complaints), num(r.concerns), num(r.compliments),
            h('td', { class: 'fb-n' }, r.cards ? `${r.cards} (${r.cardsPoor})` : '·'), num(r.actionsAgreed), num(r.actionsClosed))),
          t.themeNotGiven.cards ? h('tr', {}, h('th', { scope: 'row' }, 'Card, no theme picked'), num(0), num(0), num(0), h('td', { class: 'fb-n' }, `${t.themeNotGiven.cards} (${t.themeNotGiven.cardsPoor})`), num(0), num(0)) : null)))
          : h('p', { class: 'fb-none' }, 'No feedback in this period.')),
      t.byService?.length ? h('section', { class: 'section', 'aria-labelledby': 'fb-sv-h' }, h('h2', { id: 'fb-sv-h' }, 'By service'),
        h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-labelledby': 'fb-sv-h' }, h('table', { 'data-test': 'by-service' },
          h('thead', {}, h('tr', {}, ['Service', 'Complaints', 'Concerns', 'Compliments', 'Cards', 'Good or very good'].map((c) => h('th', { scope: 'col' }, c)))),
          h('tbody', {}, t.byService.map((r) => h('tr', { 'data-service': r.serviceId }, h('th', { scope: 'row' }, r.serviceName), num(r.complaints), num(r.concerns), num(r.compliments), num(r.cards),
            h('td', { class: 'fb-n' }, r.cards ? `${r.cardsGood} of ${r.cards}` : '·'))))))) : null,
      h('p', { class: 'meta fb-method', 'data-test': 'method' }, t.method),
      h('section', { class: 'section', 'aria-labelledby': 'fb-tk-h' }, h('h2', { id: 'fb-tk-h' }, `Response measures, ${t.period.label.toLowerCase()}`),
        kpiRow(t.kpis, 'Each number is recalculated from the event log. Due dates are example settings, set locally, not a standard.'), followUpLine(t.followUps)),
      h('p', { class: 'meta fb-notfor' }, `Themes describe services and processes, never a person. ${t.guide.leftOut}`)));
  }
  setKids(box, h('div', { class: 'fb-themes' },
    h('div', { class: 'fb-filters' }, h('div', { class: 'fb-field' }, h('label', { for: 'fb-month' }, 'Period'), monthSel), h('div', { class: 'fb-field' }, h('label', { for: 'fb-t-service' }, 'Service'), svcSel)),
    out));
  await load();
  return { refresh: load };
}
