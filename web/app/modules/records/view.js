// Health records and information: the screens, on one page address (#/records). The role decides
// what shows first:
//   records clerk     Find a folder (phone first): type its code, see where it was last, one big
//                     button per move, Undo; then the folders asked for, oldest first.
//   records manager   Four counts with definitions, the requests waiting, Find a folder, Record
//                     retrieval time, folders out longest, the guide and its switch.
//   clinic and ward   Ask for a folder, and the requests waiting with Cancel.
// Every read and write goes through ctx.run, the same commands an agent would use. Operations only:
// where a folder is and requests for it; nothing inside a folder; no typed text but a folder number.
import { h, setKids, fmtWait, moduleStyle, redrawOnChange, TAP_GUARD_MS } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';

const LIBRARY = 'dept-records';
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
const label = (fid) => `Folder F${Number(String(fid).slice(3))}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const hhmm = (iso, off) => new Date(Date.parse(iso) + off * 60e3).toISOString().slice(11, 16);
// A time from an earlier day says so, so it never reads as later today.
function when(iso, now, off) {
  const a = new Date(Date.parse(iso) + off * 60e3); const n = new Date(Date.parse(now) + off * 60e3);
  const days = Math.round((Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()) - Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate())) / 864e5);
  if (days === 0) return hhmm(iso, off);
  if (days === 1) return `yesterday ${hhmm(iso, off)}`;
  if (days === -1) return `tomorrow ${hhmm(iso, off)}`;
  return `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]} ${hhmm(iso, off)}`;
}
function screenFor(role) {
  if (role === 'records-clerk') return 'clerk';
  if (role === 'records-manager') return 'manager';
  if (can(role, 'ospeli_records_request')) return 'ask';
  return 'none';
}

// What a person opened, picked or typed stays when the page is drawn again.
const ui = { folder: null, typed: '', notFound: '', open: null, picks: {}, ask: { typed: '', to: null, by: null }, said: '', scroll: false, lockUntil: 0 };
const toggle = (k) => { ui.open = ui.open === k ? null : k; ui.picks = {}; };

export async function render(el, ctx) {
  await moduleStyle('records');
  const screen = screenFor(ctx.role);
  const titles = { clerk: 'Find a folder', manager: 'Health records library', ask: 'Ask for a folder', none: 'Health records' };
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Health records and information'), h('h1', {}, titles[screen])));
  const body = h('div', { class: 'rec-body' });
  const props = screen === 'manager' || screen === 'clerk' ? proposalsCard(ctx, { describe: describeProposal, match: (p) => p.command.startsWith('ospeli_records_') }) : null;
  const root = h('div', { class: 'mod-records rec', 'data-screen': screen, 'data-role': ctx.role }, head, body);
  el.append(root);
  let last = {};
  let unlock = null;
  root.addEventListener('rec-redraw', () => draw(last));
  root.addEventListener('rec-reload', () => view.load());
  const view = { async load() {
    const d = {};
    if (screen === 'none') { draw(d); return; }
    const jobs = [ctx.run('ospeli_records_requests', { limit: 100 }).then((x) => { d.requests = x; })];
    if (screen === 'manager') jobs.push(ctx.run('ospeli_records_overview', { days: 30 }).then((x) => { d.overview = x; }));
    if (ui.folder && screen !== 'ask') {
      jobs.push(ctx.run('ospeli_records_folder_find', { folder: ui.folder }).then((x) => { d.folder = x; }).catch(() => { ui.notFound = `No ${label(ui.folder)} here. Check the number on the folder's label.`; ui.folder = null; }));
    }
    await Promise.all(jobs);
    draw(d);
    if (props) await props.load();
  } };
  // Save a step. No "busy" guard on purpose: a second quick tap reaches the command, which saves once
  // and answers "already saved". After the redraw the buttons wait a moment before they take a tap,
  // so a second tap never lands on a button that now means something else.
  // Taps are answered in the order they came: the second waits for the first. Otherwise the second
  // tap's "already saved" (nothing to write, so quick) comes back before the first tap's "Saved"
  // and is overwritten by it, and the person never learns the second tap saved nothing.
  let inOrder = Promise.resolve();
  function act(cmd, input, words) {
    const done = inOrder.then(() => actNow(cmd, input, words));
    inOrder = done.catch(() => {});
    return done;
  }
  async function actNow(cmd, input, words) {
    try {
      const out = await ctx.run(cmd, input);
      ui.open = null; ui.picks = {};
      ui.said = out?.status === 'proposed' ? 'Sent as a proposal: a person decides.' : out?.already ? `Already saved. ${words}` : `Saved. ${words}`;
      return out;
    } catch (err) { ui.said = `Not saved. ${err.message}`; return null; } finally {
      ctx.toast(ui.said);
      ui.lockUntil = Date.now() + TAP_GUARD_MS;
      await view.load();
    }
  }
  function draw(d) {
    last = d;
    const kids = [];
    if (offline()) kids.push(h('p', { class: 'card notice' }, 'No connection to the site: steps cannot be saved. Note the folder and the time on paper and enter it when back in signal.'));
    if (d.requests && !d.requests.libraryReady) kids.push(h('p', { class: 'card notice', 'data-test': 'no-library' }, 'This device\'s example hospital has no health records library yet, so there are no folders to track. Reset the example under Data to add one.'));
    if (screen === 'clerk') kids.push(...clerkScreen(ctx, d, act));
    if (screen === 'manager') kids.push(...managerScreen(ctx, d, act, props));
    if (screen === 'ask') kids.push(...askScreen(ctx, d, act));
    if (screen === 'none') kids.push(h('p', { class: 'card notice', 'data-test': 'read-only' }, `Read only for your role. ${roleNames('ospeli_records_folder_move')} move folders here; ${roleNames('ospeli_records_request').split(', ').filter((n) => !/^Records/.test(n)).join(', ')} can ask for a folder.`));
    kids.push(h('p', { class: 'meta rec-later', 'data-test': 'coming-later' }, 'Coming later: clinic pull list, coding queue, release of information. Not planned: duplicate review (it needs names and dates of birth, which Ospeli never holds).'));
    setKids(body, ...kids);
    // Buttons drawn just after a save wait a moment before they take a tap.
    clearTimeout(unlock);
    const wait = ui.lockUntil - Date.now();
    if (wait > 0) {
      const locked = [...body.querySelectorAll('button[data-lock]:not([disabled])')];
      for (const b of locked) { b.disabled = true; b.dataset.settling = ''; }
      unlock = setTimeout(() => { for (const b of locked) if (b.isConnected) { b.disabled = false; delete b.dataset.settling; } }, wait);
    }
    root.dataset.drawn = String(Number(root.dataset.drawn || 0) + 1);
    if (ui.scroll) { ui.scroll = false; body.querySelector('[data-test="folder"]')?.scrollIntoView({ block: 'start' }); }
  }
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  const tick = setInterval(() => view.load(), 60e3); // keep the waits fresh
  return () => { off(); clearInterval(tick); clearTimeout(unlock); };
}

