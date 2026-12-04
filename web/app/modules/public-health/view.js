// Public health operations: the screens. Every read and write goes through ctx.run, the same commands
// an agent would use, so the page works the same on a site's own server.
//   #/public-health/today    Today (outreach worker; phone first): record each session as held (vials
//                             opened and doses given per vaccine) or not held (a reason), record a fridge
//                             or cold box temperature, Undo a slip
//   #/public-health/review   Programme review (immunisation programme manager, 1280 px): the three
//                             measures with definitions, sessions, excursions, vaccine stock, the guide
// Counts for the session, never a person. Ospeli does not decide whether vaccine is fit to use.
import { h, setKids, moduleStyle, redrawOnChange } from '../ui.js';
import { roundPercent } from '../../core/percent.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';

const TITLES = { today: 'Today', review: 'Programme review' };
function screensFor(role) {
  if (role === 'outreach-worker') return ['today'];
  return ['review', 'today'];
}
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
// #192: kept true at both ends (never 100 while some are missing, never 0 while some are there).
const pct = (x, n, d) => (x == null ? 'None yet' : `${roundPercent(x * 100, n, d)}%`);
const fmtKpi = (k) => (k.value == null ? 'None yet' : k.unit === '%' ? pct(k.value, k.numerator, k.denominator) : `${Math.round(k.value * 10) / 10} h`);
const whole = (s) => (/^\d{1,4}$/.test(String(s).trim()) ? Number(s) : null);
const openPanels = new Set();
// Reports saved on this device since the page was opened (ospeli/ospeli#270, Critic point 1). Their Undo
// works at once; any other report still in its undo window (an older one, or one from another phone)
// asks first, naming the session, so a tap on the wrong card cannot take back someone else's report.
const savedHere = new Set();
// A reading below zero: typed with the keypad's minus where it has one, or with the "Below zero" switch
// (the decimal keypad on some phones has no minus key; Critic point 2). One decimal, as the form says.
const READING = /^-?\d{1,2}([.,]\d)?$/;
export function readingOf(typed, below) {
  const t = String(typed ?? '').trim();
  if (!READING.test(t)) return null;
  const v = Number(t.replace(',', '.'));
  return below ? -Math.abs(v) : v;
}
const detailsBox = (label, test, key, ...kids) => h('details', { class: 'ph-more', 'data-test': test, open: openPanels.has(key),
  ontoggle: (e) => { if (e.currentTarget.open) openPanels.add(key); else openPanels.delete(key); } }, h('summary', {}, label), ...kids);

