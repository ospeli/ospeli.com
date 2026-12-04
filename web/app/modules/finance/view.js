// Finance and budgets (area D1): one screen, "My budget". Every read and write goes through ctx.run,
// the same commands an agent would use, so the page works the same on a site's own server.
//   Budget holder (ward or department manager), phone first: pick my ward or department once; this
//   month in plain words (on plan, or over, and what is committed but not yet spent); my lines with
//   over-plan lines first; record spend or an order (a commitment) on a line in whole units; clear a
//   flag; the guide's suggestions with their reason and basis, and "Flag this line".
//   Finance officer, operations manager, COO (1280 px usable): the whole site first, the same lines,
//   the measures with definitions, the guide switch and the agents' suggested flags.
// Spend and commitments are the shared ospeli_budgets_* commands. A line is a total for a place and a
// category: never a person's pay, never a patient's cost.
import { h, setKids, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';

const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (ids) => ids.map((r) => roleById(r)?.name || r).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
const CC_KEY = 'ospeli-finance-cost-centre';
const SITE = '_site';
const remembered = () => { try { return localStorage.getItem(CC_KEY); } catch { return null; } };
const remember = (v) => { try { localStorage.setItem(CC_KEY, v); } catch { /* private window: not remembered */ } };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym) => { const [y, m] = ym.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };
const commas = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const whole = (minor) => { const a = Math.abs(minor); const q = Math.floor((a + 50) / 100); return minor < 0 && q ? -q : q; };
const MAX_UNITS = 10000000000; // the shared object's largest amount (1e12 minor units)

const openPanels = new Set();
const drafts = new Map(); // what a person typed and has not saved, kept across redraws
const detailsBox = (label, test, key, ...kids) => h('details', { class: 'fn-more', 'data-test': test, open: openPanels.has(key),
  ontoggle: (e) => { if (e.currentTarget.open) openPanels.add(key); else openPanels.delete(key); } }, h('summary', {}, label), ...kids);

export async function render(el, ctx) {
  await moduleStyle('finance');
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Finance and budgets'), h('h1', {}, 'My budget')));
  if (!can(ctx.role, 'ospeli_finance_my_lines')) {
    el.append(h('div', { class: 'mod-finance fn', 'data-role': ctx.role }, head,
      h('p', { class: 'card fn-empty', 'data-test': 'not-for-role' }, `Budget lines are for: ${roleNames(commandByName('ospeli_finance_my_lines').roles)}. Choose one of those roles under Me to see them.`)));
    return null;
  }
  const view = budgetScreen(ctx);
  const root = h('div', { class: 'mod-finance fn', 'data-role': ctx.role }, head, view.el);
  el.append(root);
  await view.load();
  return redrawOnChange(ctx, () => view.load());
}