function describeProposal(p) {
  const i = p.input || {};
  const f = i.folder ? label(i.folder) : '';
  switch (p.command) {
    case 'ospeli_records_request': return `Ask for ${f} at ${i.to}`;
    case 'ospeli_records_request_cancel': return `Cancel request R${Number(String(i.request || '').slice(3))}`;
    default: return null;
  }
}

const btn = (text, cmd, onclick, { cls = 'btn', test = null, disabled = false, lock = true } = {}) => h('button', { class: cls, type: 'button', ...(cmd ? { 'data-cmd': cmd } : {}), ...(test ? { 'data-test': test } : {}), ...(lock ? { 'data-lock': '' } : {}), disabled: disabled || (!!cmd && offline()), onclick }, text);
const chip = (text, picked, onclick, test) => h('button', { class: `chip-btn${picked ? ' picked' : ''}`, type: 'button', 'aria-pressed': picked ? 'true' : 'false', 'data-test': test, onclick }, text);
const redraw = (e) => e.currentTarget.dispatchEvent(new CustomEvent('rec-redraw', { bubbles: true }));
const reload = (e) => e.currentTarget.dispatchEvent(new CustomEvent('rec-reload', { bubbles: true }));
function picks(key, entries, onPick) {
  return h('div', { class: 'rec-choices', role: 'group' }, entries.map(([pid, word]) => chip(word, ui.picks[key] === pid, (e) => { ui.picks[key] = pid; onPick?.(pid); redraw(e); }, `pick-${pid}`)));
}