export async function render(el, ctx) {
  await moduleStyle('public-health');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Public health operations'), h('h1', {}, TITLES[screen])));
  const tabs = screens.length > 1 ? h('nav', { class: 'ph-tabs', 'aria-label': 'Public health operations' },
    screens.map((s) => h('a', { href: `#/public-health/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, TITLES[s]))) : null;
  const view = { today: todayScreen, review: reviewScreen }[screen](ctx);
  const root = h('div', { class: 'mod-public-health ph', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, view.el);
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
  if (p.command === 'ospeli_publichealth_session_report') return `Session ${i.sessionId}: ${i.outcome === 'held' ? 'held' : `not held (${i.reason})`}`;
  if (p.command === 'ospeli_publichealth_temperature_record') return `${i.deviceId}: ${i.celsius} °C`;
  return null;
};
const proposals = (ctx) => proposalsCard(ctx, { describe: proposalWords, match: (p) => /^ospeli_publichealth_/.test(p.command) });

function guideCard(g, show) {
  if (!g.on || !g.suggestions.length || !show) return null;
  return h('section', { class: 'card ph-guide', 'data-test': 'guide-today' }, h('h2', {}, 'Guide'),
    h('p', { class: 'meta' }, 'Fixed rules, not AI: they suggest, a person decides.'),
    h('ul', {}, g.suggestions.map((s) => h('li', { 'data-rule': s.rule }, s.text))));
}
function reportWords(s) {
  const r = s.report;
  if (r) return r.outcome === 'held' ? `Held: ${r.dosesGiven} doses given from ${r.dosesInVials} in the vials opened (recorded ${r.clock})` : `Not held: ${r.reason} (recorded ${r.clock})`;
  if (s.outcome === 'held') return 'Marked held, no counts recorded';
  if (s.outcome === 'not-held') return `Cancelled by the programme manager${s.cancelReason ? `: ${s.cancelReason}` : ''}`;
  return 'Nothing recorded yet';
}

// ---------------------------------------------------------------- Today (phone first)
function todayScreen(ctx) {
  const box = h('div', { class: 'ph-today' });
  const mayReport = can(ctx.role, 'ospeli_publichealth_session_report');
  const mayRead = can(ctx.role, 'ospeli_publichealth_temperature_record');
  const mayUndo = can(ctx.role, 'ospeli_publichealth_undo');
  const props = mayReport ? proposals(ctx) : null;
  // What the person has opened, picked or typed: kept across every redraw.
  const ui = { open: null, outcome: null, reason: null, lines: {}, temps: {}, below: {}, justSaved: null, showSaved: false, confirm: null };
  let data = null;
  const load = async () => {
    data = await ctx.run('ospeli_publichealth_today', { limit: 50 });
    draw();
    if (props) await props.load();
  };
  const act = runner(ctx, load);
  const resetForm = () => { ui.open = null; ui.outcome = null; ui.reason = null; ui.lines = {}; };

  function heldLines() {
    const out = []; const problems = [];
    for (const v of data.picks.vaccines) {
      const l = ui.lines[v.itemId] || {};
      const vials = l.vials == null || l.vials === '' ? null : whole(l.vials);
      const doses = l.doses == null || l.doses === '' ? null : whole(l.doses);
      if ((l.vials ?? '') === '' && (l.doses ?? '') === '') continue;
      if (vials == null || doses == null) { problems.push(`${v.name}: enter both vials opened and doses given, as whole numbers`); continue; }
      if (doses > vials * v.dosesPerVial) { problems.push(`${v.name}: ${doses} doses is more than the ${vials * v.dosesPerVial} in ${vials} vial${vials === 1 ? '' : 's'}`); continue; }
      if (vials === 0 && doses === 0) continue;
      out.push({ itemId: v.itemId, vialsOpened: vials, dosesGiven: doses });
    }
    return { lines: out, problems };
  }
  function reportForm(s) {
    const choose = (o) => h('button', { class: `btn ph-choice${ui.outcome === o ? ' is-on' : ''}`, type: 'button', 'data-outcome': o, 'aria-pressed': String(ui.outcome === o),
      onclick: () => { ui.outcome = o; ui.reason = null; draw(); } }, o === 'held' ? 'Held' : 'Not held');
    const kids = [h('p', { class: 'ph-label' }, 'Was the session held?'), h('div', { class: 'ph-choices' }, choose('held'), choose('not-held'))];
    if (ui.outcome === 'held') {
      kids.push(h('p', { class: 'ph-hint' }, 'For each vaccine used: the vials opened and the doses given, counted for the whole session. Leave a vaccine empty if it was not used.'));
      kids.push(h('div', { class: 'ph-lines' }, data.picks.vaccines.map((v) => {
        const l = ui.lines[v.itemId] || (ui.lines[v.itemId] = { vials: '', doses: '' });
        const field = (key, label) => h('label', { class: 'ph-field' }, h('span', {}, label),
          h('input', { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '4', value: l[key], 'data-item': v.itemId, 'data-field': key, autocomplete: 'off',
            oninput: (e) => { l[key] = e.currentTarget.value; updateSave(); } }));
        return h('fieldset', { class: 'ph-line', 'data-item': v.itemId }, h('legend', {}, v.name, h('span', { class: 'meta' }, ` ${v.dosesPerVial} dose${v.dosesPerVial === 1 ? '' : 's'} per vial`)),
          field('vials', 'Vials opened'), field('doses', 'Doses given'));
      })));
    } else if (ui.outcome === 'not-held') {
      kids.push(h('p', { class: 'ph-label' }, 'Why was it not held? Pick what stopped it, never who.'));
      kids.push(h('div', { class: 'ph-choices' }, data.picks.notHeldReasons.map((r) => h('button', { class: `btn btn-small btn-ghost${ui.reason === r ? ' is-on' : ''}`, type: 'button', 'data-reason': r,
        'aria-pressed': String(ui.reason === r), onclick: () => { ui.reason = r; draw(); } }, r))));
    }
    const problemsBox = h('p', { class: 'ph-problem', 'data-test': 'form-problem', role: 'status' });
    const save = h('button', { class: 'btn ph-main', type: 'button', 'data-cmd': 'ospeli_publichealth_session_report', 'data-test': 'report-save',
      onclick: (e) => {
        const input = ui.outcome === 'held' ? { sessionId: s.sessionId, outcome: 'held', lines: heldLines().lines } : { sessionId: s.sessionId, outcome: 'not-held', reason: ui.reason };
        const words = ui.outcome === 'held' ? `${s.place}: held, ${input.lines.reduce((n, l) => n + l.dosesGiven, 0)} doses given` : `${s.place}: not held (${ui.reason})`;
        e.currentTarget.disabled = true;
        act('ospeli_publichealth_session_report', input, words, { onDone: (out) => { resetForm(); if (out?.status === 'done') { savedHere.add(s.sessionId); ui.justSaved = s.sessionId; ui.showSaved = true; } } });
      } });
    function updateSave() {
      let text; let ok = false; let problem = '';
      if (!ui.outcome) text = 'Pick held or not held first';
      else if (ui.outcome === 'not-held') { ok = Boolean(ui.reason); text = ok ? `Save: not held (${ui.reason})` : 'Pick a reason first'; }
      else {
        const { lines, problems } = heldLines();
        problem = problems[0] || '';
        ok = lines.length > 0 && !problems.length;
        text = ok ? `Save: held, ${lines.reduce((n, l) => n + l.dosesGiven, 0)} doses given` : problems.length ? 'Check the numbers first' : 'Enter the vials opened first';
      }
      save.textContent = text;
      save.disabled = !ok || offline();
      problemsBox.textContent = problem;
    }
    updateSave();
    kids.push(problemsBox, save, h('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-test': 'report-close', onclick: () => { resetForm(); draw(); } }, 'Close without saving'));
    return h('div', { class: 'ph-form', 'data-test': 'report-form' }, kids);
  }
  function sessionCard(s, test = 'session') {
    const open = ui.open === s.sessionId;
    const r = s.report;
    return h('section', { class: `card ph-session${s.outcome ? ` is-${s.outcome}` : ''}`, 'data-session': s.sessionId, 'data-test': test },
      h('h2', {}, s.place, h('span', { class: 'ph-when' }, ` ${s.date === data.date ? '' : `${s.date} `}${s.start} to ${s.end}`)),
      h('p', { class: 'meta' }, `${s.expected ?? '?'} people expected · ${r ? (r.outcome === 'held' ? 'Recorded as held' : 'Recorded as not held') : s.stateName}`),
      h('p', { class: 'ph-status', 'data-test': 'report-status' }, reportWords(s)),
      r && r.outcome === 'held' ? h('ul', { class: 'ph-counts' }, r.lines.map((l) => h('li', {}, `${l.vaccine}: ${l.vialsOpened} vial${l.vialsOpened === 1 ? '' : 's'} opened, ${l.dosesGiven} doses given`))) : null,
      mayUndo && s.undo ? undoReport(s) : null,
      mayReport && s.mayReport && !open ? h('button', { class: 'btn ph-main', type: 'button', 'data-test': 'report-open', disabled: offline(),
        onclick: () => { resetForm(); ui.open = s.sessionId; draw(); } }, 'Record this session') : null,
      mayReport && s.mayReport && open ? reportForm(s) : null);
  }
  // Undo a report. One saved on this device since the page opened is undone at once; any other asks
  // first, in words that name the session and when it was recorded.
  function undoReport(s) {
    const r = s.report;
    const undo = () => { ui.confirm = null; if (ui.justSaved === s.sessionId) ui.justSaved = null; savedHere.delete(s.sessionId); return act(s.undo.command, s.undo.input, `${s.place}: report undone`); };
    if (ui.confirm === s.sessionId) {
      return h('div', { class: 'ph-confirm', 'data-test': 'undo-confirm', role: 'group', 'aria-label': `Undo the report for ${s.place}?` },
        h('p', { class: 'ph-label' }, `This report for ${s.place} was recorded at ${r.clock}, not just now on this phone. Undo it?`),
        h('div', { class: 'ph-choices' },
          h('button', { class: 'btn ph-undo', type: 'button', 'data-cmd': 'ospeli_publichealth_undo', 'data-test': 'undo-report-yes', disabled: offline(),
            onclick: (e) => { e.currentTarget.disabled = true; undo(); } }, `Yes, undo the report for ${s.place}`),
          h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'undo-report-keep', onclick: () => { ui.confirm = null; draw(); } }, 'Keep it')));
    }
    return h('button', { class: 'btn btn-ghost ph-undo', type: 'button', 'data-cmd': 'ospeli_publichealth_undo', 'data-test': 'undo-report', disabled: offline(),
      'aria-label': `Undo this report for ${s.place}, recorded at ${r.clock}`,
      onclick: (e) => {
        if (!savedHere.has(s.sessionId)) { ui.confirm = s.sessionId; draw(); return; }
        e.currentTarget.disabled = true; undo();
      } }, 'Undo this report');
  }
  function deviceRow(d) {
    const t = ui.temps[d.deviceId] ?? '';
    const below = Boolean(ui.below[d.deviceId]);
    const val = readingOf(t, below);
    const saveWords = (v) => (v == null ? 'Type the reading first' : `Save ${v} °C`);
    const last = d.last;
    return h('li', { class: `ph-device${last && !last.inRange ? ' is-out' : ''}`, 'data-device': d.deviceId },
      h('p', { class: 'ph-who' }, h('b', {}, d.name), h('span', { class: 'meta' }, ` ${d.where}`)),
      h('p', { class: 'ph-reading', 'data-test': 'last-reading' }, last ? `${last.celsius} °C at ${last.clock}${last.date === data.date ? '' : ` on ${last.date}`} · ${last.inRange ? 'In range' : `Out of range (${data.picks.range.min} to ${data.picks.range.max} °C)`}` : 'No reading yet'),
      d.openExcursion ? h('p', { class: 'ph-excursion' }, `Out of range since ${d.openExcursion.date} ${d.openExcursion.clock}`) : null,
      mayRead ? h('div', { class: 'ph-temp' },
        h('label', { class: 'ph-field' }, h('span', {}, 'Temperature now, °C'),
          h('input', { type: 'text', inputmode: 'decimal', maxlength: '5', value: t, 'data-test': 'temp-input', autocomplete: 'off',
            oninput: (e) => { ui.temps[d.deviceId] = e.currentTarget.value; const b = e.currentTarget.closest('.ph-device').querySelector('[data-test="temp-save"]'); const v = readingOf(e.currentTarget.value, ui.below[d.deviceId]); b.disabled = v == null || offline(); b.textContent = saveWords(v); } })),
        h('button', { class: 'btn ph-save', type: 'button', 'data-cmd': 'ospeli_publichealth_temperature_record', 'data-test': 'temp-save', disabled: val == null || offline(),
          onclick: (e) => { const c = readingOf(ui.temps[d.deviceId], ui.below[d.deviceId]); if (c == null) return; e.currentTarget.disabled = true; act('ospeli_publichealth_temperature_record', { deviceId: d.deviceId, celsius: c }, `${d.name}: ${c} °C`, { onDone: () => { ui.temps[d.deviceId] = ''; ui.below[d.deviceId] = false; } }); } },
        saveWords(val)),
        h('button', { class: `btn btn-ghost ph-below${below ? ' is-on' : ''}`, type: 'button', 'data-test': 'temp-below', 'aria-pressed': String(below),
          onclick: () => { ui.below[d.deviceId] = !below; draw(); } }, below ? 'Below zero (−): on' : 'Below zero (−)')) : null,
      mayUndo && d.undo ? h('button', { class: 'btn btn-ghost btn-small ph-undo', type: 'button', 'data-cmd': 'ospeli_publichealth_undo', 'data-test': 'undo-reading', disabled: offline(),
        onclick: (e) => { e.currentTarget.disabled = true; act(d.undo.command, d.undo.input, `${d.name}: reading undone`); } }, `Undo ${last.celsius} °C`) : null);
  }
  function draw() {
    if (!data) return;
    // Keep the focused field and caret across a redraw.
    const f = document.activeElement && box.contains(document.activeElement) ? { item: document.activeElement.dataset.item, field: document.activeElement.dataset.field, dev: document.activeElement.closest?.('[data-device]')?.dataset.device, pos: document.activeElement.selectionStart } : null;
    const todo = data.sessions.filter((s) => s.mayReport).length;
    setKids(box,
      h('p', { class: 'meta', 'data-test': 'day-line' }, `${data.date}: ${data.total} session${data.total === 1 ? '' : 's'}, ${todo} to record.`),
      offline() ? h('p', { class: 'card notice ph-offline', role: 'status', 'data-test': 'offline' }, data.offlineNote) : null,
      mayReport ? null : h('p', { class: 'ph-hint', 'data-test': 'read-only' }, `${roleById(ctx.role)?.name || 'This role'} can see the sessions and readings. Recording them is for: ${roleNames('ospeli_publichealth_session_report')}.`),
      // The card just saved comes first, so its Undo is the first on the screen; then those still to record.
      data.sessions.length ? [...data.sessions].sort((a, b) => Number(b.sessionId === ui.justSaved) - Number(a.sessionId === ui.justSaved) || Number(b.mayReport) - Number(a.mayReport)).map((s) => sessionCard(s)) : h('p', { class: 'card ph-empty', 'data-test': 'no-session' }, 'No immunisation session today.'),
      data.waiting.length ? h('h2', { class: 'ph-h2' }, 'Earlier sessions with nothing recorded') : null,
      data.waiting.map((s) => sessionCard(s, 'waiting')),
      h('h2', { class: 'ph-h2' }, 'Fridges and cold boxes'),
      h('ul', { class: 'ph-devices', 'data-test': 'devices' }, data.devices.map(deviceRow)),
      guideCard(data.guide, mayReport),
      props ? props.el : null,
      h('p', { class: 'meta ph-note' }, data.note));
    if (f) {
      const sel = f.item ? `[data-item="${f.item}"][data-field="${f.field}"]` : f.dev ? `[data-device="${f.dev}"] [data-test="temp-input"]` : null;
      const again = sel ? box.querySelector(sel) : null;
      if (again) { again.focus(); try { again.setSelectionRange(f.pos, f.pos); } catch { /* not a text field */ } }
    }
    // Right after a Save, bring the saved card (sorted first) into view once, so the Undo the person
    // sees is the one for the session just saved, not another session's lower down (ospeli/ospeli#270).
    if (ui.showSaved) {
      ui.showSaved = false;
      box.querySelector(`[data-test="session"][data-session="${ui.justSaved}"]`)?.scrollIntoView({ block: 'start' });
    }
  }
  return { el: box, load };
}

// ---------------------------------------------------------------- Programme review (manager)
function reviewScreen(ctx) {
  const box = h('div', { class: 'ph-review' });
  const mayGuide = can(ctx.role, 'ospeli_publichealth_guide_set');
  const props = can(ctx.role, 'ospeli_publichealth_session_report') ? proposals(ctx) : null;
  let data = null; let stock = null;
  const load = async () => {
    [data, stock] = await Promise.all([ctx.run('ospeli_publichealth_review', { limit: 80 }), ctx.run('ospeli_stock_levels', { category: 'vaccines', format: 'detailed' }).catch(() => null)]);
    draw();
    if (props) await props.load();
  };
  const act = runner(ctx, load);
  const besideWords = (k) => {
    const b = k.beside || {};
    if (k.id === 'sessions-held') return `${k.numerator} of ${k.denominator} sessions held; ${b.notHeld} not held, ${b.nothingRecorded} with nothing recorded.${b.running ? ` ${b.running} still running, left out.` : ''} ${Object.entries(b.byReason || {}).sort((x, y) => y[1] - x[1]).map(([r, n]) => `${r} ${n}`).join(', ')}`;
    if (k.id === 'open-vial-wastage') return `${k.numerator ?? 0} of ${k.denominator ?? 0} doses in opened vials not given, over ${b.sessions} sessions.${b.heldNoCounts ? ` ${b.heldNoCounts} held with no counts left out.` : ''}`;
    if (k.id === 'excursion-time') return `${b.excursions} excursion${b.excursions === 1 ? '' : 's'} ended in the period${b.longestHours != null ? `; longest ${Math.round(b.longestHours * 10) / 10} h` : ''}. ${b.stillOpen} still out of range.`;
    return '';
  };
  function draw() {
    if (!data) return;
    const g = data.guide;
    setKids(box,
      h('p', { class: 'meta' }, `The last ${data.period.days} days. Sessions and devices, never a person.`),
      h('div', { class: 'ph-kpis' }, data.kpis.map((k) => h('section', { class: 'card ph-kpi', 'data-kpi': k.id },
        h('p', { class: 'ph-kpi-name' }, k.name), h('p', { class: 'ph-kpi-value' }, fmtKpi(k)), h('p', { class: 'meta' }, besideWords(k)),
        detailsBox('What it counts', `def-${k.id}`, `def:${k.id}`, h('p', {}, k.definition), h('p', { class: 'meta' }, `Leaves out: ${k.leavesOut}`), h('p', { class: 'meta' }, `Source: ${k.source}`), h('p', { class: 'meta' }, k.targetText))))),
      h('section', { class: 'card ph-guide', 'data-test': 'guide' },
        h('h2', {}, 'Guide'),
        h('p', { class: 'meta' }, `${g.on ? 'On' : 'Off'}. Fixed rules, not AI: they suggest, a person decides. With the guide off, everything else works the same.`),
        mayGuide ? h('button', { class: 'btn btn-small', type: 'button', 'data-cmd': 'ospeli_publichealth_guide_set', 'data-test': 'guide-switch', disabled: offline(),
          onclick: () => act('ospeli_publichealth_guide_set', { on: !g.on }, `Guide ${g.on ? 'off' : 'on'}`) }, g.on ? 'Turn the guide off' : 'Turn the guide on') : null,
        g.on ? (g.suggestions.length ? h('ul', { 'data-test': 'suggestions' }, g.suggestions.map((s) => h('li', { 'data-rule': s.rule }, s.text, h('span', { class: 'meta' }, ` Basis: ${s.why}`)))) : h('p', {}, 'No suggestions now.')) : null,
        detailsBox('The rules and their basis', 'guide-rules', 'rules', h('ul', {}, g.rules.map((r) => h('li', {}, h('b', {}, r.name), ` When: ${r.when} Suggests: ${r.suggests} Basis: ${r.basis}`))))),
      props ? props.el : null,
      h('h2', { class: 'ph-h2' }, 'Cold chain excursions'),
      data.excursions.length ? h('ul', { class: 'ph-rows', 'data-test': 'excursions' }, data.excursions.map((x) => h('li', { class: 'ph-row' },
        h('p', {}, h('b', {}, x.device), ` ${x.kind === 'warm' ? 'too warm' : 'too cold'}, worst reading ${x.worst} °C`),
        h('p', { class: 'meta' }, x.end ? `${x.start} to ${x.end}: ${Math.round(x.hours * 10) / 10} h` : `Since ${x.start}: still out of range`)))) : h('p', { class: 'card' }, 'No excursion in this period.'),
      h('h2', { class: 'ph-h2' }, 'Vaccine stock at the clinic'),
      stock && stock.levels.length ? h('ul', { class: 'ph-rows', 'data-test': 'stock' }, stock.levels.map((l) => h('li', { class: 'ph-row', 'data-item': l.itemId },
        h('p', {}, h('b', {}, l.itemName), ` ${l.usable} ${l.unit}${l.usable === 1 ? '' : 's'} usable${l.onHold ? `, ${l.onHold} on hold` : ''}`),
        h('p', { class: 'meta' }, l.level ? `Fill-to level ${l.level}${l.underLevel ? `: under it by ${l.shortBy}` : ''}` : 'No fill-to level set')))) : h('p', { class: 'card' }, 'No vaccine stock recorded on this device.'),
      h('p', { class: 'meta' }, 'Stock is counted with the shared stock record. Vials opened at a session are not taken from stock yet (coming later).'),
      h('h2', { class: 'ph-h2' }, 'Sessions'),
      data.sessions.length ? h('ul', { class: 'ph-rows', 'data-test': 'sessions' }, data.sessions.map((s) => h('li', { class: 'ph-row', 'data-session': s.sessionId },
        h('p', {}, h('b', {}, `${s.date} ${s.start}`), ` ${s.place}`), h('p', { class: 'meta' }, reportWords(s))))) : h('p', { class: 'card' }, 'No session in this period yet.'),
      data.comingLater ? h('details', { class: 'card later-box', 'data-test': 'page-coming-later' }, h('summary', {}, `Coming later (${data.comingLater.length})`),
        h('ul', { class: 'later-list' }, data.comingLater.map((x) => h('li', { 'data-later': x.id }, x.name)))) : null,
      h('p', { class: 'meta ph-note' }, 'Sessions are planned with the shared session record (ospeli_slots_session_plan). ', data.note));
  }
  return { el: box, load };
}
