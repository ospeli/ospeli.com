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
import { kpiText } from './logic.js';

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
// The last spend or order saved on this page, for Undo; and a spend just saved on a line with orders
// not yet paid, to ask whether it paid one of them. Kept across redraws, cleared when used.
let lastSaved = null;
let paidAsk = null;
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
  // The finance officer's own tasks: set or change a plan, put an entry right, close last year's lines.
  const mayTasks = can(ctx.role, 'ospeli_budgets_set');
  const mayCorrect = can(ctx.role, 'ospeli_budgets_correct');
  const mayClose = can(ctx.role, 'ospeli_budgets_close');
  let fin = null; // { entries, lastYear }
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
    if (mayTasks) {
      const [entries, lastYear] = await Promise.all([
        ctx.run('ospeli_budgets_entries', { limit: 50 }),
        mayClose ? ctx.run('ospeli_budgets_list', { year: data.period.year - 1, format: 'detailed', limit: 200 }) : null]);
      fin = { entries: entries.entries, lastYear: lastYear ? lastYear.lines.filter((l) => !l.closed) : [], lastYearNo: data.period.year - 1 };
    }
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
      if (done) done(out);
    } catch (err) {
      ctx.toast(err.detail?.confirm === 'again' ? 'Already saved a moment ago: nothing new was saved.' : `Not saved. ${err.message}`);
    } finally {
      busy = false;
      await load();
    }
  }
  // A budget holder records on the lines of the ward or department they picked, never from the whole
  // site view (a safe default on this screen; who holds which line is not yet recorded anywhere).
  const mayOn = (line, verb) => !line.pay && !line.closed && (finance || ui.cc !== SITE) && !!cats?.categories.find((c) => c.id === line.category)?.roles[verb].includes(ctx.role);
  const mayRelease = can(ctx.role, 'ospeli_budgets_commitment_release');
  const m = (minor) => `${commas(whole(minor))} ${data.unitWord}`;
  const PAID = 'Spent: the actual is recorded';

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
        const words = `${verb === 'spend' ? 'spend' : 'order'} of ${commas(v)} ${data.unitWord} on ${line.categoryName}`;
        act(cmd, body, words, { done: (out) => {
          drafts.delete(key); openPanels.delete(key);
          const entryId = out?.entryIds?.[0] ?? out?.entryId ?? null;
          lastSaved = out?.status === 'done' && entryId && can(ctx.role, 'ospeli_finance_undo') ? { entryId, lineId: line.lineId, words, verb, releaseIds: [] } : null;
          paidAsk = verb === 'spend' && out?.status === 'done' ? { lineId: line.lineId, amount: v * 100, entryId } : null;
        } });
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
  // Undo the last spend or order saved here: one tap, a reversing entry, the entry stays in the record.
  function undoBox(line) {
    if (!lastSaved || lastSaved.lineId !== line.lineId) return null;
    const s = lastSaved;
    return h('div', { class: 'fn-undo', 'data-test': 'undo-box', role: 'status' }, h('p', {}, `Saved: ${s.words}.`),
      h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_finance_undo', 'data-test': 'undo', disabled: offline(),
        onclick: (e) => { e.currentTarget.disabled = true; lastSaved = null; if (paidAsk?.entryId === s.entryId) paidAsk = null; act('ospeli_finance_undo', { entryId: s.entryId, ...(s.releaseIds.length ? { releaseIds: s.releaseIds } : {}) }, `${s.words}${s.releaseIds.length ? ' and the order marked paid' : ''} taken back`); } }, 'Undo'));
  }
  const orderWords = (o) => `Order of ${m(o.open)}${o.open !== o.amount ? ` (of ${m(o.amount)})` : ''}, ${o.month === data.period.month ? 'this month' : `month ${o.month} of the year`}`;
  // Marking an order paid just after saving spend on the same line ties the two together: Undo of that
  // spend takes the release back with it, so the order counts as committed again (#297, lane C run 6).
  const release = (o, lineId, amount, reason, label) => h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_budgets_commitment_release', 'data-order': o.entryId, disabled: offline(),
    onclick: (e) => {
      e.currentTarget.disabled = true; paidAsk = null;
      const spent = reason === PAID && lastSaved?.verb === 'spend' && lastSaved.lineId === lineId ? lastSaved : null;
      act('ospeli_budgets_commitment_release', { commitmentId: o.entryId, amount, reason }, `${orderWords(o).toLowerCase()}: ${reason.toLowerCase()}`,
        { done: (out) => { if (spent && lastSaved === spent && out?.status === 'done' && out.entryId) spent.releaseIds.push(out.entryId); } });
    } }, label);
  // Just recorded spend on a line with orders not yet paid: did it pay one? Until an order is marked
  // paid it still counts as committed, so the purchase would be counted twice.
  function paidBox(line) {
    if (!paidAsk || paidAsk.lineId !== line.lineId || !mayRelease || !line.openOrders?.length) return null;
    const amt = paidAsk.amount;
    return h('div', { class: 'fn-paid', 'data-test': 'paid-ask' },
      h('p', {}, h('b', {}, 'Did this spend pay for an order? '), 'An order counts as committed until it is marked paid, so the money would be counted twice.'),
      h('div', { class: 'fn-choices' }, line.openOrders.slice(0, 3).map((o) => release(o, line.lineId, Math.min(o.open, amt), PAID, `${orderWords(o)}: paid`)),
        h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-test': 'paid-no', onclick: () => { paidAsk = null; draw(); } }, 'No, not for an order')));
  }
  function ordersBox(line) {
    if (!mayRelease || !line.openOrders?.length || line.closed) return null;
    return detailsBox(`Orders not yet paid (${line.openOrders.length})`, 'orders', `orders:${line.lineId}`,
      h('ul', { class: 'fn-orders' }, line.openOrders.map((o) => h('li', { 'data-order': o.entryId }, h('p', {}, orderWords(o)),
        h('div', { class: 'fn-choices' }, release(o, line.lineId, o.open, PAID, 'Paid: invoice recorded'), release(o, line.lineId, o.open, 'Cancelled', 'Cancelled'))))));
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
      line.closed ? h('p', { class: 'meta fn-hint', 'data-test': 'closed' }, 'Closed: nothing more is recorded on this line.') : null,
      undoBox(line), paidBox(line),
      actions.length ? h('div', { class: 'fn-actions' }, actions) : null,
      ordersBox(line),
      !finance && ui.cc === SITE && !line.pay && can(ctx.role, 'ospeli_budgets_actual_record') ? h('p', { class: 'meta fn-hint' }, 'To record, pick your ward or department above.') : null);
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
    const val = (k) => (k.value == null ? 'None yet' : k.unit === 'money' ? m(k.value) : kpiText(k, data.currency));
    return detailsBox('Measures and what they count', 'kpis', 'kpis', h('div', { class: 'fn-kpis' }, data.kpis.map((k) => h('div', { class: 'fn-kpi', 'data-kpi': k.id },
      h('p', {}, h('b', {}, k.name), `: ${val(k)}`), h('p', { class: 'meta' }, k.definition), h('p', { class: 'meta' }, `Leaves out: ${k.leavesOut}`), h('p', { class: 'meta' }, `Source: ${k.source}. ${k.targetText}`)))));
  }
  const catWord = (id) => cats?.categories.find((c) => c.id === id)?.name || id;
  const placeWord = (id) => data.costCentres.find((c) => c.id === id)?.name || id;
  const KIND = { actual: 'Spend', commitment: 'Order', release: 'Order released', reversal: 'Taken back' };
  function setPlanBox() {
    const key = 'set-plan';
    const d = drafts.get(key) || { cc: '', cat: '', total: '' };
    const keep = () => drafts.set(key, d);
    const parse = () => (/^\d{1,13}$/.test(d.total.trim()) && Number(d.total.trim()) * 100 <= 12e12 ? Number(d.total.trim()) : null);
    const label = (n) => (d.cc && d.cat && n != null ? `Save a plan of ${commas(n)} ${data.unitWord} for the year` : 'Pick the place and category, then type the year\'s total');
    const n = parse();
    const ok = !!(d.cc && d.cat && n != null);
    const save = h('button', { class: 'btn fn-save', type: 'button', 'data-cmd': 'ospeli_budgets_set', 'data-test': 'save-plan', disabled: !ok || offline(),
      onclick: async (e) => {
        e.currentTarget.disabled = true;
        const n = parse();
        if (!(d.cc && d.cat && n != null)) return;
        const year = data.period.year;
        let revision = 0;
        try { revision = (await ctx.run('ospeli_budgets_list', { year, costCentreId: d.cc, category: d.cat, format: 'detailed' })).lines[0]?.revision ?? 0; } catch { revision = 0; }
        act('ospeli_budgets_set', { costCentreId: d.cc, category: d.cat, year, split: 'even', total: n * 100, ...(revision ? { expectedRevision: revision } : {}) },
          `plan for ${year} of ${commas(n)} ${data.unitWord} for ${catWord(d.cat)}, ${placeWord(d.cc)}`, { done: (out) => { if (out?.status === 'done') { drafts.delete(key); openPanels.delete(key); } } });
      } }, label(n));
    const sel = (label, test, value, opts, on) => h('label', { class: 'fn-label' }, label, h('select', { 'data-test': test, onchange: (e) => { on(e.currentTarget.value); keep(); draw(); } },
      h('option', { value: '', disabled: true, selected: !value }, 'Pick one'), opts.map(([v, w]) => h('option', { value: v, selected: value === v }, w))));
    return detailsBox(`Set or change a plan for ${data.period.year}`, 'set-plan', key, h('div', { class: 'fn-record' },
      sel('Ward or department', 'plan-cc', d.cc, data.costCentres.map((c) => [c.id, c.name]), (v) => { d.cc = v; }),
      sel('Category', 'plan-cat', d.cat, (cats?.categories || []).map((c) => [c.id, c.name]), (v) => { d.cat = v; }),
      h('label', { class: 'fn-label' }, `The year's total, in whole ${data.unitWord} (spread evenly over the 12 months)`,
        h('input', { class: 'fn-amount', type: 'text', inputmode: 'numeric', autocomplete: 'off', 'data-test': 'plan-total', value: d.total,
          oninput: (e) => { d.total = e.currentTarget.value; keep(); const b = e.currentTarget.closest('.fn-record').querySelector('[data-test="save-plan"]'); const v = parse(); b.disabled = !(d.cc && d.cat && v != null) || offline(); b.textContent = label(v); } })),
      save));
  }
  function entriesBox() {
    const mine = fin.entries.filter((en) => ui.cc === SITE || !ui.cc || data.lines.some((l) => l.lineId === en.lineId)).slice(0, 10);
    return detailsBox('Latest entries, and putting one right', 'entries', 'entries', mine.length ? h('ul', { class: 'fn-orders' }, mine.map((en) => {
      const line = data.lines.find((l) => l.lineId === en.lineId);
      const where = line ? `${line.categoryName}, ${line.costCentreName}` : en.lineId;
      const kids = [h('p', {}, h('b', {}, `${KIND[en.kind] || en.kind} ${m(en.amount)}`), ` · ${where} · month ${en.month} · ${roleById(en.byRole)?.name || 'a role'}${en.reversedBy ? ' · taken back' : ''}`)];
      if (mayCorrect && !en.reversedBy && en.kind !== 'reversal' && !(en.kind === 'commitment' && en.open !== en.amount)) {
        const key = `correct:${en.id}`;
        kids.push(detailsBox('Put right', 'correct', key, h('p', { class: 'fn-hint' }, 'A reversing entry takes the amount back out; the entry stays in the record. Why?'),
          h('div', { class: 'fn-choices' }, cats.picks.correctReasons.map((r) => h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_budgets_correct', 'data-reason': r, disabled: offline(),
            onclick: (e) => { e.currentTarget.disabled = true; openPanels.delete(key); act('ospeli_budgets_correct', { entryId: en.id, reason: r }, `${KIND[en.kind].toLowerCase()} of ${m(en.amount)} taken back: ${r.toLowerCase()}`); } }, r)))));
      }
      return h('li', { 'data-entry': en.id, 'data-test': 'entry' }, kids);
    })) : h('p', {}, 'No entries here yet.'));
  }
  function closeBox() {
    if (!mayClose) return null;
    const list = fin.lastYear.filter((l) => ui.cc === SITE || !ui.cc || l.costCentreId === ui.cc);
    return detailsBox(`Close the lines of ${fin.lastYearNo}`, 'close-year', 'close-year', h('p', { class: 'fn-hint' }, `Once the year ${fin.lastYearNo} is over and its figures are in, close each line: after that nothing is recorded on it.`),
      list.length ? h('ul', { class: 'fn-orders' }, list.map((l) => h('li', { 'data-close': l.lineId }, h('p', {}, `${catWord(l.category)}, ${l.costCentreName}: spent ${m(l.ytd.actual)} of ${m(l.ytd.budget)}`),
        h('button', { class: 'btn btn-small btn-ghost', type: 'button', 'data-cmd': 'ospeli_budgets_close', 'data-test': 'close-line', disabled: offline(),
          onclick: (e) => { e.currentTarget.disabled = true; act('ospeli_budgets_close', { lineId: l.lineId }, `${catWord(l.category)}, ${l.costCentreName} closed for ${fin.lastYearNo}`); } }, 'Close this line'))))
        : h('p', {}, `No open lines of ${fin.lastYearNo} here.`));
  }
  function tasksCard() {
    if (!fin) return null;
    return h('section', { class: 'card fn-tasks', 'data-test': 'finance-tasks' }, h('h2', {}, 'Finance tasks'),
      h('p', { class: 'meta' }, 'Set a plan, put an entry right, close last year. Each is saved in the record with your role.'),
      setPlanBox(), mayCorrect ? entriesBox() : null, closeBox());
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
          h('div', {}, h('dt', {}, 'Spent'), h('dd', { 'data-test': 'total-spent' }, m(t.spent)))),
        h('p', { class: 'fn-risk', 'data-test': 'total-risk' }, t.risk.words),
        t.risk.overForYearLines.length ? h('p', { class: 'fn-hint', 'data-test': 'year-over' }, `Over plan for the year: ${t.risk.overForYearLines.map((l) => `${l.categoryName}${ui.cc === SITE ? `, ${l.costCentreName}` : ''}`).join('; ')}.`) : null) : h('p', { class: 'card fn-empty', 'data-test': 'pick-first' }, 'Pick your ward or department above to see your lines.'),
      showLines && !holderRoles.includes(ctx.role) ? h('p', { class: 'fn-hint', 'data-test': 'read-only' }, `${roleById(ctx.role)?.name || 'This role'} can see the lines. Spend is recorded by: ${roleNames(holderRoles)}.`) : null,
      showLines ? (data.lines.length ? h('ul', { class: 'fn-lines' }, data.lines.map(lineCard)) : h('p', { class: 'card fn-empty', 'data-test': 'no-lines' }, 'No budget lines here yet. The finance officer sets them.')) : null,
      showLines ? guideCard() : null,
      props ? props.el : null,
      showLines ? kpiCard() : null,
      mayTasks && showLines ? tasksCard() : null,
      h('p', { class: 'meta fn-note' }, data.notFor));
  }
  return { el: box, load };
}