// The folder number box: "F" and digits only. The code it makes is an id, never typed text.
function finder(ctx, onFind) {
  const input = h('input', { id: 'rec-folder', class: 'rec-input', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '5', autocomplete: 'off', 'data-test': 'folder-input', value: ui.typed, 'aria-describedby': 'rec-folder-help' });
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 5); ui.typed = input.value; });
  const form = h('form', { class: 'card rec-find', 'data-test': 'find-form', role: 'search' },
    h('label', { for: 'rec-folder', class: 'rec-label' }, 'Folder number'),
    h('div', { class: 'rec-find-row' }, h('span', { class: 'rec-prefix', 'aria-hidden': 'true' }, 'F'), input, h('button', { class: 'btn', type: 'submit', 'data-test': 'find' }, 'Find')),
    h('p', { class: 'meta', id: 'rec-folder-help' }, 'The number on the folder\'s Ospeli label, for example 12 for Folder F12.'),
    ui.notFound ? h('p', { class: 'rec-warn', role: 'alert', 'data-test': 'not-found' }, ui.notFound) : null);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const n = Number(input.value);
    ui.notFound = ''; ui.open = null; ui.picks = {}; ui.said = '';
    if (!Number.isInteger(n) || n < 1 || n > 99999) { ui.notFound = 'Type the folder\'s number, for example 12.'; ui.folder = null; } else { ui.folder = `fo-${String(n).padStart(5, '0')}`; ui.scroll = true; }
    onFind(form);
  });
  return form;
}
const openFolder = (fid) => (e) => { ui.folder = fid; ui.typed = String(Number(fid.slice(3))); ui.notFound = ''; ui.open = null; ui.picks = {}; ui.said = ''; ui.scroll = true; reload(e); };