function budgetScreen(ctx) {
  const box = h('div', { class: 'fn-page' });
  const finance = ['finance-officer', 'ops-manager', 'coo'].includes(ctx.role);
  const ui = { cc: remembered() || (finance ? SITE : null) };
  const mayFlag = can(ctx.role, 'ospeli_finance_flag_raise');
  const mayClear = can(ctx.role, 'ospeli_finance_flag_clear');
  const mayGuide = can(ctx.role, 'ospeli_finance_guide_set');
  const props = mayFlag ? proposalsCard(ctx, {
    match: (p) => /^ospeli_finance_/.test(p.command),
    describe: (p) => (p.command === 'ospeli_finance_flag_raise' ? `Flag line ${p.input?.lineId}: ${(data?.picks.flagReasons.find((r) => r.id === p.input?.reason)?.word || p.input?.reason)} (source: ${data?.picks.flagSources.find((s) => s.id === p.input?.source)?.word || p.input?.source})` : null),
  }) : null;
  let data = null; let cats = null;
  let busy = false;

  const load = async () => {
    if (!cats) cats = await ctx.run('ospeli_budgets_categories', {});
    const input = { limit: 200 };
    if (ui.cc && ui.cc !== SITE) input.costCentreId = ui.cc;
    try { data = await ctx.run('ospeli_finance_my_lines', input); } catch (err) {
      if (err.code !== 'not-found') throw err;
      ui.cc = null; data = await ctx.run('ospeli_finance_my_lines', { limit: 200 });
    }
    if (ui.cc && ui.cc !== SITE && !data.costCentres.some((c) => c.id === ui.cc)) ui.cc = null;
    draw();
    if (props) await props.load();
  };
  // One command for a person: a second tap while the first runs does nothing; after it, one full reload.
  async function act(cmd, input, words, { done } = {}) {
    if (busy) return;
    busy = true;
    try {
      const out = await ctx.run(cmd, input);
      ctx.toast(out?.status === 'proposed' ? `Suggested: ${words}. It waits for a person.` : `Saved: ${words}`);
      if (done) done();
    } catch (err) {
      ctx.toast(err.detail?.confirm === 'again' ? 'Already saved a moment ago: nothing new was saved.' : `Not saved. ${err.message}`);
    } finally {
      busy = false;
      await load();
    }
  }
  const mayOn = (line, verb) => !line.pay && !!cats?.categories.find((c) => c.id === line.category)?.roles[verb].includes(ctx.role);
  const m = (minor) => `${commas(whole(minor))} ${data.unitWord}`;

  function recordBox(line, verb) {
    const cmd = verb === 'spend' ? 'ospeli_budgets_actual_record' : 'ospeli_budgets_commitment_record';
    const key = `${verb}:${line.lineId}`;
    const typed = drafts.get(key) ?? '';
    const n = /^\d{1,11}$/.test(typed.trim()) ? Number(typed.trim()) : null;
    const ok = n != null && n >= 1 && n <= MAX_UNITS;
    const word = verb === 'spend' ? 'spend' : 'an order (committed, not yet paid)';
    const input = h('input', { class: 'fn-amount', type: 'text', inputmode: 'numeric', autocomplete: 'off', 'data-test': `amount-${verb}`, value: typed,
      'aria-label': `Amount in whole ${data.unitWord}`, placeholder: `Whole ${data.unitWord}`,
      oninput: (e) => { drafts.set(key, e.currentTarget.value); const b = e.currentTarget.closest('.fn-record').querySelector('button'); const v = e.currentTarget.value.trim(); const good = /^\d{1,11}$/.test(v) && Number(v) >= 1 && Number(v) <= MAX_UNITS; b.disabled = !good || offline(); b.textContent = good ? `Save ${commas(Number(v))} ${data.unitWord}` : 'Type an amount first'; } });
    const save = h('button', { class: 'btn fn-save', type: 'button', 'data-cmd': cmd, 'data-test': `save-${verb}`, disabled: !ok || offline(),
      onclick: (e) => {
        const v = Number(box.querySelector(`[data-line="${line.lineId}"] [data-test="amount-${verb}"]`).value.trim());
        e.currentTarget.disabled = true;
        const body = verb === 'spend' ? { entries: [{ lineId: line.lineId, month: data.period.month, amount: v * 100 }], source: 'entered' } : { lineId: line.lineId, month: data.period.month, amount: v * 100 };
        act(cmd, body, `${verb === 'spend' ? 'spend' : 'order'} of ${commas(v)} ${data.unitWord} on ${line.categoryName}`, { done: () => { drafts.delete(key); openPanels.delete(key); } });
      } }, ok ? `Save ${commas(n)} ${data.unitWord}` : 'Type an amount first');
    return detailsBox(verb === 'spend' ? 'Record spend' : 'Record an order', `record-${verb}`, key,
      h('div', { class: 'fn-record' }, h('label', { class: 'fn-label' }, `Record ${word} for ${monthName(data.period.calendarMonth)}, in whole ${data.unitWord}`, input), save));
  }
  function flagLine(line) {
    const f = line.flag;
    if (!f) return null;
    const kids = [h('p', { class: 'fn-flag-text' }, h('b', {}, 'Flagged: '), `${f.reasonWords}. Source: ${f.sourceWords}. Raised by ${roleById(f.byRole)?.name || 'a role'}.`)];
    if (mayClear) {
      const key = `clear:${f.flagId}`;
      kids.push(detailsBox('Clear this flag', 'clear-flag', key, h('p', { class: 'fn-hint' }, 'What was done? Pick one.'),
        h('div', { class: 'fn-choices' }, data.picks.clearOutcomes.map((o) => h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_finance_flag_clear', 'data-outcome': o, disabled: offline(),
          onclick: (e) => { e.currentTarget.disabled = true; openPanels.delete(key); act('ospeli_finance_flag_clear', { flagId: f.flagId, outcome: o }, `flag cleared: ${o}`); } }, o)))));
    }
    return h('div', { class: 'fn-flag', 'data-test': 'flag', 'data-flag': f.flagId }, kids);
  }
  function lineCard(line) {
    const f = line.month;
    const actions = [mayOn(line, 'spend') ? recordBox(line, 'spend') : null, mayOn(line, 'commit') ? recordBox(line, 'commit') : null].filter(Boolean);
    return h('li', { class: `fn-line st-${f.state}`, 'data-line': line.lineId, 'data-state': f.state, 'data-test': 'line' },
      h('p', { class: 'fn-line-name' }, h('b', {}, line.categoryName), ui.cc === SITE || !ui.cc ? h('span', { class: 'fn-where' }, ` · ${line.costCentreName}`) : null),
      h('p', { class: 'fn-words', 'data-test': 'line-words' }, f.state === 'over' ? h('span', { class: 'sr-only' }, 'Over plan. ') : null, f.words),
      h('dl', { class: 'fn-figs' },
        h('div', {}, h('dt', {}, 'Plan'), h('dd', {}, m(f.plan))),
        h('div', {}, h('dt', {}, 'Committed'), h('dd', { 'data-test': 'committed' }, m(f.committed))),
        h('div', {}, h('dt', {}, 'Spent'), h('dd', { 'data-test': 'spent' }, m(f.spent)))),
      h('p', { class: 'meta' }, line.ytd.words),
      flagLine(line),
      line.pay ? h('p', { class: 'meta fn-hint' }, 'Pay is a total for the place, recorded by the finance officer. No one person\'s pay is held here.') : null,
      actions.length ? h('div', { class: 'fn-actions' }, actions) : null);
  }
  function guideCard() {
    const g = data.guide;
    const kids = [h('h2', {}, 'Worth a look'), h('p', { class: 'meta' }, g.on ? 'Fixed rules, not AI: each says why, from the line\'s own figures. You decide.' : 'The guide is off: nothing is suggested or flagged. Everything else works the same.')];
    if (g.on && g.suggestions.length) {
      kids.push(h('ul', { class: 'fn-sugg', 'data-test': 'suggestions' }, g.suggestions.map((s) => h('li', { 'data-rule': s.rule, 'data-line': s.lineId },
        h('p', {}, s.text), h('p', { class: 'meta' }, s.why),
        detailsBox('Why this rule', 'basis', `basis:${s.rule}:${s.lineId}`, h('p', { class: 'meta' }, `Basis: ${s.basis}`), h('p', { class: 'meta' }, `Source: ${s.source}`)),
        mayFlag ? h('button', { class: 'btn btn-small fn-flag-btn', type: 'button', 'data-cmd': 'ospeli_finance_flag_raise', 'data-test': 'flag-line', disabled: offline(),
          onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_finance_flag_raise', { lineId: s.lineId, reason: s.rule, source: 'guide-rule' }, 'line flagged'); } }, 'Flag this line') : null))));
    } else if (g.on) kids.push(h('p', {}, 'Nothing to look at now.'));
    if (mayGuide) {
      kids.push(h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_finance_guide_set', 'data-test': 'guide-switch', disabled: offline(),
        onclick: () => act('ospeli_finance_guide_set', { on: !g.on }, `guide ${g.on ? 'off' : 'on'}`) }, g.on ? 'Turn the guide off' : 'Turn the guide on'));
    }
    kids.push(detailsBox('The rules and their basis', 'guide-rules', 'rules', h('ul', {}, g.rules.map((r) => h('li', {}, h('b', {}, r.name), ` When: ${r.when} Suggests: ${r.suggests} Basis: ${r.basis}`)))));
    return h('section', { class: 'card fn-guide', 'data-test': 'guide', 'data-on': String(g.on) }, kids);
  }
  function kpiCard() {
    const val = (k) => (k.value == null ? 'None yet' : k.unit === 'money' ? m(k.value) : k.unit === '%' ? `${Math.round(k.value * 100)}% (${k.numerator} of ${k.denominator})` : `${k.numerator} of ${k.denominator}`);
    return detailsBox('Measures and what they count', 'kpis', 'kpis', h('div', { class: 'fn-kpis' }, data.kpis.map((k) => h('div', { class: 'fn-kpi', 'data-kpi': k.id },
      h('p', {}, h('b', {}, k.name), `: ${val(k)}`), h('p', { class: 'meta' }, k.definition), h('p', { class: 'meta' }, `Leaves out: ${k.leavesOut}`), h('p', { class: 'meta' }, `Source: ${k.source}. ${k.targetText}`)))));
  }
  function picker() {
    const opts = [h('option', { value: '', disabled: true, selected: !ui.cc }, 'Pick your ward or department')];
    if (finance || data.costCentres.length > 1) opts.push(h('option', { value: SITE, selected: ui.cc === SITE }, 'Whole site'));
    for (const c of data.costCentres) opts.push(h('option', { value: c.id, selected: ui.cc === c.id }, `${c.name}${c.over ? ` (${c.over} over plan)` : ''}`));
    return h('label', { class: 'fn-pick' }, h('span', { class: 'fn-label' }, 'Ward or department'),
      h('select', { 'data-test': 'cost-centre', onchange: (e) => { ui.cc = e.currentTarget.value; remember(ui.cc); load(); } }, opts));
  }
  function draw() {
    if (!data) return;
    const t = data.totals;
    const p = data.period;
    const showLines = !!ui.cc;
    const holderRoles = commandByName('ospeli_budgets_actual_record')?.roles || [];
    setKids(box,
      picker(),
      h('p', { class: 'meta', 'data-test': 'month-line' }, `${monthName(p.calendarMonth)}${p.isNow ? `, day ${p.day} of ${p.days}` : ''}. Money in whole ${data.unitWord}.`),
      offline() ? h('p', { class: 'card notice fn-offline', role: 'status' }, data.offlineNote) : null,
      showLines ? h('section', { class: `card fn-total st-${t.state}`, 'data-test': 'total', 'data-state': t.state },
        h('p', { class: 'fn-total-words' }, t.words),
        h('dl', { class: 'fn-figs fn-figs-big' },
          h('div', {}, h('dt', {}, 'Plan'), h('dd', {}, m(t.plan))),
          h('div', {}, h('dt', {}, 'Committed, not yet spent'), h('dd', { 'data-test': 'total-committed' }, m(t.committed))),
          h('div', {}, h('dt', {}, 'Spent'), h('dd', { 'data-test': 'total-spent' }, m(t.spent))))) : h('p', { class: 'card fn-empty', 'data-test': 'pick-first' }, 'Pick your ward or department above to see your lines.'),
      showLines && !holderRoles.includes(ctx.role) ? h('p', { class: 'fn-hint', 'data-test': 'read-only' }, `${roleById(ctx.role)?.name || 'This role'} can see the lines. Spend is recorded by: ${roleNames(holderRoles)}.`) : null,
      showLines ? (data.lines.length ? h('ul', { class: 'fn-lines' }, data.lines.map(lineCard)) : h('p', { class: 'card fn-empty', 'data-test': 'no-lines' }, 'No budget lines here yet. The finance officer sets them.')) : null,
      showLines ? guideCard() : null,
      props ? props.el : null,
      showLines ? kpiCard() : null,
      h('p', { class: 'meta fn-note' }, data.notFor));
  }
  return { el: box, load };
}
