// Infection prevention operations: the screens. Every read and write goes through ctx.run, the same
// commands an agent would use, so the page works the same on a site's own server.
//   #/ipc/audit     Audit round (ward nurse, phone first): pick the area, count hand hygiene done or
//                   missed with two big buttons (or tick the environment items), save, see the score,
//                   and add a follow-up action (the shared action object)
//   #/ipc/rooms     Isolation rooms: each room's state and time in state; change it as seen
//   #/ipc/results   Audit results (infection prevention lead, 1280 px): the four measures with
//                   definitions, each area by month, each round with its actions, the guide and its switch
// Areas and rooms, never a person; nothing about a patient.
import { h, setKids, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';

const TITLES = { audit: 'Audit round', rooms: 'Isolation rooms', results: 'Audit results' };
function screensFor(role) {
  if (role === 'ward-nurse' || role === 'ae-nic') return ['audit', 'rooms'];
  if (role === 'ipc-nurse') return ['audit', 'rooms', 'results'];
  if (role === 'ipc-lead') return ['results', 'audit', 'rooms'];
  return ['rooms', 'results'];
}
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const roleName = (r) => roleById(r)?.name || r;
const offline = () => document.documentElement.dataset.site === 'offline';
const AREA_KEY = 'ospeli-ipc-area';
const remembered = () => { try { return localStorage.getItem(AREA_KEY); } catch { return null; } };
const remember = (id) => { try { localStorage.setItem(AREA_KEY, id); } catch { /* private window: not remembered */ } };
// A count in progress is kept on this device until it is saved (#296 panel blocker 1): a phone between
// tasks often reloads the tab. Counts and picks only, never a name. One draft per role on the device (#296
// lane C run 6): the draft being counted now sits under DRAFT_KEY; when another role starts counting on the
// same phone, the earlier draft is set aside under DRAFT_KEY:<role> until that role comes back or saves.
const DRAFT_KEY = 'ospeli-ipc-draft';
const parkedKey = (role) => `${DRAFT_KEY}:${role}`;
function cleanDraft(d, role) {
  if (!d || d.role !== role || !['hand-hygiene', 'environment'].includes(d.audit)) return null;
  const n = (x) => (Number.isInteger(x) && x >= 0 && x <= 200 ? x : 0);
  const taps = Array.isArray(d.taps) ? d.taps.filter((t) => t === 'done' || t === 'missed').slice(-400) : [];
  return { area: typeof d.area === 'string' ? d.area : null, audit: d.audit, done: n(d.done), missed: n(d.missed), taps,
    minutes: Number.isInteger(d.minutes) ? d.minutes : null, items: d.items && typeof d.items === 'object' ? { ...d.items } : {} };
}
const getJson = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
function readDraft(role) {
  const now = getJson(DRAFT_KEY);
  return now?.role === role ? cleanDraft(now, role) : cleanDraft(getJson(parkedKey(role)), role);
}
// d is this role's draft, or null once it is saved.
function writeDraft(role, d) {
  try {
    const now = getJson(DRAFT_KEY);
    if (now && now.role !== role && typeof now.role === 'string') localStorage.setItem(parkedKey(now.role), JSON.stringify(now));
    localStorage.removeItem(parkedKey(role));
    if (d) localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    else if (!now || now.role === role) localStorage.removeItem(DRAFT_KEY);
  } catch { /* private window: not kept */ }
}
const pct = (x) => (x == null ? 'None yet' : `${Math.round(x * 100)}%`);
const ofWords = (x) => (x?.denominator ? `${x.numerator} of ${x.denominator} (${pct(x.value)})` : 'No round yet');
const sinceWords = (m) => (m == null ? '' : m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} days`);
const OWNER_ROLES = ['ward-nurse', 'ipc-nurse', 'ipc-lead', 'cleaner', 'support-supervisor', 'estates-tech', 'storekeeper'];
const openPanels = new Set();
const IPC_ROLES = ['ipc-nurse', 'ipc-lead'];
// Who may take a round back: the role that recorded it, or the infection prevention team (#296 blocker 3).
const mayTakeBack = (role, byRole) => role === byRole || IPC_ROLES.includes(role);
const detailsBox = (label, test, key, ...kids) => h('details', { class: 'ipc-more', 'data-test': test, open: openPanels.has(key),
  ontoggle: (e) => { if (e.currentTarget.open) openPanels.add(key); else openPanels.delete(key); } }, h('summary', {}, label), ...kids);

// A follow-up action on the shared action object: what (never who), a role, an optional date.
// `form` is kept by the caller across redraws; typing changes only the button's words.
function actionFields({ box, idBase, form, today, scope, tests = false, onSave }) {
  const missingOf = () => (form.title.trim().length < 3 ? 'Say what is to be done' : !form.owner ? 'Pick who does it (a role)' : null);
  const refresh = () => {
    const btn = box.querySelector(`${scope} [data-cmd="ospeli_actions_create"]`);
    if (!btn) return;
    const missing = missingOf();
    btn.disabled = !!missing || offline();
    btn.textContent = missing || 'Save the action';
  };
  const t = (id) => (tests ? { 'data-test': id } : {});
  const missing = missingOf();
  return [
    h('label', { class: 'ipc-label', for: `${idBase}-title` }, 'What is to be done (never who)'),
    h('input', { id: `${idBase}-title`, class: 'ipc-input', type: 'text', maxlength: 80, value: form.title, ...t('action-title'), oninput: (e) => { form.title = e.currentTarget.value; refresh(); } }),
    h('label', { class: 'ipc-label', for: `${idBase}-owner` }, 'Who does it'),
    h('select', { id: `${idBase}-owner`, class: 'ipc-input', ...t('action-owner'), onchange: (e) => { form.owner = e.currentTarget.value; refresh(); } },
      h('option', { value: '', selected: !form.owner }, 'Pick a role'), OWNER_ROLES.filter((r) => roleById(r)).map((r) => h('option', { value: r, selected: form.owner === r }, roleName(r)))),
    h('label', { class: 'ipc-label', for: `${idBase}-due` }, 'Due by (optional)'),
    h('input', { id: `${idBase}-due`, class: 'ipc-input', type: 'date', min: today, value: form.due, ...t('action-due'), onchange: (e) => { form.due = e.currentTarget.value; } }),
    h('button', { class: 'btn ipc-save', type: 'button', 'data-cmd': 'ospeli_actions_create', ...t('save-action'), disabled: !!missing || offline(),
      onclick: (e) => { e.currentTarget.disabled = true; onSave(); } }, missing || 'Save the action'),
  ];
}
const emptyAction = () => ({ title: '', owner: '', due: '' });

export async function render(el, ctx) {
  await moduleStyle('ipc');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Infection prevention'), h('h1', {}, TITLES[screen])));
  const tabs = screens.length > 1 ? h('nav', { class: 'ipc-tabs', 'aria-label': 'Infection prevention' },
    screens.map((s) => h('a', { href: `#/ipc/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s]))) : null;
  const view = { audit: auditScreen, rooms: roomsScreen, results: resultsScreen }[screen](ctx);
  const root = h('div', { class: 'mod-ipc ipc', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, view.el);
  el.append(root);
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  const tick = setInterval(() => view.load(), 60e3);
  return () => { off(); clearInterval(tick); };
}

// One command for a person, safely: a second tap while the first runs does nothing; after it, one full reload.
function runner(ctx, reload) {
  let busy = false;
  return async function act(cmd, input, words, { onDone = null } = {}) {
    if (busy) return null;
    busy = true;
    try {
      const out = await ctx.run(cmd, input);
      if (words) ctx.toast(out?.status === 'proposed' ? `Suggested: ${words}. It waits for a person.` : words);
      if (onDone) onDone(out);
      return out;
    } catch (err) {
      ctx.toast(`Not saved. ${err.message}`);
      return null;
    } finally {
      busy = false;
      await reload();
    }
  };
}
const proposalWords = (p) => {
  const i = p.input || {};
  if (p.command === 'ospeli_ipc_round_ask') return `Ask for a ${i.audit === 'environment' ? 'environment' : 'hand hygiene'} round in ${i.areaId}: ${i.reason}${i.sourceRule ? ` (guide rule: ${i.sourceRule})` : ''}`;
  if (p.command === 'ospeli_actions_create') return `Follow-up action: ${i.title} (owner: ${roleName(i.ownerRole)})`;
  return null;
};
const proposals = (ctx) => proposalsCard(ctx, { describe: proposalWords, match: (p) => /^ospeli_ipc_/.test(p.command) || (/^ospeli_actions_/.test(p.command) && p.input?.source?.kind === 'audit') });

// ---------------------------------------------------------------- Audit round (phone first)
function auditScreen(ctx) {
  const box = h('div', { class: 'ipc-audit' });
  // Kept across redraws: what the person picked and counted, until it is saved.
  const ui = { area: remembered(), audit: null, done: 0, missed: 0, taps: [], minutes: null, items: {}, saved: null, action: emptyAction() };
  const mayRecord = can(ctx.role, 'ospeli_ipc_round_record');
  const mayAction = can(ctx.role, 'ospeli_actions_create');
  const mayVoid = can(ctx.role, 'ospeli_ipc_round_void');
  const draft = mayRecord ? readDraft(ctx.role) : null;
  if (draft && (!draft.area || draft.area === ui.area)) Object.assign(ui, draft, { area: ui.area });
  // The draft is what is on the screen now: an audit picked and anything counted or ticked.
  // With no audit picked there is nothing new to keep, so a draft kept for another area stays as it is.
  const keepDraft = () => {
    if (!mayRecord || !ui.audit || !ui.area) return;
    writeDraft(ctx.role, { role: ctx.role, area: ui.area, audit: ui.audit, done: ui.done, missed: ui.missed, taps: ui.taps, minutes: ui.minutes, items: ui.items });
  };
  // Picking the area a kept draft is for, with nothing on the screen yet, brings that draft back.
  const restoreFor = (areaId) => {
    const d = mayRecord && !ui.audit ? readDraft(ctx.role) : null;
    if (d && d.area === areaId) Object.assign(ui, d, { area: areaId });
  };
  let data = null;
  const load = async () => {
    data = await ctx.run('ospeli_ipc_board', { limit: 100 });
    if (!data.areas.some((a) => a.id === ui.area)) ui.area = null;
    draw();
  };
  const act = runner(ctx, load);
  const reset = () => { Object.assign(ui, { done: 0, missed: 0, taps: [], minutes: null, items: {} }); };
  const change = () => { keepDraft(); draw(); };
  const tally = (kind) => { ui[kind]++; ui.taps.push(kind); change(); };

  function handForm() {
    const total = ui.done + ui.missed;
    const missing = !total ? 'Count at least one opportunity' : ui.minutes == null ? 'Pick how long you watched' : null;
    return [
      h('p', { class: 'ipc-hint' }, 'At each moment for hand hygiene you see, tap Done or Missed. Count what you see, never who.'),
      h('div', { class: 'ipc-tally' },
        h('button', { class: 'btn ipc-big ipc-done', type: 'button', 'data-test': 'tally-done', onclick: () => tally('done') }, h('span', {}, 'Done'), h('b', { 'data-test': 'count-done' }, String(ui.done))),
        h('button', { class: 'btn ipc-big ipc-missed', type: 'button', 'data-test': 'tally-missed', onclick: () => tally('missed') }, h('span', {}, 'Missed'), h('b', { 'data-test': 'count-missed' }, String(ui.missed)))),
      h('p', { class: 'ipc-line', 'data-test': 'tally-line', 'aria-live': 'polite' }, total ? `${total} opportunities: ${ui.done} done, ${ui.missed} missed (${pct(ui.done / total)})` : 'Nothing counted yet.'),
      ui.taps.length ? h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'tally-undo', onclick: () => { ui[ui.taps.pop()]--; change(); } }, `Take back the last tap (${ui.taps.at(-1) === 'done' ? 'Done' : 'Missed'})`) : null,
      h('p', { class: 'ipc-label' }, 'How long did you watch?'),
      h('div', { class: 'ipc-choices', role: 'group', 'aria-label': 'Minutes watched' }, data.picks.minutes.map((m) => h('button', { class: `btn btn-small btn-ghost${ui.minutes === m ? ' is-on' : ''}`, type: 'button',
        'data-minutes': m, 'aria-pressed': String(ui.minutes === m), onclick: () => { ui.minutes = m; change(); } }, `${m} min`))),
      h('button', { class: 'btn ipc-save', type: 'button', 'data-cmd': 'ospeli_ipc_round_record', 'data-test': 'save-round', disabled: !!missing || offline(),
        onclick: (e) => { e.currentTarget.disabled = true; save({ opportunities: total, done: ui.done, minutes: ui.minutes }); } },
      missing || `Save round: ${ui.done} of ${total} done`),
    ];
  }
  function envForm() {
    const vals = Object.values(ui.items);
    const met = vals.filter((v) => v === 'met').length; const checked = met + vals.filter((v) => v === 'not-met').length;
    return [
      h('p', { class: 'ipc-hint' }, 'For each item, tap what you see. Leave an item if you did not look at it.'),
      h('ul', { class: 'ipc-items' }, data.picks.envItems.map((it) => h('li', { class: 'ipc-item', 'data-item': it.id },
        h('p', {}, it.word),
        h('div', { class: 'ipc-choices', role: 'group', 'aria-label': it.word }, Object.entries(data.picks.itemResults).map(([k, w]) => h('button', {
          class: `btn btn-small btn-ghost ipc-res res-${k}${ui.items[it.id] === k ? ' is-on' : ''}`, type: 'button', 'data-result': k, 'aria-pressed': String(ui.items[it.id] === k),
          onclick: () => { ui.items[it.id] = k; change(); } }, w)))))),
      h('button', { class: 'btn ipc-save', type: 'button', 'data-cmd': 'ospeli_ipc_round_record', 'data-test': 'save-round', disabled: !checked || offline(),
        onclick: (e) => { e.currentTarget.disabled = true; save({ items: { ...ui.items } }); } },
      checked ? `Save round: ${met} of ${checked} met` : 'Mark at least one item met or not met'),
    ];
  }
  function save(counts) {
    const area = data.areas.find((a) => a.id === ui.area);
    const audit = ui.audit;
    act('ospeli_ipc_round_record', { areaId: ui.area, audit, ...counts }, null, { onDone: (out) => {
      ui.saved = { roundId: out.roundId, areaId: ui.area, areaName: area.name, audit, score: out.score, already: !!out.already, voided: null };
      ui.action = emptyAction();
      reset();
      ui.audit = null;
      writeDraft(ctx.role, null);
      ctx.toast(out.already ? 'Already saved a moment ago.' : 'Round saved.');
    } });
  }
  function savedCard() {
    const s = ui.saved;
    if (!s) return null;
    const scoreWords = `${s.audit === 'hand-hygiene' ? 'Hand hygiene' : 'Environment'}: ${s.score.numerator} of ${s.score.denominator} (${pct(s.score.value)})`;
    if (s.voided) {
      return h('section', { class: 'card ipc-saved is-voided', 'data-test': 'saved', 'data-round': s.roundId },
        h('h2', {}, `Taken back: ${s.areaName}`),
        h('p', { class: 'ipc-line', 'data-test': 'taken-back' }, `${scoreWords}, taken back (${s.voided}). It leaves every measure.`),
        h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'new-round', onclick: () => { ui.saved = null; draw(); } }, 'Start another round'));
    }
    return h('section', { class: 'card ipc-saved', 'data-test': 'saved', 'data-round': s.roundId },
      h('h2', {}, `Saved: ${s.areaName}`),
      h('p', { class: 'ipc-score', 'data-test': 'score' }, scoreWords),
      mayAction ? detailsBox('Add a follow-up action', 'add-action', `act:${s.roundId}`,
        ...actionFields({ box, idBase: 'ipc-act', form: ui.action, today: data.today, scope: '[data-test="saved"]', tests: true,
          onSave: () => act('ospeli_actions_create', { title: ui.action.title.trim(), ownerRole: ui.action.owner, source: { kind: 'audit', id: s.roundId }, placeId: s.areaId, ...(ui.action.due ? { dueDate: ui.action.due } : {}) },
            'Follow-up action saved', { onDone: () => { ui.action = emptyAction(); openPanels.delete(`act:${s.roundId}`); } }) })) : null,
      // Undo after Save (#296 blocker 2): the person who saved it takes it back here, with a picked reason.
      mayVoid ? detailsBox('Take back this round', 'take-back', `void:${s.roundId}`,
        h('p', { class: 'ipc-hint' }, 'Why? Pick one. The round stays in the log, marked, and leaves every measure.'),
        h('div', { class: 'ipc-choices' }, data.picks.voidReasons.map((reason) => h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_ipc_round_void', disabled: offline(),
          onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_ipc_round_void', { roundId: s.roundId, reason }, `Round taken back: ${reason}`, { onDone: () => { s.voided = reason; openPanels.delete(`void:${s.roundId}`); } }); } }, reason)))) : null,
      h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'new-round', onclick: () => { ui.saved = null; draw(); } }, 'Start another round'));
  }
  // A round this role began on another area and has not saved: say so, with one tap back to it.
  function keptElsewhere() {
    if (!mayRecord || ui.saved || ui.audit) return null;
    const d = readDraft(ctx.role);
    const where = d && d.area !== ui.area ? data.areas.find((a) => a.id === d.area) : null;
    if (!where) return null;
    const word = (data.picks.audits.find((x) => x.id === d.audit)?.word || 'audit').toLowerCase();
    const n = d.audit === 'hand-hygiene' ? d.done + d.missed : Object.keys(d.items).length;
    const what = d.audit === 'hand-hygiene' ? `${n} ${n === 1 ? 'opportunity' : 'opportunities'} counted` : `${n} ${n === 1 ? 'item' : 'items'} marked`;
    return h('div', { class: 'card notice ipc-kept', 'data-test': 'draft-elsewhere', role: 'status' },
      h('p', {}, `Your ${word} round on ${where.name} is kept: ${what}, not saved yet.`),
      h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'draft-go', onclick: () => { ui.area = where.id; remember(where.id); restoreFor(where.id); draw(); } }, `Go back to ${where.name}`));
  }
  function draw() {
    if (!data) return;
    const area = data.areas.find((a) => a.id === ui.area);
    setKids(box,
      offline() ? h('p', { class: 'card notice ipc-offline', role: 'status' }, data.offlineNote) : null,
      mayRecord ? null : h('p', { class: 'ipc-hint', 'data-test': 'read-only' }, `${roleName(ctx.role)} can see the audits. Rounds are recorded by: ${roleNames('ospeli_ipc_round_record')}.`),
      h('label', { class: 'ipc-label', for: 'ipc-area' }, 'Area'),
      h('select', { id: 'ipc-area', class: 'ipc-input', 'data-test': 'area', onchange: (e) => { ui.area = e.currentTarget.value || null; if (ui.area) remember(ui.area); ui.saved = null; restoreFor(ui.area); keepDraft(); draw(); } },
        h('option', { value: '', selected: !area }, 'Pick the area'), data.areas.map((a) => h('option', { value: a.id, selected: a.id === ui.area }, a.name))),
      area ? h('p', { class: 'meta', 'data-test': 'area-month' }, `This month: hand hygiene ${ofWords(area.handHygiene)}; environment ${ofWords(area.environment)}.`) : null,
      area && area.asks.length ? h('p', { class: 'card notice ipc-ask', 'data-test': 'asked' }, area.asks.map((x) => `${x.auditWord} round asked for (${x.reason}).`).join(' ')) : null,
      savedCard(),
      keptElsewhere(),
      area && mayRecord && !ui.saved ? [
        h('div', { class: 'ipc-choices ipc-kind', role: 'group', 'aria-label': 'Which audit' }, data.picks.audits.map((x) => h('button', { class: `btn ipc-kind-btn${ui.audit === x.id ? ' is-on' : ''}`, type: 'button',
          'data-audit': x.id, 'aria-pressed': String(ui.audit === x.id), onclick: () => { ui.audit = x.id; change(); } }, x.word))),
        ui.audit === 'hand-hygiene' ? handForm() : ui.audit === 'environment' ? envForm() : h('p', { class: 'ipc-hint' }, 'Pick which audit you are doing.'),
      ] : null,
      !area ? h('p', { class: 'card ipc-empty', 'data-test': 'pick-area' }, 'Pick the area you are auditing.') : null,
      h('p', { class: 'meta ipc-note' }, data.note));
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Isolation rooms
function roomsScreen(ctx) {
  const box = h('div', { class: 'ipc-rooms' });
  const maySet = can(ctx.role, 'ospeli_ipc_room_set');
  const ui = { closing: null };
  let data = null;
  const load = async () => { data = await ctx.run('ospeli_ipc_board', { limit: 100 }); draw(); };
  const act = runner(ctx, load);
  function roomRow(r) {
    const other = data.picks.roomStates.filter((s) => s.id !== r.state);
    return h('li', { class: `ipc-room st-${r.state || 'none'}`, 'data-room': r.id, 'data-state': r.state || '' },
      h('div', { class: 'ipc-room-text' },
        h('p', {}, h('b', {}, `${r.name}, ${r.placeName}`)),
        h('p', { class: 'ipc-st' }, r.stateWord, r.reason ? `: ${r.reason}` : '', r.minutesInState != null ? h('span', { class: 'meta' }, ` · for ${sinceWords(r.minutesInState)}`) : null)),
      maySet ? h('div', { class: 'ipc-choices' }, other.map((s) => (s.id === 'closed'
        ? h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-to': 'closed', 'aria-expanded': String(ui.closing === r.id), onclick: () => { ui.closing = ui.closing === r.id ? null : r.id; draw(); } }, 'Closed…')
        : h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_ipc_room_set', 'data-to': s.id, disabled: offline(),
          onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_ipc_room_set', { roomId: r.id, state: s.id, expectedState: r.state }, `${r.name}, ${r.placeName}: ${s.word.toLowerCase()}`); } }, s.word)))) : null,
      maySet && ui.closing === r.id ? h('div', { class: 'ipc-choices', 'data-test': 'close-reasons' }, h('p', { class: 'ipc-hint' }, 'Why is it closed? Pick one.'),
        data.picks.closeReasons.map((reason) => h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_ipc_room_set', 'data-reason': reason, disabled: offline(),
          onclick: (e) => { e.currentTarget.disabled = true; ui.closing = null; act('ospeli_ipc_room_set', { roomId: r.id, state: 'closed', reason, expectedState: r.state }, `${r.name}, ${r.placeName}: closed (${reason})`); } }, reason))) : null);
  }
  function draw() {
    if (!data) return;
    const a = data.availability;
    const guide = data.guide.on ? data.guide.suggestions.filter((s) => s.rule === 'no-isolation-room-free') : [];
    setKids(box,
      h('p', { class: 'ipc-line', 'data-test': 'rooms-line' }, `Free now: ${a.numerator} of ${a.denominator} in service. ${a.inUse} in use, ${a.cleaning} being cleaned, ${a.closed} closed${a.notRecorded ? `, ${a.notRecorded} not recorded yet` : ''}.`),
      offline() ? h('p', { class: 'card notice ipc-offline', role: 'status' }, data.offlineNote) : null,
      maySet ? h('p', { class: 'ipc-hint' }, 'Change a room when you see it change. A room\'s state only: never who is in it or why.')
        : h('p', { class: 'ipc-hint', 'data-test': 'read-only' }, `${roleName(ctx.role)} can see the rooms. They are changed by: ${roleNames('ospeli_ipc_room_set')}.`),
      guide.length ? h('section', { class: 'card ipc-guide', 'data-test': 'guide' }, guide.map((g) => h('p', {}, g.text, h('span', { class: 'meta' }, ` ${g.basis}`)))) : null,
      data.rooms.length ? h('ul', { class: 'ipc-rows' }, data.rooms.map(roomRow)) : h('p', { class: 'card ipc-empty' }, 'No isolation rooms on this site yet.'),
      h('p', { class: 'meta ipc-note' }, data.note));
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Audit results (manager)
function resultsScreen(ctx) {
  const box = h('div', { class: 'ipc-results' });
  const mayGuide = can(ctx.role, 'ospeli_ipc_guide_set');
  const mayAsk = can(ctx.role, 'ospeli_ipc_round_ask');
  const mayVoid = can(ctx.role, 'ospeli_ipc_round_void');
  const mayCheck = can(ctx.role, 'ospeli_actions_check');
  const mayRaise = can(ctx.role, 'ospeli_actions_create');
  const props = mayAsk ? proposals(ctx) : null;
  const forms = new Map(); // a follow-up action being written on a round row, kept across redraws
  const formOf = (id) => { if (!forms.has(id)) forms.set(id, emptyAction()); return forms.get(id); };
  let data = null; let acts = null;
  const load = async () => {
    [data, acts] = await Promise.all([ctx.run('ospeli_ipc_results', { limit: 60 }), ctx.run('ospeli_actions_list', { sourceKind: 'audit', status: 'all', limit: 50 })]);
    draw();
    if (props) await props.load();
  };
  const act = runner(ctx, load);
  const besideWords = (k) => {
    const b = k.beside || {};
    if (k.id === 'hand-hygiene-compliance') return `${k.numerator} of ${k.denominator} opportunities; ${b.rounds} rounds, ${b.minutesWatched} min watched; ${b.nightRounds} at night, ${b.weekendRounds} at a weekend.`;
    if (k.id === 'environment-score') return `${k.numerator} of ${k.denominator} items met in ${b.rounds} rounds; ${b.notSeen} not seen.${Object.keys(b.failedItems || {}).length ? ` Most often not met: ${Object.entries(b.failedItems).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([i, n]) => `${data.picks?.envItems.find((x) => x.id === i)?.word || i} (${n})`).join(', ')}.` : ''}`;
    if (k.id === 'isolation-room-availability') return `${k.numerator} of ${k.denominator} in service now; ${b.closed} closed, ${b.notRecorded} not recorded.`;
    if (k.id === 'areas-audited') return `${k.numerator} of ${k.denominator} areas this month.`;
    return '';
  };
  function draw() {
    if (!data) return;
    const g = data.guide;
    const actRows = acts.actions;
    setKids(box,
      h('p', { class: 'meta' }, `The last ${data.period.days} days. Areas, never a person.`),
      h('div', { class: 'ipc-kpis' }, data.kpis.map((k) => h('section', { class: 'card ipc-kpi', 'data-kpi': k.id },
        h('p', { class: 'ipc-kpi-name' }, k.name), h('p', { class: 'ipc-kpi-value' }, pct(k.value)), h('p', { class: 'meta' }, besideWords(k)),
        detailsBox('What it counts', `def-${k.id}`, `def:${k.id}`, h('p', {}, k.definition), h('p', { class: 'meta' }, `Leaves out: ${k.leavesOut}`), h('p', { class: 'meta' }, `Source: ${k.source}`), h('p', { class: 'meta' }, k.targetText))))),
      h('section', { class: 'card ipc-guide', 'data-test': 'guide' },
        h('h2', {}, 'Guide'),
        h('p', { class: 'meta' }, `${g.on ? 'On' : 'Off'}. Fixed rules, not AI: they suggest, a person decides. With the guide off, everything else works the same, and an agent's proposal from its rules is refused.`),
        mayGuide ? h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': 'ospeli_ipc_guide_set', 'data-test': 'guide-switch', disabled: offline(),
          onclick: () => act('ospeli_ipc_guide_set', { on: !g.on }, `Guide ${g.on ? 'off' : 'on'}`) }, g.on ? 'Turn the guide off' : 'Turn the guide on') : null,
        g.on ? (g.suggestions.length ? h('ul', { class: 'ipc-sugg', 'data-test': 'suggestions' }, g.suggestions.map((s) => h('li', { 'data-rule': s.rule },
          h('p', {}, s.text, h('span', { class: 'meta' }, ` ${s.why}`)),
          s.propose && mayAsk ? h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': s.propose.command, 'data-test': 'ask-round', disabled: offline(),
            onclick: (e) => { e.currentTarget.disabled = true; act(s.propose.command, s.propose.input, 'Round asked for'); } }, 'Ask for a round there') : null))) : h('p', {}, 'No suggestions now.')) : null,
        detailsBox('The rules and their basis', 'guide-rules', 'rules', h('ul', {}, g.rules.map((r) => h('li', {}, h('b', {}, r.name), ` When: ${r.when} Suggests: ${r.suggests} Basis: ${r.basis}`))))),
      props ? props.el : null,
      h('h2', { class: 'ipc-h2' }, `By area, ${data.month}`),
      h('div', { class: 'ipc-table-wrap', tabindex: '0', role: 'region', 'aria-label': `By area, ${data.month}` }, h('table', { class: 'ipc-table', 'data-test': 'by-area' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Area'), h('th', { scope: 'col' }, 'Hand hygiene this month'), h('th', { scope: 'col' }, 'Last month'), h('th', { scope: 'col' }, 'Environment this month'))),
        h('tbody', {}, data.byArea.map((a) => h('tr', { 'data-area': a.id }, h('th', { scope: 'row' }, a.name),
          h('td', {}, ofWords(a.thisMonth.handHygiene)), h('td', {}, ofWords(a.lastMonth.handHygiene)), h('td', {}, ofWords(a.thisMonth.environment))))))),
      h('h2', { class: 'ipc-h2' }, 'Follow-up actions from audits'),
      actRows.length ? h('ul', { class: 'ipc-rows', 'data-test': 'actions' }, actRows.map((a) => h('li', { class: `ipc-act st-${a.status}${a.overdue ? ' is-overdue' : ''}`, 'data-action': a.id },
        h('div', { class: 'ipc-room-text' }, h('p', {}, h('b', {}, a.title)),
          h('p', { class: 'meta' }, `${roleName(a.ownerRole)} · ${a.status === 'done' ? 'Done' : a.status === 'dropped' ? 'Dropped' : a.overdue ? `Overdue (due ${a.dueDate})` : a.dueDate ? `Due ${a.dueDate}` : 'No due date'}${a.checkResult ? ` · checked: ${a.checkResult}` : ''} · ${a.sources.map((s) => s.id).join(', ')}`)),
        h('div', { class: 'ipc-choices' },
          ['open', 'in-progress'].includes(a.status) && (mayRaise || a.ownerRole === ctx.role) ? h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_actions_status', disabled: offline(),
            onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_actions_status', { actionId: a.id, status: 'done', expectedState: a.status }, 'Action marked done'); } }, 'Mark done') : null,
          a.status === 'done' && !a.checkResult && mayCheck ? ['worked', 'partly', 'did-not'].map((res) => h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_actions_check', 'data-result': res, disabled: offline(),
            onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_actions_check', { actionId: a.id, result: res }, 'Check recorded'); } }, { worked: 'Worked', partly: 'Partly', 'did-not': 'Did not work' }[res])) : null)))) : h('p', { class: 'card' }, 'No follow-up action from an audit yet. Add one after saving a round.'),
      h('h2', { class: 'ipc-h2' }, 'Rounds'),
      data.rounds.length ? h('ul', { class: 'ipc-rows', 'data-test': 'rounds' }, data.rounds.map((r) => h('li', { class: `ipc-round${r.voided ? ' is-voided' : ''}`, 'data-round': r.id },
        h('div', { class: 'ipc-room-text' },
          h('p', {}, h('b', {}, `${r.date} ${r.clock}`), ` ${r.areaName}, ${r.auditWord}`),
          h('p', { class: 'meta' }, r.audit === 'hand-hygiene' ? `${r.done} of ${r.opportunities} done (${pct(r.score)}), ${r.missed} missed, ${r.minutes} min` : `${r.met} of ${r.met + r.notMet} met (${pct(r.score)})${r.failed.length ? `; not met: ${r.failed.join(', ')}` : ''}`,
            ` · ${roleName(r.byRole)}`, r.actions.total ? ` · actions: ${r.actions.open} open${r.actions.overdue ? ` (${r.actions.overdue} overdue)` : ''}, ${r.actions.done} done` : '',
            r.voided ? ` · taken back: ${r.voided.reason}` : '')),
        // From a round to an action (#296 blocker 4), on the shared action object.
        mayRaise && !r.voided ? detailsBox('Add a follow-up action', 'round-action', `ract:${r.id}`,
          ...actionFields({ box, idBase: `ipc-ract-${r.id}`, form: formOf(r.id), today: data.today, scope: `.ipc-round[data-round="${r.id}"]`,
            onSave: () => { const f = formOf(r.id); act('ospeli_actions_create', { title: f.title.trim(), ownerRole: f.owner, source: { kind: 'audit', id: r.id }, placeId: r.areaId, ...(f.due ? { dueDate: f.due } : {}) },
              'Follow-up action saved', { onDone: (out) => { if (out) { forms.delete(r.id); openPanels.delete(`ract:${r.id}`); } } }); } })) : null,
        mayVoid && r.mayVoid && mayTakeBack(ctx.role, r.byRole) ? detailsBox('Take back', 'void', `void:${r.id}`, h('div', { class: 'ipc-choices' }, data.picks.voidReasons.map((reason) => h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_ipc_round_void', disabled: offline(),
          onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_ipc_round_void', { roundId: r.id, reason }, `Round taken back: ${reason}`); } }, reason)))) : null))) : h('p', { class: 'card' }, 'No round in this period yet.'),
      data.comingLater ? h('details', { class: 'card later-box', 'data-test': 'page-coming-later' }, h('summary', {}, `Coming later (${data.comingLater.length})`),
        h('ul', { class: 'later-list' }, data.comingLater.map((x) => h('li', { 'data-later': x.id }, x.name)))) : null,
      h('p', { class: 'meta ipc-note' }, data.note));
  }
  return { el: box, load };
}