// ---------------------------------------------------------------- the folder card
function folderCard(ctx, d, act) {
  const f = d.folder;
  if (!f) return null;
  const off = d.requests?.offsetMinutes ?? 0;
  const places = d.requests?.places || [];
  const name = (pid) => (pid === LIBRARY ? 'Library' : places.find((p) => p.id === pid)?.name || 'A place');
  const mayMove = can(ctx.role, 'ospeli_records_folder_move');
  const card = h('section', { class: `card rec-folder rec-${f.state}`, 'data-test': 'folder', 'data-folder': f.folder, 'data-state': f.state, 'aria-labelledby': 'rec-folder-h' },
    h('h2', { id: 'rec-folder-h' }, f.label, ' ', h('span', { class: 'pill rec-pill' }, f.stateWord)),
    h('p', { class: 'rec-now', 'data-test': 'now' }, f.state === 'missing' ? `Cannot find since ${when(f.since, f.asOf, off)} (${fmtWait(f.sinceMinutes)} ago). Last recorded: ${f.placeName}.` : `Now: ${f.placeName} · since ${when(f.since, f.asOf, off)} (${fmtWait(f.sinceMinutes)} ago)`));
  if (ui.said) card.append(h('p', { class: 'rec-said', role: 'status', 'data-test': 'said' }, ui.said));
  if (f.state === 'missing') card.append(h('div', { class: 'rec-check', 'data-test': 'check-places' }, h('p', { class: 'rec-label' }, 'Places to check:'), h('ol', {}, f.checkPlaces.map((p) => h('li', {}, p.name)))));
  if (f.requests.length) card.append(h('ul', { class: 'rec-asked', 'data-test': 'asked' }, f.requests.map((r) => h('li', {}, `Asked for: ${r.toName}, waiting ${fmtWait(r.waitMinutes)}${r.neededBy ? `, needed by ${when(r.neededBy, f.asOf, off)}${Date.parse(r.neededBy) < Date.parse(f.asOf) ? ' (late)' : ''}` : ''}`))));
  if (!mayMove) { card.append(h('p', { class: 'meta' }, `${roleNames('ospeli_records_folder_move')} move folders.`)); return card; }
  const acts = h('div', { class: 'rec-acts' });
  const move = (step, extra, words) => act('ospeli_records_folder_move', { folder: f.folder, step, ...extra }, words);
  const sendBtn = (primary) => btn('Sent to…', null, (e) => { toggle('send'); redraw(e); }, { cls: primary ? 'btn' : 'btn btn-ghost', test: 'send-open' });
  if (f.state === 'out') {
    acts.append(btn('Back in library: to file', 'ospeli_records_folder_move', () => move('back', {}, `${f.label} back in the library, to file.`), { test: 'back' }), sendBtn(false));
  } else if (f.state === 'to-file') {
    acts.append(sendBtn(false), btn('Filed on shelf', 'ospeli_records_folder_move', () => move('filed', {}, `${f.label} filed on the shelf.`), { test: 'filed' }));
  } else if (f.state === 'filed') {
    acts.append(sendBtn(true));
  } else {
    acts.append(btn('Found…', null, (e) => { toggle('found'); redraw(e); }, { test: 'found-open' }));
  }
  card.append(acts);
  // Sent to: the places that asked first, then every other place.
  if (ui.open === 'send') {
    const asked = f.requests.map((r) => r.to);
    const rest = places.filter((p) => !asked.includes(p.id) && !(f.state === 'out' && p.id === f.place));
    const pick = ui.picks.to;
    card.append(h('div', { class: 'rec-form', 'data-test': 'send-form' },
      asked.length ? [h('p', { class: 'rec-label' }, 'Asked for at:'), picks('to', [...new Set(asked)].map((pid) => [pid, name(pid)]))] : null,
      h('p', { class: 'rec-label' }, asked.length ? 'Or another place:' : 'Sent to which place?'), picks('to', rest.map((p) => [p.id, p.name])),
      btn(pick ? `Save: sent to ${name(pick)}` : 'Pick a place first', 'ospeli_records_folder_move', () => move('sent', { to: pick }, `${f.label} sent to ${name(pick)}.`), { test: 'save-sent', disabled: !pick }),
      btn('Cancel', null, (e) => { toggle('send'); redraw(e); }, { cls: 'btn btn-ghost', lock: false })));
  }
  if (ui.open === 'found') {
    const pick = ui.picks.found;
    card.append(h('div', { class: 'rec-form', 'data-test': 'found-form' }, h('p', { class: 'rec-label' }, 'Found where?'),
      picks('found', [[LIBRARY, 'In the library'], ...f.checkPlaces.filter((p) => p.id !== LIBRARY).map((p) => [p.id, p.name]), ...places.filter((p) => !f.checkPlaces.some((c) => c.id === p.id)).map((p) => [p.id, p.name])]),
      btn(pick ? `Save: found ${pick === LIBRARY ? 'in the library' : `at ${name(pick)}`}` : 'Pick where first', 'ospeli_records_folder_missing', () => act('ospeli_records_folder_missing', { folder: f.folder, missing: false, to: pick }, `${f.label} found.`), { test: 'save-found', disabled: !pick }),
      btn('Cancel', null, (e) => { toggle('found'); redraw(e); }, { cls: 'btn btn-ghost', lock: false })));
  }
  // Last three moves, and Undo under the last one.
  if (f.moves.length) {
    card.append(h('h3', { class: 'rec-h3' }, 'Last moves'), h('ol', { class: 'rec-moves', 'data-test': 'moves' }, f.moves.map((m) => h('li', {},
      h('b', {}, when(m.at, f.asOf, off)), ' ', m.step === 'sent' ? `Sent to ${m.toName}` : m.step === 'found' ? `Found: ${m.toName}` : m.stepWord))));
  }
  if (f.undo && can(ctx.role, 'ospeli_records_undo')) {
    card.append(btn(`Undo: ${f.undo.words}`, 'ospeli_records_undo', () => act('ospeli_records_undo', { seq: f.undo.seq }, 'Undone. The move and the undo both stay in the record.'), { cls: 'btn btn-ghost', test: 'undo' }),
      h('p', { class: 'meta' }, `Undo is open for ${f.undo.minutesLeft} more min (10 minutes: an example setting).`));
  }
  if (f.state !== 'missing') {
    card.append(h('div', { class: 'rec-missing' }, h('p', { class: 'meta' }, 'Not where the record says?'),
      btn('Cannot find', 'ospeli_records_folder_missing', () => act('ospeli_records_folder_missing', { folder: f.folder, missing: true }, `${f.label} marked "cannot find".`), { cls: 'btn btn-ghost rec-cannot', test: 'cannot-find' })));
  }
  return card;
}

// ---------------------------------------------------------------- the waiting list
function waitingList(ctx, d, act, { overIds = new Set(), opener = true } = {}) {
  const q = d.requests;
  if (!q) return null;
  const off = q.offsetMinutes ?? 0;
  const sec = h('section', { class: 'section', 'data-test': 'waiting' }, h('h2', {}, `Asked for, waiting (${q.total})`));
  if (!q.requests.length) { sec.append(h('p', { class: 'meta' }, 'Nothing waiting.')); return sec; }
  const mayCancel = can(ctx.role, 'ospeli_records_request_cancel');
  const list = h('ul', { class: 'rec-rows' });
  for (const r of q.requests) {
    const k = `cancel:${r.request}`;
    const li = h('li', { class: `card rec-row${overIds.has(r.request) ? ' rec-over' : ''}`, 'data-request': r.request, 'data-folder': r.folder },
      h('p', { class: 'rec-row-head' }, h('b', {}, r.folderLabel), ` to ${r.toName}`, overIds.has(r.request) ? h('span', { class: 'pill rec-over-pill' }, 'Over 60 min') : null),
      h('p', { class: 'meta' }, `Waiting ${fmtWait(r.waitMinutes)}${r.neededBy ? ` · needed by ${when(r.neededBy, q.asOf, off)}${Date.parse(r.neededBy) < Date.parse(q.asOf) ? ' (late)' : ''}` : ' · as soon as possible'} · ${r.folderStateWord || 'Unknown folder'}`));
    const row = h('div', { class: 'rec-acts' });
    if (opener) row.append(btn(`Open ${r.folderLabel}`, null, openFolder(r.folder), { cls: 'btn btn-ghost', test: `open-${r.folder}`, lock: false }));
    if (mayCancel) row.append(btn(ui.open === k ? 'Keep it' : 'Cancel request', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost', test: 'cancel-open', lock: false }));
    li.append(row);
    if (ui.open === k) {
      const why = ui.picks.why;
      li.append(h('div', { class: 'rec-form' }, h('p', { class: 'rec-label' }, 'Why cancel?'), picks('why', Object.entries(q.picks.cancelReasons)),
        btn(why ? `Save: cancel (${q.picks.cancelReasons[why].toLowerCase()})` : 'Pick a reason first', 'ospeli_records_request_cancel', () => act('ospeli_records_request_cancel', { request: r.request, reason: why }, `${r.label} cancelled.`), { test: 'save-cancel', disabled: !why })));
    }
    list.append(li);
  }
  sec.append(list);
  if (q.truncated) sec.append(h('p', { class: 'meta' }, `Showing the oldest ${q.requests.length} of ${q.total}.`));
  return sec;
}

// ---------------------------------------------------------------- ask for a folder
function askForm(ctx, d, act) {
  const q = d.requests;
  if (!q?.libraryReady || !can(ctx.role, 'ospeli_records_request')) return null;
  const a = ui.ask;
  const n = Number(a.typed);
  const fid = Number.isInteger(n) && n >= 1 && n <= 99999 ? `fo-${String(n).padStart(5, '0')}` : null;
  const input = h('input', { id: 'rec-ask-folder', class: 'rec-input', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '5', autocomplete: 'off', 'data-test': 'ask-folder', value: a.typed });
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 5); a.typed = input.value; const s = input.closest('form')?.querySelector('[data-test="save-ask"]'); if (s) { s.disabled = !(input.value && a.to); s.textContent = askWords(); } });
  const placeName = (pid) => q.places.find((p) => p.id === pid)?.name;
  const nowMs = Date.parse(q.asOf); const off = q.offsetMinutes ?? 0;
  const tomorrow8 = (() => { const l = new Date(nowMs + off * 60e3); return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() + 1, 8) - off * 60e3).toISOString(); })();
  const BY = { asap: ['As soon as possible', null], h1: ['Within 1 hour', new Date(nowMs + 3600e3).toISOString()], h2: ['Within 2 hours', new Date(nowMs + 7200e3).toISOString()], tomorrow: ['Tomorrow 08:00', tomorrow8] };
  const askWords = () => (a.typed && a.to ? `Ask for Folder F${Number(a.typed)} at ${placeName(a.to)}` : 'Type the folder number and pick a place');
  const form = h('form', { class: 'card rec-form rec-ask', 'data-test': 'ask-form' },
    h('h2', {}, 'Ask for a folder'),
    h('label', { for: 'rec-ask-folder', class: 'rec-label' }, 'Folder number'), h('div', { class: 'rec-find-row' }, h('span', { class: 'rec-prefix', 'aria-hidden': 'true' }, 'F'), input),
    h('p', { class: 'rec-label' }, 'Needed at:'),
    h('div', { class: 'rec-choices', role: 'group' }, q.places.map((p) => chip(p.name, a.to === p.id, (e) => { a.to = p.id; redraw(e); }, `ask-to-${p.id}`))),
    h('p', { class: 'rec-label' }, 'Needed by:'),
    h('div', { class: 'rec-choices', role: 'group' }, Object.entries(BY).map(([k, [w]]) => chip(w, (a.by || 'asap') === k, (e) => { a.by = k; redraw(e); }, `ask-by-${k}`))),
    btn(askWords(), 'ospeli_records_request', null, { test: 'save-ask', disabled: !(fid && a.to) }));
  form.querySelector('[data-test="save-ask"]').type = 'submit';
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nn = Number(a.typed);
    if (!(Number.isInteger(nn) && nn >= 1 && a.to)) return;
    const folder = `fo-${String(nn).padStart(5, '0')}`;
    const by = BY[a.by || 'asap'][1];
    const out = await act('ospeli_records_request', { folder, to: a.to, ...(by ? { neededBy: by } : {}) }, `Folder F${nn} asked for at ${placeName(a.to)}.`);
    if (out) { a.typed = ''; a.to = null; a.by = null; }
  });
  return [ui.said && !ui.folder ? h('p', { class: 'rec-said', role: 'status', 'data-test': 'said' }, ui.said) : null, form];
}

// ---------------------------------------------------------------- the records clerk (phone first)
function clerkScreen(ctx, d, act) {
  const out = [];
  const ready = d.requests?.libraryReady;
  if (ready) out.push(finder(ctx, (form) => form.dispatchEvent(new CustomEvent('rec-reload', { bubbles: true }))), folderCard(ctx, d, act));
  out.push(waitingList(ctx, d, act));
  if (ready) out.push(h('details', { class: 'rec-more', 'data-test': 'ask-more', ...(ui.ask.typed || ui.ask.to ? { open: true } : {}) }, h('summary', {}, 'Ask for a folder for someone'), askForm(ctx, d, act)));
  return out;
}

// ---------------------------------------------------------------- the records manager
function managerScreen(ctx, d, act, props) {
  const o = d.overview;
  if (!o) return [];
  const out = [];
  const oldestWords = (c) => {
    if (!c.oldest) return 'None now.';
    if (c.id === 'out' || c.id === 'missing') return `Oldest: ${c.oldest.words}, ${c.oldest.days} ${c.oldest.days === 1 ? 'day' : 'days'}`;
    return `Oldest: ${c.oldest.words}, ${fmtWait(c.oldest.minutes)}`;
  };
  out.push(h('ul', { class: 'rec-stats', 'data-test': 'counts' }, o.counts.map((c) => h('li', { class: `card rec-stat${c.id === 'missing' && c.count ? ' rec-stat-warn' : ''}`, 'data-count': c.id },
    h('p', { class: 'rec-stat-num' }, String(c.count)), h('p', { class: 'rec-stat-name' }, c.name), h('p', { class: 'meta' }, oldestWords(c)),
    h('details', { class: 'rec-more' }, h('summary', {}, 'What it counts'), h('p', {}, c.definition), h('p', {}, `Source: ${c.source}.`))))));
  const long = o.guide.on ? o.guide.suggestions.find((s) => s.rule === 'long-wait') : null;
  out.push(waitingList(ctx, d, act, { overIds: new Set((long?.requests || []).map((r) => r.request)) }));
  if (d.requests?.libraryReady) out.push(h('section', { class: 'section', 'data-test': 'find-section' }, h('h2', {}, 'Find a folder'), finder(ctx, (form) => form.dispatchEvent(new CustomEvent('rec-reload', { bubbles: true }))), folderCard(ctx, d, act)));
  // Record retrieval time.
  const k = o.kpis[0];
  out.push(h('section', { class: 'section card rec-kpi', 'data-kpi': k.id }, h('h2', {}, `${k.name}, last 30 days`),
    h('p', { class: 'rec-kpi-value' }, k.value == null ? 'None yet' : `Median ${fmtWait(k.value)}`),
    h('p', {}, k.value == null ? `No request delivered in the period. ${k.open} waiting now.` : `90th percentile ${fmtWait(k.p90)} · ${k.n} delivered · ${k.open} still waiting (not in the median)`),
    h('details', { class: 'rec-more' }, h('summary', {}, 'How it is worked out'), h('p', {}, k.definition), h('p', {}, `Leaves out: ${k.leavesOut}`), h('p', {}, `Source: ${k.source}.`), h('p', {}, k.targetText))));
  if (o.longestOut.length) {
    out.push(h('section', { class: 'section', 'data-test': 'longest-out' }, h('h2', {}, 'Out of the library longest'), h('ul', { class: 'rec-rows' }, o.longestOut.map((x) => h('li', { class: 'card rec-row' },
      h('p', { class: 'rec-row-head' }, h('b', {}, x.label), ` at ${x.placeName} · ${x.days} ${x.days === 1 ? 'day' : 'days'}`),
      h('div', { class: 'rec-acts' }, btn(`Open ${x.label}`, null, openFolder(x.folder), { cls: 'btn btn-ghost', test: `open-${x.folder}`, lock: false })))))));
  }
  // The guide.
  const g = o.guide;
  const guide = h('section', { class: 'section card', 'data-test': 'guide' }, h('h2', {}, `Guide: ${g.on ? 'on' : 'off'}`),
    h('p', { class: 'meta' }, 'Two fixed rules that suggest. A person decides. With the guide off everything else works the same. No AI model is used.'));
  if (g.on) {
    if (!g.suggestions.length) guide.append(h('p', {}, 'Nothing to suggest now.'));
    for (const s of g.suggestions) {
      const items = s.rule === 'missing-search'
        ? s.folders.map((x) => `${x.label}, cannot find for ${x.days} days: check ${x.places.map((p) => (p.id === LIBRARY ? 'the library' : p.name)).join(', ')}`)
        : s.requests.map((x) => `${x.label} for ${x.folderLabel} to ${x.toName}, waiting ${fmtWait(x.waitMinutes)}`);
      guide.append(h('div', { class: 'rec-sugg', 'data-rule': s.rule }, h('p', {}, h('b', {}, s.words)), h('ul', {}, items.slice(0, 5).map((t) => h('li', {}, t))),
        items.length > 5 ? h('p', { class: 'meta' }, `and ${items.length - 5} more`) : null, h('p', { class: 'meta' }, `Basis: ${s.basis}`)));
    }
  }
  guide.append(h('details', { class: 'rec-more' }, h('summary', {}, 'The rules and their basis'), ...g.rules.map((r) => h('p', {}, h('b', {}, r.words), ' ', r.basis))));
  if (can(ctx.role, 'ospeli_records_guide_set')) guide.append(btn(g.on ? 'Switch the guide off' : 'Switch the guide on', 'ospeli_records_guide_set', () => act('ospeli_records_guide_set', { on: !g.on }, `Guide ${g.on ? 'off' : 'on'}.`), { cls: 'btn btn-ghost', test: 'guide-switch' }));
  out.push(guide);
  if (props) out.push(props.el);
  out.push(h('p', { class: 'meta rec-note' }, o.note));
  return out;
}

// ---------------------------------------------------------------- clinics and wards
function askScreen(ctx, d, act) {
  return [h('p', { class: 'meta' }, `${roleNames('ospeli_records_folder_move')} find and send folders; you ask for them here.`), askForm(ctx, d, act), waitingList(ctx, d, act, { opener: false })];
}
